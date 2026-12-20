import { expect, it, vi } from 'vitest';
import { loadHeicFile } from '../lib/loaders/heicLoader';
import { loadRasterOrSvg } from '../lib/loaders/rasterLoader';

const { heicTo, loaded } = vi.hoisted(() => ({ heicTo: vi.fn(), loaded: vi.fn() }));
vi.mock('heic-to', () => { loaded(); return { heicTo }; });
vi.mock('../lib/loaders/rasterLoader', () => ({ loadRasterOrSvg: vi.fn() }));

it('only imports the HEIC converter after a native decode failure', async () => {
  const decode = vi.mocked(loadRasterOrSvg);
  const input = new Blob(['original']);
  const png = new Blob(['converted']);
  const image = { canvas: {} as HTMLCanvasElement, fileName: 'a.heic', baseName: 'a',
    format: 'png' as const, width: 10, height: 20 };
  decode.mockResolvedValueOnce(image);
  expect(await loadHeicFile(input, 'a.heic', 'a')).toEqual({ ...image, format: 'heic' });
  expect(decode.mock.calls[0][0]).toBe(input);
  expect(loaded).not.toHaveBeenCalled();
  heicTo.mockResolvedValueOnce(png);
  decode.mockRejectedValueOnce(new Error('Unsupported')).mockResolvedValueOnce(image);
  expect((await loadHeicFile(input, 'a.heic', 'a')).format).toBe('heic');
  expect(heicTo).toHaveBeenCalledWith({ blob: input, type: 'image/png' });
  expect(decode.mock.calls[2][0]).toBe(png);
});
