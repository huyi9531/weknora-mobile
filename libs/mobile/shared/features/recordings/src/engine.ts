import { File } from 'expo-file-system';
import uuid from 'react-native-uuid';
import {
  createRecording as apiCreateRecording,
  deleteRecording as apiDeleteRecording,
  getRecording as apiGetRecording,
  patchRecording as apiPatchRecording,
  retryRecording as apiRetryRecording,
  saveRecordingToKb as apiSaveRecordingToKb,
  type CreateRecordingInput,
  type RecordingUploadAsset,
  WkRecording,
} from '@open-webui-react-native/shared/data-access/weknora';
import { recordingLog, recordingWarn } from './log';
import { isGeneratedRecordingTitle } from './recording-display';
import type { LocalRecording, LocalRecordingStatus, RecordingStore } from './local-store';

export interface RecordingApi {
  create(asset: RecordingUploadAsset, input: CreateRecordingInput): Promise<WkRecording>;
  get(id: string): Promise<WkRecording>;
  patch(id: string, input: { title?: string; summary?: WkRecording['summary'] }): Promise<WkRecording>;
  retry(id: string, stage: 'transcribe' | 'summarize'): Promise<void>;
  save(
    id: string,
    input: { knowledgeBaseId: string; includeTranscript?: boolean; includeAudio?: boolean },
  ): Promise<WkRecording['exports'][number]>;
  delete(id: string): Promise<void>;
}

export const recordingApi: RecordingApi = {
  create: apiCreateRecording,
  get: apiGetRecording,
  patch: apiPatchRecording,
  retry: apiRetryRecording,
  save: apiSaveRecordingToKb,
  delete: apiDeleteRecording,
};

export interface IngestRecordingInput {
  audioUri: string;
  audioBytes?: number;
  durationSeconds: number;
  title?: string;
  deviceId?: string;
  cardSn?: string;
  cardFileName?: string;
  source?: 'card' | 'upload';
  createdAt?: string;
}

export interface ServerRecordingPage {
  items: Array<{ id: string }>;
  nextCursor: string | null;
}

export type ListServerRecordings = (cursor?: string, limit?: number) => Promise<ServerRecordingPage>;

export interface StartProcessingOptions {
  /**
   * Called once the server has created the recording row, before the first
   * status poll. Used to hand the real id to the native foreground service only
   * after the upload exists server-side, so its worker does not give up on a
   * missing row while a background upload is still in flight.
   */
  onUploadAccepted?: (recording: LocalRecording) => void;
}

