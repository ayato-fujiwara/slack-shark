import { describe, expect, it } from 'vitest';
import {
  computeUnionAlphaBBox,
  measureVectorRenderResult,
  type PreparedSource,
} from '../lib/processing/preprocess';
import { computeAnimationFrameState, resolveRenderSource } from '../lib/animations/renderer';
import { computeMinEnclosingCircle, extractBoundaryPoints } from '../lib/processing/geometry';
import { prepareOriginalTile } from '../lib/animations/thumbnailPreview';
import { ANIMATION_PRESETS } from '../lib/animations/registry';

describe('original GIF motion tile', () => {
  const canvas = () => ({ width: 128, height: 128 }) as HTMLCanvasElement;
  const frames = [100, 200, 700].map(delayMs => ({ canvas: canvas(), delayMs }));
  const crop = { x: 4, y: 20, width: 120, height: 60 };

  it('plays the cropped source at its own speed while a different preset is active', () => {
    const at = prepareOriginalTile(frames, undefined, crop)!;
    for (const [time, index] of [[0, 0], [99, 0], [100, 1], [299, 1], [300, 2], [999, 2], [1000, 0]]) {
      expect(at(time).canvas).toBe(frames[index].canvas);
    }
    expect(at(100).crop).toEqual(crop);
    expect(at(300).bbox).toEqual({ width: 120, height: 60, cx: 60, cy: 30 });
    expect(at(1000)).toBe(at(0));
  });

  it('uses processed frames directly without reapplying the source crop', () => {
    const processed = frames.map(() => ({
      canvas: canvas(),
      bbox: computeUnionAlphaBBox([], 120, 60),
      mec: { cx: 60, cy: 30, radius: 60 },
    }));
    const at = prepareOriginalTile(frames, processed, crop)!;
    expect(at(1300)).toBe(processed[2]);
    expect(at(1300).crop).toBeUndefined();
  });

  it('preserves short and long delays and skips still images', () => {
    const sequence = [20, 20, 700].map(delayMs => ({ canvas: canvas(), delayMs }));
    const at = prepareOriginalTile(sequence, undefined, null)!;
    expect(at(20).canvas).toBe(sequence[1].canvas);
    expect(at(739).canvas).toBe(sequence[2].canvas);
    expect(at(740).canvas).toBe(sequence[0].canvas);
    expect(prepareOriginalTile(undefined, undefined, null)).toBeNull();
    expect(prepareOriginalTile([sequence[0]], undefined, null)).toBeNull();
  });
});

