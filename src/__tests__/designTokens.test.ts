import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../components/', import.meta.url);
const sources = readdirSync(dir).filter(name => name.endsWith('.tsx'))
  .map(name => ({ name, text: readFileSync(new URL(name, dir), 'utf-8') }));
const css = readFileSync(new URL('../index.css', import.meta.url), 'utf-8');

function offenders(pattern: RegExp) {
  return sources.flatMap(({ name, text }) => [...text.matchAll(pattern)].map(match => `${name}: ${match[0]}`));
}

describe('デザインの定義値', () => {
  it('editor overlays draw with theme colours, not hex literals', () => {
    const mask = sources.find(source => source.name === 'MaskEditorCanvas.tsx')!;
    expect(mask.text.match(/#[0-9A-Fa-f]{6}\b/g) ?? []).toEqual([]);
  });

  it('components name theme colours instead of writing hex values in class names', () => {
    expect(offenders(/[a-z]-\[#[0-9A-Fa-f]{3,8}\]/g)).toEqual([]);
    // Tailwind's own palette would bypass the theme just the same.
    expect(offenders(/\b(?:bg|text|border|ring|accent|outline)-(?:red|blue|green|emerald|amber|gray|slate|zinc)-\d{2,3}\b/g)).toEqual([]);
  });

  it('components use the two named corner sizes and never text below 12px', () => {
    expect(offenders(/\brounded(?:-[tblr]{1,2})?-\[[^\]]+\]/g)).toEqual([]);
    const small = offenders(/\btext-\[(\d+(?:\.\d+)?)px\]/g).filter(line => parseFloat(line.split('text-[')[1]) < 12);
    expect(small).toEqual([]);
  });

  it('components ask through the shared confirmation dialog, not the browser prompt', () => {
    expect(offenders(/window\.(?:confirm|alert|prompt)\(/g).filter(line => !line.startsWith('ConfirmDialog.tsx'))).toEqual([]);
  });

  it('the stylesheet takes its colours from the theme block', () => {
    const [, afterTheme] = css.split(/@theme\s*\{[^}]*\}/);
    expect(afterTheme).toBeTruthy();
    expect(afterTheme.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []).toEqual([]);
  });
});
