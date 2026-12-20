import { confirmAction } from '../components/ConfirmDialog';
import { useStampFontEpoch } from './useStampFontEpoch';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  SPEED_PRESETS,
  createDefaultSettings,
  getAnimationMeta,
  normalizeSlackShortcode,
  suggestEmojiName,
} from '../lib/animations/registry';
import { encodeGifBatch, encodeGifPreview, yieldToUiFrame } from '../lib/export/gifBatch';
import { outputProblem } from '../lib/export/outputCheck';
import { exportStaticPng } from '../lib/export/pngExporter';
import { createImageDownloader, createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import {
  loadMediaFile,
  loadSamplePreset,
  type SampleId,
} from '../lib/loaders';
import { captureProject, packMask, PROJECT_EXTENSION, type Project, type RestoredProject } from '../lib/projects/project';
import { DEFAULT_STAMP, hasStamp } from '../lib/animations/stamp';
import { createTextSource } from '../lib/loaders/textSource';
import { useEditorHistory, type EditorStep } from './useEditorHistory';
import { useProjectRecovery } from './useProjectRecovery';
import { runAiSubjectCutout } from '../lib/processing/aiCutout';
import {
  detectDominantCornerColor,
  rgbToHex,
} from '../lib/processing/backgroundRemove';
import {
  copyMaskInPlace,
  createCutoutMask,
  extractSubMaskFromMaster,
  hasOpaqueBackgroundRgba,
  invertCutoutMask,
  resolveEffectiveCropRect,
  restoreMaskSnapshot,
  snapshotManualLayers,
  writeSubMaskToMaster,
  type MaskSnapshot,
} from '../lib/processing/cutoutMask';
import {
  applySourceCropCanvas,
  isFullImageCrop,
  shouldAutoOpenInitialCrop,
} from '../lib/processing/crop';
import {
  getUncroppedBaseCanvas,
  prepareMediaSource,
  type PreparedSource,
  type PreprocessSettings,
} from '../lib/processing/preprocess';
import type {
  AnimationId,
  CropRect,
  CutoutMaskData,
  EditorSettings,
  EmojiPack,
  ExportCompleteInfo,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
  StudioMedia,
  StudioTab,
} from '../types/emoji';

export interface AiCutoutStatus {
  running: boolean;
  label: string;
  pct: number;
  error: string | null;
}

const allSpeeds = SPEED_PRESETS.map(preset => preset.id);
const MAX_UNDO_STEPS = 20;

const ENCODING_SETTING_KEYS: ReadonlyArray<keyof EditorSettings> = [
  'alphaThreshold',
  'dither',
  'maxColors',
  'frameCountMode',
  'manualFrames',
  'autoOptimize128KB',
  'supersample',
];

export function useEmojiStudio() {
  const [media, setMedia] = useState<StudioMedia | null>(null);
  const stampFontEpoch = useStampFontEpoch();
  const [settings, setSettings] = useState<EditorSettings>(() =>
    createDefaultSettings('custom_emoji'),
  );
  const [isCustomEmojiName, setIsCustomEmojiName] = useState(false);
  const [hasCustomDuration, setHasCustomDuration] = useState(false);
  const [pack, setPack] = useState<EmojiPack>({ prefix: '', items: [] });
  const [speedIds, setSpeedIds] = useState(allSpeeds);
  const [originalSpeedIds, setOriginalSpeedIds] = useState(allSpeeds);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('editor');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>('dark');
  const [sourceView, setSourceView] = useState<'live' | 'encoded'>('live');
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [cropEditMode, setCropEditMode] = useState(false);
  const [isInitialCrop, setIsInitialCrop] = useState(false);
  const [maskEditMode, setMaskEditMode] = useState(false);
  const [hasOpaqueBg, setHasOpaqueBg] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cutoutMask, setCutoutMask] = useState<CutoutMaskData | null>(null);
  const [maskRevision, setMaskRevision] = useState(0);
  const [aiCutoutStatus, setAiCutoutStatus] = useState<AiCutoutStatus>({
    running: false,
    label: '',
    pct: 0,
    error: null,
  });

  const masterMaskRef = useRef<CutoutMaskData | null>(null);
  const undoStackRef = useRef<MaskSnapshot[]>([]);
  const redoStackRef = useRef<MaskSnapshot[]>([]);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });

  const [gifResult, setGifResult] = useState<GifExportResult | null>(null);
  const [pngResult, setPngResult] = useState<PngExportResult | null>(null);
  const [isEncoding, setIsEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  const [encodeRetryCount, setEncodeRetryCount] = useState(0);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [downloadImage] = useState(createImageDownloader);
  const [zipProgress, setZipProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [lastExport, setLastExport] = useState<ExportCompleteInfo | null>(null);

  const retryEncoding = useCallback(() => {
    setEncodeRetryCount((c) => c + 1);
  }, []);

  const dismissLastExport = useCallback(() => {
    setLastExport(null);
  }, []);

  const prevGifUrlRef = useRef<string | null>(null);
  const prevPngUrlRef = useRef<string | null>(null);
  const activeDisposeRef = useRef<LoadedMedia['dispose']>(undefined);
  const loadRequestIdRef = useRef(0);
  const aiRequestRef = useRef<AbortController | null>(null);
  const zipLockRef = useRef<AbortController | null>(null);

  // Resolve pending loads against the most recent committed edits, including
  // brush strokes made while a HEIC file or a PDF page is being decoded.
  const edit = useMemo(
    () => ({ media, settings, maskRevision, pack, speedIds, originalSpeedIds }),
    [media, settings, maskRevision, pack, speedIds, originalSpeedIds],
  );
  const currentEditRef = useRef(edit);
  const savedEditRef = useRef(edit);
  const cropDraftDirtyRef = useRef(false);
  const setCropDraftDirty = useCallback((dirty: boolean) => {
    cropDraftDirtyRef.current = dirty;
  }, []);
  useLayoutEffect(() => {
    if (currentEditRef.current.media?.canvas !== media?.canvas) {
      savedEditRef.current = edit;
    }
    currentEditRef.current = edit;
  }, [edit, media]);

  const canReplaceEdits = useCallback(async () => {
    return (!cropDraftDirtyRef.current && currentEditRef.current === savedEditRef.current) ||
      confirmAction({
        title: '編集内容を破棄して切り替えますか？',
        message: '保存していない編集内容は失われます。',
        confirmLabel: '破棄して切り替える',
      });
  }, []);

  // ZIP generation yields between items. Cancel the old pack if the user
  // switches files, starts editing or changes a setting during one of the yields.
  useLayoutEffect(() => {
    setZipError(null);
    return () => zipLockRef.current?.abort();
  }, [edit, cropEditMode, maskEditMode, loadingFile, aiCutoutStatus.running]);

  // Dispose previous underlying format resources (e.g., PDF.js Worker) only when replaced or unmounted
  useEffect(() => {
    const nextDispose = media?.dispose;
    if (activeDisposeRef.current && activeDisposeRef.current !== nextDispose) {
      activeDisposeRef.current();
    }
    activeDisposeRef.current = nextDispose;
  }, [media]);

  useEffect(() => {
    return () => {
      loadRequestIdRef.current++;
      activeDisposeRef.current?.();
      activeDisposeRef.current = undefined;
    };
  }, []);

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const resetMaskState = useCallback(() => {
    aiRequestRef.current?.abort();
    masterMaskRef.current = null;
    setCutoutMask(null);
    setMaskRevision((r) => r + 1);
    setMaskEditMode(false);
    setAiCutoutStatus({ running: false, label: '', pct: 0, error: null });
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryCounts({ undo: 0, redo: 0 });
  }, []);

  const applyNewMedia = useCallback(
    (loaded: StudioMedia, restored?: RestoredProject) => {
      const header = restored?.header;
      const nextSettings = header ? { ...header.settings } : createDefaultSettings(loaded.baseName);
      if (header) {
        nextSettings.emojiName = /[a-z0-9]/i.test(nextSettings.emojiName)
          ? normalizeSlackShortcode(nextSettings.emojiName)
          : suggestEmojiName(loaded.baseName, nextSettings, loaded);
      }
      let openInitialCrop = false;
      if (!header) {
        const ctx = loaded.canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const { width, height } = loaded;
          const data = ctx.getImageData(0, 0, width, height).data;
          const corner = detectDominantCornerColor(data, width, height);
          if (corner) nextSettings.bgColorHex = rgbToHex(corner.r, corner.g, corner.b);
          openInitialCrop = shouldAutoOpenInitialCrop(
            width, height, hasOpaqueBackgroundRgba(data, width, height),
            (loaded.frames?.length ?? 0) > 1,
          );
        }
        if (loaded.textOnly) {
          openInitialCrop = false;
          nextSettings.animation = 'static';
          nextSettings.stamp = { ...DEFAULT_STAMP, text: '了解', size: 100, position: 'center' };
        }
        if ((loaded.frames?.length ?? 0) > 1) nextSettings.animation = 'original';
        nextSettings.emojiName = suggestEmojiName(loaded.baseName, nextSettings, loaded);
      }

      const master = restored?.master ?? null;
      const active = master && extractSubMaskFromMaster(
        master, resolveEffectiveCropRect(nextSettings.cropRect, master.width, master.height),
      );
      if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
      if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
      prevGifUrlRef.current = prevPngUrlRef.current = null;
      setGifResult(null);
      setPngResult(null);
      setEncodeError(null);
      setIsEncoding(!openInitialCrop);
      resetMaskState();
      masterMaskRef.current = master;
      setCutoutMask(active);
      setMaskEditMode(header?.maskEditMode ?? false);
      setLastExport(null);
      setIsCustomEmojiName(header?.isCustomEmojiName ?? false);
      setHasCustomDuration(header?.hasCustomDuration ?? false);
      setPack(header?.pack ?? { prefix: normalizeSlackShortcode(loaded.baseName).slice(0, 64), items: [] });
      setSpeedIds(header?.speedIds ?? allSpeeds);
      setOriginalSpeedIds(header?.originalSpeedIds ?? allSpeeds);
      setCompareOriginal(header?.compareOriginal ?? (nextSettings.animation === 'original'));
      setSourceView(header?.sourceView ?? 'live');
      if (header) setPreviewTheme(header.previewTheme);
      setMedia(loaded);
      setSettings(nextSettings);
      setLoadError(null);
      setEyedropperActive(false);
      setCropEditMode(openInitialCrop);
      setIsInitialCrop(openInitialCrop);
      setActiveTab(header?.activeTab ?? 'editor');
      return true;
    },
    [resetMaskState],
  );

  // All input routes share a request id. A slow restore must not replace a
  // later drop, and a rejected restore must leave the current document usable.
  const handleLoadFile = useCallback(
    async (input: File | SampleId | Project | 'text-only' | (() => Promise<Project>), signal?: AbortSignal) => {
      const reqId = ++loadRequestIdRef.current;
      const cancelled = () => reqId !== loadRequestIdRef.current || signal?.aborted;
      setLoadingFile(true);
      setLoadError(null);
      let candidate: StudioMedia | undefined;
      try {
        if (typeof input === 'function') input = await input();
        if (cancelled()) return false;
        let restored: RestoredProject | undefined;
        if (typeof input === 'string') {
          candidate = input === 'text-only' ? await createTextSource() : await loadSamplePreset(input);
        } else if ('header' in input || input.name.toLowerCase().endsWith(PROJECT_EXTENSION)) {
          const { decodeProject, restoreProject } = await import('../lib/projects/projectFile');
          restored = await restoreProject('header' in input ? input : await decodeProject(input));
          candidate = restored.media;
        } else {
          candidate = { ...await loadMediaFile(input), sourceFile: input };
        }
        // The question waits for an answer, so check again for a newer request afterwards.
        if (cancelled() || !(await canReplaceEdits()) || cancelled()) {
          candidate.dispose?.();
          return false;
        }
        return applyNewMedia(candidate, restored);
      } catch (err) {
        candidate?.dispose?.();
        if (!cancelled()) {
          setLoadError(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
        }
        return false;
      } finally {
        if (reqId === loadRequestIdRef.current) setLoadingFile(false);
      }
    },
    [applyNewMedia, canReplaceEdits],
  );

  const handleLoadDemo = useCallback(
    (sampleId: SampleId = 'shark-vector') => handleLoadFile(sampleId),
    [handleLoadFile],
  );

  // Master mask writes always bump maskRevision, including in-place brush
  // edits. Reuse the immutable planes while the user is adjusting sliders.
  const maskBlob = useMemo(() => {
    void maskRevision;
    return packMask(masterMaskRef.current);
  }, [maskRevision]);

  const project = useMemo(() => media && !isInitialCrop ? captureProject(media, {
    pack, speedIds, originalSpeedIds, compareOriginal,
    settings, isCustomEmojiName, hasCustomDuration, activeTab, previewTheme, sourceView, maskEditMode,
  }, maskBlob) : null, [
    media, isInitialCrop, settings, isCustomEmojiName, hasCustomDuration, activeTab,
    previewTheme, sourceView, maskEditMode, maskBlob, pack, speedIds, originalSpeedIds, compareOriginal,
  ]);

  const markProjectSaved = useCallback(() => {
    if (currentEditRef.current === edit) savedEditRef.current = edit;
  }, [edit]);

  const recovery = useProjectRecovery(
    project, edit,
    cropEditMode ? 'トリミングを確定またはキャンセルしてから保存してください。'
      : loadingFile || aiCutoutStatus.running ? '処理が完了してから保存してください。' : null,
    markProjectSaved,
    async input => { await handleLoadFile(input); },
  );

  const { updateRecent } = recovery;
  const notifyExportComplete = useCallback((
    info: ExportCompleteInfo,
    variant?: { settings: EditorSettings; thumbnail: Blob },
  ) => {
    setLastExport(info);
    if (!project) return;
    const thumbnail = variant?.thumbnail ??
      (settings.animation === 'static' ? pngResult?.blob : gifResult?.blob);
    if (!thumbnail) return;
    const name = info.kind === 'zip' ? settings.emojiName : info.shortcode;
    const snapshot = variant ? {
      ...project, header: {
        ...project.header, settings: variant.settings, activeTab: 'editor' as const,
        hasCustomDuration: variant.settings.animation !== 'original' && variant.settings.animation !== 'static'
          ? true : project.header.hasCustomDuration,
        isCustomEmojiName: variant.settings.emojiName !== suggestEmojiName(project.header.baseName, variant.settings, media),
      },
    } : project;
    void updateRecent({ name, project: snapshot, thumbnail });
  }, [updateRecent, project, media, settings, gifResult, pngResult]);

  const dismissLoadError = useCallback(() => {
    setLoadError(null);
  }, []);

  const pickBgColorFromHex = useCallback((hex: string) => {
    setSettings((prev) => ({
      ...prev,
      bgColorHex: hex,
      bgRemoveMode: prev.bgRemoveMode === 'none' ? 'flood-corners' : prev.bgRemoveMode,
    }));
    setEyedropperActive(false);
  }, []);

  const autoEmojiName = useMemo(
    () => suggestEmojiName(media?.baseName ?? 'custom_emoji', settings, media),
    [
      media,
      settings.animation,
      settings.originalSpeed, settings.originalStart, settings.originalEnd, settings.originalEffects,
      settings.durationSec,
      settings.direction,
      settings.intensity,
      settings.easing,
      settings.flipH,
      settings.flipV,
      settings.baseRotationDeg,
      settings.outlineMode,
      settings.outlineColor,
      settings.selectedGifFrameIndex,
    ],
  );

  const setCustomEmojiName = useCallback(
    (raw: string) => {
      const cleaned = /[a-z0-9]/i.test(raw) ? normalizeSlackShortcode(raw) : autoEmojiName;
      const isCustom = cleaned !== autoEmojiName;
      setIsCustomEmojiName(isCustom);
      setSettings((prev) => ({
        ...prev,
        emojiName: cleaned,
      }));
    },
    [autoEmojiName],
  );

  const resetEmojiNameToAuto = useCallback(() => {
    setIsCustomEmojiName(false);
    setSettings((prev) => ({
      ...prev,
      emojiName: autoEmojiName,
    }));
  }, [autoEmojiName]);

  const updateSettings = useCallback(
    (patch: Partial<EditorSettings>) => {
      if (patch.emojiName !== undefined && Object.keys(patch).length === 1) {
        setCustomEmojiName(patch.emojiName);
        return;
      }
      if (patch.durationSec !== undefined) {
        setHasCustomDuration(true);
      }
      if (ENCODING_SETTING_KEYS.some((key) => patch[key] !== undefined)) {
        setSourceView('encoded');
      }
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (!isCustomEmojiName && patch.emojiName === undefined) {
          next.emojiName = suggestEmojiName(
            media?.baseName ?? 'custom_emoji',
            next,
            media,
          );
        }
        return next;
      });
    },
    [isCustomEmojiName, media, setCustomEmojiName],
  );

  const selectAnimation = useCallback(
    (animation: AnimationId, resetDuration = false) => {
      if (resetDuration) setHasCustomDuration(false);
      const meta = getAnimationMeta(animation);
      setSettings((prev) => {
        const keepDuration =
          (!resetDuration && hasCustomDuration) || animation === 'static' || animation === 'original';
        const next: EditorSettings = {
          ...prev,
          animation,
          durationSec: keepDuration ? prev.durationSec : meta.defaultDurationSec,
        };
        if (!isCustomEmojiName) {
          next.emojiName = suggestEmojiName(
            media?.baseName ?? 'custom_emoji',
            next,
            media,
          );
        }
        return next;
      });
    },
    [hasCustomDuration, isCustomEmojiName, media],
  );

  const togglePsdLayer = useCallback((layerId: string) => {
    setMedia((prev) => {
      if (!prev || !prev.psdLayers) return prev;
      return {
        ...prev,
        psdLayers: prev.psdLayers.map((l) =>
          l.id === layerId ? { ...l, visible: !l.visible } : l,
        ),
      };
    });
  }, []);

  const hideLikelyPsdBackground = useCallback(() => {
    setMedia((prev) => {
      if (!prev || !prev.psdLayers) return prev;
      return {
        ...prev,
        psdLayers: prev.psdLayers.map((l) =>
          l.isLikelyBackground ? { ...l, visible: false } : l,
        ),
      };
    });
  }, []);

  const selectPdfPage = useCallback(
    async (pageIndex: number) => {
      if (!media?.renderPage) return;
      const reqId = ++loadRequestIdRef.current;
      // Re-selecting the displayed page also supersedes a pending page render.
      if (media.currentPage === pageIndex) {
        setLoadingFile(false);
        return;
      }
      setLoadingFile(true);
      setLoadError(null);
      try {
        const canvas = await media.renderPage(pageIndex);
        if (reqId !== loadRequestIdRef.current || !(await canReplaceEdits()) ||
            reqId !== loadRequestIdRef.current) return;
        resetMaskState();
        const nextMedia: StudioMedia = {
          ...media,
          canvas,
          width: canvas.width,
          height: canvas.height,
          currentPage: pageIndex,
        };
        setMedia(nextMedia);
        setLastExport(null);
        setSettings((prev) => {
          const next: EditorSettings = {
            ...prev,
            cropRect: null,
            cutoutEnabled: false,
          };
          if (!isCustomEmojiName) {
            next.emojiName = suggestEmojiName(nextMedia.baseName, next, nextMedia);
          }
          return next;
        });
      } catch (err) {
        if (reqId === loadRequestIdRef.current) {
          setLoadError(
            err instanceof Error ? err.message : 'アートボードの切り替えに失敗しました。',
          );
        }
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setLoadingFile(false);
        }
      }
    },
    [media, resetMaskState, isCustomEmojiName, canReplaceEdits],
  );

  const uncroppedBaseCanvas = useMemo(() => {
    if (!media) return null;
    return getUncroppedBaseCanvas(media, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, settings.selectedGifFrameIndex]);

  const rawBaseCanvas = useMemo(
    () => uncroppedBaseCanvas && applySourceCropCanvas(uncroppedBaseCanvas, settings.cropRect),
    [uncroppedBaseCanvas, settings.cropRect],
  );

  // A model result belongs to a particular source, crop, layer/frame and
  // editing mode. Never let a late response replace a newer manual edit.
  useLayoutEffect(() => {
    setAiCutoutStatus((status) =>
      status.running || status.error
        ? { running: false, label: '', pct: 0, error: null }
        : status,
    );
    return () => { aiRequestRef.current?.abort(); };
  }, [
    rawBaseCanvas,
    maskEditMode,
    cropEditMode,
    settings.cutoutModel,
    settings.bgRemoveMode,
    settings.bgColorHex,
  ]);

  useEffect(() => {
    if (!rawBaseCanvas) {
      setHasOpaqueBg(false);
      return;
    }
    const ctx = rawBaseCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const data = ctx.getImageData(0, 0, rawBaseCanvas.width, rawBaseCanvas.height).data;
    setHasOpaqueBg(hasOpaqueBackgroundRgba(data, rawBaseCanvas.width, rawBaseCanvas.height));
  }, [rawBaseCanvas]);

  const ensureMasterMask = useCallback((): CutoutMaskData | null => {
    if (!uncroppedBaseCanvas) return null;
    const w = uncroppedBaseCanvas.width;
    const h = uncroppedBaseCanvas.height;
    if (
      !masterMaskRef.current ||
      masterMaskRef.current.width !== w ||
      masterMaskRef.current.height !== h
    ) {
      masterMaskRef.current = createCutoutMask(w, h, null);
    }
    return masterMaskRef.current;
  }, [uncroppedBaseCanvas]);

  const syncActiveMaskToMaster = useCallback(
    (
      activeMask: CutoutMaskData | null = cutoutMask,
      cropRect: CropRect | null = settings.cropRect,
    ): CutoutMaskData | null => {
      const master = ensureMasterMask();
      if (!master || !activeMask) return master;
      const rect = resolveEffectiveCropRect(cropRect, master.width, master.height);
      writeSubMaskToMaster(master, activeMask, rect);
      return master;
    },
    [cutoutMask, settings.cropRect, ensureMasterMask],
  );

  const openCropEditor = useCallback(() => {
    if (!media) return;
    setMaskEditMode(false);
    setEyedropperActive(false);
    setActiveTab('editor');
    setIsInitialCrop(false);
    setCropEditMode(true);
  }, [media]);

  const applyCrop = useCallback(
    (nextRect: CropRect | null) => {
      if (!uncroppedBaseCanvas) {
        setCropEditMode(false);
        setIsInitialCrop(false);
        return;
      }
      const normalized =
        !nextRect ||
        isFullImageCrop(nextRect, uncroppedBaseCanvas.width, uncroppedBaseCanvas.height)
          ? null
          : nextRect;

      const prev = settings.cropRect;
      const changed =
        (prev === null) !== (normalized === null) ||
        (prev !== null &&
          normalized !== null &&
          (prev.x !== normalized.x ||
            prev.y !== normalized.y ||
            prev.width !== normalized.width ||
            prev.height !== normalized.height));

      if (changed && cutoutMask) {
        const master = syncActiveMaskToMaster(cutoutMask, prev);
        if (master) {
          const nextCrop = resolveEffectiveCropRect(
            normalized,
            master.width,
            master.height,
          );
          setCutoutMask(extractSubMaskFromMaster(master, nextCrop));
          setMaskRevision((r) => r + 1);
        }
      }

      let detectedBgHex: string | undefined;
      if (changed && normalized && settings.bgRemoveMode === 'none') {
        const ctx = uncroppedBaseCanvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const sub = ctx.getImageData(
            normalized.x,
            normalized.y,
            normalized.width,
            normalized.height,
          ).data;
          const corner = detectDominantCornerColor(
            sub,
            normalized.width,
            normalized.height,
          );
          if (corner) {
            detectedBgHex = rgbToHex(corner.r, corner.g, corner.b);
          }
        }
      }

      setSettings((s) => ({
        ...s,
        cropRect: normalized,
        ...(detectedBgHex ? { bgColorHex: detectedBgHex } : {}),
      }));
      setCropEditMode(false);
      setIsInitialCrop(false);
    },
    [
      uncroppedBaseCanvas,
      settings.cropRect,
      settings.bgRemoveMode,
      cutoutMask,
      syncActiveMaskToMaster,
    ],
  );

  const skipOrCancelCrop = useCallback(() => {
    // Draft rectangles live in CropEditorCanvas. Skipping is not an edit.
    setCropEditMode(false);
    setIsInitialCrop(false);
  }, []);

  const requestLeaveCrop = async () => {
    if (!cropEditMode) return true;
    if (cropDraftDirtyRef.current && !(await confirmAction({
      title: 'トリミングを中止して切り替えますか？',
      message: '調整中のトリミング範囲は破棄されます。',
      confirmLabel: '破棄して切り替える',
    }))) {
      return false;
    }
    skipOrCancelCrop();
    return true;
  };

  const clearCrop = useCallback(() => {
    if (!settings.cropRect) return;
    if (cutoutMask && uncroppedBaseCanvas) {
      const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
      if (master) {
        const fullRect = resolveEffectiveCropRect(
          null,
          master.width,
          master.height,
        );
        setCutoutMask(extractSubMaskFromMaster(master, fullRect));
        setMaskRevision((r) => r + 1);
      }
    }
    setSettings((s) => ({
      ...s,
      cropRect: null,
    }));
  }, [
    settings.cropRect,
    cutoutMask,
    uncroppedBaseCanvas,
    syncActiveMaskToMaster,
  ]);

  const runAutoCutout = useCallback(async () => {
    if (!rawBaseCanvas || aiCutoutStatus.running) return;
    const targetCanvas = rawBaseCanvas;
    const targetCropRect = settings.cropRect;
    aiRequestRef.current?.abort();
    const controller = new AbortController();
    aiRequestRef.current = controller;
    setAiCutoutStatus({
      running: true,
      label: 'AIモデルを準備中…',
      pct: 5,
      error: null,
    });
    setEyedropperActive(false);

    try {
      const aiAlpha = await runAiSubjectCutout(targetCanvas, {
        model: settings.cutoutModel,
        signal: controller.signal,
        onProgress: ({ label, pct }) => {
          if (controller.signal.aborted) return;
          setAiCutoutStatus({ running: true, label, pct, error: null });
        },
      });
      if (controller.signal.aborted) return;

      let nextMask: CutoutMaskData;
      if (
        cutoutMask &&
        cutoutMask.width === targetCanvas.width &&
        cutoutMask.height === targetCanvas.height
      ) {
        const master = syncActiveMaskToMaster(cutoutMask, targetCropRect);
        if (master) {
          // Retain the old planes for global undo when AI replaces an
          // existing result. Brush strokes still use the mask editor's stack.
          masterMaskRef.current = { ...master, ...snapshotManualLayers(master) };
          undoStackRef.current.push(snapshotManualLayers(master, true));
          if (undoStackRef.current.length > MAX_UNDO_STEPS) {
            undoStackRef.current.shift();
          }
          redoStackRef.current = [];
          syncHistoryCounts();
        }
        nextMask = {
          width: targetCanvas.width,
          height: targetCanvas.height,
          aiAlpha: new Uint8Array(aiAlpha),
          manualKeep: new Uint8Array(cutoutMask.manualKeep),
          manualErase: new Uint8Array(cutoutMask.manualErase),
        };
      } else {
        nextMask = createCutoutMask(
          targetCanvas.width,
          targetCanvas.height,
          aiAlpha,
        );
        undoStackRef.current = [];
        redoStackRef.current = [];
        syncHistoryCounts();
      }

      syncActiveMaskToMaster(nextMask, targetCropRect);
      setCutoutMask(nextMask);
      setMaskRevision((r) => r + 1);
      setSettings((prev) => ({
        ...prev,
        cutoutEnabled: true,
        bgRemoveMode: 'none',
      }));
      setAiCutoutStatus({ running: false, label: '', pct: 100, error: null });
    } catch (err) {
      if (controller.signal.aborted) return;
      setAiCutoutStatus({
        running: false,
        label: '',
        pct: 0,
        error: !navigator.onLine
          ? 'オフラインのためAIモデルを読み込めません。接続を確認してもう一度お試しください。手作業で背景を消すこともできます。'
          : err instanceof TypeError
            ? 'AIモデルを読み込めませんでした。通信環境を確認してもう一度お試しください。'
            : err instanceof Error
              ? `AIで背景を消せませんでした。 ${err.message}`
              : 'AIで背景を消せませんでした。通信環境をご確認のうえ再試行してください。',
      });
    }
  }, [
    rawBaseCanvas,
    settings.cropRect,
    aiCutoutStatus.running,
    settings.cutoutModel,
    cutoutMask,
    syncActiveMaskToMaster,
    syncHistoryCounts,
  ]);

  const openMaskBrushEditor = useCallback(() => {
    if (!rawBaseCanvas) return;
    if (!cutoutMask) {
      const manualMask = createCutoutMask(
        rawBaseCanvas.width,
        rawBaseCanvas.height,
        null,
      );
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryCounts();
      syncActiveMaskToMaster(manualMask, settings.cropRect);
      setCutoutMask(manualMask);
      setMaskRevision((r) => r + 1);
    }
    setSettings((prev) => ({
      ...prev,
      cutoutEnabled: true,
    }));
    setEyedropperActive(false);
    setCropEditMode(false);
    setIsInitialCrop(false);
    setActiveTab('editor');
    setMaskEditMode(true);
  }, [
    rawBaseCanvas,
    cutoutMask,
    settings.cropRect,
    syncActiveMaskToMaster,
    syncHistoryCounts,
  ]);

  const pushMaskUndoSnapshot = useCallback(
    (cloneAiAlpha = false) => {
      if (!cutoutMask) return;
      const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
      if (!master) return;
      undoStackRef.current.push(snapshotManualLayers(master, cloneAiAlpha));
      if (undoStackRef.current.length > MAX_UNDO_STEPS) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      syncHistoryCounts();
    },
    [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts],
  );

  const notifyMaskMutated = useCallback(() => {
    if (cutoutMask) {
      syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    }
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster]);

  const undoMask = useCallback(() => {
    if (!cutoutMask || undoStackRef.current.length === 0) return;
    const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    if (!master) return;
    const prev = undoStackRef.current.pop()!;
    const cloneAi = prev.aiAlpha !== master.aiAlpha;
    redoStackRef.current.push(snapshotManualLayers(master, cloneAi));
    restoreMaskSnapshot(master, prev);
    const activeRect = resolveEffectiveCropRect(
      settings.cropRect,
      master.width,
      master.height,
    );
    const nextSub = extractSubMaskFromMaster(master, activeRect);
    if (
      cutoutMask.width === nextSub.width &&
      cutoutMask.height === nextSub.height
    ) {
      copyMaskInPlace(cutoutMask, nextSub);
    } else {
      setCutoutMask(nextSub);
    }
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts]);

  const redoMask = useCallback(() => {
    if (!cutoutMask || redoStackRef.current.length === 0) return;
    const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    if (!master) return;
    const next = redoStackRef.current.pop()!;
    const cloneAi = next.aiAlpha !== master.aiAlpha;
    undoStackRef.current.push(snapshotManualLayers(master, cloneAi));
    restoreMaskSnapshot(master, next);
    const activeRect = resolveEffectiveCropRect(
      settings.cropRect,
      master.width,
      master.height,
    );
    const nextSub = extractSubMaskFromMaster(master, activeRect);
    if (
      cutoutMask.width === nextSub.width &&
      cutoutMask.height === nextSub.height
    ) {
      copyMaskInPlace(cutoutMask, nextSub);
    } else {
      setCutoutMask(nextSub);
    }
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts]);

  const invertMask = useCallback(() => {
    if (!cutoutMask) return;
    pushMaskUndoSnapshot(true);
    invertCutoutMask(cutoutMask, settings.cutoutThreshold);
    syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    setMaskRevision((r) => r + 1);
  }, [
    cutoutMask,
    pushMaskUndoSnapshot,
    settings.cutoutThreshold,
    settings.cropRect,
    syncActiveMaskToMaster,
  ]);

  const resetManualBrush = useCallback(() => {
    if (!cutoutMask) return;
    pushMaskUndoSnapshot();
    cutoutMask.manualKeep.fill(0);
    cutoutMask.manualErase.fill(0);
    syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, pushMaskUndoSnapshot, settings.cropRect, syncActiveMaskToMaster]);

  const clearCutoutMask = useCallback(() => {
    resetMaskState();
    setSettings((prev) => ({
      ...prev,
      cutoutEnabled: false,
      cutoutThreshold: 50,
      cutoutExpandPx: 0,
      cutoutFeatherPx: 1,
    }));
  }, [resetMaskState]);

  const historyStep = useMemo(() => ({
    media, settings, isCustomEmojiName, hasCustomDuration, master: masterMaskRef.current,
  }), [media, settings, isCustomEmojiName, hasCustomDuration, maskRevision]);

  const restoreStep = useCallback((step: EditorStep) => {
    const maskChanged = step.master !== masterMaskRef.current;
    if (step.settings.cropRect !== settings.cropRect || maskChanged) {
      const { master } = step;
      masterMaskRef.current = master;
      setCutoutMask(master && extractSubMaskFromMaster(
        master, resolveEffectiveCropRect(step.settings.cropRect, master.width, master.height),
      ));
      setMaskRevision(n => n + 1);
    }
    // Brush snapshots use source coordinates. A crop changes only which
    // portion is displayed, not the master mask or its undo/redo history.
    if (maskChanged) {
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryCounts();
    }
    setSettings(step.settings);
    setMedia(step.media);
    setIsCustomEmojiName(step.isCustomEmojiName);
    setHasCustomDuration(step.hasCustomDuration);
    setEyedropperActive(false);
  }, [settings.cropRect, syncHistoryCounts]);

  const history = useEditorHistory(historyStep,
    maskEditMode || cropEditMode || loadingFile || aiCutoutStatus.running || activeTab !== 'editor',
    restoreStep);

  const needsOriginalFrames =
    settings.animation === 'original' &&
    Boolean(media?.frames && media.frames.length > 1);

  const preprocessConfig: PreprocessSettings = useMemo(
    () => ({
      animation: needsOriginalFrames ? 'original' : 'spin',
      originalStart: settings.originalStart, originalEnd: settings.originalEnd,
      cropRect: settings.cropRect,
      selectedGifFrameIndex: settings.selectedGifFrameIndex,
      cutoutEnabled: settings.cutoutEnabled,
      cutoutThreshold: settings.cutoutThreshold,
      cutoutExpandPx: settings.cutoutExpandPx,
      cutoutFeatherPx: settings.cutoutFeatherPx,
      bgRemoveMode: settings.bgRemoveMode,
      bgColorHex: settings.bgColorHex,
      bgTolerance: settings.bgTolerance,
      bgEdgeCleanup: settings.bgEdgeCleanup,
      brightness: settings.brightness,
      contrast: settings.contrast,
      saturation: settings.saturation,
      hueShift: settings.hueShift,
      autoTrim: settings.autoTrim,
      outlineMode: settings.outlineMode,
      outlineColor: settings.outlineColor,
      outlineWidth: settings.outlineWidth,
    }),
    [
      needsOriginalFrames, settings.originalStart, settings.originalEnd,
      settings.cropRect,
      settings.selectedGifFrameIndex,
      settings.cutoutEnabled,
      settings.cutoutThreshold,
      settings.cutoutExpandPx,
      settings.cutoutFeatherPx,
      settings.bgRemoveMode,
      settings.bgColorHex,
      settings.bgTolerance,
      settings.bgEdgeCleanup,
      settings.brightness,
      settings.contrast,
      settings.saturation,
      settings.hueShift,
      settings.autoTrim,
      settings.outlineMode,
      settings.outlineColor,
      settings.outlineWidth,
    ],
  );

  const prepared: PreparedSource | null = useMemo(() => {
    if (!media || (cropEditMode && isInitialCrop)) return null;
    // Depend on maskRevision so in-place manual brush strokes trigger recalculation
    void maskRevision;
    return prepareMediaSource(media, preprocessConfig, cutoutMask);
  }, [media, cropEditMode, isInitialCrop, preprocessConfig, cutoutMask, maskRevision]);

  const stillPrepared = useMemo(() => {
    if (!needsOriginalFrames || !media || !prepared) return prepared;
    return prepareMediaSource(media, { ...preprocessConfig, animation: 'spin' }, cutoutMask);
  }, [needsOriginalFrames, media, prepared, preprocessConfig, cutoutMask]);

  const staticShortcode = useMemo(() => {
    if (settings.animation === 'static') {
      return normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    }
    if (!isCustomEmojiName) {
      return suggestEmojiName(
        media?.baseName ?? 'custom_emoji',
        { ...settings, animation: 'static' },
        media,
      );
    }
    const cleanCustom = normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    return cleanCustom.endsWith('_static') ? cleanCustom : `${cleanCustom}_static`;
  }, [settings, autoEmojiName, isCustomEmojiName, media]);

  const latestSettingsRef = useRef(settings);
  const latestStaticShortcodeRef = useRef(staticShortcode);
  useLayoutEffect(() => {
    latestSettingsRef.current = settings;
    latestStaticShortcodeRef.current = staticShortcode;
  }, [settings, staticShortcode]);

  // Debounced live encoding so UI sliders stay snappy while showing real <128KB size.
  // Excludes `emojiName` and `cutoutModel` so typing a shortcode never triggers GIF re-encoding.
  useLayoutEffect(() => {
    if (!prepared || !stillPrepared) {
      setGifResult(null);
      setPngResult(null);
      setEncodeError(null);
      setIsEncoding(false);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    setIsEncoding(true);
    setEncodeError(null);

    if (history.dragging) return;
    const timer = window.setTimeout(async () => {
      try {
        const activeSettings = latestSettingsRef.current;
        const activeStaticCode = latestStaticShortcodeRef.current;

        const png = await exportStaticPng(
          stillPrepared,
          activeSettings,
          activeStaticCode,
        );
        if (signal.aborted) {
          URL.revokeObjectURL(png.url);
          return;
        }
        if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
        prevPngUrlRef.current = png.url;
        setPngResult(png);

        if (activeSettings.animation !== 'static') {
          const gif = await encodeGifPreview(prepared, activeSettings, signal);
          if (signal.aborted) {
            URL.revokeObjectURL(gif.url);
            return;
          }
          if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
          prevGifUrlRef.current = gif.url;
          setGifResult(gif);
        } else {
          if (prevGifUrlRef.current) {
            URL.revokeObjectURL(prevGifUrlRef.current);
            prevGifUrlRef.current = null;
          }
          setGifResult(null);
        }
      } catch (err) {
        if (!signal.aborted) {
          console.error('Encoding failed:', err);
          if (prevGifUrlRef.current) {
            URL.revokeObjectURL(prevGifUrlRef.current);
            prevGifUrlRef.current = null;
          }
          if (prevPngUrlRef.current) {
            URL.revokeObjectURL(prevPngUrlRef.current);
            prevPngUrlRef.current = null;
          }
          setGifResult(null);
          setPngResult(null);
          setEncodeError(
            err instanceof Error
              ? err.message
              : '出力データの生成に失敗しました。',
          );
        }
      } finally {
        if (!signal.aborted) setIsEncoding(false);
      }
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    prepared,
    stillPrepared, history.dragging,
    settings.stamp, stampFontEpoch, settings.originalSpeed, settings.originalEffects,
    encodeRetryCount,
    settings.animation,
    settings.durationSec,
    settings.direction,
    settings.intensity,
    settings.easing,
    settings.fitMode,
    settings.paddingPx,
    settings.scale,
    settings.offsetX,
    settings.offsetY,
    settings.baseRotationDeg,
    settings.flipH,
    settings.flipV,
    settings.alphaThreshold,
    settings.autoOptimize128KB,
    settings.frameCountMode,
    settings.manualFrames,
    settings.maxColors,
    settings.supersample,
    settings.dither,
  ]);

  useEffect(() => {
    return () => {
      if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
      if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
    };
  }, []);

  const exportBlocked =
    !prepared || (prepared.bbox.isEmpty && !hasStamp(settings)) || cropEditMode || isEncoding ||
    loadingFile || aiCutoutStatus.running || Boolean(encodeError);

  const downloadPrimary = useCallback(() => {
    if (exportBlocked || zipLockRef.current) return;
    const isStatic = settings.animation === 'static';
    const output = isStatic ? pngResult : gifResult;
    if (!output) return;
    const problem = outputProblem(output);
    if (problem) {
      setEncodeError(problem);
      return;
    }
    const activeShortcode = normalizeSlackShortcode(
      settings.emojiName || autoEmojiName,
    );
    const kind = isStatic ? 'png' : 'gif';
    const fileName = `${activeShortcode}.${kind}`;
    if (!downloadImage(output.url, fileName)) return;
    savedEditRef.current = edit;
    notifyExportComplete({ kind, fileName, shortcode: activeShortcode });
  }, [
    downloadImage,
    edit,
    exportBlocked,
    settings.animation,
    settings.emojiName,
    autoEmojiName,
    pngResult,
    gifResult,
    notifyExportComplete,
  ]);

  const downloadStaticPng = useCallback(() => {
    if (exportBlocked || zipLockRef.current || !pngResult) return;
    const problem = outputProblem(pngResult);
    if (problem) {
      setEncodeError(problem);
      return;
    }
    const fileName = `${staticShortcode}.png`;
    if (!downloadImage(pngResult.url, fileName)) return;
    notifyExportComplete({
      kind: 'png',
      fileName,
      shortcode: staticShortcode,
    }, {
      thumbnail: pngResult.blob,
      settings: { ...settings, animation: 'static', emojiName: staticShortcode },
    });
  }, [
    downloadImage,
    exportBlocked,
    pngResult,
    staticShortcode, settings,
    notifyExportComplete,
  ]);

  const downloadStarterZip = useCallback(async () => {
    if (exportBlocked || zipLockRef.current || !stillPrepared) return;
    const controller = new AbortController();
    zipLockRef.current = controller;
    setIsExportingZip(true);
    setZipError(null);
    const totalItems = 7;
    setZipProgress({ current: 0, total: totalItems });

    try {
      const base = media?.baseName || 'custom_emoji';
      await yieldToUiFrame();
      if (controller.signal.aborted) return;
      const packStaticName = suggestEmojiName(
        base,
        { ...settings, animation: 'static' },
        media,
      );
      const png = await exportStaticPng(stillPrepared, settings, packStaticName);
      URL.revokeObjectURL(png.url);
      if (controller.signal.aborted) return;
      const pngProblem = outputProblem(png);
      if (pngProblem) {
        setZipError(`ZIP作成を中止しました（${png.fileName}）。${pngProblem}`);
        return;
      }
      const still = { fileName: png.fileName, bytes: png.bytes };
      setZipProgress({ current: 1, total: totalItems });

      const packAnims: AnimationId[] = ['spin', 'float', 'bounce', 'nod', 'shake', 'party'];
      const jobs = packAnims.map(id => {
        const dur = id === 'spin' ? settings.durationSec : getAnimationMeta(id).defaultDurationSec;
        const variant = { ...settings, animation: id, durationSec: dur };
        return { ...variant, emojiName: suggestEmojiName(base, variant, media) };
      });
      const gifs = await encodeGifBatch(stillPrepared, jobs, controller.signal, count =>
        setZipProgress({ current: count + 1, total: totalItems }),
      );
      if (controller.signal.aborted) return;
      const zipFileName = `${base}_slack_emoji_pack.zip`;
      const zipBlob = createZipBlob([still, ...gifs]);
      triggerDownload(zipBlob, zipFileName);
      notifyExportComplete({
        kind: 'zip',
        fileName: zipFileName, blob: zipBlob,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setZipError(
        err instanceof Error
          ? err.message
          : 'ZIPパックの書き出しに失敗しました。',
      );
    } finally {
      zipLockRef.current = null;
      setIsExportingZip(false);
      setZipProgress(null);
    }
  }, [
    stillPrepared,
    exportBlocked,
    media,
    settings,
    notifyExportComplete,
  ]);

  return {
    media, stillPrepared, history,
    pack, setPack, speedIds, setSpeedIds, originalSpeedIds, setOriginalSpeedIds,
    compareOriginal, setCompareOriginal,
    notifyBatchComplete: setLastExport,
    cancelStarterZip: () => zipLockRef.current?.abort(),
    uncroppedBaseCanvas,
    rawBaseCanvas,
    prepared,
    settings,
    autoEmojiName,
    isCustomEmojiName,
    hasCustomDuration,
    setCustomEmojiName,
    resetEmojiNameToAuto,
    activeTab,
    setActiveTab,
    previewTheme,
    setPreviewTheme,
    sourceView,
    setSourceView,
    eyedropperActive,
    setEyedropperActive,
    pickBgColorFromHex,
    cropEditMode,
    isInitialCrop,
    openCropEditor,
    applyCrop,
    skipOrCancelCrop,
    setCropDraftDirty,
    requestLeaveCrop,
    clearCrop,
    maskEditMode,
    setMaskEditMode,
    hasOpaqueBg,
    cutoutMask,
    maskRevision,
    aiCutoutStatus,
    runAutoCutout,
    openMaskBrushEditor,
    pushMaskUndoSnapshot,
    notifyMaskMutated,
    undoMask,
    redoMask,
    invertMask,
    resetManualBrush,
    clearCutoutMask,
    canUndoMask: historyCounts.undo > 0,
    canRedoMask: historyCounts.redo > 0,
    loadingFile,
    loadError,
    setLoadError,
    dismissLoadError,
    gifResult,
    pngResult,
    isEncoding,
    encodeError,
    retryEncoding,
    zipError,
    dismissZipError: () => setZipError(null),
    isExportingZip,
    zipProgress,
    handleLoadFile,
    handleLoadDemo,
    recovery,
    updateSettings,
    selectAnimation,
    togglePsdLayer,
    hideLikelyPsdBackground,
    selectPdfPage,
    downloadPrimary,
    downloadStaticPng,
    downloadStarterZip,
    lastExport,
    dismissLastExport,
    notifyExportComplete,
  };
}
