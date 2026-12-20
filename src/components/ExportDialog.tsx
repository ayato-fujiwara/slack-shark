import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export const iconButton = 'inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-white disabled:opacity-40';

export function ExportDialog({ title, onClose, tools, children, wide }: {
  title: string;
  onClose: () => void;
  tools?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId}
      className={`m-auto max-h-[94dvh] w-[calc(100%-1rem)] ${wide ? 'max-w-[940px]' : 'max-w-[640px]'} flex-col overflow-hidden rounded-sm border border-edge-strong bg-panel text-xs text-ink shadow-2xl backdrop:bg-black/70 open:flex md:max-h-[90dvh]`}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => {
        e.stopPropagation();
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') e.preventDefault();
      }}
      onPaste={e => e.stopPropagation()}
      onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-edge p-3 sm:px-5">
        <h2 id={titleId} className="shrink-0 text-sm font-semibold text-white sm:text-base">{title}</h2>
        <div className="flex min-w-0 flex-1 items-center gap-2">{tools}</div>
        <button type="button" className={iconButton} aria-label={`${title}を閉じる`} onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
