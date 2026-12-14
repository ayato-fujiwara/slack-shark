import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FolderOpen,
  HelpCircle,
  Package,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProjectControls } from '../hooks/useProjectRecovery';
import { ProjectMenu } from './ProjectControls';
import { ReleaseNotes } from './ReleaseNotes';
import { SharkLogo } from './SharkLogo';
import { normalizeSlackShortcode } from '../lib/animations/registry';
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
  onChangeTab: (tab: StudioTab) => void;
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
  onDownloadZipPack: () => void;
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
  onChangeTab,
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
  onDownloadZipPack,
}: TopBarProps) {
  const { headerRef, compact, setCompact, reservedSpace } = useMobileHeader();
  const [copiedName, setCopiedName] = useState(false);
  const [sampleMenuOpen, setSampleMenuOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const sampleMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

  const handleCopyShortcode = async () => {
    const code = normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      /* fallback below */
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedName(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedName(false), 1800);
    }
  };

  return (
    <header
      ref={headerRef}
      data-compact={compact}
      style={compact ? { height: COMPACT_HEIGHT, marginBottom: reservedSpace } : undefined}
      className="studio-header flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b border-[#26292E] bg-[#141619] px-3 py-1.5 xl:h-11 xl:flex-nowrap xl:py-0"
    >
      {/* Group 1: Brand & File Controls */}
      <div className="order-1 contents shrink-0 items-center gap-2 md:flex">
        <div className="header-brand flex shrink-0 items-center gap-1.5">
          <SharkLogo />
          <span hidden={compact} className="hidden whitespace-nowrap text-[11px] font-bold tracking-[0.08em] text-[#F3F4F6] uppercase sm:inline">
            Slack Shark
          </span>
          {!compact && <ReleaseNotes />}
        </div>

        <div className="hidden h-4 w-px shrink-0 bg-[#26292E] md:block" />

        <div className="header-files flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onPickNewFile}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#E5E7EB] transition hover:border-[#414754] hover:bg-[#23272E]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
            開く…
          </button>
          {!compact && <ProjectMenu recovery={recovery} hasMedia={!!media} onOpen={onPickProject} />}
          <div ref={sampleMenuRef} hidden={compact} className="shrink-0 md:relative">
            <button
              type="button"
              onClick={() => setSampleMenuOpen((v) => !v)}
              aria-expanded={sampleMenuOpen}
              aria-haspopup="menu"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E]"
            >
              <img
                src={SAMPLE_SHARK_THUMB_URL}
                alt=""
                className="h-4 w-4 shrink-0 object-contain max-[390px]:hidden"
              />
              <span>サンプル</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
            </button>

            {sampleMenuOpen && (
              <div
                role="menu"
                className="absolute top-full right-0 z-40 mt-1 w-48 rounded-[2px] border border-[#2D313A] bg-[#171A1F] p-1 shadow-xl md:right-auto md:left-0"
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
                    className="flex w-full items-center gap-2 rounded-[2px] px-2 py-1.5 text-left transition hover:bg-[#23272E]"
                  >
                    <div
                      className={`h-7 w-7 shrink-0 border border-[#26292E] ${
                        preset.isTransparent
                          ? 'checker-dark flex items-center justify-center p-0.5'
                          : 'overflow-hidden bg-[#0D0E10]'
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
                      <div className="truncate text-[11px] font-semibold text-[#F3F4F6]">
                        {preset.title}
                      </div>
                      <div className="truncate font-mono text-[9.5px] text-[#9CA3AF]">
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
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-[#2D313A] bg-[#1C1F24] text-[#9CA3AF] transition hover:border-[#414754] hover:bg-[#23272E] hover:text-white"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>

        {media && (
          <div className="hidden min-w-0 items-center gap-2 font-mono text-[11px] text-[#9CA3AF] min-[1600px]:flex">
            <span className="h-3.5 w-px bg-[#26292E]" />
            <span className="max-w-[160px] truncate text-[#D1D5DB]">
              {media.fileName}
            </span>
            <span className="whitespace-nowrap tabular-nums text-[#9CA3AF]">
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
        className="header-toggle inline-flex size-8 items-center justify-center rounded-[2px] border border-[#2D313A] bg-[#1C1F24] text-[#D1D5DB] hover:bg-[#23272E] md:hidden"
      >
        <ChevronDown className={`size-4 ${compact ? '' : 'rotate-180'}`} />
      </button>

      {media ? (
        <>
          {/* Primary export actions */}
          <div
            data-tour="export-actions"
            className="header-exports order-2 flex shrink-0 items-center gap-1 xl:order-4"
          >
            {!compact && !isStatic && (
              <button
                type="button"
                onClick={onDownloadPng}
                disabled={exportBlocked || !canSavePng}
                title={blockedTitle ?? '静止画PNGとして保存'}
                className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
              >
                PNG
              </button>
            )}
            <button
              type="button"
              hidden={compact}
              onClick={onDownloadZipPack}
              aria-busy={Boolean(zipProgress)}
              disabled={exportBlocked || !canSavePng}
              title={blockedTitle ?? '静止画＋定番6種のGIFをZIPで一括保存'}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
            >
              <Package className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
              {zipProgress
                ? `ZIP ${zipProgress.current}/${zipProgress.total}…`
                : isExportingZip
                  ? 'ZIP…'
                  : 'ZIP'}
            </button>
            <button
              type="button"
              onClick={onDownloadPrimary}
              disabled={exportBlocked || !underLimit}
              title={blockedTitle ?? problem ?? undefined}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white transition hover:bg-[#3B82F6] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              {isStatic ? 'PNG保存' : 'GIF保存'}
            </button>
          </div>

          {/* Tablet divider */}
          <div className="order-3 hidden h-px w-full bg-[#22252B] md:block xl:hidden" />

          <div className="header-navigation contents">
            {/* View switcher */}
            <div className="header-views order-4 flex shrink-0 items-center rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5 xl:order-2 xl:mx-auto" hidden={compact}>
              <button
                type="button"
                onClick={() => onChangeTab('editor')}
                className={`h-6 whitespace-nowrap rounded-[2px] px-2.5 text-[11px] font-semibold transition ${
                  activeTab === 'editor'
                    ? 'bg-[#23272F] text-[#F9FAFB]'
                    : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                }`}
              >
                エディタ
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('speed-compare')}
                className={`h-6 whitespace-nowrap rounded-[2px] px-2.5 text-[11px] font-semibold transition ${
                  activeTab === 'speed-compare'
                    ? 'bg-[#23272F] text-[#F9FAFB]'
                    : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                }`}
              >
                速度比較 (6段階)
              </button>
            </div>

            {/* Emoji name and output size */}
            <div className="header-info order-5 flex min-w-0 items-center gap-2 xl:order-3">
              <div
                hidden={compact}
                className={`hidden h-7 min-w-0 items-center rounded-[2px] border bg-[#0D0E10] px-2 font-mono text-[11px] focus-within:ring-2 focus-within:ring-[#60A5FA] sm:inline-flex ${
                  isCustomEmojiName ? 'border-[#3B82F6]/70' : 'border-[#2A2E37]'
                }`}
              >
                <span className="text-[#9CA3AF]">:</span>
                <input
                  type="text"
                  aria-label="Slack絵文字名"
                  value={settings.emojiName}
                  placeholder={autoEmojiName}
                  onChange={(e) => onChangeEmojiName(e.target.value)}
                  onBlur={() => {
                    if (!settings.emojiName.trim()) {
                      onResetEmojiName();
                    }
                  }}
                  className="w-40 min-w-0 bg-transparent px-1 font-mono text-[11px] font-medium text-[#F3F4F6] placeholder-[#4B5563] focus:outline-none md:w-48 xl:w-44 2xl:w-56"
                />
                <span className="text-[#9CA3AF]">:</span>
                {isCustomEmojiName && (
                  <button
                    type="button"
                    onClick={onResetEmojiName}
                    title={`パラメータ連動の自動命名に戻す (:${autoEmojiName}:)`}
                    aria-label="自動命名に戻す"
                    className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[#60A5FA] transition hover:bg-[#1E2532] hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyShortcode}
                  title="Slack登録用の絵文字名をコピー（:なし）"
                  aria-label="絵文字名をコピー"
                  className={`ml-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] transition ${
                    copiedName
                      ? 'text-[#10B981]'
                      : 'text-[#9CA3AF] hover:bg-[#1E2532] hover:text-white'
                  }`}
                >
                  {copiedName ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>

              <div
                className={`flex items-center gap-1.5 ${
                  compact
                    ? 'min-w-0 max-w-full'
                    : 'shrink-0 sm:border-l sm:border-[#26292E] sm:pl-2'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-[1px] ${
                    cropEditMode || isEncoding
                      ? 'bg-[#3B82F6]'
                      : underLimit
                        ? 'bg-[#10B981]'
                        : 'bg-[#EF4444]'
                  }`}
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div
                    role="status"
                    title={problem ?? undefined}
                    className={`${compact ? 'truncate ' : ''}whitespace-nowrap font-mono text-[10px] leading-none tabular-nums text-[#D1D5DB]`}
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
                              : compact || isStatic || !gifResult
                                ? `${activeKB} / 128 KB`
                                : `${activeKB} / 128 KB · ${gifResult.frameCount}f`}
                  </div>
                  <div className={compact ? 'h-[3px] w-full min-w-12 max-w-16 bg-[#26292E]' : 'h-[3px] w-16 bg-[#26292E]'}>
                    <div
                      className={`h-full transition-all duration-150 ${
                        underLimit
                          ? ratioPct > 85
                            ? 'bg-[#F59E0B]'
                            : 'bg-[#10B981]'
                          : 'bg-[#EF4444]'
                      }`}
                      style={{ width: `${ratioPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="header-limit order-2 whitespace-nowrap font-mono text-[10px] tracking-wide text-[#9CA3AF]">
          128×128 PX · &lt;128 KB
        </div>
      )}
    </header>
  );
}
