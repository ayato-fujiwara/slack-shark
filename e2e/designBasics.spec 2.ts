import { expect, test, type Page } from '@playwright/test';

const tiles = (page: Page) => page.locator('[data-tour="motion-dock"] button:has(canvas)');

async function openSample(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'スキップして始める' }).click();
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
}

/** Names of the motion samples whose pixels change over a third of a second. */
async function movingTiles(page: Page) {
  const read = () => tiles(page).evaluateAll(buttons => buttons.map(button => {
    const canvas = button.querySelector('canvas')!;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 0;
    for (let i = 0; i < data.length; i += 16) hash = (hash * 31 + data[i] + data[i + 3]) | 0;
    return [button.textContent!.trim(), hash] as const;
  }));
  const before = await read();
  await page.waitForTimeout(350);
  const after = await read();
  return before.filter(([, hash], i) => after[i][1] !== hash).map(([name]) => name);
}

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test('編集画面の文字は12px以上、操作部品は24px以上になる', async ({ page }) => {
  await openSample(page);
  for (const name of [/^詳細/, /色調補正/, /GIFエンコード設定/]) await page.getByRole('button', { name }).click();
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const found = await page.evaluate(() => {
      const shown = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };
      const text: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        const value = walker.currentNode.textContent!.trim();
        if (!value || !parent || !shown(parent)) continue;
        const size = parseFloat(getComputedStyle(parent).fontSize);
        if (size < 12) text.push(`${value.slice(0, 16)}: ${size}px`);
      }
      const controls = [...document.querySelectorAll<HTMLInputElement>('button,input,select,textarea')].filter(shown).flatMap(control => {
        // A checkbox is pressed through its label.
        const label = control.type === 'checkbox' ? control.closest('label')?.getBoundingClientRect() : undefined;
        const box = control.getBoundingClientRect();
        const width = Math.max(box.width, label?.width ?? 0);
        const height = Math.max(box.height, label?.height ?? 0);
        const name = control.getAttribute('aria-label') || control.textContent || control.type;
        return width < 24 || height < 24 ? [`${name}: ${Math.round(width)}×${Math.round(height)}`] : [];
      });
      return { text, controls, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    expect(found, `at ${width}`).toEqual({ text: [], controls: [], overflow: false });
  }
});

test('見本は選択中とポインターを載せたものだけが動く', async ({ page }) => {
  await openSample(page);
  await page.mouse.move(700, 500);
  expect(await movingTiles(page)).toEqual(['回転']);
  await tiles(page).filter({ hasText: 'バウンス' }).hover();
  expect(await movingTiles(page)).toEqual(['回転', 'バウンス']);
  await page.mouse.move(700, 500);
  // The sample returns to its still frame on the next paint.
  await expect.poll(() => movingTiles(page)).toEqual(['回転']);
  // Every still frame shows the subject.
  const blank = await tiles(page).evaluateAll(buttons => buttons.filter(button => {
    const canvas = button.querySelector('canvas')!;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 32) opaque++;
    return opaque < canvas.width * canvas.height * 0.03;
  }).map(button => button.textContent));
  expect(blank).toEqual([]);
});

test.describe('動きを減らす設定', () => {
  test.use({ reducedMotion: 'reduce' });
  test('選択中の1つ以外の見本は動かない', async ({ page }) => {
    await openSample(page);
    await tiles(page).filter({ hasText: 'バウンス' }).hover();
    expect(await movingTiles(page)).toEqual(['回転']);
    await tiles(page).filter({ hasText: 'スイング' }).click();
    await page.mouse.move(700, 500);
    await expect(page.getByRole('button', { name: 'GIF保存' })).toBeEnabled();
    expect(await movingTiles(page)).toEqual(['スイング']);
  });
});
