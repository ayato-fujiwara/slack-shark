import type { AnimationId, CropRect, EditorSettings, SourceFrame } from '../../types/emoji';
import { findFrameIndexAtTimeMs } from '../export/gifDecoder';
import { originalTimeline } from '../export/originalSpeed';
import type { AlphaBBox, EnclosingCircle } from '../processing/geometry';
import { applyHueShiftRgba } from '../processing/imageEffects';
import type { PreparedSource } from '../processing/preprocess';
import { paintMotionLayers } from './motionEffects';
import { getAnimationMeta } from './registry';
import { computeAnimationFrameState } from './renderer';
import { getStampCanvas, stampSubject } from './stamp';

export interface ThumbnailSprite {
  canvas: HTMLCanvasElement | HTMLImageElement;
  bbox: Pick<AlphaBBox, 'width' | 'height' | 'cx' | 'cy'> & { isEmpty?: boolean };
  mec?: EnclosingCircle;
  crop?: CropRect;
}

function downscaleCanvas(
  src: HTMLCanvasElement,
  maxDim: number,
): { canvas: HTMLCanvasElement; ratio: number } {
  const maxSide = Math.max(src.width, src.height, 1);
  const ratio = maxSide > maxDim ? maxDim / maxSide : 1;
  const w = Math.max(1, Math.round(src.width * ratio));
  const h = Math.max(1, Math.round(src.height * ratio));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
  }
  return { canvas: out, ratio };
}

/** Only the current still is shared by the motion and speed comparison tiles. */
export function prepareThumbnailSprite(
  src: PreparedSource,
  maxDim = 112,
): ThumbnailSprite {
  const { canvas, ratio } = downscaleCanvas(src.canvas, maxDim);
  return {
    canvas,
    bbox: {
      width: Math.max(1, src.bbox.width * ratio),
      height: Math.max(1, src.bbox.height * ratio),
      cx: src.bbox.cx * ratio,
      cy: src.bbox.cy * ratio,
      isEmpty: src.bbox.isEmpty,
    },
    mec: {
      cx: src.mec.cx * ratio,
      cy: src.mec.cy * ratio,
      radius: Math.max(1, src.mec.radius * ratio),
    },
  };
}

/**
 * Keep the source GIF's clock independent of the chosen preset. Only the
 * original preset has a fully processed sequence. Otherwise sample the
 * already decoded frames in a common crop without copying the entire GIF.
 */
