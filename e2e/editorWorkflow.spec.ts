import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { captureProject, packMask } from '../src/lib/projects/project';
import { createDefaultSettings } from '../src/lib/animations/registry';
import { encodeProject } from '../src/lib/projects/projectFile';
import { createCutoutMask } from '../src/lib/processing/cutoutMask';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="38" cy="38" r="32" fill="#101010"/></svg>';
const dark = { buffer: Buffer.from(svg), name: 'dark.svg', mimeType: 'image/svg+xml' };

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
});
test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test('スライダー操作をまとめて戻し、押している間だけ元画像を表示する', async ({ page }) => {
  await page.getByLabel('画像ファイルアップロード').setInputFiles(dark);
  await button(page, '一時停止').click();
  const save = button(page, 'GIF保存');
  await expect(save).toBeEnabled();
  const pngCalls = await page.evaluateHandle(() => {
    const state = { count: 0 };
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      state.count++;
      return original.apply(this, args);
    };
    return state;
  });
  const slider = page.getByRole('slider', { name: 'スケール', exact: true });
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 10 });
  const value = await slider.inputValue();
  expect(Number(value)).toBeGreaterThan(120);
  // The editor stays live even if the user pauses with the pointer still down.
  await page.waitForTimeout(700);
  await expect(save).toBeDisabled();
  expect(await pngCalls.evaluate(state => state.count)).toBe(0);
  await page.mouse.up();
  await expect(save).toBeEnabled();
  expect(await pngCalls.evaluate(state => state.count)).toBe(1);
  await page.keyboard.press('Control+z');
  await expect(slider).toHaveValue('100');
  await page.keyboard.press('Meta+Shift+z');
  await expect(slider).toHaveValue(value);
  await button(page, '元に戻す').click();
  await expect(slider).toHaveValue('100');
  await expect(button(page, '元に戻す')).toBeDisabled();
  await button(page, '白フチを付ける').click();
  await expect(button(page, '白')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '外周').click();
  await button(page, '元に戻す').click();
  await expect(button(page, '外周')).toHaveAttribute('aria-pressed', 'false');
  await expect(save).toBeEnabled();
  const stage = page.getByRole('group', { name: /^メインプレビュー/ }).locator('canvas');
  const pixels = () => stage.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const edited = await pixels();
  const compare = button(page, '元画像と比較');
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  await expect(compare).toHaveText('元画像を表示中');
  await expect.poll(async () => (await pixels()) !== edited).toBe(true);
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await pixels()) === edited).toBe(true);
  // Changing a setting ends the comparison.
  await compare.click();
  await button(page, 'バウンス').click();
  await expect(compare).toHaveAttribute('aria-pressed', 'false');
});

test('AI切り抜き済みのプロジェクトで単色透過を使うと注意を出す', async ({ page }) => {
  const width = 1024;
  const project = captureProject({
    width, height: width, canvas: {} as HTMLCanvasElement, baseName: 'dark', fileName: dark.name,
    format: 'svg', sourceFile: new File([svg], dark.name, { type: dark.mimeType }),
  }, {
    settings: { ...createDefaultSettings('dark'), cutoutEnabled: true },
    isCustomEmojiName: false, hasCustomDuration: false, activeTab: 'editor',
    previewTheme: 'dark', sourceView: 'live', maskEditMode: false,
  }, packMask(createCutoutMask(width, width, new Uint8Array(width * width).fill(255))));
  const binary = await encodeProject(project);
  await page.getByLabel('プロジェクトファイル').setInputFiles({
    buffer: Buffer.from(await binary.arrayBuffer()), name: 'ai.slackshark', mimeType: 'application/octet-stream',
  });
  await button(page, '色指定').click();
  const note = page.getByText(/AIで消した背景と単色透過を併用中/);
  await expect(note).toBeVisible();
  await button(page, 'オフ').click();
  await expect(note).toBeHidden();
});

test('日本語入力と保存名を案内し、履歴から編集可能な文字とパック選択を戻す', async ({ page }) => {
  await button(page, '文字から作る').click();
  const name = page.getByLabel('Slack絵文字名', { exact: true });
  await name.fill('感謝');
  await expect(page.getByText(/日本語や記号は名前に使えません/)).toBeVisible();
  await expect(page.getByText('stamp_static.png', { exact: true })).toBeVisible();
  await name.fill('感謝_2');
  await expect(page.getByText(/日本語・空白・記号は名前に使えないため除かれます/)).toBeVisible();
  await expect(page.getByText('2.png', { exact: true })).toBeVisible();
  await name.fill('thanks');
  await expect(page.getByText(/除かれます/)).toBeHidden();
  await name.fill('Team OK!');
  await expect(page.getByText(/除かれます/)).toBeVisible();
  await expect(page.getByText('team_ok.png', { exact: true })).toBeVisible();
  await name.press('Enter');
  await expect(name).toHaveValue('team_ok');
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /絵文字パックを編集/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ぺこり', exact: true }).click();
  await page.getByLabel('ぺこりの絵文字名').fill('custom');
  await page.keyboard.press('Escape');
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'PNG保存').click()]);
  expect(file.suggestedFilename()).toBe('team_ok.png');
  await button(page, 'プロジェクト').click();
  await expect(button(page, 'team_ok を再編集').locator('img')).toBeVisible();
  await page.reload();
  await button(page, 'プロジェクト').click();
  await button(page, 'team_ok を再編集').click();
  await expect(page.getByLabel('スタンプ文字')).toHaveValue('了解');
  await name.focus();
  await expect(page.getByText('最近の作品に同じ名前があります。')).toBeVisible();
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /絵文字パックを編集/ }).click();
  await expect(page.getByLabel('ぺこりの絵文字名')).toHaveValue('custom');
  await page.keyboard.press('Escape');
  await button(page, 'プロジェクト').click();
  await button(page, 'team_ok を履歴から削除').click();
  const confirm = page.getByRole('alertdialog', { name: '最近の作品から削除しますか？' });
  await expect(confirm).toContainText('team_ok');
  await confirm.getByRole('button', { name: '削除する' }).click();
  await expect(button(page, 'team_ok を再編集')).toHaveCount(0);
});

