import type { AnimationId, EditorSettings, EmojiPack } from '../../types/emoji';
import { getAnimationMeta, normalizeSlackShortcode } from '../animations/registry';
import type { PreparedSource } from '../processing/preprocess';
import { encodeGifBatch, yieldToUiFrame } from './gifBatch';
import { outputProblem } from './outputCheck';
import { exportStaticPng } from './pngExporter';
import { createZipBlob, type ZipEntryInput } from './zipExporter';

export type PackItem = EmojiPack['items'][number];

export function newPackItem(animation: AnimationId): PackItem {
  return { animation, durationSec: getAnimationMeta(animation).defaultDurationSec, name: animation };
}

// Keep the editable text intact during IME composition. Check the names that
// will actually go into Slack, including collisions between PNGs and GIFs.
export function inspectPack(pack: EmojiPack) {
  const prefix = pack.prefix.trim();
  const invalidPrefix = !!prefix && !/[a-z0-9]/i.test(prefix);
  const base = prefix && !invalidPrefix ? normalizeSlackShortcode(prefix) : '';
  const codes = pack.items.map(({ name }) => {
    if (!/[a-z0-9]/i.test(name) || invalidPrefix) return '';
    const suffix = normalizeSlackShortcode(name);
    return base ? `${base}_${suffix}` : suffix;
  });
  const rows = pack.items.map((item, index) => {
    const code = codes[index];
    const error = !/[a-z0-9]/i.test(item.name)
      ? '半角英数字を含む名前を入力してください。'
      : code && codes.indexOf(code) !== codes.lastIndexOf(code)
        ? 'パック内で名前が重複しています。'
        : null;
    const extension = item.animation === 'static' ? 'png' : 'gif';
    return { item, code, error, fileName: code && `${code}.${extension}` };
  });
  return {
    invalidPrefix,
    rows,
    canExport: !invalidPrefix && rows.length > 0 && rows.every(row => !row.error),
    zipName: `${base || 'emoji'}_pack.zip`,
  };
}

export async function buildEmojiPack(
  prepared: PreparedSource,
  settings: EditorSettings,
  pack: EmojiPack,
  signal: AbortSignal,
  onProgress: (count: number) => void,
) {
  const { canExport, rows, zipName } = inspectPack(pack);
  if (!canExport) throw new Error('パックの選択と名前を確認してください。');
  signal.throwIfAborted();
  await yieldToUiFrame();
  signal.throwIfAborted();
  const entries: ZipEntryInput[] = [];
  const still = rows.find(({ item }) => item.animation === 'static');
  if (still) {
    const png = await exportStaticPng(prepared, settings, still.code);
    URL.revokeObjectURL(png.url);
    signal.throwIfAborted();
    const problem = outputProblem(png);
    if (problem) throw new Error(`${png.fileName} を保存できません。${problem}`);
    entries.push({ fileName: png.fileName, bytes: png.bytes });
    onProgress(1);
  }

  const jobs = rows.filter(({ item }) => item.animation !== 'static').map(({ item, code }) => ({
    ...settings, animation: item.animation, durationSec: item.durationSec, emojiName: code,
  }));
  const gifs = await encodeGifBatch(prepared, jobs, signal, n => onProgress(entries.length + n));
  signal.throwIfAborted();
  return { fileName: zipName, blob: createZipBlob([...entries, ...gifs]) };
}
