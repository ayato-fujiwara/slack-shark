import { confirmAction } from '../components/ConfirmDialog';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { triggerDownload } from '../lib/export/zipExporter';
import { DraftConflictError, DraftStore, type Draft, type RecentWork } from '../lib/projects/draftStore';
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
  edit: object,
  blocked: string | null,
  onSaved: () => void,
  onRestore: (project: Project | (() => Promise<Project>)) => Promise<void>,
) {
  const [enabled, setEnabled] = useState(readPreference);
  const [checking, setChecking] = useState(enabled);
  const [recent, setRecent] = useState<RecentWork[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [autoStatus, setAutoStatus] = useState<'idle' | 'viewing' | 'pending' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [conflict, setConflict] = useState(false);
  // Loading can be cancelled or superseded. Keep each restore attached to
  // its own File without retaining abandoned files in memory.
  const resuming = useRef(new WeakMap<Blob, 'draft' | 'recent'>());
  const viewingEdit = useRef<object | null>(null);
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
      setRecent(store.recent);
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
      setRecent([]);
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
    if (!enabled || !project) viewingEdit.current = null;
    if (!enabled || checking || clearing || conflict || !store || !project) return;
    setDraft(null);
    // Opening the same draft in another tab is not an edit. Do not claim a
    // new revision until settings, layers or a mask actually change.
    const opened = resuming.current.get(project.source);
    if (opened) {
      viewingEdit.current = opened === 'recent' ? edit : null;
      resuming.current.delete(project.source);
      setAutoStatus(viewingEdit.current ? 'viewing' : 'saved');
      return;
    }
    // A gallery preview may coexist with a newer draft. Changing the preview
    // theme, view or tab rebuilds the project but leaves the edit unchanged.
    if (viewingEdit.current === edit) return;
    viewingEdit.current = null;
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
  }, [enabled, checking, clearing, conflict, project, edit, saveFailed]);

  const updateRecent = useCallback(async (change: Parameters<DraftStore['updateRecent']>[0]) => {
    const store = storeRef.current;
    if (!store || !enabled || clearing || !readPreference()) return;
    if (conflict && typeof change !== 'string') return;
    try {
      const next = await store.updateRecent(change);
      if (storeRef.current === store) setRecent(next);
    } catch {
      setError('最近の作品を更新できませんでした。ブラウザの空き容量をご確認ください。');
    }
  }, [enabled, clearing, conflict]);

  const openRecent = (id: string) => {
    const store = storeRef.current;
    if (!store || clearing) return;
    return onRestore(async () => {
      const saved = await store.readRecent(id);
      // Inspecting a past export shouldn't immediately overwrite a newer draft.
      resuming.current.set(saved.source, 'recent');
      return saved;
    });
  };

  const clear = async (disable: boolean) => {
    if (clearing || checking) return;
    const confirmed = await confirmAction(disable ? {
      title: '自動保存をオフにしますか？',
      message: 'このブラウザの自動保存データと最近の作品をすべて削除します。編集中の内容とダウンロード済みのファイルは残ります。',
      confirmLabel: 'オフにして削除',
    } : {
      title: '前回の編集を削除しますか？',
      message: 'このブラウザに自動保存した前回の編集を削除します。',
      confirmLabel: '削除する',
    });
    if (!confirmed || clearing || checking) return;
    setClearing(true);
    try {
      const store = storeRef.current;
      if (store) await store.write(null, disable);
      resuming.current = new WeakMap();
      setDraft(null);
      setAutoStatus('idle');
      setError(null);
      if (disable) {
        setRecent([]);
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
    recent, openRecent, updateRecent,
    draft, checking, enabled, clearing, conflict, toggle, autoStatus, error, notice, saving, blocked, save,
    showResume: Boolean(draft && !dismissed),
    restore: () => {
      if (!draft || clearing) return;
      resuming.current.set(draft.project.source, 'draft');
      return onRestore(draft.project);
    },
    startFresh: () => setDismissed(true),
    deleteDraft: () => clear(false),
    dismissError: () => setError(null),
  };
}

export type ProjectControls = ReturnType<typeof useProjectRecovery>;
