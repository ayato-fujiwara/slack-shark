import { Check, Copy, Download, RotateCcw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { normalizeSlackShortcode } from '../lib/animations/registry';
import { findFrameIndexAtTimeMs } from '../lib/export/gifDecoder';
import {
  buildTilePack, drawTileBoard, prepareTiles, TILE_LAYOUTS, TILE_SIZE, tilePlan,
  type TileAnimation, type TileLayout,
} from '../lib/export/tilePack';
import { triggerDownload } from '../lib/export/zipExporter';
import type { PreparedSource } from '../lib/processing/preprocess';
import type { EditorSettings, ExportCompleteInfo } from '../types/emoji';
import { ExportDialog, iconButton } from './ExportDialog';

interface TileDialogProps {
  open: boolean;
  onClose: () => void;
  settings: EditorSettings;
  prepared: PreparedSource;
  onExportComplete: (info: ExportCompleteInfo) => void;
}

export function TileDialog({ open, ...props }: TileDialogProps) {
  return open ? <TileEditor {...props} /> : null;
}

function TilePreview({ animation, columns, rows, zoom }: {
  animation: TileAnimation; columns: number; rows: number; zoom: number;
}) {
  const preview = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = preview.current?.getContext('2d');
    if (!ctx) return;
    let id = 0;
    let shown = -1;
    const start = performance.now();
    const tick = (now: number) => {
      const index = findFrameIndexAtTimeMs(animation.delaysMs, now - start);
      if (index !== shown) {
        drawTileBoard(ctx, animation, zoom, index);
        shown = index;
      }
      if (animation.frames.length > 1) id = requestAnimationFrame(tick);
    };
    tick(start);
    return () => cancelAnimationFrame(id);
  }, [animation, columns, rows, zoom]);
  return (
    <div className="checker-dark relative w-full max-w-[min(32dvh,256px)] overflow-hidden rounded-sm border border-edge-strong">
      <canvas ref={preview} className="block w-full" aria-label="タイルの分割プレビュー"
        width={columns * TILE_SIZE} height={rows * TILE_SIZE} />
      <div className="absolute inset-0 grid" aria-hidden style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {Array.from({ length: columns * rows }, (_, i) =>
          <div key={i} className="outline outline-1 outline-primary-bright/80" />)}
      </div>
    </div>
  );
}

