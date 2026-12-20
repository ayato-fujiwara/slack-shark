import { describe, expect, it, vi } from 'vitest';
import type { LoadedMedia, StudioMedia } from '../types/emoji';
import { createDefaultSettings } from '../lib/animations/registry';
import { loadMediaFile } from '../lib/loaders';
import { createCutoutMask } from '../lib/processing/cutoutMask';
import { captureProject, packMask, type EditorState } from '../lib/projects/project';
import { decodeProject, encodeProject, restoreProject } from '../lib/projects/projectFile';

vi.mock('../lib/loaders', () => ({ loadMediaFile: vi.fn() }));

const width = 40;
const height = 32;
const bytes = new Uint8Array([0, 1, 255, 0, 3, 128]);
const canvas = { width, height } as HTMLCanvasElement;
function media(extra: Partial<LoadedMedia> = {}): StudioMedia {
  const fileName = 'サメ🦈.png';
  return {
    fileName, baseName: 'shark', width, height, canvas, format: 'png',
    sourceFile: new File([bytes], fileName, { type: 'image/png' }), ...extra,
  };
}

function editor(): EditorState {
  return {
    settings: {
      ...createDefaultSettings('shark'), animation: 'bounce', intensity: 155,
      durationSec: 1.23, emojiName: 'my_shark', offsetX: -3, flipH: true,
      outlineMode: 'white', outlineWidth: 2.5,
      cropRect: { x: 8, y: 8, width: 16, height: 16 },
    },
    isCustomEmojiName: true, hasCustomDuration: true, activeTab: 'speed-compare',
    previewTheme: 'split', sourceView: 'encoded', maskEditMode: false,
  };
}

