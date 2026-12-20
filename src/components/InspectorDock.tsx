import { StampControls } from './StampControls';
import { OriginalControls } from './OriginalControls';
import { EmojiNameField } from './EmojiNameField';
import {
  Gauge,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Paintbrush,
  Pipette,
  RotateCcw,
  Scissors,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { AiCutoutStatus } from '../hooks/useEmojiStudio';
import {
  getAnimationMeta,
} from '../lib/animations/registry';
import { MAX_OFFSET_PX } from '../lib/previewPosition';
import type {
  CutoutMaskData,
  EditorSettings,
  GifExportResult,
  LoadedMedia,
} from '../types/emoji';
import { NumberField, PropSlider } from './PropSlider';

interface InspectorDockProps {
  media: LoadedMedia;
  settings: EditorSettings;
  previousNames: string[];
  suggestedOutline?: 'white' | 'black';
  autoEmojiName: string;
  isCustomEmojiName: boolean;
  gifResult: GifExportResult | null;
  eyedropperActive: boolean;
  maskEditMode: boolean;
  cutoutMask: CutoutMaskData | null;
  hasOpaqueBg: boolean;
  aiCutoutStatus: AiCutoutStatus;
  onChangeEmojiName: (value: string) => void;
  onResetEmojiName: () => void;
  onResetDuration?: () => void;
  onOpenSpeedCompare: () => void;
  onToggleEyedropper: (active: boolean) => void;
  onRunAutoCutout: () => void;
  onToggleMaskEdit: () => void;
  onClearCutoutMask: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onTogglePsdLayer: (layerId: string) => void;
  onHideLikelyPsdBackground: () => void;
  onSelectPdfPage: (pageIndex: number) => void;
}

export function CompareSpeedsButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink transition hover:bg-hover"
    >
      <Gauge className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
      6段階の速度を見比べる
    </button>
  );
}

