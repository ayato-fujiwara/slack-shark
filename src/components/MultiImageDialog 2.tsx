import { ArrowDown, ArrowUp, Download, FileImage, Film, Package, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorSettings, ExportCompleteInfo } from '../types/emoji';
import { getAnimationMeta } from '../lib/animations/registry';
import {
  batchNames, batchSettings, combineImages, convertBatch, MAX_BATCH_FILES, validDelay,
} from '../lib/export/multiImage';
import { detectFormat } from '../lib/loaders';
import { triggerDownload } from '../lib/export/zipExporter';
import { ExportDialog, iconButton } from './ExportDialog';

interface MultiImageDialogProps {
  files: File[];
  settings: EditorSettings;
  onClose: () => void;
  onExportComplete: (info: ExportCompleteInfo) => void;
  onOpenGif: (file: File, signal: AbortSignal) => Promise<boolean>;
}

function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!['jpg', 'png', 'gif', 'webp', 'svg'].includes(detectFormat(file) ?? '')) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url
    ? <img className="size-9 shrink-0 rounded-sm bg-slack-dark object-contain" loading="lazy"
        alt="" src={url} onError={() => setUrl('')} />
    : <FileImage className="size-9 shrink-0 p-2 text-ink-muted" />;
}

export function MultiImageDialog({ files, settings, onClose, onOpenGif, onExportComplete }: MultiImageDialogProps) {
  const [steps, setSteps] = useState(() => files.map((file, id) => ({ file, id, delayMs: 300 })));
  const [sequence, setSequence] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const busy = progress !== null;
  const config = batchSettings(settings);
  const names = batchNames(steps.map(step => step.file), config);
  const isStatic = config.animation === 'static';
  const totalMs = steps.reduce((ms, step) => ms + step.delayMs, 0);
  const invalid = sequence
    ? steps.length < 2 || steps.length > 8 ? '静止画を2〜8枚選んでください。'
      : steps.some(step => !validDelay(step.delayMs)) ? '20〜655350ミリ秒を10ミリ秒刻みで指定してください。' : ''
    : steps.length > MAX_BATCH_FILES ? `一度に変換できるのは${MAX_BATCH_FILES}枚までです。` : '';

  useLayoutEffect(() => () => pending.current?.abort(), [files, settings]);

  function move(index: number, offset: number) {
    const next = [...steps];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setSteps(next);
    setError('');
  }

  async function run() {
    if (invalid || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setProgress(0);
    try {
      if (sequence) {
        const file = await combineImages(steps, controller.signal, setProgress);
        if (controller.signal.aborted) return;
        // Keep the ordered frames and timing if the user declines to discard the current edit.
        if (!await onOpenGif(file, controller.signal)) return;
      } else {
        const { fileName, blob } = await convertBatch(steps, settings, controller.signal, setProgress);
        if (controller.signal.aborted) return;
        triggerDownload(blob, fileName);
        onExportComplete({ kind: 'zip', fileName, blob });
      }
      onClose();
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '画像を変換できませんでした。');
    } finally {
      pending.current = null;
      setProgress(null);
    }
  }

  return (
    <ExportDialog title="複数の画像を開く" onClose={onClose}
      tools={<span className="ml-auto text-primary-ink">{steps.length}枚</span>}>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <div className="space-y-2 border-b border-edge p-3 leading-relaxed sm:px-5">
          <div className="grid grid-cols-2 gap-2">
            {['お揃い一括変換', 'コマ結合GIF作成'].map((label, i) => {
              const Icon = i ? Film : Package;
              return <button key={label} type="button" aria-pressed={sequence === !!i} disabled={busy}
                onClick={() => { setSequence(!!i); setError(''); }}
                className="flex min-h-10 items-center justify-center gap-1 rounded-sm border border-edge-strong bg-raised text-xs font-medium hover:bg-hover aria-pressed:border-primary-bright aria-pressed:bg-primary-surface aria-pressed:text-primary-ink sm:text-xs">
                <Icon className="size-4" />{label}
              </button>;
            })}
          </div>
          {sequence ? (
            <p>静止画2〜8枚を上から順に再生します。各コマの表示時間をミリ秒で指定し、結合後にエディタで仕上げます。</p>
          ) : (
            <>
              <p>
                {getAnimationMeta(config.animation).label}{!isStatic && ` · ${config.durationSec.toFixed(2)}秒/周`}
                {' · '}{config.outlineMode === 'none' ? 'フチなし' : `フチ ${config.outlineWidth}px`}
                {' · '}{isStatic ? 'PNG' : 'GIF'}で一括保存
              </p>
              <p className="text-xs text-ink-muted">
                編集設定を各画像に適用します。トリミングと背景を消した範囲は除き、複数ページやGIFは先頭の画像を使います。
                {settings.animation === 'original' && '「元GIF」の代わりに回転を使います。'}
              </p>
            </>
          )}
        </div>
        <ol className="divide-y divide-edge px-3 sm:px-5">
          {steps.map((step, index) => (
            <li key={step.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="w-4 text-center tabular-nums text-ink-muted">{index + 1}</span>
              <Thumbnail file={step.file} />
              <div className="min-w-0 flex-1 basis-32">
                <p className="truncate" title={step.file.name}>{step.file.name}</p>
                {!sequence && <p className="mt-0.5 font-mono text-xs break-all text-primary-ink">
                  {names[index]}.{isStatic ? 'png' : 'gif'}
                </p>}
              </div>
              <div className="ml-auto flex items-center">
                {sequence && (
                  <>
                    <input type="number" min={20} max={655350} step={10} aria-label={`${index + 1}コマ目の表示時間（ミリ秒）`}
                      disabled={busy} value={step.delayMs || ''} aria-invalid={!validDelay(step.delayMs)}
                      onChange={e => {
                        const delayMs = e.target.valueAsNumber || 0;
                        setSteps(steps.map(row => row.id === step.id ? { ...row, delayMs } : row));
                        setError('');
                      }}
                      className="h-8 w-22 rounded-sm border border-edge-strong bg-canvas px-1 text-right font-mono text-base aria-invalid:border-danger sm:text-xs" />
                    <span className="mr-2 ml-1 text-ink-muted">ms</span>
                    <button type="button" className={iconButton} disabled={busy || index === 0}
                      aria-label={`${index + 1}コマ目を上へ`} onClick={() => move(index, -1)}><ArrowUp className="size-4" /></button>
                    <button type="button" className={iconButton} disabled={busy || index === steps.length - 1}
                      aria-label={`${index + 1}コマ目を下へ`} onClick={() => move(index, 1)}><ArrowDown className="size-4" /></button>
                  </>
                )}
                <button type="button" className={iconButton} disabled={busy || steps.length <= (sequence ? 2 : 1)}
                  aria-label={`${index + 1}枚目を外す`} onClick={() => {
                    setSteps(steps.filter(item => item.id !== step.id));
                    setError('');
                  }}><X className="size-4" /></button>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="shrink-0 border-t border-edge bg-panel px-3 py-3 sm:px-5">
        {(invalid || error) && <p role="alert" className="mb-2 max-h-[24dvh] overflow-y-auto break-all text-danger-ink">{invalid || error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span role="status" className="mr-auto text-ink-muted tabular-nums">
            {busy ? `変換中 ${progress} / ${steps.length}`
              : sequence ? `${steps.length}コマ · ${(totalMs / 1000).toFixed(2)}秒` : `${steps.length}点`}
          </span>
          {busy && <button type="button" className="h-9 rounded-sm border border-danger-edge px-3 text-danger-ink"
            onClick={() => pending.current?.abort()}>中止</button>}
          <button type="button" disabled={busy || !!invalid} onClick={run}
            className="inline-flex h-9 items-center gap-1.5 rounded-sm bg-primary px-3 font-semibold text-white hover:bg-primary-bright disabled:opacity-40">
            {sequence ? <><Film className="size-4" />結合して開く</> : <><Download className="size-4" />一括変換してZIP保存</>}
          </button>
        </div>
      </div>
    </ExportDialog>
  );
}
