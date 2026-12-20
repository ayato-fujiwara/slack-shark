#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { ROOT_DIR, initReviewDir, resolveTargetReportDir, findLatestCompletedReport } from './init-dir.mjs';
import { analyzeReportOutputs, sha256 } from './analyze.mjs';

function runStep(cmd, environment = {}) {
  const t0 = performance.now();
  try {
    const stdout = execSync(cmd, {
      cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...environment },
    });
    return { ok: true, durationMs: Math.round(performance.now() - t0), stdout: stdout.trim() };
  } catch (err) {
    return {
      ok: false,
      durationMs: Math.round(performance.now() - t0),
      stdout: String(err.stdout ?? '').trim(),
      stderr: String(err.stderr ?? err.message ?? '').trim(),
    };
  }
}

function collectBuildSizes(buildDir) {
  const assetsDir = path.join(buildDir, 'assets');
  const files = [];
  const addFile = (relPath) => {
    const full = path.join(buildDir, relPath);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return;
    const raw = fs.readFileSync(full);
    const gz = zlib.gzipSync(raw);
    files.push({
      file: relPath,
      rawKiB: Math.round((raw.length / 1024) * 100) / 100,
      gzipKiB: Math.round((gz.length / 1024) * 100) / 100,
      bytes: raw.length,
    });
  };
  addFile('index.html');
  if (fs.existsSync(assetsDir)) {
    for (const f of fs.readdirSync(assetsDir).sort()) addFile(path.join('assets', f));
  }
  return files;
}

async function waitGifReady(page) {
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('header button')].find((el) => el.textContent?.trim() === 'GIF保存');
    return b && !b.disabled;
  }, undefined, { timeout: 45000 });
}

async function saveDownload(page, action, destPath) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), action()]);
  await dl.saveAs(destPath);
  const bytes = fs.readFileSync(destPath);
  return {
    file: path.basename(destPath),
    suggestedFilename: dl.suggestedFilename(),
    bytes: bytes.length,
    sha256: sha256(bytes),
  };
}

