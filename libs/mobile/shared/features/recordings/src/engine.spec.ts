import { RecordingEngine, type RecordingApi } from './engine';
import { RecordingStore, type RecordingStoreBackend } from './local-store';
import type { WkRecording } from '@open-webui-react-native/shared/data-access/weknora';

jest.mock('expo-file-system', () => ({
  File: class MockFile {
    public readonly exists = false;
    public delete(): void {
      return;
    }
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/storage', () => ({
  storage: {
    getString: (): string | undefined => undefined,
    set: (): void => undefined,
    delete: (): void => undefined,
    getAllKeys: (): Array<string> => [],
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/weknora', () => ({
  createRecording: jest.fn(),
  getRecording: jest.fn(),
  patchRecording: jest.fn(),
  retryRecording: jest.fn(),
  saveRecordingToKb: jest.fn(),
  deleteRecording: jest.fn(),
}));

jest.mock('react-native-uuid', () => ({
  __esModule: true,
  default: { v4: () => '00000000-0000-4000-8000-000000000001' },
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
}

const remoteRecording = (status: WkRecording['status']): WkRecording => ({
  id: '00000000-0000-4000-8000-000000000001',
  title: '客户拜访',
  status,
  source: 'card',
  duration_seconds: 90,
  file_name: 'note.ogg',
  mime_type: 'audio/ogg',
  file_size: 10,
  exports: [],
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-20T10:00:00Z',
});

describe('RecordingEngine', () => {
  it('keeps the original file name and marks imported audio as an upload', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });

    const local = engine.ingestUpload({
      audioUri: 'file:///audio/meeting.mp3',
      audioBytes: 21_988_411,
      durationSeconds: 1099,
      title: 'Q4 产品复盘会',
      fileName: 'meeting.mp3',
    });

    expect(local.source).toBe('upload');
    expect(local.cardSn).toBeUndefined();
    expect(local.deviceId).toBeUndefined();
    expect(local.sourceFileName).toBe('meeting.mp3');

    await engine.startProcessing(local.id);

    expect(api.create.mock.calls[0][0]).toEqual({ uri: 'file:///audio/meeting.mp3', name: 'meeting.mp3' });
    expect(api.create.mock.calls[0][1]).toMatchObject({ source: 'upload' });
  });

  it('uploads once, polls to ready and notifies the terminal state', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const onTerminalStatus = jest.fn();
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, {
      sleep: async () => undefined,
      maxPollAttempts: 2,
      onTerminalStatus,
    });
    const local = engine.ingestFromCard({
      audioUri: 'file:///audio/note.ogg',
      audioBytes: 10,
      durationSeconds: 90,
      title: '客户拜访',
      deviceId: 'CB08',
    });

    const result = await engine.startProcessing(local.id);

    expect(result.status).toBe('ready');
    expect(result.audioUri).toBe('file:///audio/note.ogg');
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0][0]).toEqual({
      uri: 'file:///audio/note.ogg',
      name: `${local.id}.ogg`,
    });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(store.get(local.id)?.status).toBe('ready');
    expect(onTerminalStatus).toHaveBeenCalledTimes(1);
    expect(onTerminalStatus.mock.calls[0][0]).toMatchObject({ id: local.id, status: 'ready' });
  });

  it('single-flights concurrent processing of the same recording', async () => {
    const store = new RecordingStore(new MemoryBackend());
    let release: (value: WkRecording) => void = () => undefined;
    const createPromise = new Promise<WkRecording>((resolve) => {
      release = resolve;
    });
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockReturnValue(createPromise),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });

    const first = engine.startProcessing(local.id);
    const second = engine.startProcessing(local.id);
    release(remoteRecording('ready'));

    await Promise.all([first, second]);

    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('keeps local audio and marks upload failure', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockRejectedValue(new Error('network down')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });

    await expect(engine.startProcessing(local.id)).rejects.toThrow('network down');

    const failed = store.get(local.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.error?.code).toBe('upload_failed');
    expect(failed?.audioUri).toBe('file:///audio/note.ogg');
  });

  it('reconciles a ready server row when a local recording is failed', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });
    store.upsert({ ...local, status: 'failed', error: { stage: 'summary', code: 'summary_failed' } });

    const result = await engine.retry(local.id);

    expect(result.status).toBe('ready');
    expect(api.get).toHaveBeenCalledWith(local.id);
    expect(api.retry).not.toHaveBeenCalled();
  });

  it('uses the summary title when the server still has a generated title', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn().mockResolvedValue({
        ...remoteRecording('ready'),
        title: '录音 2026-11-20 21:55',
        summary: {
          title: '客户拜访',
          tldr: '客户预算 80 万。',
          key_points: [],
        },
      }),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });
    store.upsert({ ...local, status: 'failed', error: { stage: 'summary', code: 'summary_failed' } });

    const result = await engine.retry(local.id);

    expect(result.status).toBe('ready');
    expect(result.title).toBe('客户拜访');
  });

  it('reconciles older ready rows with a generated title on resume', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn().mockResolvedValue({
        ...remoteRecording('ready'),
        title: '录音 2026-11-20 21:55',
        summary: { title: '客户拜访', tldr: '客户预算 80 万。', key_points: [] },
      }),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({
      audioUri: 'file:///audio/note.ogg',
      durationSeconds: 1,
      title: '录音 2026-11-20 21:55',
    });
    store.upsert({ ...local, status: 'ready' });

    await engine.resume();
    await Promise.resolve();

    expect(store.get(local.id)?.title).toBe('客户拜访');
  });

  it('deletes local audio when a recording is removed', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const deleteAudio = jest.fn();
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { deleteAudio });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });

    await engine.delete(local.id, true);

    expect(deleteAudio).toHaveBeenCalledWith('file:///audio/note.ogg');
    expect(store.get(local.id)).toBeNull();
    expect(api.delete).toHaveBeenCalledWith(local.id);
  });

  it('saves to a KB without duplicating an existing export', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn().mockResolvedValue({
        id: 'export-1',
        recording_id: 'rec-1',
        knowledge_base_id: 'kb-1',
        knowledge_id: 'k-1',
        created_at: '2026-11-20T10:00:00Z',
        updated_at: '2026-11-20T10:00:00Z',
      }),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });
    store.upsert({ ...store.get(local.id)!, status: 'ready', summary: { title: 'T', tldr: 'L', key_points: [] } });

    await engine.save(local.id, 'kb-1');
    await engine.save(local.id, 'kb-1');

    const saved = store.get(local.id);
    expect(saved?.exports).toHaveLength(1);
    expect(saved?.status).toBe('archived');
    expect(api.save).toHaveBeenCalledTimes(2);
  });

  it('keeps todo checks local and clears them when unchecked', () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });
    const listener = jest.fn();
    const unsubscribe = engine.subscribe(listener);

    engine.setTodoChecked(local.id, '下周五前发试点方案', true);

    expect(store.get(local.id)?.todoChecks).toEqual({ 下周五前发试点方案: true });
    expect(listener).toHaveBeenCalled();

    engine.setTodoChecked(local.id, '下周五前发试点方案', false);

    expect(store.get(local.id)?.todoChecks).toEqual({});

    unsubscribe();
  });
  it('does not write a stale processing result into a different account', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    let release: (value: WkRecording) => void = () => undefined;
    const createPromise = new Promise<WkRecording>((resolve) => {
      release = resolve;
    });
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockReturnValue(createPromise),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 1 });

    const processing = engine.startProcessing(local.id);
    store.setScope('tenant-1:user-b');
    release(remoteRecording('ready'));
    await processing;

    expect(store.list()).toEqual([]);
    expect(store.get(local.id)).toBeNull();

    store.setScope('tenant-1:user-a');
    expect(store.get(local.id)?.status).toBe('uploading');
  });

  it('adopts legacy rows only after the server list confirms ownership', async () => {
    const backend = new MemoryBackend();
    const legacy = {
      ...remoteRecording('ready'),
      id: 'legacy-recording',
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
    };
    backend.set(
      'recording:doc:legacy-recording',
      JSON.stringify({
        id: 'legacy-recording',
        title: '旧录音',
        createdAt: '2026-11-20T10:00:00Z',
        durationSeconds: 30,
        audioUri: 'file:///audio/legacy.ogg',
        source: 'card',
        status: 'ready',
        exports: [],
        updatedAt: 1,
      }),
    );
    backend.set(
      'recording:index',
      JSON.stringify([
        {
          id: 'legacy-recording',
          title: '旧录音',
          createdAt: '2026-11-20T10:00:00Z',
          durationSeconds: 30,
          status: 'ready',
          updatedAt: 1,
        },
      ]),
    );
    const store = new RecordingStore(backend);
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn(),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const listServerRecordings = jest.fn().mockResolvedValue({
      items: [{ id: 'legacy-recording' }],
      nextCursor: null,
    });
    const engine = new RecordingEngine(store, api, {
      sleep: async () => undefined,
      listServerRecordings,
    });

    await engine.resume();

    expect(listServerRecordings).toHaveBeenCalled();
    expect(store.list().map((item) => item.id)).toEqual(['legacy-recording']);
    expect(store.isLegacyAdopted()).toBe(true);
    expect(legacy.id).toBe('legacy-recording');
  });

  it('uploads a row that never reached the upload stage on resume', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('ready')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });

    // A row with local audio whose upload never started (the app died, or the
    // foreground handoff threw before startProcessing ran).
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    expect(store.get(local.id)?.status).toBe('recorded');

    await engine.resume();
    await Promise.resolve();

    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('automatically retries a background upload failure once per launch', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      // The upload fails while the phone is asleep (Doze defers the network).
      create: jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn().mockRejectedValue(new Error('offline')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });

    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });

    await expect(engine.startProcessing(local.id)).rejects.toThrow('network');
    expect(store.get(local.id)?.error?.stage).toBe('upload');
    expect(api.create).toHaveBeenCalledTimes(1);

    await engine.autoRetryUploadFailures();
    expect(api.create).toHaveBeenCalledTimes(2);

    // Once per launch: a flapping network must not spin on the user's data.
    await engine.autoRetryUploadFailures();
    expect(api.create).toHaveBeenCalledTimes(2);
  });

  it('does not send an upload while the app cannot upload in the background', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, {
      sleep: async () => undefined,
      maxPollAttempts: 1,
      canUpload: () => false,
    });

    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    const row = await engine.startProcessing(local.id);

    // The audio is safe locally; the upload waits for a foreground window instead
    // of opening a socket the OS can suspend.
    expect(api.create).not.toHaveBeenCalled();
    expect(row.status).toBe('uploading');
  });

  it('allows an upload started inside a foreground sync window when background uploads are blocked', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, {
      sleep: async () => undefined,
      maxPollAttempts: 1,
      canUpload: () => false,
    });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    const releaseWindow = engine.beginForegroundSyncWindow();

    const processing = engine.startProcessing(local.id);
    releaseWindow();
    await processing;

    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('blocks new uploads after a foreground sync window has been released', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, {
      sleep: async () => undefined,
      maxPollAttempts: 1,
      canUpload: () => false,
    });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    const releaseWindow = engine.beginForegroundSyncWindow();

    releaseWindow();
    releaseWindow();
    const row = await engine.startProcessing(local.id);

    expect(api.create).not.toHaveBeenCalled();
    expect(row.status).toBe('uploading');
  });

  it('hands the accepted upload to the native poller only after the server creates it', async () => {
    const store = new RecordingStore(new MemoryBackend());
    let resolveCreate: (value: WkRecording) => void = () => undefined;
    const createPromise = new Promise<WkRecording>((resolve) => {
      resolveCreate = resolve;
    });
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockReturnValue(createPromise),
      get: jest.fn().mockResolvedValue(remoteRecording('ready')),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    const onUploadAccepted = jest.fn();

    const processing = engine.startProcessing(local.id, { onUploadAccepted });

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(onUploadAccepted).not.toHaveBeenCalled();

    resolveCreate(remoteRecording('summarizing'));
    await processing;

    expect(onUploadAccepted).toHaveBeenCalledTimes(1);
    expect(onUploadAccepted.mock.calls[0][0]).toMatchObject({ id: local.id, status: 'summarizing' });
  });

  it('does not hand off to the native poller when the upload fails', async () => {
    const store = new RecordingStore(new MemoryBackend());
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockRejectedValue(new Error('network down')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api);
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });
    const onUploadAccepted = jest.fn();

    await expect(engine.startProcessing(local.id, { onUploadAccepted })).rejects.toThrow('network down');

    expect(onUploadAccepted).not.toHaveBeenCalled();
  });

  it('re-sends an upload that stalled while the screen was off', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('ready')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });

    store.upsert({ ...store.get(local.id)!, status: 'uploading', updatedAt: Date.now() - 200_000 });

    await engine.recoverStalledUploads();

    expect(api.create).toHaveBeenCalledTimes(1);

    // Once per launch: a genuinely slow upload must not be re-sent in a loop.
    store.upsert({ ...store.get(local.id)!, status: 'uploading', updatedAt: Date.now() - 200_000 });
    await engine.recoverStalledUploads();
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('leaves non-upload failures to the explicit retry button', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api: jest.Mocked<RecordingApi> = {
      create: jest.fn().mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    };
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });

    store.upsert({
      ...store.get(local.id)!,
      status: 'failed',
      error: { stage: 'sync', code: 'poll_failed', message: '录音整理失败' },
    });

    await engine.autoRetryUploadFailures();

    expect(api.create).not.toHaveBeenCalled();
    expect(api.retry).not.toHaveBeenCalled();
  });
});

