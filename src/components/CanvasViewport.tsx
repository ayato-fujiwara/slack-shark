import { MobilePreview } from './MobilePreview';
import { useDismiss } from '../hooks/useDismiss';
import { originalTimeline } from '../lib/export/originalSpeed';
import { hasStamp } from '../lib/animations/stamp';
import type { useEditorHistory } from '../hooks/useEditorHistory';
import {
  Undo2, Redo2, ScanEye, Eye, ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crop,
  FolderOpen,
  Pause,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { getAnimationMeta } from '../lib/animations/registry';
import {
  renderEmojiFrame,
  resolveRenderSource,
  vectorRasterSize,
  type RenderSource,
} from '../lib/animations/renderer';
import {
  type DecodedGifPlayback,
  findFrameIndexAtTimeMs,
  getFrameStartProgress,
} from '../lib/export/gifDecoder';
import { computeFrameSchedule } from '../lib/export/gifEncoder';
import { SAMPLE_PRESETS, type SampleId } from '../lib/loaders/sampleLoader';
import { clampPreviewScale, PreviewGesture } from '../lib/previewGesture';
import { nudgePreview } from '../lib/previewPosition';
import { rgbToHex } from '../lib/processing/backgroundRemove';
import { AUTO_CROP_ASPECT_THRESHOLD } from '../lib/processing/crop';
import { prepareMediaSource, type PreparedSource } from '../lib/processing/preprocess';
import type { AiCutoutStatus } from '../hooks/useEmojiStudio';
import type {
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
} from '../types/emoji';

interface CanvasViewportProps {
  media: LoadedMedia | null;
  prepared: PreparedSource | null;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  sourceView: 'live' | 'encoded';
  eyedropperActive: boolean;
  hasOpaqueBg: boolean;
  aiCutoutStatus: AiCutoutStatus;
  loadingFile: boolean;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
  onChangeTheme: (theme: PreviewTheme) => void;
  onChangeSourceView: (view: 'live' | 'encoded') => void;
  onOpenCropEditor: () => void;
  onToggleEyedropper: (active: boolean) => void;
  onPickBgColor: (hex: string) => void;
  onRunAutoCutout: () => void;
  onOpenMaskBrush: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  decodedGif?: DecodedGifPlayback | null;
  onFilesSelected: (files: File[]) => void;
  onStartText?: () => void;
  history?: ReturnType<typeof useEditorHistory>;
  onPickNewFile: () => void;
  onLoadSample: (id: SampleId) => void;
}

export function CanvasViewport({
  media,
  prepared,
  settings,
  previewTheme,
  sourceView,
  eyedropperActive,
  hasOpaqueBg,
  aiCutoutStatus,
  loadingFile,
  gifResult,
  pngResult,
  onChangeTheme,
  onChangeSourceView,
  onOpenCropEditor,
  onToggleEyedropper,
  onPickBgColor,
  onRunAutoCutout,
  onOpenMaskBrush,
  onUpdateSettings,
  onFilesSelected, onStartText, history, decodedGif,
  onPickNewFile,
  onLoadSample,
}: CanvasViewportProps) {
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [zoomPct, setZoomPct] = useState<100 | 200 | 300>(200);
  const [comparing, setComparing] = useState(false);
  // Showing the original is a quick look: any edit returns to the result being edited.
  useEffect(() => setComparing(false), [settings, media]);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement | null>(null);
  const closeViewMenu = useCallback(() => setViewMenuOpen(false), []);
  useDismiss(viewMenuRef, viewMenuOpen, closeViewMenu);
  const mobileDark = useRef<HTMLCanvasElement>(null);
  const mobileLight = useRef<HTMLCanvasElement>(null);
  const mobileLargeDark = useRef<HTMLCanvasElement>(null);
  const mobileLargeLight = useRef<HTMLCanvasElement>(null);
  const [progress, setProgress] = useState(0);
  const [isDraggingOffset, setIsDraggingOffset] = useState(false);
  const [wellSize, setWellSize] = useState({ width: 640, height: 480, pixelRatio: 1 });
  const [detail, setDetail] = useState<{ base: PreparedSource; source: RenderSource } | null>(null);
  const [dismissedHintMedia, setDismissedHintMedia] =
    useState<LoadedMedia | null>(null);

  const artboardWellRef = useRef<HTMLDivElement | null>(null);
  const scratchDecodedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scaleRef = useRef(settings.scale);
  scaleRef.current = settings.scale;

  const gestureRef = useRef<{
    target: HTMLDivElement;
    pointerType: string;
    gesture: PreviewGesture;
  } | null>(null);

  // Cancel native Safari gestures only on editable previews. React's delegated
  // touchmove listener is passive, so it cannot cancel page scrolling.
  const bindPreview = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const preventDefault = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const events = ['touchmove', 'gesturestart', 'gesturechange'];
    for (const name of events) {
      node.addEventListener(name, preventDefault, { passive: false });
    }
    return () => {
      for (const name of events) node.removeEventListener(name, preventDefault);
      if (gestureRef.current?.target === node) {
        gestureRef.current = null;
        setIsDraggingOffset(false);
      }
    };
  }, []);

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitDarkRef = useRef<HTMLCanvasElement | null>(null);
  const splitLightRef = useRef<HTMLCanvasElement | null>(null);
  const dark32Ref = useRef<HTMLCanvasElement | null>(null);
  const dark22Ref = useRef<HTMLCanvasElement | null>(null);
  const dark16Ref = useRef<HTMLCanvasElement | null>(null);
  const light32Ref = useRef<HTMLCanvasElement | null>(null);
  const light22Ref = useRef<HTMLCanvasElement | null>(null);
  const light16Ref = useRef<HTMLCanvasElement | null>(null);

  // Raw un-removed source for accurate eyedropper sampling
  const rawPreparedForEyedropper = useMemo(() => {
    if (!media || !eyedropperActive) return null;
    return prepareMediaSource(media, {
      animation: 'spin',
      cropRect: settings.cropRect,
      selectedGifFrameIndex: settings.selectedGifFrameIndex,
      cutoutEnabled: settings.cutoutEnabled,
      cutoutThreshold: settings.cutoutThreshold,
      cutoutExpandPx: settings.cutoutExpandPx,
      cutoutFeatherPx: settings.cutoutFeatherPx,
      bgRemoveMode: 'none',
      bgColorHex: settings.bgColorHex,
      bgTolerance: settings.bgTolerance,
      bgEdgeCleanup: settings.bgEdgeCleanup,
      brightness: settings.brightness,
      contrast: settings.contrast,
      saturation: settings.saturation,
      hueShift: settings.hueShift,
      autoTrim: settings.autoTrim,
      outlineMode: settings.outlineMode,
      outlineColor: settings.outlineColor,
      outlineWidth: settings.outlineWidth,
    });
  }, [
    media,
    eyedropperActive,
    settings.cropRect,
    settings.selectedGifFrameIndex,
    settings.cutoutEnabled,
    settings.cutoutThreshold,
    settings.cutoutExpandPx,
    settings.cutoutFeatherPx,
    settings.bgColorHex,
    settings.bgTolerance,
    settings.bgEdgeCleanup,
    settings.brightness,
    settings.contrast,
    settings.saturation,
    settings.hueShift,
    settings.autoTrim,
    settings.outlineMode,
    settings.outlineColor,
    settings.outlineWidth,
  ]);

  // Native non-passive wheel listener to prevent browser page zoom on Cmd/Ctrl+Wheel
  useEffect(() => {
    const el = artboardWellRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.04 : -0.04;
      const nextScale = clampPreviewScale(scaleRef.current + delta);
      onUpdateSettings({ scale: nextScale });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [media, onUpdateSettings]);

  // Measure stage well so Split mode scales cleanly inside 1024x768 without vertical clipping
  const hasLoadedEditor = Boolean(media && prepared);
  useEffect(() => {
    const el = artboardWellRef.current;
    if (!el || !hasLoadedEditor) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setWellSize({
          width: rect.width,
          height: rect.height,
          pixelRatio: window.devicePixelRatio || 1,
        });
      }
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [hasLoadedEditor]);

  const original = useMemo(() => settings.animation === 'original' && prepared?.frameDelaysMs?.length
    ? originalTimeline(prepared.frameDelaysMs, settings.originalSpeed) : null,
  [prepared, settings.animation, settings.originalSpeed]);

  const isEncodedGifView =
    sourceView === 'encoded' &&
    settings.animation !== 'static' &&
    Boolean(decodedGif && decodedGif.frames.length > 0) &&
    !eyedropperActive;
  const encodedStaticSrc =
    settings.animation === 'static' ? pngResult?.url : undefined;
  const showEncodedStaticImg =
    !comparing && sourceView === 'encoded' && Boolean(encodedStaticSrc) && !eyedropperActive;

  const meta = getAnimationMeta(settings.animation);
  const schedule = computeFrameSchedule(
    settings.durationSec,
    settings.frameCountMode,
    settings.manualFrames,
  );

  const activeDelaysMs = useMemo<readonly number[] | null>(() => {
    if (isEncodedGifView && decodedGif && decodedGif.frames.length > 0) {
      return decodedGif.frames.map((f) => f.delayMs);
    }
    return original?.delaysMs ?? null;
  }, [isEncodedGifView, decodedGif, original]);

  const totalFrames = activeDelaysMs ? activeDelaysMs.length : schedule.frameCount;
  const activeDurationMs = useMemo(() => {
    if (activeDelaysMs && activeDelaysMs.length > 0) {
      return Math.max(
        20,
        activeDelaysMs.reduce((acc, d) => acc + Math.max(20, d), 0),
      );
    }
    return Math.max(160, settings.durationSec * 1000);
  }, [activeDelaysMs, settings.durationSec]);

  const currentFrameIdx = activeDelaysMs
    ? findFrameIndexAtTimeMs(activeDelaysMs, progress * activeDurationMs)
    : Math.min(totalFrames - 1, Math.floor(progress * totalFrames));

  // Live animation clock
  useEffect(() => {
    if (!prepared || !meta.isAnimated || !isPlaying || eyedropperActive) return;
    let rafId = 0;
    const start = performance.now() - progress * activeDurationMs;

    const tick = (now: number) => {
      setProgress(((now - start) % activeDurationMs) / activeDurationMs);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared, meta.isAnimated, isPlaying, activeDurationMs, eyedropperActive]);

  useEffect(() => {
    if (!meta.isAnimated) setProgress(0);
  }, [meta.isAnimated]);

  const displayPx = Math.round(128 * (zoomPct / 100));
  const rawSplitPx = zoomPct === 100 ? 128 : zoomPct === 200 ? 192 : 288;
  const maxSideBySidePx = Math.max(
    128,
    Math.floor(Math.min((wellSize.width - 56) / 2, wellSize.height - 96)),
  );
  const splitDisplayPx = Math.min(rawSplitPx, maxSideBySidePx);
  const split = previewTheme === 'split' && !eyedropperActive;
  // Live follows the display, up to 300% at 2x density. Encoded pixels stay at 1:1.
  const stagePx = isEncodedGifView
    ? 128
    : Math.min(768, Math.round((split ? splitDisplayPx : displayPx) * wellSize.pixelRatio));
  const liveRenderPx = Math.max(stagePx, settings.supersample ? 512 : 128);
  const liveSource = rawPreparedForEyedropper ?? prepared;
  const liveSettings = eyedropperActive
    ? { ...settings, stamp: undefined, animation: 'static' as const, bgRemoveMode: 'none' as const }
    : settings;
  const vectorSize = liveSource && !isEncodedGifView && !showEncodedStaticImg
    ? vectorRasterSize(liveSource, liveSettings, liveRenderPx)
    : 0;

  useEffect(() => {
    // Keep the previous resolution during zoom, but never show pixels from a previous edit.
    setDetail(current => vectorSize && current?.base === liveSource ? current : null);
    if (!liveSource || !vectorSize) return;
    let cancelled = false;
    // Show the editing canvas immediately while PDF.js renders the requested region.
    void resolveRenderSource(liveSource, vectorSize).then(source => {
      if (!cancelled) setDetail({ base: liveSource, source });
    }).catch(() => {
      // The editing canvas remains usable. Export reports any persistent render error.
    });
    return () => { cancelled = true; };
  }, [liveSource, vectorSize]);

  // Paint active frame (either decoded output GIF or live rendered frame) onto stage & Slack swatches
  useEffect(() => {
    if (!liveSource || showEncodedStaticImg) return;

    let frameCanvas: CanvasImageSource;
    const rawIndex = comparing && original
      ? (settings.originalStart ?? 0) + original.indices[findFrameIndexAtTimeMs(
        original.delaysMs, progress * original.delaysMs.reduce((sum, delay) => sum + delay, 0),
      )]
      : settings.selectedGifFrameIndex;
    const raw = comparing && media ? media.frames?.[rawIndex]?.canvas ?? media.canvas : null;
    if (raw) {
      frameCanvas = raw;
    } else if (isEncodedGifView && decodedGif && decodedGif.frames.length > 0) {
      const fIdx = Math.min(currentFrameIdx, decodedGif.frames.length - 1);
      const frame = decodedGif.frames[fIdx];
      let scratch = scratchDecodedCanvasRef.current;
      if (
        !scratch ||
        scratch.width !== decodedGif.width ||
        scratch.height !== decodedGif.height
      ) {
        scratch = document.createElement('canvas');
        scratch.width = decodedGif.width;
        scratch.height = decodedGif.height;
        scratchDecodedCanvasRef.current = scratch;
      }
      const sCtx = scratch.getContext('2d');
      if (sCtx) {
        sCtx.putImageData(
          new ImageData(
            new Uint8ClampedArray(frame.rgba),
            decodedGif.width,
            decodedGif.height,
          ),
          0,
          0,
        );
      }
      frameCanvas = scratch;
    } else {
      const activeSource = detail?.base === liveSource ? detail.source : liveSource;
      // Downsample just once when painting the targets, without applying 4x to the enlarged stage.
      frameCanvas = renderEmojiFrame(
        activeSource,
        { ...liveSettings, supersample: false },
        eyedropperActive ? 0 : progress,
        { outputSize: liveRenderPx, originalFrameIndex: original?.indices[currentFrameIdx] },
      );
    }

    const paint = (target: HTMLCanvasElement | null, size: number) => {
      if (!target) return;
      if (target.width !== size || target.height !== size) {
        target.width = size;
        target.height = size;
      }
      const ctx = target.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (raw) {
        const scale = size / Math.max(raw.width, raw.height);
        const w = raw.width * scale, h = raw.height * scale;
        ctx.drawImage(raw, (size - w) / 2, (size - h) / 2, w, h);
      } else {
        ctx.drawImage(frameCanvas, 0, 0, size, size);
      }
    };

    if (split) {
      paint(splitDarkRef.current, stagePx);
      paint(splitLightRef.current, stagePx);
    } else {
      paint(mainCanvasRef.current, stagePx);
    }

    paint(mobileDark.current, 32);
    paint(mobileLight.current, 32);
    paint(mobileLargeDark.current, 128);
    paint(mobileLargeLight.current, 128);
    paint(dark32Ref.current, 32);
    paint(dark22Ref.current, 22);
    paint(dark16Ref.current, 16);
    paint(light32Ref.current, 32);
    paint(light22Ref.current, 22);
    paint(light16Ref.current, 16);
  }, [
    liveSource, original, comparing, media, settings.selectedGifFrameIndex,
    detail,
    showEncodedStaticImg,
    liveSettings,
    progress,
    split,
    stagePx,
    liveRenderPx,
    eyedropperActive,
    isEncodedGifView,
    decodedGif,
    currentFrameIdx,
  ]);

  // Empty Workspace Drop Frame
  if (!media || !prepared) {
    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingFile(false);
      onFilesSelected(Array.from(e.dataTransfer.files));
    };

    return (
      <main
        className="flex flex-1 flex-col items-center justify-center bg-canvas p-6"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={handleDrop}
      >
        <div className="w-full max-w-md space-y-4">
          <div
            className={`border border-dashed p-8 text-center transition rounded-xs ${
              isDraggingFile
                ? 'border-primary-bright bg-primary-surface'
                : 'border-edge bg-canvas'
            }`}
          >
            <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center border border-edge bg-panel text-ink-muted">
              {loadingFile ? (
                <div className="h-4 w-4 animate-spin border-2 border-primary-bright border-t-transparent" />
              ) : (
                <FolderOpen className="h-4 w-4" />
              )}
            </div>

            <div className="text-sm font-semibold text-ink">
              画像・プロジェクトをドロップ または ⌘V で貼り付け
            </div>
            <div className="mt-2 font-mono text-xs tracking-[0.06em] text-ink-muted">
              AI · PSD · PNG · JPG · HEIC · GIF · SVG · WEBP · PDF · .slackshark
            </div>

            <div className="mt-6 flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={onPickNewFile}
                disabled={loadingFile}
                className="h-8 rounded-xs bg-primary px-5 text-xs font-semibold text-white transition hover:bg-primary-bright disabled:opacity-40"
              >
                ファイルを開く…
              </button>
              <button type="button" disabled={loadingFile} onClick={onStartText}
                className="h-9 rounded-sm border border-edge-strong bg-primary-surface px-5 text-xs font-semibold text-primary-ink hover:bg-primary-surface">
                文字から作る
              </button>
              <p className="text-xs text-ink-muted">画像を複数選ぶと、一括変換やコマ結合ができます。</p>

              <div className="flex w-full items-center gap-2 text-xs text-ink-muted">
                <div className="h-px flex-1 bg-hover" />
                <span>または</span>
                <div className="h-px flex-1 bg-hover" />
              </div>

              <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onLoadSample(preset.id)}
                    disabled={loadingFile}
                    className="group flex items-center gap-2.5 rounded-xs border border-edge bg-panel p-2 text-left transition hover:border-primary-bright hover:bg-raised disabled:opacity-40"
                  >
                    <div
                      className={`h-10 w-10 shrink-0 border border-line ${
                        preset.isTransparent
                          ? 'checker-dark flex items-center justify-center p-1'
                          : 'overflow-hidden bg-canvas'
                      }`}
                    >
                      <img
                        src={preset.thumbUrl}
                        alt={preset.title}
                        className={`h-full w-full ${
                          preset.isTransparent ? 'object-contain' : 'object-cover'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-ink group-hover:text-white">
                        {preset.title}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                        {preset.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isAllPsdLayersHidden =
    media.format === 'psd' &&
    Boolean(media.psdLayers?.length) &&
    media.psdLayers!.every((l) => !l.visible);
  const isOutputEmpty =
    (prepared.bbox.isEmpty && !hasStamp(settings)) ||
    (settings.animation === 'static'
      ? pngResult !== null && !pngResult.hasVisibleContent
      : gifResult !== null && !gifResult.hasVisibleContent);

  const stageBgClass =
    previewTheme === 'light'
      ? 'bg-white'
      : previewTheme === 'checker'
        ? 'checker-dark'
        : 'bg-slack-dark';

  const clipCount =
    settings.animation === 'static'
      ? (pngResult?.borderClipPixels ?? 0)
      : (gifResult?.borderClipPixels ?? 0);

  const fps = Math.round((totalFrames * 1000) / Math.max(20, activeDurationMs));

  const stepFrame = (delta: number) => {
    setIsPlaying(false);
    const nextIdx = (currentFrameIdx + delta + totalFrames) % totalFrames;
    setProgress(
      activeDelaysMs
        ? getFrameStartProgress(activeDelaysMs, nextIdx)
        : nextIdx / totalFrames,
    );
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (eyedropperActive || e.button !== 0) return;
    const target = e.currentTarget;
    const active = gestureRef.current;
    if (active && (active.target !== target || active.pointerType !== e.pointerType)) {
      return;
    }
    const gesture =
      active?.gesture ?? new PreviewGesture(settings, target.getBoundingClientRect());
    if (!gesture.start(e)) return;
    target.setPointerCapture(e.pointerId);
    if (!active) {
      gestureRef.current = { target, pointerType: e.pointerType, gesture };
      if (e.pointerType !== 'touch') target.focus({ preventScroll: true });
      setIsDraggingOffset(true);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const next = gestureRef.current?.gesture.move(e);
    if (!next) return;
    // A mouse drag can overlap with wheel zoom.
    onUpdateSettings(e.pointerType === 'touch'
      ? next
      : { offsetX: next.offsetX, offsetY: next.offsetY });
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const active = gestureRef.current;
    if (!active || active.target !== e.currentTarget) return;
    active.gesture.end(e.pointerId);
    if (!active.gesture.active) {
      gestureRef.current = null;
      setIsDraggingOffset(false);
    }
  };

  const handlePositionKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.target !== e.currentTarget || gestureRef.current) return;
    const next = nudgePreview(settings, e.nativeEvent);
    if (!next) return;
    e.preventDefault();
    if (next.offsetX !== settings.offsetX || next.offsetY !== settings.offsetY) {
      onUpdateSettings(next);
    }
  };

  const positionControls = (label: string) => {
    if (eyedropperActive) return {};
    return {
      ref: bindPreview,
      tabIndex: 0,
      role: 'group',
      'aria-label': `${label}。位置 X ${settings.offsetX} Y ${settings.offsetY}。矢印キーで1px、Shift＋矢印キーで10px移動`,
      onKeyDown: handlePositionKeyDown,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerEnd,
      onPointerCancel: handlePointerEnd,
      onLostPointerCapture: handlePointerEnd,
      onDoubleClick: () => onUpdateSettings({ offsetX: 0, offsetY: 0 }),
    };
  };

  const handleEyedropperClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!eyedropperActive) return;
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.max(
      0,
      Math.min(canvas.width - 1, Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width)),
    );
    const py = Math.max(
      0,
      Math.min(canvas.height - 1, Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height)),
    );
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const data = ctx.getImageData(px, py, 1, 1).data;
    if (data[3] < 10) return; // clicked transparent area
    onPickBgColor(rgbToHex(data[0], data[1], data[2]));
  };

  return (
    <main id="studio-preview" className="flex min-w-0 flex-1 flex-col bg-canvas">
      <MobilePreview key={media.fileName} textOnly={media.textOnly} dark={mobileDark} light={mobileLight} largeDark={mobileLargeDark} largeLight={mobileLargeLight} png={showEncodedStaticImg ? encodedStaticSrc : undefined} />
      {/* One toolbar: history, crop, compare on the left; view-only options in a single menu */}
      <div
        data-tour="canvas-tools"
        className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-line bg-panel px-2 py-1 text-xs text-ink-soft xl:px-3"
      >
        <button type="button" aria-label="元に戻す" title="元に戻す (⌘Z / Ctrl+Z)" disabled={!history?.canUndo}
          onClick={history?.undo} className="grid size-7 place-items-center rounded-sm hover:bg-hover disabled:opacity-35">
          <Undo2 className="size-4" />
        </button>
        <button type="button" aria-label="やり直す" title="やり直す (⌘⇧Z / Ctrl+Shift+Z)" disabled={!history?.canRedo}
          onClick={history?.redo} className="grid size-7 place-items-center rounded-sm hover:bg-hover disabled:opacity-35">
          <Redo2 className="size-4" />
        </button>
        <span className="mx-1 h-4 w-px bg-line" />
        {media.textOnly ? (
          <button type="button" className="h-7 px-2 text-primary-ink" onClick={() => {
            const input = document.getElementById('stamp-text') as HTMLInputElement | null;
            input?.focus();
            input?.select();
          }}>文字を編集</button>
        ) : (
          <button
            type="button"
            onClick={onOpenCropEditor}
            data-editor-trigger="crop"
            aria-label="トリミング"
            title="元画像の使いたい範囲だけを残します"
            className="inline-flex h-7 items-center justify-center gap-1 whitespace-nowrap rounded-sm px-2 hover:bg-hover"
          >
            <Crop className="size-3.5 shrink-0" />
            <span className="max-[22.5rem]:hidden">トリミング</span>
            {settings.cropRect && (
              <span
                title={`トリミング適用中 (${settings.cropRect.width}×${settings.cropRect.height} px)`}
                className="ml-0.5 h-1.5 w-1.5 rounded-xs bg-primary-bright"
              />
            )}
          </button>
        )}
        {!media.textOnly && <button type="button" title="加工前の画像に切り替えます。もう一度押すと戻ります" aria-label="元画像と比較" aria-pressed={comparing} disabled={eyedropperActive}
          className="inline-flex h-7 items-center justify-center gap-1 whitespace-nowrap rounded-sm px-2 hover:bg-hover aria-pressed:bg-primary aria-pressed:text-white disabled:opacity-40"
          onClick={() => setComparing(on => !on)}>
          <ScanEye className="size-3.5" />
          {comparing ? '元画像を表示中' : <span><span className="max-[26rem]:hidden">元画像と</span>比較</span>}
        </button>}
        {eyedropperActive && (
          <button
            type="button"
            onClick={() => onToggleEyedropper(false)}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-sm bg-primary px-2 font-medium text-white hover:bg-primary-bright"
          >
            <X className="size-3.5 shrink-0" />
            スポイトを終了
          </button>
        )}

        <div ref={viewMenuRef} className="relative ml-auto">
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={viewMenuOpen}
            title="背景、保存結果の確認、表示倍率"
            onClick={() => setViewMenuOpen(open => !open)}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-sm px-2 hover:bg-hover aria-expanded:bg-hover"
          >
            <Eye className="size-3.5 shrink-0" />
            表示
            <ChevronDown className="size-3 shrink-0 text-ink-muted" />
          </button>
          {viewMenuOpen && (
            <div
              role="group"
              aria-label="表示の設定"
              className="absolute top-full right-0 z-30 mt-1 w-64 space-y-2 rounded-sm border border-edge bg-panel p-2.5 shadow-xl"
            >
              <div className="space-y-1">
                <div className="text-xs text-ink-muted">背景</div>
                <div className="flex rounded-xs border border-line bg-canvas p-0.5">
                  {(
                    [
                      { id: 'dark', label: 'Dark', title: 'Slackのダークモード背景 (#1A1D21) で確認' },
                      { id: 'light', label: 'Light', title: 'Slackのライトモード背景 (#FFFFFF) で確認' },
                      { id: 'split', label: 'Split', title: 'ダーク背景とライト背景を並べて同時確認' },
                      { id: 'checker', label: 'Grid', title: '市松模様で透過状態を確認' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      title={t.title}
                      aria-pressed={previewTheme === t.id}
                      onClick={() => onChangeTheme(t.id)}
                      className="h-6 flex-1 whitespace-nowrap rounded-xs px-2 text-xs font-medium text-ink-muted hover:text-white aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-ink-muted">見え方</div>
                <div className="flex rounded-xs border border-line bg-canvas p-0.5">
                  <button
                    type="button"
                    title="編集中のリアルタイム表示"
                    aria-pressed={sourceView === 'live'}
                    onClick={() => onChangeSourceView('live')}
                    className="h-6 flex-1 whitespace-nowrap rounded-xs px-2 text-xs font-medium text-ink-muted hover:text-white aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
                  >
                    Live
                  </button>
                  <button
                    type="button"
                    title="実際に保存されるGIF/PNGの見た目を確認"
                    aria-pressed={sourceView === 'encoded'}
                    onClick={() => onChangeSourceView('encoded')}
                    className="h-6 flex-1 whitespace-nowrap rounded-xs px-2 text-xs font-medium text-ink-muted hover:text-white aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
                  >
                    {settings.animation === 'static' ? '出力PNG' : '出力GIF'}
                  </button>
                </div>
              </div>
              <div className="hidden space-y-1 sm:block">
                <div className="text-xs text-ink-muted">倍率</div>
                <div className="flex rounded-xs border border-line bg-canvas p-0.5">
                  {([100, 200, 300] as const).map((z) => (
                    <button
                      key={z}
                      type="button"
                      aria-pressed={zoomPct === z}
                      onClick={() => setZoomPct(z)}
                      className="h-6 flex-1 whitespace-nowrap rounded-xs px-2 text-xs font-medium font-mono tabular-nums text-ink-muted hover:text-white aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
                    >
                      {z}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Interactive Artboard Well */}
      <div
        ref={artboardWellRef}
        className="relative flex flex-1 flex-col overflow-auto bg-canvas p-4"
      >
        <div className="m-auto flex w-full flex-col items-center">
        {aiCutoutStatus.running && (
          <div className="mb-3 flex w-full max-w-sm flex-col gap-1.5 border border-primary-bright bg-primary-surface px-3 py-2 text-xs text-primary-ink">
            <div className="flex items-center justify-between font-mono text-xs">
              <span>{aiCutoutStatus.label}</span>
              <span className="tabular-nums">{aiCutoutStatus.pct}%</span>
            </div>
            <div className="h-1 w-full bg-primary-surface">
              <div
                className="h-full bg-primary-bright transition-all duration-150"
                style={{ width: `${Math.max(5, aiCutoutStatus.pct)}%` }}
              />
            </div>
          </div>
        )}

        {isOutputEmpty && !eyedropperActive && !comparing && (
          <div
            role="alert"
            className="mb-3 flex w-full max-w-lg flex-col gap-1 border border-warning-edge bg-warning-surface px-3 py-2 text-xs text-warning-ink"
          >
            <div className="font-semibold text-warning-ink">
              表示できるピクセルがありません（全透明のため保存できません）
            </div>
            <div className="text-xs leading-relaxed text-warning-ink">
              {media.textOnly ? '「テキスト追加」で文字を入力すると保存できます。' : isAllPsdLayersHidden
                ? 'すべてのPSDレイヤーが非表示になっています。右パネルの目のアイコンから表示したいレイヤーをオンにしてください。'
                : prepared.bbox.isEmpty
                  ? '元画像が透明のみ、または背景を消す設定で被写体がすべて消えています。許容値や消す強さを下げるか、「背景を手で消す」の残すブラシで復元してください。'
                  : '128px縮小やGIF透過閾値によって描画が消えました。対象範囲をトリミング拡大するか、透過閾値を下げて（またはスケール／フチドリを増やして）ください。'}
            </div>
          </div>
        )}

        {(() => {
          const needsBgCutoutHint =
            hasOpaqueBg &&
            !settings.cutoutEnabled &&
            settings.bgRemoveMode === 'none';
          const aspectRatio = Math.max(
            media.width / Math.max(1, media.height),
            media.height / Math.max(1, media.width),
          );
          const showCropOnlyHint =
            !needsBgCutoutHint &&
            !settings.cropRect &&
            aspectRatio >= AUTO_CROP_ASPECT_THRESHOLD;

          if (
            aiCutoutStatus.running ||
            eyedropperActive ||
            isOutputEmpty ||
            dismissedHintMedia === media ||
            (!needsBgCutoutHint && !showCropOnlyHint)
          ) {
            return null;
          }

          return (
            <div className="mb-3 flex flex-wrap items-center justify-center gap-2 border border-edge bg-panel px-3 py-1.5 text-xs text-ink-soft">
              <span>
                {needsBgCutoutHint
                  ? '写真・不透明背景を検出'
                  : '縦横比のある画像'}
              </span>
              {needsBgCutoutHint && (
                <>
                  <button
                    type="button"
                    onClick={onRunAutoCutout}
                    className="inline-flex h-6 items-center gap-1 rounded-xs bg-primary px-2.5 text-xs font-semibold text-white hover:bg-primary-bright"
                  >
                    <Scissors className="h-3 w-3" />
                    AIで背景を消す
                  </button>
                  <button
                    type="button"
                    onClick={onOpenMaskBrush}
                    className="inline-flex h-6 items-center rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft hover:bg-hover"
                  >
                    背景を手で消す
                  </button>
                </>
              )}
              {!settings.cropRect && (
                <button
                  type="button"
                  onClick={onOpenCropEditor}
                  className="inline-flex h-6 items-center gap-1 rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft hover:bg-hover"
                >
                  <Crop className="h-3 w-3" />
                  トリミング
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedHintMedia(media)}
                aria-label="ヒントを閉じる"
                className="inline-flex h-5 w-5 items-center justify-center rounded-xs text-ink-muted hover:bg-raised hover:text-ink-soft"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })()}

        {eyedropperActive && (
          <div className="mb-3 border border-primary-bright bg-primary-surface px-3 py-1 text-xs font-medium text-primary-ink">
            透過したい背景部分をキャンバス上でクリックしてください（元画像表示中）
          </div>
        )}

        {split ? (
          <div className="flex flex-wrap items-center justify-center gap-4 sm:flex-nowrap">
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="position-preview relative border border-edge bg-slack-dark"
                style={{ width: splitDisplayPx, height: splitDisplayPx }}
                {...positionControls('ダーク背景のプレビュー')}
              >
                {showEncodedStaticImg && encodedStaticSrc ? (
                  <img
                    src={encodedStaticSrc}
                    alt="Dark Preview"
                    className="h-full w-full select-none object-contain"
                    draggable={false}
                  />
                ) : (
                  <canvas
                    ref={splitDarkRef}
                    className="h-full w-full cursor-grab active:cursor-grabbing"
                  />
                )}
              </div>
              <span className="font-mono text-xs text-ink-muted">
                SLACK DARK #1A1D21
              </span>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <div
                className="position-preview relative border border-edge-strong bg-white"
                style={{ width: splitDisplayPx, height: splitDisplayPx }}
                {...positionControls('ライト背景のプレビュー')}
              >
                {showEncodedStaticImg && encodedStaticSrc ? (
                  <img
                    src={encodedStaticSrc}
                    alt="Light Preview"
                    className="h-full w-full select-none object-contain"
                    draggable={false}
                  />
                ) : (
                  <canvas
                    ref={splitLightRef}
                    className="h-full w-full cursor-grab active:cursor-grabbing"
                  />
                )}
              </div>
              <span className="font-mono text-xs text-ink-muted">
                SLACK LIGHT #FFFFFF
              </span>
            </div>
          </div>
        ) : (
          <div
            className={`relative select-none border border-edge ${stageBgClass} ${
              eyedropperActive
                ? 'cursor-crosshair'
                : isDraggingOffset
                  ? 'position-preview cursor-grabbing'
                  : 'position-preview cursor-grab'
            }`}
            style={{ width: displayPx, height: displayPx }}
            {...positionControls('メインプレビュー')}
          >
            {/* Technical center guides while dragging */}
            {isDraggingOffset && settings.offsetX === 0 && (
              <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-px bg-primary-bright/80" />
            )}
            {isDraggingOffset && settings.offsetY === 0 && (
              <div className="pointer-events-none absolute right-0 left-0 top-1/2 h-px bg-primary-bright/80" />
            )}

            {showEncodedStaticImg && encodedStaticSrc ? (
              <img
                src={encodedStaticSrc}
                alt="Slack Emoji Preview"
                className="h-full w-full select-none object-contain"
                draggable={false}
              />
            ) : (
              <canvas
                ref={mainCanvasRef}
                onClick={handleEyedropperClick}
                className="h-full w-full"
              />
            )}
          </div>
        )}

        {/* Canvas HUD */}
        <div className="mt-3 flex w-full max-w-xl flex-col items-center justify-between gap-x-2 gap-y-1 font-mono text-xs text-ink-muted sm:flex-row sm:flex-wrap">
          <span className="tabular-nums">
            128×128px · 大きさ {Math.round(settings.scale * 100)}% · 位置 X {settings.offsetX} / Y {settings.offsetY}
          </span>
          <span className="hidden sm:inline">
            {eyedropperActive
              ? 'クリックで背景色を抽出'
              : 'ドラッグで移動 / 矢印 1px・Shift＋矢印 10px / ⌘＋ホイールで拡縮 / ダブルクリックで中央'}
          </span>
          {!eyedropperActive && (
            <span className="sm:hidden">1本指で移動 / 2本指で拡大縮小</span>
          )}
        </div>
        </div>
      </div>

      {/* Dual-Theme Actual Slack Size Verification Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {/* Slack Dark Swatches */}
          <div className="flex items-center gap-2 border border-line bg-slack-dark px-2.5 py-1.5">
            <span className="font-mono text-xs font-semibold tracking-wider text-ink-muted uppercase">
              Dark
            </span>
            <canvas
              ref={dark32Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-8 w-8'}
              title="32×32 リアクション"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-8 w-8 select-none object-contain"
                title="32×32 リアクション (出力)"
                draggable={false}
              />
            )}
            <canvas
              ref={dark22Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-[22px] w-[22px]'}
              title="22×22 本文"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-[22px] w-[22px] select-none object-contain"
                title="22×22 本文 (出力)"
                draggable={false}
              />
            )}
            <span className="inline-flex items-center gap-1 rounded-xs border border-slack-reaction/40 bg-slack-reaction-fill/25 px-1.5 py-0.5 text-xs font-medium text-ink">
              <canvas
                ref={dark16Ref}
                className={showEncodedStaticImg ? 'hidden' : 'h-4 w-4'}
              />
              {showEncodedStaticImg && encodedStaticSrc && (
                <img
                  src={encodedStaticSrc}
                  alt=""
                  className="h-4 w-4 object-contain"
                />
              )}
              <span className="tabular-nums">3</span>
            </span>
          </div>

          {/* Slack Light Swatches */}
          <div className="flex items-center gap-2 border border-ink-soft bg-white px-2.5 py-1.5">
            <span className="font-mono text-xs font-semibold tracking-wider text-edge-strong uppercase">
              Light
            </span>
            <canvas
              ref={light32Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-8 w-8'}
              title="32×32 リアクション"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-8 w-8 select-none object-contain"
                title="32×32 リアクション (出力)"
                draggable={false}
              />
            )}
            <canvas
              ref={light22Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-[22px] w-[22px]'}
              title="22×22 本文"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-[22px] w-[22px] select-none object-contain"
                title="22×22 本文 (出力)"
                draggable={false}
              />
            )}
            <span className="inline-flex items-center gap-1 rounded-xs border border-slack-light-edge bg-slack-light-fill px-1.5 py-0.5 text-xs font-medium text-primary-surface">
              <canvas
                ref={light16Ref}
                className={showEncodedStaticImg ? 'hidden' : 'h-4 w-4'}
              />
              {showEncodedStaticImg && encodedStaticSrc && (
                <img
                  src={encodedStaticSrc}
                  alt=""
                  className="h-4 w-4 object-contain"
                />
              )}
              <span className="tabular-nums">3</span>
            </span>
          </div>
        </div>

        <div className="hidden items-center gap-2 font-mono text-xs text-ink-muted xl:flex">
          <span className="text-ink-muted">:{settings.emojiName}:</span>
          <span>·</span>
          <span>
            {isEncodedGifView || showEncodedStaticImg
              ? '保存結果を表示中'
              : '編集中の表示'}
          </span>
        </div>
      </div>

      {/* Transport & Timeline Bar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-line bg-panel px-3 py-1.5 sm:flex-nowrap lg:h-9 lg:py-0">
        {meta.isAnimated ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:basis-full max-sm:flex-wrap">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => stepFrame(-1)}
                title="1コマ戻る"
                className="flex h-6 w-6 items-center justify-center rounded-xs border border-edge bg-raised text-ink-soft hover:bg-hover"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                title={isPlaying ? '一時停止' : '再生'}
                className="flex h-6 w-7 items-center justify-center rounded-xs border border-edge bg-raised text-ink hover:bg-hover"
              >
                {isPlaying ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => stepFrame(1)}
                title="1コマ進む"
                className="flex h-6 w-6 items-center justify-center rounded-xs border border-edge bg-raised text-ink-soft hover:bg-hover"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={0.999}
              step={0.01}
              value={progress}
              onChange={(e) => {
                setIsPlaying(false);
                setProgress(parseFloat(e.target.value));
              }}
              aria-label="タイムライン"
              className="studio-slider min-w-[60px] flex-1"
            />

            <span className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-ink-muted">
              {String(currentFrameIdx + 1).padStart(2, '0')}/
              {String(totalFrames).padStart(2, '0')}コマ<span className="lg:max-xl:hidden"> · 毎秒{fps}コマ</span> ·{' '}
              {(activeDurationMs / 1000).toFixed(2)}秒
            </span>
          </div>
        ) : (
          <span className="font-mono text-xs text-ink-muted">
            静止画PNG · 透過対応
          </span>
        )}

        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-xs tabular-nums">
          <span
            className={`h-1.5 w-1.5 rounded-xs ${
              isOutputEmpty
                ? 'bg-danger'
                : clipCount === 0
                  ? 'bg-success'
                  : 'bg-warning-ink'
            }`}
          />
          <span
            className={
              isOutputEmpty
                ? 'text-danger-ink'
                : clipCount === 0
                  ? 'text-ink-muted'
                  : 'text-warning-ink'
            }
          >
            {isOutputEmpty
              ? '出力が空（全透明）'
              : clipCount === 0
                ? '見切れなし'
                : `端接触 ${clipCount}px`}
          </span>
        </div>
      </div>
    </main>
  );
}
