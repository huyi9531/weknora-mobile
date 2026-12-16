import { storage } from '@open-webui-react-native/shared/data-access/storage';
import type {
  WkRecordingExport,
  WkRecordingSummary,
  WkRecordingTranscript,
} from '@open-webui-react-native/shared/data-access/weknora';

/**
 * Identity of one file on one card: the address without separators or case, plus
 * the firmware's file name. Used only for comparison, never for display.
 */
const normalizeCardKey = (deviceId: string | undefined, fileName: string | null | undefined): string =>
  `${(deviceId ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '')}\u0000${(fileName ?? '').trim()}`;

export type LocalRecordingStatus =
  'recorded' | 'uploading' | 'transcribing' | 'summarizing' | 'ready' | 'archived' | 'failed';

export interface LocalRecording {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  audioUri: string;
  audioBytes?: number;
  deviceId?: string;
  cardSn?: string;
  cardFileName?: string;
  /** Original file name for imported audio; the server infers the format from it. */
  sourceFileName?: string;
  source: 'card' | 'upload';
  status: LocalRecordingStatus;
  transcript?: WkRecordingTranscript;
  summary?: WkRecordingSummary;
  // Local-only checklist state; never sent to the server.
  todoChecks?: Record<string, boolean>;
  exports: Array<WkRecordingExport>;
  error?: { stage?: string; code: string; message?: string; status?: number };
  updatedAt: number;
  // tenantId:userId. Legacy rows written before account scoping have no owner
  // and are only adopted after the server confirms the signed-in user owns them.
  ownerKey?: string;
}

export interface LocalRecordingIndexItem {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  tldr?: string;
  status: LocalRecordingStatus;
  updatedAt: number;
  ownerKey?: string;
}

export interface RecordingStoreBackend {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  getAllKeys?(): Array<string>;
}

const INDEX_KEY = 'recording:index';
const DEFAULT_GUEST_SCOPE = 'guest';

const docKey = (id: string): string => `recording:doc:${id}`;
const defaultKbKey = (scope: string): string => `recording:${scope}:default-kb-id`;
const legacyAdoptedKey = (scope: string): string => `recording:${scope}:legacy-adopted`;

export const mmkvRecordingBackend: RecordingStoreBackend = {
  get: (key) => storage.getString(key),
  set: (key, value) => storage.set(key, value),
  remove: (key) => storage.delete(key),
  getAllKeys: () => storage.getAllKeys(),
};

export class RecordingStore {
  // The guest scope keeps unit tests and pre-auth construction deterministic;
  // the app service immediately replaces it with the signed-in account scope.
  private scope: string | null = DEFAULT_GUEST_SCOPE;

  constructor(private readonly backend: RecordingStoreBackend = mmkvRecordingBackend) {}

  public setScope(scope: string | null): void {
    this.scope = scope;
  }

  public getScope(): string | null {
    return this.scope;
  }

  public isScope(scope: string | null): boolean {
    return this.scope === scope;
  }

  public getDefaultKbId(): string | null {
    if (!this.scope) {
      return null;
    }

    return this.backend.get(defaultKbKey(this.scope)) || null;
  }

  public setDefaultKbId(id: string | null): void {
    if (!this.scope) {
      return;
    }

    if (id) {
      this.backend.set(defaultKbKey(this.scope), id);
    } else {
      this.backend.remove(defaultKbKey(this.scope));
    }
  }

