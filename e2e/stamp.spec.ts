import { readFile } from 'node:fs/promises';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';
import { computeAlphaBBox } from '../src/lib/processing/geometry';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function download(control: Locator) {
  const [file] = await Promise.all([control.page().waitForEvent('download'), control.click()]);
  return readFile(await file.path());
}

function gifDelays(bytes: Uint8Array) {
  expect(bytes.length).toBeLessThan(128 * 1024);
  const gif = new GifReader(bytes);
  expect([gif.width, gif.height]).toEqual([128, 128]);
  expect(gif.loopCount()).toBe(0);
  expect(gif.numFrames()).toBeGreaterThan(1);
  expect(gif.numFrames()).toBeLessThanOrEqual(50);
  return Array.from({ length: gif.numFrames() }, (_, i) => gif.frameInfo(i).delay * 10);
}

function checkPng(bytes: Uint8Array) {
  const png = Buffer.from(bytes);
  expect(png.toString('ascii', 1, 4)).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
  expect(png.length).toBeLessThan(128 * 1024);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test('文字だけでスタンプを作成し、プロジェクトを復元して動く文字を保存できる', async ({ page }) => {
  await button(page, '文字から作る').click();
  const text = page.getByLabel('スタンプ文字');
  await expect(text).toHaveValue('了解');
  await text.fill('お疲れ様です！');
  await expect(text).toHaveValue('お疲れ様です');
  const images = new Set<string>();
  for (const font of ['太ゴシック', '丸ゴシック', 'ポップ']) {
    await button(page, font).click();
    const png = await download(button(page, 'PNG保存'));
    checkPng(png);
    images.add(png.toString('base64'));
  }
  expect(images.size).toBe(3);

  await page.getByLabel('グラデーション', { exact: true }).check();
  await page.getByLabel('二重フチ').check();
  await button(page, 'プロジェクト').click();
  const buffer = await download(page.getByRole('button', { name: /プロジェクトを保存/ }));
  await button(page, '文字を消去').click();
  await expect(button(page, 'PNG保存')).toBeDisabled();
  await page.getByLabel('プロジェクトファイル').setInputFiles({
    buffer, name: 'stamp.slackshark', mimeType: 'application/octet-stream',
  });
  await page.getByRole('alertdialog', { name: '編集内容を破棄して切り替えますか？' })
    .getByRole('button', { name: '破棄して切り替える' }).click();
  await expect(text).toHaveValue('お疲れ様です');
  await expect(page.getByLabel('二重フチ')).toBeChecked();
  await expect(page.getByLabel('グラデーション', { exact: true })).toBeChecked();
  await expect(button(page, 'ポップ')).toHaveAttribute('aria-pressed', 'true');

  await button(page, 'うなずき').click();
  const gif = new GifReader(await download(button(page, 'GIF保存')));
  const frames = new Set<string>();
  for (let i = 0; i < gif.numFrames(); i++) {
    const pixels = Buffer.alloc(128 * 128 * 4);
    gif.decodeAndBlitFrameRGBA(i, pixels);
    expect(computeAlphaBBox(pixels, 128, 128).isEmpty).toBe(false);
    frames.add(pixels.toString('base64'));
  }
  expect(frames.size).toBeGreaterThan(1);
});

test('元GIFでは文字を固定し、横長タイルの可変遅延と配置テキストを揃える', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/moving.gif');
  await page.getByLabel('スタンプ文字').fill('OK');
  await button(page, '文字の位置 上').click();
  const gif = new GifReader(await download(button(page, 'GIF保存')));
  const captions = new Set<string>();
  for (let i = 0; i < gif.numFrames(); i++) {
    const pixels = Buffer.alloc(128 * 128 * 4);
    gif.decodeAndBlitFrameRGBA(i, pixels);
    const top = pixels.subarray(0, 30 * 128 * 4);
    expect(computeAlphaBBox(top, 128, 30).isEmpty).toBe(false);
    // Original GIFs may have a different color table for each frame. Compare
    // the exact glyph silhouette above the sprite, independent of its palette.
    captions.add(Buffer.from(top.filter((_, index) => index % 4 === 3)).toString('base64'));
  }
  expect(captions.size).toBe(1);

  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /連結タイル/ }).click();
  await button(page, '2×1 横長').click();
  await page.getByLabel('タイルの共通名').fill('Team');
  const files = unzipSync(await download(button(page, 'タイルをZIP保存')));
  expect(Object.keys(files)).toEqual(['team_1_1.gif', 'team_1_2.gif']);
  for (const bytes of Object.values(files)) expect(gifDelays(bytes)).toEqual([100, 200, 700]);
  await expect(page.getByLabel('Slack用の配置テキスト')).toHaveValue(':team_1_1::team_1_2:');
});

test('連結タイルの2×2配置をコピーし、3×3でも全9枚のコマと周期を同期する', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await button(page, '全体を使う').click();
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /連結タイル/ }).click();
  await page.setViewportSize({ width: 320, height: 664 });
  const save = button(page, 'タイルをZIP保存');
  const name = page.getByLabel('タイルの共通名');
  await name.fill('了解');
  await expect(save).toBeDisabled();
  await name.fill('big');
  const square = unzipSync(await download(save));
  expect(Object.keys(square)).toHaveLength(4);
  const expected = ':big_1_1::big_1_2:\n:big_2_1::big_2_2:';
  await expect(page.getByLabel('Slack用の配置テキスト')).toHaveValue(expected);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => { document.body.dataset.clipboard = value; } },
    });
  });
  await button(page, '配置をコピー').click();
  await expect(page.locator('body')).toHaveAttribute('data-clipboard', expected);
  const dialog = page.getByRole('dialog', { name: '連結タイル' });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button(page, '3×3').click();
  await expect(page.getByLabel('Slack用の配置テキスト')).toBeHidden();
  const files = unzipSync(await download(save));
  expect(Object.keys(files)).toHaveLength(9);
  const clock = gifDelays(files['big_1_1.gif']);
  expect(clock.reduce((a, b) => a + b, 0)).toBe(1000);
  for (const bytes of Object.values(files)) expect(gifDelays(bytes)).toEqual(clock);
  await page.keyboard.press('Escape');
  await button(page, 'Slack登録チェックリスト').click();
  await expect(page.getByRole('dialog').locator('img')).toHaveCount(9);
});

test('文字スタンプの連結タイルを静止画PNGで保存する', async ({ page }) => {
  await button(page, '文字から作る').click();
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /連結タイル/ }).click();
  await button(page, '2×1 横長').click();
  const files = unzipSync(await download(button(page, 'タイルをZIP保存')));
  expect(Object.keys(files)).toHaveLength(2);
  for (const bytes of Object.values(files)) checkPng(bytes);
});
