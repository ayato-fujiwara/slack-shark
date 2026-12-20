import { z } from 'zod';
import { ORIGINAL_EFFECTS, type AnimationId, type EditorSettings } from '../../types/emoji';
import { ANIMATION_PRESETS, SPEED_PRESETS } from '../animations/registry';
import { loadMediaFile } from '../loaders';
import { PSD_MAX_DIMENSION } from '../loaders/psdLoader';
import { MAX_OFFSET_PX } from '../previewPosition';
import { clampCropRect } from '../processing/crop';
import type { Project, ProjectHeader, RestoredProject } from './project';

const magic = new TextEncoder().encode('SLACKSHARK\n');
const prefixLength = magic.length + 4;
const maxHeader = 1024 * 1024;
const invalid = () => new Error('プロジェクトが破損しているか、Slack Shark のファイルではありません。');
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
const dimension = integer(1, PSD_MAX_DIMENSION);
const duration = z.number().min(0.2).max(4);
const animation = z.custom<AnimationId>(v => ANIMATION_PRESETS.some(p => p.id === v));
const speedIds = z.array(z.string().refine(id => SPEED_PRESETS.some(p => p.id === id)))
  .max(SPEED_PRESETS.length).refine(ids => new Set(ids).size === ids.length);

const settingsSchema: z.ZodType<EditorSettings> = z.object({
  animation,
  durationSec: duration,
  originalSpeed: z.number().min(0.5).max(2).optional(),
  originalStart: z.number().int().nonnegative().optional(),
  originalEnd: z.number().int().nonnegative().optional(),
  originalEffects: z.array(z.enum(ORIGINAL_EFFECTS)).max(ORIGINAL_EFFECTS.length)
    .refine(effects => new Set(effects).size === effects.length).optional(),
  stamp: z.object({
    text: z.string().max(64).regex(/^[^\r\n]*$/),
    position: z.enum(['top', 'center', 'bottom']),
    color,
    outline: z.enum(['black', 'white']),
    size: integer(20, 100),
    font: z.enum(['gothic', 'rounded', 'pop']).optional(),
    gradientColor: color.optional(),
    doubleOutline: z.boolean().optional(),
    singleLine: z.boolean().optional(),
  }).optional(),
  direction: z.enum(['ccw', 'cw']),
  intensity: integer(20, 180),
  easing: z.enum(['linear', 'ease-in-out']),
  cropRect: z.object({
    x: integer(0, PSD_MAX_DIMENSION), y: integer(0, PSD_MAX_DIMENSION),
    width: dimension, height: dimension,
  }).nullable(),
  fitMode: z.enum(['auto-mec', 'bbox', 'manual']),
  autoTrim: z.boolean(),
  paddingPx: integer(0, 24),
  scale: z.number().min(0.4).max(2),
  offsetX: integer(-MAX_OFFSET_PX, MAX_OFFSET_PX),
  offsetY: integer(-MAX_OFFSET_PX, MAX_OFFSET_PX),
  baseRotationDeg: integer(-180, 180),
  flipH: z.boolean(),
  flipV: z.boolean(),
  cutoutEnabled: z.boolean(),
  cutoutModel: z.enum(['isnet_quint8', 'isnet_fp16']),
  cutoutThreshold: integer(5, 95),
  cutoutExpandPx: integer(-10, 10),
  cutoutFeatherPx: integer(0, 6),
  bgRemoveMode: z.enum(['none', 'flood-corners', 'color-key']),
  bgColorHex: color,
  bgTolerance: integer(1, 60),
  bgEdgeCleanup: z.boolean(),
  outlineMode: z.enum(['none', 'white', 'black', 'custom']),
  outlineColor: color,
  outlineWidth: z.number().min(1).max(8),
  brightness: integer(50, 160),
  contrast: integer(50, 160),
  saturation: integer(0, 200),
  hueShift: integer(-180, 180),
  alphaThreshold: integer(20, 235),
  autoOptimize128KB: z.boolean(),
  frameCountMode: z.enum(['auto', 'manual']),
  manualFrames: integer(6, 50),
  maxColors: z.number().refine(n => [16, 32, 64, 128, 256].includes(n)),
  supersample: z.boolean(),
  dither: z.boolean(),
  selectedGifFrameIndex: z.number().int().nonnegative(),
  emojiName: z.string().regex(/^[a-z0-9_-]*$/),
});

const headerSchema: z.ZodType<ProjectHeader> = z.object({
  version: z.literal(1),
  textOnly: z.boolean().optional(),
  fileName: z.string().min(1).max(1024),
  baseName: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  type: z.string().max(256),
  sourceBytes: z.number().int().positive().safe(),
  width: dimension,
  height: dimension,
  page: z.number().int().nonnegative(),
  layers: z.array(z.boolean()),
  maskChannels: z.union([z.literal(0), z.literal(2), z.literal(3)]),
  settings: settingsSchema,
  isCustomEmojiName: z.boolean(),
  hasCustomDuration: z.boolean(),
  speedIds: speedIds.optional(),
  originalSpeedIds: speedIds.optional(),
  compareOriginal: z.boolean().optional(),
  pack: z.object({
    prefix: z.string().max(64),
    items: z.array(z.object({
      animation: animation.refine(id => id !== 'original'),
      durationSec: duration,
      name: z.string().max(64),
    })).max(ANIMATION_PRESETS.length - 1)
      .refine(items => new Set(items.map(i => i.animation)).size === items.length),
  }).optional(),
  activeTab: z.enum(['editor', 'speed-compare']),
  previewTheme: z.enum(['light', 'dark', 'split', 'checker']),
  sourceView: z.enum(['live', 'encoded']),
  maskEditMode: z.boolean(),
});

