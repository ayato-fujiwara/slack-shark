import { expect, test, type Locator } from '@playwright/test';
import { ANIMATION_PRESETS } from '../src/lib/animations/registry';

test.use({
  viewport: { width: 390, height: 664 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

test('スマホのヘッダーは2行を揃え、スクロール中も開く・容量・保存を残す', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  const header = page.locator('header');
  const logo = header.getByRole('img', { name: 'Slack Shark' });
  const open = header.getByRole('button', { name: '開く…', exact: true });
  const png = header.getByRole('button', { name: 'PNG', exact: true });
  const save = header.getByRole('button', { name: 'GIF保存' });
  const toggle = header.getByRole('button', { name: /^ヘッダーを/ });
  await expect(save).toBeEnabled();
  await expect(logo).toHaveCSS('width', '56px');
  const first = (await open.boundingBox())!;
  const second = (await png.boundingBox())!;
  expect(first.x).toBe(second.x);
  expect(first.y + first.height).toBeLessThan(second.y);
  const shark = (await logo.boundingBox())!;
  expect(shark.x + shark.width).toBeLessThan(first.x);
  expect(shark.y + shark.height / 2).toBeCloseTo((first.y + second.y + second.height) / 2);

  const dock = page.locator('[data-tour="motion-dock"]');
  const start = (await dock.boundingBox())!.y;
  await page.evaluate(() => window.scrollTo(0, 160));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(logo).toHaveCSS('width', '28px');
  expect(await header.boundingBox()).toMatchObject({ y: 0, height: 48 });
  expect((await dock.boundingBox())!.y).toBeCloseTo(start - 160);
  await expect(open).toBeVisible();
  await expect(header.getByRole('status')).toContainText('128 KB');
  await expect(save).toBeEnabled();
  await expect(png).toBeHidden();
  await toggle.tap();
  await expect(png).toBeVisible();
  await page.evaluate(() => window.scrollBy(0, 30));
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.tap();
  await expect(png).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(logo).toHaveCSS('width', '56px');
  await expect(png).toBeVisible();
  expect(await page.pageErrors()).toEqual([]);
});

test('「すべて」の全タイルにモーションの見本と名前が収まる', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  const dock = page.locator('[data-tour="motion-dock"]');
  const tiles = dock.locator('button:has(canvas)');
  const presets = ANIMATION_PRESETS.filter(preset => preset.id !== 'original');
  await dock.getByRole('button', { name: 'リアクション' }).tap();
  await expect(tiles).toHaveText(presets.filter(p => p.category === 'reaction').map(p => p.label));
  await dock.getByRole('button', { name: 'すべて' }).tap();
  await expect(tiles).toHaveText(presets.map(p => p.label));
  for (const width of [640, 320, 360, 390]) {
    await page.setViewportSize({ width, height: 664 });
    const clipped = await tiles.evaluateAll(buttons => buttons.filter(button => {
      const tile = button.getBoundingClientRect();
      const preview = button.querySelector('canvas')!.getBoundingClientRect();
      const label = button.querySelector('span')!;
      const name = label.getBoundingClientRect();
      return preview.top < tile.top || preview.bottom > name.top || name.bottom > tile.bottom ||
        label.scrollWidth > label.clientWidth ||
        tile.bottom > button.parentElement!.getBoundingClientRect().bottom;
    }).map(button => button.textContent));
    expect(clipped).toEqual([]);
  }
  const last = tiles.last();
  await last.tap();
  await expect(last).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
  expect(await page.pageErrors()).toEqual([]);
});

// WebKit exposes gesture events but Playwright cannot drive two fingers there.
async function checkGestureHandling(area: Locator, handled: boolean) {
  await expect(area).toHaveCSS('touch-action', handled ? 'none' : 'auto');
  const prevented = await area.evaluate(node =>
    ['gesturestart', 'gesturechange', 'touchmove'].map(type => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      node.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  );
  expect(prevented).toEqual([handled, handled, handled]);
}

test('タッチ操作をメインとSplitの画像内だけで処理する', async ({ page, browserName }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
  const preview = page.getByRole('group', { name: /^メインプレビュー/ });
  await checkGestureHandling(preview, true);
  await checkGestureHandling(page.locator('header'), false);

  if (browserName === 'chromium') {
    await preview.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const viewport = () => page.evaluate(() => {
      const { scale, pageTop, pageLeft } = window.visualViewport!;
      return { scale, pageTop, pageLeft };
    });
    const initial = await viewport();
    const { x, y } = await preview.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    const client = await page.context().newCDPSession(page);
    const gesture = async (points: (step: number) => { x: number; y: number }[]) => {
      for (let i = 0; i <= 8; i++) {
        await client.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: points(i).map((point, id) => ({ ...point, id })),
        });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await gesture(i => [{ x: x + 3 * i, y: y - 3 * i }]);
    await expect(preview).toHaveAccessibleName(/位置 X 12 Y -12。/);
    expect(await viewport()).toEqual(initial);
    await gesture(i => [{ x: x - 40 - 2.5 * i, y }, { x: x + 40 + 2.5 * i, y }]);
    await expect(page.getByText(/SCALE 150%/)).toBeVisible();
    expect(await viewport()).toEqual(initial);
    await gesture(i => [{ x: 15, y: 430 - 10 * i }]);
    await expect.poll(async () => (await viewport()).pageTop).toBeGreaterThan(initial.pageTop);
  }

  await page.getByRole('button', { name: 'Split', exact: true }).tap();
  await checkGestureHandling(page.getByRole('group', { name: /^ダーク背景のプレビュー/ }), true);
  await checkGestureHandling(page.getByRole('group', { name: /^ライト背景のプレビュー/ }), true);
  expect(await page.pageErrors()).toEqual([]);
});

test('折りたたみヘッダーで容量超過になっても左右のボタンと重ならない', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  const header = page.locator('header');
  await header.getByRole('button', { name: 'サンプル' }).tap();
  await page.getByRole('menuitem', { name: /写真 \(\.jpg\)/ }).tap();
  await page.getByRole('button', { name: '全体を使う' }).tap();
  await page.getByLabel('周期 (秒) 数値入力').fill('3');
  await page.getByLabel('スケール 数値入力').fill('165');
  await page.getByRole('button', { name: /GIFエンコード設定/ }).tap();
  await page.getByRole('checkbox', { name: '128KB未満に自動最適化' }).uncheck();
  const save = header.getByRole('button', { name: 'GIF保存' });
  await expect(save).toBeDisabled();
  await page.evaluate(() => window.scrollTo(0, 220));
  await expect(header).toHaveAttribute('data-compact', 'true');

  const open = header.getByRole('button', { name: '開く…', exact: true });
  const info = header.locator('.header-info');
  for (const width of [320, 354, 355, 379, 380, 390]) {
    await page.setViewportSize({ width, height: 664 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, `width=${width}`).toBe(false);
    const openBox = (await open.boundingBox())!;
    const infoBox = (await info.boundingBox())!;
    const saveBox = (await save.boundingBox())!;
    expect(openBox.x + openBox.width, `left overlap @${width}`).toBeLessThanOrEqual(infoBox.x);
    expect(infoBox.x + infoBox.width, `right overlap @${width}`).toBeLessThanOrEqual(saveBox.x);
  }
  expect(await page.pageErrors()).toEqual([]);
});
