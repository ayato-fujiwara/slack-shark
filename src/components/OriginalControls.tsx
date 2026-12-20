import { useLayoutEffect, useRef } from 'react';
import { getAnimationMeta } from '../lib/animations/registry';
import { SLACK_EMOJI_MAX_FRAMES } from '../lib/export/gifVerifier';
import { ORIGINAL_SPEEDS, originalTimeline } from '../lib/export/originalSpeed';
import { ORIGINAL_EFFECTS, type EditorSettings, type LoadedMedia } from '../types/emoji';
import { PropSlider } from './PropSlider';

interface OriginalControlsProps {
  settings: EditorSettings;
  media: LoadedMedia;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onOpenSpeedCompare: () => void;
}

function FrameThumb({ canvas }: { canvas: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 72, 72);
    const scale = 72 / Math.max(canvas.width, canvas.height, 1);
    const w = scale * canvas.width;
    const h = scale * canvas.height;
    ctx.drawImage(canvas, (72 - w) / 2, (72 - h) / 2, w, h);
  }, [canvas]);
  return <canvas ref={ref} aria-hidden width={72} height={72} className="checker-dark h-9 w-9 rounded-xs" />;
}

const buttonClass = 'min-h-7 rounded-xs border border-edge bg-canvas text-ink-soft hover:border-focus aria-pressed:border-primary-bright aria-pressed:bg-primary-surface aria-pressed:text-primary-ink';

export function OriginalControls({ settings, media, onUpdateSettings, onOpenSpeedCompare }: OriginalControlsProps) {
  const frames = media.frames;
  if (!frames || frames.length < 2) return null;
  const last = frames.length - 1;
  const start = settings.originalStart ?? 0;
  const end = settings.originalEnd ?? last;
  const speed = settings.originalSpeed ?? 1;
  const effects = settings.originalEffects ?? [];
  const delays = frames.slice(start, end + 1).map(frame => frame.delayMs);
  const { delaysMs } = originalTimeline(delays, speed);
  const duration = delaysMs.reduce((sum, delay) => sum + delay, 0);
  const limited = delaysMs.length !== delays.length || duration > Math.round(delays.reduce((a, b) => a + b, 0) / speed / 10) * 10;
  const setRange = (from: number, to: number) => onUpdateSettings({
    originalStart: from === 0 ? undefined : from,
    originalEnd: to === last ? undefined : to,
    selectedGifFrameIndex: Math.max(from, Math.min(to, settings.selectedGifFrameIndex)),
  });

  return (
    <section aria-label="元GIFの編集" data-panel="motion" className="space-y-2.5 border-b border-line p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm/4 font-bold text-ink-soft">
          元GIF · 再生区間
        </span>
        <span className="font-mono tabular-nums text-focus">
          {delays.length}コマ · {(duration / 1000).toFixed(2)}秒/周
        </span>
        <button
          type="button"
          disabled={start === 0 && end === last}
          className="text-primary-ink hover:underline disabled:text-ink-muted"
          onClick={() => setRange(0, last)}
        >
          全区間
        </button>
      </div>
      {([true, false] as const).map(isStart => {
        const index = isStart ? start : end;
        return (
          <div key={String(isStart)} className="grid grid-cols-[36px_minmax(0,1fr)] items-center gap-2">
            <FrameThumb canvas={frames[index].canvas} />
            <PropSlider
              label={isStart ? '開始コマ' : '終了コマ'}
              min={1} max={frames.length} step={1} value={index + 1}
              onChange={value => {
                const i = value - 1;
                if (isStart) setRange(i, Math.max(i, end));
                else setRange(Math.min(i, start), i);
              }}
            />
          </div>
        );
      })}

      <PropSlider
        label="再生速度" min={0.5} max={2} step={0.05} decimals={2} unit="×"
        value={speed} onChange={originalSpeed => onUpdateSettings({ originalSpeed })}
      />
      <div className="grid grid-cols-6 gap-1">
        {ORIGINAL_SPEEDS.map(rate => (
          <button
            key={rate} type="button" aria-pressed={rate === speed}
            className={`${buttonClass} font-mono text-xs`}
            onClick={() => onUpdateSettings({ originalSpeed: rate })}
          >
            {rate}×
          </button>
        ))}
      </div>
      <button type="button" className={`${buttonClass} w-full`} onClick={onOpenSpeedCompare}>
        6段階の速度を見比べる
      </button>
      {limited && (
        <p className="text-warning-ink">
          1コマ20ms以上・全{SLACK_EMOJI_MAX_FRAMES}コマ以内で再生できるよう、コマ数や表示時間を調整します。
        </p>
      )}

      <div className="flex items-center justify-between pt-1 text-ink-muted">
        <span className="font-bold">エフェクトを重ねる</span>
        <span className="text-xs">複数選択可</span>
      </div>
      <div className="grid grid-cols-6 gap-1">
        {ORIGINAL_EFFECTS.map((kind, i) => {
          const selected = effects.includes(kind);
          return (
            <button
              key={kind} type="button" aria-pressed={selected}
              className={`${buttonClass} ${i < 2 ? 'col-span-3' : 'col-span-2'}`}
              onClick={() => onUpdateSettings({
                originalEffects: ORIGINAL_EFFECTS.filter(id => id === kind ? !selected : effects.includes(id)),
              })}
            >
              {getAnimationMeta(kind).label}{kind === 'party' && '（虹色）'}
            </button>
          );
        })}
      </div>
      {effects.some(kind => kind !== 'party') && (
        <PropSlider
          label="強さ" min={20} max={180} step={1} value={settings.intensity} unit="%"
          onChange={intensity => onUpdateSettings({ intensity })}
        />
      )}

      <div className="space-y-2 border-t border-line pt-2">
        <p className="text-xs text-ink-muted">静止画・別モーションに使うコマ</p>
        <div className="grid grid-cols-[36px_minmax(0,1fr)] items-center gap-2">
          <FrameThumb canvas={frames[settings.selectedGifFrameIndex].canvas} />
          <PropSlider
            label="コマ" min={1} max={frames.length} step={1}
            value={settings.selectedGifFrameIndex + 1}
            onChange={value => onUpdateSettings({ selectedGifFrameIndex: value - 1 })}
          />
        </div>
      </div>
    </section>
  );
}
