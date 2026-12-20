import { suggestOutline } from './lib/processing/edgeContrast';
import { decodeGifForPlayback } from './lib/export/gifDecoder';
import { AlertCircle, X } from 'lucide-react';
import {
  useMemo, useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { PackDialog } from './components/PackDialog';
import { TileDialog } from './components/TileDialog';
import { MultiImageDialog } from './components/MultiImageDialog';
import { ZipChecklist } from './components/ZipChecklist';
import { hasStamp } from './lib/animations/stamp';
import { CanvasViewport } from './components/CanvasViewport';
import { CropEditorCanvas } from './components/CropEditorCanvas';
import { ExportToast } from './components/ExportToast';
import { InspectorDock } from './components/InspectorDock';
import { MaskEditorCanvas } from './components/MaskEditorCanvas';
import { MotionPresetDock } from './components/MotionPresetDock';
import { ResumeProject } from './components/ProjectControls';
import {
  ONBOARDING_SEEN_KEY,
  OnboardingTour,
  type OnboardingPhase,
} from './components/OnboardingTour';
import { SpeedMatrixView } from './components/SpeedMatrixView';
import { TopBar } from './components/TopBar';
import { useEmojiStudio } from './hooks/useEmojiStudio';
import type { SampleId } from './lib/loaders';

function markOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
  } catch {
    /* ignore storage errors */
  }
}

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const [tourPhase, setTourPhase] = useState<OnboardingPhase>(() => {
    try {
      return localStorage.getItem(ONBOARDING_SEEN_KEY) === '1' ||
        localStorage.getItem('slack-emoji-studio:onboarding-v1') === '1'
        ? 'closed'
        : 'welcome';
    } catch {
      return 'welcome';
    }
  });
  const [tourStep, setTourStep] = useState(0);
  const [dialog, setDialog] = useState<'pack' | 'tiles' | null>(null);
  const [multipleFiles, setMultipleFiles] = useState<File[]>([]);
  const [matrixBusy, setMatrixBusy] = useState(false);
  const {
    media,
    stillPrepared, history, pack, setPack, cancelStarterZip,
    speedIds, setSpeedIds, originalSpeedIds, setOriginalSpeedIds,
    compareOriginal, setCompareOriginal,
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
    canUndoMask,
    canRedoMask,
    loadingFile,
    loadError,
    dismissLoadError,
    gifResult,
    pngResult,
    isEncoding,
    encodeError,
    retryEncoding,
    zipError,
    dismissZipError,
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
    notifyExportComplete, notifyBatchComplete,
  } = useEmojiStudio();

  const decodedGif = useMemo(() => {
    if (!gifResult) return null;
    try { return decodeGifForPlayback(gifResult.bytes); } catch { return null; }
  }, [gifResult]);
  const suggestedOutline = useMemo(() => {
    if (settings.animation === 'static' || !decodedGif) return pngResult?.suggestedOutline;
    const { frames, width, height } = decodedGif;
    return suggestOutline(frames.map(f => f.rgba), width, height);
  }, [decodedGif, settings.animation, pngResult]);

  useEffect(() => {
    if (!media?.textOnly || window.innerWidth >= 1024) return;
    document.getElementById('stamp-settings')?.scrollIntoView({ block: 'center' });
  }, [media]);

  const showResume = !media && recovery.showResume;
  const visibleTour = tourPhase === 'welcome' && (recovery.checking || showResume)
    ? 'closed' : tourPhase;
  useEffect(() => {
    if (showResume && tourPhase === 'welcome') setTourPhase('closed');
  }, [showResume, tourPhase]);

  const loadUserFile = useCallback(
    (file: File, signal?: AbortSignal) => {
      if (tourPhase !== 'closed') {
        markOnboardingSeen();
        setTourPhase('closed');
      }
      return handleLoadFile(file, signal);
    },
    [handleLoadFile, tourPhase],
  );

  const loadSample = useCallback(
    (sampleId?: SampleId) => {
      if (tourPhase !== 'closed') {
        markOnboardingSeen();
        setTourPhase('closed');
      }
      return handleLoadDemo(sampleId);
    },
    [handleLoadDemo, tourPhase],
  );

  // Transition pending sample tour into spotlight once sample media is ready
  useEffect(() => {
    if (tourPhase !== 'pending-sample') return;
    if (loadError) {
      setTourPhase('closed');
      return;
    }
    if (media && prepared && !cropEditMode && !maskEditMode) {
      setActiveTab('editor');
      setTourStep(0);
      setTourPhase('spotlight');
    }
  }, [
    tourPhase,
    media,
    prepared,
    cropEditMode,
    maskEditMode,
    loadError,
    setActiveTab,
  ]);

  const loadFiles = useCallback((files: File[]) => {
    if (files.length === 1) return loadUserFile(files[0]);
    if (files.length > 1) {
      markOnboardingSeen();
      setTourPhase('closed');
      setMultipleFiles(files);
    }
  }, [loadUserFile]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files.length) return;
      e.preventDefault();
      loadFiles(Array.from(e.clipboardData.files));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadFiles]);

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    loadFiles(Array.from(e.target.files ?? []));
    e.target.value = '';
  };

  const handleGlobalDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!media && !showResume) return;
    e.preventDefault();
    loadFiles(Array.from(e.dataTransfer.files));
  };

  const handleOpenHelp = async () => {
    if (!(await requestLeaveCrop())) return;
    if (showResume) recovery.startFresh();
    if (media) {
      setMaskEditMode(false);
      setActiveTab('editor');
      if (prepared && !cropEditMode) {
        setTourStep(0);
        setTourPhase('spotlight');
      } else {
        setTourPhase('pending-sample');
      }
    } else {
      setTourPhase('welcome');
    }
  };

  const handleStartSampleTour = async () => {
    if (!(await requestLeaveCrop())) return;
    markOnboardingSeen();
    if (media) {
      setMaskEditMode(false);
      setActiveTab('editor');
      if (prepared && !cropEditMode) {
        setTourStep(0);
        setTourPhase('spotlight');
      } else {
        setTourPhase('pending-sample');
      }
    } else {
      setTourPhase('pending-sample');
      handleLoadDemo('shark-vector');
    }
  };

  const openSpeedCompare = async () => {
    if (!(await requestLeaveCrop())) return;
    setMaskEditMode(false);
    setActiveTab('speed-compare');
  };

  const handleCloseTour = () => {
    markOnboardingSeen();
    setTourPhase('closed');
  };

  return (
    <div
      className="flex min-h-screen flex-col bg-canvas text-ink lg:h-screen lg:overflow-hidden"
      onDragOver={(e) => {
        if (media || showResume) e.preventDefault();
      }}
      onDrop={handleGlobalDrop}
    >
      <div
        className="flex min-h-0 flex-1 flex-col"
        inert={visibleTour === 'welcome' || visibleTour === 'spotlight'}
      >
      <input
        ref={fileInputRef}
        multiple
        type="file"
        accept=".slackshark,.ai,.psd,.png,.jpg,.jpeg,.heic,.heif,.gif,.svg,.webp,.pdf,image/*,image/heic,image/heif,application/pdf"
        onChange={handleFileInput}
        className="hidden"
        aria-label="画像ファイルアップロード"
      />
      <input ref={projectInputRef} type="file" accept=".slackshark" className="hidden"
        aria-label="プロジェクトファイル" onChange={handleFileInput} />

      <TopBar
        recovery={recovery}
        onPickProject={() => projectInputRef.current?.click()}
        media={media}
        settings={settings}
        autoEmojiName={autoEmojiName}
        isCustomEmojiName={isCustomEmojiName}
        activeTab={activeTab}
        cropEditMode={cropEditMode}
        isSourceEmpty={Boolean(prepared?.bbox.isEmpty && !hasStamp(settings))}
        encodeError={encodeError}
        zipProgress={zipProgress}
        copyDisabled={isEncoding || !!encodeError || loadingFile}
        onBackToEditor={() => setActiveTab('editor')}
        onOpenSpeedCompare={openSpeedCompare}
        onOpenPack={() => setDialog('pack')}
        onOpenTiles={() => setDialog('tiles')}
        onPickNewFile={openFilePicker}
        onLoadSample={loadSample}
        onOpenHelp={handleOpenHelp}
        onChangeEmojiName={setCustomEmojiName}
        onResetEmojiName={resetEmojiNameToAuto}
        gifResult={gifResult}
        pngResult={pngResult}
        isEncoding={isEncoding}
        processing={loadingFile || aiCutoutStatus.running || matrixBusy}
        isExportingZip={isExportingZip}
        onDownloadPrimary={downloadPrimary}
        onDownloadPng={downloadStaticPng}
        onDownloadStarterZip={() => void downloadStarterZip()}
      />

      {recovery.error && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-warning-edge bg-warning-surface px-3 py-2 text-xs text-warning-ink">
          <AlertCircle className="size-4 shrink-0" />
          <span>{recovery.error}</span>
          <button type="button" onClick={recovery.dismissError} aria-label="保存のお知らせを閉じる" className="ml-auto p-1">
            <X className="size-3.5" />
          </button>
        </div>
      )}
      {recovery.notice && (
        <div role="status" className="pointer-events-none fixed inset-x-4 bottom-6 z-50 mx-auto w-fit max-w-[90vw] truncate rounded-sm border border-edge-strong bg-panel px-4 py-3 text-xs text-white shadow-xl">
          {recovery.notice}
        </div>
      )}
      {isExportingZip && (
        <div className="fixed inset-x-3 bottom-20 z-50 mx-auto flex w-fit items-center gap-4 rounded-sm border border-edge-strong bg-panel px-4 py-2 text-xs shadow-xl">
          ZIP作成中 {zipProgress?.current}/{zipProgress?.total}
          <button type="button" className="min-h-8 text-primary-ink" onClick={cancelStarterZip}>ZIPを中止</button>
        </div>
      )}
      {lastExport?.kind === 'zip' ? (
        <ZipChecklist blob={lastExport.blob} fileName={lastExport.fileName} onClose={dismissLastExport} />
      ) : lastExport && (
        <ExportToast exportInfo={lastExport} onClose={dismissLastExport} />
      )}

      {(encodeError || zipError) && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-danger-edge bg-danger-surface px-3 py-2 text-xs text-danger-ink"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
            <span className="min-w-0 break-words">{encodeError || zipError}</span>
          </div>
          <button
            type="button"
            onClick={encodeError ? retryEncoding : downloadStarterZip}
            disabled={!encodeError && (matrixBusy || isExportingZip || isEncoding)}
            className="inline-flex h-6 shrink-0 items-center rounded-xs border border-danger-edge bg-danger-surface px-2.5 text-xs font-semibold text-white transition hover:bg-danger-edge"
          >
            {encodeError ? '再試行' : 'ZIPを再試行'}
          </button>
          {!encodeError && (
            <button type="button" onClick={dismissZipError} aria-label="ZIPエラーを閉じる" className="h-6 w-6 shrink-0 p-1">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-danger-edge bg-danger-surface px-3 py-2 text-xs text-danger-ink"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
            <span className="break-words">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={dismissLoadError}
            aria-label="エラーを閉じる"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-xs text-danger-ink transition hover:bg-danger-surface hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showResume ? (
        <ResumeProject recovery={recovery} loading={loadingFile} />
      ) : !media ? (
        <CanvasViewport
          onStartText={() => handleLoadFile('text-only')}
          media={null}
          prepared={null}
          settings={settings}
          previewTheme={previewTheme}
          sourceView={sourceView}
          eyedropperActive={false}
          hasOpaqueBg={false}
          aiCutoutStatus={aiCutoutStatus}
          loadingFile={loadingFile}
          gifResult={null}
          pngResult={null}
          onChangeTheme={setPreviewTheme}
          onChangeSourceView={setSourceView}
          onOpenCropEditor={openCropEditor}
          onToggleEyedropper={setEyedropperActive}
          onPickBgColor={pickBgColorFromHex}
          onRunAutoCutout={runAutoCutout}
          onOpenMaskBrush={openMaskBrushEditor}
          onUpdateSettings={updateSettings}
          onFilesSelected={loadFiles}
          onPickNewFile={openFilePicker}
          onLoadSample={loadSample}
        />
      ) : cropEditMode && uncroppedBaseCanvas ? (
        <CropEditorCanvas
          media={media}
          uncroppedCanvas={uncroppedBaseCanvas}
          initialCropRect={settings.cropRect}
          isInitialCrop={isInitialCrop}
          onDraftDirtyChange={setCropDraftDirty}
          onApplyCrop={applyCrop}
          onSkipOrCancel={skipOrCancelCrop}
          onSelectPdfPage={selectPdfPage}
        />
      ) : maskEditMode && rawBaseCanvas && cutoutMask ? (
        <MaskEditorCanvas
          rawBaseCanvas={rawBaseCanvas}
          cutoutMask={cutoutMask}
          maskRevision={maskRevision}
          settings={settings}
          canUndo={canUndoMask}
          canRedo={canRedoMask}
          onPushUndoSnapshot={() => pushMaskUndoSnapshot(false)}
          onMaskMutated={notifyMaskMutated}
          onUndo={undoMask}
          onRedo={redoMask}
          onInvertMask={invertMask}
          onResetManualBrush={resetManualBrush}
          onUpdateSettings={updateSettings}
          onExit={() => setMaskEditMode(false)}
        />
      ) : !prepared || !stillPrepared ? null : activeTab === 'editor' ? (
        <div className="studio-workspace flex min-h-0 flex-1 flex-col lg:flex-row">
          <MotionPresetDock
            stillPrepared={stillPrepared}
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            hasCustomDuration={hasCustomDuration}
            onSelectAnimation={(anim) => {
              setMaskEditMode(false);
              selectAnimation(anim);
            }}
          />

          <CanvasViewport
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            sourceView={isEncoding ? 'live' : sourceView}
            history={history}
            decodedGif={isEncoding ? null : decodedGif}
            eyedropperActive={eyedropperActive}
            hasOpaqueBg={hasOpaqueBg}
            aiCutoutStatus={aiCutoutStatus}
            loadingFile={loadingFile}
            gifResult={gifResult}
            pngResult={pngResult}
            onChangeTheme={setPreviewTheme}
            onChangeSourceView={setSourceView}
            onOpenCropEditor={openCropEditor}
            onToggleEyedropper={setEyedropperActive}
            onPickBgColor={pickBgColorFromHex}
            onRunAutoCutout={runAutoCutout}
            onOpenMaskBrush={openMaskBrushEditor}
            onUpdateSettings={updateSettings}
            onFilesSelected={loadFiles}
            onPickNewFile={openFilePicker}
            onLoadSample={loadSample}
          />

          <InspectorDock
            hasOpaqueBg={hasOpaqueBg}
            onOpenSpeedCompare={openSpeedCompare}
            onResetDuration={hasCustomDuration ? () => selectAnimation(settings.animation, true) : undefined}
            previousNames={recovery.recent.map(entry => entry.name)}
            suggestedOutline={isEncoding || prepared.bbox.isEmpty ? undefined : suggestedOutline}
            media={media}
            settings={settings}
            autoEmojiName={autoEmojiName}
            isCustomEmojiName={isCustomEmojiName}
            gifResult={gifResult}
            eyedropperActive={eyedropperActive}
            maskEditMode={maskEditMode}
            cutoutMask={cutoutMask}
            aiCutoutStatus={aiCutoutStatus}
            onChangeEmojiName={setCustomEmojiName}
            onResetEmojiName={resetEmojiNameToAuto}
            onToggleEyedropper={setEyedropperActive}
            onRunAutoCutout={runAutoCutout}
            onToggleMaskEdit={() => {
              if (maskEditMode) setMaskEditMode(false);
              else openMaskBrushEditor();
            }}
            onClearCutoutMask={clearCutoutMask}
            onUpdateSettings={updateSettings}
            onTogglePsdLayer={togglePsdLayer}
            onHideLikelyPsdBackground={hideLikelyPsdBackground}
            onSelectPdfPage={selectPdfPage}
          />
        </div>
      ) : (
        <SpeedMatrixView
          stillPrepared={stillPrepared}
          selectedIds={compareOriginal && settings.animation === 'original' ? originalSpeedIds : speedIds}
          onChangeSelectedIds={compareOriginal && settings.animation === 'original' ? setOriginalSpeedIds : setSpeedIds}
          compareOriginal={compareOriginal}
          onChangeCompareOriginal={setCompareOriginal}
          onPickOriginalSpeed={speed => {
            updateSettings({ originalSpeed: speed });
            setActiveTab('editor');
          }}
          media={media}
          processing={loadingFile || aiCutoutStatus.running || isExportingZip}
          onBusyChange={setMatrixBusy}
          prepared={prepared}
          settings={settings}
          previewTheme={previewTheme}
          onChangeTheme={setPreviewTheme}
          onPickSpeed={(dur) => {
            if (
              settings.animation === 'static' ||
              settings.animation === 'original'
            ) {
              selectAnimation('spin');
            }
            updateSettings({ durationSec: dur });
            setActiveTab('editor');
          }}
          onExportComplete={notifyExportComplete}
        />
      )}

      </div>

      {media && prepared && stillPrepared && (
        <>
          <PackDialog open={dialog === 'pack'} onClose={() => setDialog(null)}
            media={media} prepared={stillPrepared} settings={settings}
            pack={pack} onChange={setPack} onExportComplete={notifyExportComplete} />
          <TileDialog open={dialog === 'tiles'} onClose={() => setDialog(null)}
            prepared={prepared} settings={settings} onExportComplete={notifyExportComplete} />
        </>
      )}
      {multipleFiles.length > 0 && (
        <MultiImageDialog files={multipleFiles} settings={settings}
          onClose={() => setMultipleFiles([])} onExportComplete={notifyBatchComplete}
          onOpenGif={loadUserFile} />
      )}

      <OnboardingTour
        textOnly={media?.textOnly}
        phase={visibleTour}
        stepIndex={tourStep}
        onStepChange={setTourStep}
        onStartSampleTour={handleStartSampleTour}
        onClose={handleCloseTour}
      />
    </div>
  );
}

export default App;
