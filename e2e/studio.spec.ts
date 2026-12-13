import { readFile } from 'node:fs/promises';
import { test as base, expect, type Download, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';

// Keep even unexpected downloads (e.g. after cancelling) for failure diagnosis.
const test = base.extend<{ downloads: Download[] }>({
  downloads: [async ({ page }, use, info) => {
    const files: Download[] = [];
    page.on('download', file => files.push(file));
    await use(files);
    if (info.status !== info.expectedStatus) {
      for (const [index, file] of files.entries()) {
        await file.saveAs(info.outputPath(`${index + 1}-${file.suggestedFilename()}`));
      }
    }
  }, { auto: true }],
});

function button(page: Page, name: string | RegExp) {
  return page.getByRole('button', { name, exact: true });
}

async function download(control: Locator, doubleClick = false) {
  const [file] = await Promise.all([
    control.page().waitForEvent('download'),
    doubleClick ? control.dblclick({ delay: 40 }) : control.click(),
  ]);
  return readFile(await file.path());
}

function checkGif(bytes: Uint8Array, durationMs: number) {
  expect(bytes.length).toBeLessThan(128 * 1024);
  const gif = new GifReader(bytes);
  expect([gif.width, gif.height]).toEqual([128, 128]);
  expect(gif.loopCount()).toBe(0);
  expect(gif.numFrames()).toBeGreaterThan(1);
  expect(gif.numFrames()).toBeLessThanOrEqual(50);
  const delays = Array.from({ length: gif.numFrames() }, (_, i) => gif.frameInfo(i).delay * 10);
  expect(delays.reduce((sum, ms) => sum + ms, 0)).toBe(durationMs);
  return { gif, delays };
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test('キャンセルにフォーカスしてEnterを押すと、範囲と保存画像が元に戻る', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await button(page, '全体を使う').click();
  const png = button(page, 'PNG');
  const initial = await download(png);
  const crop = page.locator('[data-editor-trigger="crop"]');
  await crop.click();
  await button(page, '中央 1:1').click();
  await expect(png).toBeDisabled();
  await button(page, 'キャンセル').press('Enter');
  await expect(crop).toBeFocused();
  expect((await download(png)).equals(initial)).toBe(true);
});

test('範囲の破棄を拒否すると手動調整を保持し、承認すると画面が切り替わる', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await button(page, '中央 1:1').click();
  const frame = page.getByRole('group', { name: /^トリミング範囲/ });
  await frame.press('Shift+ArrowLeft');
  await frame.press('Alt+ArrowLeft');
  const bounds = /X 90 Y 1 幅 599 高さ 599/;
  await expect(frame).toHaveAccessibleName(bounds);
  const speeds = button(page, /速度比較/);
  const prompts: string[] = [];
  page.on('dialog', dialog => {
    prompts.push(dialog.message());
    return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await speeds.click();
  expect(prompts).toHaveLength(1);
  await expect(frame).toHaveAccessibleName(bounds);
  await speeds.click();
  expect(prompts).toHaveLength(2);
  await expect(button(page, /選択 .*ZIP書き出し/)).toBeVisible();
});

test('元GIFの3つの位置と可変遅延を実ファイルに保持する', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/moving.gif');
  const { gif, delays } = checkGif(await download(button(page, 'GIF保存')), 1000);
  expect(delays).toEqual([100, 200, 700]);
  // The 32px square is fitted into the preview. Check each position and the cleared background.
  for (let i = 0; i < 3; i++) {
    expect(gif.frameInfo(i).disposal).toBe(2);
    const pixels = new Uint8Array(128 * 128 * 4);
    gif.decodeAndBlitFrameRGBA(i, pixels);
    const opaque = [21, 64, 107].map(x => pixels[(64 * 128 + x) * 4 + 3] > 0);
    expect(opaque).toEqual([0, 1, 2].map(index => index === i));
  }
});

test('連打してもGIFとPNGを各1件だけダウンロードする', async ({ page, downloads }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/moving.gif');
  await download(button(page, 'GIF保存'), true);
  await download(button(page, 'PNG'), true);
  expect(downloads.map(file => file.suggestedFilename())).toEqual(['moving_orig.gif', 'moving_static.png']);
});

test('容量超過のGIFだけを拒否し、自動最適化で保存可能に戻る', async ({ page }) => {
  await page.getByText('写真 (.jpg)', { exact: true }).click();
  await button(page, '全体を使う').click();
  await page.getByLabel('周期 (秒) 数値入力').fill('3');
  await page.getByLabel('スケール 数値入力').fill('165');
  await button(page, /GIFエンコード設定/).click();
  const optimize = page.getByRole('checkbox', { name: '128KB未満に自動最適化' });
  await optimize.uncheck();
  const gif = button(page, 'GIF保存');
  await expect(gif).toHaveAttribute('title', /容量を128KB未満/);
  await expect(gif).toBeDisabled();
  await expect(button(page, 'PNG')).toBeEnabled();
  await optimize.check();
  checkGif(await download(gif), 3000);
});

test('6速度ZIPの生成を中止し、再試行した1件だけに正しい6速度が入る', async ({ page, downloads }) => {
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await expect(button(page, 'GIF保存')).toBeEnabled();
  await button(page, /速度比較/).click();
  const zip = button(page, /選択 \(6\) をZIP書き出し/);
  await zip.click();
  await button(page, '中止').click();
  await expect(zip).toBeEnabled();
  expect(downloads).toHaveLength(0);
  const files = unzipSync(await download(zip));
  expect(downloads.map(file => file.suggestedFilename())).toEqual(['shark_spin_speeds.zip']);
  const speeds = [3000, 2000, 1500, 1000, 480, 240];
  expect(Object.keys(files)).toHaveLength(speeds.length);
  for (const ms of speeds) {
    const name = `shark_spin_ccw_${ms}ms.gif`;
    expect(Object.keys(files)).toContain(name);
    checkGif(files[name], ms);
  }
});