async function measureResponsivenessClean(page, runFn) {
  const token = `obs_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  await page.evaluate((tok) => {
    window.__perfMap = window.__perfMap || {};
    const state = { intervals: [], longTasks: [], active: true, start: 0, last: 0, observer: null };
    window.__perfMap[tok] = state;
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (state.active && e.duration > 50) state.longTasks.push(e.duration);
      }
    });
    try {
      obs.observe({ entryTypes: ['longtask'] });
    } catch {}
    state.observer = obs;
    function loop(now) {
      if (!state.active) return;
      state.intervals.push(now - state.last);
      state.last = now;
      requestAnimationFrame(loop);
    }
    requestAnimationFrame((now) => {
      if (!state.active) return;
      state.start = now;
      state.last = now;
      requestAnimationFrame(loop);
    });
  }, token);

  await runFn();

  return page.evaluate((tok) => {
    const state = window.__perfMap[tok];
    state.active = false;
    try {
      state.observer.disconnect();
    } catch {}
    delete window.__perfMap[tok];
    const elapsed = Math.max(1, performance.now() - state.start);
    const ivs = state.intervals;
    const lts = state.longTasks;
    const fps = (ivs.length * 1000) / elapsed;
    const maxGap = ivs.length ? Math.max(...ivs) : 0;
    const maxLt = lts.length ? Math.max(...lts) : 0;
    return {
      fps: Math.round(fps * 10) / 10,
      maxIntervalMs: Math.round(maxGap * 10) / 10,
      longTaskCount: lts.length,
      maxLongTaskMs: Math.round(maxLt * 10) / 10,
    };
  }, token);
}

function stats(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const worst = sorted[sorted.length - 1] ?? 0;
  return {
    trials: arr.map((n) => Math.round(n * 10) / 10),
    median: Math.round(mid * 10) / 10,
    worst: Math.round(worst * 10) / 10,
  };
}

async function runBrowserCollection({ reportDir, buildDir, mode }) {
  const exportsDir = path.join(reportDir, 'exports');
  const inputsDir = path.join(reportDir, 'inputs');
  const port = 4195;
  const baseUrl = new URL(process.env.VITE_BASE_PATH || '/', `http://127.0.0.1:${port}/`).href;

  const server = await preview({
    build: { outDir: buildDir },
    preview: { host: '127.0.0.1', port, strictPort: true },
  });

  const browserSummary = {
    browserVersion: '',
    pageErrors: [],
    downloads: [],
    layoutChecks: [],
    layoutAnomalies: [],
  };

  let browser;
  try {
    browser = await chromium.launch();
    browserSummary.browserVersion = `Chromium ${browser.version()}`;

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
    const page = await ctx.newPage();
    // Accept the app's own confirmation whenever a step replaces unsaved edits.
    await page.addLocatorHandler(page.getByRole('alertdialog'), async (dialog) => {
      await dialog.getByRole('button').last().click();
    });
    page.on('pageerror', (e) => browserSummary.pageErrors.push(e.message));

    await page.goto(baseUrl);
    await page.screenshot({ path: path.join(reportDir, '01-welcome.jpg'), type: 'jpeg', quality: 84 });
    await page.getByRole('button', { name: 'スキップして始める' }).click();
    await page.getByText('イラスト (.ai)', { exact: true }).click();
    await waitGifReady(page);
    await page.screenshot({ path: path.join(reportDir, '02-editor-default.jpg'), type: 'jpeg', quality: 84 });

    // Core sample exports
    browserSummary.downloads.push(
      await saveDownload(
        page,
        () => page.locator('header').getByRole('button', { name: 'GIF保存' }).click(),
        path.join(exportsDir, 'spin-1000ms.gif'),
      ),
    );
    browserSummary.downloads.push(
      await saveDownload(
        page,
        async () => {
          await page.locator('header').getByRole('button', { name: /ほかの保存/ }).click();
          await page.getByRole('menuitem', { name: /定番7点を保存/ }).click();
        },
        path.join(exportsDir, 'shark-pack.zip'),
      ),
    );

    await page.getByLabel('周期 (秒) 数値入力').fill('3.2');
    await page.keyboard.press('Tab');
    await waitGifReady(page);
    browserSummary.downloads.push(
      await saveDownload(
        page,
        () => page.locator('header').getByRole('button', { name: 'GIF保存' }).click(),
        path.join(exportsDir, 'spin-3200ms.gif'),
      ),
    );

    // Cropped fine-line SVG rotation check (catches vector coarse-MEC clipping regressions)
    const barsSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 512">${Array.from(
      { length: 32 },
      (_, i) => `<rect x="373" y="${321 + i * 0.25}" width="8" height="0.25" fill="${i % 2 === 0 ? '#000' : '#fff'}"/>`,
    ).join('')}</svg>`;
    const tmpSvg = path.join(inputsDir, 'bars.svg');
    fs.writeFileSync(tmpSvg, barsSvg);
    await page.getByLabel('画像ファイルアップロード').setInputFiles(tmpSvg);
    await waitGifReady(page);
    await page.locator('[data-editor-trigger="crop"]').click();
    await page.getByRole('button', { name: '中央を正方形で選ぶ' }).click();
    await page.getByRole('button', { name: 'この範囲で決定' }).click();
    await page.getByLabel('周期 (秒) 数値入力').fill('1');
    await page.keyboard.press('Tab');
    await waitGifReady(page);
    await page.screenshot({ path: path.join(reportDir, '03-vector-crop-spin.jpg'), type: 'jpeg', quality: 84 });
    browserSummary.downloads.push(
      await saveDownload(
        page,
        () => page.locator('header').getByRole('button', { name: 'GIF保存' }).click(),
        path.join(exportsDir, 'bars-vector.gif'),
      ),
    );

    // Variable-delay GIF check if moving.gif exists in inputs/
    const movingPath = path.join(inputsDir, 'moving.gif');
    if (fs.existsSync(movingPath)) {
      await page.getByLabel('画像ファイルアップロード').setInputFiles(movingPath);
      await waitGifReady(page);
      browserSummary.downloads.push(
        await saveDownload(
          page,
          () => page.locator('header').getByRole('button', { name: 'GIF保存' }).click(),
          path.join(exportsDir, 'moving-orig.gif'),
        ),
      );
    }

    // Responsive width overflow & compact header collision scan
    await page.locator('header').getByRole('button', { name: 'サンプル' }).click();
    await page.getByRole('menuitem', { name: /写真 \(\.jpg\)/ }).click();
    await page.getByRole('button', { name: '全体を使う' }).click();
    await waitGifReady(page);
    await page.getByLabel('周期 (秒) 数値入力').fill('3');
    await page.getByLabel('スケール 数値入力').fill('165');
    await page.getByLabel('スケール 数値入力').blur();
    await page.getByRole('button', { name: /GIFエンコード設定/ }).click();
    const auto128 = page.getByRole('checkbox', { name: '128KB未満に自動最適化' });
    if (await auto128.isChecked()) await auto128.uncheck();
    await page.waitForFunction(() => document.querySelector('header')?.textContent?.includes('保存不可'), undefined, { timeout: 20000 });

    for (const w of [320, 355, 375, 380, 390, 460, 640, 767, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 260));
      await page.waitForTimeout(80);
      const check = await page.evaluate((width) => {
        const overflows = document.documentElement.scrollWidth > window.innerWidth;
        const h = document.querySelector('header');
        const compact = h?.getAttribute('data-compact') === 'true';
        let overlapLeftPx = 0;
        let overlapRightPx = 0;
        if (h && compact) {
          const openB = [...h.querySelectorAll('button')].find((b) => b.textContent?.includes('開く'))?.getBoundingClientRect();
          const infoB = h.querySelector('.header-info')?.getBoundingClientRect();
          const saveB = [...h.querySelectorAll('button')].find((b) => b.textContent?.includes('GIF保存'))?.getBoundingClientRect();
          if (openB && infoB) overlapLeftPx = Math.round((openB.right - infoB.left) * 10) / 10;
          if (infoB && saveB) overlapRightPx = Math.round((infoB.right - saveB.left) * 10) / 10;
        }
        return { width, overflows, compact, overlapLeftPx, overlapRightPx };
      }, w);
      browserSummary.layoutChecks.push(check);
      if (check.overflows || check.overlapLeftPx > 0 || check.overlapRightPx > 0) {
        browserSummary.layoutAnomalies.push(check);
        if (w === 320 || w === 380) {
          await page.screenshot({
            path: path.join(reportDir, `04-layout-anomaly-${w}px.jpg`),
            type: 'jpeg',
            quality: 84,
          });
        }
      }
    }
    await ctx.close();

    // Optional 3-trial performance suite in --mode=full
    if (mode === 'full') {
      const perf = {
        environment: { viewport: '1440x900 CSS px, DPR 1', browser: browserSummary.browserVersion },
        coldLoadMs: [],
        warmLoadMs: [],
        responsiveness: { tiles25Steady: [], spin3200: [], zip6: [] },
      };
      for (let i = 0; i < 3; i++) {
        const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
        const p = await c.newPage();
        const t0 = performance.now();
        await p.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await p.locator('header').waitFor();
        perf.coldLoadMs.push(performance.now() - t0);
        const t1 = performance.now();
        await p.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await p.locator('header').waitFor();
        perf.warmLoadMs.push(performance.now() - t1);
        if (i === 0) {
          await p.getByRole('button', { name: 'スキップして始める' }).click();
          await p.getByText('イラスト (.ai)', { exact: true }).click();
          await waitGifReady(p);
          for (let k = 0; k < 3; k++) {
            perf.responsiveness.tiles25Steady.push(await measureResponsivenessClean(p, () => p.waitForTimeout(2000)));
          }
        }
        await c.close();
      }
      perf.summary = {
        coldLoadMs: stats(perf.coldLoadMs),
        warmLoadMs: stats(perf.warmLoadMs),
      };
      fs.writeFileSync(path.join(reportDir, 'performance.json'), JSON.stringify(perf, null, 2) + '\n');
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    await server.close();
  }

  return browserSummary;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const modeArg = args.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'diff';
  const mode = modeArg === 'full' ? 'full' : 'diff';
  const skipE2e = args.includes('--skip-e2e');
  const dirArg = args.find((a) => a.startsWith('--dir='))?.split('=')[1];

  const { reportDir, meta } = dirArg
    ? { reportDir: resolveTargetReportDir(dirArg), meta: null }
    : initReviewDir();

  const tempBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-shark-review-dist-'));
  try {
    const typecheck = runStep('npm run typecheck');
    const unitTest = runStep('npm test');
    const build = runStep('npm run build -- --outDir "$SHARK_PREVIEW_DIR"', { SHARK_PREVIEW_DIR: tempBuildDir });
    const buildSizes = build.ok ? collectBuildSizes(tempBuildDir) : [];
    const e2eSuite = skipE2e || !build.ok ? { skipped: true }
      : runStep('npx playwright test --output "$SHARK_TEST_OUTPUT"', {
          SHARK_PREVIEW_DIR: tempBuildDir,
          SHARK_TEST_OUTPUT: path.join(reportDir, 'test-results'),
        });

    const browserCollection = build.ok ? await runBrowserCollection({ reportDir, buildDir: tempBuildDir, mode }) : null;
    const outputAnalysis = analyzeReportOutputs(reportDir);

    const baseline = findLatestCompletedReport(path.basename(reportDir));
    let baselineCommit = null;
    if (baseline) {
      const baselineMd = fs.readFileSync(path.join(baseline.dir, 'review.md'), 'utf8');
      const cm = baselineMd.match(/main\s*·\s*([0-9a-f]{7,40})/);
      if (cm) baselineCommit = cm[1];
    }
    const gitDiffStat = baselineCommit ? runStep(`git diff --stat ${baselineCommit}..HEAD`).stdout : '';

    const collectSummary = {
      collectedAt: new Date().toISOString(),
      mode,
      reportDir: path.relative(ROOT_DIR, reportDir),
      meta: meta ?? (fs.existsSync(path.join(reportDir, 'meta.json')) ? JSON.parse(fs.readFileSync(path.join(reportDir, 'meta.json'), 'utf8')) : null),
      baselineReport: baseline?.name ?? null,
      baselineCommit,
      gitDiffStat,
      checks: {
        typecheck: { ok: typecheck.ok, durationMs: typecheck.durationMs },
        unitTest: { ok: unitTest.ok, durationMs: unitTest.durationMs, tail: unitTest.stdout.split('\n').slice(-5).join('\n') },
        build: { ok: build.ok, durationMs: build.durationMs, files: buildSizes },
        e2eSuite: e2eSuite.skipped
          ? { skipped: true }
          : { ok: e2eSuite.ok, durationMs: e2eSuite.durationMs, tail: e2eSuite.stdout.split('\n').slice(-4).join('\n') },
      },
      browserCollection,
      outputSummary: outputAnalysis.summary,
      outputAnomalies: outputAnalysis.anomalies,
    };

    fs.writeFileSync(path.join(reportDir, 'collect-summary.json'), JSON.stringify(collectSummary, null, 2) + '\n');
    console.log(JSON.stringify(collectSummary, null, 2));
  } finally {
    fs.rmSync(tempBuildDir, { recursive: true, force: true });
  }
}
