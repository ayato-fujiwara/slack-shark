import type { CutoutModel } from '../../types/emoji';
import type { AiCutoutProgress, AiReply, AiRequest } from './aiInference';

interface Options {
  model: CutoutModel;
  signal: AbortSignal;
  onProgress: (progress: AiCutoutProgress) => void;
}

// Keep at most one idle model between successive edits. A failed or cancelled
// worker must be discarded along with its model and pending requests.
let idle: { worker: Worker; model: CutoutModel; timeout: number } | undefined;

function takeWorker(model: CutoutModel) {
  if (idle) {
    const cached = idle;
    idle = undefined;
    clearTimeout(cached.timeout);
    if (cached.model === model) return cached.worker;
    cached.worker.terminate();
  }
  try {
    return new Worker(new URL('./aiCutout.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

async function inferInWorker(request: AiRequest, { signal, onProgress }: Options) {
  const worker = takeWorker(request.model);
  if (!worker) return null;
  let reusable = false;
  let onAbort: (() => void) | undefined;
  try {
    const result = await new Promise<Uint8Array | null>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      // Unsupported module workers can fail asynchronously during startup.
      worker.onerror = worker.onmessageerror = () => resolve(null);
      worker.onmessage = ({ data }: MessageEvent<AiReply>) => {
        if ('error' in data) {
          reject(data.isTypeError ? new TypeError(data.error) : new Error(data.error));
        } else if ('alpha' in data) {
          resolve(data.alpha);
        } else {
          onProgress(data);
        }
      };
      worker.postMessage(request);
    });
    reusable = result !== null;
    return result;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    if (reusable && !idle) {
      const timeout = window.setTimeout(() => {
        worker.terminate();
        idle = undefined;
      }, 60_000);
      idle = { worker, model: request.model, timeout };
    } else {
      worker.terminate();
    }
  }
}

export async function runAiSubjectCutout(canvas: HTMLCanvasElement, options: Options) {
  const { signal, model, onProgress } = options;
  signal.throwIfAborted();
  onProgress({ label: 'AIモジュールを準備中…', pct: 5 });
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
  // Raw RGBA avoids PNG conversions and works in workers without OffscreenCanvas.
  const image = new Blob([ctx.getImageData(0, 0, width, height).data], {
    type: `image/x-rgba8;width=${width};height=${height}`,
  });
  const request = { image, model };
  const alpha = await inferInWorker(request, options);
  signal.throwIfAborted();
  if (alpha) return alpha;
  const { inferAlpha } = await import('./aiInference');
  signal.throwIfAborted();
  return inferAlpha(request, onProgress);
}
