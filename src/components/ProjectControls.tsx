import { Check, ChevronDown, FileBox, FolderOpen, History, LoaderCircle, Save, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ProjectControls } from '../hooks/useProjectRecovery';

const item = 'flex w-full items-center gap-2 rounded-[2px] px-2.5 py-2 text-left text-xs text-[#E5E7EB] hover:bg-[#262B34] disabled:cursor-not-allowed disabled:opacity-45';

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
    : autoStatus === 'pending' ? '自動保存中…'
    : autoStatus === 'saved' ? '自動保存済み' : '自動保存オン';

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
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
        className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#23272E]"
      >
        {saving || autoStatus === 'pending' ? (
          <LoaderCircle className="size-3.5 animate-spin text-[#93C5FD]" />
        ) : (
          <span className="relative">
            <Save className={autoStatus === 'error' ? 'size-3.5 text-amber-400' : 'size-3.5 text-[#9CA3AF]'} />
            {autoStatus === 'saved' && (
              <Check aria-hidden className="absolute -right-1 -bottom-1 size-2.5 rounded-full bg-[#1C1F24] text-emerald-400" strokeWidth={3} />
            )}
          </span>
        )}
        <span className="hidden sm:inline">プロジェクト</span>
        <ChevronDown className="size-3 text-[#9CA3AF]" />
      </button>
      {open && (
        <div id={id} className="absolute top-full -left-16 z-50 mt-1 max-h-[65dvh] w-72 max-w-[calc(100vw-24px)] overflow-y-auto rounded-[4px] border border-[#343A45] bg-[#171A1F] p-1 shadow-xl md:left-0">
          <button type="button" className={item} onClick={() => { setOpen(false); onOpen(); }}>
            <FolderOpen className="size-4 text-[#9CA3AF]" />
            プロジェクトを開く…
          </button>
          <button type="button" className={item} disabled={!hasMedia || saving || !!blocked}
            title={blocked ?? undefined}
            onClick={() => { setOpen(false); button.current?.focus(); void recovery.save(); }}>
            <Save className="size-4 text-[#9CA3AF]" />
            {saving ? '保存中…' : 'プロジェクトを保存'}
            <kbd className="ml-auto text-[10px] text-[#9CA3AF]">⌘S / Ctrl+S</kbd>
          </button>
          <p className="px-2.5 pt-1 pb-2.5 text-[11px] leading-relaxed text-[#9CA3AF]">
            {blocked ?? '元のファイルと編集内容を .slackshark にまとめて別の端末でも開けます。'}
          </p>
          <div className="border-t border-[#30353D] px-2.5 pt-2.5 pb-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#E5E7EB]">
              <input type="checkbox" checked={enabled} onChange={recovery.toggle}
                disabled={recovery.checking || recovery.clearing || recovery.conflict} className="accent-[#2563EB]" />
              このブラウザに自動保存
            </label>
            <div role="status" className="mt-1.5 flex items-center gap-1 text-[11px] text-[#9CA3AF]">
              {autoStatus === 'saved' && <Check className="size-3 text-emerald-400" />}
              {status}{enabled && !recovery.conflict && ' · 元のファイルを含む直近の1件'}
            </div>
          </div>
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
      <section aria-labelledby="resume-title" className="w-full max-w-md rounded-[6px] border border-[#30353D] bg-[#141619] p-5 shadow-xl sm:p-7">
        <h1 id="resume-title" className="text-base font-semibold text-white">前回の編集を再開しますか？</h1>
        <div className="my-5 flex items-center gap-3 rounded-[4px] border border-[#2D313A] bg-[#0D0E10] p-3">
          <FileBox aria-hidden className="size-6 shrink-0 text-[#93C5FD]" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[#F3F4F6]">
              {typeof draft.header?.fileName === 'string' ? draft.header.fileName : '前回のプロジェクト'}
            </p>
            <p className="mt-1 text-[11px] text-[#9CA3AF]">
              {new Date(draft.savedAt).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })} に自動保存
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={recovery.startFresh}
            className="h-9 flex-1 rounded-[3px] border border-[#3B404A] bg-[#1C1F24] text-xs font-medium hover:bg-[#262B34] disabled:opacity-50">
            最初から
          </button>
          <button type="button" disabled={busy} onClick={() => void recovery.restore()}
            className="h-9 flex-1 rounded-[3px] bg-[#2563EB] text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50">
            {loading ? '復元中…' : '続きから'}
          </button>
        </div>
        <p className="mt-4 text-[11px] leading-relaxed text-[#9CA3AF]">
          自動保存はこのブラウザに1件だけ残ります。新しい編集が保存されると、前回のデータは置き換わります。
        </p>
        <button type="button" disabled={busy} onClick={() => void recovery.deleteDraft()}
          className="mt-2 inline-flex min-h-7 items-center gap-1 text-[11px] text-[#9CA3AF] hover:text-red-300">
          <Trash2 className="size-3" /> 自動保存データを削除
        </button>
      </section>
    </main>
  );
}
