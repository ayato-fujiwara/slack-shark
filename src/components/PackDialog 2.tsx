import { Check, Download, Moon, Package, Plus, RotateCcw, Sun, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ANIMATION_PRESETS, getAnimationMeta } from '../lib/animations/registry';
import { hasStamp } from '../lib/animations/stamp';
import { drawMotionTileFrame, posterProgress, prepareThumbnailSprite } from '../lib/animations/thumbnailPreview';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { buildEmojiPack, inspectPack, newPackItem, type PackItem } from '../lib/export/emojiPack';
import { triggerDownload } from '../lib/export/zipExporter';
import type { PreparedSource } from '../lib/processing/preprocess';
import type { AnimationId, EditorSettings, EmojiPack, ExportCompleteInfo, LoadedMedia } from '../types/emoji';

import { ExportDialog, iconButton } from './ExportDialog';

interface PackDialogProps {
  open: boolean;
  onClose: () => void;
  settings: EditorSettings;
  media: LoadedMedia;
  prepared: PreparedSource;
  pack: EmojiPack;
  onChange: (pack: EmojiPack) => void;
  onExportComplete: (info: ExportCompleteInfo) => void;
}

const choices = ANIMATION_PRESETS.filter(p => p.id !== 'original');
const reactions = ['nod', 'bow', 'check'] as const;
const field = 'min-w-0 rounded-sm border border-edge-strong bg-canvas px-2 h-8 text-base sm:text-xs font-mono text-white aria-invalid:border-danger';