describe('animation math & rotation direction', () => {
  it('bounds the point budget for fragmented masks and still encloses every opaque pixel', () => {
    const size = 64;
    const mask = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = y % 2; x < size; x += 2) mask[4 * (size * y + x) + 3] = 255;
    }
    const points = extractBoundaryPoints(mask, size, size);
    expect(points.length).toBeLessThanOrEqual(2 * size);
    const { cx, cy, radius } = computeMinEnclosingCircle(points, { x: 32, y: 32 }, size);
    let farthest = 0;
    for (let y = 0; y < size; y++) {
      for (let x = y % 2; x < size; x += 2) {
        farthest = Math.max(farthest, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
      }
    }
    expect(farthest).toBeCloseTo(radius, 6);
  });

  it('produces negative rotation radians for CCW and positive for CW in Canvas 2D', () => {
    const ccwQuarter = computeAnimationFrameState('spin', 0.25, {
      direction: 'ccw',
      intensity: 100,
      easing: 'linear',
    });
    expect(ccwQuarter.rotationRad).toBeCloseTo(-Math.PI / 2, 5);

    const cwQuarter = computeAnimationFrameState('spin', 0.25, {
      direction: 'cw',
      intensity: 100,
      easing: 'linear',
    });
    expect(cwQuarter.rotationRad).toBeCloseTo(Math.PI / 2, 5);
  });

  it('produces finite, bounded values for all registered animations across loop progress', () => {
    const samples = [0, 0.15, 0.25, 0.5, 0.75, 0.99];
    for (const preset of ANIMATION_PRESETS) {
      for (const t of samples) {
        const st = computeAnimationFrameState(preset.id, t, {
          direction: 'ccw',
          intensity: 100,
          easing: 'linear',
        });
        expect(Number.isFinite(st.txNorm)).toBe(true);
        expect(Number.isFinite(st.tyNorm)).toBe(true);
        expect(Number.isFinite(st.scaleX)).toBe(true);
        expect(Number.isFinite(st.scaleY)).toBe(true);
        expect(Number.isFinite(st.rotationRad)).toBe(true);
        expect(Number.isFinite(st.hueDeg)).toBe(true);
      }
    }
  });

  it('repeats the same pose and effects after a loop and responds to intensity', () => {
    const motions = [
      'bow', 'check', 'thinking', 'dash', 'sweat', 'flatten', 'hearts', 'confetti', 'dive',
    ] as const;
    for (const id of motions) {
      const frame = (t: number, intensity: number) =>
        computeAnimationFrameState(id, t, { direction: 'ccw', intensity, easing: 'linear' });
      expect(frame(0.25, 20), id).toEqual(frame(1.25, 20));
      expect(frame(0.25, 180), id).not.toEqual(frame(0.25, 20));
    }
  });

  it('holds a single deep bow and starts the dive above the water', () => {
    const options = { direction: 'ccw', intensity: 100, easing: 'linear' } as const;
    const bow = computeAnimationFrameState('bow', 0.4, options);
    expect(bow.rotationRad).toBeLessThan(-Math.PI / 4);
    expect(bow.rotationRad).toBe(computeAnimationFrameState('bow', 0.5, options).rotationRad);
    expect(computeAnimationFrameState('dive', 0, options).tyNorm).toBeLessThan(0);
    expect(computeAnimationFrameState('dive', 0.6, options).tyNorm).toBeGreaterThan(0.5);
  });

  it('nods twice cleanly and rests still in the second half', () => {
    const options = { direction: 'ccw', intensity: 100, easing: 'linear' } as const;

    for (const peakT of [0.155, 0.405]) {
      const peak = computeAnimationFrameState('nod', peakT, options);
      expect(peak.tyNorm).toBeGreaterThan(0.05);
      expect(peak.rotationRad).toBeLessThan(-0.15);
      expect(peak.scaleY).toBeLessThan(1);
      expect(peak.scaleX).toBeGreaterThan(1);
    }

    for (const restT of [0, 0.28, 0.55, 0.75, 0.95]) {
      const rest = computeAnimationFrameState('nod', restT, options);
      expect(rest.tyNorm).toBe(0);
      expect(rest.rotationRad).toBe(0);
      expect(rest.scaleX).toBe(1);
      expect(rest.scaleY).toBe(1);
    }

    const mild = computeAnimationFrameState('nod', 0.155, { ...options, intensity: 20 });
    const strong = computeAnimationFrameState('nod', 0.155, { ...options, intensity: 180 });
    expect(strong.tyNorm).toBeGreaterThan(mild.tyNorm);
    expect(strong.rotationRad).toBeLessThan(mild.rotationRad);
  });

  it('keeps the default subject within 128x128 except during intentional exits', () => {
    const shapes = [
      { name: 'circle-100', w: 100, h: 100, mecRadius: 50, points: Array.from({ length: 16 }, (_, i) => ({ x: 50 * Math.cos((2 * Math.PI * i) / 16), y: 50 * Math.sin((2 * Math.PI * i) / 16) })) },
      { name: 'square-100', w: 100, h: 100, mecRadius: 50 * Math.SQRT2, points: [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }] },
      { name: 'portrait-50x100', w: 50, h: 100, mecRadius: Math.hypot(25, 50), points: [{ x: -25, y: -50 }, { x: 25, y: -50 }, { x: 25, y: 50 }, { x: -25, y: 50 }] },
    ];

    const availDiameter = 128 - 4 * 2; // default paddingPx=4
    for (const preset of ANIMATION_PRESETS) {
      for (const shape of shapes) {
        const baseScale = preset.usesEnclosingCircle
          ? (availDiameter * 0.5 * preset.headroomScale) / shape.mecRadius
          : (availDiameter * preset.headroomScale) / Math.max(shape.w, shape.h);

        for (let k = 0; k < 64; k++) {
          const st = computeAnimationFrameState(preset.id, k / 64, {
            direction: 'ccw',
            intensity: 100,
            easing: 'linear',
          });
          const cos = Math.cos(st.rotationRad);
          const sin = Math.sin(st.rotationRad);
          const glitchShifts = st.glitchOffsetNorm !== 0 ? [-st.glitchOffsetNorm * 128, 0, st.glitchOffsetNorm * 128] : [0];

          for (const extraX of glitchShifts) {
            for (const pt of shape.points) {
              const sx = pt.x * baseScale * st.scaleX;
              const sy = pt.y * baseScale * st.scaleY;
              const rx = sx * cos - sy * sin;
              const ry = sx * sin + sy * cos;
              const outX = 64 + st.txNorm * 128 + extraX + rx;
              const outY = 64 + st.tyNorm * 128 + ry;
              // Dash wraps horizontally, while peek and dive exit below the stage.
              if (st.effect?.kind !== 'dash' || !st.effect.wrapX) {
                expect(outX, `${preset.id}/${shape.name}@${k}`).toBeGreaterThan(1);
                expect(outX, `${preset.id}/${shape.name}@${k}`).toBeLessThan(127);
              }
              expect(outY, `${preset.id}/${shape.name}@${k}`).toBeGreaterThan(1);
              if (preset.id !== 'peek' && preset.id !== 'dive') {
                expect(outY, `${preset.id}/${shape.name}@${k}`).toBeLessThan(127);
              }
            }
          }
        }
      }
    }
  });

  it('computes shared union bounding box across moving frames so original GIF motion is preserved', () => {
    const movingBBoxes = [
      { minX: 8, minY: 48, maxX: 39, maxY: 79, width: 32, height: 32, cx: 24, cy: 64, isEmpty: false },
      { minX: 48, minY: 48, maxX: 79, maxY: 79, width: 32, height: 32, cx: 64, cy: 64, isEmpty: false },
      { minX: 88, minY: 48, maxX: 119, maxY: 79, width: 32, height: 32, cx: 104, cy: 64, isEmpty: false },
    ];

    const union = computeUnionAlphaBBox(movingBBoxes, 128, 128);
    expect(union.isEmpty).toBe(false);
    expect(union.minX).toBe(8);
    expect(union.maxX).toBe(119);
    expect(union.width).toBe(112);
    expect(union.height).toBe(32);
    expect(union.cx).toBe(64);
    expect(union.cy).toBe(64);
  });

  it('recomputes bbox and enclosing circle from high-res vector renders so rotated corners stay inside', async () => {
    const size = 1024;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let y = 102; y < 922; y++) {
      for (let x = 102; x < 922; x++) {
        rgba[(y * size + x) * 4 + 3] = 255;
      }
    }
    const fakeHiCanvas = {
      width: size,
      height: size,
      getContext: () => ({
        getImageData: () => ({ data: rgba }),
      }),
    } as unknown as HTMLCanvasElement;
    const coarseSource: PreparedSource = {
      canvas: { width: 8, height: 8 } as unknown as HTMLCanvasElement,
      bbox: { minX: 0, minY: 0, maxX: 7, maxY: 7, width: 8, height: 8, cx: 4, cy: 4, isEmpty: false },
      mec: { cx: 4, cy: 4, radius: Math.hypot(3.5, 3.5) },
      renderVector: async () =>
        measureVectorRenderResult(fakeHiCanvas, true, {
          fallbackBBox: { minX: 0, minY: 0, maxX: 7, maxY: 7, width: 8, height: 8, cx: 4, cy: 4, isEmpty: false },
          fallbackMec: { cx: 4, cy: 4, radius: Math.hypot(3.5, 3.5) },
          trimShiftX: 1,
          trimShiftY: 1,
          scale: 102.4,
        }),
    };

    const resolved = await resolveRenderSource(coarseSource, 1024);
    expect(resolved.rasterScale).toBeUndefined();
    expect(resolved.bbox).toMatchObject({ minX: 102, maxX: 921, width: 820, height: 820, cx: 512, cy: 512 });
    expect(resolved.mec.radius).toBeGreaterThan(Math.hypot(410, 410));

    // At 45deg under spin (paddingPx = 4), rotated corners must stay strictly inside (3.5, 124.5).
    const availHalf = 64 - 4;
    const scale = availHalf / resolved.mec.radius;
    const cornerRadius = Math.hypot(410, 410) * scale;
    expect(64 - cornerRadius).toBeGreaterThan(3.5);
    expect(64 + cornerRadius).toBeLessThan(124.5);

    const untrimmed = measureVectorRenderResult(fakeHiCanvas, false, {
      fallbackBBox: coarseSource.bbox,
      fallbackMec: coarseSource.mec,
      trimShiftX: 0,
      trimShiftY: 0,
      scale: 128,
    });
    expect(untrimmed.bbox).toMatchObject({ minX: 0, maxX: 1023, width: 1024, height: 1024, cx: 512, cy: 512 });
  });
});
