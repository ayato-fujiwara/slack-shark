import type { EditorSettings } from '../types/emoji';
import { clampOffset } from './previewPosition';

type Placement = Pick<EditorSettings, 'offsetX' | 'offsetY' | 'scale'>;
type Pointer = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>;
type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
type Point = { x: number; y: number };

export function clampPreviewScale(scale: number) {
  return Number(Math.max(0.4, Math.min(2, scale)).toFixed(2));
}

function measure(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!b) return { ...a, distance: 0 };
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(b.x - a.x, b.y - a.y),
  };
}

// All positions are in 128px output coordinates relative to the preview center.
export class PreviewGesture {
  private readonly points = new Map<number, Point>();
  private origin: (ReturnType<typeof measure> & Placement) | null = null;
  private current: Placement;

  constructor(
    { offsetX, offsetY, scale }: Placement,
    private readonly bounds: Bounds,
  ) {
    this.current = { offsetX, offsetY, scale };
  }

  private point({ clientX, clientY }: Pointer): Point {
    const { left, top, width, height } = this.bounds;
    return {
      x: 128 * ((clientX - left) / width - 0.5),
      y: 128 * ((clientY - top) / height - 0.5),
    };
  }

  get active() {
    return this.points.size > 0;
  }

  // Rebase at each change of finger count, even before React renders the last move.
  start(pointer: Pointer) {
    if (this.points.size >= 2 || this.points.has(pointer.pointerId)) return false;
    this.points.set(pointer.pointerId, this.point(pointer));
    this.origin = { ...measure(this.points), ...this.current };
    return true;
  }

  end(pointerId: number) {
    if (!this.points.delete(pointerId)) return;
    this.origin = this.active ? { ...measure(this.points), ...this.current } : null;
  }

  move(pointer: Pointer): Placement | null {
    const start = this.origin;
    if (!start || !this.points.has(pointer.pointerId)) return null;
    this.points.set(pointer.pointerId, this.point(pointer));
    const next = measure(this.points);
    const scale =
      start.distance > 0
        ? clampPreviewScale((start.scale * next.distance) / start.distance)
        : start.scale;

    // Keep the image point under the initial midpoint between the moving fingers.
    const ratio = scale / start.scale;
    const offset = (value: number) => {
      const px = Math.round(value);
      return this.points.size === 1 && Math.abs(px) <= 2 ? 0 : clampOffset(px);
    };
    const offsetX = offset(next.x + (start.offsetX - start.x) * ratio);
    const offsetY = offset(next.y + (start.offsetY - start.y) * ratio);
    if (
      scale === this.current.scale &&
      offsetX === this.current.offsetX &&
      offsetY === this.current.offsetY
    ) return null;
    this.current = { offsetX, offsetY, scale };
    return this.current;
  }
}
