import { useLayoutEffect, useState, type RefObject } from 'react';

function sections(textOnly?: boolean) {
  return [
    ['motion-settings', 'モーション'],
    textOnly ? ['stamp-settings', '文字'] : ['cutout-settings', '背景を消す'],
    ['adjust-settings', '調整'],
  ] as const;
}

export function MobilePreview({ dark, light, largeDark, largeLight, png, textOnly }: {
  textOnly?: boolean;
  largeDark: RefObject<HTMLCanvasElement | null>;
  largeLight: RefObject<HTMLCanvasElement | null>;
  dark: RefObject<HTMLCanvasElement | null>;
  light: RefObject<HTMLCanvasElement | null>;
  png?: string;
}) {
  const [panel, setPanel] = useState<string>();
  useLayoutEffect(() => {
    if (!panel) return;
    document.getElementById(panel)?.scrollIntoView();
    // The header folds as this scroll passes it, which changes where the panel should stop.
    // Realign once, unless something else (the user, the tour) has scrolled in the meantime.
    const landed = window.scrollY;
    const timer = window.setTimeout(() => {
      if (Math.abs(window.scrollY - landed) <= 1) document.getElementById(panel)?.scrollIntoView();
    }, 150);
    return () => clearTimeout(timer);
  }, [panel]);
  const editing = !!panel && panel !== 'studio-preview';
  const select = (id: string) => {
    if (panel === id) document.getElementById(id)?.scrollIntoView();
    else setPanel(id);
  };
  return (
    <nav data-active-panel={panel} aria-label="編集パネル" className="fixed inset-x-0 bottom-0 z-30 border-t border-edge-strong bg-panel px-2 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] text-xs shadow-lg lg:hidden">
      {/* While a settings panel fills the page, keep a readable live result in view. */}
      {editing && (
        <div role="img" aria-label="編集中のプレビュー" className="mobile-live-preview mb-1.5 flex justify-center gap-2">
          {[largeDark, largeLight].map((ref, i) => (
            <span key={i} className={`rounded-sm border border-edge-strong p-1 ${i ? 'bg-white' : 'bg-slack-dark'}`}>
              {png ? <img src={png} alt="" className="size-28" /> :
                <canvas width={128} height={128} className="size-28" ref={ref} />}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
      <button type="button" aria-label="実寸プレビューから編集画面へ" className="flex overflow-hidden rounded-sm border border-edge-strong"
        aria-pressed={!panel || panel === 'studio-preview'} onClick={() => select('studio-preview')}>
        {[dark, light].map((ref, i) => (
          <span key={i} className={i ? 'bg-white p-[5px]' : 'bg-slack-dark p-[5px]'}>
            {png ? <img src={png} alt="" className="size-8" /> :
              <canvas width={32} height={32} className="size-8" ref={ref} />}
          </span>
        ))}
      </button>
      {sections(textOnly).map(([id, label]) => (
        <button key={id} type="button" aria-controls={id} aria-pressed={panel === id} aria-current={panel === id ? 'location' : undefined}
          className="h-11 flex-1 whitespace-nowrap rounded-sm text-ink-muted aria-pressed:bg-primary-surface aria-pressed:text-primary-ink"
          onClick={() => select(id)}>{label}</button>
      ))}
      </div>
    </nav>
  );
}