export interface RecordingEngineOptions {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  onTerminalStatus?: (recording: LocalRecording) => void;
  deleteAudio?: (uri: string) => Promise<void> | void;
  listServerRecordings?: ListServerRecordings;
  /**
   * Whether an upload may start right now. The app wires this to "the UI is
   * visible": a multipart POST opened while the screen is off can be suspended by
   * Doze and then never resolves (the row sits at 「正在整理」 for the whole upload
   * timeout), so the request waits for a foreground window instead. The audio is
   * already local, so nothing is lost by waiting.
   */
  canUpload?: () => boolean;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class RecordingEngine {
  private readonly inFlight = new Map<string, Promise<LocalRecording>>();

  /**
   * Foreground-started sync windows. While one is open, an upload may start even
   * after the app moves to the background: the card transfer itself keeps a
   * foreground service alive and the user already initiated this work. Ordinary
   * background work still obeys `canUpload`.
   */
  private foregroundSyncWindows = 0;

  /**
   * Rows whose background upload failure was already retried once automatically.
   * Memory-only: a fresh launch may try again, but a flapping network inside one
   * session must not spin on the same recording.
   */
  private readonly autoRetried = new Set<string>();

  /** Rows whose stalled upload was already re-sent once in this launch. */
  private readonly recoveredStalls = new Set<string>();

  private readonly canUpload: () => boolean;

  private readonly listeners = new Set<() => void>();

  private readonly pollIntervalMs: number;

  private readonly maxPollAttempts: number;

  private readonly sleep: (ms: number) => Promise<void>;

  private readonly onTerminalStatus?: (recording: LocalRecording) => void;

  private readonly deleteAudio: (uri: string) => Promise<void> | void;

  private readonly listServerRecordings?: ListServerRecordings;

  constructor(
    private readonly store: RecordingStore,
    private readonly api: RecordingApi = recordingApi,
    options: RecordingEngineOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 2_500;
    // 720 * 2.5 s = 30 minutes, matching the native service's poll window. A
    // multi-hour recording can spend well over 10 minutes in ASR + summary.
    this.maxPollAttempts = options.maxPollAttempts ?? 720;
    this.sleep = options.sleep ?? defaultSleep;
    this.onTerminalStatus = options.onTerminalStatus;
    this.deleteAudio = options.deleteAudio ?? deleteFile;
    this.listServerRecordings = options.listServerRecordings;
    this.canUpload = options.canUpload ?? (() => true);
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  public refresh(): void {
    this.notify();
  }

  public ingestFromCard(input: IngestRecordingInput): LocalRecording {
    const createdAt = input.createdAt ?? new Date().toISOString();
    const recording: LocalRecording = {
      id: uuid.v4() as string,
      title: input.title?.trim() || defaultRecordingTitle(createdAt),
      createdAt,
      durationSeconds: Math.max(0, Math.round(input.durationSeconds)),
      audioUri: input.audioUri,
      audioBytes: input.audioBytes,
      deviceId: input.deviceId,
      cardSn: input.cardSn,
      cardFileName: input.cardFileName,
      source: input.source ?? 'card',
      status: 'recorded',
      exports: [],
      updatedAt: Date.now(),
    };
    this.store.upsert(recording);
    recordingLog('ingest', {
      id: recording.id,
      source: recording.source,
      durationSeconds: recording.durationSeconds,
      bytes: recording.audioBytes ?? null,
      cardFileName: recording.cardFileName ?? null,
    });
    this.notify();

    return recording;
  }

  /**
   * Adds an audio file the user picked from the phone (a meeting recorded
   * elsewhere, a file someone sent). It reuses the card pipeline but is tagged
   * `upload`, so the server does not expect a card serial for it.
   */
  public ingestUpload(input: {
    audioUri: string;
    audioBytes?: number;
    durationSeconds?: number;
    title?: string;
    fileName?: string;
  }): LocalRecording {
    const local = this.ingestFromCard({
      audioUri: input.audioUri,
      audioBytes: input.audioBytes,
      durationSeconds: input.durationSeconds ?? 0,
      title: input.title,
      source: 'upload',
    });

    if (input.fileName) {
      // Keep the real extension: the server validates the audio format from the
      // file name, and importing an .mp3 under an .ogg name would break ASR.
      this.store.upsert({ ...local, sourceFileName: input.fileName });
    }

    return { ...local, sourceFileName: input.fileName };
  }

  public async startProcessing(id: string, options: StartProcessingOptions = {}): Promise<LocalRecording> {
    const existing = this.inFlight.get(id);

    if (existing) {
      return existing;
    }

    const run = this.process(id, options.onUploadAccepted).finally(() => {
      this.inFlight.delete(id);
      this.notify();
    });
    this.inFlight.set(id, run);

    return run;
  }

  /**
   * Opens a window for sync work the user started while the screen was on.
   * The returned release function is idempotent. New uploads outside an open
   * window still wait for `canUpload()` as before.
   */
  public beginForegroundSyncWindow = (): (() => void) => {
    this.foregroundSyncWindows += 1;
    let open = true;

    return () => {
      if (!open) {
        return;
      }

      open = false;
      this.foregroundSyncWindows = Math.max(0, this.foregroundSyncWindows - 1);
    };
  };

  public async retry(id: string): Promise<LocalRecording> {
    const local = this.require(id);

    recordingLog('retry_start', {
      id,
      localStatus: local.status,
      errorStage: local.error?.stage ?? null,
      errorCode: local.error?.code ?? null,
      errorStatus: local.error?.status ?? null,
    });

    // The local row can be failed while the server row has already recovered
    // (for example after a backend fix or a retry from another device). Read
    // the server first so "重试" reconciles instead of asking the server to
    // retry a recording that is already ready.
    let remoteMissing = false;

    try {
      const remote = await this.api.get(id);
      const updated = this.applyRemote(id, remote);

      recordingLog('retry_remote_status', { id, remoteStatus: remote.status });

      if (remote.status === 'ready' || remote.status === 'archived') {
        return updated;
      }

      if (remote.status === 'transcribing' || remote.status === 'summarizing') {
        return this.poll(id);
      }
    } catch (error) {
      // A 404 means the server draft expired or was deleted while the audio is
      // still on the phone. Fall through to a fresh upload instead of asking
      // the server to retry a row that no longer exists.
      const status = (error as { status?: number } | null)?.status ?? null;

      remoteMissing = status === 404;
      recordingWarn(remoteMissing ? 'retry_server_missing' : 'retry_remote_check_failed', { id, status });
    }

    if (!local.transcript) {
      // No transcript means either the upload never reached the server or the
      // server draft is gone (or ASR failed). Re-running create is idempotent
      // on the server when the row still exists; the subsequent poll/retry
      // path refreshes a server-side failure.
      if (local.error?.stage === 'upload' || remoteMissing) {
        recordingLog('retry_reupload', {
          id,
          reason: local.error?.stage === 'upload' ? 'upload_failed' : 'server_missing',
        });

        return this.startProcessing(id);
      }
    }

    const stage = local.transcript ? 'summarize' : 'transcribe';

    recordingLog('retry_server_stage', { id, stage });
    await this.api.retry(id, stage);

    if (stage === 'transcribe') {
      return this.startProcessing(id);
    }

    return this.poll(id);
  }

  public async save(
    id: string,
    knowledgeBaseId: string,
    options: { includeTranscript?: boolean; includeAudio?: boolean } = {},
  ): Promise<LocalRecording> {
    const local = this.require(id);
    const exported = await this.api.save(id, { knowledgeBaseId, ...options });
    const updated: LocalRecording = {
      ...local,
      exports: [...local.exports.filter((item) => item.knowledge_base_id !== knowledgeBaseId), exported],
      status: local.summary ? 'archived' : local.status,
      updatedAt: Date.now(),
    };
    this.store.upsert(updated);
    this.notify();

    return updated;
  }

  public async updateLocal(
    id: string,
    patch: { title?: string; summary?: LocalRecording['summary'] },
  ): Promise<LocalRecording> {
    const local = this.require(id);
    const updated: LocalRecording = {
      ...local,
      title: patch.title?.trim() || local.title,
      summary: patch.summary ?? local.summary,
      updatedAt: Date.now(),
    };
    this.store.upsert(updated);
    this.notify();

    // Local edits are the source of truth for the user. The server sync is
    // best-effort here; a later successful poll can still reconcile it.
    try {
      const remote = await this.api.patch(id, {
        title: updated.title,
        summary: updated.summary,
      });
      this.applyRemote(updated.id, remote);
    } catch {
      // Keep the local edit; the detail page must not lose text on a flaky
      // network. The next explicit retry/save can reconcile it.
    }

    return this.require(id);
  }

  /**
   * Toggle a summary todo. Checks are local UI state: they survive restarts and
   * remote polls, but are deliberately not written back to the server.
   */
  public setTodoChecked(id: string, key: string, checked: boolean): LocalRecording {
    const local = this.require(id);
    const todoChecks = { ...(local.todoChecks ?? {}) };

    if (checked) {
      todoChecks[key] = true;
    } else {
      delete todoChecks[key];
    }

    const updated: LocalRecording = { ...local, todoChecks, updatedAt: Date.now() };
    this.store.upsert(updated);
    this.notify();

    return updated;
  }

  public async delete(id: string, deleteServer = false): Promise<void> {
    const local = this.store.get(id);

    if (local) {
      await Promise.resolve(this.deleteAudio(local.audioUri)).catch(() => undefined);
    }
    this.store.remove(id);
    this.notify();

    recordingLog('delete', { id, deleteServer });

    if (deleteServer) {
      try {
        await this.api.delete(id);
      } catch {
        // Local deletion is already complete; the server draft will expire.
      }
    }
  }

  public async resume(): Promise<void> {
    const scope = this.store.getScope();

    if (!scope) {
      recordingLog('resume_skipped', { reason: 'no_scope' });

      return;
    }

    await this.adoptLegacy(scope);

    if (!this.store.isScope(scope)) {
      recordingLog('resume_aborted', { reason: 'scope_changed' });

      return;
    }

    const rows = this.store.hydrate();
    const counts: Record<string, number> = {};

    for (const row of rows) {
      counts[row.status] = (counts[row.status] ?? 0) + 1;
    }

    recordingLog('resume', { total: rows.length, counts });

    for (const item of rows) {
      if (item.status === 'recorded' || item.status === 'uploading') {
        // 'recorded' means the audio is on the phone but the upload never began
        // (the app died between ingest and the first request, or the foreground
        // handoff threw). Such a row has no other retry path.
        void this.startProcessing(item.id).catch(() => undefined);
      } else if (item.status === 'transcribing' || item.status === 'summarizing') {
        void this.poll(item.id).catch(() => undefined);
      } else if ((item.status === 'ready' || item.status === 'archived') && isGeneratedRecordingTitle(item.title)) {
        // Older rows may have been summarized before the server started
        // copying summary.title into recording.title. Reconcile once on launch.
        void this.api
          .get(item.id)
          .then((remote) => this.applyRemote(item.id, remote))
          .catch(() => undefined);
      }
    }
  }

  private async adoptLegacy(scope: string): Promise<void> {
    if (this.store.isLegacyAdopted() || !this.listServerRecordings) {
      return;
    }

    try {
      const ids = new Set<string>();
      let cursor: string | undefined;

      for (let page = 0; page < 50; page += 1) {
        const { items, nextCursor } = await this.listServerRecordings(cursor, 50);

        for (const item of items) {
          ids.add(item.id);
        }

        if (!nextCursor) {
          if (!this.store.isScope(scope)) {
            return;
          }

          const adopted = this.store.adoptLegacy(ids);

          this.store.markLegacyAdopted();

          if (adopted > 0) {
            recordingLog('legacy_adopted', { count: adopted });
          }

          this.notify();

          return;
        }

        cursor = nextCursor;
      }
    } catch {
      // Offline or transient failure: leave legacy rows hidden and retry on
      // the next resume. Never claim a row without server confirmation.
    }
  }

  private async process(id: string, onUploadAccepted?: (recording: LocalRecording) => void): Promise<LocalRecording> {
    const scope = this.store.getScope();
    let local = this.require(id);

    if (local.status === 'ready' || local.status === 'archived') {
      return local;
    }

    // Mark the row before deciding, so "waiting for a foreground window" is a
    // resumable state (`resume()` re-runs uploading rows) rather than an idle one.
    local = this.setStatus(local, 'uploading');
    const foregroundWindow = this.foregroundSyncWindows > 0;
    const uploadAllowed = foregroundWindow || this.canUpload();

    recordingLog('upload_start', {
      id,
      source: local.source,
      durationSeconds: local.durationSeconds,
      bytes: local.audioBytes ?? null,
      allowed: uploadAllowed,
      foregroundWindow,
    });

    if (!uploadAllowed) {
      return local;
    }

    let remote: WkRecording;

    try {
      remote = await this.api.create(
        { uri: local.audioUri, name: local.sourceFileName ?? `${local.id}.ogg` },
        {
          id: local.id,
          title: local.title,
          durationSeconds: local.durationSeconds,
          source: local.source,
          deviceId: local.deviceId,
          cardSn: local.cardSn,
        },
      );
    } catch (error) {
      if (!this.store.isScope(scope)) {
        return local;
      }

      this.fail(local, 'upload', 'upload_failed', error);
      throw error;
    }

    if (!this.store.isScope(scope)) {
      recordingLog('upload_aborted', { id, reason: 'scope_changed' });

      return local;
    }

    recordingLog('upload_ok', { id, remoteStatus: remote.status });
    const updated = this.applyRemote(id, remote);

    if (onUploadAccepted) {
      try {
        onUploadAccepted(updated);
      } catch (error) {
        recordingWarn('upload_handoff_failed', {
          id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (remote.status === 'ready' || remote.status === 'archived' || remote.status === 'failed') {
      return this.require(id);
    }

    return this.poll(id, scope);
  }

  /**
   * Retries uploads that failed while the phone was asleep. Doze defers the
   * network for background apps, so the upload step (unlike the card transfer)
   * genuinely can fail with a transient error; the user should not have to open
   * the recording and tap 重试 for that.
   *
   * Only the upload stage is covered: a transcribe/sync failure is a server-side
   * verdict that needs the user's attention, not a retry loop.
   */
  public async autoRetryUploadFailures(): Promise<void> {
    const scope = this.store.getScope();

    if (!scope) {
      return;
    }

    for (const row of this.store.list()) {
      const item = this.store.get(row.id);

      if (!item || item.status !== 'failed' || item.error?.stage !== 'upload') {
        continue;
      }

      // A 4xx rejection (duration/size/format validation) is a verdict, not a
      // transient network problem; resending the whole file on every launch
      // just wastes battery and memory. 408/429 and 5xx stay retryable.
      const status = item.error.status;

      if (status !== undefined && status < 500 && status !== 408 && status !== 429) {
        recordingLog('auto_retry_skip', { id: item.id, status });

        continue;
      }

      const key = `${scope}:${item.id}`;

      if (this.autoRetried.has(key)) {
        continue;
      }

      this.autoRetried.add(key);
      recordingLog('auto_retry', { id: item.id, status: status ?? null });

      try {
        await this.retry(item.id);
      } catch {
        // Still failing: the row keeps its error state and the detail page
        // offers the manual retry.
      }
    }
  }

  /**
   * Re-sends uploads that a background pass left hanging. A multipart POST opened
   * while the screen was off can be suspended by the OS and never settle, which
   * leaves the row at 「正在整理」 until the 30-minute upload timeout — far longer
   * than a user will wait. The old promise is abandoned; the server treats create
   * as idempotent on the client-provided id.
   */
  public async recoverStalledUploads(stallMs = 180_000): Promise<void> {
    const scope = this.store.getScope();

    if (!scope) {
      return;
    }

    for (const row of this.store.list()) {
      const item = this.store.get(row.id);

      if (!item) {
        continue;
      }

      const uploading = item.status === 'uploading' && Date.now() - item.updatedAt >= stallMs;

      if (item.status !== 'recorded' && !uploading) {
        continue;
      }

      const key = `${scope}:${item.id}`;

      if (this.recoveredStalls.has(key)) {
        continue;
      }

      this.recoveredStalls.add(key);
      recordingLog('stalled_upload_recover', {
        id: item.id,
        status: item.status,
        stallSeconds: Math.round((Date.now() - item.updatedAt) / 1000),
      });
      this.inFlight.delete(item.id);
      void this.startProcessing(item.id).catch(() => undefined);
    }
  }

  private async poll(id: string, scope: string | null = this.store.getScope()): Promise<LocalRecording> {
    let last = this.require(id);

    if (!scope) {
      return last;
    }

    recordingLog('poll_start', { id, maxAttempts: this.maxPollAttempts, intervalMs: this.pollIntervalMs });
    let errorLogged = false;

    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      if (!this.store.isScope(scope)) {
        recordingLog('poll_aborted', { id, reason: 'scope_changed' });

        return last;
      }

      try {
        const remote = await this.api.get(id);

        if (!this.store.isScope(scope)) {
          recordingLog('poll_aborted', { id, reason: 'scope_changed' });

          return last;
        }

        if (errorLogged) {
          recordingLog('poll_recovered', { id, attempt });
          errorLogged = false;
        }

        last = this.applyRemote(id, remote);

        if (remote.status === 'ready' || remote.status === 'archived' || remote.status === 'failed') {
          recordingLog('poll_terminal', { id, status: remote.status, attempt });

          return last;
        }
      } catch (error) {
        if (!this.store.isScope(scope)) {
          recordingLog('poll_aborted', { id, reason: 'scope_changed' });

          return last;
        }

        // A 404 means the server draft was deleted or expired. Retrying the
        // same id forever would leave the UI on "正在整理"; surface the
        // terminal failure immediately while keeping the local audio.
        if ((error as { status?: number }).status === 404) {
          this.fail(this.require(id), 'sync', 'recording_missing', error);

          return this.require(id);
        }

        if (attempt >= this.maxPollAttempts - 1) {
          this.fail(this.require(id), 'sync', 'poll_failed', error);
          throw error;
        }

        if (!errorLogged) {
          recordingWarn('poll_error', {
            id,
            attempt,
            status: (error as { status?: number }).status ?? null,
            message: error instanceof Error ? error.message : String(error),
          });
          errorLogged = true;
        }
      }

      await this.sleep(this.pollIntervalMs);
    }

    recordingWarn('poll_timeout', { id, attempts: this.maxPollAttempts, status: last.status });

    return last;
  }

  private applyRemote(id: string, remote: WkRecording): LocalRecording {
    const local = this.require(id);
    const remoteTitle = remote.title || local.title;
    const summaryTitle = remote.summary?.title?.trim();
    const generatedTitle = summaryTitle && isGeneratedRecordingTitle(remoteTitle) ? summaryTitle : remoteTitle;
    const updated: LocalRecording = {
      ...local,
      title: generatedTitle,
      status: remote.status as LocalRecordingStatus,
      transcript: remote.transcript ?? local.transcript,
      summary: remote.summary ? { ...remote.summary, key_points: remote.summary.key_points ?? [] } : local.summary,
      exports: remote.exports ?? local.exports,
      error: remote.error
        ? { stage: remote.error.stage, code: remote.error.code, message: remote.error.message }
        : undefined,
      updatedAt: Date.now(),
    };

    if (local.status !== updated.status || local.title !== updated.title) {
      recordingLog('remote_update', {
        id,
        fromStatus: local.status,
        toStatus: updated.status,
        titleChanged: local.title !== updated.title,
      });
    }

    this.store.upsert(updated);
    this.notify();

    if (updated.status === 'ready' || updated.status === 'archived' || updated.status === 'failed') {
      this.onTerminalStatus?.(updated);
    }

    return updated;
  }

  private setStatus(local: LocalRecording, status: LocalRecordingStatus): LocalRecording {
    const updated = { ...local, status, updatedAt: Date.now() };
    this.store.upsert(updated);
    this.notify();

    return updated;
  }

  private fail(local: LocalRecording, stage: string, code: string, error: unknown): void {
    const status = (error as { status?: unknown } | null)?.status;
    const message = error instanceof Error ? error.message : '录音整理失败';
    const updated: LocalRecording = {
      ...local,
      status: 'failed',
      error: {
        stage,
        code,
        message,
        ...(typeof status === 'number' ? { status } : {}),
      },
      updatedAt: Date.now(),
    };
    recordingWarn('failed', {
      id: local.id,
      stage,
      code,
      status: typeof status === 'number' ? status : null,
      message,
    });
    this.store.upsert(updated);
    this.notify();
    this.onTerminalStatus?.(updated);
  }

  private require(id: string): LocalRecording {
    const local = this.store.get(id);

    if (!local) {
      throw new Error(`Recording ${id} is not available locally`);
    }

    return local;
  }
}

async function deleteFile(uri: string): Promise<void> {
  const file = new File(uri);

  if (file.exists) {
    file.delete();
  }
}

function defaultRecordingTitle(createdAt: string): string {
  const date = new Date(createdAt);
  const pad = (value: number): string => String(value).padStart(2, '0');

  return `录音 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}
