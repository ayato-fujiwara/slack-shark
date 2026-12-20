import type { EditorSettings } from '../../types/emoji';
import { getAnimationMeta, normalizeSlackShortcode } from '../animations/registry';
import { renderEmojiFrame, resolveRenderSource, vectorRasterSize, type RenderCanvas } from '../animations/renderer';
import { computeAlphaBBox, hasVisiblePixels } from '../processing/geometry';
import { binarizeAlphaForGif } from '../processing/imageEffects';
import type { PreparedSource } from '../processing/preprocess';
import { yieldToUiFrame } from './gifBatch';
import { computeFrameSchedule, distributeFrameDelaysMs, encodeFramesToGifBytes } from './gifEncoder';
import { isUnderSlackByteLimit, SLACK_EMOJI_MAX_FRAMES, verifyGifBytes } from './gifVerifier';
import { originalTimeline } from './originalSpeed';
import { createZipBlob, type ZipEntryInput } from './zipExporter';

export const TILE_LAYOUTS = ['2×1', '2×2', '3×3'] as const;
export type TileLayout = typeof TILE_LAYOUTS[number];
export const TILE_SIZE = 128;
const SIDE = 3 * TILE_SIZE;

export function tilePlan(layout: TileLayout, rawName: string) {
  const [columns, rows] = layout.split('×').map(Number);
  const name = /[a-z0-9]/i.test(rawName) ? normalizeSlackShortcode(rawName) : '';
  const grid = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => ({
      row, column, code: `${name}_${row + 1}_${column + 1}`,
    })),
  );
  return {
    columns, rows, cells: grid.flat(), name,
    fileName: `${name}_${columns}x${rows}.zip`,
    text: grid.map(line => line.map(cell => `:${cell.code}:`).join('')).join('\n'),
  };
}

function tileTimeline(prepared: PreparedSource, settings: EditorSettings) {
  if (settings.animation === 'static') return { indices: [0], delaysMs: [0] };
  if (settings.animation === 'original' && prepared.frameDelaysMs?.length) {
    return originalTimeline(prepared.frameDelaysMs, settings.originalSpeed, SLACK_EMOJI_MAX_FRAMES,
      !!settings.originalEffects?.length);
  }
  const { frameCount, actualDurationSec } = computeFrameSchedule(
    settings.durationSec, settings.frameCountMode, settings.manualFrames,
  );
  return {
    indices: Array.from({ length: frameCount }, (_, index) => index),
    delaysMs: distributeFrameDelaysMs(actualDurationSec * 1000, frameCount),
  };
}

// Use one crop across the entire loop so moving artwork never jumps at a seam.
export async function prepareTiles(prepared: PreparedSource, settings: EditorSettings, signal: AbortSignal) {
  const source = await resolveRenderSource(prepared, vectorRasterSize(prepared, settings, SIDE));
  const { indices, delaysMs } = tileTimeline(prepared, settings);
  const totalMs = delaysMs.reduce((sum, ms) => sum + ms, 0);
  const frames: RenderCanvas[] = [];
  const highRes = { ...settings, supersample: false };
  let left = SIDE, top = SIDE, right = 0, bottom = 0;
  let elapsed = 0;
  let last = performance.now();
  for (const [step, originalFrameIndex] of indices.entries()) {
    signal.throwIfAborted();
    const t = settings.animation === 'original' && totalMs ? elapsed / totalMs : step / indices.length;
    const frame = renderEmojiFrame(source, highRes, t, { outputSize: SIDE, originalFrameIndex });
    const ctx = frame.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('プレビューを作成できませんでした。');
    const box = computeAlphaBBox(ctx.getImageData(0, 0, SIDE, SIDE).data, SIDE, SIDE);
    if (!box.isEmpty) {
      left = Math.min(left, box.minX);
      top = Math.min(top, box.minY);
      right = Math.max(right, box.maxX + 1);
      bottom = Math.max(bottom, box.maxY + 1);
    }
    frames.push(frame);
    elapsed += delaysMs[step];
    if (performance.now() - last > 20) {
      await yieldToUiFrame();
      last = performance.now();
    }
  }
  if (right <= left || bottom <= top) throw new Error('画像が透明です。文字や透過設定を確認してください。');
  return { frames, delaysMs, totalMs, left, top, right, bottom };
}

export type TileAnimation = Awaited<ReturnType<typeof prepareTiles>>;

