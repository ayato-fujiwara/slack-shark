import type { EditorSettings, LoadedMedia } from '../../types/emoji';
import { normalizeSlackShortcode, suggestEmojiName } from '../animations/registry';
import { loadMediaFile, sanitizeEmojiName } from '../loaders';
import { prepareMediaSource } from '../processing/preprocess';
import { encodeGifBatch, yieldToUiFrame } from './gifBatch';
import { encodeFramesToGifBytes } from './gifEncoder';
import { verifyGifBytes } from './gifVerifier';
import { outputProblem } from './outputCheck';
import { exportStaticPng } from './pngExporter';
import { createZipBlob, type ZipEntryInput } from './zipExporter';
import { binarizeAlphaForGif } from '../processing/imageEffects';
import { hasVisiblePixels } from '../processing/geometry';

export const MAX_BATCH_FILES = 100;
export interface ImageStep {
  file: File;
  delayMs: number;
}

export function batchSettings(settings: EditorSettings): EditorSettings {
  return {
    ...settings,
    animation: settings.animation === 'original' ? 'spin' : settings.animation,
    cropRect: null,
    cutoutEnabled: false,
    selectedGifFrameIndex: 0,
  };
}

// Disambiguate identical stems (including Japanese-only filenames) before the
// user reviews the list, so previewed names and downloaded entries agree.
export function batchNames(files: File[], settings: EditorSettings) {
  const used = new Set<string>();
  return files.map(file => {
    const base = suggestEmojiName(sanitizeEmojiName(file.name), settings);
    let candidate = base;
    for (let n = 2; used.has(candidate); ++n) candidate = `${base}_${n}`;
    used.add(candidate);
    return candidate;
  });
}

async function processImages(
  steps: ImageStep[],
  signal: AbortSignal,
  progress: (count: number) => void,
  process: (media: LoadedMedia, index: number) => Promise<void>,
) {
  // Never hold all decoded sources at once. A PDF may retain a worker and a
  // GIF may have many frames, even when only the first image is being used.
  for (const [index, { file }] of steps.entries()) {
    signal.throwIfAborted();
    await yieldToUiFrame();
    signal.throwIfAborted();
    let source: LoadedMedia | undefined;
    try {
      source = await loadMediaFile(file);
      signal.throwIfAborted();
      await process(source, index);
      signal.throwIfAborted();
      progress(index + 1);
    } catch (error) {
      signal.throwIfAborted();
      const message = error instanceof Error ? error.message : '変換できませんでした。';
      const label = message.includes(file.name) ? '' : `「${file.name}」`;
      throw new Error(`${index + 1}枚目${label}　${message}`);
    } finally {
      source?.dispose?.();
    }
  }
}

export async function convertBatch(
  steps: ImageStep[], settings: EditorSettings, signal: AbortSignal, progress: (count: number) => void,
) {
  if (!steps.length || steps.length > MAX_BATCH_FILES) throw new Error(`${MAX_BATCH_FILES}枚まで選べます。`);
  const config = batchSettings(settings);
  const names = batchNames(steps.map(step => step.file), config);
  const entries: ZipEntryInput[] = [];
  await processImages(steps, signal, progress, async (media, index) => {
    const prepared = prepareMediaSource(media, config);
    const emojiName = names[index];
    if (config.animation === 'static') {
      const png = await exportStaticPng(prepared, config, emojiName);
      URL.revokeObjectURL(png.url);
      const problem = outputProblem(png);
      if (problem) throw new Error(problem);
      entries.push({ bytes: png.bytes, fileName: png.fileName });
    } else {
      const [gif] = await encodeGifBatch(prepared, [{ ...config, emojiName }], signal, () => {});
      entries.push({ bytes: gif.bytes, fileName: gif.fileName });
    }
  });
  signal.throwIfAborted();
  return { fileName: `emoji_${config.animation}_batch.zip`, blob: createZipBlob(entries) };
}

// Fit each whole image to the same square. In particular, avoid trimming
// individual frames and accidentally centring a moving subject in every pose.
function sequenceFrame(source: LoadedMedia) {
  if ((source.frames?.length ?? 1) > 1) throw new Error('コマには静止画を使ってください。');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('画像を描画できません。');
  const scale = 128 / Math.max(source.width, source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.canvas, (128 - w) / 2, (128 - h) / 2, w, h);
  const rgba = ctx.getImageData(0, 0, 128, 128).data;
  binarizeAlphaForGif(rgba, 110);
  if (!hasVisiblePixels(rgba)) throw new Error('透明なコマです。画像を確認してください。');
  return rgba;
}

export function validDelay(ms: number) {
  return Number.isInteger(ms) && ms >= 20 && ms <= 655350 && ms % 10 === 0;
}

export async function combineImages(
  steps: ImageStep[], signal: AbortSignal, progress: (count: number) => void,
) {
  if (steps.length < 2 || steps.length > 8) throw new Error('静止画を2〜8枚選んでください。');
  const delaysMs = steps.map(step => step.delayMs);
  if (!delaysMs.every(validDelay)) throw new Error('表示時間は20〜655350ミリ秒を10ミリ秒刻みで指定してください。');
  const framesRgba: Uint8ClampedArray[] = [];
  await processImages(steps, signal, progress, async source => { framesRgba.push(sequenceFrame(source)); });
  // Reduce colours only. Dropping any of the user-selected poses would also
  // lose that pose's individual delay.
  for (const maxColors of [256, 128, 64, 32, 16]) {
    await yieldToUiFrame();
    signal.throwIfAborted();
    const bytes = encodeFramesToGifBytes({
      width: 128, height: 128, framesRgba, delaysMs, maxColors, perFramePalette: true, dither: false,
    });
    if (verifyGifBytes(bytes).underSlackLimit) {
      const base = normalizeSlackShortcode(sanitizeEmojiName(steps[0].file.name));
      return new File([new Uint8Array(bytes)], `${base}_sequence.gif`, { type: 'image/gif' });
    }
  }
  throw new Error('128KB未満に収まりません。コマ数を減らしてお試しください。');
}
