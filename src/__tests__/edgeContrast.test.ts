import { describe, expect, it } from 'vitest';
import { suggestOutline } from '../lib/processing/edgeContrast';

function square(edge: number) {
  const frame = new Uint8ClampedArray(20 * 20 * 4);
  for (let y = 1; y < 19; ++y) {
    for (let x = 1; x < 19; ++x) {
      const value = [1, 18].includes(x) || [1, 18].includes(y) ? edge : 255 - edge;
      frame.set([value, value, value, 255], 4 * (y * 20 + x));
    }
  }
  return frame;
}

describe('outline suggestion from output silhouette', () => {
  it('uses edge brightness, not the larger center or transparent padding', () => {
    expect(suggestOutline([square(8)], 20, 20)).toBe('white');
    expect(suggestOutline([square(240)], 20, 20)).toBe('black');
  });
  it('does not flag balanced edges, empty images or midtones', () => {
    expect(suggestOutline([square(0), square(255)], 20, 20)).toBeUndefined();
    expect(suggestOutline([new Uint8ClampedArray(1600)], 20, 20)).toBeUndefined();
    expect(suggestOutline([square(125)], 20, 20)).toBeUndefined();
  });
});
