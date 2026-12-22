import { useEffect, useMemo, useRef, useState } from 'react';
import { useStampFontEpoch } from '../hooks/useStampFontEpoch';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import {
  ANIMATION_CATEGORIES,
  ANIMATION_PRESETS,
} from '../lib/animations/registry';
import {
  posterProgress,
  drawMotionTileFrame,
  prepareOriginalTile,
  prepareThumbnailSprite,
  type ThumbnailSprite,
} from '../lib/animations/thumbnailPreview';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationCategory,
  AnimationId,
  EditorSettings,
  LoadedMedia,
  PreviewTheme,
} from '../types/emoji';

interface MotionPresetDockProps {
  media: LoadedMedia;
  prepared: PreparedSource;
  stillPrepared: PreparedSource;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  hasCustomDuration: boolean;
  onSelectAnimation: (id: AnimationId) => void;
}

const TILE_SIZE = 72;

export function MotionPresetDock({
  media,
  prepared: originalSource,
  stillPrepared: prepared,
  settings,
  previewTheme,
  hasCustomDuration,
  onSelectAnimation,
}: MotionPresetDockProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | AnimationCategory>(
    'all',
  );
  const canvasMapRef = useRef<Map<AnimationId, HTMLCanvasElement>>(new Map());

  const [hiResDetail, setHiResDetail] = useState<{
    base: PreparedSource;
    sprite: ThumbnailSprite;
  } | null>(null);

  useEffect(() => {
    if (!prepared.renderVector || Math.max(prepared.canvas.width, prepared.canvas.height) >= 112) {
      setHiResDetail(null);
      return;
    }
    let cancelled = false;
    void prepared
      .renderVector(1024)
      .then((res) => {
        if (!cancelled) {
          setHiResDetail({ base: prepared, sprite: prepareThumbnailSprite(res, 112) });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [prepared]);

  const stampFontEpoch = useStampFontEpoch();
  const reducedMotion = usePrefersReducedMotion();
  // One clock for the life of the list, so choosing a motion does not restart the others.
  const [start] = useState(() => performance.now());
  const baseSprite = useMemo(() => prepareThumbnailSprite(prepared, 112), [prepared]);
  const sprite = hiResDetail?.base === prepared ? hiResDetail.sprite : baseSprite;

  const originalAt = useMemo(
    () => prepareOriginalTile(
      media.frames, originalSource.frames, settings.cropRect,
      settings.originalSpeed, settings.originalStart, settings.originalEnd,
    ),
    [media.frames, originalSource.frames, settings.cropRect,
      settings.originalSpeed, settings.originalStart, settings.originalEnd],
  );
  const hasOriginalGif = originalAt !== null;

  const visiblePresets = useMemo(() => {
    const base = ANIMATION_PRESETS.filter((p) =>
      p.id === 'original' ? hasOriginalGif : true,
    );
    if (categoryFilter === 'all') return base;
    return base.filter((p) => p.category === categoryFilter);
  }, [categoryFilter, hasOriginalGif]);

  // Tiles scrolled out of view rest. A phone shows only a few of the row at a time.
  const onScreenRef = useRef(new Set<Element>());
  useEffect(() => {
    const onScreen = onScreenRef.current;
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) onScreen.add(target);
        else onScreen.delete(target);
      }
    });
    for (const canvas of canvasMapRef.current.values()) observer.observe(canvas);
    return () => {
      observer.disconnect();
      onScreen.clear();
    };
  }, [visiblePresets]);

  // Single shared rAF loop driving all visible live visual preset tiles
  useEffect(() => {
    let rafId = 0;
    let lastPaint = -Infinity;
    const tileSettings = {
      ...settings,
      scale: Math.min(1, settings.scale),
      offsetX: 0,
      offsetY: 0,
    };
    const originalCtx = canvasMapRef.current.get('original')?.getContext('2d');
    let lastFrame: ThumbnailSprite | undefined;
    // Every motion plays so the list can be compared at a glance, without hovering.
    // When the OS asks for less motion, only the chosen one plays and the rest hold a still frame.
    const plays = (id: AnimationId) => !reducedMotion || id === settings.animation;
    const onScreen = onScreenRef.current;

    const renderAll = (now: number) => {
      const firstPaint = lastPaint === -Infinity;
      // A GIF frame may last only 20ms. Check each rAF, but paint only changes.
      if (originalAt && originalCtx
        && (firstPaint || (plays('original') && onScreen.has(originalCtx.canvas)))) {
        const elapsed = plays('original') ? now - start : 0;
        const frame = originalAt(elapsed);
        if (frame !== lastFrame || (settings.originalEffects?.length && now - lastPaint >= 33)) {
          const progress = elapsed / originalAt.durationMs;
          drawMotionTileFrame(originalCtx, TILE_SIZE, frame, 'original', progress, tileSettings);
          lastFrame = frame;
        }
      }
      if (now - lastPaint >= 33) {
        lastPaint = now;
        for (const preset of visiblePresets) {
          if (preset.id === 'original') continue;
          const playing = plays(preset.id);
          const canvas = canvasMapRef.current.get(preset.id);
          if (!canvas) continue;
          if (!firstPaint && !(playing && onScreen.has(canvas))) continue;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          const durSec =
            preset.id === settings.animation || hasCustomDuration
              ? settings.durationSec
              : preset.defaultDurationSec;
          const durMs = Math.max(180, durSec * 1000);
          const progress = !playing ? posterProgress(preset.id, preset.isAnimated)
            : preset.isAnimated ? ((now - start) % durMs) / durMs : 0;

          drawMotionTileFrame(ctx, TILE_SIZE, sprite, preset.id, progress, tileSettings);
        }
      }
      rafId = requestAnimationFrame(renderAll);
    };

    // Draw initial frame immediately before rAF ticks
    renderAll(performance.now());
    return () => cancelAnimationFrame(rafId);
  }, [sprite, originalAt, visiblePresets, settings, hasCustomDuration, stampFontEpoch, reducedMotion, start]);

  // Keep the chosen motion in view inside the phone's swipeable row, without moving the page.
  const tileRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tileRowRef.current;
    const tile = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !tile || row.scrollWidth <= row.clientWidth) return;
    const rowBox = row.getBoundingClientRect();
    const box = tile.getBoundingClientRect();
    if (box.left < rowBox.left + 8) row.scrollLeft -= rowBox.left + 8 - box.left;
    else if (box.right > rowBox.right - 8) row.scrollLeft += box.right - rowBox.right + 8;
  }, [settings.animation, categoryFilter]);

  const tileStageClass =
    previewTheme === 'light'
      ? 'bg-white'
      : previewTheme === 'checker'
        ? 'checker-dark'
        : 'bg-slack-dark';

  return (
    <aside
      id="motion-settings" data-tour="motion-dock"
      className="flex w-full shrink-0 flex-col border-b border-line bg-panel lg:w-[268px] xl:w-[272px] lg:border-r lg:border-b-0"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-line px-2.5">
        <span className="text-sm/4 font-bold text-ink-soft">
          モーション一覧
        </span>
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {visiblePresets.length}
        </span>
      </div>

      {/* Category Filter Strip */}
      <div className="flex gap-0.5 overflow-x-auto border-b border-line px-1.5 py-1 text-xs [scrollbar-width:none] lg:overflow-visible lg:py-1.5">
        <button
          type="button"
          aria-pressed={categoryFilter === 'all'}
          onClick={() => setCategoryFilter('all')}
          className={`min-h-7 whitespace-nowrap rounded-xs px-2 py-0.5 font-medium tracking-[-0.02em] transition lg:min-h-6 lg:px-1.5 ${
            categoryFilter === 'all'
              ? 'bg-primary-surface text-primary-ink'
              : 'text-ink-muted hover:bg-raised hover:text-ink'
          }`}
        >
          すべて
        </button>
        {ANIMATION_CATEGORIES.filter((c) => c.id !== 'static').map((cat) => (
          <button
            key={cat.id}
            type="button"
            aria-pressed={categoryFilter === cat.id}
            onClick={() => setCategoryFilter(cat.id)}
            className={`min-h-7 whitespace-nowrap rounded-xs px-2 py-0.5 font-medium tracking-[-0.02em] transition lg:min-h-6 lg:px-1.5 ${
              categoryFilter === cat.id
                ? 'bg-primary-surface text-primary-ink'
                : 'text-ink-muted hover:bg-raised hover:text-ink'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Phones get one swipeable row so the canvas stays near the top. The desktop sidebar keeps its grid. */}
      <div
        ref={tileRowRef}
        className="flex snap-x gap-1.5 overflow-x-auto overscroll-x-contain p-2 [scrollbar-width:thin] lg:grid lg:flex-1 lg:auto-rows-max lg:grid-cols-3 lg:content-start lg:overflow-x-hidden lg:overflow-y-auto"
      >
        {visiblePresets.map((preset) => {
          const active = settings.animation === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectAnimation(preset.id)}
              title={preset.id === 'original' && !active
                ? '元の色と透明度で再生。選択すると編集結果を表示'
                : preset.shortDesc}
              className={`group flex w-[76px] shrink-0 snap-start flex-col overflow-hidden rounded-xs border text-left transition lg:w-auto lg:shrink ${
                active
                  ? 'border-primary-bright bg-primary-surface ring-1 ring-primary-bright/40'
                  : 'border-line bg-canvas hover:border-edge-strong'
              }`}
            >
              <div
                className={`flex h-16 w-full shrink-0 items-center justify-center p-0.5 lg:aspect-square lg:h-auto lg:p-1 ${tileStageClass}`}
              >
                <canvas
                  ref={(el) => {
                    if (el) canvasMapRef.current.set(preset.id, el);
                    else canvasMapRef.current.delete(preset.id);
                  }}
                  width={TILE_SIZE}
                  height={TILE_SIZE}
                  className="h-full w-full object-contain"
                />
              </div>
              <div
                className={`flex h-6 shrink-0 items-center justify-center border-t px-0.5 text-xs font-medium lg:h-5 lg:justify-start lg:px-1.5 ${
                  active
                    ? 'border-primary-bright/50 bg-primary-surface text-white'
                    : 'border-hover bg-panel text-ink-soft group-hover:text-white'
                }`}
              >
                <span className="truncate">{preset.label}</span>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
