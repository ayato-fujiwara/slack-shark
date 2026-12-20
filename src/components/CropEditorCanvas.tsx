import { Check, Crop, Maximize2, Scan, Square } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  clampCropRect,
  createFullCropRect,
  createSuggestedInitialCropRect,
  fitSquareCropRect,
  isFullImageCrop,
  marqueeCropRect,
  moveCropRect,
  resizeCropRect,
  type ResizeHandle,
} from '../lib/processing/crop';
import { findSubjectCrop } from '../lib/processing/subjectCrop';
import type { CropAspectMode, CropRect, LoadedMedia } from '../types/emoji';

interface CropEditorCanvasProps {
  media: LoadedMedia;
  uncroppedCanvas: HTMLCanvasElement;
  initialCropRect: CropRect | null;
  isInitialCrop: boolean;
  onDraftDirtyChange: (dirty: boolean) => void;
  onApplyCrop: (rect: CropRect | null) => void;
  onSkipOrCancel: () => void;
  onSelectPdfPage?: (pageIndex: number) => void;
}

type DragState =
  | {
      mode: 'resize';
      handle: ResizeHandle;
      startImgX: number;
      startImgY: number;
      startRect: CropRect;
    }
  | {
      mode: 'move';
      startImgX: number;
      startImgY: number;
      startRect: CropRect;
    }
  | {
      mode: 'marquee';
      startClientX: number;
      startClientY: number;
      anchorImgX: number;
      anchorImgY: number;
      active: boolean;
    };

const HANDLES: {
  id: ResizeHandle;
  leftPct: number;
  topPct: number;
  cursorClass: string;
}[] = [
  { id: 'nw', leftPct: 0, topPct: 0, cursorClass: 'cursor-nwse-resize' },
  { id: 'n', leftPct: 50, topPct: 0, cursorClass: 'cursor-ns-resize' },
  { id: 'ne', leftPct: 100, topPct: 0, cursorClass: 'cursor-nesw-resize' },
  { id: 'e', leftPct: 100, topPct: 50, cursorClass: 'cursor-ew-resize' },
  { id: 'se', leftPct: 100, topPct: 100, cursorClass: 'cursor-nwse-resize' },
  { id: 's', leftPct: 50, topPct: 100, cursorClass: 'cursor-ns-resize' },
  { id: 'sw', leftPct: 0, topPct: 100, cursorClass: 'cursor-nesw-resize' },
  { id: 'w', leftPct: 0, topPct: 50, cursorClass: 'cursor-ew-resize' },
];

