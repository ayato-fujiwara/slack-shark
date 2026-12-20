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
  const save = header.getByRole('button', { name: 'GIF保存' });
  const more = header.getByRole('button', { name: /ほかの保存/ });
  const toggle = header.getByRole('button', { name: /^ヘッダーを/ });
  await expect(save).toBeEnabled();
  await expect(logo).toHaveCSS('width', '56px');
  const first = (await open.boundingBox())!;
  const second = (await save.boundingBox())!;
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
  await expect(header.getByRole('status')).toContainText('/128KB');
  expect(await header.getByRole('status').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(save).toBeEnabled();
  // The save menu stays reachable from the folded header.
  await more.tap();
  const menu = page.getByRole('menu', { name: 'ほかの保存' });
  await expect(menu.getByRole('menuitem')).toHaveCount(6);
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await toggle.tap();
  await expect(more).toBeVisible();
  await page.evaluate(() => window.scrollBy(0, 30));
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.tap();
  await expect(more).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(logo).toHaveCSS('width', '56px');
  await expect(more).toBeVisible();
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
    await expect(page.getByText(/大きさ 150%/)).toBeVisible();
    expect(await viewport()).toEqual(initial);
    await gesture(i => [{ x: 15, y: 430 - 10 * i }]);
    await expect.poll(async () => (await viewport()).pageTop).toBeGreaterThan(initial.pageTop);
  }

  await page.getByRole('button', { name: '表示', exact: true }).tap();
  await page.getByRole('button', { name: 'Split', exact: true }).tap();
  await page.keyboard.press('Escape');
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

test('調整からツアーを開いても案内の対象は固定ヘッダーの下に見える', async ({ page }) => {
  await page.goto('./');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('スキップして始める').tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  await expect(button('GIF保存')).toBeEnabled();
  await button('調整').tap();
  await button('ヘッダーを展開').tap();
  await button('チュートリアルを表示').tap();
  for (const area of ['motion-dock', 'canvas-tools', 'inspector-dock']) {
    const target = page.locator(`[data-tour="${area}"]`);
    await expect(target).toBeInViewport();
    await expect.poll(() => target.evaluate(el =>
      el.getBoundingClientRect().top >= document.querySelector('header')!.getBoundingClientRect().bottom,
    )).toBe(true);
    await button('次へ →').tap();
  }
  await expect(page.locator('[data-tour="export-actions"]')).toBeInViewport();
  await button('完了').tap();
  await expect(button('調整')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#adjust-settings')).toBeInViewport();
  await expect(button('チュートリアルを表示')).toBeFocused();
  expect(await page.pageErrors()).toEqual([]);
});

test('ZIP保存後もチェックリストの下に各パネルの先頭が見える', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  await page.getByRole('button', { name: /ほかの保存/ }).tap();
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /定番7点を保存/ }).tap(),
  ]);
  await expect(page.getByRole('button', { name: 'Slack登録チェックリスト' })).toBeVisible();
  for (const label of ['調整', '背景を消す', 'モーション']) {
    const tab = page.getByRole('navigation', { name: '編集パネル' }).getByRole('button', { name: label });
    await tab.tap();
    const id = await tab.getAttribute('aria-controls');
    await expect.poll(() => page.locator('#' + id).evaluate(el => {
      const top = el.getBoundingClientRect().top;
      return top >= document.querySelector('.zip-checklist')!.getBoundingClientRect().bottom && top < innerHeight;
    })).toBe(true);
  }
  expect(await page.pageErrors()).toEqual([]);
});

test('モーションは横1列に並び、指で押す操作対象は44px以上になる', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
  const tiles = page.locator('[data-tour="motion-dock"] button:has(canvas)');
  const preview = page.getByRole('group', { name: /^メインプレビュー/ }).locator('canvas');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 664 });
    const rows = await tiles.evaluateAll(buttons =>
      [...new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top)))]);
    expect(rows, `rows at ${width}`).toHaveLength(1);
    // One row leaves room for the canvas on the first screen.
    await expect(preview).toBeInViewport({ ratio: 0.5 });
    for (const label of [undefined, '調整', '背景を消す']) {
      if (label) await page.getByRole('navigation', { name: '編集パネル' }).getByRole('button', { name: label }).tap();
      const small = await page.evaluate(() => {
        const controls = [...document.querySelectorAll<HTMLInputElement>('button,input,select,textarea')];
        return controls.flatMap(control => {
          const box = control.getBoundingClientRect();
          if (!box.width || !box.height) return [];
          // A header control keeps its drawn size and extends its tap area; a checkbox is tapped through its label.
          const extra = getComputedStyle(control, '::before');
          const label = control.type === 'checkbox' ? control.closest('label')?.getBoundingClientRect() : undefined;
          const area = extra.position === 'absolute' ? { width: parseFloat(extra.width), height: parseFloat(extra.height) } : label;
          const width = Math.max(box.width, area?.width ?? 0);
          const height = Math.max(box.height, area?.height ?? 0);
          const name = control.getAttribute('aria-label') || control.textContent || control.type;
          return width < 44 || height < 44 ? [`${name}: ${Math.round(width)}×${Math.round(height)}`] : [];
        });
      });
      expect(small, `${label ?? '全体'} at ${width}`).toEqual([]);
      const keyboardInputs = await page.locator('[data-tour="inspector-dock"] input:visible').evaluateAll(inputs =>
        inputs.filter(input => /^(text|number)$/.test((input as HTMLInputElement).type) &&
          parseFloat(getComputedStyle(input).fontSize) < 16).map(input => input.getAttribute('aria-label')));
      expect(keyboardInputs, `inputs at ${width}`).toEqual([]);
    }
    await page.getByRole('button', { name: /実寸プレビュー/ }).tap();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const last = tiles.last();
  await last.tap();
  await expect(last).toHaveAttribute('aria-pressed', 'true');
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await page.pageErrors()).toEqual([]);
});

test('パネルは名前どおりの中身で、見出しから始まる', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).tap();
  await page.getByText('イラスト (.ai)', { exact: true }).tap();
  await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
  const nav = page.getByRole('navigation', { name: '編集パネル' });
  const period = page.getByRole('slider', { name: '周期 (秒)' });
  const scale = page.getByRole('slider', { name: 'スケール' });
  const below = (selector: string) => page.evaluate(sel => {
    const top = document.querySelector(sel)!.getBoundingClientRect().top;
    return top - document.querySelector('header')!.getBoundingClientRect().bottom;
  }, selector);

  // モーション: the speed of the chosen motion is on the first screen, above the live preview.
  await nav.getByRole('button', { name: 'モーション', exact: true }).tap();
  await expect(period).toBeInViewport({ ratio: 1 });
  expect(await period.evaluate(el =>
    el.getBoundingClientRect().bottom <= document.querySelector('.mobile-live-preview')!.getBoundingClientRect().top)).toBe(true);
  await expect(scale).toBeHidden();

  // 背景を消す / 調整: start at the heading, right under the folded header.
  for (const [label, id] of [['背景を消す', '#cutout-settings'], ['調整', '#adjust-settings']] as const) {
    await nav.getByRole('button', { name: label, exact: true }).tap();
    await expect(page.locator('header')).toHaveAttribute('data-compact', 'true');
    await expect.poll(() => below(id)).toBeGreaterThanOrEqual(0);
    await expect.poll(() => below(id)).toBeLessThan(12);
    await expect(period).toBeHidden();
  }
  await expect(scale).toBeInViewport();
  expect(await page.pageErrors()).toEqual([]);
});
