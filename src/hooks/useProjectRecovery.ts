import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { triggerDownload } from '../lib/export/zipExporter';
import { DraftConflictError, DraftStore, type Draft } from '../lib/projects/draftStore';
import { PROJECT_EXTENSION, type Project } from '../lib/projects/project';

const AUTO_KEY = 'slack-shark:autosave';
const fallback = '「プロジェクトを保存」でファイルに保存できます。';

function readPreference() {
  try { return localStorage.getItem(AUTO_KEY) !== 'off'; } catch { return true; }
}

function storageMessage(error: unknown) {
  if (error instanceof DraftConflictError) {
    return '別のタブで自動保存が更新されたため、このタブの自動保存を停止しました。' + fallback;
  }
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'ブラウザの空き容量が足りず、自動保存できませんでした。' + fallback;
  }
  return 'このブラウザで自動保存を利用できません。' + fallback;
}

export function useProjectRecovery(
  project: Project | null,
  blocked: string | null,
  onSaved: () => void,
  onRestore: (project: Project) => Promise<void>,
) {
  const [enabled, setEnabled] = useState(readPreference);
  const [checking, setChecking] = useState(enabled);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [autoStatus, setAutoStatus] = useState<'idle' | 'pending' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [conflict, setConflict] = useState(false);
  const resumingSource = useRef<Blob | null>(null);
  const storeRef = useRef<DraftStore | null>(null);
  const savingRef = useRef(false);
  const saveFailed = useCallback((reason: unknown) => {
    if (reason instanceof DraftConflictError) setConflict(true);
    setAutoStatus('error');
    setError(storageMessage(reason));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    DraftStore.open().then(store => {
      if (!active) {
        store.close();
        return;
      }
      storeRef.current = store;
      setDraft(store.current);
      setChecking(false);
    }).catch(reason => {
      if (!active) return;
      saveFailed(reason);
      setChecking(false);
    });
    return () => {
      active = false;
      storeRef.current?.close();
      storeRef.current = null;
    };
  }, [enabled, saveFailed]);

  useEffect(() => {
    const onChange = (event: StorageEvent) => {
      if (event.key !== AUTO_KEY || event.newValue !== 'off') return;
      // Never write a pending edit back after the user cleared the draft
      // from another tab. Re-enabling is an explicit action in each editor.
      setEnabled(false);
      setChecking(false);
      setDraft(null);
      setConflict(false);
      setAutoStatus('idle');
      setError('別のタブで自動保存がオフになりました。' + fallback);
    };
    window.addEventListener('storage', onChange);
    return () => window.removeEventListener('storage', onChange);
  }, []);

  // Flush on a background transition as well as after a short idle period.
  // A write is only reported as successful once its whole transaction commits.
  useLayoutEffect(() => {
    const store = storeRef.current;
    if (!enabled || checking || clearing || conflict || !store || !project) return;
    setDraft(null);
    // Opening the same draft in another tab is not an edit. Do not claim a
    // new revision until settings, layers or a mask actually change.
    const resumed = project.source === resumingSource.current;
    resumingSource.current = null;
    if (resumed) {
      setAutoStatus('saved');
      return;
    }
    setAutoStatus('pending');
    let current = true;
    let sent = false;
    const flush = () => {
      if (sent) return;
      sent = true;
      store.write(project).then(() => {
        if (current) setAutoStatus('saved');
      }).catch(reason => {
        if (current) saveFailed(reason);
      });
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    const timer = window.setTimeout(flush, 350);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [enabled, checking, clearing, conflict, project, saveFailed]);

  const clear = async (disable: boolean) => {
    if (clearing || checking) return;
    const question = disable
      ? '自動保存をオフにし、このブラウザの自動保存データを削除しますか？ 編集中の内容とダウンロード済みのファイルは残ります。'
      : 'このブラウザに自動保存した前回の編集を削除しますか？';
    if (!window.confirm(question)) return;
    setClearing(true);
    try {
      const store = storeRef.current;
      if (store) await store.write(null);
      resumingSource.current = null;
      setDraft(null);
      setAutoStatus('idle');
      setError(null);
      if (disable) {
        setEnabled(false);
        if (!store) setError('保存領域にアクセスできず、以前の自動保存データの削除は確認できませんでした。');
        try { localStorage.setItem(AUTO_KEY, 'off'); } catch {
          setError('設定を記録できないため、今回のタブでのみ自動保存をオフにしました。');
        }
      }
    } catch {
      setError('自動保存データを削除できませんでした。別のタブでの変更や保存領域をご確認ください。');
    } finally {
      setClearing(false);
    }
  };

  const toggle = () => {
    if (enabled) return void clear(true);
    try { localStorage.removeItem(AUTO_KEY); } catch { /* default is enabled */ }
    setChecking(true);
    setEnabled(true);
    setError(null);
  };

  const save = useCallback(async () => {
    if (savingRef.current) return;
    if (blocked) {
      setError(blocked);
      return;
    }
    if (!project) return;
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const { encodeProject } = await import('../lib/projects/projectFile');
      const blob = await encodeProject(project);
      const name = (project.header.settings.emojiName || project.header.baseName).slice(0, 120)
        + PROJECT_EXTENSION;
      triggerDownload(blob, name);
      onSaved();
      setNotice(name + ' のダウンロードを開始しました');
    } catch (reason) {
      setError(reason instanceof Error ? 'プロジェクトを保存できませんでした。' + reason.message
        : 'プロジェクトを保存できませんでした。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [project, blocked, onSaved]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!project && !blocked) return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (!event.repeat) void save();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [project, blocked, save]);

  return {
    draft, checking, enabled, clearing, conflict, toggle, autoStatus, error, notice, saving, blocked, save,
    showResume: Boolean(draft && !dismissed),
    restore: () => {
      if (!draft || clearing) return;
      resumingSource.current = draft.project.source;
      return onRestore(draft.project);
    },
    startFresh: () => setDismissed(true),
    deleteDraft: () => clear(false),
    dismissError: () => setError(null),
  };
}

export type ProjectControls = ReturnType<typeof useProjectRecovery>;