function validateHeader(data: unknown): ProjectHeader {
  if (data && typeof data === 'object' && 'version' in data && data.version !== 1) {
    throw new Error('このバージョンのプロジェクトには対応していません。');
  }
  const parsed = headerSchema.safeParse(data);
  if (!parsed.success) throw invalid();
  const h = parsed.data;
  if (!h.maskChannels && (h.settings.cutoutEnabled || h.maskEditMode)) throw invalid();
  const rect = h.settings.cropRect;
  if (rect) {
    const bounded = clampCropRect(rect, h.width, h.height);
    if (rect.width !== bounded.width || rect.height !== bounded.height ||
        rect.x !== bounded.x || rect.y !== bounded.y) throw invalid();
  }
  return h;
}

// CRC-32 over the entire payload detects accidental damage to image and mask
// bytes as well as JSON. Stream instead of copying a potentially large PSD.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

async function checksum(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = -1;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) crc = table[(crc ^ value[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

function uint32(n: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, n);
  return bytes;
}

function validateSizes(header: ProjectHeader, source: Blob, mask: Blob | null) {
  if (!(source instanceof Blob) || source.size !== header.sourceBytes ||
      (mask !== null && !(mask instanceof Blob)) ||
      (mask?.size ?? 0) !== header.width * header.height * header.maskChannels) throw invalid();
}

// Magic, big-endian JSON byte length, UTF-8 JSON, original file, raw mask planes, CRC.
export async function encodeProject(project: Project): Promise<Blob> {
  const { header, source, mask } = project;
  validateHeader(header);
  validateSizes(header, source, mask);
  const json = new TextEncoder().encode(JSON.stringify(header));
  if (json.length > maxHeader) throw new Error('プロジェクトの設定データが大きすぎます。');
  const payload = new Blob([magic, uint32(json.length), json, source, mask ?? '']);
  return new Blob([payload, uint32(await checksum(payload))], { type: 'application/octet-stream' });
}

export async function decodeProject(file: Blob): Promise<Project> {
  const prefix = new Uint8Array(await file.slice(0, prefixLength).arrayBuffer());
  if (prefix.length !== prefixLength || !magic.every((b, i) => b === prefix[i])) throw invalid();
  const length = new DataView(prefix.buffer).getUint32(magic.length);
  const offset = prefixLength + length;
  if (length > maxHeader || offset + 4 >= file.size) throw invalid();
  const text = await file.slice(prefixLength, offset).text();
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw invalid(); }
  const header = validateHeader(data);
  const end = offset + header.sourceBytes;
  if (end + header.width * header.height * header.maskChannels + 4 !== file.size) throw invalid();
  const expected = new DataView(await file.slice(-4).arrayBuffer()).getUint32(0);
  if (await checksum(file.slice(0, -4)) !== expected) throw invalid();
  return {
    header,
    source: file.slice(offset, end, header.type),
    mask: header.maskChannels ? file.slice(end, -4) : null,
  };
}

// Decode into a candidate first. No active editor state is touched on failure.
export async function restoreProject(project: Project): Promise<RestoredProject> {
  const header = validateHeader(project.header);
  const { width, height, fileName, type, page, layers, settings } = header;
  validateSizes(header, project.source, project.mask);
  // IndexedDB preserves the original File. Reuse it so resuming is read-only
  // and changing a setting doesn't write all of the image bytes again.
  const sourceFile = project.source instanceof File && project.source.name === fileName &&
    project.source.type === type ? project.source : new File([project.source], fileName, { type });
  const loaded = await loadMediaFile(sourceFile);
  try {
    if (page >= (loaded.pageCount ?? 1) || layers.length !== (loaded.psdLayers?.length ?? 0) ||
        settings.selectedGifFrameIndex >= (loaded.frames?.length ?? 1) ||
        (settings.originalEnd ?? 0) >= (loaded.frames?.length ?? 1) ||
        (settings.originalStart ?? 0) > (settings.originalEnd ?? (loaded.frames?.length ?? 1) - 1) ||
        (settings.animation === 'original' && (loaded.frames?.length ?? 0) < 2)) throw invalid();
    if (page > 0) {
      if (!loaded.renderPage) throw invalid();
      loaded.canvas = await loaded.renderPage(page);
      loaded.currentPage = page;
      loaded.width = loaded.canvas.width;
      loaded.height = loaded.canvas.height;
    }
    if (width !== loaded.width || height !== loaded.height) throw invalid();
    loaded.psdLayers?.forEach((layer, index) => { layer.visible = layers[index]; });
    const planes = project.mask && new Uint8Array(await project.mask.arrayBuffer());
    const n = width * height;
    return {
      header,
      media: { ...loaded, textOnly: header.textOnly, baseName: header.baseName, sourceFile },
      master: planes ? {
        width, height,
        manualKeep: planes.subarray(0, n),
        manualErase: planes.subarray(n, 2 * n),
        aiAlpha: header.maskChannels === 3 ? planes.subarray(2 * n) : null,
      } : null,
    };
  } catch (error) {
    loaded.dispose?.();
    throw error;
  }
}