test('ヘッダーから定番ZIPをキャンセルして再試行する', async ({ page }) => {
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  const files: string[] = [];
  page.on('download', file => files.push(file.suggestedFilename()));
  const start = async () => {
    await page.getByRole('button', { name: /ほかの保存/ }).click();
    await page.getByRole('menuitem', { name: /定番7点を保存/ }).click();
  };
  await start();
  await button(page, 'ZIPを中止').click();
  await start();
  const file = await page.waitForEvent('download');
  const entries = unzipSync(await readFile(await file.path()));
  expect(Object.keys(entries)).toHaveLength(7);
  expect(Object.keys(entries).some(name => name.endsWith('_nod_1200ms.gif'))).toBe(true);
  expect(files).toHaveLength(1);
  await button(page, 'Slack登録チェックリスト').click();
  await expect(page.getByRole('dialog').locator('img')).toHaveCount(7);
});

test('スマホで調整中も2テーマの実寸プレビューを表示する', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 650 });
  await page.getByLabel('画像ファイルアップロード').setInputFiles(dark);
  const panel = page.getByRole('navigation', { name: '編集パネル' });
  for (const label of ['背景を消す', '調整', 'モーション']) {
    const tab = panel.getByRole('button', { name: label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'location');
    // Two actual-size swatches, plus a larger live pair while a panel is open.
    await expect(panel.locator('canvas')).toHaveCount(4);
    const sizes: number[] = [];
    for (const canvas of await panel.locator('canvas').all()) {
      await expect(canvas).toBeInViewport({ ratio: 1 });
      const box = (await canvas.boundingBox())!;
      expect(box.width).toBe(box.height);
      sizes.push(box.width);
    }
    expect(sizes.sort((x, y) => x - y)).toEqual([32, 32, 112, 112]);
    // The setting being edited stays visible above the fixed preview.
    const bar = (await panel.boundingBox())!;
    expect(bar.y).toBeGreaterThan(650 * 0.55);
  }
  await panel.getByRole('button', { name: /実寸プレビュー/ }).click();
  await expect(panel.locator('canvas')).toHaveCount(2);
  await expect(button(page, '元画像と比較')).toBeInViewport();
});

test('履歴は8件まで残し、自動保存をオフにすると別タブでも新しい作品を記録しない', async ({ page, context }) => {
  await button(page, '文字から作る').click();
  const name = page.getByLabel('Slack絵文字名', { exact: true });
  for (let i = 0; i < 9; i++) {
    await name.fill('stamp_' + i);
    await Promise.all([page.waitForEvent('download'), button(page, 'PNG保存').click()]);
  }
  await button(page, 'プロジェクト').click();
  const list = page.getByRole('region', { name: '最近の作品' });
  await expect(list.getByRole('button', { name: /を再編集/ })).toHaveCount(8);
  await expect(button(page, 'stamp_8 を再編集')).toBeVisible();
  await expect(button(page, 'stamp_0 を再編集')).toHaveCount(0);
  await expect(page.getByText(/自動保存済み ·/)).toBeVisible();
  const second = await context.newPage();
  await second.goto('./');
  await button(second, '続きから').click();
  await expect(second.getByLabel('Slack絵文字名', { exact: true })).toHaveValue('stamp_8');
  // Clearing the draft and gallery commits asynchronously before the
  // checked state changes. Assert the setting after the transaction.
  const preference = page.getByLabel('このブラウザに自動保存');
  await preference.click();
  await page.getByRole('alertdialog', { name: '自動保存をオフにしますか？' })
    .getByRole('button', { name: 'オフにして削除' }).click();
  await expect(preference).not.toBeChecked();
  await expect(second.getByText(/別のタブで自動保存がオフ/)).toBeVisible();
  await second.getByLabel('スタンプ文字').fill('感謝');
  await Promise.all([second.waitForEvent('download'), button(second, 'PNG保存').click()]);
  await second.close();
  await page.getByLabel('このブラウザに自動保存').check();
  await expect(page.getByText(/自動保存済み ·/)).toBeVisible();
  await expect(list.getByRole('button', { name: /を再編集/ })).toHaveCount(0);
});

test('選択した周期を標準に戻すと次の動きにも標準値を使い、取り消しとやり直しもできる', async ({ page }) => {
  await button(page, '文字から作る').click();
  await button(page, 'うなずき').click();
  const seconds = page.getByLabel('周期 (秒) 数値入力');
  await seconds.fill('0.48');
  await button(page, '標準の周期に戻す').click();
  await expect(seconds).toHaveValue('1.2');
  await button(page, '元に戻す').click();
  await expect(seconds).toHaveValue('0.48');
  await button(page, 'やり直す').click();
  await expect(seconds).toHaveValue('1.2');
  await button(page, 'ぺこり').click();
  await expect(seconds).toHaveValue('1.6');
});
