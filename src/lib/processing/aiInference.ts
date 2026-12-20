import { preload, removeBackground } from '@imgly/background-removal';
import type { CutoutModel } from '../../types/emoji';

export interface AiCutoutProgress {
  label: string;
  pct: number;
}

export type AiRequest = { image: Blob; model: CutoutModel };
export type AiReply =
  | AiCutoutProgress
  | { alpha: Uint8Array }
  | { error: string; isTypeError: boolean };
type Report = (progress: AiCutoutProgress) => void;

// IMG.LY 1.7 memoizes initialization (including the progress callback and any
// rejection) by serialized config. Route events to the current request and
// change the local key only after failed initialization in the fallback path.
const sessions = new Map<CutoutModel, { attempt: number; report?: Report }>();

export async function inferAlpha({ image, model }: AiRequest, report: Report) {
  const session = sessions.get(model) ?? { attempt: 0 };
  sessions.set(model, session);
  session.report = report;
  const config = {
    model,
    initializationAttempt: session.attempt,
    output: { format: 'image/x-rgba8' as const },
    progress(key: string, current: number, total: number) {
      if (key.startsWith('fetch:')) {
        const ratio = total > 0 ? current / total : 0;
        const pct = key.startsWith('fetch:/models/') ? 5 + Math.round(45 * ratio) : 55;
        session.report?.({ label: 'AIモデルを取得中…', pct });
      } else if (key.startsWith('compute:')) {
        session.report?.({ label: '被写体を解析して背景を消しています…', pct: 65 + current * 8 });
      }
    },
  };

  try {
    try {
      await preload(config);
    } catch (error) {
      session.attempt++;
      throw error;
    }
    const result = await removeBackground(image, config);
    if (result.size !== image.size) throw new Error('マスクのサイズが一致しません。');
    report({ label: 'マスクを生成中…', pct: 95 });
    const rgba = new Uint8Array(await result.arrayBuffer());
    const alpha = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    return alpha;
  } finally {
    if (session.report === report) session.report = undefined;
  }
}
