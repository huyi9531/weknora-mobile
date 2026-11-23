import { storage } from '@open-webui-react-native/shared/data-access/storage';
import type {
  WkRecordingExport,
  WkRecordingSummary,
  WkRecordingTranscript,
} from '@open-webui-react-native/shared/data-access/weknora';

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
  cardFileName?: string;
  source: 'card' | 'upload';
  status: LocalRecordingStatus;
  transcript?: WkRecordingTranscript;
  summary?: WkRecordingSummary;
  // Local-only checklist state; never sent to the server.
  todoChecks?: Record<string, boolean>;
  exports: Array<WkRecordingExport>;
  error?: { stage?: string; code: string; message?: string };
  updatedAt: number;
}

export interface LocalRecordingIndexItem {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  tldr?: string;
  status: LocalRecordingStatus;
  updatedAt: number;
}

export interface RecordingStoreBackend {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
}

const INDEX_KEY = 'recording:index';
const DEFAULT_KB_KEY = 'recording:default-kb-id';

const docKey = (id: string): string => `recording:doc:${id}`;

export const mmkvRecordingBackend: RecordingStoreBackend = {
  get: (key) => storage.getString(key),
  set: (key, value) => storage.set(key, value),
  remove: (key) => storage.delete(key),
};

export class RecordingStore {
  constructor(private readonly backend: RecordingStoreBackend = mmkvRecordingBackend) {}

  public getDefaultKbId(): string | null {
    return this.backend.get(DEFAULT_KB_KEY) || null;
  }

  public setDefaultKbId(id: string | null): void {
    if (id) {
      this.backend.set(DEFAULT_KB_KEY, id);
    } else {
      this.backend.remove(DEFAULT_KB_KEY);
    }
  }

  public list(): Array<LocalRecordingIndexItem> {
    const raw = this.backend.get(INDEX_KEY);

    if (!raw) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw) as unknown;

      if (!Array.isArray(parsed)) {
        return [];
      }

      return parsed.filter(isIndexItem).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }

  public findByCardFile(deviceId: string | undefined, fileName: string): LocalRecording | null {
    for (const item of this.list()) {
      const recording = this.get(item.id);

      if (recording?.cardFileName === fileName && (recording.deviceId ?? '') === (deviceId ?? '')) {
        return recording;
      }
    }

    return null;
  }

  public get(id: string): LocalRecording | null {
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

  public upsert(recording: LocalRecording): void {
    // Write the document first: if the process dies before the index write,
    // the next hydrate can still recover it from the index rebuild path.
    this.backend.set(docKey(recording.id), JSON.stringify(recording));
    const index = this.list().filter((item) => item.id !== recording.id);
    index.push({
      id: recording.id,
      title: recording.title,
      createdAt: recording.createdAt,
      durationSeconds: recording.durationSeconds,
      tldr: recording.summary?.tldr,
      status: recording.status,
      updatedAt: recording.updatedAt,
    });
    this.backend.set(INDEX_KEY, JSON.stringify(index.sort((a, b) => b.createdAt.localeCompare(a.createdAt))));
  }

  public remove(id: string): void {
    const index = this.list().filter((item) => item.id !== id);
    this.backend.set(INDEX_KEY, JSON.stringify(index));
    this.backend.remove(docKey(id));
  }

  public clear(): void {
    for (const item of this.list()) {
      this.backend.remove(docKey(item.id));
    }
    this.backend.remove(INDEX_KEY);
  }

  /**
   * Rebuilds missing index entries from orphaned documents. It intentionally
   * does not delete documents absent from the index: a crash can happen after
   * the document write and before the index write, and that audio is the one
   * thing this feature must never lose.
   */
  public hydrate(): Array<LocalRecordingIndexItem> {
    const known = new Set(this.list().map((item) => item.id));
    const prefix = 'recording:doc:';
    // MMKV exposes getAllKeys; keep the backend interface minimal by using it
    // only when the concrete backend supports it.
    const backend = this.backend as RecordingStoreBackend & { getAllKeys?: () => Array<string> };
    const keys = backend.getAllKeys?.() ?? [];

    for (const key of keys) {
      if (!key.startsWith(prefix)) {
        continue;
      }

      const id = key.slice(prefix.length);

      if (known.has(id)) {
        continue;
      }

      const recording = this.get(id);

      if (recording) {
        this.upsert(recording);
      }
    }

    return this.list();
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