export function InspectorDock({
  media,
  settings,
  autoEmojiName, previousNames, suggestedOutline,
  isCustomEmojiName,
  gifResult,
  eyedropperActive,
  maskEditMode,
  cutoutMask,
  hasOpaqueBg,
  aiCutoutStatus,
  onChangeEmojiName,
  onResetEmojiName, onResetDuration,
  onOpenSpeedCompare,
  onToggleEyedropper,
  onRunAutoCutout,
  onToggleMaskEdit,
  onClearCutoutMask,
  onUpdateSettings,
  onTogglePsdLayer,
  onHideLikelyPsdBackground,
  onSelectPdfPage,
}: InspectorDockProps) {
  const [colorOpen, setColorOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const adjustChanged = settings.fitMode !== 'auto-mec' || !settings.autoTrim ||
    settings.offsetX !== 0 || settings.offsetY !== 0 || settings.baseRotationDeg !== 0 ||
    settings.flipH || settings.flipV;
  const [encodingOpen, setEncodingOpen] = useState(false);
  const meta = getAnimationMeta(settings.animation);

  return (
    <aside
      data-tour="inspector-dock"
      className="flex w-full shrink-0 flex-col overflow-y-auto border-t border-line bg-panel text-xs lg:w-[288px] lg:border-t-0 lg:border-l 2xl:w-[304px]"
    >
      {/* Mobile-only Emoji Name Editor (TopBar hides shortcode field below sm) */}
      <section className="space-y-1.5 border-b border-line p-3 sm:hidden">
        <span className="text-sm/4 font-bold text-ink-soft">絵文字名 (ショートコード)</span>
        <EmojiNameField mobile settings={settings} autoName={autoEmojiName} custom={isCustomEmojiName}
          previousNames={previousNames} onChange={onChangeEmojiName} onReset={onResetEmojiName} />
      </section>

      {/* Format-specific Source Controls (.ai/.pdf pages, .psd layers, .gif frame) */}
      {media.pageCount && media.pageCount > 1 && (
        <section className="space-y-2 border-b border-line p-3">
          <span className="text-sm/4 font-bold text-ink-soft">
            アートボード ({media.pageCount})
          </span>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: media.pageCount }, (_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSelectPdfPage(i)}
                aria-pressed={(media.currentPage ?? 0) === i}
                className={`h-6 rounded-xs border px-2 font-mono text-xs ${
                  (media.currentPage ?? 0) === i
                    ? 'border-primary-bright bg-primary-surface text-primary-ink'
                    : 'border-edge bg-canvas text-ink-muted'
                }`}
              >
                P.{i + 1}
              </button>
            ))}
          </div>
        </section>
      )}

      {media.format === 'psd' && media.psdLayers && media.psdLayers.length > 0 && (
        <section className="space-y-2 border-b border-line p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm/4 font-bold text-ink-soft">
              PSDレイヤー ({media.psdLayers.length})
            </span>
            {media.psdLayers.some((l) => l.isLikelyBackground && l.visible) && (
              <button
                type="button"
                onClick={onHideLikelyPsdBackground}
                className="rounded-xs bg-primary px-1.5 py-0.5 text-xs font-semibold text-white hover:bg-primary-bright"
              >
                背景を隠す
              </button>
            )}
          </div>
          <div className="max-h-28 space-y-1 overflow-y-auto">
            {[...media.psdLayers].reverse().map((layer) => (
              <button
                key={layer.id}
                type="button"
                onClick={() => onTogglePsdLayer(layer.id)}
                aria-pressed={layer.visible}
                className="flex h-6 w-full items-center justify-between rounded-xs border border-line bg-canvas px-2 text-left text-xs hover:border-edge-strong"
              >
                <span className="truncate text-ink-soft">{layer.name}</span>
                {layer.visible ? (
                  <Eye className="h-3 w-3 shrink-0 text-focus" />
                ) : (
                  <EyeOff className="h-3 w-3 shrink-0 text-ink-muted" />
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {settings.animation === 'original' && (
        <OriginalControls media={media} settings={settings} onUpdateSettings={onUpdateSettings}
          onOpenSpeedCompare={onOpenSpeedCompare} />
      )}
      {settings.animation !== 'original' && media.format === 'gif' && media.frames && media.frames.length > 1 && (
        <section data-panel="motion" className="space-y-2 border-b border-line p-3">
          <span className="text-sm/4 font-bold text-ink-soft">
            使うコマ
          </span>
          <PropSlider
            label="コマ"
            min={1}
            max={media.frames.length}
            step={1}
            value={settings.selectedGifFrameIndex + 1}
            onChange={(val) =>
              onUpdateSettings({ selectedGifFrameIndex: Math.round(val) - 1 })
            }
          />
        </section>
      )}

      {/* Section 1: MOTION */}
      {meta.isAnimated && settings.animation !== 'original' && (
        <section data-panel="motion" className="space-y-2.5 border-b border-line p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm/4 font-bold text-ink-soft">
              モーション · {meta.label}
            </span>
            {onResetDuration ? (
              <button type="button" className="inline-flex min-h-6 items-center gap-1 text-xs text-primary-ink"
                title={`この動きの標準周期（${meta.defaultDurationSec}秒）に戻し、以降は動きごとの標準周期を使用`}
                onClick={onResetDuration}>
                <RotateCcw className="size-3" />標準の周期に戻す
              </button>
            ) : (
              <span className="font-mono text-xs tabular-nums text-focus">
                {settings.durationSec.toFixed(2)}秒/周
              </span>
            )}
          </div>

          <PropSlider
            label="周期 (秒)"
            min={0.2}
            max={4.0}
            step={0.02}
            value={settings.durationSec}
            unit="秒"
            decimals={2}
            onChange={(val) => onUpdateSettings({ durationSec: val })}
          />

          <CompareSpeedsButton onClick={onOpenSpeedCompare} />

          {meta.supportsDirection && (
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-ink-muted">回転方向</span>
              <div className="grid grid-cols-2 rounded-xs border border-line bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ direction: 'ccw' })}
                  aria-pressed={settings.direction === 'ccw'}
                  className={`h-5 rounded-xs text-xs font-medium ${
                    settings.direction === 'ccw'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted hover:text-white'
                  }`}
                >
                  ↺ 反時計
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ direction: 'cw' })}
                  aria-pressed={settings.direction === 'cw'}
                  className={`h-5 rounded-xs text-xs font-medium ${
                    settings.direction === 'cw'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted hover:text-white'
                  }`}
                >
                  ↻ 時計
                </button>
              </div>
            </div>
          )}

          {meta.supportsIntensity && (
            <PropSlider
              label="動きの強さ"
              min={20}
              max={180}
              step={5}
              value={settings.intensity}
              unit="%"
              onChange={(val) => onUpdateSettings({ intensity: val })}
            />
          )}

          {settings.animation === 'spin' && (
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-ink-muted">補間</span>
              <div className="grid grid-cols-2 rounded-xs border border-line bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ easing: 'linear' })}
                  aria-pressed={settings.easing === 'linear'}
                  className={`h-5 rounded-xs text-xs font-medium ${
                    settings.easing === 'linear'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted'
                  }`}
                >
                  一定速度
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ easing: 'ease-in-out' })}
                  aria-pressed={settings.easing === 'ease-in-out'}
                  className={`h-5 rounded-xs text-xs font-medium ${
                    settings.easing === 'ease-in-out'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted'
                  }`}
                >
                  イーズ
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <StampControls settings={settings} onUpdateSettings={onUpdateSettings} />

      {/* Section 2: AI SUBJECT CUTOUT & MATTE / STROKE */}
      {!media.textOnly && <section id="cutout-settings" className="space-y-2 border-b border-line p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm/4 font-bold text-ink-soft">
            背景を消す・フチドリ
          </span>
          {cutoutMask && (
            <button
              type="button"
              onClick={onClearCutoutMask}
              className="inline-flex items-center gap-1 text-xs font-medium text-danger hover:text-danger-ink"
            >
              <Trash2 className="h-3 w-3" />
              解除
            </button>
          )}
        </div>

        {/* AI Auto Subject Cutout */}
        <div className="space-y-2 border border-line bg-canvas p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-semibold text-ink-soft" title="写真の被写体を残して、AIで背景を消します">
              AIの精度（写真向け）
            </span>
            <div className="flex shrink-0 rounded-xs border border-line bg-panel p-0.5">
              <button
                type="button"
                onClick={() => onUpdateSettings({ cutoutModel: 'isnet_quint8' })}
                aria-pressed={settings.cutoutModel === 'isnet_quint8'}
                className={`h-6 whitespace-nowrap rounded-xs px-1.5 text-xs font-medium ${
                  settings.cutoutModel === 'isnet_quint8'
                    ? 'bg-primary-surface text-primary-ink'
                    : 'text-ink-muted'
                }`}
              >
                高速
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ cutoutModel: 'isnet_fp16' })}
                aria-pressed={settings.cutoutModel === 'isnet_fp16'}
                className={`h-6 whitespace-nowrap rounded-xs px-1.5 text-xs font-medium ${
                  settings.cutoutModel === 'isnet_fp16'
                    ? 'bg-primary-surface text-primary-ink'
                    : 'text-ink-muted'
                }`}
              >
                高精度
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onRunAutoCutout}
            disabled={aiCutoutStatus.running}
            className={`inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-xs px-3 text-xs font-semibold transition disabled:opacity-50 ${hasOpaqueBg && !settings.cutoutEnabled ? 'bg-primary text-white hover:bg-primary-bright' : 'border border-edge bg-raised text-ink hover:bg-hover'}`}
          >
            <Scissors className="h-3.5 w-3.5" />
            {aiCutoutStatus.running
              ? aiCutoutStatus.label
              : cutoutMask?.aiAlpha
                ? 'AIでもう一度背景を消す'
                : 'AIで背景を消す'}
          </button>

          {aiCutoutStatus.running && (
            <div
              role="progressbar"
              aria-label="AIで背景を消す処理"
              aria-valuenow={aiCutoutStatus.pct}
              aria-valuetext={aiCutoutStatus.label}
              className="h-1 w-full bg-raised"
            >
              <div
                className="h-full bg-primary-bright transition-all duration-150"
                style={{ width: `${Math.max(6, aiCutoutStatus.pct)}%` }}
              />
            </div>
          )}

          {aiCutoutStatus.error && (
            <div role="alert" className="break-words border border-danger-edge bg-danger-surface px-2 py-1.5 text-xs text-danger-ink">
              {aiCutoutStatus.error}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleMaskEdit}
            data-editor-trigger="mask"
            className={`inline-flex h-7 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xs border px-2 text-xs font-medium transition ${
              maskEditMode
                ? 'border-primary-bright bg-primary-surface text-white'
                : 'border-edge bg-raised text-ink hover:bg-hover'
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5 shrink-0" />
            {maskEditMode
              ? '手作業の編集を終了'
              : '背景を手で消す（マグネット・ブラシ）'}
          </button>

          {cutoutMask && (
            <div className="space-y-2 border-t border-hover pt-2">
              <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
                <input
                  type="checkbox"
                  checked={settings.cutoutEnabled}
                  onChange={(e) =>
                    onUpdateSettings({ cutoutEnabled: e.target.checked })
                  }
                  className="accent-primary"
                />
                <span>背景を消した結果を適用</span>
              </label>

              {cutoutMask.aiAlpha && (
                <PropSlider
                  label="消す強さ"
                  min={5}
                  max={95}
                  step={1}
                  value={settings.cutoutThreshold}
                  unit="%"
                  onChange={(val) => onUpdateSettings({ cutoutThreshold: val })}
                />
              )}

              <PropSlider
                label="境界シフト"
                min={-10}
                max={10}
                step={1}
                value={settings.cutoutExpandPx}
                unit="px"
                onChange={(val) => onUpdateSettings({ cutoutExpandPx: val })}
              />

              <PropSlider
                label="境界ぼかし"
                min={0}
                max={6}
                step={1}
                value={settings.cutoutFeatherPx}
                unit="px"
                onChange={(val) => onUpdateSettings({ cutoutFeatherPx: val })}
              />
            </div>
          )}
        </div>

        {/* Flat Color Background Removal */}
        <div className="grid grid-cols-[84px_1fr] items-center gap-2">
          <span className="text-ink-muted">単色透過</span>
          <div className="grid grid-cols-3 rounded-xs border border-line bg-canvas p-0.5">
            {(
              [
                { id: 'none', label: 'オフ', title: '単色透過オフ' },
                {
                  id: 'flood-corners',
                  label: '外周',
                  title: '四隅とつながる背景色のみ透過し被写体内部は残す',
                },
                {
                  id: 'color-key',
                  label: '色指定',
                  title: '画像全体から指定色に近い部分をすべて透過',
                },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.title}
                onClick={() => onUpdateSettings({ bgRemoveMode: m.id })}
                aria-pressed={settings.bgRemoveMode === m.id}
                className={`h-5 rounded-xs text-xs font-medium ${
                  settings.bgRemoveMode === m.id
                    ? 'bg-primary-surface text-primary-ink'
                    : 'text-ink-muted hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {settings.cutoutEnabled && cutoutMask?.aiAlpha && settings.bgRemoveMode !== 'none' && (
          <p role="status" className="rounded-sm bg-warning-surface/40 p-2 leading-relaxed text-warning-ink">
            AIで消した背景と単色透過を併用中です。被写体の同じ色も消える場合は、単色透過をオフにして境界シフトやブラシで調整してください。
          </p>
        )}
        {settings.bgRemoveMode !== 'none' && (
          <div className="space-y-2 pt-0.5">
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-ink-muted">対象色</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="単色透過の対象色"
                  value={settings.bgColorHex}
                  onChange={(e) =>
                    onUpdateSettings({ bgColorHex: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer rounded-xs border border-edge bg-canvas"
                />
                <span className="font-mono text-xs text-ink-soft">
                  {settings.bgColorHex.toUpperCase()}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleEyedropper(!eyedropperActive)}
                  aria-pressed={eyedropperActive}
                  className={`ml-auto inline-flex h-6 items-center gap-1 rounded-xs border px-2 text-xs font-medium ${
                    eyedropperActive
                      ? 'border-primary-bright bg-primary-surface text-primary-ink'
                      : 'border-edge bg-canvas text-ink-soft hover:border-edge-strong'
                  }`}
                >
                  <Pipette className="h-3 w-3" />
                  抽出
                </button>
              </div>
            </div>

            <PropSlider
              label="許容値"
              min={1}
              max={60}
              step={1}
              value={settings.bgTolerance}
              unit="%"
              onChange={(val) => onUpdateSettings({ bgTolerance: val })}
            />

            <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
              <input
                type="checkbox"
                checked={settings.bgEdgeCleanup}
                onChange={(e) =>
                  onUpdateSettings({ bgEdgeCleanup: e.target.checked })
                }
                className="accent-primary"
              />
              <span>輪郭のフチ残りを軽減</span>
            </label>
          </div>
        )}

        <div className="grid grid-cols-[84px_1fr] items-center gap-2 pt-1">
          <span
            className="text-ink-muted"
            title="白や黒のフチを付けるとダーク/ライト背景のどちらでも見やすくなります"
          >
            フチドリ
          </span>
          <div className="grid grid-cols-4 rounded-xs border border-line bg-canvas p-0.5">
            {(
              [
                { id: 'none', label: 'なし' },
                { id: 'white', label: '白' },
                { id: 'black', label: '黒' },
                { id: 'custom', label: '自由' },
              ] as const
            ).map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onUpdateSettings({ outlineMode: o.id })}
                aria-pressed={settings.outlineMode === o.id}
                className={`h-5 rounded-xs text-xs font-medium ${
                  settings.outlineMode === o.id
                    ? 'bg-primary-surface text-primary-ink'
                    : 'text-ink-muted hover:text-white'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {settings.outlineMode === 'none' && suggestedOutline && (
          <div className="rounded-sm border border-edge-strong bg-primary-surface px-2 pt-1.5 pb-2 leading-normal text-primary-ink">
            {suggestedOutline === 'white' ? 'ダーク' : 'ライト'}背景では輪郭が見えにくいかもしれません。
            <button type="button" className="mt-1 flex h-7 w-full items-center justify-center rounded-xs border border-primary-bright bg-panel px-3 text-xs font-semibold text-primary-ink transition hover:bg-primary hover:text-white"
              onClick={() => onUpdateSettings({ outlineMode: suggestedOutline, outlineWidth: Math.max(2, settings.outlineWidth) })}>
              {suggestedOutline === 'white' ? '白' : '黒'}フチを付ける
            </button>
          </div>
        )}
        {settings.outlineMode !== 'none' && (
          <div className="space-y-2">
            {settings.outlineMode === 'custom' && (
              <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                <span className="text-ink-muted">フチ色</span>
                <input
                  type="color"
                  aria-label="フチ色"
                  value={settings.outlineColor}
                  onChange={(e) =>
                    onUpdateSettings({ outlineColor: e.target.value })
                  }
                  className="h-6 w-10 cursor-pointer rounded-xs border border-edge bg-canvas"
                />
              </div>
            )}
            <PropSlider
              label="フチの太さ"
              min={1}
              max={8}
              step={0.5}
              value={settings.outlineWidth}
              unit="px"
              decimals={1}
              onChange={(val) => onUpdateSettings({ outlineWidth: val })}
            />
          </div>
        )}
      </section>}

      {/* Section 3: TRANSFORM & FIT */}
      <section id="adjust-settings" className="space-y-2.5 border-b border-line p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm/4 font-bold text-ink-soft">
            大きさと位置
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                fitMode: 'auto-mec',
                autoTrim: true,
                paddingPx: 4,
                scale: 1.0,
                offsetX: 0,
                offsetY: 0,
                baseRotationDeg: 0,
                flipH: false,
                flipV: false,
              })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-focus hover:text-primary-ink"
          >
            <RotateCcw className="h-3 w-3" />
            リセット
          </button>
        </div>

        <PropSlider
          label="スケール"
          min={40}
          max={200}
          step={2}
          value={Math.round(settings.scale * 100)}
          unit="%"
          onChange={(val) => onUpdateSettings({ scale: val / 100 })}
        />

        <PropSlider
          label="余白"
          min={0}
          max={24}
          step={1}
          value={settings.paddingPx}
          unit="px"
          onChange={(val) => onUpdateSettings({ paddingPx: val })}
        />

        <button
          type="button"
          onClick={() => setAdjustOpen((v) => !v)}
          aria-expanded={adjustOpen}
          className="-mx-3 flex h-8 w-[calc(100%+1.5rem)] items-center justify-between px-3 text-left text-ink-muted hover:bg-panel"
        >
          <span className="flex items-center gap-1">
            {adjustOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            詳細（フィット・位置・角度・反転）
          </span>
          {adjustChanged && <span className="font-mono text-xs text-focus">調整あり</span>}
        </button>

        {adjustOpen && <>
        <div className="grid grid-cols-[84px_1fr] items-center gap-2">
          <span className="text-ink-muted">フィット</span>
          <div className="grid grid-cols-2 rounded-xs border border-line bg-canvas p-0.5">
            <button
              type="button"
              title="回転しても角が枠からはみ出ないサイズに自動調整"
              onClick={() => onUpdateSettings({ fitMode: 'auto-mec' })}
              aria-pressed={settings.fitMode === 'auto-mec'}
              className={`h-5 rounded-xs text-xs font-medium ${
                settings.fitMode === 'auto-mec'
                  ? 'bg-primary-surface text-primary-ink'
                  : 'text-ink-muted'
              }`}
            >
              見切れ防止
            </button>
            <button
              type="button"
              title="枠いっぱいに大きく表示（回転時に角が切れる場合があります）"
              onClick={() => onUpdateSettings({ fitMode: 'bbox' })}
              aria-pressed={settings.fitMode === 'bbox'}
              className={`h-5 rounded-xs text-xs font-medium ${
                settings.fitMode === 'bbox'
                  ? 'bg-primary-surface text-primary-ink'
                  : 'text-ink-muted'
              }`}
            >
              最大サイズ
            </button>
          </div>
        </div>

        {!media.textOnly && <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
          <input
            type="checkbox"
            checked={settings.autoTrim}
            onChange={(e) => onUpdateSettings({ autoTrim: e.target.checked })}
            className="accent-primary"
          />
          <span>透明余白を自動トリミング</span>
        </label>}

        <div className="grid grid-cols-[78px_1fr_1fr] items-center gap-2">
          <span className="text-ink-muted">位置 X / Y</span>
          <div className="flex h-7 items-center rounded-xs border border-edge bg-canvas px-1.5 font-mono text-xs tabular-nums max-lg:h-[46px]">
            <span className="mr-1 text-ink-muted">X</span>
            <NumberField
              label="位置 X"
              min={-MAX_OFFSET_PX}
              max={MAX_OFFSET_PX}
              value={settings.offsetX}
              onChange={(offsetX) => onUpdateSettings({ offsetX })}
            />
          </div>
          <div className="flex h-7 items-center rounded-xs border border-edge bg-canvas px-1.5 font-mono text-xs tabular-nums max-lg:h-[46px]">
            <span className="mr-1 text-ink-muted">Y</span>
            <NumberField
              label="位置 Y"
              min={-MAX_OFFSET_PX}
              max={MAX_OFFSET_PX}
              value={settings.offsetY}
              onChange={(offsetY) => onUpdateSettings({ offsetY })}
            />
          </div>
        </div>

        <PropSlider
          label="基準角度"
          min={-180}
          max={180}
          step={5}
          value={settings.baseRotationDeg}
          unit="°"
          onChange={(val) => onUpdateSettings({ baseRotationDeg: val })}
        />

        <div className="grid grid-cols-[84px_1fr_1fr] items-center gap-2">
          <span className="text-ink-muted">反転</span>
          <button
            type="button"
            onClick={() => onUpdateSettings({ flipH: !settings.flipH })}
            aria-pressed={settings.flipH}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-xs border text-xs font-medium ${
              settings.flipH
                ? 'border-primary-bright bg-primary-surface text-white'
                : 'border-edge bg-canvas text-ink-muted hover:text-white'
            }`}
          >
            <FlipHorizontal className="h-3 w-3" />
            左右
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ flipV: !settings.flipV })}
            aria-pressed={settings.flipV}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-xs border text-xs font-medium ${
              settings.flipV
                ? 'border-primary-bright bg-primary-surface text-white'
                : 'border-edge bg-canvas text-ink-muted hover:text-white'
            }`}
          >
            <FlipVertical className="h-3 w-3" />
            上下
          </button>
        </div>
        </>}
      </section>

      {/* Section 4: COLOR ADJUSTMENTS (Collapsible) */}
      {!media.textOnly && <section className="border-b border-line">
        <button
          type="button"
          onClick={() => setColorOpen((v) => !v)}
          aria-expanded={colorOpen}
          className="flex h-8 w-full items-center justify-between px-3 text-left hover:bg-panel"
        >
          <span className="flex items-center gap-1 text-sm/4 font-bold text-ink-soft">
            {colorOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            色調補正
          </span>
          {(settings.brightness !== 100 ||
            settings.contrast !== 100 ||
            settings.saturation !== 100 ||
            settings.hueShift !== 0) && (
            <span className="font-mono text-xs text-focus">調整あり</span>
          )}
        </button>

        {colorOpen && (
          <div className="space-y-2 px-3 pb-3">
            <PropSlider
              label="明度"
              min={50}
              max={160}
              step={5}
              value={settings.brightness}
              unit="%"
              onChange={(val) => onUpdateSettings({ brightness: val })}
            />
            <PropSlider
              label="コントラスト"
              min={50}
              max={160}
              step={5}
              value={settings.contrast}
              unit="%"
              onChange={(val) => onUpdateSettings({ contrast: val })}
            />
            <PropSlider
              label="彩度"
              min={0}
              max={200}
              step={5}
              value={settings.saturation}
              unit="%"
              onChange={(val) => onUpdateSettings({ saturation: val })}
            />
            <PropSlider
              label="色相"
              min={-180}
              max={180}
              step={5}
              value={settings.hueShift}
              unit="°"
              onChange={(val) => onUpdateSettings({ hueShift: val })}
            />
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  hueShift: 0,
                })
              }
              className="text-xs font-medium text-focus hover:underline"
            >
              色調をリセット
            </button>
          </div>
        )}
      </section>}

      {/* Section 5: ENCODING & SLACK DIAGNOSTICS (Collapsible) */}
      <section>
        <button
          type="button"
          onClick={() => setEncodingOpen((v) => !v)}
          aria-expanded={encodingOpen}
          className="flex h-8 w-full items-center justify-between px-3 text-left hover:bg-panel"
        >
          <span className="flex items-center gap-1 text-sm/4 font-bold text-ink-soft">
            {encodingOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            GIFエンコード設定
          </span>
          <span className="font-mono text-xs text-ink-muted">
            {settings.autoOptimize128KB ? '自動128KB' : '手動'} · {settings.maxColors}色
          </span>
        </button>

        {encodingOpen && (
          <div className="space-y-2.5 px-3 pb-4">
            <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
              <input
                type="checkbox"
                checked={settings.autoOptimize128KB}
                onChange={(e) =>
                  onUpdateSettings({ autoOptimize128KB: e.target.checked })
                }
                className="accent-primary"
              />
              <span>128KB未満に自動最適化</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
              <input
                type="checkbox"
                checked={settings.supersample}
                onChange={(e) =>
                  onUpdateSettings({ supersample: e.target.checked })
                }
                className="accent-primary"
              />
              <span>4×スーパーサンプリング</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-ink-soft">
              <input
                type="checkbox"
                checked={settings.dither}
                onChange={(e) => onUpdateSettings({ dither: e.target.checked })}
                className="accent-primary"
              />
              <span>ディザリング</span>
            </label>

            {settings.animation !== 'original' && <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-ink-muted">コマ数</span>
              <div className="grid grid-cols-2 rounded-xs border border-line bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ frameCountMode: 'auto' })}
                  aria-pressed={settings.frameCountMode === 'auto'}
                  className={`h-5 rounded-xs text-xs ${
                    settings.frameCountMode === 'auto'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted'
                  }`}
                >
                  自動
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ frameCountMode: 'manual' })}
                  aria-pressed={settings.frameCountMode === 'manual'}
                  className={`h-5 rounded-xs text-xs ${
                    settings.frameCountMode === 'manual'
                      ? 'bg-primary-surface text-primary-ink'
                      : 'text-ink-muted'
                  }`}
                >
                  手動
                </button>
              </div>
            </div>}

            {settings.animation !== 'original' && settings.frameCountMode === 'manual' && (
              <PropSlider
                label="枚数"
                min={6}
                max={50}
                step={1}
                value={Math.min(50, settings.manualFrames)}
                unit="f"
                onChange={(val) =>
                  onUpdateSettings({ manualFrames: Math.min(50, Math.round(val)) })
                }
              />
            )}

            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-ink-muted">最大色数</span>
              <div className="grid grid-cols-5 gap-1">
                {[16, 32, 64, 128, 256].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ maxColors: c })}
                    aria-pressed={settings.maxColors === c}
                    className={`h-6 rounded-xs border font-mono text-xs ${
                      settings.maxColors === c
                        ? 'border-primary-bright bg-primary-surface text-primary-ink'
                        : 'border-edge bg-canvas text-ink-muted'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <PropSlider
              label="透過閾値"
              min={20}
              max={235}
              step={5}
              value={settings.alphaThreshold}
              onChange={(val) => onUpdateSettings({ alphaThreshold: val })}
            />

            {gifResult && (
              <div className="border border-line bg-canvas p-2 font-mono text-xs text-ink-muted">
                <div>
                  {gifResult.verification.width}×{gifResult.verification.height} ·{' '}
                  {gifResult.frameCount}f · {gifResult.actualDurationSec.toFixed(2)}s ·{' '}
                  {gifResult.colorCount}色
                </div>
                <div>
                  disposal=
                  {gifResult.verification.disposals.every((d) => d === 2)
                    ? '2 (OK)'
                    : 'mixed'}{' '}
                  · loop={gifResult.verification.loopCount === 0 ? '∞' : 'finite'}
                </div>
                {gifResult.optimizationNote && (
                  <div className="mt-1 text-focus">
                    {gifResult.optimizationNote}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </aside>
  );
}
