import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { GifReader } from 'omggif';

test('インストール範囲内でオフライン起動し、サンプルからGIFを保存できる', async ({ page, context, baseURL }) => {
  await page.goto('./');
  const manifest = await page.evaluate(async () => {
    const url = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
    const data = await (await fetch(url)).json();
    const icons = await Promise.all(data.icons.map(async ({ src }: { src: string }) => {
      const image = new Image();
      image.src = new URL(src, url).href;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }));
    return {
      start: new URL(data.start_url, url).href,
      scope: new URL(data.scope, url).href,
      display: data.display,
      icons,
    };
  });
  expect(manifest).toEqual({
    start: baseURL, scope: baseURL, display: 'standalone', icons: [[192, 192], [512, 512]],
  });
  const installed = await page.evaluate(async () => {
    const { scope } = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const cache = await caches.open(keys.find(key => key.startsWith('slack-shark:' + scope))!);
    return { scope, files: (await cache.keys()).map(request => request.url) };
  });
  expect(installed.scope).toBe(baseURL);
  expect(installed.files.some(path => path.endsWith('/index.html'))).toBe(true);
  expect(installed.files.some(path => /\.wasm|\.onnx|heic-to/.test(path))).toBe(false);
  expect(installed.files.every(path => path.startsWith(baseURL!))).toBe(true);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  await context.setOffline(true);
  await page.goto('./?offline=1');
  await page.getByRole('button', { name: 'スキップして始める' }).click();
  await page.getByText('イラスト (.ai)', { exact: true }).click();
  await page.getByRole('button', { name: 'うなずき', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'GIF保存', exact: true }).click(),
  ]);
  const gif = new GifReader(await readFile(await download.path()));
  expect(gif.numFrames()).toBeGreaterThan(1);
  expect(await page.pageErrors()).toEqual([]);
});
