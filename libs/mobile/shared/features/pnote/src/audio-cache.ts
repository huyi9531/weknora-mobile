import { File } from 'expo-file-system';
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';

import {
  audioCacheKey,
  parseAudioCache,
  pruneAudioCache,
  upsertAudioCache,
  type PNoteAudioCacheEntry,
  type PNoteFile,
} from './pure';
import { pnoteSession, type PNoteSession, type PNoteTransferOptions } from './session';

const fileForPath = (path: string): File => new File(pnoteAudioCache.toFileUri(path));

const exists = (path: string): boolean => {
  try {
    return fileForPath(path).exists;
  } catch {
    return false;
  }
};

const readEntries = (): Array<PNoteAudioCacheEntry> => parseAudioCache(appStorageService.pnoteAudioCache.get());

const writeEntries = (entries: Array<PNoteAudioCacheEntry>): void => {
  appStorageService.pnoteAudioCache.set(JSON.stringify(entries));
};

const removeEntry = (entries: Array<PNoteAudioCacheEntry>, key: string): Array<PNoteAudioCacheEntry> =>
  entries.filter((entry) => entry.key !== key);

const deleteFileQuietly = (path: string): void => {
  try {
    const file = fileForPath(path);

    if (file.exists) {
      file.delete();
    }
  } catch {
    // The index is still removed; a stale file can be cleaned by the OS.
  }
};

const inFlight = new Map<string, Promise<PNoteAudioCacheEntry>>();

export const pnoteAudioCache = {
  list: (): Array<PNoteAudioCacheEntry> => readEntries().filter((entry) => exists(entry.path)),

  find: (deviceAddress: string, fileName: string): PNoteAudioCacheEntry | null => {
    const key = audioCacheKey(deviceAddress, fileName);
    const entry = readEntries().find((item) => item.key === key) ?? null;

    if (entry && exists(entry.path)) {
      return entry;
    }

    if (entry) {
      writeEntries(removeEntry(readEntries(), key));
    }

    return null;
  },

  findByFileName: (fileName: string): PNoteAudioCacheEntry | null =>
    readEntries()
      .filter((entry) => entry.fileName === fileName && exists(entry.path))
      .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null,

  ensure: (
    file: PNoteFile,
    session: PNoteSession = pnoteSession,
    options?: PNoteTransferOptions,
  ): Promise<PNoteAudioCacheEntry> => {
    const deviceAddress = session.getSnapshot().device?.address;

    if (!deviceAddress) {
      return Promise.reject(new Error('请先连接录音卡，再试听或导入录音。'));
    }

    const key = audioCacheKey(deviceAddress, file.name);
    const cached = readEntries().find((entry) => entry.key === key);

    if (cached && exists(cached.path)) {
      return Promise.resolve(cached);
    }

    if (cached) {
      writeEntries(removeEntry(readEntries(), key));
    }

    const running = inFlight.get(key);

    if (running) {
      return running;
    }

    const task = session
      .transferFile(file, options)
      .then((result) => {
        const entry: PNoteAudioCacheEntry = {
          key,
          deviceAddress,
          fileName: file.name,
          path: result.path,
          bytes: result.bytes || file.size,
          durationSeconds: file.time,
          updatedAt: Date.now(),
        };

        writeEntries(upsertAudioCache(readEntries(), entry));

        return entry;
      })
      .finally(() => inFlight.delete(key));

    inFlight.set(key, task);

    return task;
  },

  remove: (key: string): void => {
    const entries = readEntries();
    const entry = entries.find((item) => item.key === key);

    if (entry) {
      deleteFileQuietly(entry.path);
    }

    writeEntries(removeEntry(entries, key));
  },

  prune: (): void => {
    writeEntries(pruneAudioCache(readEntries(), exists));
  },

  clear: (): void => {
    readEntries().forEach((entry) => deleteFileQuietly(entry.path));
    appStorageService.pnoteAudioCache.remove();
  },

  toFileUri: (path: string): string => (path.startsWith('file://') ? path : `file://${path}`),
};

export type { PNoteAudioCacheEntry };
