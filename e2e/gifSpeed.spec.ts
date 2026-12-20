import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });

async function download(button: Locator) {
  const [file] = await Promise.all([button.page().waitForEvent('download'), button.click()]);
  return readFile(await file.path());
}

function delays(bytes: Uint8Array) {
  const gif = new GifReader(bytes);
  return Array.from({ length: gif.numFrames() }, (_, i) => gif.frameInfo(i).delay * 10);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/moving.gif');
  await expect(button(page, 'GIF保存')).toBeEnabled();
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test('元GIFの開始と終了を含む区間を可変速で比較・保存し、ZIPと適用後も同じ内容を保つ', async ({ page }) => {
  const controls = page.getByRole('region', { name: '元GIFの編集' });
  await controls.getByLabel('終了コマ 数値入力').fill('2');
  await button(controls, '0.5×').click();
  expect(delays(await download(button(page, 'GIF保存')))).toEqual([200, 400]);
  await button(controls, '全区間').click();
  await controls.getByLabel('開始コマ 数値入力').fill('2');
  await expect(controls.getByLabel('コマ', { exact: true })).toHaveValue('2');
  await button(page, '6段階の速度を見比べる').click();
  await expect(button(page, '元GIFの再生速度')).toHaveAttribute('aria-pressed', 'true');
  const fast = page.getByRole('group', { name: '元GIF 2×', exact: true });
  const direct = await download(button(fast, 'GIF'));
  expect(delays(direct)).toEqual([100, 350]);
  await button(page, '全解除').click();
  await button(fast, '2× をZIP対象に選択').click();
  await button(page, '選択コマを回転').click();
  await expect(button(page, /選択 \(6\) をZIP保存/)).toBeEnabled();
  await button(page, '元GIFの再生速度').click();
  const zip = unzipSync(await download(button(page, /選択 \(1\) をZIP保存/)));
  expect(Object.keys(zip)).toEqual(['moving_orig_f2-3_2x.gif']);
  expect(Buffer.from(Object.values(zip)[0]).equals(direct)).toBe(true);
  await button(fast, 'この速度を適用').click();
  await expect(button(controls, '2×')).toHaveAttribute('aria-pressed', 'true');
  expect((await download(button(page, 'GIF保存'))).equals(direct)).toBe(true);
});

test('元GIFの回転比較は選択コマの単体の中心と大きさを適用後まで保つ', async ({ page }) => {
  await button(page, '6段階の速度を見比べる').click();
  await button(page, '選択コマを回転').click();
  const spin = page.getByRole('group', { name: '回転 標準', exact: true });
  const direct = await download(button(spin, 'GIF'));
  await button(page, '全解除').click();
  await button(spin, '標準 をZIP対象に選択').click();
  const files = unzipSync(await download(button(page, /選択 \(1\) をZIP保存/)));
  expect(Buffer.from(files['moving_spin_ccw_1000ms.gif']).equals(direct)).toBe(true);
  await button(spin, 'この速度を適用').click();
  expect((await download(button(page, 'GIF保存'))).equals(direct)).toBe(true);
});

test('元GIFの動きと5つのエフェクトを重ね、止まっているコマでもエフェクトを動かす', async ({ page }) => {
  const controls = page.getByRole('region', { name: '元GIFの編集' });
  for (const label of ['パーティ（虹色）', 'シェイク', 'スパークル', 'ハート', '紙吹雪']) {
    await button(controls, label).click();
    await expect(button(controls, label)).toHaveAttribute('aria-pressed', 'true');
  }
  await controls.getByLabel('再生速度 数値入力').fill('1.25');
  const bytes = await download(button(page, 'GIF保存'));
  expect(bytes.length).toBeLessThan(128 * 1024);
  const gif = new GifReader(bytes);
  const durations = delays(bytes);
  expect(durations.reduce((sum, ms) => sum + ms)).toBe(800);
  expect(gif.numFrames()).toBeGreaterThan(3);
  const poses = new Set<string>();
  let elapsed = 0;
  for (const [index, ms] of durations.entries()) {
    const rgba = Buffer.alloc(128 * 128 * 4);
    gif.decodeAndBlitFrameRGBA(index, rgba);
    // The square moves left to right, then holds on the right for the last 560ms.
    const x = elapsed < 80 ? 30 : elapsed < 240 ? 64 : 98;
    expect(rgba[(64 * 128 + x) * 4 + 3]).toBe(255);
    if (elapsed >= 240) poses.add(rgba.toString('base64'));
    elapsed += ms;
  }
  expect(poses.size).toBeGreaterThan(1);
});
