import type { CutoutMaskData, EditorSettings, EmojiPack, PreviewTheme, StudioMedia, StudioTab } from '../../types/emoji';

export const PROJECT_EXTENSION = '.slackshark';

export interface EditorState {
  settings: EditorSettings;
  isCustomEmojiName: boolean;
  hasCustomDuration: boolean;
  pack?: EmojiPack;
  speedIds?: string[];
  originalSpeedIds?: string[];
  compareOriginal?: boolean;
  activeTab: StudioTab;
  previewTheme: PreviewTheme;
  sourceView: 'live' | 'encoded';
  maskEditMode: boolean;
}

export interface ProjectHeader extends EditorState {
  version: 1;
  textOnly?: boolean;
  fileName: string;
  baseName: string;
  type: string;
  sourceBytes: number;
  width: number;
  height: number;
  page: number;
  layers: boolean[];
  maskChannels: 0 | 2 | 3;
}

export interface Project {
  header: ProjectHeader;
  source: Blob;
  mask: Blob | null;
}

export interface RestoredProject {
  media: StudioMedia;
  header: ProjectHeader;
  master: CutoutMaskData | null;
}

// Freeze the entire source-space mask, including the parts outside the crop.
// Blobs are immutable, so subsequent strokes can't affect a pending save.
export function packMask(mask: CutoutMaskData | null): Blob | null {
  if (!mask) return null;
  const { manualKeep, manualErase, aiAlpha } = mask;
  const planes = aiAlpha ? [manualKeep, manualErase, aiAlpha] : [manualKeep, manualErase];
  return new Blob(planes.map(plane => plane.buffer instanceof ArrayBuffer
    ? new Uint8Array(plane.buffer, plane.byteOffset, plane.byteLength)
    : plane.slice()));
}

export function captureProject(media: StudioMedia, state: EditorState, mask: Blob | null): Project {
  const { sourceFile, fileName, baseName, width, height } = media;
  return {
    header: {
      ...state, textOnly: media.textOnly, version: 1, fileName, baseName, width, height,
      type: sourceFile.type,
      sourceBytes: sourceFile.size,
      page: media.currentPage ?? 0,
      layers: media.psdLayers?.map(layer => layer.visible) ?? [],
      maskChannels: !mask ? 0 : mask.size === 2 * width * height ? 2 : 3,
    },
    source: sourceFile,
    mask,
  };
}
