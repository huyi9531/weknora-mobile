import { pnoteAudioCache } from './audio-cache';

const existingPaths = new Set<string>();
const storageValue: { raw: string | undefined } = { raw: undefined };

jest.mock('expo-file-system', () => ({
  File: class MockFile {
    public readonly path: string;

    constructor(path: string) {
      this.path = path;
    }

    public get exists(): boolean {
      return existingPaths.has(this.path);
    }

    public delete(): void {
      existingPaths.delete(this.path);
    }
  },
}));

jest.mock('./session', () => ({
  pnoteSession: {
    getSnapshot: jest.fn(),
    transferFile: jest.fn(),
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/storage', () => ({
  appStorageService: {
    pnoteAudioCache: {
      get: (): string | undefined => storageValue.raw,
      set: (value: string): void => {
        storageValue.raw = value;
      },
      remove: (): void => {
        storageValue.raw = undefined;
      },
    },
  },
}));

const sessionMock = jest.requireMock('./session').pnoteSession as {
  getSnapshot: jest.Mock;
  transferFile: jest.Mock;
};

describe('pnoteAudioCache', () => {
  beforeEach(() => {
    existingPaths.clear();
    storageValue.raw = undefined;
    jest.clearAllMocks();
    sessionMock.getSnapshot.mockReturnValue({ device: { address: 'D1:A1:D6:00:00:01' } });
  });

  it('returns an existing cached file without transferring it again', async () => {
    const path = '/data/pnote/d1-a1-d6-00-00-01/note.opus.ogg';
    existingPaths.add(`file://${path}`);
    storageValue.raw = JSON.stringify([
      {
        key: 'd1:a1:d6:00:00:01|note.opus',
        deviceAddress: 'D1:A1:D6:00:00:01',
        fileName: 'note.opus',
        path,
        bytes: 10,
        durationSeconds: 2,
        updatedAt: 1,
      },
    ]);

    const entry = await pnoteAudioCache.ensure({ name: 'note.opus', size: 10, time: 2 });

    expect(entry.path).toBe(path);
    expect(sessionMock.transferFile).not.toHaveBeenCalled();
  });

  it('transfers once and records the cache entry', async () => {
    sessionMock.transferFile.mockResolvedValue({
      name: 'note.opus',
      path: '/data/pnote/d1-a1-d6-00-00-01/note.opus.ogg',
      bytes: 10,
      format: 'ogg',
    });

    const entry = await pnoteAudioCache.ensure({ name: 'note.opus', size: 10, time: 2 });

    expect(sessionMock.transferFile).toHaveBeenCalledTimes(1);
    expect(entry.deviceAddress).toBe('D1:A1:D6:00:00:01');
    expect(JSON.parse(storageValue.raw ?? '[]')).toHaveLength(1);
  });

  it('rejects when no device is connected and no cache exists', async () => {
    sessionMock.getSnapshot.mockReturnValue({ device: null });

    await expect(pnoteAudioCache.ensure({ name: 'note.opus', size: 10, time: 2 })).rejects.toThrow('请先连接录音卡');
  });

  it('prunes missing files and removes cache entries', () => {
    const existing = '/data/pnote/d1-a1-d6-00-00-01/keep.ogg';
    const missing = '/data/pnote/d1-a1-d6-00-00-01/missing.ogg';
    existingPaths.add(`file://${existing}`);
    storageValue.raw = JSON.stringify([
      {
        key: 'd1:a1:d6:00:00:01|keep.opus',
        deviceAddress: 'D1:A1:D6:00:00:01',
        fileName: 'keep.opus',
        path: existing,
        bytes: 10,
        durationSeconds: 2,
        updatedAt: 1,
      },
      {
        key: 'd1:a1:d6:00:00:01|missing.opus',
        deviceAddress: 'D1:A1:D6:00:00:01',
        fileName: 'missing.opus',
        path: missing,
        bytes: 10,
        durationSeconds: 2,
        updatedAt: 1,
      },
    ]);

    pnoteAudioCache.prune();

    expect(pnoteAudioCache.list()).toHaveLength(1);
    expect(pnoteAudioCache.find('D1:A1:D6:00:00:01', 'missing.opus')).toBeNull();
  });
});