  public list(): Array<LocalRecordingIndexItem> {
    return this.readIndex()
      .filter((item) => this.scope !== null && item.ownerKey === this.scope)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public findByCardFile(deviceId: string | undefined, fileName: string): LocalRecording | null {
    // The firmware has reported the same card with different address spelling
    // (case, separators) and "null" strings over time, so compare a normalized
    // form. A miss here makes an already-imported file look unsynced.
    const wanted = normalizeCardKey(deviceId, fileName);

    for (const item of this.list()) {
      const recording = this.get(item.id);

      if (recording && normalizeCardKey(recording.deviceId, recording.cardFileName) === wanted) {
        return recording;
      }
    }

    return null;
  }

  public get(id: string): LocalRecording | null {
    const recording = this.readDoc(id);

    if (!recording || !this.scope || recording.ownerKey !== this.scope) {
      return null;
    }

    return recording;
  }

  public upsert(recording: LocalRecording): void {
    const scope = this.scope;

    if (!scope) {
      return;
    }

    // A poll that started under a previous account must never write into the
    // new account's index after a logout/login race.
    if (recording.ownerKey && recording.ownerKey !== scope) {
      return;
    }

    const owned: LocalRecording = { ...recording, ownerKey: scope };
    // Write the document first: if the process dies before the index write,
    // the next hydrate can still recover it from the index rebuild path.
    this.backend.set(docKey(owned.id), JSON.stringify(owned));
    const index = this.readIndex().filter((item) => item.id !== owned.id);
    index.push({
      id: owned.id,
      title: owned.title,
      createdAt: owned.createdAt,
      durationSeconds: owned.durationSeconds,
      tldr: owned.summary?.tldr,
      status: owned.status,
      updatedAt: owned.updatedAt,
      ownerKey: scope,
    });
    this.writeIndex(index.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }

  public remove(id: string): void {
    if (!this.get(id)) {
      return;
    }

    this.backend.remove(docKey(id));
    this.writeIndex(this.readIndex().filter((item) => item.id !== id));
  }

  public clear(): void {
    const scope = this.scope;

    if (!scope) {
      return;
    }

    for (const item of this.list()) {
      this.backend.remove(docKey(item.id));
    }
    this.writeIndex(this.readIndex().filter((item) => item.ownerKey !== scope));
  }

  /**
   * Rebuilds missing index entries from orphaned documents. It intentionally
   * does not delete documents absent from the index: a crash can happen after
   * the document write and before the index write, and that audio is the one
   * thing this feature must never lose.
   */
  public hydrate(): Array<LocalRecordingIndexItem> {
    const prefix = 'recording:doc:';
    const keys = this.backend.getAllKeys?.() ?? [];

    for (const key of keys) {
      if (!key.startsWith(prefix)) {
        continue;
      }

      const id = key.slice(prefix.length);
      const recording = this.readDoc(id);

      // Legacy rows have no ownerKey and stay hidden until adoption.
      if (recording && this.scope && recording.ownerKey === this.scope) {
        this.upsert(recording);
      }
    }

    return this.list();
  }

  /**
   * Claims pre-account-scope rows whose IDs were returned by the current
   * user's server-side recording list. Rows belonging to another account stay
   * unowned and invisible here.
   */
  public adoptLegacy(ownedIds: ReadonlySet<string>): number {
    const scope = this.scope;

    if (!scope || ownedIds.size === 0) {
      return 0;
    }

    const adopted = new Set<string>();

    for (const item of this.readIndex()) {
      if (item.ownerKey || !ownedIds.has(item.id) || adopted.has(item.id)) {
        continue;
      }

      const recording = this.readDoc(item.id);

      if (recording && !recording.ownerKey) {
        this.upsert({ ...recording, ownerKey: scope });
        adopted.add(item.id);
      }
    }

    // A crash between the document and index write can leave a legacy doc
    // outside the index; claim those too when the backend can enumerate keys.
    const prefix = 'recording:doc:';

    for (const key of this.backend.getAllKeys?.() ?? []) {
      if (!key.startsWith(prefix)) {
        continue;
      }

      const id = key.slice(prefix.length);

      if (adopted.has(id) || !ownedIds.has(id)) {
        continue;
      }

      const recording = this.readDoc(id);

      if (recording && !recording.ownerKey) {
        this.upsert({ ...recording, ownerKey: scope });
        adopted.add(id);
      }
    }

    return adopted.size;
  }

  public isLegacyAdopted(): boolean {
    if (!this.scope) {
      return false;
    }

    return this.backend.get(legacyAdoptedKey(this.scope)) === '1';
  }

  public markLegacyAdopted(): void {
    if (this.scope) {
      this.backend.set(legacyAdoptedKey(this.scope), '1');
    }
  }

  private readIndex(): Array<LocalRecordingIndexItem> {
    const raw = this.backend.get(INDEX_KEY);

    if (!raw) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw) as unknown;

      if (!Array.isArray(parsed)) {
        return [];
      }

      return parsed.filter(isIndexItem);
    } catch {
      return [];
    }
  }

  private writeIndex(items: Array<LocalRecordingIndexItem>): void {
    this.backend.set(INDEX_KEY, JSON.stringify(items));
  }

  private readDoc(id: string): LocalRecording | null {
    const raw = this.backend.get(docKey(id));

    if (!raw) {
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as unknown;

      return isLocalRecording(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

function isIndexItem(value: unknown): value is LocalRecordingIndexItem {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const item = value as Partial<LocalRecordingIndexItem>;

  return (
    typeof item.id === 'string' &&
    typeof item.title === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.durationSeconds === 'number' &&
    typeof item.status === 'string' &&
    typeof item.updatedAt === 'number'
  );
}

function isLocalRecording(value: unknown): value is LocalRecording {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const item = value as Partial<LocalRecording>;

  return (
    typeof item.id === 'string' &&
    typeof item.title === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.durationSeconds === 'number' &&
    typeof item.audioUri === 'string' &&
    typeof item.updatedAt === 'number' &&
    typeof item.status === 'string' &&
    Array.isArray(item.exports)
  );
}
