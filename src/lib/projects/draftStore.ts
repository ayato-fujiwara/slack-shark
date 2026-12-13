import type { Project, ProjectHeader } from './project';

const STORE = 'draft';
const DB = 'slack-shark-projects';

interface DraftInfo {
  revision: string;
  savedAt: number;
  header: ProjectHeader;
}

export interface Draft extends DraftInfo {
  project: Project;
}

export class DraftConflictError extends Error {}

// One transaction covers the manifest, original and mask. In particular a
// quota failure must leave the previous complete draft intact.
export class DraftStore {
  private constructor(private db: IDBDatabase, public current: Draft | null) {}

  static async open(): Promise<DraftStore> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('他のタブを閉じてください。'));
      request.onsuccess = () => resolve(request.result);
    });
    db.onversionchange = () => db.close();
    try {
      const draft = await new Promise<Draft | null>((resolve, reject) => {
        const tx = db.transaction(STORE);
        const store = tx.objectStore(STORE);
        const info = store.get('info');
        const source = store.get('source');
        const mask = store.get('mask');
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          const meta: DraftInfo | undefined = info.result;
          resolve(meta ? {
            ...meta,
            project: { header: meta.header, source: source.result, mask: mask.result ?? null },
          } : null);
        };
      });
      return new DraftStore(db, draft);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  write(project: Project | null): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const check = store.get('info');
      let conflict = false;
      let next: Draft | null = null;
      check.onsuccess = () => {
        // Overlapping transactions on this store run in order. Compare here,
        // after previous writes, to avoid silently clobbering another tab.
        const previous = this.current;
        if (check.result?.revision !== previous?.revision) {
          conflict = true;
          tx.abort();
          return;
        }
        if (!project) {
          store.clear();
          return;
        }
        const info: DraftInfo = {
          revision: crypto.getRandomValues(new Uint32Array(4)).join('-'),
          savedAt: Date.now(),
          header: project.header,
        };
        next = { ...info, project };
        store.put(info, 'info');
        if (previous?.project.source !== project.source) store.put(project.source, 'source');
        if (previous?.project.mask !== project.mask) {
          if (project.mask) store.put(project.mask, 'mask');
          else store.delete('mask');
        }
      };
      tx.onabort = () => reject(conflict ? new DraftConflictError() : tx.error);
      tx.oncomplete = () => {
        this.current = next;
        resolve();
      };
    });
  }

  close() {
    this.db.close();
  }
}