describe('RecordingEngine upload retry rules', () => {
  const makeApi = (overrides: Partial<RecordingApi> = {}): jest.Mocked<RecordingApi> =>
    ({
      create: jest.fn(),
      get: jest.fn(),
      patch: jest.fn(),
      retry: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
      ...overrides,
    }) as jest.Mocked<RecordingApi>;

  it('keeps the HTTP status on a failed upload', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api = makeApi({
      create: jest.fn().mockRejectedValue(Object.assign(new Error('当前版本支持 12 小时内的录音'), { status: 400 })),
    });
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 50000 });

    await expect(engine.startProcessing(local.id)).rejects.toThrow('12 小时');

    const failed = store.get(local.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.error).toMatchObject({ stage: 'upload', code: 'upload_failed', status: 400 });
  });

  it('does not auto-resend a 4xx upload rejection on every launch', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api = makeApi({
      create: jest.fn().mockRejectedValue(Object.assign(new Error('当前版本支持 12 小时内的录音'), { status: 400 })),
    });
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 50000 });

    await expect(engine.startProcessing(local.id)).rejects.toThrow('12 小时');
    await engine.autoRetryUploadFailures();
    await engine.autoRetryUploadFailures();

    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('still auto-retries a retryable 5xx upload failure once', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api = makeApi({
      create: jest
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('服务暂时不可用'), { status: 503 }))
        .mockResolvedValue(remoteRecording('summarizing')),
      get: jest.fn().mockRejectedValue(new Error('offline')),
    });
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 1 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });

    await expect(engine.startProcessing(local.id)).rejects.toThrow('服务暂时不可用');
    await engine.autoRetryUploadFailures();

    expect(api.create).toHaveBeenCalledTimes(2);
  });

  it('re-uploads local audio when retrying a row whose server draft is gone', async () => {
    const store = new RecordingStore(new MemoryBackend());
    store.setScope('tenant-1:user-a');
    const api = makeApi({
      create: jest.fn().mockResolvedValue(remoteRecording('ready')),
      get: jest.fn().mockRejectedValue(Object.assign(new Error('录音不存在'), { status: 404 })),
    });
    const engine = new RecordingEngine(store, api, { sleep: async () => undefined, maxPollAttempts: 2 });
    const local = engine.ingestFromCard({ audioUri: 'file:///audio/note.ogg', durationSeconds: 10 });

    store.upsert({
      ...store.get(local.id)!,
      status: 'failed',
      error: { stage: 'sync', code: 'recording_missing', message: '录音不存在' },
    });

    const retried = await engine.retry(local.id);

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.retry).not.toHaveBeenCalled();
    expect(retried.status).toBe('ready');
  });
});
