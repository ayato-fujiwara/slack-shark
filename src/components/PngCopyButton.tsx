import { useEffect, useState } from 'react';
import { outputProblem } from '../lib/export/outputCheck';
import type { PngExportResult } from '../types/emoji';

const COPIED = 'PNGをコピーしました';

/** Copies the still PNG to the clipboard and keeps a short status message. */
export function usePngCopy(png: PngExportResult | null, disabled: boolean) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 3200);
    return () => window.clearTimeout(timer);
  }, [message]);
  const canCopy = !disabled && !!png && !outputProblem(png);
  async function copy() {
    if (!canCopy || !png) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.blob })]);
      setMessage(COPIED);
    } catch {
      setMessage('画像をコピーできません。PNGを保存してください。');
    }
  }
  return { copy, canCopy, message };
}
