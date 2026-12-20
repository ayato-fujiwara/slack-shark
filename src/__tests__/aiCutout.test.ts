import { afterEach, describe, expect, it, vi } from 'vitest';
import { preload, removeBackground } from '@imgly/background-removal';
import { runAiSubjectCutout } from '../lib/processing/aiCutout';
import type { AiReply } from '../lib/processing/aiInference';

vi.mock('@imgly/background-removal', () => ({
  preload: vi.fn(),
  removeBackground: vi.fn(),
}));

const canvas = {
  width: 2,
  height: 1,
  getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(8) }) }),
} as unknown as HTMLCanvasElement;

function run(controller: AbortController, onProgress = vi.fn()) {
  return runAiSubjectCutout(canvas, {
    model: 'isnet_quint8',
    signal: controller.signal,
    onProgress,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AI mask lifecycle', () => {
  it('discards failed workers, reuses a successful model, and stops inference on cancellation', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    const workers: TestWorker[] = [];
    class TestWorker {
      onmessage!: (event: { data: AiReply }) => void;
      postMessage() { workers.push(this); }
      terminate = vi.fn();
    }
    vi.stubGlobal('Worker', TestWorker);
    const controller = new AbortController();
    const failure = run(controller);
    workers[0].onmessage({ data: { error: 'Failed to fetch', isTypeError: true } });
    await expect(failure).rejects.toBeInstanceOf(TypeError);
    expect(workers[0].terminate).toHaveBeenCalledOnce();

    const invalid = run(controller);
    workers[1].onmessage({ data: { error: 'サイズ不一致', isTypeError: false } });
    await expect(invalid).rejects.toMatchObject({ name: 'Error', message: 'サイズ不一致' });
    expect(workers[1].terminate).toHaveBeenCalledOnce();

    const retry = run(controller);
    const alpha = new Uint8Array([0, 255]);
    workers[2].onmessage({ data: { alpha } });
    expect(await retry).toEqual(alpha);
    const repeat = run(controller);
    expect(workers[3]).toBe(workers[2]);
    controller.abort();
    await expect(repeat).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[2].terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries failed initialization without workers and keeps cached progress routed to the latest run', async () => {
    vi.stubGlobal('Worker', undefined);
    const controller = new AbortController();
    const first = vi.fn();
    const next = vi.fn();
    vi.mocked(preload).mockRejectedValueOnce(new TypeError('offline'));
    await expect(run(controller)).rejects.toThrow('offline');

    // IMG.LY retains the callback from the first successful initialization.
    const calls = vi.mocked(preload).mock.calls;
    vi.mocked(removeBackground).mockImplementation(async () => {
      calls[1][0]?.progress?.('compute:inference', 1, 4);
      return new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])]);
    });
    expect(await run(controller, first)).toEqual(new Uint8Array([4, 8]));
    first.mockClear();
    await run(controller, next);
    expect(JSON.stringify(calls[1])).not.toBe(JSON.stringify(calls[0]));
    expect(JSON.stringify(calls[2])).toBe(JSON.stringify(calls[1]));
    expect(first).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ label: '被写体を解析して背景を消しています…' }));
  });
});
