import { ArrowRight, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { MOTION_PRESETS } from '../lib/animations/registry';
import { SAMPLE_SHARK_THUMB_URL } from '../lib/loaders/sampleLoader';

export const ONBOARDING_SEEN_KEY = 'slack-shark:onboarding-v1';

export type OnboardingPhase =
  | 'closed'
  | 'welcome'
  | 'pending-sample'
  | 'spotlight';

type PlacementSide = 'right' | 'bottom' | 'left' | 'top';

interface TourStep {
  selector: string;
  preferredSide: PlacementSide;
  title: string;
  desc: string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    selector: '[data-tour="motion-dock"]',
    preferredSide: 'right',
    title: '動きを選ぶ',
    desc: `静止画と${MOTION_PRESETS.length}種類のアニメーションから選べます。`,
  },
  {
    selector: '[data-tour="canvas-tools"]',
    preferredSide: 'bottom',
    title: 'トリミング・表示',
    desc: '使う範囲のトリミングはここから。「表示」で黒/白背景や保存結果を確認できます。',
  },
  {
    selector: '[data-tour="inspector-dock"]',
    preferredSide: 'left',
    title: '速さ・AI透過・白フチ',
    desc: 'モーションの周期や文字を調整できます。画像は背景を消したり、フチドリを付けたりできます。',
  },
  {
    selector: '[data-tour="export-actions"]',
    preferredSide: 'bottom',
    title: 'Slack用に保存',
    desc: 'PNGやGIFは128KB未満に自動調整します。「ほかの保存」から絵文字パックや連結タイルも選べます。',
  },
];

interface HoleRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface OnboardingTourProps {
  textOnly?: boolean;
  phase: OnboardingPhase;
  stepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onStartSampleTour: () => void;
  onClose: () => void;
}

function computeCardPosition(
  hole: HoleRect,
  preferredSide: PlacementSide,
  cardW: number,
  cardH: number,
  vw: number,
  vh: number,
): { left: number; top: number } {
  const gap = 12;
  const margin = 12;

  const order: PlacementSide[] = [
    preferredSide,
    ...(
      ['bottom', 'top', 'right', 'left'] as const
    ).filter((s) => s !== preferredSide),
  ];

  const fitsSide = (side: PlacementSide): boolean => {
    if (side === 'right') {
      return hole.right + gap + cardW + margin <= vw;
    }
    if (side === 'left') {
      return hole.left - gap - cardW >= margin;
    }
    if (side === 'bottom') {
      return hole.bottom + gap + cardH + margin <= vh;
    }
    return hole.top - gap - cardH >= margin;
  };

  const clampX = (x: number) =>
    Math.max(margin, Math.min(vw - cardW - margin, x));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(vh - cardH - margin, y));

  const chosen = order.find(fitsSide);
  if (!chosen) {
    return {
      left: clampX(12),
      top: clampY(vh - cardH - 16),
    };
  }

  if (chosen === 'right') {
    return {
      left: clampX(hole.right + gap),
      top: clampY(hole.top + Math.min(24, hole.height * 0.25)),
    };
  }
  if (chosen === 'left') {
    return {
      left: clampX(hole.left - gap - cardW),
      top: clampY(hole.top + Math.min(24, hole.height * 0.25)),
    };
  }
  if (chosen === 'bottom') {
    const centerAligned = hole.left + hole.width / 2 - cardW / 2;
    return {
      left: clampX(centerAligned),
      top: clampY(hole.bottom + gap),
    };
  }
  const centerAligned = hole.left + hole.width / 2 - cardW / 2;
  return {
    left: clampX(centerAligned),
    top: clampY(hole.top - gap - cardH),
  };
}

