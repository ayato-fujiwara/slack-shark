import roundedFontUrl from '@fontsource/m-plus-rounded-1c/files/m-plus-rounded-1c-japanese-800-normal.woff2?url';
import popFontUrl from '@fontsource/mochiy-pop-one/files/mochiy-pop-one-japanese-400-normal.woff2?url';
import type { EditorSettings, StampSettings } from '../../types/emoji';

export const DEFAULT_STAMP: StampSettings = {
  text: '', position: 'bottom', size: 80, color: '#FFFFFF', outline: 'black',
};
export const STAMP_LIMIT = 6;

export function hasStamp({ stamp }: Pick<EditorSettings, 'stamp'>): boolean {
  return Boolean(stamp?.text.trim());
}

// Limit complete user-perceived characters, including dakuten and joined emoji.
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ja', { granularity: 'grapheme' })
  : null;

export function stampCharacters(value: string): string[] {
  const text = value.replace(/[\r\n]/g, '').normalize();
  const units = segmenter?.segment(text) ?? text;
  const result: string[] = [];
  let length = 0;
  for (const unit of units) {
    const character = typeof unit === 'string' ? unit : unit.segment;
    if (result.length >= STAMP_LIMIT || length + character.length > 64) break;
    result.push(character);
    length += character.length;
  }
  return result;
}

export function stampLines(stamp: StampSettings) {
  const chars = stampCharacters(stamp.text.trim());
  if (chars.length < 4 || stamp.singleLine) return [chars.join('')];
  const split = Math.ceil(chars.length / 2);
  return [chars.slice(0, split).join('').trim(), chars.slice(split).join('').trim()].filter(Boolean);
}

const fonts = {
  gothic: '800 128px "Hiragino Sans", "Yu Gothic", "Noto Sans JP", "Noto Sans CJK JP", sans-serif',
  rounded: '800 128px "M PLUS Rounded 1c", "Hiragino Maru Gothic ProN", "Arial Rounded MT Bold", sans-serif',
  pop: '400 128px "Mochiy Pop One", "Hiragino Maru Gothic ProN", "Hiragino Sans", "Yu Gothic", sans-serif',
};

// Bundled typefaces are about 1 MB each, so each is fetched the first time it
// is used. Until it arrives the text is drawn with the fallback and not cached;
// the epoch tells previews and exports to draw again once the real glyphs exist.
const webFonts: Partial<Record<keyof typeof fonts, {
  family: string; weight: string; url: string; state: 'idle' | 'loading' | 'ready' | 'failed';
}>> = {
  rounded: { family: 'M PLUS Rounded 1c', weight: '800', url: roundedFontUrl, state: 'idle' },
  pop: { family: 'Mochiy Pop One', weight: '400', url: popFontUrl, state: 'idle' },
};
let fontEpoch = 0;
const fontListeners = new Set<() => void>();
const bumpFontEpoch = () => {
  fontEpoch++;
  fontListeners.forEach(listener => listener());
};

export function subscribeStampFont(listener: () => void) {
  fontListeners.add(listener);
  return () => { fontListeners.delete(listener); };
}
export const getStampFontEpoch = () => fontEpoch;

/** Starts loading the typeface if needed. Returns true while it is still on its way. */
function fontPendingFor(font: keyof typeof fonts) {
  const web = webFonts[font];
  if (!web || typeof FontFace === 'undefined') return false;
  if (web.state === 'idle') {
    web.state = 'loading';
    new FontFace(web.family, `url(${web.url}) format("woff2")`, { weight: web.weight }).load().then(face => {
      document.fonts.add(face);
      web.state = 'ready';
    }, () => {
      web.state = 'failed';
      // Offline before the first use: try again when the connection returns.
      window.addEventListener('online', () => { web.state = 'idle'; bumpFontEpoch(); }, { once: true });
    }).finally(bumpFontEpoch);
  }
  return web.state === 'loading';
}

// Stamp settings are immutable. Share the raster across live frames, motion
// tiles and export jobs, without retaining it after the user edits the text.
const layers = new WeakMap<StampSettings, HTMLCanvasElement>();
const SIDE = 512;
const MARGIN = 16;

export function getStampCanvas(stamp?: StampSettings) {
  if (!stamp?.text.trim()) return;
  const cached = layers.get(stamp);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('スタンプ文字を描画できませんでした。');

  const font = stamp.font ?? 'gothic';
  const fontPending = fontPendingFor(font);
  ctx.font = fonts[font];
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const stroke = stamp.doubleOutline ? 26 : 16;
  let height = 0;
  const lines = stampLines(stamp).map(text => {
    const m = ctx.measureText(text);
    const x = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
    const y = height + stroke / 2 + m.actualBoundingBoxAscent;
    height = y + m.actualBoundingBoxDescent + stroke / 2;
    return { text, x, y, width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight + stroke };
  });
  const width = Math.max(...lines.map(line => line.width));
  // Fit the actual ink (including its outline), not the advance width. An
  // identical percentage of the available square works for one to six glyphs.
  const scale = (SIDE - MARGIN * 2) * (stamp.size / 100) / Math.max(width, height);
  const inset = MARGIN + height * scale / 2;
  const centerY = stamp.position === 'top' ? inset
    : stamp.position === 'bottom' ? SIDE - inset : SIDE / 2;
  ctx.translate(SIDE / 2, centerY);
  ctx.scale(scale, scale);
  ctx.translate(0, -height / 2);
  const outline = (color: string | CanvasGradient, lineWidth: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    for (const { text, x, y } of lines) ctx.strokeText(text, x, y);
  };
  const dark = stamp.outline === 'black';
  if (stamp.doubleOutline) outline(dark ? '#FFFFFF' : '#11151C', stroke);
  outline(dark ? '#11151C' : '#FFFFFF', stamp.doubleOutline ? 12 : 16);
  if (stamp.gradientColor) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, stamp.color);
    gradient.addColorStop(1, stamp.gradientColor);
    ctx.fillStyle = gradient;
  } else {
    ctx.fillStyle = stamp.color;
  }
  for (const { text, x, y } of lines) ctx.fillText(text, x, y);
  if (!fontPending) layers.set(stamp, canvas);
  return canvas;
}

// For text-only creations the layer itself is the moving subject. Frame it
// as a full square so automatic trimming doesn't undo the chosen size/position.
export function stampSubject<T extends HTMLCanvasElement | ImageBitmap>(canvas: T) {
  const cx = SIDE / 2;
  const cy = SIDE / 2;
  return {
    canvas,
    bbox: {
      minX: 0, minY: 0, maxX: SIDE - 1, maxY: SIDE - 1,
      width: SIDE, height: SIDE, cx, cy, isEmpty: false,
    },
    mec: { cx, cy, radius: Math.hypot(cx, cy) },
  };
}
