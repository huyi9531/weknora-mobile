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

  it('remembers the default knowledge base', () => {
    const store = new RecordingStore(new MemoryBackend());

    expect(store.getDefaultKbId()).toBeNull();
    store.setDefaultKbId('kb-1');
    expect(store.getDefaultKbId()).toBe('kb-1');
    store.setDefaultKbId(null);
    expect(store.getDefaultKbId()).toBeNull();
  });
});
