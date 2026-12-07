import { RecordingStore, type RecordingStoreBackend } from './local-store';

jest.mock('@open-webui-react-native/shared/data-access/storage', () => ({
  storage: {
    getString: (): string | undefined => undefined,
    set: (): void => undefined,
    delete: (): void => undefined,
    getAllKeys: (): Array<string> => [],
  },
}));

class MemoryBackend implements RecordingStoreBackend {
  public readonly values = new Map<string, string>();

  public get(key: string): string | undefined {
    return this.values.get(key);
  }

  public set(key: string, value: string): void {
    this.values.set(key, value);
  }

  public remove(key: string): void {
    this.values.delete(key);
  }

  public getAllKeys(): Array<string> {
    return [...this.values.keys()];
  }
}

const recording = (id: string, createdAt: string, title = id) => ({
  id,
  title,
  createdAt,
  durationSeconds: 30,
  audioUri: `file:///audio/${id}.ogg`,
  source: 'card' as const,
  status: 'recorded' as const,
  exports: [],
  updatedAt: 1,
});

describe('RecordingStore', () => {
  it('writes the document before the index and sorts newest first', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);

    store.upsert(recording('a', '2026-11-20T10:00:00Z', 'A'));
    store.upsert(recording('b', '2026-11-20T11:00:00Z', 'B'));

    expect(store.list().map((item) => item.id)).toEqual(['b', 'a']);
    expect(store.get('a')?.title).toBe('A');
    expect(backend.get('recording:doc:a')).toContain('"title":"A"');
    expect(backend.get('recording:index')).toContain('"id":"b"');
  });

  it('removes the index entry and the document', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);
    store.upsert(recording('a', '2026-11-20T10:00:00Z'));

    store.remove('a');

    expect(store.list()).toEqual([]);
    expect(store.get('a')).toBeNull();
  });

  it('recovers an orphaned document during hydrate', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);
    store.upsert(recording('a', '2026-11-20T10:00:00Z'));
    backend.remove('recording:index');

    const hydrated = store.hydrate();

    expect(hydrated.map((item) => item.id)).toEqual(['a']);
    expect(store.get('a')?.title).toBe('a');
  });

  it('remembers the default knowledge base per account', () => {
    const store = new RecordingStore(new MemoryBackend());

    expect(store.getDefaultKbId()).toBeNull();
    store.setScope('tenant-1:user-a');
    store.setDefaultKbId('kb-a');
    expect(store.getDefaultKbId()).toBe('kb-a');
    store.setScope('tenant-1:user-b');
    expect(store.getDefaultKbId()).toBeNull();
    store.setDefaultKbId('kb-b');
    store.setScope('tenant-1:user-a');
    expect(store.getDefaultKbId()).toBe('kb-a');
    store.setScope('tenant-1:user-b');
    store.setDefaultKbId(null);
    expect(store.getDefaultKbId()).toBeNull();
  });

  it('never lists recordings from another account', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);
    store.setScope('tenant-1:user-a');
    store.upsert(recording('a', '2026-11-20T10:00:00Z', 'A'));

    store.setScope('tenant-1:user-b');

    expect(store.list()).toEqual([]);
    expect(store.get('a')).toBeNull();
    expect(backend.get('recording:doc:a')).toBeDefined();

    store.setScope('tenant-1:user-a');
    expect(store.list().map((item) => item.id)).toEqual(['a']);
  });

  it('preserves index entries owned by other accounts', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);

    store.setScope('tenant-1:user-a');
    store.upsert(recording('a', '2026-11-20T10:00:00Z'));
    store.setScope('tenant-1:user-b');
    store.upsert(recording('b', '2026-11-20T11:00:00Z'));

    store.setScope('tenant-1:user-a');
    expect(store.list().map((item) => item.id)).toEqual(['a']);
    store.setScope('tenant-1:user-b');
    expect(store.list().map((item) => item.id)).toEqual(['b']);

    const index = JSON.parse(backend.get('recording:index') || '[]') as Array<{ id: string }>;
    expect(index.map((item) => item.id).sort()).toEqual(['a', 'b']);
  });

  it('adopts legacy records only when the signed-in account owns them on the server', () => {
    const backend = new MemoryBackend();
    const legacy = recording('legacy', '2026-11-20T10:00:00Z');
    backend.set('recording:doc:legacy', JSON.stringify(legacy));
    backend.set(
      'recording:index',
      JSON.stringify([
        {
          id: 'legacy',
          title: 'legacy',
          createdAt: '2026-11-20T10:00:00Z',
          durationSeconds: 30,
          status: 'recorded',
          updatedAt: 1,
        },
      ]),
    );
    const store = new RecordingStore(backend);

    store.setScope('tenant-1:new-user');
    expect(store.list()).toEqual([]);
    expect(store.adoptLegacy(new Set())).toBe(0);
    expect(store.list()).toEqual([]);

    store.setScope('tenant-1:owner');
    expect(store.adoptLegacy(new Set(['legacy']))).toBe(1);
    expect(store.list().map((item) => item.id)).toEqual(['legacy']);

    store.setScope('tenant-1:new-user');
    expect(store.list()).toEqual([]);
  });

  it('matches a card file across address spellings', () => {
    const backend = new MemoryBackend();
    const store = new RecordingStore(backend);
    store.setScope('tenant-1:user-a');
    store.upsert({
      id: 'r1',
      title: '会议',
      createdAt: '2026-12-07T10:00:00Z',
      durationSeconds: 60,
      audioUri: 'file:///audio/note.opus',
      source: 'card',
      deviceId: 'D1:A1:D6:00:00:01',
      cardFileName: 'note20261207-104729.opus',
      status: 'ready',
      exports: [],
      updatedAt: 1,
    });

    // Same file reported with a lower-case, separator-free address: it must not
    // look unsynced, otherwise the card list flashes every imported recording.
    expect(store.findByCardFile('d1a1d6000001', 'note20261207-104729.opus')?.id).toBe('r1');
    expect(store.findByCardFile('D1-A1-D6-00-00-01', 'note20261207-104729.opus')?.id).toBe('r1');
    expect(store.findByCardFile('D1:A1:D6:00:00:01', 'note20261207-999999.opus')).toBeNull();
  });
});
