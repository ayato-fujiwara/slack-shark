import { AlertCircle, Check, Download, Package, Sliders, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getAnimationMeta,
  SPEED_PRESETS,
  suggestEmojiName,
} from '../lib/animations/registry';
import {
  drawMotionTileFrame,
  prepareThumbnailSprite,
} from '../lib/animations/thumbnailPreview';
import { encodeGifBatch, encodeGifPreview, yieldToUiFrame } from '../lib/export/gifBatch';
import { findFrameIndexAtTimeMs } from '../lib/export/gifDecoder';
import { ORIGINAL_SPEEDS, originalTimeline } from '../lib/export/originalSpeed';
import { outputProblem } from '../lib/export/outputCheck';
import { createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationId,
  EditorSettings,
  ExportCompleteInfo,
  LoadedMedia,
  PreviewTheme,
} from '../types/emoji';

interface SpeedMatrixViewProps {
  media: LoadedMedia;
  prepared: PreparedSource;
  stillPrepared: PreparedSource;
  selectedIds: string[];
  onChangeSelectedIds: (ids: string[]) => void;
  compareOriginal: boolean;
  onChangeCompareOriginal: (enabled: boolean) => void;
  onPickOriginalSpeed: (speed: number) => void;
  processing: boolean;
  onBusyChange: (busy: boolean) => void;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  onChangeTheme: (theme: PreviewTheme) => void;
  onPickSpeed: (durationSec: number) => void;
  onExportComplete?: (info: ExportCompleteInfo, variant?: { settings: EditorSettings; thumbnail: Blob }) => void;
}