export function OnboardingTour({
  textOnly,
  phase,
  stepIndex,
  onStepChange,
  onStartSampleTour,
  onClose,
}: OnboardingTourProps) {
  const safeIdx = Math.max(0, Math.min(TOUR_STEPS.length - 1, stepIndex));
  const step = TOUR_STEPS[safeIdx];
  const activeStep = textOnly && safeIdx === 1
    ? { ...step, title: '文字を編集', desc: '「文字を編集」で入力欄に移動できます。「表示」で背景を切り替えて読みやすさを確認しましょう。' }
    : textOnly && safeIdx === 2
      ? { ...step, selector: '#stamp-settings', title: '文字のデザイン', desc: '書体や文字色を選び、グラデーションや二重フチを追加できます。' }
      : step;

  const welcomeDialogRef = useRef<HTMLDivElement | null>(null);
  const startBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const [hole, setHole] = useState<HoleRect | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [cardSize, setCardSize] = useState({ w: 264, h: 136 });

  useLayoutEffect(() => {
    if (phase === 'welcome') {
      wasOpenRef.current = true;
      startBtnRef.current?.focus();
    } else if (phase === 'spotlight') {
      wasOpenRef.current = true;
      nextBtnRef.current?.focus({ preventScroll: true });
    } else if (phase === 'closed' && wasOpenRef.current) {
      // The original button can lose focus when its parent becomes inert.
      wasOpenRef.current = false;
      document.querySelector<HTMLElement>('[data-tour-trigger]')?.focus();
    }
  }, [phase, safeIdx]);

  useLayoutEffect(() => {
    if (phase !== 'spotlight' || !window.matchMedia('(width < 64rem)').matches) return;
    const top = window.scrollY;
    return () => window.scrollTo({ top, behavior: 'instant' });
  }, [phase]);

  const measureTarget = useCallback(() => {
    if (phase !== 'spotlight') {
      setHole(null);
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ w: vw, h: vh });

    const el = document.querySelector<HTMLElement>(activeStep.selector);
    if (!el) {
      setHole(null);
      return;
    }

    const r = el.getBoundingClientRect();
    const pad = 4;
    const left = Math.max(0, Math.round(r.left - pad));
    const top = Math.max(0, Math.round(r.top - pad));
    const right = Math.min(vw, Math.round(r.right + pad));
    const bottom = Math.min(vh, Math.round(r.bottom + pad));
    setHole({
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    });
  }, [phase, activeStep.selector]);

  useLayoutEffect(() => {
    if (phase !== 'spotlight') return;
    const el = document.querySelector<HTMLElement>(activeStep.selector);
    if (el && window.matchMedia('(width < 64rem)').matches) {
      // A target can be inside the viewport but underneath the sticky header.
      if (el.closest('header')) window.scrollTo({ top: 0, behavior: 'instant' });
      else el.scrollIntoView({ behavior: 'instant', block: 'start' });
    } else if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
    measureTarget();

    const rafId = requestAnimationFrame(measureTarget);
    const settleTimer = window.setTimeout(measureTarget, 220);

    const onUpdate = () => measureTarget();
    window.addEventListener('resize', onUpdate);
    window.addEventListener('scroll', onUpdate, true);

    let observer: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onUpdate);
      observer.observe(el);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener('resize', onUpdate);
      window.removeEventListener('scroll', onUpdate, true);
      observer?.disconnect();
    };
  }, [phase, activeStep.selector, measureTarget]);

  useLayoutEffect(() => {
    if (phase !== 'spotlight' || !cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
          ? prev
          : { w: r.width, h: r.height },
      );
    }
  }, [phase, safeIdx, hole]);

  useEffect(() => {
    if (phase !== 'welcome' && phase !== 'spotlight') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Tab') {
        const container =
          phase === 'welcome' ? welcomeDialogRef.current : cardRef.current;
        if (container) {
          const focusables = Array.from(
            container.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          );
          if (focusables.length > 0) {
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            const active = document.activeElement as HTMLElement | null;
            if (e.shiftKey) {
              if (!active || !container.contains(active) || active === first) {
                e.preventDefault();
                last.focus();
              }
            } else if (!active || !container.contains(active) || active === last) {
              e.preventDefault();
              first.focus();
            }
          }
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (phase !== 'spotlight') return;

      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, [role="button"]')) {
          return;
        }
        e.preventDefault();
        if (safeIdx >= TOUR_STEPS.length - 1) onClose();
        else onStepChange(safeIdx + 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (safeIdx >= TOUR_STEPS.length - 1) onClose();
        else onStepChange(safeIdx + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (safeIdx > 0) onStepChange(safeIdx - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, safeIdx, onStepChange, onClose]);

  if (phase === 'welcome') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[1px]"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-welcome-title"
      >
        <div
          ref={welcomeDialogRef}
          className="max-h-full w-full max-w-[340px] overflow-y-auto rounded-xs border border-edge bg-panel p-4 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="checker-dark flex h-8 w-8 shrink-0 items-center justify-center rounded-xs border border-line p-0.5">
                <img
                  src={SAMPLE_SHARK_THUMB_URL}
                  alt=""
                  className="h-full w-full object-contain"
                />
              </div>
              <h2
                id="onboarding-welcome-title"
                className="text-xs font-bold text-ink"
              >
                30秒でわかる操作ツアー
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="inline-flex h-6 w-6 items-center justify-center rounded-xs text-ink-muted transition hover:bg-hover hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between gap-1 rounded-xs border border-line bg-canvas px-2.5 py-2 text-xs font-medium text-ink-soft">
            <span>画像を入れる</span>
            <ArrowRight className="h-3 w-3 shrink-0 text-focus" />
            <span>トリミング・透過</span>
            <ArrowRight className="h-3 w-3 shrink-0 text-focus" />
            <span>GIF保存</span>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <button
              ref={startBtnRef}
              type="button"
              onClick={onStartSampleTour}
              className="h-8 w-full rounded-xs bg-primary text-xs font-semibold text-white transition hover:bg-primary-bright"
            >
              サンプル画像でツアーを見る
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-7 w-full rounded-xs text-xs text-ink-muted transition hover:bg-raised hover:text-white"
            >
              スキップして始める
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase !== 'spotlight') {
    return null;
  }

  const cardPos = hole
    ? computeCardPosition(
        hole,
        activeStep.preferredSide,
        cardSize.w,
        cardSize.h,
        viewport.w,
        viewport.h,
      )
    : {
        left: Math.max(12, Math.round((viewport.w - cardSize.w) / 2)),
        top: Math.max(12, viewport.h - cardSize.h - 24),
      };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-step-title"
      aria-describedby="onboarding-step-desc"
    >
      {hole ? (
        <>
          {/* 4-quadrant dim overlay around spotlight cutout */}
          <div
            className="fixed top-0 right-0 left-0 z-50 bg-black/70"
            style={{ height: hole.top }}
            onClick={onClose}
          />
          <div
            className="fixed right-0 bottom-0 left-0 z-50 bg-black/70"
            style={{ top: hole.bottom }}
            onClick={onClose}
          />
          <div
            className="fixed left-0 z-50 bg-black/70"
            style={{
              top: hole.top,
              height: hole.height,
              width: hole.left,
            }}
            onClick={onClose}
          />
          <div
            className="fixed right-0 z-50 bg-black/70"
            style={{
              top: hole.top,
              height: hole.height,
              left: hole.right,
            }}
            onClick={onClose}
          />

          {/* Glowing cutout border */}
          <div
            className="pointer-events-none fixed z-50 rounded-sm border border-primary-bright shadow-[0_0_0_1px_rgba(59,130,246,0.35),0_0_20px_rgba(37,99,235,0.3)] transition-all duration-150"
            style={{
              left: hole.left,
              top: hole.top,
              width: hole.width,
              height: hole.height,
            }}
          />
        </>
      ) : (
        <div
          className="fixed inset-0 z-50 bg-black/70"
          onClick={onClose}
        />
      )}

      {/* Floating Coachmark Card */}
      <div
        ref={cardRef}
        className="fixed z-50 max-h-[calc(100vh-24px)] w-[264px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xs border border-primary-bright/60 bg-panel p-3 shadow-2xl transition-all duration-150"
        style={{ left: cardPos.left, top: cardPos.top }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-focus">
              STEP {safeIdx + 1} / {TOUR_STEPS.length}
            </span>
            <div className="flex items-center gap-1">
              {TOUR_STEPS.map((s, idx) => (
                <span
                  key={s.selector}
                  className={`h-1.5 w-1.5 rounded-xs ${
                    idx === safeIdx ? 'bg-primary-bright' : 'bg-edge'
                  }`}
                />
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ツアーを閉じる"
            className="inline-flex h-5 w-5 items-center justify-center rounded-xs text-ink-muted transition hover:bg-hover hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>

        <div aria-live="polite" aria-atomic="true">
          <h3
            id="onboarding-step-title"
            className="mt-1 text-xs font-bold text-ink"
          >
            {activeStep.title}
          </h3>
          <p id="onboarding-step-desc" className="mt-1 text-xs leading-snug text-ink-muted">
            {activeStep.desc}
          </p>
        </div>

        <div className="mt-3 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              if (safeIdx === 0) onClose();
              else onStepChange(safeIdx - 1);
            }}
            className="h-6 rounded-xs px-2 text-xs text-ink-muted transition hover:bg-raised hover:text-white"
          >
            {safeIdx === 0 ? 'スキップ' : '← 戻る'}
          </button>
          <button
            ref={nextBtnRef}
            type="button"
            onClick={() => {
              if (safeIdx >= TOUR_STEPS.length - 1) onClose();
              else onStepChange(safeIdx + 1);
            }}
            className="h-6 rounded-xs bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary-bright"
          >
            {safeIdx >= TOUR_STEPS.length - 1 ? '完了' : '次へ →'}
          </button>
        </div>
      </div>
    </div>
  );
}
