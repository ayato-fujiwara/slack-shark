import { expect, test, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
});

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test('トリミングを元に戻してもブラシの履歴を使える', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles({
    name: 'mask.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><circle cx="100" cy="50" r="40" fill="red"/></svg>'),
  });
  const mask = page.locator('[data-editor-trigger="mask"]');
  const undo = button(page, '元に戻す');
  const redo = button(page, 'やり直す');
  await mask.click();
  await button(page, 'ブラシ').click();
  await page.getByLabel('背景を消す編集領域').click();
  await expect(undo).toBeEnabled();
  await button(page, '完了').click();
  await page.locator('[data-editor-trigger="crop"]').click();
  await button(page, '中央を正方形で選ぶ').click();
  await button(page, 'この範囲で決定').click();
  await undo.click();
  await expect(redo).toBeEnabled();
  await mask.click();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(undo).toBeEnabled();
});

test('以前の作品を表示して背景を切り替えても新しい下書きを上書きしない', async ({ page }) => {
  await button(page, '文字から作る').click();
  await page.getByLabel('Slack絵文字名', { exact: true }).fill('stamp_a');
  await Promise.all([page.waitForEvent('download'), button(page, 'PNG保存').click()]);
  const stamp = page.getByLabel('スタンプ文字');
  await stamp.fill('感謝');
  const menu = button(page, 'プロジェクト');
  await expect(menu).toHaveAttribute('title', /自動保存済み/);
  await page.reload();
  await menu.click();
  await button(page, 'stamp_a を再編集').click();
  await expect(stamp).toHaveValue('了解');
  await button(page, '表示').click();
  await button(page, 'Split').click();
  await expect(menu).toHaveAttribute('title', /最近の作品を表示中/);
  await page.reload();
  await button(page, '続きから').click();
  await expect(stamp).toHaveValue('感謝');

  await menu.click();
  await button(page, 'stamp_a を再編集').click();
  await expect(stamp).toHaveValue('了解');
  await stamp.fill('最高');
  await expect(menu).toHaveAttribute('title', /自動保存済み/);
  await page.reload();
  await button(page, '続きから').click();
  await expect(stamp).toHaveValue('最高');
});
