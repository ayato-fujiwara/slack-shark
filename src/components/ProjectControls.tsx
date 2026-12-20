import { confirmAction } from './ConfirmDialog';
import { Check, ChevronDown, FileBox, FolderOpen, History, LoaderCircle, Save, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ProjectControls } from '../hooks/useProjectRecovery';

const item = 'flex w-full items-center gap-2 rounded-xs px-2.5 py-2 text-left text-xs text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45';

function WorkThumbnail({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  return <img alt="" className="size-9 shrink-0 rounded-sm bg-slack-dark object-contain" src={url} />;
}

export function ProjectMenu({ recovery, hasMedia, onOpen }: {
  recovery: ProjectControls;
  hasMedia: boolean;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { autoStatus, enabled, saving, blocked } = recovery;
  const status = !enabled ? '自動保存オフ'
    : recovery.conflict ? '別タブで更新されたため自動保存を停止中'
    : autoStatus === 'error' ? '自動保存できません'
    : autoStatus === 'viewing' ? '最近の作品を表示中（編集すると自動保存）'
    : autoStatus === 'pending' ? '自動保存中…'
    : autoStatus === 'saved' ? '自動保存済み' : '自動保存オン';

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      // A confirmation opened from this menu is part of it: answering must not close the list.
      if ((e.target as Element).closest?.('[role="alertdialog"]')) return;
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      // Escape answers an open confirmation first.
      if (document.querySelector('dialog[role="alertdialog"][open]')) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  return (
    <div className="shrink-0 md:relative" ref={container}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label="プロジェクト"
        title={'プロジェクトの保存と復元 · ' + status}
        onClick={() => setOpen(v => !v)}
        className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink hover:bg-hover"
      >
        {saving || autoStatus === 'pending' ? (
          <LoaderCircle className="size-3.5 animate-spin text-primary-ink" />
        ) : (
          <span className="relative">
            <Save className={autoStatus === 'error' ? 'size-3.5 text-warning-ink' : 'size-3.5 text-ink-muted'} />
            {autoStatus === 'saved' && (
              <Check aria-hidden className="absolute -right-1 -bottom-1 size-2.5 rounded-full bg-raised text-success-ink" strokeWidth={3} />
            )}
          </span>
        )}
        <span className="hidden sm:inline">プロジェクト</span>
        <ChevronDown className="size-3 text-ink-muted" />
      </button>
      {open && (
        <div id={id} className="absolute top-full -left-16 z-50 mt-1 max-h-[65dvh] w-72 max-w-[calc(100vw-24px)] overflow-y-auto rounded-sm border border-edge-strong bg-panel p-1 shadow-xl md:left-0">
          <button type="button" className={item} onClick={() => { setOpen(false); onOpen(); }}>
            <FolderOpen className="size-4 text-ink-muted" />
            プロジェクトを開く…
          </button>
          <button type="button" className={item} disabled={!hasMedia || saving || !!blocked}
            title={blocked ?? undefined}
            onClick={() => { setOpen(false); button.current?.focus(); void recovery.save(); }}>
            <Save className="size-4 text-ink-muted" />
            {saving ? '保存中…' : 'プロジェクトを保存'}
            <kbd className="ml-auto text-xs text-ink-muted">⌘S / Ctrl+S</kbd>
          </button>
          <p className="px-2.5 pt-1 pb-2.5 text-xs leading-relaxed text-ink-muted">
            {blocked ?? '元のファイルと編集内容を .slackshark にまとめて別の端末でも開けます。'}
          </p>
          <div className="border-t border-edge px-2.5 pt-2.5 pb-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
              <input type="checkbox" checked={enabled} onChange={recovery.toggle}
                disabled={recovery.checking || recovery.clearing || recovery.conflict} className="accent-primary" />
              このブラウザに自動保存
            </label>
            <div role="status" className="mt-1.5 flex items-center gap-1 text-xs text-ink-muted">
              {autoStatus === 'saved' && <Check className="size-3 text-success-ink" />}
              {status}{enabled && !recovery.conflict && ' · 下書き1件と最近の作品8件まで'}
            </div>
          </div>
          {enabled && (
            <section aria-label="最近の作品" className="mt-1 border-t border-edge p-1">
              <h3 className="flex items-center gap-1.5 px-1.5 py-2 text-xs font-semibold">
                <History className="size-3.5" />最近の作品
              </h3>
              {!recovery.recent.length && <p className="px-1.5 pb-2 text-xs text-ink-muted">書き出した作品を元画像と一緒に保存します。</p>}
              {recovery.recent.map(work => (
                <div key={work.id} className="flex items-center">
                  <button type="button" className={item + ' min-w-0'} disabled={recovery.clearing}
                    aria-label={work.name + ' を再編集'} onClick={() => { setOpen(false); void recovery.openRecent(work.id); }}>
                    <WorkThumbnail blob={work.thumbnail} />
                    <span className="min-w-0">
                      <span className="block truncate font-mono">{work.name}</span>
                      <span className="text-xs text-ink-muted">{new Date(work.savedAt).toLocaleString('ja-JP')}</span>
                    </span>
                  </button>
                  <button type="button" aria-label={work.name + ' を履歴から削除'}
                    className="grid size-8 shrink-0 place-items-center rounded-sm text-ink-muted hover:bg-danger-surface hover:text-danger-ink"
                    onClick={async () => {
                      if (await confirmAction({
                        title: '最近の作品から削除しますか？',
                        message: work.name,
                        confirmLabel: '削除する',
                      })) void recovery.updateRecent(work.id);
                    }}><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </section>
          )}
          {!hasMedia && recovery.draft && (
            <button type="button" className={item} disabled={recovery.clearing}
              onClick={() => { setOpen(false); void recovery.restore(); }}>
              <History className="size-4" /> 前回の編集を再開
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ResumeProject({ recovery, loading }: {
  recovery: ProjectControls;
  loading: boolean;
}) {
  const { draft } = recovery;
  if (!draft) return null;
  const busy = loading || recovery.clearing;
  return (
    <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
      <section aria-labelledby="resume-title" className="w-full max-w-md rounded-sm border border-edge bg-panel p-5 shadow-xl sm:p-7">
        <h1 id="resume-title" className="text-base font-semibold text-white">前回の編集を再開しますか？</h1>
        <div className="my-5 flex items-center gap-3 rounded-sm border border-edge bg-canvas p-3">
          <FileBox aria-hidden className="size-6 shrink-0 text-primary-ink" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink">
              {typeof draft.header?.fileName === 'string' ? draft.header.fileName : '前回のプロジェクト'}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {new Date(draft.savedAt).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })} に自動保存
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={recovery.startFresh}
            className="h-9 flex-1 rounded-sm border border-edge-strong bg-raised text-xs font-medium hover:bg-hover disabled:opacity-50">
            最初から
          </button>
          <button type="button" disabled={busy} onClick={() => void recovery.restore()}
            className="h-9 flex-1 rounded-sm bg-primary text-xs font-semibold text-white hover:bg-primary-bright disabled:opacity-50">
            {loading ? '復元中…' : '続きから'}
          </button>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-ink-muted">
          新しい編集を始めると下書きが置き換わります。書き出した作品は「プロジェクト」の「最近の作品」から再開できます。
        </p>
        <button type="button" disabled={busy} onClick={() => void recovery.deleteDraft()}
          className="mt-2 inline-flex min-h-7 items-center gap-1 text-xs text-ink-muted hover:text-danger-ink">
          <Trash2 className="size-3" /> 自動保存データを削除
        </button>
      </section>
    </main>
  );
}
