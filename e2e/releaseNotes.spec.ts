import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).click();
});

test('編集中に日本語版と各版の原文リンクを確認し、範囲を変えずに戻れる', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles('e2e/fixtures/opaque.png');
  await page.getByRole('button', { name: '中央を正方形で選ぶ' }).click();
  const crop = page.getByRole('group', { name: /^トリミング範囲/ });
  await crop.press('Shift+ArrowLeft');
  const bounds = await crop.getAttribute('aria-label');

  const badge = page.getByRole('button', { name: /リリースノートを開く/ });
  const tag = await badge.innerText();
  const notes = page.getByRole('dialog', { name: 'リリースノート' });
  const select = notes.getByRole('combobox');
  const original = notes.getByRole('link');
  await badge.press('Enter');
  await expect(select).toHaveValue(tag);
  await expect(original).toHaveAttribute('target', '_blank');
  for (const [version, text] of [
    ['v0.5.1', 'ポインターを載せなくてもすべて動く'],
    ['v0.5.0', '保存の入口を1か所にまとめました'],
    ['v0.4.1', '四隅が見切れない'],
    ['v0.4.0', '全24種類のアニメーション'],
    ['v0.3.0', '2本指で拡大・縮小'],
    ['v0.2.0', '自動認識に戻す'],
    ['v0.1.0', '初回リリース'],
  ]) {
    await select.selectOption(version);
    await expect(notes.getByRole('region')).toContainText(text);
    await expect(original).toHaveAttribute('href', `https://github.com/ayato-fujiwara/slack-shark/releases/tag/${version}`);
  }
  await page.keyboard.press('Escape');
  await expect(notes).toBeHidden();
  await expect(badge).toBeFocused();
  await expect(crop).toHaveAccessibleName(bounds!);
  await badge.click();
  await expect(select).toHaveValue(tag);
  await notes.getByRole('button', { name: 'リリースノートを閉じる' }).click();
  await expect(notes).toBeHidden();
  expect(await page.pageErrors()).toEqual([]);
});

test.describe('スマホのリリースノート', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  test('保存ボタンの横から開き、長い日本語訳を最後まで読める', async ({ page }) => {
    await page.getByText('イラスト (.ai)', { exact: true }).tap();
    const save = page.getByRole('button', { name: 'GIF保存' });
    const badge = page.getByRole('button', { name: /リリースノートを開く/ });
    await expect(save).toBeEnabled();
    const box = (await save.boundingBox())!;
    expect(box.x + box.width).toBeLessThan((await badge.boundingBox())!.x);
    await badge.tap();
    const notes = page.getByRole('dialog', { name: 'リリースノート' });
    await notes.getByRole('combobox').selectOption('v0.2.0');
    const last = notes.getByRole('listitem').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(notes.getByRole('link', { name: /英語の原文/ })).toBeInViewport();
    await notes.getByRole('button', { name: 'リリースノートを閉じる' }).tap();
    await expect(save).toBeEnabled();
  });
});