describe('editable Slack Shark projects', () => {
  it('round trips UTF-8 metadata, settings, names and the exact original bytes', async () => {
    const project = captureProject(media(), editor(), null);
    const decoded = await decodeProject(await encodeProject(project));
    expect(decoded.header).toEqual(project.header);
    expect(decoded.mask).toBeNull();
    vi.mocked(loadMediaFile).mockResolvedValueOnce(media({ baseName: 'custom_emoji' }));
    const restored = await restoreProject(decoded);
    expect(restored.media.baseName).toBe('shark');
    expect(restored.media.sourceFile.name).toBe('サメ🦈.png');
    expect(restored.media.sourceFile.type).toBe('image/png');
    expect(new Uint8Array(await restored.media.sourceFile.arrayBuffer())).toEqual(bytes);
    expect(restored.master).toBeNull();
  });

  it.each([false, true])('preserves strokes outside the crop and freezes mask bytes (AI %s)', async ai => {
    const mask = createCutoutMask(width, height, ai ? new Uint8Array(width * height).fill(173) : null);
    mask.manualKeep[0] = 253;
    mask.manualErase[9 * width + 9] = 172;
    const state = editor();
    state.settings.cutoutEnabled = true;
    state.maskEditMode = true;
    state.activeTab = 'editor';
    const project = captureProject(media(), state, packMask(mask));
    mask.manualKeep.fill(0);
    mask.manualErase.fill(0);
    mask.aiAlpha?.fill(0);
    vi.mocked(loadMediaFile).mockResolvedValueOnce(media());
    const restored = await restoreProject(await decodeProject(await encodeProject(project)));
    expect(restored.header.maskEditMode).toBe(true);
    expect(restored.master?.manualKeep[0]).toBe(253);
    expect(restored.master?.manualErase[9 * width + 9]).toBe(172);
    if (ai) expect(restored.master?.aiAlpha?.[width * height - 1]).toBe(173);
    else expect(restored.master?.aiAlpha).toBeNull();
  });

  it('reuses a stored File so a second tab can resume without a write', async () => {
    const project = captureProject(media(), editor(), null);
    vi.mocked(loadMediaFile).mockResolvedValueOnce(media());
    const { media: resumed } = await restoreProject(project);
    expect(resumed.sourceFile).toBe(project.source);
    expect(captureProject(resumed, editor(), null).source).toBe(project.source);
  });

  it('renders the chosen PDF page before checking dimensions', async () => {
    const renderPage = vi.fn().mockResolvedValue(canvas);
    const pdf = media({ format: 'pdf', pageCount: 3, currentPage: 2, renderPage });
    vi.mocked(loadMediaFile).mockResolvedValueOnce({ ...pdf, currentPage: 0, width: 80 });
    const result = await restoreProject(captureProject(pdf, editor(), null));
    expect(renderPage).toHaveBeenCalledWith(2);
    expect(result.media.currentPage).toBe(2);
    expect(result.media.width).toBe(width);
  });

  it('restores PSD layer visibility in source order', async () => {
    const layer = {
      id: 'a', name: 'shark', visible: true, opacity: 1,
      left: 0, top: 0, canvas, isLikelyBackground: false,
    };
    const psd = media({ format: 'psd', psdLayers: [layer, { ...layer, id: 'b', visible: false }] });
    vi.mocked(loadMediaFile).mockResolvedValueOnce({
      ...psd, psdLayers: [{ ...layer, visible: false }, { ...layer, id: 'b' }],
    });
    const result = await restoreProject(captureProject(psd, editor(), null));
    expect(result.media.psdLayers?.map(l => l.visible)).toEqual([true, false]);
  });

  it('checks the chosen GIF frame against the original frames', async () => {
    const gif = media({ format: 'gif', frames: [{ canvas, delayMs: 10 }, { canvas, delayMs: 50 }] });
    const state = editor();
    state.settings.animation = 'original';
    state.settings.selectedGifFrameIndex = 1;
    const project = captureProject(gif, state, null);
    vi.mocked(loadMediaFile).mockResolvedValueOnce(gif).mockResolvedValueOnce(media());
    const result = await restoreProject(project);
    expect(result.header.settings.selectedGifFrameIndex).toBe(1);
    await expect(restoreProject(project)).rejects.toThrow(/破損/);
  });

  it('retains a source clip, a custom rate, layered effects and independent speed selections', async () => {
    const gif = media({ format: 'gif', frames: [100, 200, 700].map(delayMs => ({ canvas, delayMs })) });
    const state = editor();
    state.settings = {
      ...state.settings, animation: 'original', originalStart: 1, originalEnd: 2,
      originalSpeed: 1.35, originalEffects: ['party', 'hearts'], selectedGifFrameIndex: 1,
    };
    const project = captureProject(gif, {
      ...state, speedIds: ['standard'], originalSpeedIds: ['turbo'], compareOriginal: true,
    }, null);
    vi.mocked(loadMediaFile).mockResolvedValueOnce(gif);
    const restored = await restoreProject(await decodeProject(await encodeProject(project)));
    expect(restored.header).toEqual(project.header);
  });

  it.each([
    { originalEnd: 3 }, { originalStart: 2, originalEnd: 1 }, { originalSpeed: 0.45 },
    { originalSpeed: 2.1 }, { originalEffects: ['spin'] }, { originalEffects: ['party', 'party'] },
  ])('rejects invalid original GIF settings (%o)', async patch => {
    const gif = media({ format: 'gif', frames: [100, 200, 700].map(delayMs => ({ canvas, delayMs })) });
    const state = editor();
    Object.assign(state.settings, { animation: 'original', ...patch });
    vi.mocked(loadMediaFile).mockResolvedValue(gif);
    await expect(restoreProject(captureProject(gif, state, null))).rejects.toThrow(/破損/);
  });

  it.each([{ page: 1 }, { width: 41 }, { layers: [true] }])('disposes a mismatched source (%o)', async patch => {
    const dispose = vi.fn();
    vi.mocked(loadMediaFile).mockResolvedValueOnce(media({ dispose }));
    const project = captureProject(media(), editor(), null);
    Object.assign(project.header, patch);
    await expect(restoreProject(project)).rejects.toThrow(/破損/);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it.each([
    { animation: 'unknown' }, { durationSec: 400 }, { emojiName: '../bad' },
    { outlineColor: '#xyzxyz' }, { cutoutEnabled: true },
    { cropRect: { x: width - 1, y: 0, width: 16, height: 16 } },
  ])('rejects invalid settings in a browser draft (%o)', async patch => {
    const project = captureProject(media(), editor(), null);
    Object.assign(project.header.settings, patch);
    await expect(restoreProject(project)).rejects.toThrow(/破損/);
  });

  it('rejects future versions, truncated files, unrelated files and invalid mask lengths', async () => {
    const project = captureProject(media(), editor(), null);
    const file = await encodeProject(project);
    await expect(decodeProject(file.slice(0, -1))).rejects.toThrow(/破損/);
    await expect(decodeProject(new Blob(['not a project']))).rejects.toThrow(/破損/);
    await expect(encodeProject({ ...project, mask: new Blob(['x']) })).rejects.toThrow(/破損/);
    Object.assign(project.header, { version: 2 });
    await expect(restoreProject(project)).rejects.toThrow(/バージョン/);
  });

  it('detects bit errors even when the source and mask still have the right length', async () => {
    const mask = packMask(createCutoutMask(width, height))!;
    const file = await encodeProject(captureProject(media(), editor(), mask));
    for (const offset of [file.size - 5, file.size - 5 - mask.size]) {
      const data = new Uint8Array(await file.arrayBuffer());
      data[offset] ^= 1;
      await expect(decodeProject(new Blob([data]))).rejects.toThrow(/破損/);
    }
  });
});
