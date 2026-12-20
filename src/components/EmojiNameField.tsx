import { Check, Copy, RotateCcw } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { copyTextWithFallback } from './ExportToast';
import type { EditorSettings } from '../types/emoji';

interface Props {
  mobile?: boolean;
  settings: EditorSettings;
  autoName: string;
  custom: boolean;
  previousNames: string[];
  onChange: (name: string) => void;
  onReset: () => void;
}

export function EmojiNameField({ mobile, settings, autoName, custom, previousNames, onChange, onReset }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const hint = useId();
  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const name = settings.emojiName || autoName;
  const file = name + (settings.animation === 'static' ? '.png' : '.gif');
  const icon = 'inline-flex size-11 shrink-0 items-center justify-center rounded-sm hover:bg-primary-surface sm:size-6';
  return (
    <div className={mobile ? 'w-full' : 'relative hidden min-w-0 sm:block'}>
      <div className={`flex h-11 min-w-0 items-center rounded-xs border bg-canvas px-1.5 font-mono text-xs text-ink-muted focus-within:ring-2 focus-within:ring-focus sm:h-7 ${custom ? 'border-primary-bright/70' : 'border-edge'}`}>
        <span>:</span>
        <input
          aria-label={mobile ? 'Slack絵文字名 (モバイル)' : 'Slack絵文字名'}
          aria-describedby={draft !== null ? hint : undefined}
          title={file} placeholder={autoName} type="text" spellCheck={false} autoCapitalize="none" autoComplete="off"
          className="h-full w-full min-w-0 bg-transparent px-1 text-base text-white outline-none sm:w-40 lg:text-xs xl:w-56 2xl:w-64"
          value={draft ?? name}
          onFocus={e => setDraft(e.currentTarget.value)}
          onChange={e => {
            setDraft(e.target.value);
            if (!(e.nativeEvent as InputEvent).isComposing) onChange(e.target.value);
          }}
          onCompositionEnd={e => onChange(e.currentTarget.value)}
          onBlur={() => setDraft(null)}
          onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter') e.currentTarget.blur(); }}
        />
        <span>:</span>
        {custom && <button type="button" className={icon + ' text-focus'} onClick={onReset}
          title={`自動命名に戻す (:${autoName}:)`} aria-label="自動命名に戻す"><RotateCcw className="size-3" /></button>}
        <button type="button" className={icon} aria-label="絵文字名をコピー" title="Slack登録用の絵文字名をコピー（コロンなし）"
          onClick={async () => setCopied(await copyTextWithFallback(name))}>
          {copied ? <Check className="size-3 text-success-ink" /> : <Copy className="size-3" />}
        </button>
      </div>
      {(draft !== null || copied === false) && (
        <div role="status" id={hint} className="mt-1 rounded-sm border border-edge-strong bg-panel p-2 text-xs leading-relaxed text-ink-muted shadow-xl sm:absolute sm:top-full sm:left-0 sm:z-50 sm:w-64">
          <p className="break-all font-mono text-primary-ink">{file}</p>
          {copied === false ? 'コピーできません。名前を選択してコピーしてください。' :
            draft && !/[a-z0-9]/i.test(draft)
              ? <span className="text-warning-ink">日本語や記号は名前に使えません。このままでは上の自動名で保存します。半角英数字で入力してください。</span>
              : draft && /[^a-z0-9_-]/i.test(draft)
                ? <span className="text-warning-ink">日本語・空白・記号は名前に使えないため除かれます。保存される名前は上のとおりです。</span>
                : '半角英数字・ハイフン・アンダースコアを使用できます。大文字は小文字になります。'}
          {previousNames.includes(name) && <p className="text-warning-ink">最近の作品に同じ名前があります。</p>}
        </div>
      )}
    </div>
  );
}
