const linear = Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const luminance = (r: number, g: number, b: number) =>
  linear[r] * 0.2126 + linear[g] * 0.7152 + linear[b] * 0.0722;
const dark = luminance(26, 29, 33);

// A hint only. Use the opaque side of the silhouette so that anti-aliasing
// and large, uniform interiors don't skew the result.
export function suggestOutline(frames: Uint8ClampedArray[], width: number, height: number) {
  let edges = 0;
  let darkMatches = 0;
  let lightMatches = 0;
  const row = 4 * width;
  for (const rgba of frames) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * row + x * 4;
        if (rgba[i + 3] < 128) continue;
        if (x && y && x < width - 1 && y < height - 1 &&
            rgba[i - 1] >= 128 && rgba[i + 7] >= 128 &&
            rgba[i - row + 3] >= 128 && rgba[i + row + 3] >= 128) continue;
        edges++;
        const l = luminance(rgba[i], rgba[i + 1], rgba[i + 2]);
        if ((Math.max(l, dark) + 0.05) / (Math.min(l, dark) + 0.05) < 1.8) darkMatches++;
        if (1.05 / (l + 0.05) < 1.8) lightMatches++;
      }
    }
  }
  if (edges < 8) return;
  if (darkMatches > edges / 2) return 'white';
  if (lightMatches > edges / 2) return 'black';
}
