import { readFile } from 'node:fs/promises';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';

const images = ['e2e/fixtures/opaque.png', 'public/samples/shark-photo.jpg'];

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function download(control: Locator) {
  const [result] = await Promise.all([control.page().waitForEvent('download'), control.click()]);
  return readFile(await result.path());
}

function delays(bytes: Uint8Array) {
  expect(bytes.length).toBeLessThan(131072);
  const gif = new GifReader(bytes);
  expect([gif.width, gif.height]).toEqual([128, 128]);
  expect(gif.numFrames()).toBeLessThanOrEqual(50);
  return Array.from({ length: gif.numFrames() }, (_, i) => gif.frameInfo(i).delay * 10);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await button(page, 'スキップして始める').click();
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test('絵文字パックで重複を取り除き、名前・周期・実際のZIP一覧を照合する', async ({ page }) => {
  // Intercept writes in this document so the user's clipboard is untouched.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText(text: string) { document.body.dataset.copied = text; },
      async write(items: ClipboardItem[]) {
        const png = await items[0].getType('image/png');
        const header = new DataView(await png.arrayBuffer());
        document.body.dataset.copied = [png.type, header.getUint32(16), header.getUint32(20)].join(' ');
      },
    } });
  });
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /PNGをコピー/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'image/png 128 128');
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /絵文字パックを編集/ }).click();
  const dialog = page.getByRole('dialog');
  const save = button(page, 'パックをZIP保存');
  await expect(save).toBeDisabled();
  for (const name of ['うなずき', 'ぺこり', '静止画']) {
    await dialog.getByRole('button', { name, exact: true }).click();
  }
  const nod = dialog.getByLabel('うなずきの絵文字名');
  await dialog.getByLabel('共通の接頭辞').fill('team');
  await nod.fill('了解');
  await expect(save).toBeDisabled();
  await nod.fill('THANKS');
  await dialog.getByLabel('ぺこりの絵文字名').fill('thanks');
  await expect(dialog.getByText('パック内で名前が重複しています。')).toHaveCount(2);
  await expect(save).toBeDisabled();
  await nod.fill('ok');
  await dialog.getByLabel('うなずきの周期（秒）').fill('0.88');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /ほかの保存/ }).click();
  await page.getByRole('menuitem', { name: /絵文字パックを編集/ }).click();
  await expect(nod).toHaveValue('ok');
  const archive = unzipSync(await download(save));
  expect(Object.keys(archive).sort()).toEqual(['team_ok.gif', 'team_static.png', 'team_thanks.gif']);
  expect(delays(archive['team_ok.gif']).reduce((a, b) => a + b, 0)).toBe(880);
  expect(delays(archive['team_thanks.gif']).reduce((a, b) => a + b, 0)).toBe(1600);
  expect(archive['team_static.png'].length).toBeLessThan(131072);

  await button(page, 'Slack登録チェックリスト').click();
  await expect(dialog.locator('img')).toHaveCount(3);
  await dialog.getByRole('checkbox', { name: 'team_ok を登録済みにする' }).check();
  await expect(dialog.getByRole('status')).toHaveText('1 / 3');
  for (const name of ['team_ok', ':team_ok:']) {
    await button(page, name + ' をコピー').click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', name);
  }
  await page.keyboard.press('Escape');
  await button(page, 'Slack登録チェックリスト').click();
  await expect(dialog.getByRole('status')).toHaveText('1 / 3');
});

test('複数画像を現在の動きと周期でまとめて書き出す', async ({ page }) => {
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await button(page, 'うなずき').click();
  await page.getByLabel('周期 (秒) 数値入力').fill('0.48');
  await page.getByLabel('画像ファイルアップロード').setInputFiles(images);
  const files = unzipSync(await download(button(page, '一括変換してZIP保存')));
  expect(Object.keys(files).sort()).toEqual(['opaque_nod_480ms.gif', 'shark-photo_nod_480ms.gif']);
  for (const bytes of Object.values(files)) {
    expect(delays(bytes).reduce((a, b) => a + b, 0)).toBe(480);
  }
  await expect(page.getByLabel('周期 (秒) 数値入力')).toHaveValue('0.48');
});

test('狭幅で複数画像をドロップし、コマを並べ替えると指定した表示時間も移動して保存される', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 664 });
  await page.getByRole('main').evaluate(async target => {
    const dataTransfer = new DataTransfer();
    for (const name of ['shark-vector-thumb.png', 'shark-photo.jpg']) {
      const body = await (await fetch('samples/' + name)).blob();
      dataTransfer.items.add(new File([body], name, { type: body.type }));
    }
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  await button(page, 'コマ結合GIF作成').click();
  await page.getByLabel('1コマ目の表示時間（ミリ秒）').fill('35');
  await expect(button(page, '結合して開く')).toBeDisabled();
  await page.getByLabel('1コマ目の表示時間（ミリ秒）').fill('120');
  await page.getByLabel('2コマ目の表示時間（ミリ秒）').fill('450');
  await button(page, '2コマ目を上へ').click();
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button(page, '結合して開く').click();
  expect(delays(await download(button(page, 'GIF保存')))).toEqual([450, 120]);
});
