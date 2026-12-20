import { describe, expect, it, vi } from 'vitest';
import { ANIMATION_PRESETS, createDefaultSettings } from '../lib/animations/registry';
import { buildEmojiPack, inspectPack, newPackItem } from '../lib/export/emojiPack';
import { batchNames, batchSettings, combineImages, convertBatch, validDelay } from '../lib/export/multiImage';
import type { PreparedSource } from '../lib/processing/preprocess';

describe('emoji packs', () => {
  it('uses the current catalogue by default and previews the normalized output names', () => {
    const items = ANIMATION_PRESETS.filter(p => p.id !== 'original').map(p => newPackItem(p.id));
    const pack = inspectPack({ prefix: ' Team !! Shark ', items });
    expect(pack.canExport).toBe(true);
    expect(pack.rows[0].fileName).toBe('team_shark_static.png');
    expect(pack.rows.find(r => r.item.animation === 'nod')).toMatchObject({
      fileName: 'team_shark_nod.gif', item: { durationSec: 1.2 },
    });
    expect(inspectPack({ prefix: '', items }).rows[0].fileName).toBe('static.png');
  });

  it('rejects invalid and duplicate registration names even across different file extensions', () => {
    const a = { ...newPackItem('nod'), name: 'Team__Yes' };
    const b = { ...newPackItem('static'), name: 'team yes' };
    const result = inspectPack({ prefix: '', items: [a, b] });
    expect(result.canExport).toBe(false);
    expect(result.rows.every(r => r.error?.includes('重複'))).toBe(true);
    expect(inspectPack({ prefix: 'サメ', items: [a] }).invalidPrefix).toBe(true);
    for (const name of ['', '---', '了解']) {
      expect(inspectPack({ prefix: 'shark', items: [{ ...a, name }] }).canExport).toBe(false);
    }
    expect(inspectPack({ prefix: 'team', items: [] }).canExport).toBe(false);
  });

  it('cancels before doing any encoding and rejects an invalid pack', async () => {
    const source = {} as PreparedSource;
    const pack = { prefix: 'team', items: [newPackItem('nod')] };
    const controller = new AbortController();
    controller.abort();
    const run = () => buildEmojiPack(source, createDefaultSettings(), pack, controller.signal, vi.fn());
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    pack.items[0].name = '';
    await expect(run()).rejects.toThrow('名前');
  });
});

describe('multiple images', () => {
  it('retains shared effects, omitting source-specific masks, crops and frame numbers', () => {
    const shared = batchSettings({
      ...createDefaultSettings(), animation: 'original', selectedGifFrameIndex: 2,
      cutoutEnabled: true, cropRect: { x: 2, y: 3, width: 48, height: 40 },
      outlineMode: 'white', durationSec: 1.6,
    });
    expect(shared).toMatchObject({
      animation: 'spin', selectedGifFrameIndex: 0, cutoutEnabled: false, cropRect: null,
      outlineMode: 'white', durationSec: 1.6,
    });
    const files = ['サメ.png', '感謝.jpg', '感謝.png'].map(name => new File([], name));
    expect(batchNames(files, shared)).toEqual([
      'custom_emoji_spin_ccw_1600ms_outline_w', 'custom_emoji_spin_ccw_1600ms_outline_w_2',
      'custom_emoji_spin_ccw_1600ms_outline_w_3',
    ]);
  });

  it('rejects invalid frame counts, unrepresentable delays and an overly large batch before decoding', async () => {
    const valid = { file: new File([], 'sample.png'), delayMs: 350 };
    const signal = new AbortController().signal;
    for (const n of [1, 9]) {
      await expect(combineImages(Array(n).fill(valid), signal, vi.fn())).rejects.toThrow('2〜8枚');
    }
    expect([20, 150, 655350].every(validDelay)).toBe(true);
    for (const delayMs of [0, 10, 35, 655360, Infinity]) {
      await expect(combineImages([valid, { ...valid, delayMs }], signal, vi.fn())).rejects.toThrow('ミリ秒');
    }
    await expect(convertBatch(Array(101).fill(valid), createDefaultSettings(), signal, vi.fn())).rejects.toThrow('100枚');
  });
});