export function drawTileBoard(ctx: CanvasRenderingContext2D, animation: TileAnimation, zoom: number, index: number) {
  const { width, height } = ctx.canvas;
  const { left, top, right, bottom, frames } = animation;
  const scale = Math.min((width - 4) / (right - left), (height - 4) / (bottom - top)) * zoom / 100;
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frames[index], (width - (right + left) * scale) / 2,
    (height - (bottom + top) * scale) / 2, SIDE * scale, SIDE * scale);
}

function context(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('タイルの描画に失敗しました。');
  return ctx;
}

async function pngTile(pixels: ImageData) {
  const ctx = context(TILE_SIZE, TILE_SIZE);
  ctx.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>(resolve => ctx.canvas.toBlob(resolve, 'image/png'));
  if (!blob || !isUnderSlackByteLimit(blob.size)) throw new Error('PNGを128KB未満で作成できませんでした。');
  return new Uint8Array(await blob.arrayBuffer());
}

// Choose frame indices once, including the variable holds of an original GIF.
// Reducing frames for the largest cell must also re-encode every smaller cell.
export function sampleTileTimeline(delays: number[], count: number, original: boolean) {
  if (original) return originalTimeline(delays, 1, count);
  return {
    indices: Array.from({ length: count }, (_, index) => Math.round(index * delays.length / count)),
    delaysMs: distributeFrameDelaysMs(delays.reduce((a, b) => a + b, 0), count),
  };
}

export async function buildTilePack(
  animation: TileAnimation,
  settings: EditorSettings,
  plan: ReturnType<typeof tilePlan>,
  zoom: number,
  signal: AbortSignal,
  onProgress: (message: string) => void,
) {
  if (!plan.name) throw new Error('共通名に半角英数字を含めてください。');
  const gif = settings.animation !== 'static';
  const board = context(plan.columns * TILE_SIZE, plan.rows * TILE_SIZE);
  const cells = plan.cells.map(cell => ({ ...cell, frames: [] as ImageData[] }));
  let last = performance.now();
  for (const index of animation.frames.keys()) {
    signal.throwIfAborted();
    drawTileBoard(board, animation, zoom, index);
    for (const cell of cells) {
      const pixels = board.getImageData(cell.column * TILE_SIZE, cell.row * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      if (gif) binarizeAlphaForGif(pixels.data, settings.alphaThreshold);
      cell.frames.push(pixels);
    }
    if (performance.now() - last > 20) {
      await yieldToUiFrame();
      last = performance.now();
    }
  }

  const perFramePalette = getAnimationMeta(settings.animation).needsPerFramePalette;
  const colors = [settings.maxColors, ...[64, 32, 16, 8].filter(n => n < settings.maxColors)];
  let count = animation.frames.length;
  while (true) {
    const { indices, delaysMs } = sampleTileTimeline(animation.delaysMs, count, settings.animation === 'original');
    const entries: ZipEntryInput[] = [];
    for (const cell of cells) {
      onProgress(`${entries.length + 1} / ${cells.length} 枚${gif ? `・${count} コマ` : ''}`);
      await yieldToUiFrame();
      signal.throwIfAborted();
      const framesRgba = indices.map(i => cell.frames[i].data);
      if (!framesRgba.some(frame => hasVisiblePixels(frame, 8))) {
        throw new Error(`${cell.row + 1}行${cell.column + 1}列目が透明です。拡大率や分割方法を変えてください。`);
      }
      if (!gif) {
        entries.push({ fileName: `${cell.code}.png`, bytes: await pngTile(cell.frames[0]) });
        continue;
      }

      let encoded: Uint8Array | undefined;
      for (const maxColors of colors) {
        const bytes = encodeFramesToGifBytes({
          width: TILE_SIZE, height: TILE_SIZE, framesRgba, delaysMs,
          maxColors, perFramePalette, dither: settings.dither,
        });
        const check = verifyGifBytes(bytes);
        if (check.underSlackLimit && check.frameCount === count &&
            check.delaysCs.every((cs, i) => cs * 10 === delaysMs[i])) {
          encoded = bytes;
          break;
        }
        await yieldToUiFrame();
        signal.throwIfAborted();
      }
      if (!encoded) break;
      entries.push({ fileName: `${cell.code}.gif`, bytes: encoded });
    }
    if (entries.length === cells.length) {
      signal.throwIfAborted();
      return { fileName: plan.fileName, blob: createZipBlob(entries), count, text: plan.text };
    }
    if (count <= 2) throw new Error('すべてのタイルを128KB未満にできませんでした。設定を確認してください。');
    count = Math.max(2, Math.floor(count * 0.7));
  }
}
