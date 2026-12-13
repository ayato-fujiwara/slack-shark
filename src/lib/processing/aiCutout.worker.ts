import { inferAlpha, type AiRequest } from './aiInference';

self.onmessage = async ({ data }: MessageEvent<AiRequest>) => {
  try {
    const alpha = await inferAlpha(data, progress => self.postMessage(progress));
    self.postMessage({ alpha }, { transfer: [alpha.buffer] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'AIモデルを読み込めませんでした。',
      isTypeError: error instanceof TypeError,
    });
  }
};
