import type { EditorSettings } from '../../types/emoji';
import { resolveRenderSource, vectorRasterSize, type RenderSource } from '../animations/renderer';
import { getStampCanvas } from '../animations/stamp';
import type { PreparedSource, VectorRasterSize } from '../processing/preprocess';
import { encodeAnimatedGif, exportAnimatedGif, withGifUrl } from './gifEncoder';
import { outputProblem } from './outputCheck';

export type BatchRequest = {
  source: Pick<RenderSource, 'bbox' | 'mec' | 'rasterScale' | 'stampBitmap'> & { canvas: ImageBitmap };
  jobs: EditorSettings[];
};
export type BatchReply = ReturnType<typeof encodeAnimatedGif>;

export function yieldToUiFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => window.setTimeout(resolve, 0)));
}

/** A preview may show an over-limit result so the user can adjust its settings. */
export async function encodeGifPreview(
  prepared: PreparedSource,
  settings: EditorSettings,
  signal: AbortSignal,
) {
  if (settings.animation === 'original') {
    signal.throwIfAborted();
    return exportAnimatedGif(prepared, settings);
  }
  const [result] = await encodeJobs(prepared, [settings], signal);
  signal.throwIfAborted();
  return withGifUrl(result);
}

export function encodeGifBatch(
  prepared: PreparedSource,
  jobs: EditorSettings[],
  signal: AbortSignal,
  onProgress: (count: number) => void,
) {
  return encodeJobs(prepared, jobs, signal, onProgress);
}

class BatchOutputError extends Error {}

async function encodeJobs(
  prepared: PreparedSource,
  jobs: EditorSettings[],
  signal: AbortSignal,
  zipProgress?: (count: number) => void,
): Promise<BatchReply[]> {
  signal.throwIfAborted();
  const entries: BatchReply[] = [];
  if (!jobs.length) return entries;
  let size: 0 | VectorRasterSize = 0;
  for (const job of jobs) {
    const requested = vectorRasterSize(prepared, job);
    if (requested > size) size = requested;
  }
  const source = await resolveRenderSource(prepared, size);
  signal.throwIfAborted();

  const add = (entry: BatchReply) => {
    if (zipProgress) {
      const problem = outputProblem(entry);
      if (problem) throw new BatchOutputError(`ZIP作成を中止しました（${entry.fileName}）。${problem}`);
    }
    entries.push(entry);
    zipProgress?.(entries.length);
  };

  // Send one still per batch. Original animations require their full frame stack.
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap !== 'undefined' &&
      jobs.every(j => j.animation !== 'original' && j.stamp === jobs[0].stamp)) {
    let worker: Worker | undefined;
    let canvas: ImageBitmap | undefined;
    let stampBitmap: ImageBitmap | undefined;
    let onAbort: (() => void) | undefined;
    try {
      canvas = await createImageBitmap(source.canvas);
      signal.throwIfAborted();
      // Draw once with the browser's Japanese fonts, even on a worker without them.
      const stamp = getStampCanvas(jobs[0].stamp);
      if (stamp) stampBitmap = await createImageBitmap(stamp);
      signal.throwIfAborted();
      const thread = new Worker(new URL('./gifBatch.worker.ts', import.meta.url), { type: 'module' });
      worker = thread;
      const request: BatchRequest = {
        source: { canvas, stampBitmap, bbox: source.bbox, mec: source.mec, rasterScale: source.rasterScale }, jobs,
      };
      await new Promise<void>((resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        thread.onerror = thread.onmessageerror = () => reject(new Error('Worker unavailable'));
        thread.onmessage = ({ data }: MessageEvent<BatchReply>) => {
          try {
            add(data);
            if (entries.length === jobs.length) resolve();
          } catch (err) {
            reject(err);
          }
        };
        const transfers = [request.source.canvas];
        if (stampBitmap) transfers.push(stampBitmap);
        thread.postMessage(request, transfers);
      });
      return entries;
    } catch (err) {
      signal.throwIfAborted();
      if (err instanceof BatchOutputError) throw err;
      // Module workers or 2D OffscreenCanvas may be unavailable. Complete only
      // the missing items on the main thread, yielding between files.
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      worker?.terminate();
      canvas?.close();
      stampBitmap?.close();
    }
  }

  for (const settings of jobs.slice(entries.length)) {
    if (zipProgress) await yieldToUiFrame();
    signal.throwIfAborted();
    add(encodeAnimatedGif(source, settings));
  }
  return entries;
}
