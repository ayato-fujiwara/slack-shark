import { describe, expect, it } from 'vitest';
import { createDefaultSettings, suggestEmojiName } from '../lib/animations/registry';
import { computeAnimationFrameState } from '../lib/animations/renderer';
import { prepareOriginalTile } from '../lib/animations/thumbnailPreview';
import { ORIGINAL_SPEEDS, originalTimeline } from '../lib/export/originalSpeed';
import { ORIGINAL_EFFECTS } from '../types/emoji';

const delays = [100, 200, 700];
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

describe('source GIF clock', () => {
  it('keeps uneven delays and rounds cumulative time without drifting', () => {
    expect(originalTimeline(delays)).toEqual({ indices: [0, 1, 2], delaysMs: delays });
    expect(originalTimeline(delays, 2).delaysMs).toEqual([50, 100, 350]);
    expect(originalTimeline(delays, 0.5).delaysMs).toEqual([200, 400, 1400]);
    expect(originalTimeline(delays, 1.5).delaysMs).toEqual([70, 130, 470]);
    expect(total(originalTimeline(Array(60).fill(50), 2).delaysMs)).toBe(1500);
  });

  it('limits short holds to 20ms and keeps both endpoints when thinning', () => {
    expect(originalTimeline([20, 20], 2)).toEqual({ indices: [0, 1], delaysMs: [20, 20] });
    expect(originalTimeline([20, 20, 20, 20], 2)).toEqual({ indices: [0, 3], delaysMs: [20, 20] });
    expect(originalTimeline([20, 20, 700], 2).delaysMs).toEqual([20, 20, 330]);
    expect(originalTimeline([600, 20, 20], 2).delaysMs).toEqual([280, 20, 20]);
    expect(originalTimeline(delays, 2, 2)).toEqual({ indices: [0, 2], delaysMs: [150, 350] });
    expect(originalTimeline([], 1)).toEqual({ indices: [], delaysMs: [] });
  });

  it.each(ORIGINAL_SPEEDS)('animates overlays through holds without moving pose boundaries at %s×', speed => {
    const timeline = originalTimeline(delays, speed, 50, true);
    expect(timeline.indices.length).toBeGreaterThan(delays.length);
    expect(timeline.indices.length).toBeLessThanOrEqual(50);
    expect(timeline.delaysMs.every(ms => ms >= 20 && ms % 10 === 0)).toBe(true);
    const holds = delays.map((_, i) => total(timeline.delaysMs.filter((_, j) => timeline.indices[j] === i)));
    expect(holds).toEqual(originalTimeline(delays, speed).delaysMs);
    expect(total(timeline.delaysMs)).toBe(Math.round(100 / speed) * 10);
  });

  it('uses the inclusive clip and selected speed for the original thumbnail', () => {
    const frames = delays.map(delayMs => ({ canvas: { width: 32, height: 32 } as HTMLCanvasElement, delayMs }));
    const at = prepareOriginalTile(frames, undefined, null, 2, 1, 2)!;
    expect(at.durationMs).toBe(450);
    expect(at(99).canvas).toBe(frames[1].canvas);
    expect(at(100).canvas).toBe(frames[2].canvas);
    expect(at(450).canvas).toBe(frames[1].canvas);
    const hold = prepareOriginalTile(frames, undefined, null, 0.5, 1, 1)!;
    expect(hold.durationMs).toBe(400);
    expect(hold(401).canvas).toBe(frames[1].canvas);
  });

  it('combines every overlay and keeps unrelated presets independent', () => {
    const settings = createDefaultSettings('test');
    const combined = { ...settings, originalEffects: [...ORIGINAL_EFFECTS] };
    const frame = computeAnimationFrameState('original', 0.0625, combined);
    expect(frame).toEqual(computeAnimationFrameState('original', 1.0625, combined));
    expect(frame.hueDeg).toBe(22.5);
    expect(frame.txNorm).toBeGreaterThan(0);
    expect(frame.sparkles.length).toBeGreaterThan(0);
    expect(frame.overlays?.map(layer => layer.kind)).toEqual(['hearts', 'confetti']);
    expect(computeAnimationFrameState('spin', 0.25, combined))
      .toEqual(computeAnimationFrameState('spin', 0.25, settings));
  });

  it('generates six distinct names for a cropped, decorated original', () => {
    const settings = createDefaultSettings('test');
    const names = ORIGINAL_SPEEDS.map(originalSpeed => suggestEmojiName('test', {
      ...settings, animation: 'original', originalStart: 1, originalEnd: 2,
      originalEffects: ['party', 'hearts'], originalSpeed,
    }, { format: 'gif', frames: { length: 4 } }));
    expect(new Set(names).size).toBe(6);
    expect(names).toContain('test_orig_f2-3_0_5x_party_hearts');
  });
});
