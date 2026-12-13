import { expect, test } from '@playwright/test';

for (const touch of [false, true]) {
  test.describe(touch ? 'タップ' : 'マウスオーバー', () => {
    if (touch) {
      test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
    }

    test('左上のサメだけが16通りに動き、1周後は元のロゴに戻る', async ({ page }) => {
      await page.goto('./');
      await page.getByRole('button', { name: 'スキップして始める' }).click();
      const logo = page.getByRole('img', { name: 'Slack Shark', exact: true });
      const animation = page.locator('header canvas');
      const frame = () => animation.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      const actions: string[] = [];
      page.on('filechooser', () => actions.push('filechooser'));
      page.on('framenavigated', () => actions.push('navigation'));
      page.on('popup', () => actions.push('popup'));
      page.on('download', () => actions.push('download'));

      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 10_000);
      const frames = new Set<string>();
      for (let i = 0; i < 16; i++) {
        // Sample every random choice deterministically, including both spin directions.
        await page.evaluate(value => { Math.random = () => value; }, (i + 0.5) / 16);
        if (touch) await logo.tap();
        else await logo.hover();
        await expect(animation).toBeVisible();
        const start = await frame();
        await page.clock.fastForward(100);
        const moving = await frame();
        expect(moving, `motion ${i + 1}`).not.toBe(start);
        frames.add(moving);
        await page.clock.fastForward(2000);
        await expect(animation).toBeHidden();
        await expect(logo).toHaveCSS('opacity', '1');
        if (!touch) await page.mouse.move(0, 0);
      }
      expect(frames.size).toBe(16);
      expect(actions).toEqual([]);
      expect(await page.pageErrors()).toEqual([]);
    });
  });
}
