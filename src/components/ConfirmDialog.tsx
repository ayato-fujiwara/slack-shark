import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

export interface ConfirmRequest {
  title: string;
  message?: string;
  /** The destructive choice, named for what it does. */
  confirmLabel: string;
}

type Pending = ConfirmRequest & { resolve: (confirmed: boolean) => void };

let present: ((request: Pending) => void) | null = null;

/** Asks before discarding or deleting something. Resolves to false when the user backs out. */
export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return new Promise(resolve => {
    if (present) present({ ...request, resolve });
    // Without the host (it mounts with the app) fall back to the browser's own prompt.
    else resolve(window.confirm([request.title, request.message].filter(Boolean).join('\n')));
  });
}

/** Mount once, outside any container that can become inert. */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);
  useEffect(() => {
    present = request => {
      current.current?.resolve(false);
      current.current = request;
      setPending(request);
    };
    return () => {
      present = null;
      current.current?.resolve(false);
      current.current = null;
    };
  }, []);
  if (!pending) return null;
  return (
    <ConfirmDialog
      key={pending.title + pending.message}
      request={pending}
      onDone={confirmed => {
        if (current.current !== pending) return;
        current.current = null;
        setPending(null);
        pending.resolve(confirmed);
      }}
    />
  );
}

function ConfirmDialog({ request, onDone }: { request: ConfirmRequest; onDone: (confirmed: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const button = 'inline-flex h-8 items-center justify-center whitespace-nowrap rounded-xs border px-3 text-xs font-semibold max-lg:h-11';
  return (
    <dialog
      ref={dialog} role="alertdialog" aria-labelledby={titleId}
      aria-describedby={request.message ? messageId : undefined}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-sm border border-edge-strong bg-panel text-ink shadow-2xl backdrop:bg-black/70"
      onCancel={e => { e.preventDefault(); onDone(false); }}
      onClick={e => { if (e.target === e.currentTarget) onDone(false); }}
      onKeyDown={e => e.stopPropagation()}
      onPaste={e => e.stopPropagation()}
    >
      <div className="space-y-2 p-4">
        <h2 id={titleId} className="text-sm font-semibold text-white">{request.title}</h2>
        {request.message && (
          <p id={messageId} className="break-words text-xs leading-relaxed text-ink-soft">{request.message}</p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-edge p-3">
        {/* Focus starts on the choice that loses nothing. */}
        <button type="button" autoFocus className={`${button} border-edge bg-raised text-ink hover:bg-hover`}
          onClick={() => onDone(false)}>キャンセル</button>
        <button type="button" className={`${button} border-danger bg-danger-edge text-white hover:brightness-125`}
          onClick={() => onDone(true)}>{request.confirmLabel}</button>
      </div>
    </dialog>
  );
}
