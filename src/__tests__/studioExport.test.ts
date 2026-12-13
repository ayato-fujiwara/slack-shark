import { describe, expect, it, vi } from 'vitest';
import { outputProblem } from '../lib/export/outputCheck';
import { SLACK_EMOJI_MAX_BYTES, verifyGifBytes } from '../lib/export/gifVerifier';
import { createImageDownloader } from '../lib/export/zipExporter';

describe('single and starter pack export checks', () => {
  it('suppresses only rapid repeats of the same image and file name', () => {
    const save = vi.fn();
    const download = createImageDownloader(save);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      expect(download('blob:1', 'image.gif')).toBe(true);
      clock.mockReturnValue(40);
      expect(download('blob:1', 'image.gif')).toBe(false);
      clock.mockReturnValue(500);
      expect(download('blob:1', 'image.gif')).toBe(true);
      expect(download('blob:2', 'image.gif')).toBe(true);
      expect(download('blob:2', 'renamed.gif')).toBe(true);
      expect(download('blob:3', 'image.png')).toBe(true);
      expect(save).toHaveBeenCalledTimes(5);
    } finally {
      clock.mockRestore();
    }
  });

  it('rejects invisible results and checks the exclusive byte limit for PNGs', () => {
    const png = { bytes: new Uint8Array(SLACK_EMOJI_MAX_BYTES - 1), hasVisibleContent: true };
    expect(outputProblem(png)).toBeNull();
    expect(outputProblem({ ...png, hasVisibleContent: false })).toContain('可視ピクセル');
    expect(outputProblem({ ...png, bytes: new Uint8Array(SLACK_EMOJI_MAX_BYTES) }))
      .toContain('128KB未満');
  });

  it('does not accept a GIF just because it has visible pixels and is small', () => {
    const bytes = new Uint8Array(100);
    const verification = verifyGifBytes(bytes);
    expect(outputProblem({ bytes, hasVisibleContent: true, verification })).toContain('GIF');
  });
});
