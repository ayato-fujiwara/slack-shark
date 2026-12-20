import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test as base, expect, type Download, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';
import { countBorderClipPixels, hasVisiblePixels } from '../src/lib/processing/geometry';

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

/** Opens "ほかの保存" and returns the still-PNG item. */
async function pngItem(page: Page) {
  await button(page, /ほかの保存/).click();
  return page.getByRole('menuitem', { name: /PNGで保存/ });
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

test.describe('高密度画面のプレビュー', () => {
  test.use({ deviceScaleFactor: 2 });

  test('一時停止中もLiveは表示倍率に合わせて描き、出力GIFは保存時の解像度を保つ', async ({ page }) => {
    await page.getByText('イラスト (.ai)', { exact: true }).click();
    await button(page, '一時停止').click();
    const stage = page.getByRole('group', { name: /^メインプレビュー/ }).locator('canvas');
    await expect(stage).toHaveAttribute('width', '512');
    await button(page, '表示').click();
    await button(page, '300%').click();
    await expect(stage).toHaveAttribute('width', '768');
    await expect(button(page, 'GIF保存')).toBeEnabled();
    await button(page, '出力GIF').click();
    await expect(stage).toHaveAttribute('width', '128');
    await button(page, 'Live').click();
    await button(page, 'Split').click();
    for (const name of [/^ダーク背景のプレビュー/, /^ライト背景のプレビュー/]) {
      await expect(page.getByRole('group', { name }).locator('canvas')).toHaveAttribute('width', '576');
    }
  });
});

test('手動トリミングと透明余白の除去を重ねても、SVG原本の細線がGIFとPNGに残る', async ({ page }) => {
  // All 32 bands collapse into eight gray pixels in the initial editing canvas.
  const bars = Array.from({ length: 16 }, (_, i) =>
    `<rect x="${373 + i / 2}" y="321" width=".25" height="8"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8" viewBox="0 0 1024 512">
    <rect x="32" y="32" width="32" height="32"/>
    <rect x="373" y="321" width="8" height="8" fill="white"/>${bars}</svg>`;
  await page.getByLabel('画像ファイルアップロード').setInputFiles({
    name: 'bars.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg),
  });
  await page.locator('[data-editor-trigger="crop"]').click();
  await button(page, '中央を正方形で選ぶ').click();
  await button(page, 'この範囲で決定').click();

  const readBands = (row: Uint8Array | number[]) => {
    let bands = '';
    for (let x = 0; x < row.length; x += 4) {
      if (row[x + 3] < 128) continue;
      const color = row[x] < 50 ? 'B' : row[x] > 200 ? 'W' : '';
      if (color && color !== bands.at(-1)) bands += color;
    }
    return bands;
  };
  const expected = 'BW'.repeat(16);
  const { gif } = checkGif(await download(button(page, 'GIF保存')), 1000);
  const pixels = new Uint8Array(128 * 128 * 4);
  gif.decodeAndBlitFrameRGBA(0, pixels);
  expect(readBands(pixels.subarray(64 * 128 * 4, 65 * 128 * 4))).toBe(expected);
  const rotatedFrame = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < gif.numFrames(); i++) {
    rotatedFrame.fill(0);
    gif.decodeAndBlitFrameRGBA(i, rotatedFrame);
    expect(countBorderClipPixels(rotatedFrame, 128, 128), `bars #${i}`).toBe(0);
  }
  await expect(page.getByText('見切れなし')).toBeVisible();

  await button(page, '静止画').click();
  await button(page, '表示').click();
  await button(page, '出力PNG').click();
  const png = page.getByAltText('Slack Emoji Preview');
  const pngRow = await png.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(0, 64, 128, 1).data);
  });
  expect(readBands(pngRow)).toBe(expected);
  await button(page, 'Live').click();
  const live = page.getByRole('group', { name: /^メインプレビュー/ }).locator('canvas');
  await expect(live).toHaveAttribute('width', '256');
  await expect.poll(async () => readBands(await live.evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(0, 128, 256, 1).data)))).toBe(expected);
});

