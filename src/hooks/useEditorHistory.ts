import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CutoutMaskData, EditorSettings, StudioMedia } from '../types/emoji';

export interface EditorStep {
  settings: EditorSettings;
  isCustomEmojiName: boolean;
  hasCustomDuration: boolean;
  media: StudioMedia | null;
  master: CutoutMaskData | null;
}

function changedKeys(a: EditorStep, b: EditorStep) {
  const keys: string[] = (Object.keys({ ...a.settings, ...b.settings }) as Array<keyof EditorSettings>)
    .filter(key => a.settings[key] !== b.settings[key]);
  if (a.master !== b.master) keys.push('mask');
  if (a.media !== b.media) keys.push('media');
  if (a.hasCustomDuration !== b.hasCustomDuration) keys.push('durationSec');
  if (a.isCustomEmojiName !== b.isCustomEmojiName) keys.push('emojiName');
  return [...new Set(keys)].sort().join(',');
}

// Snapshots share the original image, PSD layers and immutable settings. The
// brush has its own pixel history; avoid copying full-size masks per keystroke.
export function useEditorHistory(
  step: EditorStep, disabled: boolean, restore: (step: EditorStep) => void,
) {
  const undo = useRef<EditorStep[]>([]);
  const redo = useRef<EditorStep[]>([]);
  const latest = useRef(step);
  const restoring = useRef(false);
  const group = useRef({ id: 0, keys: '', at: 0 });
  const [state, setState] = useState({ canUndo: false, canRedo: false });
  const [dragging, setDragging] = useState(false);
  const pointers = useRef(new Set<number>());
  const refresh = () => setState({ canUndo: !!undo.current.length, canRedo: !!redo.current.length });

  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (!pointers.current.size) group.current.id++;
      if (!disabled && event.target instanceof Element &&
          !event.target.closest('dialog,[role="dialog"]') &&
          event.target.closest('[data-tour="inspector-dock"] input[type="range"],.position-preview')) {
        pointers.current.add(event.pointerId);
        setDragging(true);
      }
    };
    const up = (event?: PointerEvent) => {
      if (event) pointers.current.delete(event.pointerId);
      else pointers.current.clear();
      if (!pointers.current.size) setDragging(false);
    };
    const blur = () => up();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', blur);
      up();
    };
  }, [disabled]);

  const previousGroup = useRef(-1);
  useLayoutEffect(() => {
    const before = latest.current;
    latest.current = step;
    if (restoring.current) {
      restoring.current = false;
      previousGroup.current = -1;
      return;
    }
    if (before.media?.canvas !== step.media?.canvas) {
      undo.current = [];
      redo.current = [];
      previousGroup.current = -1;
      refresh();
      return;
    }
    const keys = changedKeys(before, step);
    if (!keys || !step.media) return;
    const now = performance.now();
    const last = group.current;
    const merge = previousGroup.current === last.id &&
      (pointers.current.size > 0 || (keys === last.keys && now - last.at < 350));
    if (!merge) {
      undo.current.push(before);
      if (undo.current.length > 50) undo.current.shift();
    }
    previousGroup.current = last.id;
    last.keys = keys;
    last.at = now;
    redo.current = [];
    refresh();
  }, [step]);

  const move = useCallback((forward: boolean) => {
    if (disabled || pointers.current.size) return;
    const next = (forward ? redo : undo).current.pop();
    if (!next) return;
    (forward ? undo : redo).current.push(latest.current);
    restoring.current = true;
    restore(next);
    refresh();
  }, [disabled, restore]);

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (disabled || e.isComposing || e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey) ||
          document.querySelector('dialog[open],[role="dialog"]') ||
          (e.target instanceof Element && e.target.closest('input:not([type=range]),textarea,[contenteditable]'))) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      move(key === 'y' || e.shiftKey);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [disabled, move]);
  return { ...state, dragging, undo: () => move(false), redo: () => move(true) };
}
