import { EmojiNameField } from './EmojiNameField';
import {
  ArrowLeft,
  ChevronDown,
  Download,
  Ellipsis,
  FolderOpen,
  HelpCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useDismiss } from '../hooks/useDismiss';
import { usePngCopy } from './PngCopyButton';
import type { ProjectControls } from '../hooks/useProjectRecovery';
import { ProjectMenu } from './ProjectControls';
import { ReleaseNotes } from './ReleaseNotes';
import { SharkLogo } from './SharkLogo';
import {
  SAMPLE_PRESETS,
  SAMPLE_SHARK_THUMB_URL,
  type SampleId,
} from '../lib/loaders/sampleLoader';
import { SLACK_EMOJI_MAX_BYTES } from '../lib/export/gifVerifier';
import { outputProblem } from '../lib/export/outputCheck';
import type {
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  StudioTab,
} from '../types/emoji';

const COMPACT_HEIGHT = 48;

function useMobileHeader() {
  const headerRef = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  const [reservedSpace, setReservedSpace] = useState(0);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const mobile = window.matchMedia('(width < 48rem)');
    let pastHeader = false;

    // Only switch at the boundary. A manual toggle stays in effect while editing.
    const onScroll = () => {
      // A small buffer prevents repeated toggles during a slow scroll.
      const past = mobile.matches && window.scrollY >= (pastHeader ? 84 : 96);
      if (past === pastHeader || header.parentElement?.inert) return;
      pastHeader = past;
      // Keep the document height stable when the sticky header folds away.
      setReservedSpace(past ? Math.max(0, header.offsetHeight - COMPACT_HEIGHT) : 0);
      setCompact(past);
    };
    const onBreakpointChange = () => {
      pastHeader = false;
      setCompact(false);
      setReservedSpace(0);
      onScroll();
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    mobile.addEventListener('change', onBreakpointChange);
    return () => {
      window.removeEventListener('scroll', onScroll);
      mobile.removeEventListener('change', onBreakpointChange);
    };
  }, []);

  return { headerRef, compact, setCompact, reservedSpace };
}

function moveInMenu(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
  const next = items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1);
  items[(next + items.length) % items.length]?.focus();
}

function SaveItem({ title, note, disabled, autoFocus, onSelect }: {
  title: string;
  note: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={onSelect}
      className="block w-full rounded-xs px-2 py-1.5 text-left transition hover:bg-hover focus-visible:bg-hover disabled:opacity-40"
    >
      <span className="block text-xs font-semibold text-ink">{title}</span>
      <span className="block text-xs leading-snug text-ink-muted">{note}</span>
    </button>
  );
}

interface TopBarProps {
  recovery: ProjectControls;
  onPickProject: () => void;
  media: LoadedMedia | null;
  settings: EditorSettings;
  autoEmojiName: string;
  isCustomEmojiName: boolean;
  activeTab: StudioTab;
  cropEditMode?: boolean;
  isSourceEmpty?: boolean;
  encodeError?: string | null;
  zipProgress?: { current: number; total: number } | null;
  copyDisabled: boolean;
  onBackToEditor: () => void;
  onOpenSpeedCompare: () => void;
  onOpenPack: () => void;
  onOpenTiles: () => void;
  onPickNewFile: () => void;
  onLoadSample: (id: SampleId) => void;
  onOpenHelp: () => void;
  onChangeEmojiName: (value: string) => void;
  onResetEmojiName: () => void;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
  isEncoding: boolean;
  processing: boolean;
  isExportingZip: boolean;
  onDownloadPrimary: () => void;
  onDownloadPng: () => void;
  onDownloadStarterZip: () => void;
}