test('キャンセルにフォーカスしてEnterを押すと、範囲と保存画像が元に戻る', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await button(page, '全体を使う').click();
  const initial = await download(await pngItem(page));
  const crop = page.locator('[data-editor-trigger="crop"]');
  await crop.click();
  await button(page, '中央を正方形で選ぶ').click();
  await expect(button(page, /ほかの保存/)).toBeDisabled();
  await button(page, 'キャンセル').press('Enter');
  await expect(crop).toBeFocused();
  expect((await download(await pngItem(page))).equals(initial)).toBe(true);
});

test('範囲の破棄を拒否すると手動調整を保持し、承認すると画面が切り替わる', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await button(page, '中央を正方形で選ぶ').click();
  const frame = page.getByRole('group', { name: /^トリミング範囲/ });
  await frame.press('Shift+ArrowLeft');
  await frame.press('Alt+ArrowLeft');
  const bounds = /X 90 Y 1 幅 599 高さ 599/;
  await expect(frame).toHaveAccessibleName(bounds);
  const help = button(page, 'チュートリアルを表示');
  const confirm = page.getByRole('alertdialog', { name: 'トリミングを中止して切り替えますか？' });
  await help.click();
  await expect(confirm).toContainText('調整中のトリミング範囲は破棄されます。');
  // Focus starts on the choice that keeps the work, and Escape takes it too.
  await expect(confirm.getByRole('button', { name: 'キャンセル' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(frame).toHaveAccessibleName(bounds);
  await help.click();
  await confirm.getByRole('button', { name: 'キャンセル' }).click();
  await expect(frame).toHaveAccessibleName(bounds);
  await help.click();
  await confirm.getByRole('button', { name: '破棄して切り替える' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText('動きを選ぶ', { exact: true })).toBeVisible();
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

test('追加した9種類を選んで保存すると、絵文字名と周期が一致し、端に余白が残る', async ({ page, downloads }) => {
  const motions = [
    ['ぺこり', 'bow', 1600], ['チェック', 'check', 1500], ['ぽつぽつ', 'thinking', 1800],
    ['ダッシュ', 'dash', 1200], ['あせあせ', 'sweat', 1400], ['ぺしゃんこ', 'flatten', 1600],
    ['ハート', 'hearts', 1600], ['紙吹雪', 'confetti', 1800], ['ひと潜り', 'dive', 2000],
    ['ハート', 'hearts', 1600, 180], // The larger heart comes closest to the left edge.
  ] as const;
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  const dock = page.locator('[data-tour="motion-dock"]');
  for (const [label, id, ms, intensity] of motions) {
    await dock.getByRole('button', { name: label, exact: true }).click();
    if (intensity) await page.getByLabel('動きの強さ 数値入力').fill(String(intensity));
    const { gif } = checkGif(await download(button(page, 'GIF保存')), ms);
    const suffix = intensity ? `_int${intensity}` : '';
    expect(downloads.at(-1)?.suggestedFilename()).toBe(`shark_${id}_${ms}ms${suffix}.gif`);
    const frames = new Set<string>();
    for (let i = 0; i < gif.numFrames(); i++) {
      const pixels = Buffer.alloc(128 * 128 * 4);
      gif.decodeAndBlitFrameRGBA(i, pixels);
      expect(hasVisiblePixels(pixels), `${id} #${i}`).toBe(true);
      expect(countBorderClipPixels(pixels, 128, 128), `${id} #${i}`).toBe(0);
      frames.add(createHash('sha256').update(pixels).digest('hex'));
    }
    expect(frames.size, id).toBeGreaterThan(3);
  }
});

test('連打してもGIFとPNGを各1件だけダウンロードする', async ({ page, downloads }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/moving.gif');
  await download(button(page, 'GIF保存'), true);
  await download(await pngItem(page), true);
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
  await expect(await pngItem(page)).toBeEnabled();
  await page.keyboard.press('Escape');
  await optimize.check();
  checkGif(await download(gif), 3000);
});

test('6速度ZIPの生成を中止し、再試行した1件だけに正しい6速度が入る', async ({ page, downloads }) => {
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await expect(button(page, 'GIF保存')).toBeEnabled();
  await button(page, '6段階の速度を見比べる').click();
  const zip = button(page, /選択 \(6\) をZIP保存/);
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
