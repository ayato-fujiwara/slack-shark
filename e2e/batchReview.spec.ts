import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';

const image = 'e2e/fixtures/opaque.png';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).click();
});

test('編集中の画像の破棄を断ってもコマの順番と時間を維持し、再試行できる', async ({ page }) => {
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await page.getByRole('button', { name: 'うなずき', exact: true }).click();
  await page.getByLabel('画像ファイルアップロード').setInputFiles([image, 'public/samples/shark-photo.jpg']);
  const dialog = page.getByRole('dialog', { name: '複数の画像を開く' });
  const open = dialog.getByRole('button', { name: '結合して開く' });
  await dialog.getByRole('button', { name: 'コマ結合GIF作成' }).click();
  await dialog.getByLabel('1コマ目の表示時間（ミリ秒）').fill('210');
  await dialog.getByRole('button', { name: '1コマ目を下へ' }).click();

  const confirm = page.getByRole('alertdialog', { name: '編集内容を破棄して切り替えますか？' });
  await open.click();
  await confirm.getByRole('button', { name: 'キャンセル' }).click();
  await expect(open).toBeEnabled();
  await expect(dialog.getByRole('listitem').first()).toContainText('shark-photo.jpg');
  await expect(dialog.getByLabel('2コマ目の表示時間（ミリ秒）')).toHaveValue('210');

  await open.click();
  await confirm.getByRole('button', { name: '破棄して切り替える' }).click();
  await expect(dialog).toBeHidden();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'GIF保存', exact: true }).click();
  const gif = new GifReader(await readFile(await (await pending).path()));
  expect(gif.numFrames()).toBe(2);
  expect([gif.frameInfo(0).delay, gif.frameInfo(1).delay]).toEqual([30, 21]);
});

test('横向きスマホで長いエラーが出ても対象を外し残りの画像を保存できる', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  const name = 'broken'.repeat(35) + '.txt';
  await page.getByLabel('画像ファイルアップロード').setInputFiles([
    { name, mimeType: 'text/plain', buffer: Buffer.from('unsupported') },
    { name: 'sample.png', mimeType: 'image/png', buffer: await readFile(image) },
  ]);
  const dialog = page.getByRole('dialog', { name: '複数の画像を開く' });
  const save = dialog.getByRole('button', { name: '一括変換してZIP保存' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('未対応');
  await expect(save).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: '1枚目を外す' }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await save.click();
  const files = unzipSync(await readFile(await (await pending).path()));
  expect(Object.keys(files)).toEqual(['sample_spin_ccw_1000ms.gif']);
});