function CycleInput({ item, onChange }: { item: PackItem; onChange: (seconds: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const meta = getAnimationMeta(item.animation);
  return (
    <div className="flex items-center">
      <input type="number" min={0.2} max={4} step={0.01} inputMode="decimal"
        aria-label={`${meta.label}の周期（秒）`} title="1周の秒数（0.20〜4.00）"
        className={`${field} w-20 scroll-my-3 px-1 text-center tabular-nums sm:w-16`}
        value={draft ?? item.durationSec}
        onChange={e => {
          setDraft(e.target.value);
          if (e.target.validity.valid && e.target.value) onChange(e.target.valueAsNumber);
        }}
        onBlur={e => {
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v)) onChange(Math.max(0.2, Math.min(4, Number(v.toFixed(2)))));
          setDraft(null);
        }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
      <span className="ml-1 text-xs text-ink-muted">秒</span>
      <button type="button" aria-label={`${meta.label}を標準の周期に戻す`} title={`標準の${meta.defaultDurationSec}秒に戻す`}
        className={iconButton} onClick={() => onChange(meta.defaultDurationSec)}>
        <RotateCcw className="size-3.5" />
      </button>
    </div>
  );
}

export function PackDialog({ open, ...props }: PackDialogProps) {
  return open ? <PackEditor {...props} /> : null;
}

function PackEditor({
  onClose, settings, media, prepared, pack, onChange, onExportComplete,
}: Omit<PackDialogProps, 'open'>) {
  const pending = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [light, setLight] = useState(false);
  const [editing, setEditing] = useState(false);
  const { rows, canExport, invalidPrefix, zipName } = inspectPack(pack);
  const count = rows.length;
  const busy = progress !== null;
  const emptySource = prepared.bbox.isEmpty && !hasStamp(settings);
  const selected = new Map(pack.items.map(item => [item.animation, item]));
  const missing = reactions.filter(id => !selected.has(id));

  useLayoutEffect(() => () => pending.current?.abort(), [settings, prepared, pack]);

  // Paint each motion once, then copy the result to the selected item's 32px swatch.
  const reducedMotion = usePrefersReducedMotion();
  const thumbs = useRef(new Map<AnimationId, HTMLCanvasElement>());
  const swatches = useRef(new Map<AnimationId, HTMLCanvasElement>());
  const durations = useRef(new Map<AnimationId, number>());
  useLayoutEffect(() => {
    durations.current = new Map(pack.items.map(item => [item.animation, item.durationSec]));
  }, [pack.items]);

  useEffect(() => {
    let sprite = prepareThumbnailSprite(prepared);
    let cancelled = false;
    if (prepared.renderVector && Math.max(prepared.canvas.width, prepared.canvas.height) < 112) {
      void prepared.renderVector(1024).then(source => {
        if (!cancelled) sprite = prepareThumbnailSprite(source);
      }).catch(() => { /* Keep the editing resolution if the detailed preview fails. */ });
    }
    const start = performance.now();
    let frame = 0;
    let last = -Infinity;
    const tick = (now: number) => {
      // Still frames only need refreshing when the detailed sprite arrives.
      if (now - last >= (reducedMotion ? 500 : 33)) {
        last = now;
        for (const { id, isAnimated, defaultDurationSec } of choices) {
          const tile = thumbs.current.get(id);
          const ctx = tile?.getContext('2d');
          if (!ctx || !tile) continue;
          const duration = 1000 * (durations.current.get(id) ?? defaultDurationSec);
          const t = reducedMotion ? posterProgress(id, isAnimated)
            : isAnimated ? ((now - start) % duration) / duration : 0;
          drawMotionTileFrame(ctx, tile.width, sprite, id, t, settings);
          const swatch = swatches.current.get(id)?.getContext('2d');
          if (swatch) {
            swatch.clearRect(0, 0, 32, 32);
            swatch.drawImage(tile, 0, 0, 32, 32);
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    tick(start);
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [prepared, settings, reducedMotion]);

  function update(changes: Partial<EmojiPack>) {
    setError(null);
    onChange({ ...pack, ...changes });
  }

  function toggle(id: AnimationId) {
    const items = selected.has(id)
      ? pack.items.filter(item => item.animation !== id)
      : [...pack.items, newPackItem(id)];
    update({ items });
    if (!items.length) setEditing(false);
  }

  function edit(item: PackItem, patch: Partial<PackItem>) {
    update({ items: pack.items.map(entry => entry === item ? { ...item, ...patch } : entry) });
  }

  async function download() {
    if (pending.current || !canExport || emptySource) return;
    const controller = new AbortController();
    pending.current = controller;
    setError(null);
    setProgress(0);
    try {
      const { blob, fileName } = await buildEmojiPack(prepared, settings, pack, controller.signal, setProgress);
      if (controller.signal.aborted) return;
      triggerDownload(blob, fileName);
      onExportComplete({ kind: 'zip', fileName, blob });
      onClose();
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'パックを保存できませんでした。');
      }
    } finally {
      pending.current = null;
      setProgress(null);
    }
  }

  const background = light ? 'bg-white' : 'bg-slack-dark';
  return (
    <ExportDialog title="絵文字パック" wide onClose={onClose} tools={<>
        <span className="hidden truncate text-ink-muted sm:block">{media.fileName}</span>
        <div className="ml-auto flex rounded-sm border border-edge-strong">
          {[false, true].map(value => {
            const Icon = value ? Sun : Moon;
            const label = value ? 'ライト背景' : 'ダーク背景';
            return (
              <button key={label} type="button" aria-label={label} title={label} aria-pressed={light === value}
                className={`${iconButton} aria-pressed:bg-primary-surface aria-pressed:text-primary-ink`}
                onClick={() => setLight(value)}><Icon className="size-4" /></button>
            );
          })}
        </div>
    </>}>
      <div className="grid shrink-0 grid-cols-2 border-b border-edge-strong md:hidden">
        {['動きを選ぶ', `名前と速さ（${count}）`].map((label, index) => (
          <button type="button" key={index} aria-pressed={editing === !!index} onClick={() => setEditing(!!index)}
            className="h-10 border-b-2 border-transparent text-ink-muted aria-pressed:border-primary-bright aria-pressed:text-primary-ink">
            {label}
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1.18fr_1fr]">
        <section className={`${editing ? 'hidden' : 'block'} min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 md:block`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">動きを選ぶ <span className="text-primary-ink">{count}点</span></h3>
            <button type="button" title="うなずき・ぺこり・チェックを追加"
              className="inline-flex h-8 items-center gap-1 rounded-sm border border-edge-strong px-2 hover:bg-hover disabled:opacity-50"
              disabled={busy || !missing.length}
              onClick={() => update({ items: [...pack.items, ...missing.map(newPackItem)] })}>
              <Plus className="size-3.5" />よく使う3点
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1.5 min-[390px]:grid-cols-5">
            {choices.map(({ id, label, shortDesc }) => (
              <button key={id} type="button" aria-pressed={selected.has(id)} title={shortDesc}
                disabled={busy} onClick={() => toggle(id)}
                className="relative overflow-hidden rounded-sm border border-edge hover:border-edge-strong aria-pressed:border-primary-bright aria-pressed:bg-primary-surface">
                <div className={`flex h-14 items-center justify-center ${background}`}>
                  <canvas aria-hidden width={72} height={72} className="size-12"
                    ref={node => { if (node) thumbs.current.set(id, node); else thumbs.current.delete(id); }} />
                </div>
                {selected.has(id) && <Check aria-hidden className="absolute top-1 right-1 size-4 rounded-full bg-primary p-0.5 text-white" strokeWidth={3} />}
                <span className="block truncate py-1 text-xs">{label}</span>
              </button>
            ))}
          </div>
          {media.frames && media.frames.length > 1 && (
            <p className="mt-2 text-ink-muted">元GIFの{settings.selectedGifFrameIndex + 1}コマ目に動きをつけます。</p>
          )}
        </section>
        <section className={`${editing ? 'block' : 'hidden'} min-h-0 overflow-y-auto overscroll-contain border-edge bg-canvas p-3 sm:p-4 md:block md:border-l`}>
          <label className="flex items-center gap-2 font-semibold">
            共通の接頭辞
            <input className={`${field} flex-1 font-normal`} type="text" autoCapitalize="none" spellCheck={false}
              disabled={busy} placeholder="任意" aria-invalid={invalidPrefix} maxLength={64}
              value={pack.prefix} onChange={e => update({ prefix: e.target.value })} />
          </label>
          {invalidPrefix && <p className="mt-1 text-danger-ink">接頭辞に半角英数字を含めるか、空欄にしてください。</p>}
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            半角英数字と「_」「-」が使えます。日本語や空白は「_」に変換し、前後の記号は省きます。
          </p>
          {count === 0 && (
            <div className="mt-8 flex flex-col items-center gap-3 py-6 text-ink-muted">
              <Package className="size-8 text-ink-muted" />
              <p>選んだ絵文字の名前と周期をここで調整できます。</p>
            </div>
          )}
          <ul className="mt-3 divide-y divide-edge">
            {rows.map(({ item, fileName, error: problem }) => {
              const { label, isAnimated } = getAnimationMeta(item.animation);
              return (
                <li key={item.animation} className="py-2">
                  <fieldset disabled={busy} className="flex min-w-0 items-center gap-2">
                    <div className={`shrink-0 rounded-sm border border-edge-strong p-1 ${background}`}>
                      <canvas width={32} height={32} aria-hidden className="block"
                        ref={node => { if (node) swatches.current.set(item.animation, node); else swatches.current.delete(item.animation); }} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex h-8 items-center gap-1">
                        <span className="mr-auto font-medium">{label}</span>
                        {isAnimated && <CycleInput item={item} onChange={durationSec => edit(item, { durationSec })} />}
                        <button type="button" aria-label={`${label}をパックから外す`} className={iconButton} onClick={() => toggle(item.animation)}>
                          <X className="size-4" />
                        </button>
                      </div>
                      <input type="text" className={`${field} w-full`} aria-label={`${label}の絵文字名`}
                        autoCapitalize="none" spellCheck={false} value={item.name} maxLength={64}
                        aria-invalid={!!problem} onChange={e => edit(item, { name: e.target.value })} />
                      {fileName && <p className="mt-1 font-mono text-xs break-all text-primary-ink">{fileName}</p>}
                      {problem && <p className="mt-1 text-xs text-danger-ink">{problem}</p>}
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
      <div className="shrink-0 border-t border-edge bg-panel px-3 py-2 sm:px-4">
        {(error || emptySource) && <p role="alert" className="mb-2 text-danger-ink [overflow-wrap:anywhere]">
          {error ?? '画像が透明です。エディタで透過設定を確認してください。'}
        </p>}
        <div className="flex items-center gap-2">
          <div role="status" className="min-w-0 flex-1 text-xs text-ink-muted">
            {busy ? (
              <>
                <span>作成中 {progress} / {count}</span>
                <progress className="block h-1.5 w-full accent-primary-bright" value={progress} max={count} />
              </>
            ) : count && !canExport ? <span className="text-danger-ink">名前を確認してください</span> : (
              <span className="block truncate" title={zipName}>{count}点 · {zipName}</span>
            )}
          </div>
          {busy && (
            <button type="button" className="h-9 rounded-sm border border-danger-edge px-3 text-danger-ink"
              onClick={() => pending.current?.abort()}>中止</button>
          )}
          <button type="button" disabled={busy || !canExport || !!emptySource} onClick={download}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm bg-primary px-3 font-semibold text-white hover:bg-primary-bright disabled:opacity-40">
            <Download className="size-4" />パックをZIP保存
          </button>
        </div>
      </div>
    </ExportDialog>
  );
}
