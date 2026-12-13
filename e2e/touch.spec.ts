import { expect, test, type Locator } from '@playwright/test';

test.use({
  viewport: { width: 390, height: 664 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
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