export function SpeedMatrixView({
  media,
  prepared: originalSource,
  stillPrepared,
  selectedIds,
  onChangeSelectedIds,
  compareOriginal,
  onChangeCompareOriginal,
  onPickOriginalSpeed,
  processing,
  onBusyChange,
  settings,
  previewTheme,
  onChangeTheme,
  onPickSpeed,
  onExportComplete,
}: SpeedMatrixViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const pending = useRef<AbortController | null>(null);
  const canvas128Ref = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const canvas32Ref = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const canCompareOriginal = settings.animation === 'original' && !!originalSource.frames?.length;
  const original = canCompareOriginal && compareOriginal;
  // The rotation in this view must use the same bounds and pivot as the
  // editor after applying it, not the union of every pose in the GIF.
  const prepared = original ? originalSource : stillPrepared;
  const isSourceEmpty = !!prepared.bbox.isEmpty && !settings.stamp?.text.trim();
  const busy = busyId !== null || zipBusy;
  const disabled = processing || busy || isSourceEmpty;

  // A queued export must not outlive the source, the view or its settings.
  useLayoutEffect(() => {
    return () => { pending.current?.abort(); };
  }, [prepared, settings, processing]);

  useLayoutEffect(() => {
    if (!busy) return;
    onBusyChange(true);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  const targetAnim: AnimationId =
    settings.animation === 'static' || (settings.animation === 'original' && !original)
      ? 'spin'
      : settings.animation;
  const meta = getAnimationMeta(targetAnim);
  const variants = useMemo(() => SPEED_PRESETS.map((preset, i) => {
    const speed = ORIGINAL_SPEEDS[i];
    const timeline = original && prepared.frameDelaysMs
      ? originalTimeline(prepared.frameDelaysMs, speed)
      : null;
    const durationMs = timeline
      ? timeline.delaysMs.reduce((sum, ms) => sum + ms, 0)
      : preset.durationSec * 1000;
    const job = {
      ...settings,
      animation: targetAnim,
      ...(original ? { originalSpeed: speed } : { durationSec: preset.durationSec }),
    };
    job.emojiName = suggestEmojiName(media.baseName, job, media);
    return {
      ...preset,
      label: original ? `${speed}×` : preset.label,
      tag: original ? `${(durationMs / 1000).toFixed(2)}秒` : preset.tag,
      durationMs, speed, timeline, job,
    };
  }), [original, prepared.frameDelaysMs, settings, targetAnim, media]);
  const [hiResDetail, setHiResDetail] = useState<{
    base: PreparedSource;
    sprite: ReturnType<typeof prepareThumbnailSprite>;
  } | null>(null);

  useEffect(() => {
    if (!prepared.renderVector || Math.max(prepared.canvas.width, prepared.canvas.height) >= 128) {
      setHiResDetail(null);
      return;
    }
    let cancelled = false;
    void prepared
      .renderVector(1024)
      .then((res) => {
        if (!cancelled) {
          setHiResDetail({ base: prepared, sprite: prepareThumbnailSprite(res, 128) });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [prepared]);

  const baseSprite = useMemo(() => prepareThumbnailSprite(prepared, 128), [prepared]);
  const sprite = hiResDetail?.base === prepared ? hiResDetail.sprite : baseSprite;

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    let lastPaint = -Infinity;
    const lastIndices = new Map<string, number>();

    const tick = (now: number) => {
      const refresh = now - lastPaint >= 30;
      if (refresh) lastPaint = now;
      if (original || refresh) {
        for (const sp of variants) {
          const elapsed = (now - start) % sp.durationMs;
          const p = elapsed / sp.durationMs;
          let active = sprite;
          if (sp.timeline && prepared.frames) {
            const { indices, delaysMs } = sp.timeline;
            const index = indices[findFrameIndexAtTimeMs(delaysMs, elapsed)];
            if (lastIndices.get(sp.id) === index && !(refresh && settings.originalEffects?.length)) continue;
            lastIndices.set(sp.id, index);
            active = prepared.frames[index];
          }

          const c128 = canvas128Ref.current.get(sp.id);
          if (c128) {
            const ctx = c128.getContext('2d');
            if (ctx) drawMotionTileFrame(ctx, 128, active, targetAnim, p, sp.job);
          }

          const c32 = canvas32Ref.current.get(sp.id);
          if (c32) {
            const ctx = c32.getContext('2d');
            if (ctx) drawMotionTileFrame(ctx, 32, active, targetAnim, p, sp.job);
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    tick(start);
    return () => cancelAnimationFrame(rafId);
  }, [sprite, targetAnim, variants, original, prepared.frames, settings.originalEffects]);

  const toggleSelect = (id: string) => {
    onChangeSelectedIds(
      selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id],
    );
  };

  const downloadOne = async (job: EditorSettings, id: string) => {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusyId(id);
    setExportError(null);
    try {
      await yieldToUiFrame();
      if (controller.signal.aborted) return;
      const res = await encodeGifPreview(prepared, job, controller.signal);
      const problem = outputProblem(res);
      if (problem) {
        URL.revokeObjectURL(res.url);
        setExportError(problem);
        return;
      }
      triggerDownload(res.url, res.fileName);
      setTimeout(() => URL.revokeObjectURL(res.url), 1000);
      onExportComplete?.({
        kind: 'gif',
        fileName: res.fileName,
        shortcode: job.emojiName,
      }, { settings: job, thumbnail: res.blob });
    } catch (err) {
      if (controller.signal.aborted) return;
      setExportError(
        err instanceof Error ? err.message : 'GIFの保存に失敗しました。',
      );
    } finally {
      pending.current = null;
      setBusyId(null);
    }
  };

  const downloadZip = async () => {
    const chosen = variants.filter((s) => selectedIds.includes(s.id));
    if (chosen.length === 0 || pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setZipBusy(true);
    setExportError(null);
    setZipProgress({ current: 0, total: chosen.length });
    try {
      const base = media.baseName || 'custom_emoji';
      const jobs = chosen.map(sp => sp.job);
      const entries = await encodeGifBatch(prepared, jobs, controller.signal, current =>
        setZipProgress({ current, total: jobs.length }),
      );
      if (controller.signal.aborted) return;
      const zipFileName = `${base}_${targetAnim}_speeds.zip`;
      const blob = createZipBlob(entries);
      triggerDownload(blob, zipFileName);
      onExportComplete?.({
        kind: 'zip',
        fileName: zipFileName,
        blob,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setExportError(
        err instanceof Error ? err.message : 'ZIPの保存に失敗しました。',
      );
    } finally {
      pending.current = null;
      setZipBusy(false);
      setZipProgress(null);
    }
  };

  const stageBgClass =
    previewTheme === 'light'
      ? 'bg-white border-ink-soft'
      : previewTheme === 'checker'
        ? 'checker-dark border-edge'
        : 'bg-slack-dark border-edge';

  return (
    <div className="flex-1 overflow-y-auto bg-canvas p-4">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-panel px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-ink">
                6段階の速度を見比べる
              </span>
              <span className="rounded-xs bg-primary-surface px-1.5 py-0.5 font-mono text-xs text-primary-ink">
                {meta.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              {original ? '元GIFの選択区間を 0.5× 〜 2×' : '3.00秒（超ゆったり）〜 0.24秒（超高速）'} で比較 · 128×128 と Slack実寸 32×32
            </p>
            {canCompareOriginal && (
              <div className="mt-2 inline-flex gap-1" role="group" aria-label="比較する動き">
                {[false, true].map(enabled => (
                  <button
                    key={String(enabled)}
                    type="button"
                    disabled={busy}
                    aria-pressed={original === enabled}
                    onClick={() => {
                      setExportError(null);
                      onChangeCompareOriginal(enabled);
                    }}
                    className={`rounded-xs border px-2 py-1.5 text-xs font-medium ${original === enabled
                      ? 'border-primary-bright bg-primary-surface text-primary-ink'
                      : 'border-edge bg-canvas text-ink-soft hover:bg-hover'}`}
                  >
                    {enabled ? '元GIFの再生速度' : '選択コマを回転'}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xs border border-line bg-canvas p-0.5">
              {(
                [
                  { id: 'dark', label: 'Dark' },
                  { id: 'light', label: 'Light' },
                  { id: 'checker', label: 'Grid' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTheme(t.id)}
                  className={`h-6 rounded-xs px-2.5 text-xs font-medium ${
                    previewTheme === t.id
                      ? 'bg-hover text-white'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onChangeSelectedIds(
                  selectedIds.length === SPEED_PRESETS.length
                    ? []
                    : SPEED_PRESETS.map((s) => s.id),
                )
              }
              className="h-7 rounded-xs border border-edge bg-raised px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
            >
              {selectedIds.length === SPEED_PRESETS.length ? '全解除' : '全選択'}
            </button>

            <button
              type="button"
              onClick={downloadZip}
              disabled={selectedIds.length === 0 || disabled}
              className="inline-flex h-7 items-center gap-1.5 rounded-xs bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-bright disabled:opacity-40"
            >
              <Package className="h-3.5 w-3.5" />
              {zipBusy && zipProgress
                ? `ZIP生成中 (${zipProgress.current}/${zipProgress.total})…`
                : zipBusy
                  ? 'ZIP生成中…'
                  : `選択 (${selectedIds.length}) をZIP保存`}
            </button>

            {zipBusy && (
              <button
                type="button"
                onClick={() => {
                  pending.current?.abort();
                }}
                className="h-7 rounded-xs border border-danger-edge bg-danger-surface px-2.5 text-xs font-medium text-danger-ink hover:bg-danger-surface"
              >
                中止
              </button>
            )}
          </div>
        </div>

        {(exportError || isSourceEmpty) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border border-danger-edge bg-danger-surface px-3 py-2 text-xs text-danger-ink"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
              <span>
                {exportError ??
                  '可視ピクセルが空のため保存できません。エディタで透過設定やレイヤー表示を確認してください。'}
              </span>
            </div>
            {exportError && (
              <button
                type="button"
                onClick={() => setExportError(null)}
                aria-label="エラーを閉じる"
                className="inline-flex h-5 w-5 items-center justify-center rounded-xs text-danger-ink hover:bg-danger-surface"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {variants.map((sp) => {
            const checked = selectedIds.includes(sp.id);
            const active = original
              ? (settings.originalSpeed ?? 1) === sp.speed
              : Math.abs(settings.durationSec - sp.durationSec) < 0.015;
            const presetShortcode = sp.job.emojiName;
            return (
              <div
                key={sp.id}
                role="group"
                aria-label={`${meta.label} ${sp.label}`}
                className={`border bg-panel p-3.5 ${
                  active ? 'border-primary-bright' : 'border-line'
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-bold text-ink">
                      {sp.label}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-focus">
                      {sp.tag}/周
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSelect(sp.id)}
                    disabled={busy}
                    aria-pressed={checked}
                    aria-label={`${sp.label} をZIP対象に選択`}
                    className={`flex h-5 w-5 items-center justify-center rounded-xs border ${
                      checked
                        ? 'border-primary-bright bg-primary text-white'
                        : 'border-edge bg-canvas text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </div>

                <div className="flex items-end justify-center gap-4 py-2">
                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-[136px] w-[136px] items-center justify-center border ${stageBgClass}`}
                    >
                      <canvas
                        ref={(el) => {
                          if (el) canvas128Ref.current.set(sp.id, el);
                          else canvas128Ref.current.delete(sp.id);
                        }}
                        width={128}
                        height={128}
                        className="h-32 w-32"
                      />
                    </div>
                    <span className="font-mono text-xs text-ink-muted">
                      128×128
                    </span>
                  </div>

                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-10 w-10 items-center justify-center border ${stageBgClass}`}
                    >
                      <canvas
                        ref={(el) => {
                          if (el) canvas32Ref.current.set(sp.id, el);
                          else canvas32Ref.current.delete(sp.id);
                        }}
                        width={32}
                        height={32}
                        className="h-8 w-8"
                      />
                    </div>
                    <span className="font-mono text-xs text-ink-muted">
                      32px
                    </span>
                  </div>
                </div>

                <div className="mt-2 truncate border border-hover bg-canvas px-2 py-1 font-mono text-xs text-ink-muted" title={`:${presetShortcode}:`}>
                  :{presetShortcode}:
                </div>

                <div className="mt-2.5 flex gap-2 border-t border-line pt-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => original ? onPickOriginalSpeed(sp.speed) : onPickSpeed(sp.durationSec)}
                    className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-xs border border-edge bg-raised text-xs font-medium text-ink hover:bg-hover"
                  >
                    <Sliders className="h-3 w-3 text-ink-muted" />
                    この速度を適用
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadOne(sp.job, sp.id)}
                    disabled={disabled}
                    className="inline-flex h-7 items-center gap-1 rounded-xs bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-bright disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    GIF
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
