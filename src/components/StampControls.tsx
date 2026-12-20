import { Type, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { DEFAULT_STAMP, stampCharacters, STAMP_LIMIT } from '../lib/animations/stamp';
import type { EditorSettings, StampSettings } from '../types/emoji';

interface StampControlsProps {
  settings: EditorSettings;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
}

const segment = 'min-h-8 rounded-xs text-xs font-medium text-ink-soft hover:bg-hover aria-pressed:bg-primary-surface aria-pressed:text-primary-ink lg:min-h-6';
const group = 'grid gap-0.5 rounded-sm border border-edge bg-canvas p-0.5';
const swatch = 'h-7 w-9 cursor-pointer rounded-sm border border-edge-strong bg-canvas p-0.5';

export function StampControls({ settings, onUpdateSettings }: StampControlsProps) {
  const stamp = settings.stamp ?? DEFAULT_STAMP;
  const [composition, setComposition] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const patch = (change: Partial<StampSettings>) =>
    onUpdateSettings({ stamp: { ...stamp, ...change } });
  const commit = (value: string) => {
    const text = stampCharacters(value).join('');
    if (text !== stamp.text) patch({ text });
  };

  return (
    <section id="stamp-settings" className="space-y-2 border-b border-line p-3">
      <label className="flex items-center gap-1.5 text-sm/4 font-bold text-ink-soft" htmlFor="stamp-text">
        <Type className="size-3.5 text-focus" />
        テキスト追加
        <span className="ml-auto font-mono text-xs font-normal text-ink-muted">
          {stampCharacters(stamp.text).length}/{STAMP_LIMIT}文字
        </span>
      </label>
      <div className="flex min-w-0 items-center rounded-sm border border-edge-strong bg-canvas focus-within:border-focus">
        <input
          id="stamp-text" ref={input} aria-label="スタンプ文字"
          className="h-9 min-w-0 flex-1 bg-transparent px-2 text-base font-bold text-white placeholder:text-xs placeholder:font-normal placeholder:text-ink-muted lg:h-7 lg:text-xs"
          type="text" placeholder="例：了解、感謝、最高" autoComplete="off"
          value={composition ?? stamp.text}
          onCompositionStart={e => setComposition(e.currentTarget.value)}
          onCompositionEnd={e => { setComposition(null); commit(e.currentTarget.value); }}
          onChange={e => {
            if ((e.nativeEvent as InputEvent).isComposing) setComposition(e.target.value);
            else commit(e.target.value);
          }}
        />
        {stamp.text && (
          <button type="button" className="p-2 text-ink-muted hover:text-white" aria-label="文字を消去"
            onClick={() => { patch({ text: '' }); input.current?.focus(); }}>
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {stamp.text && (
        <>
          <div className={group + ' grid-cols-3'} role="group" aria-label="書体">
            {([['gothic', '太ゴシック'], ['rounded', '丸ゴシック'], ['pop', 'ポップ']] as const).map(([value, label]) => (
              <button key={value} type="button" className={segment}
                aria-pressed={(stamp.font ?? 'gothic') === value} onClick={() => patch({ font: value })}>
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-[54px_1fr] items-center gap-2 text-ink-soft">
            <span>位置</span>
            <div className={group + ' grid-cols-3'}>
              {([['top', '上'], ['center', '中央'], ['bottom', '下']] as const).map(([value, label]) => (
                <button key={value} type="button" className={segment} aria-label={'文字の位置 ' + label}
                  aria-pressed={stamp.position === value} onClick={() => patch({ position: value })}>
                  {label}
                </button>
              ))}
            </div>
            <label htmlFor="stamp-size">サイズ</label>
            <div className="flex items-center gap-2">
              <input id="stamp-size" aria-label="文字サイズ" className="studio-slider min-w-0 flex-1"
                type="range" min={20} max={100} value={stamp.size} onChange={e => patch({ size: Number(e.target.value) })} />
              <span className="w-8 text-right font-mono">{stamp.size}%</span>
            </div>
            <label htmlFor="stamp-color">文字色</label>
            <div className="flex items-center gap-2">
              <input id="stamp-color" type="color" aria-label="文字色" className={swatch}
                value={stamp.color} onChange={e => patch({ color: e.target.value })} />
              <label className="flex items-center gap-1">
                <input type="checkbox" className="accent-primary" checked={!!stamp.gradientColor}
                  onChange={e => patch({ gradientColor: e.target.checked ? '#38BDF8' : undefined })} />
                グラデーション
              </label>
              {stamp.gradientColor && (
                <input type="color" className={swatch} aria-label="グラデーションの終点色"
                  value={stamp.gradientColor} onChange={e => patch({ gradientColor: e.target.value })} />
              )}
            </div>
            <span>フチ</span>
            <div className="flex items-center gap-2">
              <div className={group + ' flex-1 grid-cols-2'}>
                {([['black', '黒'], ['white', '白']] as const).map(([value, label]) => (
                  <button key={value} type="button" className={segment} aria-label={'文字のフチ ' + label}
                    aria-pressed={stamp.outline === value} onClick={() => patch({ outline: value })}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={!!stamp.doubleOutline} className="accent-primary"
                  onChange={e => patch({ doubleOutline: e.target.checked })} />
                二重フチ
              </label>
            </div>
          </div>
          <label className="flex min-h-6 items-center gap-1.5 text-ink-soft">
            <input type="checkbox" className="accent-primary" checked={!stamp.singleLine}
              onChange={e => patch({ singleLine: !e.target.checked })} />
            4文字以上で自動改行
          </label>
        </>
      )}
    </section>
  );
}
