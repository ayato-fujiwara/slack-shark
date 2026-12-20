import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '../lib/animations/registry';
import { DEFAULT_STAMP, hasStamp, stampCharacters, stampLines } from '../lib/animations/stamp';
import { verifyGifBytes } from '../lib/export/gifVerifier';
import { buildTilePack, sampleTileTimeline, tilePlan, type TileAnimation } from '../lib/export/tilePack';

describe('文字スタンプ', () => {
  it('counts complete graphemes including combining marks, flags and joined emoji', () => {
    expect(stampCharacters('か\u3099んばれ🇯🇵👩‍💻！')).toEqual(['が', 'ん', 'ば', 'れ', '🇯🇵', '👩‍💻']);
    expect(hasStamp({})).toBe(false);
    expect(hasStamp({ stamp: { ...DEFAULT_STAMP, text: '　' } })).toBe(false);
    expect(hasStamp({ stamp: { ...DEFAULT_STAMP, text: '了解' } })).toBe(true);
  });

  it('balances four to six characters across rows unless single line is enabled', () => {
    expect(stampLines({ ...DEFAULT_STAMP, text: '最高！' })).toEqual(['最高！']);
    expect(stampLines({ ...DEFAULT_STAMP, text: '確認済み' })).toEqual(['確認', '済み']);
    expect(stampLines({ ...DEFAULT_STAMP, text: 'ありがとう' })).toEqual(['ありが', 'とう']);
    expect(stampLines({ ...DEFAULT_STAMP, text: 'お疲れ様です' })).toEqual(['お疲れ', '様です']);
    expect(stampLines({ ...DEFAULT_STAMP, text: '確認済み', singleLine: true })).toEqual(['確認済み']);
  });
});

describe('連結タイル', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the same normalized names and row-major order in Slack and the ZIP', () => {
    expect(tilePlan('2×1', 'OK').text).toBe(':ok_1_1::ok_1_2:');
    expect(tilePlan('2×2', 'Team A').text).toBe(':team_a_1_1::team_a_1_2:\n:team_a_2_1::team_a_2_2:');
    const grid = tilePlan('3×3', 'banner');
    expect(grid.cells).toHaveLength(9);
    expect(grid.cells[7]).toEqual({ row: 2, column: 1, code: 'banner_3_2' });
    expect(tilePlan('2×2', '感謝').name).toBe('');
  });

  it('retains uneven original holds, and keeps generated loops uniform when thinning', () => {
    expect(sampleTileTimeline([100, 200, 700], 2, true)).toEqual({ indices: [0, 2], delaysMs: [300, 700] });
    expect(sampleTileTimeline([50, 50, 50, 50, 50], 3, false))
      .toEqual({ indices: [0, 2, 3], delaysMs: [80, 90, 80] });
  });

  function mockBoard(right: Uint8ClampedArray) {
    const left = new Uint8ClampedArray(128 * 128 * 4).fill(255);
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext() {
          return {
            canvas: this, clearRect() {}, drawImage() {},
            getImageData: (x: number) => ({ data: x === 0 ? left : right }),
          };
        },
      }),
    });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback());
    vi.stubGlobal('window', { setTimeout: (callback: () => void) => callback() });
  }

  const animation: TileAnimation = {
    frames: Array(32).fill({}), delaysMs: Array(32).fill(30), totalMs: 960,
    left: 0, top: 0, right: 384, bottom: 384,
  };
  const settings = { ...createDefaultSettings(), maxColors: 16 };
  const build = () => buildTilePack(animation, settings, tilePlan('2×1', 'team'),
    100, new AbortController().signal, vi.fn());

  it('re-encodes even a small first GIF if the second GIF requires fewer frames', async () => {
    const noisy = new Uint8ClampedArray(128 * 128 * 4);
    let seed = 42;
    for (let i = 0; i < noisy.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noisy[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    mockBoard(noisy);
    const { count, blob } = await build();
    expect(count).toBeLessThan(animation.frames.length);
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const checks = Object.values(files).map(verifyGifBytes);
    expect(checks).toHaveLength(2);
    expect(checks[0].delaysCs).toEqual(checks[1].delaysCs);
    for (const check of checks) {
      expect(check.underSlackLimit).toBe(true);
      expect(check.frameCount).toBe(count);
      expect(check.delaysCs.reduce((a, b) => a + b, 0) * 10).toBe(960);
    }
  });

  it('rejects an empty tile with its exact coordinates instead of saving a partial archive', async () => {
    mockBoard(new Uint8ClampedArray(128 * 128 * 4));
    await expect(build()).rejects.toThrow('1行2列目が透明');
  });
});
