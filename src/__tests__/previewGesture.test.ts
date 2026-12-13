import { describe, expect, it } from 'vitest';
import { PreviewGesture } from '../lib/previewGesture';

const initial = { offsetX: 0, offsetY: 0, scale: 1 };
const bounds = { left: 30, top: 80, width: 256, height: 256 };

// Client pixels from the center of the 200% preview.
function pointer(pointerId: number, x: number, y = 0) {
  return {
    pointerId,
    clientX: bounds.left + bounds.width / 2 + x,
    clientY: bounds.top + bounds.height / 2 + y,
  };
}

describe('preview gestures', () => {
  it.each([128, 192, 256, 384])('drags in output pixels at %dpx and snaps near center', (size) => {
    const gesture = new PreviewGesture(initial, { ...bounds, width: size, height: size });
    gesture.start(pointer(1, 0));
    expect(gesture.move(pointer(1, size / 8, -size / 16))).toEqual({
      offsetX: 16, offsetY: -8, scale: 1,
    });
    expect(gesture.move(pointer(1, size / 64, -size / 64))).toEqual(initial);
    expect(gesture.move(pointer(1, -size, size))).toEqual({
      offsetX: -48, offsetY: 48, scale: 1,
    });
  });

  it('keeps the pinch anchor under the midpoint while zooming and panning', () => {
    const gesture = new PreviewGesture({ ...initial, offsetX: 10 }, bounds);
    gesture.start(pointer(1, 0, -40));
    gesture.start(pointer(2, 80, -40));
    // Midpoint in output pixels goes from (20, -20) to (24, -10).
    gesture.move(pointer(1, -12, -20));
    expect(gesture.move(pointer(2, 108, -20))).toEqual({
      offsetX: 9, offsetY: 20, scale: 1.5,
    });
  });

  it('limits zoom and restores the initial scale when fingers return', () => {
    const gesture = new PreviewGesture({ ...initial, scale: 0.8 }, bounds);
    gesture.start(pointer(1, -32));
    gesture.start(pointer(2, 32));
    for (const [radius, scale] of [[100, 2], [8, 0.4], [32, 0.8]]) {
      gesture.move(pointer(1, -radius));
      expect(gesture.move(pointer(2, radius))).toEqual({ ...initial, scale });
    }
  });

  it.each([1, 2])('continues dragging when pointer %d lifts or cancels', (lifted) => {
    const gesture = new PreviewGesture(initial, bounds);
    gesture.start(pointer(1, -60));
    gesture.move(pointer(1, -40));
    gesture.start(pointer(2, 40));
    gesture.move(pointer(1, -60));
    expect(gesture.move(pointer(2, 60))).toEqual({ offsetX: 15, offsetY: 0, scale: 1.5 });
    gesture.end(lifted);
    gesture.end(lifted); // lostpointercapture after pointerup
    const remaining = lifted === 1 ? 2 : 1;
    expect(gesture.move(pointer(remaining, remaining === 1 ? -60 : 60, 12))).toEqual({
      offsetX: 15, offsetY: 6, scale: 1.5,
    });
    gesture.end(remaining);
    expect(gesture.active).toBe(false);
    expect(gesture.move(pointer(remaining, 0))).toBeNull();
  });

  it('ignores unrelated movement and extra fingers', () => {
    const gesture = new PreviewGesture(initial, bounds);
    gesture.start(pointer(1, -32));
    gesture.start(pointer(2, 32));
    expect(gesture.start(pointer(3, 0))).toBe(false);
    expect(gesture.move(pointer(3, 20))).toBeNull();
    gesture.end(3);
    expect(gesture.move(pointer(2, 64))).toEqual({ offsetX: 8, offsetY: 0, scale: 1.5 });
  });
});