export function prepareOriginalTile(
  frames: readonly SourceFrame[] | undefined,
  processed: readonly PreparedSource[] | undefined,
  cropRect: CropRect | null,
  speed = 1,
  start = 0,
  end = (frames?.length ?? 1) - 1,
) {
  if (!frames || frames.length < 2) return null;
  const clip = frames.slice(start, end + 1);
  if (clip.length === 0) return null;
  const { indices, delaysMs } = originalTimeline(clip.map(frame => frame.delayMs), speed);
  const { width, height } = cropRect ?? frames[0].canvas;
  const bbox = { width, height, cx: width / 2, cy: height / 2 };
  const tiles: readonly ThumbnailSprite[] = processed?.length === clip.length
    ? processed
    : clip.map(({ canvas }) => ({ canvas, bbox, crop: cropRect ?? undefined }));
  const at = (elapsedMs: number) => tiles[indices[findFrameIndexAtTimeMs(delaysMs, elapsedMs)]];
  return Object.assign(at, { durationMs: delaysMs.reduce((sum, ms) => sum + ms, 0) });
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  color: string,
  alpha: number,
) {
  if (outerR <= 0.4 || alpha <= 0.05) return;
  const innerR = outerR * 0.3;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders one animation frame directly onto an existing tile canvas context
 * with zero temporary offscreen canvas allocations.
 */
export function drawMotionTileFrame(
  ctx: CanvasRenderingContext2D,
  pixelSize: number,
  active: ThumbnailSprite,
  animationId: AnimationId,
  progress01: number,
  settings: EditorSettings,
): void {
  const meta = getAnimationMeta(animationId);

  ctx.clearRect(0, 0, pixelSize, pixelSize);

  const stamp = getStampCanvas(settings.stamp);
  const textOnly = stamp && active.bbox.isEmpty;
  if (stamp && textOnly) active = stampSubject(stamp);

  const animState = computeAnimationFrameState(animationId, progress01, settings);
  const paddingInTile = settings.paddingPx * (pixelSize / 128);
  const availDiameter = Math.max(12, pixelSize - paddingInTile * 2);

  let pivotX = active.bbox.cx;
  let pivotY = active.bbox.cy;
  let baseScale = 1;

  if (settings.fitMode === 'auto-mec' && meta.usesEnclosingCircle && active.mec) {
    pivotX = active.mec.cx;
    pivotY = active.mec.cy;
    baseScale =
      (availDiameter * 0.5 * meta.headroomScale) / Math.max(1, active.mec.radius);
  } else if (settings.fitMode === 'auto-mec') {
    const span = Math.max(1, active.bbox.width, active.bbox.height);
    baseScale = (availDiameter * meta.headroomScale) / span;
  } else {
    const span = Math.max(1, active.bbox.width, active.bbox.height);
    baseScale = availDiameter / span;
  }

  const finalScale = baseScale * settings.scale;
  const userOffsetX = settings.offsetX * (pixelSize / 128);
  const userOffsetY = settings.offsetY * (pixelSize / 128);
  const baseRotRad = (settings.baseRotationDeg * Math.PI) / 180;
  const supportsFilter = typeof ctx.filter === 'string';

  const paintPass = (extraTx = 0, alpha = 1, filterStr = 'none') => {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (supportsFilter) ctx.filter = filterStr;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(
      pixelSize * 0.5 + userOffsetX + animState.txNorm * pixelSize + extraTx,
      pixelSize * 0.5 + userOffsetY + animState.tyNorm * pixelSize,
    );
    ctx.rotate(animState.rotationRad + baseRotRad);
    ctx.scale(
      animState.scaleX * (settings.flipH ? -1 : 1),
      animState.scaleY * (settings.flipV ? -1 : 1),
    );
    ctx.scale(finalScale, finalScale);
    ctx.translate(-pivotX, -pivotY);
    if (active.crop) {
      const { x, y, width, height } = active.crop;
      ctx.drawImage(active.canvas, x, y, width, height, 0, 0, width, height);
    } else {
      ctx.drawImage(active.canvas, 0, 0);
    }
    ctx.restore();
  };

  const hueFilter =
    animState.hueDeg !== 0
      ? `hue-rotate(${Math.round(animState.hueDeg)}deg)`
      : 'none';

  if (animState.glitchOffsetNorm !== 0) {
    const dx = animState.glitchOffsetNorm * pixelSize;
    paintPass(-dx, 0.55, 'hue-rotate(170deg) saturate(180%)');
    paintPass(dx, 0.55, 'hue-rotate(300deg) saturate(180%)');
    paintPass(0, 1, hueFilter);
  } else if (animState.effect) {
    paintMotionLayers(ctx, pixelSize, animState.effect, paintPass);
  } else {
    paintPass(0, 1, hueFilter);
  }

  // WebKit without canvas filters would otherwise show a static rainbow preset.
  if (!supportsFilter && animState.hueDeg !== 0) {
    const frame = ctx.getImageData(0, 0, pixelSize, pixelSize);
    applyHueShiftRgba(frame.data, animState.hueDeg);
    ctx.putImageData(frame, 0, 0);
  }

  for (const layer of animState.overlays ?? []) {
    paintMotionLayers(ctx, pixelSize, layer, () => {});
  }
  if (animState.sparkles.length > 0) {
    for (const star of animState.sparkles) {
      drawStar(
        ctx,
        pixelSize * 0.5 + star.xNorm * pixelSize,
        pixelSize * 0.5 + star.yNorm * pixelSize,
        star.sizeNorm * pixelSize,
        star.color,
        star.alpha,
      );
    }
  }

  if (stamp && !textOnly) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(stamp, 0, 0, pixelSize, pixelSize);
  }
}

// A still frame that shows what each motion does: partway into the loop, and
// for motions that start hidden or tiny, the moment the subject is in view.
const POSTER_PROGRESS: Partial<Record<AnimationId, number>> = { peek: 0.5, zoom: 0.3 };
export function posterProgress(id: AnimationId, isAnimated: boolean) {
  return isAnimated ? POSTER_PROGRESS[id] ?? 0.12 : 0;
}
