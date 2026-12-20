import type { Project, ProjectHeader } from './project';

const STORE = 'draft';
const DB = 'slack-shark-projects';

interface DraftInfo {
  revision: string;
  savedAt: number;
  header: ProjectHeader;
}

export interface RecentWork {
  id: string;
  savedAt: number;
  name: string;
  thumbnail: Blob;
}

export interface Draft extends DraftInfo {
  project: Project;
}

export class DraftConflictError extends Error {}

type StoredProject = { header: ProjectHeader; source: Blob | ArrayBuffer; mask: Blob | ArrayBuffer | null };
type StoredWork = Omit<RecentWork, 'thumbnail'> & { thumbnail: Blob | ArrayBuffer; type: string };

function asProject({ header, source, mask }: StoredProject): Project {
  return {
    header,
    source: source instanceof ArrayBuffer ? new File([source], header.fileName, { type: header.type }) : source,
    mask: mask instanceof ArrayBuffer ? new Blob([mask]) : mask,
  };
}

function validRows(rows: unknown): StoredWork[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row.id === 'string' &&
    typeof row.name === 'string' && typeof row.savedAt === 'number' &&
    (row.thumbnail instanceof Blob || row.thumbnail instanceof ArrayBuffer));
}

function asWork({ thumbnail, type, ...rest }: StoredWork): RecentWork {
  return { ...rest, thumbnail: thumbnail instanceof ArrayBuffer ? new Blob([thumbnail], { type }) : thumbnail };
}

// WebKit can expose IndexedDB in private sessions but reject Blob values.
// Probe with a tiny value in an isolated transaction, never a real draft.
async function canStoreBlobs(db: IDBDatabase): Promise<boolean> {
  return new Promise(resolve => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.onabort = () => resolve(false);
    tx.oncomplete = () => resolve(true);
    try {
      const store = tx.objectStore(STORE);
      store.put(new Blob(['1']), 'probe');
      store.delete('probe');
    } catch {
      tx.abort();
    }
  });
}

// One transaction covers the manifest, original and mask. In particular a
// quota failure must leave the previous complete draft intact.
export class DraftStore {
  private pending = Promise.resolve();

  private constructor(
    private db: IDBDatabase, public current: Draft | null, public recent: RecentWork[],
    private acceptsBlobs: boolean, private generation: number,
  ) {}

  // Converting a large file to bytes can finish after a later edit or clear.
  // Keep the transactions in the order the user requested them.
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.pending.then(task);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  // Invalidated on explicit opt-out, even when there was no saved draft.
  // A slower write from another tab must never recreate deleted data.
  private checkGeneration(store: IDBObjectStore) {
    const version = store.get('generation');
    version.onsuccess = () => {
      if ((version.result ?? 0) !== this.generation) store.transaction.abort();
    };
  }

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
      let recent: RecentWork[] = [];
      let generation = 0;
      const draft = await new Promise<Draft | null>((resolve, reject) => {
        const tx = db.transaction(STORE);
        const store = tx.objectStore(STORE);
        const info = store.get('info');
        const gallery = store.get('recent');
        const version = store.get('generation');
        const source = store.get('source');
        const mask = store.get('mask');
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          try {
            generation = version.result ?? 0;
            recent = validRows(gallery.result).map(asWork);
            const meta: DraftInfo | undefined = info.result;
            resolve(meta ? {
              ...meta,
              project: asProject({ header: meta.header, source: source.result, mask: mask.result ?? null }),
            } : null);
          } catch (error) { reject(error); }
        };
      });
      return new DraftStore(db, draft, recent, await canStoreBlobs(db), generation);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  async readRecent(id: string): Promise<Project> {
    return new Promise((resolve, reject) => {
      const request = this.db.transaction(STORE).objectStore(STORE).get('work:' + id);
      request.onsuccess = () => {
        if (!request.result) return reject(new Error('作品が見つかりません。'));
        try { resolve(asProject(request.result)); } catch (error) { reject(error); }
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Keep full projects under separate keys. Listing thumbnails never needs
  // to deserialize eight originals or their full-resolution mask planes.
  updateRecent(change: string | { project: Project; thumbnail: Blob; name: string }): Promise<RecentWork[]> {
    return this.enqueue(async () => {
      if (typeof change === 'string') return this.saveRecent(change);
      const { project, thumbnail, name } = change;
      const stored: StoredProject = this.acceptsBlobs ? project : {
        header: project.header, source: await project.source.arrayBuffer(),
        mask: await project.mask?.arrayBuffer() ?? null,
      };
      return this.saveRecent({
        id: crypto.getRandomValues(new Uint32Array(4)).join('-'), name, savedAt: Date.now(),
        type: thumbnail.type, thumbnail: this.acceptsBlobs ? thumbnail : await thumbnail.arrayBuffer(),
      }, stored);
    });
  }

  private saveRecent(change: string | StoredWork, project?: StoredProject): Promise<RecentWork[]> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      this.checkGeneration(store);
      const request = store.get('recent');
      let next: StoredWork[] = [];
      request.onsuccess = () => {
        const rows = validRows(request.result);
        if (typeof change === 'string') {
          next = rows.filter(item => item.id !== change);
        } else {
          next = [change, ...rows].slice(0, 8);
          store.put(project, 'work:' + change.id);
        }
        for (const item of rows) {
          if (!next.some(entry => entry.id === item.id)) store.delete('work:' + item.id);
        }
        store.put(next, 'recent');
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { this.recent = next.map(asWork); resolve(this.recent); };
    });
  }

  write(project: Project | null, clearGallery = false): Promise<void> {
    return this.enqueue(async () => {
      const source = project?.source;
      const mask = project?.mask;
      const saveSource = source && this.current?.project.source !== source;
      const saveMask = mask && this.current?.project.mask !== mask;
      return this.saveDraft(project, clearGallery,
        saveSource && !this.acceptsBlobs ? await source.arrayBuffer() : source,
        saveMask && !this.acceptsBlobs ? await mask.arrayBuffer() : mask);
    });
  }

  private saveDraft(
    project: Project | null, clearGallery: boolean,
    source: Blob | ArrayBuffer | undefined, mask: Blob | ArrayBuffer | null | undefined,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      this.checkGeneration(store);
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
          if (clearGallery) {
            store.clear();
            store.put(this.generation + 1, 'generation');
          } else {
            for (const key of ['info', 'source', 'mask']) store.delete(key);
          }
          return;
        }
        const info: DraftInfo = {
          revision: crypto.getRandomValues(new Uint32Array(4)).join('-'),
          savedAt: Date.now(),
          header: project.header,
        };
        next = { ...info, project };
        store.put(info, 'info');
        if (previous?.project.source !== project.source) store.put(source, 'source');
        if (previous?.project.mask !== project.mask) {
          if (project.mask) store.put(mask, 'mask');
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
