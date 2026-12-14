import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ANIMATION_CATEGORIES,
  ANIMATION_PRESETS,
} from '../lib/animations/registry';
import {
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
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  hasCustomDuration: boolean;
  onSelectAnimation: (id: AnimationId) => void;
}

const TILE_SIZE = 72;

export function MotionPresetDock({
  media,
  prepared,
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

  const baseSprite = useMemo(() => prepareThumbnailSprite(prepared, 112), [prepared]);
  const sprite = hiResDetail?.base === prepared ? hiResDetail.sprite : baseSprite;

  const originalAt = useMemo(
    () => prepareOriginalTile(media.frames, prepared.frames, settings.cropRect),
    [media.frames, prepared.frames, settings.cropRect],
  );
  const hasOriginalGif = originalAt !== null;

  const visiblePresets = useMemo(() => {
    const base = ANIMATION_PRESETS.filter((p) =>
      p.id === 'original' ? hasOriginalGif : true,
    );
    if (categoryFilter === 'all') return base;
    return base.filter((p) => p.category === categoryFilter);
  }, [categoryFilter, hasOriginalGif]);

  // Single shared rAF loop driving all visible live visual preset tiles
  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    let lastPaint = -Infinity;
    const tileSettings = {
      ...settings,
      scale: Math.min(1, settings.scale),
      offsetX: 0,
      offsetY: 0,
    };
    const originalCtx = canvasMapRef.current.get('original')?.getContext('2d');
    let lastFrame: ThumbnailSprite | undefined;

    const renderAll = (now: number) => {
      // A GIF frame may last only 20ms. Check each rAF, but paint only changes.
      if (originalAt && originalCtx) {
        const frame = originalAt(now - start);
        if (frame !== lastFrame) {
          drawMotionTileFrame(originalCtx, TILE_SIZE, frame, 'original', 0, tileSettings);
          lastFrame = frame;
        }
      }
      if (now - lastPaint >= 33) {
        lastPaint = now;
        for (const preset of visiblePresets) {
          if (preset.id === 'original') continue;
          const canvas = canvasMapRef.current.get(preset.id);
          if (!canvas) continue;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          const durSec =
            preset.id === settings.animation || hasCustomDuration
              ? settings.durationSec
              : preset.defaultDurationSec;
          const durMs = Math.max(180, durSec * 1000);
          const progress = preset.isAnimated ? ((now - start) % durMs) / durMs : 0;

          drawMotionTileFrame(ctx, TILE_SIZE, sprite, preset.id, progress, tileSettings);
        }
      }
      rafId = requestAnimationFrame(renderAll);
    };

    // Draw initial frame immediately before rAF ticks
    renderAll(start);
    return () => cancelAnimationFrame(rafId);
  }, [sprite, originalAt, visiblePresets, settings, hasCustomDuration]);

  const tileStageClass =
    previewTheme === 'light'
      ? 'bg-[#FFFFFF]'
      : previewTheme === 'checker'
        ? 'checker-dark'
        : 'bg-[#1A1D21]';

  return (
    <aside
      data-tour="motion-dock"
      className="flex w-full shrink-0 flex-col border-b border-[#26292E] bg-[#141619] lg:w-[268px] xl:w-[272px] lg:border-r lg:border-b-0"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#26292E] px-2.5">
        <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
          モーション一覧
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[#9CA3AF]">
          {visiblePresets.length}
        </span>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap gap-0.5 border-b border-[#26292E] px-1.5 py-1 text-[11px] lg:py-1.5 lg:text-[9.5px]">
        <button
          type="button"
          aria-pressed={categoryFilter === 'all'}
          onClick={() => setCategoryFilter('all')}
          className={`min-h-7 whitespace-nowrap rounded-[2px] px-1.5 py-0.5 font-medium tracking-[-0.02em] transition lg:min-h-0 lg:px-1 ${
            categoryFilter === 'all'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#E5E7EB]'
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
            className={`min-h-7 whitespace-nowrap rounded-[2px] px-1.5 py-0.5 font-medium tracking-[-0.02em] transition lg:min-h-0 lg:px-1 ${
              categoryFilter === cat.id
                ? 'bg-[#2563EB] text-white'
                : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#E5E7EB]'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Let the page scroll on mobile. Only the desktop sidebar needs its own scrollbar. */}
      <div
        className={`grid auto-rows-max grid-cols-4 gap-1.5 p-2 sm:grid-cols-6 lg:flex-1 lg:grid-cols-3 lg:content-start lg:overflow-y-auto ${
          visiblePresets.length > 16 ? 'min-[22.5rem]:grid-cols-5' : ''
        }`}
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
              className={`group flex flex-col overflow-hidden rounded-[2px] border text-left transition ${
                active
                  ? 'border-[#3B82F6] bg-[#131E33] ring-1 ring-[#3B82F6]/40'
                  : 'border-[#26292E] bg-[#0D0E10] hover:border-[#3D424D]'
              }`}
            >
              <div
                className={`flex h-12 w-full shrink-0 items-center justify-center p-0.5 sm:h-14 lg:aspect-square lg:h-auto lg:p-1 ${tileStageClass}`}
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
                className={`flex h-5 shrink-0 items-center justify-center border-t px-0.5 text-[11px] font-medium lg:justify-start lg:px-1.5 lg:text-[10px] ${
                  active
                    ? 'border-[#3B82F6]/50 bg-[#1B2B47] text-white'
                    : 'border-[#22252B] bg-[#141619] text-[#D1D5DB] group-hover:text-white'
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