function TileEditor({ prepared, settings, onClose, onExportComplete }: Omit<TileDialogProps, 'open'>) {
  const [animation, setAnimation] = useState<TileAnimation>();
  const [layout, setLayout] = useState<TileLayout>('2×2');
  const [name, setName] = useState(() => normalizeSlackShortcode(settings.emojiName));
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [saved, setSaved] = useState<{ text: string; count: number }>();
  const [copy, setCopy] = useState<'ready' | 'copied' | 'manual'>('ready');
  const placement = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);
  const plan = tilePlan(layout, name);
  const busy = !!progress;
  const gif = settings.animation !== 'static';

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setAnimation(undefined);
    setSaved(undefined);
    void prepareTiles(prepared, settings, controller.signal).then(result => {
      if (!controller.signal.aborted) setAnimation(result);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'プレビューを作れませんでした。');
    });
    return () => controller.abort();
  }, [prepared, settings]);
  useLayoutEffect(() => () => pending.current?.abort(), [prepared, settings]);

  function resetResult() {
    if (animation) setError('');
    setSaved(undefined);
    setCopy('ready');
  }

  async function download() {
    if (!animation || pending.current || !plan.name) return;
    const controller = new AbortController();
    pending.current = controller;
    resetResult();
    setProgress('分割中…');
    try {
      const result = await buildTilePack(animation, settings, plan, zoom, controller.signal, setProgress);
      if (controller.signal.aborted) return;
      const { fileName, blob, text, count } = result;
      triggerDownload(blob, fileName);
      setSaved({ text, count });
      onExportComplete({ kind: 'zip', fileName, blob });
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'タイルを保存できませんでした。');
    } finally {
      pending.current = null;
      setProgress('');
    }
  }

  async function copyPlacement() {
    if (!saved) return;
    try {
      await navigator.clipboard.writeText(saved.text);
      setCopy('copied');
    } catch {
      placement.current?.select();
      setCopy('manual');
    }
  }

  return (
    <ExportDialog title="連結タイル" onClose={onClose}>
      <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-4 sm:grid-cols-[0.95fr_1.05fr] sm:p-5">
        <div className="flex min-w-0 flex-col items-center justify-center gap-2">
          {animation ? (
            <TilePreview animation={animation} columns={plan.columns} rows={plan.rows} zoom={zoom} />
          ) : !error && <p role="status">プレビューを準備中…</p>}
          <span className="text-xs text-ink-muted">
            各128×128 px・128KB未満の{gif ? 'GIF' : 'PNG'} × {plan.cells.length}枚
          </span>
        </div>
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <legend className="mb-2 font-semibold">分割方法</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {TILE_LAYOUTS.map(value => (
              <button key={value} type="button" aria-pressed={layout === value}
                className="h-9 rounded-sm border border-edge-strong hover:bg-hover aria-pressed:border-primary-bright aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
                onClick={() => { setLayout(value); resetResult(); }}>
                {value}{value === '2×1' && ' 横長'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="tile-zoom">拡大率</label>
            <input id="tile-zoom" type="range" min={50} max={250} value={zoom}
              className="studio-slider min-w-0 flex-1"
              onChange={e => { setZoom(e.target.valueAsNumber); resetResult(); }} />
            <span className="w-9 text-right font-mono">{zoom}%</span>
            <button type="button" className={iconButton} aria-label="拡大率を100%に戻す"
              onClick={() => { setZoom(100); resetResult(); }}><RotateCcw className="size-3.5" /></button>
          </div>
          <label className="block">
            タイルの共通名
            <input className="mt-1.5 block h-9 w-full rounded-sm border border-edge-strong bg-canvas px-2 font-mono text-base text-white aria-invalid:border-danger sm:text-xs"
              type="text" aria-invalid={!plan.name} autoCapitalize="none" spellCheck={false} maxLength={64}
              value={name} onChange={e => { setName(e.target.value); resetResult(); }} />
          </label>
          {plan.name
            ? <p className="font-mono text-xs break-all text-primary-ink">{plan.cells[0].code}.{gif ? 'gif' : 'png'} 〜</p>
            : <p className="text-danger-ink">共通名に半角英数字を含めてください。</p>}
          <p className="leading-relaxed text-ink-muted">
            {gif && '全タイルのコマ数と表示時間を揃えて保存します。'}
            保存後、Slackへの投稿用テキストをコピーできます。
          </p>
        </fieldset>
      </div>
      <div className="shrink-0 space-y-2 border-t border-edge bg-panel p-3 sm:px-5">
        {error && <p role="alert" className="text-danger-ink">{error}</p>}
        {saved && (
          <div className="space-y-2">
            <p className="text-success-ink" role="status">
              {plan.cells.length}枚を保存しました{gif && `（各${saved.count}コマ・${(animation?.totalMs ?? 0) / 1000}秒）`}。
            </p>
            <div className="flex items-center gap-2">
              <textarea ref={placement} aria-label="Slack用の配置テキスト" value={saved.text} readOnly rows={plan.rows}
                wrap="off" className="min-w-0 flex-1 resize-none rounded-sm border border-edge-strong bg-canvas p-2 font-mono text-xs text-primary-ink"
                onFocus={e => e.currentTarget.select()} />
              <button type="button" onClick={copyPlacement}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm border border-primary-bright bg-primary-surface px-2 text-primary-ink hover:bg-primary-surface">
                {copy === 'copied' ? <><Check className="size-4" />コピー済み</> : <><Copy className="size-4" />配置をコピー</>}
              </button>
            </div>
            {copy === 'manual' && <p role="alert" className="text-warning-ink">選択したテキストを手動でコピーしてください。</p>}
          </div>
        )}
        <div className="flex items-center gap-2">
          <span role="status" className="min-w-0 flex-1 truncate text-xs text-ink-muted">
            {progress || (plan.name && plan.fileName)}
          </span>
          {busy && (
            <button type="button" className="h-9 rounded-sm border border-danger-edge px-3 text-danger-ink"
              onClick={() => pending.current?.abort()}>中止</button>
          )}
          <button type="button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm bg-primary px-3 font-semibold text-white hover:bg-primary-bright disabled:opacity-40"
            disabled={busy || !animation || !plan.name} onClick={download}>
            <Download className="size-4" />タイルをZIP保存
          </button>
        </div>
      </div>
    </ExportDialog>
  );
}