export function TopBar({
  recovery,
  onPickProject,
  media,
  settings,
  autoEmojiName,
  isCustomEmojiName,
  activeTab,
  cropEditMode = false,
  isSourceEmpty = false,
  encodeError = null,
  zipProgress = null,
  copyDisabled,
  onBackToEditor,
  onOpenSpeedCompare,
  onOpenPack,
  onOpenTiles,
  onPickNewFile,
  onLoadSample,
  onOpenHelp,
  onChangeEmojiName,
  onResetEmojiName,
  gifResult,
  pngResult,
  isEncoding,
  processing,
  isExportingZip,
  onDownloadPrimary,
  onDownloadPng,
  onDownloadStarterZip,
}: TopBarProps) {
  const { headerRef, compact, setCompact, reservedSpace } = useMobileHeader();
  const [sampleMenuOpen, setSampleMenuOpen] = useState(false);
  const sampleMenuRef = useRef<HTMLDivElement | null>(null);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const saveMenuRef = useRef<HTMLDivElement | null>(null);
  const closeSaveMenu = useCallback(() => setSaveMenuOpen(false), []);
  // A double-click on a menu item must not reach the controls underneath once the menu is gone.
  const [clickGuard, setClickGuard] = useState(false);
  useEffect(() => {
    if (!clickGuard) return;
    const timer = window.setTimeout(() => setClickGuard(false), 400);
    return () => window.clearTimeout(timer);
  }, [clickGuard]);
  const pick = (action: () => void) => () => {
    setSaveMenuOpen(false);
    setClickGuard(true);
    action();
  };
  useDismiss(saveMenuRef, saveMenuOpen, closeSaveMenu);
  const pngCopy = usePngCopy(pngResult, copyDisabled);

  useEffect(() => {
    if (!sampleMenuOpen) return;
    if (compact) {
      setSampleMenuOpen(false);
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (
        sampleMenuRef.current &&
        !sampleMenuRef.current.contains(e.target as Node)
      ) {
        setSampleMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSampleMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sampleMenuOpen, compact]);

  const isStatic = settings.animation === 'static';
  const activeOutput = isStatic ? pngResult : gifResult;
  const hasEmptyOutput = isSourceEmpty || activeOutput?.hasVisibleContent === false;
  const activeBytes = activeOutput?.bytes.length ?? 0;
  const activeKB = (activeBytes / 1024).toFixed(1);
  const ratioPct = Math.min(
    100,
    Math.round((activeBytes / SLACK_EMOJI_MAX_BYTES) * 100),
  );
  const canSavePng = pngResult !== null && !outputProblem(pngResult);
  const problem = activeOutput && outputProblem(activeOutput);
  const underLimit = activeOutput !== null && !problem;
  const exportBlocked =
    cropEditMode || isEncoding || isExportingZip || processing || Boolean(encodeError) || isSourceEmpty;
  const blockedTitle = cropEditMode
    ? 'トリミングを確定またはキャンセルしてから保存してください'
    : isSourceEmpty
      ? '可視ピクセルが空のため保存できません'
      : encodeError
        ? 'エンコードエラーを解消してから保存してください'
        : undefined;

  return (
    <header
      ref={headerRef}
      data-compact={compact}
      style={compact ? { height: COMPACT_HEIGHT, marginBottom: reservedSpace } : undefined}
      className="studio-header flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b border-line bg-panel px-3 py-1.5 xl:h-11 xl:flex-nowrap xl:py-0"
    >
      {/* Group 1: Brand & File Controls */}
      <div className="order-1 contents shrink-0 items-center gap-2 md:flex">
        <div className="header-brand flex shrink-0 items-center gap-1.5">
          <SharkLogo />
          <span hidden={compact} className="hidden whitespace-nowrap text-xs font-bold tracking-[0.08em] text-ink uppercase sm:inline">
            Slack Shark
          </span>
          {!compact && <ReleaseNotes />}
        </div>

        <div className="hidden h-4 w-px shrink-0 bg-line md:block" />

        <div className="header-files flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onPickNewFile}
            aria-label="開く…"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink transition hover:border-edge-strong hover:bg-hover"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            <span className="header-open-label">開く…</span>
          </button>
          {!compact && <ProjectMenu recovery={recovery} hasMedia={!!media} onOpen={onPickProject} />}
          <div ref={sampleMenuRef} hidden={compact} className="shrink-0 md:relative">
            <button
              type="button"
              onClick={() => setSampleMenuOpen((v) => !v)}
              aria-expanded={sampleMenuOpen}
              aria-haspopup="menu"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover"
            >
              <img
                src={SAMPLE_SHARK_THUMB_URL}
                alt=""
                className="h-4 w-4 shrink-0 object-contain max-[390px]:hidden"
              />
              <span>サンプル</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-ink-muted" />
            </button>

            {sampleMenuOpen && (
              <div
                role="menu"
                className="absolute top-full right-0 z-40 mt-1 w-48 rounded-xs border border-edge bg-panel p-1 shadow-xl md:right-auto md:left-0"
              >
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSampleMenuOpen(false);
                      onLoadSample(preset.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-xs px-2 py-1.5 text-left transition hover:bg-hover"
                  >
                    <div
                      className={`h-7 w-7 shrink-0 border border-line ${
                        preset.isTransparent
                          ? 'checker-dark flex items-center justify-center p-0.5'
                          : 'overflow-hidden bg-canvas'
                      }`}
                    >
                      <img
                        src={preset.thumbUrl}
                        alt=""
                        className={`h-full w-full ${
                          preset.isTransparent ? 'object-contain' : 'object-cover'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-ink">
                        {preset.title}
                      </div>
                      <div className="truncate font-mono text-xs text-ink-muted">
                        {preset.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            hidden={compact}
            onClick={onOpenHelp}
            data-tour-trigger="true"
            title="チュートリアルを表示"
            aria-label="チュートリアルを表示"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-edge bg-raised text-ink-muted transition hover:border-edge-strong hover:bg-hover hover:text-white"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>

        {media && (
          <div className="hidden min-w-0 items-center gap-2 font-mono text-xs text-ink-muted min-[1600px]:flex">
            <span className="h-3.5 w-px bg-line" />
            <span className="max-w-[160px] truncate text-ink-soft">
              {media.fileName}
            </span>
            <span className="whitespace-nowrap tabular-nums text-ink-muted">
              {settings.cropRect
                ? `${settings.cropRect.width}×${settings.cropRect.height} (元 ${media.width}×${media.height})`
                : `${media.width}×${media.height}`}{' '}
              · {media.format.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      <button
        type="button"
        aria-expanded={!compact}
        aria-label={compact ? 'ヘッダーを展開' : 'ヘッダーを折りたたむ'}
        onClick={() => setCompact(value => !value)}
        className="header-toggle inline-flex size-8 items-center justify-center rounded-xs border border-edge bg-raised text-ink-soft hover:bg-hover md:hidden"
      >
        <ChevronDown className={`size-4 ${compact ? '' : 'rotate-180'}`} />
      </button>

      {media ? (
        <>
          <div className="header-navigation contents">
            {/* Emoji name and output size. First in the DOM so Tab follows the wide layout: name, size, save. */}
            <div className="header-info order-5 flex min-w-0 items-center gap-2 xl:order-3 xl:ml-auto">
              {!compact && <EmojiNameField settings={settings} autoName={autoEmojiName} custom={isCustomEmojiName}
                previousNames={recovery.recent.map(entry => entry.name)}
                onChange={onChangeEmojiName} onReset={onResetEmojiName} />}

              <div
                className={`flex items-center gap-1.5 ${
                  compact
                    ? 'min-w-0 max-w-full'
                    : 'shrink-0 sm:border-l sm:border-line sm:pl-2'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-xs ${
                    cropEditMode || isEncoding
                      ? 'bg-primary-bright'
                      : underLimit
                        ? 'bg-success'
                        : 'bg-danger'
                  }`}
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div
                    role="status"
                    title={problem ?? undefined}
                    className={`${compact ? 'truncate ' : ''}whitespace-nowrap font-mono text-xs leading-none tabular-nums text-ink-soft`}
                  >
                    {cropEditMode
                      ? 'トリミング中…'
                      : isEncoding
                        ? '計算中…'
                        : encodeError
                          ? '生成エラー'
                          : hasEmptyOutput
                            ? '出力が空'
                            : !underLimit && activeBytes
                              ? compact
                                ? `${activeKB}KB · 超過`
                                : `${activeKB} KB · 保存不可`
                              : compact
                                ? `${activeKB}/128KB`
                                : isStatic || !gifResult
                                ? `${activeKB} / 128 KB`
                                : `${activeKB} / 128 KB · ${gifResult.frameCount}コマ`}
                  </div>
                  <div className={compact ? 'h-[3px] w-full min-w-12 max-w-16 bg-line' : 'h-[3px] w-16 bg-line'}>
                    <div
                      className={`h-full transition-all duration-150 ${
                        underLimit
                          ? ratioPct > 85
                            ? 'bg-warning-ink'
                            : 'bg-success'
                          : 'bg-danger'
                      }`}
                      style={{ width: `${ratioPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
          {/* Save: one primary button, everything else in a single menu */}
          <div
            ref={saveMenuRef}
            data-tour="export-actions"
            className="header-exports relative order-2 flex shrink-0 items-center gap-1 xl:order-4"
          >
            {activeTab === 'speed-compare' ? (
              <button
                type="button"
                onClick={onBackToEditor}
                className="header-primary inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-xs border border-edge bg-raised px-2.5 text-xs font-semibold text-ink transition hover:border-edge-strong hover:bg-hover"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                エディタに戻る
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onDownloadPrimary}
                  disabled={exportBlocked || !underLimit}
                  title={blockedTitle ?? problem ?? undefined}
                  className="header-primary inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-xs bg-primary px-2.5 text-xs font-semibold text-white transition hover:bg-primary-bright disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  {isStatic ? 'PNG保存' : 'GIF保存'}
                </button>
                <button
                  type="button"
                  aria-label={compact ? 'ほかの保存' : undefined}
                  aria-haspopup="menu"
                  aria-expanded={saveMenuOpen}
                  aria-busy={Boolean(zipProgress)}
                  disabled={exportBlocked || !canSavePng}
                  title={blockedTitle ?? 'PNG、コピー、絵文字パック、定番7点、連結タイル、速度別'}
                  onClick={() => setSaveMenuOpen(open => !open)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-xs border border-edge bg-raised px-2 text-xs font-medium text-ink-soft transition hover:border-edge-strong hover:bg-hover disabled:opacity-40"
                >
                  {compact ? <Ellipsis className="size-4 shrink-0" /> : <>
                    {zipProgress
                      ? `ZIP ${zipProgress.current}/${zipProgress.total}…`
                      : isExportingZip
                        ? 'ZIP…'
                        : 'ほかの保存'}
                    <ChevronDown className="h-3 w-3 shrink-0 text-ink-muted" />
                  </>}
                </button>
                {saveMenuOpen && (
                  <div
                    role="menu"
                    aria-label="ほかの保存"
                    onKeyDown={moveInMenu}
                    className={`absolute top-full right-0 z-50 mt-1 w-64 max-w-[calc(100vw-6rem)] rounded-sm border border-edge bg-panel p-1 text-left shadow-xl ${compact ? '' : 'max-md:right-auto max-md:left-0'}`}
                  >
                    {!isStatic && (
                      <SaveItem autoFocus title="PNGで保存" note="動きのない静止画"
                        onSelect={pick(onDownloadPng)} />
                    )}
                    <SaveItem autoFocus={isStatic} title="PNGをコピー" note="保存せずにそのまま貼り付け"
                      disabled={!pngCopy.canCopy}
                      onSelect={pick(() => void pngCopy.copy())} />
                    <div className="mt-1 border-t border-line px-2 pt-2 pb-1 text-xs font-bold text-ink-muted">
                      まとめて保存（ZIP）
                    </div>
                    <SaveItem title="絵文字パックを編集" note="好きな動きを選び、名前と周期を個別に設定"
                      onSelect={pick(onOpenPack)} />
                    <SaveItem title="定番7点を保存" note="静止画、回転、浮遊、バウンス、うなずき、シェイク、パーティ"
                      onSelect={pick(onDownloadStarterZip)} />
                    <SaveItem title="連結タイル" note="横長バナーや大きな絵文字を分割"
                      onSelect={pick(onOpenTiles)} />
                    <SaveItem title="速度別に保存" note="6段階の速さを見比べて選ぶ"
                      onSelect={pick(onOpenSpeedCompare)} />
                  </div>
                )}
              </>
            )}
            {clickGuard && <div aria-hidden className="fixed inset-0 z-50" />}
            {pngCopy.message && (
              <span role="status" className="pointer-events-none fixed inset-x-4 bottom-20 z-50 mx-auto w-fit rounded-sm border border-edge-strong bg-panel p-2 text-xs text-white shadow-xl">
                {pngCopy.message}
              </span>
            )}
          </div>

          {/* Tablet divider */}
          <div className="order-3 hidden h-px w-full bg-hover md:block xl:hidden" />

        </>
      ) : (
        <div className="header-limit order-2 whitespace-nowrap font-mono text-xs tracking-wide text-ink-muted">
          128×128px · 128KB未満
        </div>
      )}
    </header>
  );
}
