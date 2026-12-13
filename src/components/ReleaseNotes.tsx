import { BookOpen, ChevronDown, ExternalLink, Github, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { releases } from '../lib/releaseNotes';

const [currentRelease] = releases;

export function ReleaseNotes() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [release, setRelease] = useState(currentRelease);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        title={`Slack Shark ${currentRelease.tag} のリリースノートを開く`}
        aria-label={`バージョン ${currentRelease.tag} のリリースノートを開く`}
        className="header-version inline-flex min-h-6 items-center whitespace-nowrap rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#9CA3AF] transition hover:border-[#414754] hover:text-[#E5E7EB]"
        onClick={() => dialog.current?.showModal()}
      >
        {currentRelease.tag}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="release-title"
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden rounded-[6px] border border-[#343A45] bg-[#141619] text-[#E5E7EB] shadow-2xl backdrop:bg-black/70 open:flex"
        onClose={() => setRelease(currentRelease)}
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        onKeyDown={event => event.stopPropagation()}
        onPaste={event => event.stopPropagation()}
        onDrop={event => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="shrink-0 border-b border-[#2D313A] px-4 py-3 sm:px-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="release-title" className="flex items-center gap-2 text-base font-semibold text-white">
              <BookOpen aria-hidden className="size-4 text-[#93C5FD]" />
              リリースノート
            </h2>
            <button
              type="button"
              aria-label="リリースノートを閉じる"
              onClick={() => dialog.current?.close()}
              className="inline-flex size-8 items-center justify-center rounded-[3px] text-[#9CA3AF] hover:bg-[#23272E] hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <div className="relative">
              <select
                aria-label="リリースのバージョン"
                className="h-8 cursor-pointer appearance-none rounded-[3px] border border-[#343A45] bg-[#1C1F24] pr-8 pl-2.5 font-mono text-xs text-[#F3F4F6] hover:bg-[#23272E]"
                value={release.tag}
                onChange={event => setRelease(releases[event.target.selectedIndex])}
              >
                {releases.map(({ tag }) => <option key={tag}>{tag}</option>)}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none absolute top-2 right-2 size-4 text-[#9CA3AF]" />
            </div>
            <span className="text-xs text-[#9CA3AF]">{release.date}</span>
          </div>
        </div>
        <div
          key={release.tag}
          role="region"
          aria-label={`${release.tag} の変更内容`}
          tabIndex={0}
          className="space-y-5 overflow-y-auto overscroll-contain px-4 py-5 text-[13px] leading-relaxed outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-[#60A5FA] sm:px-5"
        >
          {release.sections.length === 0 && (
            <p>このバージョンの日本語訳はまだありません。GitHub で英語の原文をご覧ください。</p>
          )}
          {release.sections.map(({ title, items }) => (
            <section key={title}>
              <h3 className="mb-2 font-semibold text-[#93C5FD]">{title}</h3>
              <ul className="list-disc space-y-2 pl-5 marker:text-[#9CA3AF]">
                {items.map(item => <li key={item}>{item}</li>)}
              </ul>
            </section>
          ))}
        </div>
        <div className="shrink-0 border-t border-[#2D313A] bg-[#171A1F] px-4 py-2 sm:px-5">
          <a
            href={release.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-2 text-xs font-medium text-[#93C5FD] hover:underline"
          >
            <Github aria-hidden className="size-4" />
            {release.linkText}（GitHub）
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        </div>
      </dialog>
    </>
  );
}
