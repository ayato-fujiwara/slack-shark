#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');
export const REPORTS_ROOT = path.join(ROOT_DIR, 'docs/review-report');

function sh(cmd) {
  try {
    return execSync(cmd, { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

export function jstDateParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    ymd: `${map.year}-${map.month}-${map.day}`,
    isoJst: `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}:${map.second}+09:00`,
  };
}

export function listReportDirs() {
  if (!fs.existsSync(REPORTS_ROOT)) return [];
  return fs
    .readdirSync(REPORTS_ROOT)
    .filter((name) => /^\d{4}-\d{2}-\d{2}-\d{3}$/.test(name))
    .filter((name) => fs.statSync(path.join(REPORTS_ROOT, name)).isDirectory())
    .sort();
}

export function findLatestCompletedReport(excludeName = null) {
  const dirs = listReportDirs().filter((name) => name !== excludeName);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const dir = path.join(REPORTS_ROOT, dirs[i]);
    if (fs.existsSync(path.join(dir, 'review.md')) && fs.existsSync(path.join(dir, 'review.html'))) {
      return { name: dirs[i], dir };
    }
  }
  return null;
}

export function resolveTargetReportDir(argDir) {
  if (argDir) {
    return path.isAbsolute(argDir) ? argDir : path.resolve(ROOT_DIR, argDir);
  }
  const dirs = listReportDirs();
  if (dirs.length === 0) {
    throw new Error('docs/review-report/ にレポートフォルダが見つかりません。先に npm run review:init を実行してください。');
  }
  return path.join(REPORTS_ROOT, dirs[dirs.length - 1]);
}

export function initReviewDir() {
  fs.mkdirSync(REPORTS_ROOT, { recursive: true });
  const { ymd, isoJst } = jstDateParts();
  const existing = listReportDirs().filter((d) => d.startsWith(`${ymd}-`));
  let seq = existing.length > 0 ? Number(existing[existing.length - 1].slice(-3)) + 1 : 1;

  let folderName = '';
  let reportDir = '';
  while (true) {
    folderName = `${ymd}-${String(seq).padStart(3, '0')}`;
    reportDir = path.join(REPORTS_ROOT, folderName);
    try {
      fs.mkdirSync(reportDir);
      break;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        seq += 1;
        continue;
      }
      throw err;
    }
  }

  const inputsDir = path.join(reportDir, 'inputs');
  const exportsDir = path.join(reportDir, 'exports');
  fs.mkdirSync(inputsDir, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });

  const baseline = findLatestCompletedReport(folderName);
  let copiedInputs = [];
  if (baseline && fs.existsSync(path.join(baseline.dir, 'inputs'))) {
    for (const f of fs.readdirSync(path.join(baseline.dir, 'inputs')).sort()) {
      const src = path.join(baseline.dir, 'inputs', f);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, path.join(inputsDir, f));
        copiedInputs.push(f);
      }
    }
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const cpus = os.cpus();
  const meta = {
    folderName,
    createdAtJst: isoJst,
    appVersion: `v${pkg.version}`,
    gitBranch: sh('git rev-parse --abbrev-ref HEAD'),
    gitCommit: sh('git rev-parse HEAD'),
    gitCommitShort: sh('git rev-parse --short HEAD'),
    gitStatusShort: sh('git status --short'),
    baselineReport: baseline ? baseline.name : null,
    copiedInputsCount: copiedInputs.length,
    environment: {
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      cpuModel: cpus[0]?.model ?? 'unknown',
      cpuCores: cpus.length,
      totalMemoryBytes: os.totalmem(),
      totalMemoryGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      nodeVersion: process.version,
      npmVersion: sh('npm --version'),
    },
  };

  fs.writeFileSync(path.join(reportDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return { reportDir, meta };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { reportDir, meta } = initReviewDir();
  console.log(JSON.stringify({ reportDir: path.relative(ROOT_DIR, reportDir), ...meta }, null, 2));
}
