import { expect, test } from '@playwright/test';
import { getAnimationMeta, MOTION_PRESETS } from '../src/lib/animations/registry';

const choices = [...MOTION_PRESETS, getAnimationMeta('spin')];

for (const touch of [false, true]) {
  test.describe(touch ? 'タップ' : 'マウスオーバー', () => {
    if (touch) {
      test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
    }

    test(`左上のサメだけが${choices.length}通りに動き、1周後は元のロゴに戻る`, async ({ page }) => {
      // The header can be interactive before the logo PNG arrives on a cold load.
      let releaseImage!: () => void;
      const pendingImage = new Promise<void>(resolve => { releaseImage = resolve; });
      await page.route('**/samples/shark-vector-thumb.png', async route => {
        await pendingImage;
        await route.continue();
      });
      await page.goto('./', { waitUntil: 'domcontentloaded' });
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
      for (const [i, preset] of choices.entries()) {
        // Sample every random choice deterministically, including both spin directions.
        await page.evaluate(value => { Math.random = () => value; }, (i + 0.5) / choices.length);
        if (touch) await logo.tap();
        else await logo.hover();
        if (i === 0) releaseImage();
        await expect(animation).toBeVisible();
        const start = await frame();
        const duration = Math.round(preset.defaultDurationSec * 1000);
        const sampleAt = Math.round(duration * 0.2);
        await page.clock.fastForward(sampleAt);
        const moving = await frame();
        expect(moving, preset.label).not.toBe(start);
        frames.add(moving);
        await page.clock.fastForward(duration - sampleAt + 50);
        await expect(animation).toBeHidden();
        await expect(logo).toHaveCSS('opacity', '1');
        if (!touch) await page.mouse.move(0, 0);
      }
      expect(frames.size).toBe(choices.length);
      expect(actions).toEqual([]);
      expect(await page.pageErrors()).toEqual([]);
    });
  });
}

test('マウスを乗せたままクリックすると、サメがもう一度動く', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).click();
  const logo = page.getByRole('img', { name: 'Slack Shark', exact: true });
  const animation = page.locator('header canvas');
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 10_000);

  await logo.hover();
  await expect(animation).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(animation).toBeHidden();

  for (let i = 0; i < 2; i++) {
    await logo.click();
    await expect(animation).toBeVisible();
    await page.clock.fastForward(10_000);
    await expect(animation).toBeHidden();
  }
});
