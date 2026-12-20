import { describe, expect, it } from 'vitest';
import { prepareOriginalTile } from '../lib/animations/thumbnailPreview';
import { originalTimeline } from '../lib/export/originalSpeed';
import { sampleTileTimeline } from '../lib/export/tilePack';

describe('元GIFの可変速・間引き', () => {
  it('短いコマの連続で、その後に続く静止時間を使い切らない', () => {
    const burst = Array(49).fill(20);
    const { indices, delaysMs } = originalTimeline([...burst, 1000], 2);
    expect(indices.at(-1)).toBe(49);
    expect(delaysMs.at(-1)).toBe(500);
    expect(delaysMs.reduce((a, b) => a + b)).toBe(990);
    expect(delaysMs.every(ms => ms >= 20 && ms % 10 === 0)).toBe(true);
    expect(originalTimeline([1000, ...burst], 2).delaysMs[0]).toBe(500);
  });

  it('51コマの中央で止まるポーズを速度比較・サムネイル・タイルでも保持する', () => {
    const source = [...Array(25).fill(20), 1000, ...Array(25).fill(20)];
    const frames = source.map(delayMs => ({ canvas: { width: 32, height: 32 } as HTMLCanvasElement, delayMs }));
    const timeline = originalTimeline(source);
    expect(timeline.indices).toHaveLength(50);
    expect(timeline.delaysMs[timeline.indices.indexOf(25)]).toBe(1000);
    expect(sampleTileTimeline(source, 50, true)).toEqual(timeline);
    const at = prepareOriginalTile(frames, undefined, null)!;
    expect(at.durationMs).toBe(2000);
    expect(at(499).canvas).not.toBe(frames[25].canvas);
    expect(at(500).canvas).toBe(frames[25].canvas);
    expect(at(1499).canvas).toBe(frames[25].canvas);
    expect(at(1500).canvas).toBe(frames[26].canvas);
  });

  it('0.5倍速で1コマの上限を超える場合は同じ画像を分割表示する', () => {
    expect(originalTimeline([655350, 300], 0.5)).toEqual({
      indices: [0, 0, 1], delaysMs: [655350, 655350, 600],
    });
    const full = originalTimeline([655350, ...Array(49).fill(50)], 0.5);
    expect(full.indices).toHaveLength(50);
    expect(full.indices.slice(0, 2)).toEqual([0, 0]);
    expect(full.indices.at(-1)).toBe(49);
    expect(full.delaysMs.reduce((a, b) => a + b)).toBe((655350 + 49 * 50) * 2);
    expect(Math.max(...full.delaysMs)).toBeLessThanOrEqual(655350);
  });
});