export function CropEditorCanvas({
  media,
  uncroppedCanvas,
  initialCropRect,
  isInitialCrop,
  onDraftDirtyChange,
  onApplyCrop,
  onSkipOrCancel,
  onSelectPdfPage,
}: CropEditorCanvasProps) {
  const imgW = Math.max(1, uncroppedCanvas.width);
  const imgH = Math.max(1, uncroppedCanvas.height);

  const [aspectMode, setAspectMode] = useState<CropAspectMode>('free');
  const startingRect = useMemo(() => {
    if (initialCropRect) return clampCropRect(initialCropRect, imgW, imgH);
    if (!isInitialCrop) return createSuggestedInitialCropRect(imgW, imgH);
    const ctx = uncroppedCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return createFullCropRect(imgW, imgH);
    return findSubjectCrop(ctx.getImageData(0, 0, imgW, imgH).data, imgW, imgH);
  }, [uncroppedCanvas, initialCropRect, isInitialCrop, imgW, imgH]);
  const hasAutoCrop = isInitialCrop && !initialCropRect;
  // Keep the automatic suggestion available even if detection finishes mid-edit.
  const [faceRect, setFaceRect] = useState<CropRect | null>(null);
  const [manualRect, setManualRect] = useState<CropRect | null>(null);
  const autoRect = faceRect ?? startingRect;
  const draftRect = manualRect ?? autoRect;
  const draftDirty =
    draftRect.x !== autoRect.x || draftRect.y !== autoRect.y ||
    draftRect.width !== autoRect.width || draftRect.height !== autoRect.height;
  const [containerSize, setContainerSize] = useState({ width: 760, height: 500 });
  const [isDragging, setIsDragging] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const imageBoxRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const cropFrameRef = useRef<HTMLDivElement | null>(null);

  // An automatic suggestion alone is safe to replace. Keep manual changes
  // visible to loads that finish while this editor is open.
  useLayoutEffect(() => {
    onDraftDirtyChange(draftDirty);
    return () => onDraftDirtyChange(false);
  }, [draftDirty, onDraftDirtyChange]);

  useEffect(() => {
    cropFrameRef.current?.focus({ preventScroll: true });
    return () => {
      // The original toolbar is unmounted while the editor is open.
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>('[data-editor-trigger="crop"]')?.focus();
      }
    };
  }, []);

  useEffect(() => {
    dragRef.current = null;
    setIsDragging(false);
    setAspectMode('free');
    setManualRect(null);
    setFaceRect(null);
    if (!hasAutoCrop) {
      setDetecting(false);
      return;
    }

    const controller = new AbortController();
    setDetecting(true);
    const timeout = window.setTimeout(() => {
      controller.abort();
      setDetecting(false);
    }, 8000);
    import('../lib/processing/detectFaces')
      .then(({ detectFaceCrop }) => controller.signal.aborted
        ? null
        : detectFaceCrop(uncroppedCanvas, controller.signal))
      .then(rect => {
        if (rect && !controller.signal.aborted) setFaceRect(rect);
      })
      .catch(() => {
        // Offline or unsupported WebAssembly: keep the colour-based estimate.
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted) setDetecting(false);
      });
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [startingRect, hasAutoCrop, uncroppedCanvas]);

  // Draw the uncropped source canvas onto the display canvas
  useEffect(() => {
    const target = previewCanvasRef.current;
    if (!target) return;
    if (target.width !== imgW || target.height !== imgH) {
      target.width = imgW;
      target.height = imgH;
    }
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, imgW, imgH);
    ctx.drawImage(uncroppedCanvas, 0, 0);
  }, [uncroppedCanvas, imgW, imgH]);

  // Measure available stage space so the image box matches exact aspect ratio with zero letterbox drift
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Keyboard shortcuts: Enter = Apply (only when focus is not on another button/input), Escape = Skip/Cancel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const interactive = target?.closest(
        'button, input, textarea, select, a, [role="button"]',
      );
      if (e.key === 'Escape') {
        e.preventDefault();
        onSkipOrCancel();
        return;
      }
      if (e.key === 'Enter') {
        if (interactive) return;
        e.preventDefault();
        onApplyCrop(draftRect);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftRect, onApplyCrop, onSkipOrCancel]);

  const { displayW, displayH } = useMemo(() => {
    const padX = 32;
    const padY = 48;
    const availW = Math.max(140, containerSize.width - padX * 2);
    const availH = Math.max(140, containerSize.height - padY * 2);
    const scale = Math.min(3, availW / imgW, availH / imgH);
    return {
      displayW: Math.max(48, Math.round(imgW * scale)),
      displayH: Math.max(48, Math.round(imgH * scale)),
    };
  }, [containerSize.width, containerSize.height, imgW, imgH]);

  const clientToImageCoords = (clientX: number, clientY: number) => {
    const box = imageBoxRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) {
      return { imgX: 0, imgY: 0 };
    }
    return {
      imgX: ((clientX - box.left) / box.width) * imgW,
      imgY: ((clientY - box.top) / box.height) * imgH,
    };
  };

  const handleSelectAspect = (nextAspect: CropAspectMode) => {
    setAspectMode(nextAspect);
    if (nextAspect === '1:1') {
      setManualRect(fitSquareCropRect(draftRect, imgW, imgH));
    }
  };

  const handleSelectFullImage = () => {
    setAspectMode('free');
    setManualRect(createFullCropRect(imgW, imgH));
  };

  const handleSelectCenterSquare = () => {
    setAspectMode('1:1');
    setManualRect(fitSquareCropRect(createFullCropRect(imgW, imgH), imgW, imgH));
  };

  const handleRestoreAutoCrop = () => {
    setAspectMode('free');
    setManualRect(null);
    cropFrameRef.current?.focus({ preventScroll: true });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Freeze the visible selection until the first drag movement.
    if (detecting) setManualRect(draftRect);
    const handleEl = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-crop-handle]',
    );
    const handle = handleEl?.dataset.cropHandle as ResizeHandle | undefined;

    e.currentTarget.setPointerCapture(e.pointerId);
    const { imgX, imgY } = clientToImageCoords(e.clientX, e.clientY);

    if (handle) {
      dragRef.current = {
        mode: 'resize',
        handle,
        startImgX: imgX,
        startImgY: imgY,
        startRect: draftRect,
      };
      setIsDragging(true);
      return;
    }

    const fullSelected = isFullImageCrop(draftRect, imgW, imgH);
    const insideCrop =
      imgX >= draftRect.x &&
      imgX <= draftRect.x + draftRect.width &&
      imgY >= draftRect.y &&
      imgY <= draftRect.y + draftRect.height;

    if (!fullSelected && insideCrop) {
      dragRef.current = {
        mode: 'move',
        startImgX: imgX,
        startImgY: imgY,
        startRect: draftRect,
      };
      setIsDragging(true);
      return;
    }

    dragRef.current = {
      mode: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      anchorImgX: Math.max(0, Math.min(imgW, imgX)),
      anchorImgY: Math.max(0, Math.min(imgH, imgY)),
      active: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;

    const { imgX, imgY } = clientToImageCoords(e.clientX, e.clientY);
    const effectiveAspect: CropAspectMode = e.shiftKey ? '1:1' : aspectMode;

    if (drag.mode === 'resize') {
      const dx = imgX - drag.startImgX;
      const dy = imgY - drag.startImgY;
      setManualRect(
        resizeCropRect(
          drag.startRect,
          drag.handle,
          dx,
          dy,
          imgW,
          imgH,
          effectiveAspect,
        ),
      );
    } else if (drag.mode === 'move') {
      const dx = imgX - drag.startImgX;
      const dy = imgY - drag.startImgY;
      setManualRect(moveCropRect(drag.startRect, dx, dy, imgW, imgH));
    } else {
      if (!drag.active) {
        const dist = Math.hypot(
          e.clientX - drag.startClientX,
          e.clientY - drag.startClientY,
        );
        if (dist < 4) return;
        drag.active = true;
      }
      setManualRect(
        marqueeCropRect(
          drag.anchorImgX,
          drag.anchorImgY,
          imgX,
          imgY,
          imgW,
          imgH,
          effectiveAspect,
        ),
      );
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    setIsDragging(false);
  };

  const leftPct = (draftRect.x / imgW) * 100;
  const topPct = (draftRect.y / imgH) * 100;
  const widthPct = (draftRect.width / imgW) * 100;
  const heightPct = (draftRect.height / imgH) * 100;
  const rightStartPct = leftPct + widthPct;
  const bottomStartPct = topPct + heightPct;
  const fullSelected = isFullImageCrop(draftRect, imgW, imgH);
  const canRestoreAutoCrop =
    manualRect !== null && (detecting || aspectMode !== 'free' || draftDirty);

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
      {/* Crop Editor Toolbar */}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 pr-1">
            <Crop className="h-3.5 w-3.5 text-primary-bright" />
            <span className="font-semibold text-ink">
              {isInitialCrop ? '読み込んだ画像のトリミング' : 'トリミング範囲の編集'}
            </span>
          </div>

          <div className="flex rounded-xs border border-line bg-canvas p-0.5">
            <button
              type="button"
              onClick={() => handleSelectAspect('free')}
              aria-pressed={aspectMode === 'free'}
              className={`h-6 rounded-xs px-2.5 text-xs font-medium transition ${
                aspectMode === 'free'
                  ? 'bg-primary text-white'
                  : 'text-ink-muted hover:text-white'
              }`}
            >
              比率は自由
            </button>
            <button
              type="button"
              onClick={() => handleSelectAspect('1:1')}
              aria-pressed={aspectMode === '1:1'}
              className={`h-6 rounded-xs px-2.5 text-xs font-medium transition ${
                aspectMode === '1:1'
                  ? 'bg-primary text-white'
                  : 'text-ink-muted hover:text-white'
              }`}
            >
              正方形に固定
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 sm:border-l sm:border-line sm:pl-2">
            <button
              type="button"
              onClick={handleSelectCenterSquare}
              className="inline-flex h-6 items-center gap-1 rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover"
            >
              <Square className="h-3 w-3 text-ink-muted" />
              中央を正方形で選ぶ
            </button>
            {hasAutoCrop && (
              <button
                type="button"
                onClick={handleRestoreAutoCrop}
                disabled={!canRestoreAutoCrop}
                title="被写体を自動認識した範囲に戻す"
                className="inline-flex h-6 items-center gap-1 rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover disabled:opacity-40"
              >
                <Scan className="h-3 w-3 text-ink-muted" />
                自動認識に戻す
              </button>
            )}
            <button
              type="button"
              onClick={handleSelectFullImage}
              disabled={fullSelected}
              title="画像全体を選択"
              className="inline-flex h-6 items-center gap-1 rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover disabled:opacity-40"
            >
              <Maximize2 className="h-3 w-3 text-ink-muted" />
              全体を選び直す
            </button>
          </div>

          {media.pageCount && media.pageCount > 1 && onSelectPdfPage && (
            <div className="flex max-h-20 flex-wrap items-center gap-1 overflow-y-auto sm:border-l sm:border-line sm:pl-2">
              <span className="text-xs text-ink-muted">アートボード</span>
              {Array.from({ length: media.pageCount }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSelectPdfPage(i)}
                  aria-pressed={(media.currentPage ?? 0) === i}
                  className={`h-6 rounded-xs border px-1.5 font-mono text-xs ${
                    (media.currentPage ?? 0) === i
                      ? 'border-primary-bright bg-primary text-white'
                      : 'border-edge bg-canvas text-ink-muted'
                  }`}
                >
                  P.{i + 1}
                </button>
              ))}
            </div>
          )}

          <span className="hidden border-l border-line pl-2 font-mono text-xs tabular-nums text-ink-muted md:inline">
            選択 {draftRect.width}×{draftRect.height} px
            <span className="ml-1.5 text-ink-muted">
              (元画像 {imgW}×{imgH})
            </span>
          </span>
          {detecting && (
            <span role="status" className="text-xs text-ink-muted">顔を検出中…</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onSkipOrCancel}
            className="inline-flex h-7 items-center whitespace-nowrap rounded-xs border border-edge bg-raised px-3 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover"
          >
            {isInitialCrop ? '全体を使う' : 'キャンセル'}
          </button>
          <button
            type="button"
            onClick={() => onApplyCrop(draftRect)}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-xs bg-primary px-3.5 text-xs font-semibold text-white transition hover:bg-primary-bright"
          >
            <Check className="h-3.5 w-3.5" />
            この範囲で決定
          </button>
        </div>
      </div>

      {/* Interactive Source Crop Stage */}
      <div
        ref={stageAreaRef}
        className="relative flex min-h-[280px] flex-1 flex-col items-center justify-center overflow-hidden bg-canvas p-4"
      >
        <div
          ref={imageBoxRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ width: displayW, height: displayH }}
          className={`checker-dark relative select-none touch-none border border-edge ${
            fullSelected ? 'cursor-crosshair' : ''
          }`}
        >
          <canvas
            ref={previewCanvasRef}
            className="pointer-events-none block h-full w-full"
          />

          {/* 4-region dark outside matte */}
          {topPct > 0 && (
            <div
              className="pointer-events-none absolute right-0 left-0 top-0 bg-canvas/72"
              style={{ height: `${topPct}%` }}
            />
          )}
          {bottomStartPct < 100 && (
            <div
              className="pointer-events-none absolute right-0 bottom-0 left-0 bg-canvas/72"
              style={{ top: `${bottomStartPct}%` }}
            />
          )}
          {leftPct > 0 && (
            <div
              className="pointer-events-none absolute left-0 bg-canvas/72"
              style={{
                top: `${topPct}%`,
                height: `${heightPct}%`,
                width: `${leftPct}%`,
              }}
            />
          )}
          {rightStartPct < 100 && (
            <div
              className="pointer-events-none absolute right-0 bg-canvas/72"
              style={{
                top: `${topPct}%`,
                height: `${heightPct}%`,
                left: `${rightStartPct}%`,
              }}
            />
          )}

          {/* Active Crop Frame + Rule-of-Thirds Grid + 8 Precision Handles */}
          <div
            ref={cropFrameRef}
            tabIndex={0}
            data-crop-stage-box="true"
            role="group"
            aria-label={`トリミング範囲 X ${draftRect.x} Y ${draftRect.y} 幅 ${draftRect.width} 高さ ${draftRect.height}。矢印キーで移動、Alt+矢印キーでサイズ調整`}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return;
              const step = e.shiftKey ? 10 : 1;
              const effAspect: CropAspectMode = e.shiftKey ? '1:1' : aspectMode;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const dx = e.key === 'ArrowLeft' ? -step : step;
                if (e.altKey) {
                  setManualRect(
                    resizeCropRect(draftRect, 'e', dx, 0, imgW, imgH, effAspect),
                  );
                } else {
                  setManualRect(moveCropRect(draftRect, dx, 0, imgW, imgH));
                }
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                const dy = e.key === 'ArrowUp' ? -step : step;
                if (e.altKey) {
                  setManualRect(
                    resizeCropRect(draftRect, 's', 0, dy, imgW, imgH, effAspect),
                  );
                } else {
                  setManualRect(moveCropRect(draftRect, 0, dy, imgW, imgH));
                }
              }
            }}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            className={`absolute border border-primary-bright shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45)] focus:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              fullSelected
                ? 'cursor-crosshair'
                : isDragging
                  ? 'cursor-grabbing'
                  : 'cursor-move'
            }`}
          >
            {/* 3x3 Rule of Thirds Hairlines */}
            <div className="pointer-events-none absolute top-0 bottom-0 left-1/3 w-px bg-white/20" />
            <div className="pointer-events-none absolute top-0 bottom-0 left-2/3 w-px bg-white/20" />
            <div className="pointer-events-none absolute right-0 left-0 top-1/3 h-px bg-white/20" />
            <div className="pointer-events-none absolute right-0 left-0 top-2/3 h-px bg-white/20" />

            {/* 8 Sharp Commercial Square Handles */}
            {HANDLES.map((h) => (
              <div
                key={h.id}
                data-crop-handle={h.id}
                aria-hidden="true"
                style={{ left: `${h.leftPct}%`, top: `${h.topPct}%` }}
                className={`absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center ${h.cursorClass}`}
              >
                <span className="block h-2 w-2 rounded-xs border border-canvas bg-white shadow-[0_0_0_1px_var(--color-primary-bright)]" />
              </div>
            ))}
          </div>
        </div>

        {/* Bottom HUD */}
        <div className="mt-3 flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink-muted">
          <span className="tabular-nums">
            X {draftRect.x} / Y {draftRect.y} · {draftRect.width}×{draftRect.height}px
            {aspectMode === '1:1' ? ' · 正方形に固定' : ' · 比率は自由'}
          </span>
          <span>
            ドラッグ / 矢印キーで移動・Alt+矢印で拡縮 / Shift: 1:1 / Enter: 決定 / Esc:{' '}
            {isInitialCrop ? '全体を使う' : 'キャンセル'}
          </span>
        </div>
      </div>
    </main>
  );
}
