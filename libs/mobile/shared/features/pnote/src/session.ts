/* eslint-disable @typescript-eslint/member-ordering -- Session keeps native event handlers next to the state they mutate and public commands grouped by workflow. */
import { useSyncExternalStore } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import { bindCard, lookupCard, unbindCard, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';

import { pnoteLog, pnoteWarn } from './log';
import {
  isPNoteAvailable,
  pnote,
  subscribePNote,
  type PNoteTransferComplete,
  type PNoteTransferError,
  type PNoteTransferProgress,
} from './native';
import {
  isBoundCard,
  parseBattery,
  parseBoundDevice,
  parseCapacity,
  parseConnection,
  parseDeleteResult,
  parseDevice,
  parseDeviceRecordingStatus,
  parseDeviceVersion,
  parseFileList,
  parseGain,
  parseGainResult,
  parseRecordState,
  parseRecordTime,
  parseRecordingFileName,
  parseSn,
  parseTransferState,
  transferErrorMessage,
  verifyCardSn,
  type PNoteBoundDevice,
  type PNoteDevice,
  type PNoteEvent,
  type PNoteFile,
  type PNoteGain,
} from './pure';

export type PNotePhase =
  'idle' | 'permission-required' | 'scanning' | 'connecting' | 'binding' | 'connected' | 'listing' | 'error';

export type PNoteRecordingState = 'idle' | 'recording' | 'paused' | 'saving';

export interface PNoteTransfer {
  name: string;
  bytes: number;
  total: number;
}

export interface PNoteCapacity {
  residueSpace: number;
  totalSpace: number;
}

export interface PNoteSessionState {
  available: boolean;
  phase: PNotePhase;
  devices: Array<PNoteDevice>;
  device: PNoteDevice | null;
  /**
   * The card this install is bound to. Persisted under `pnoteLastDevice`; null
   * means 「not bound yet」, which is the only state that allows binding a new card.
   */
  boundDevice: PNoteBoundDevice | null;
  files: Array<PNoteFile>;
  /**
   * False while the card is still streaming its file list. The firmware has been
   * observed to report files it already deleted and then correct itself, so the
   * UI must not render a half-sent list as "待同步".
   */
  filesSettled: boolean;
  recordingState: PNoteRecordingState;
  recordingSeconds: number;
  recordingFileName: string | null;
  /**
   * Name of the file the card itself reported as finished (`cmd:5`
   * record_file_state=0). This is the only reliable way to know which file the
   * recording that just stopped produced — file ordering and naming are not.
   */
  finalizedFileName: string | null;
  transfer: PNoteTransfer | null;
  battery: number | null;
  capacity: PNoteCapacity | null;
  sn: string | null;
  deviceVersion: string | null;
  gain: PNoteGain | null;
  gainSaving: boolean;
  sleeping: boolean;
  /**
   * True when the server has no card registry (old deployment), so ownership is
   * only enforced on this phone. Surfaced in the device sheet because "one card,
   * one account" silently degrades to "whoever binds first" in that mode.
   */
  registrationUnverified: boolean;
  error: string;
  notice: string;
}

export interface PNoteAcquireOptions {
  autoConnect?: boolean;
}

export interface PNoteTransferOptions {
  onProgress?: (progress: PNoteTransferProgress) => void;
}

type PendingTransfer = {
  name: string;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: (result: PNoteTransferComplete) => void;
  reject: (error: Error) => void;
};

type PendingDelete = {
  names: Array<string>;
  clearAll: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve: (success: boolean) => void;
};

const initialState: PNoteSessionState = {
  // Do not touch the native module during bundle evaluation; acquire() checks
  // availability after Expo has registered the module.
  available: true,
  phase: 'idle',
  devices: [],
  device: null,
  boundDevice: null,
  filesSettled: false,
  files: [],
  recordingState: 'idle',
  recordingSeconds: 0,
  recordingFileName: null,
  finalizedFileName: null,
  transfer: null,
  battery: null,
  capacity: null,
  sn: null,
  deviceVersion: null,
  gain: null,
  gainSaving: false,
  sleeping: false,
  registrationUnverified: false,
  error: '',
  notice: '',
};

const isGranted = (result: string): boolean => result === PermissionsAndroid.RESULTS.GRANTED;

export async function requestPNotePermissions(): Promise<boolean> {
  if (process.env.EXPO_PUBLIC_PNOTE_MOCK === '1') {
    return true;
  }

  if (Platform.OS !== 'android') {
    return false;
  }

  if (Number(Platform.Version) >= 31) {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);

    return Object.values(result).every(isGranted);
  }

  return isGranted(await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION));
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isRecordingActive = (state: PNoteRecordingState): boolean =>
  state === 'recording' || state === 'paused' || state === 'saving';

/** WkApiError carries the HTTP status; keep this module free of its class import. */
const hasApiStatus = (error: unknown, status: number): boolean =>
  typeof error === 'object' && error !== null && (error as { status?: number }).status === status;

/**
 * The card registry is optional at runtime: an app update reaches users before the
 * backend does, and an older server answers 404/405/501 under /cards. Refusing to
 * connect then would brick card binding for everyone, and such a server cannot
 * arbitrate ownership anyway. A real 5xx is different: it means the registry
 * exists but is broken, so stop instead of guessing.
 */
const isCardRegistryMissing = (error: unknown): boolean =>
  hasApiStatus(error, 404) || hasApiStatus(error, 405) || hasApiStatus(error, 501);

/** Diagnostic tag for a failed ownership lookup: status code, never the device id. */
const lookupFailureReason = (error: unknown): string => {
  const status = (error as { status?: number } | null)?.status;

  if (typeof status === 'number' && status > 0) {
    return `HTTP ${status}`;
  }

  return '网络异常';
};

const IDLE_FOREGROUND_MS = 5 * 60 * 1000;
const IDLE_BACKGROUND_MS = 60 * 1000;

/**
 * Message carried by a transfer that a teardown path had to abandon. The phone
 * may still hold a partial file, so the caller must be able to retry instead of
 * waiting on a promise that can never settle.
 */
const CARD_DISCONNECTED_MESSAGE = '录音卡连接已断开，请重新连接后再同步';

// A card recording transfers roughly ten times faster than real time, so a total
// transfer budget would cap the usable recording length (the old 180 s ceiling
// rejected anything longer than about 30 minutes). Watch for silence instead and
// re-arm the timer on every progress event.
export const TRANSFER_STALL_TIMEOUT_MS = 60 * 1000;

/**
 * How long to wait for the card's `finish:1` marker before treating the list as
 * complete. Firmware that never sends it must not hide the pending files forever.
 */
const FILES_SETTLE_TIMEOUT_MS = 2 * 1000;

/**
 * How long after a connection we trust an incoming SN as “this is the card we
 * just connected to”. The goal is catching a wrong card, not blocking the
 * firmware of older models that never answer `getSn()`.
 */
const BINDING_VERIFY_TIMEOUT_MS = 3 * 1000;

const readBoundDevice = (): PNoteBoundDevice | null => {
  try {
    return parseBoundDevice(appStorageService.pnoteLastDevice.get());
  } catch {
    // Storage must never make the card unusable.
    return null;
  }
};

export class PNoteSession {
  private state: PNoteSessionState = initialState;

  private listeners = new Set<() => void>();

  private consumers = 0;

  private initialized = false;

  private nativeUnsubscribe: (() => void) | null = null;

  private scanTimer: ReturnType<typeof setTimeout> | null = null;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;

  private listTimer: ReturnType<typeof setTimeout> | null = null;

  private filesSettleTimer: ReturnType<typeof setTimeout> | null = null;

  private recordTimer: ReturnType<typeof setInterval> | null = null;

  private recordStartedAt: number | null = null;

  private pendingTransfer: PendingTransfer | null = null;

  /** Last 10% bucket logged for the in-flight transfer. */
  private progressLogBucket = -1;

  private pendingDelete: PendingDelete | null = null;

  private pendingGain: PNoteGain | null = null;

  private transferProgress: ((progress: PNoteTransferProgress) => void) | null = null;

  private receivedFiles = false;

  /** Chunks of one `cmd:4` list response, keyed by name until `finish:1`. */
  private fileListBatch = new Map<string, PNoteFile>();

  private autoConnectRequested = false;

  private backgroundSync = false;

  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private bindingCheck: { timer: ReturnType<typeof setTimeout> } | null = null;

  /**
   * True while the card that just connected still needs to be registered on the
   * server. Until registration succeeds the session stays in 'binding' so audio
   * cannot be recorded against a card that may belong to someone else.
   */
  private pendingRegistration = false;
  /**
   * True only between the vendor's `connect_state=1` and the next teardown.
   * `state.device` cannot stand in for this: connect() sets it before the BLE
   * link exists, and the SDK reports a failed attempt as `connect_state=0` —
   * the same packet a real disconnect produces.
   */
  private linkEstablished = false;

  /** One registration request at a time; a connect storm must not spam /cards/bind. */
  private registerInFlight = false;

  private cardLookupTimer: ReturnType<typeof setTimeout> | null = null;

  /** Why the last ownership lookup failed, so the refusal message can say it. */
  private cardLookupFailure: string | null = null;

  /** The server has no /cards routes (old deployment): local bindings are the only authority. */
  private cardRegistryMissing = false;

  private foreground = true;

  /**
   * Wall-clock time of the last background transition. JS timers stop while the
   * app is in the background (React Native's JavaTimerManager clears its frame
   * callback on pause), so a timeout that fired after a wake-up cannot tell
   * "the card was silent" from "we were asleep". Callers compare against this
   * instead of trusting the timer that just ran.
   */
  private lastBackgroundAt = 0;

  private lastActivityAt = Date.now();

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  public getSnapshot = (): PNoteSessionState => this.state;

  public acquire = (options?: PNoteAcquireOptions): (() => void) => {
    this.consumers += 1;
    let released = false;

    const release = (): void => {
      if (released) {
        return;
      }

      released = true;
      this.release();
    };

    if (!this.ensureNative()) {
      return release;
    }

    this.setState({ boundDevice: readBoundDevice() });
    this.dropForeignBinding();

    if (options?.autoConnect) {
      void this.autoConnect();
    }

    return release;
  };

  private release = (): void => {
    this.consumers = Math.max(0, this.consumers - 1);

    if (this.consumers > 0) {
      return;
    }

    this.clearScanTimers();
    this.stopSearch();
    this.cancelPendingTransfer('页面已关闭');
    this.clearBindingCheck();
    this.clearCardLookup();
    this.sendAppShowState(2);
    this.closeIfUnused();
  };

  private emit = (): void => {
    this.listeners.forEach((listener) => listener());
  };

  private setState = (patch: Partial<PNoteSessionState>): void => {
    this.state = { ...this.state, ...patch };
    this.emit();
  };

  private ensureNative = (): boolean => {
    if (this.initialized) {
      return true;
    }

    if (!isPNoteAvailable()) {
      this.setState({
        available: false,
        phase: 'error',
        error: '当前安装包不包含录音卡模块，请重新安装 Android 正式包。',
      });

      return false;
    }

    try {
      pnote.initialize();
      this.nativeUnsubscribe = subscribePNote({
        onEvent: this.handleEvent,
        onProgress: this.handleProgress,
        onComplete: this.handleComplete,
        onError: this.handleTransferError,
      });
      this.initialized = true;
      this.setState({ available: true });

      return true;
    } catch (error) {
      this.setState({
        available: false,
        phase: 'error',
        error: error instanceof Error ? error.message : '录音卡初始化失败',
      });

      return false;
    }
  };

  private handleEvent = (event: PNoteEvent): void => {
    const device = parseDevice(event);

    if (device) {
      const alreadyListed = this.state.devices.some((item) => item.address === device.address);

      this.setState({
        devices: alreadyListed ? this.state.devices : [...this.state.devices, { ...device, cardState: 'unknown' }],
      });

      this.scheduleCardLookup();

      const bound = this.state.boundDevice ?? readBoundDevice();

      if (this.autoConnectRequested && isBoundCard(bound, device)) {
        this.autoConnectRequested = false;
        this.clearScanTimers();
        this.stopSearch();
        this.connect(device);
      } else if (!this.autoConnectRequested) {
        this.clearScanTimers();
        this.stopSearch();
        this.setState({ phase: 'idle' });
      }
      // Otherwise keep scanning: the bound card may still show up inside the budget.
    }

    const connection = parseConnection(event);

    if (connection) {
      if (connection.connected) {
        this.clearTimer('scan');
        this.clearTimer('connect');
        this.stopSearch();
        this.autoConnectRequested = false;
        this.resetFileListBatch();
        this.linkEstablished = true;
        const deviceInfo: PNoteDevice = {
          name: connection.name || this.state.device?.name || '录音卡',
          address: connection.address || this.state.device?.address || '',
        };

        const bound = this.state.boundDevice ?? readBoundDevice();
        const matched = bound !== null && deviceInfo.address !== '' && isBoundCard(bound, deviceInfo);

        if (bound && deviceInfo.address && !matched) {
          pnoteWarn('card_connected_rejected', { reason: 'bound_card_mismatch' });

          // Defensive: a card we did not ask for answered. Never let it overwrite
          // the bound record, and never leave it usable.
          try {
            pnote.closeConnect();
          } catch {
            // Best-effort disconnect.
          }

          this.setState({
            device: null,
            files: [],
            phase: 'error',
            recordingState: 'idle',
            error: '连接到的录音卡与你绑定的不是同一张，已断开。',
          });

          return;
        }

        // Bound locally is not the same as bound on the server: an existing
        // install may have bound the card before the registry existed, and a
        // fresh account has no row at all. Register whenever the server does not
        // already report this card as ours. 'unknown' (offline) stays usable
        // because a matched local binding is the offline fallback.
        this.pendingRegistration = !matched;
        pnoteLog('card_connected', {
          name: deviceInfo.name,
          matched,
          pendingRegistration: this.pendingRegistration,
        });

        if (deviceInfo.address) {
          this.saveBoundDevice(
            deviceInfo,
            matched && bound ? bound.sn : null,
            matched && bound ? bound.ownerUserId : undefined,
          );
        }

        this.setState({
          device: deviceInfo,
          // A card that still needs server registration is not usable yet: stay in
          // 'binding' so startRecording stays closed.
          phase: this.pendingRegistration ? 'binding' : 'connected',
          files: [],
          error: '',
          notice: '',
          recordingState: 'idle',
          recordingSeconds: 0,
          recordingFileName: null,
          sn: null,
          deviceVersion: null,
          gain: null,
          gainSaving: false,
          sleeping: false,
        });
        this.touch();

        if (deviceInfo.address) {
          this.armBindingCheck();
        }

        try {
          pnote.sendAppShowState(1);
          pnote.syncTime();
          pnote.getBattery();
          pnote.getCapacity();
          pnote.getRecordState();
          pnote.getRecordingFileName();
          pnote.getRecordingTime();
          pnote.getSn();
          pnote.getDeviceVersion();
          pnote.getDeviceGain();
        } catch {
          // The device may disappear between the event and these best-effort requests.
        }

        setTimeout(() => {
          if (this.state.device?.address === deviceInfo.address) {
            this.refreshFiles();
          }
        }, 300);
      } else {
        this.clearTimer('connect');
        this.clearTimer('list');
        this.clearBindingCheck();
        this.stopRecordTimer();
        this.resetFileListBatch();
        const idleDisconnect =
          !isRecordingActive(this.state.recordingState) && Date.now() - this.lastActivityAt >= IDLE_BACKGROUND_MS;
        const wasConnected = this.linkEstablished;

        this.linkEstablished = false;
        pnoteWarn('card_disconnected', {
          wasConnected,
          idleDisconnect,
          hadDevice: Boolean(this.state.device),
        });
        this.setState({
          device: null,
          files: [],
          phase: 'idle',
          recordingState: 'idle',
          recordingSeconds: 0,
          recordingFileName: null,
          transfer: null,
          sn: null,
          deviceVersion: null,
          gain: null,
          gainSaving: false,
          sleeping: idleDisconnect,
          error: idleDisconnect
            ? ''
            : wasConnected
              ? '录音卡连接已断开，请重新连接。'
              : '连接失败：请确认手机蓝牙已打开、录音卡已开机，且没有被其他手机占用。',
        });
        this.resolvePendingDelete(false);
        this.failPendingTransfer(CARD_DISCONNECTED_MESSAGE);
        this.closeIfUnused();
      }
    }

    const files = parseFileList(event);

    if (files) {
      this.clearTimer('list');
      const finished = event.finish === '1';

      if (files.length > 0) {
        this.receivedFiles = true;

        for (const file of files) {
          this.fileListBatch.set(file.name, file);
        }
        // The card reports its directory in several small `cmd:4` chunks, not one
        // frame. Replace the previous chunk on every event loses all but the
        // last four files (older multi-hour recordings silently disappear).
        const merged = Array.from(this.fileListBatch.values()).sort((left, right) =>
          right.name.localeCompare(left.name),
        );
        pnoteLog('files_list', { count: files.length, total: merged.length, settled: finished });
        this.setState({
          files: merged,
          phase: 'connected',
          error: '',
          notice: '',
          filesSettled: finished,
        });

        if (!finished) {
          this.armFilesSettle();
        } else {
          this.clearFilesSettle();
        }
      } else if (finished) {
        // The card sends the real rows first and then an empty finish packet.
        // Never let that terminal packet erase the list, but do take it as the
        // "list is complete" signal.
        pnoteLog('files_list_empty', { receivedFiles: this.receivedFiles });
        this.clearFilesSettle();
        this.setState(
          this.receivedFiles
            ? { filesSettled: true }
            : { files: [], phase: 'connected', notice: '录音卡里还没有录音文件。', filesSettled: true },
        );
      }
    }

    const transfer = parseTransferState(event);

    if (transfer?.state === 4 && transfer.name) {
      this.setState({
        transfer: {
          name: transfer.name,
          bytes: this.state.transfer?.name === transfer.name ? this.state.transfer.bytes : 0,
          total: this.state.transfer?.name === transfer.name ? this.state.transfer.total : 0,
        },
      });
    }

    const recording = parseRecordState(event);

    if (recording) {
      this.handleRecordState(recording.state, recording.fileName);
    }

    const deviceRecording = parseDeviceRecordingStatus(event);

    if (deviceRecording) {
      this.handleDeviceRecordingStatus(deviceRecording.recording);
    }

    const recordTime = parseRecordTime(event);

    if (recordTime !== null) {
      this.applyRecordTime(recordTime);
    }

    const recordingFileName = parseRecordingFileName(event);

    if (recordingFileName) {
      this.setState({ recordingFileName });
    }

    if (event.cmd === '5') {
      const finalized = event.data as { name?: unknown; record_file_state?: unknown } | undefined;
      const finalizedName = typeof finalized?.name === 'string' ? finalized.name : '';
      const state = finalized?.record_file_state;
      const done = state === undefined || state === null || String(state) === '0';

      if (finalizedName && done) {
        this.setState({ finalizedFileName: finalizedName });
      }
    }

    const sn = parseSn(event);

    if (sn) {
      this.setState({ sn });
      this.verifyBinding(sn);
    }

    const deviceVersion = parseDeviceVersion(event);

    if (deviceVersion) {
      this.setState({ deviceVersion });
    }

    const gain = parseGain(event);

    if (gain !== null) {
      this.setState({ gain });
    }

    const gainResult = parseGainResult(event);

    if (gainResult) {
      this.handleGainResult(gainResult.success);
    }

    const deleteResult = parseDeleteResult(event);

    if (deleteResult) {
      this.handleDeleteResult(deleteResult.success);
    }

    const battery = parseBattery(event);

    if (battery !== null) {
      this.setState({ battery });
    }

    const capacity = parseCapacity(event);

    if (capacity) {
      this.setState({ capacity });
    }
  };

  private handleDeviceRecordingStatus = (recording: boolean): void => {
    if (recording) {
      if (this.state.recordingState !== 'recording') {
        this.startRecordTimer();
      }
      this.setState({ recordingState: 'recording', error: '' });

      return;
    }

    // cmd:9 cannot distinguish paused from idle. Keep a local pause state and
    // only use this packet to correct an idle/recording mismatch.
    if (this.state.recordingState === 'recording' || this.state.recordingState === 'idle') {
      this.stopRecordTimer();
      this.setState({ recordingState: 'idle' });
    }
  };

  private applyRecordTime = (seconds: number): void => {
    this.recordStartedAt = this.state.recordingState === 'recording' ? Date.now() - Math.max(0, seconds) * 1000 : null;
    this.setState({ recordingSeconds: Math.max(0, Math.round(seconds)) });
  };

  private handleGainResult = (success: boolean): void => {
    const pending = this.pendingGain;

    this.pendingGain = null;

    if (!pending) {
      this.setState({ gainSaving: false });

      return;
    }

    if (success) {
      this.setState({ gain: pending, gainSaving: false, notice: '录音灵敏度已更新。' });
    } else {
      this.setState({ gainSaving: false, error: '设置录音灵敏度失败，请重试。' });
    }
  };

  private handleDeleteResult = (success: boolean): void => {
    const pending = this.pendingDelete;

    if (!pending) {
      return;
    }

    this.pendingDelete = null;
    clearTimeout(pending.timer);

    if (success) {
      this.setState({
        files: pending.clearAll ? [] : this.state.files.filter((file) => !pending.names.includes(file.name)),
        notice: pending.clearAll ? '录音卡文件已清空。' : `已删除 ${pending.names.length} 条录音卡文件。`,
        error: '',
      });
    } else {
      this.setState({ error: '录音卡删除失败，请重试。' });
    }

    pending.resolve(success);
  };

  private resolvePendingDelete = (success: boolean): void => {
    const pending = this.pendingDelete;

    if (!pending) {
      return;
    }

    this.pendingDelete = null;
    clearTimeout(pending.timer);
    pending.resolve(success);
  };

  private handleProgress = (progress: PNoteTransferProgress): void => {
    const pending = this.pendingTransfer;

    if (pending?.name !== progress.name) {
      return;
    }

    if (progress.total > 0) {
      const bucket = Math.min(10, Math.floor((progress.bytes / progress.total) * 10));

      if (bucket > this.progressLogBucket) {
        this.progressLogBucket = bucket;
        pnoteLog('transfer_progress', {
          name: progress.name,
          percent: Math.min(100, bucket * 10),
          bytes: progress.bytes,
          total: progress.total,
        });
      }
    }

    this.armTransferWatchdog(pending);
    this.setState({
      transfer: {
        name: progress.name,
        bytes: progress.bytes,
        total: progress.total,
      },
    });
    this.transferProgress?.(progress);
  };

  private handleComplete = (result: PNoteTransferComplete): void => {
    const pending = this.pendingTransfer;

    if (!pending) {
      return;
    }

    this.pendingTransfer = null;
    this.clearTransferWatchdog(pending);
    pnoteLog('transfer_complete', {
      name: result.name,
      bytes: result.bytes,
      format: result.format,
    });
    this.setState({ transfer: null });
    this.scheduleIdleDisconnect();
    pending.resolve(result);
  };

  private handleTransferError = (error: PNoteTransferError): void => {
    const pending = this.pendingTransfer;
    const stateMatch = /record_file_state=(\d+)/.exec(error.message);
    const message = stateMatch ? transferErrorMessage(Number(stateMatch[1])) : error.message;

    pnoteWarn('transfer_error', {
      name: error.name,
      raw: error.message,
      message,
      active: pending?.name ?? null,
    });

    if (!pending || pending.name !== error.name) {
      // Native cleanup events (a replaced stream, a cancelled transfer) can
      // arrive after the session already dropped the pending transfer, or name
      // a different file. They must not kill the active transfer or paint an
      // error over it.
      return;
    }

    this.pendingTransfer = null;
    this.clearTransferWatchdog(pending);
    pending.reject(new Error(message));
    this.setState({
      transfer: null,
      error: message,
      phase: this.state.device ? 'connected' : this.state.phase,
    });
    this.scheduleIdleDisconnect();
  };

  private handleRecordState = (state: number, fileName?: string): void => {
    const wasActive = isRecordingActive(this.state.recordingState);

    pnoteLog('recording_state', {
      from: this.state.recordingState,
      eventState: state,
      fileName: fileName ?? null,
    });

    if (state === 1) {
      this.clearIdleTimer();
      this.startRecordTimer();
      this.setState({ recordingState: 'recording', error: '' });
    } else if (state === 2) {
      this.clearIdleTimer();
      this.stopRecordTimer();
      this.setState({ recordingState: 'paused' });
    } else {
      this.stopRecordTimer();
      this.setState({
        recordingState: 'idle',
        recordingFileName: fileName ?? this.state.recordingFileName,
      });

      if (wasActive) {
        setTimeout(() => {
          if (this.state.device) {
            this.refreshFiles();
          }

          this.closeIfUnused();
          this.scheduleIdleDisconnect();
        }, 800);
      }
    }
  };

  private clearTimer = (name: 'scan' | 'connect' | 'list'): void => {
    if (name === 'scan' && this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }

    if (name === 'connect' && this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    if (name === 'list' && this.listTimer) {
      clearTimeout(this.listTimer);
      this.listTimer = null;
    }
  };

  private clearScanTimers = (): void => {
    this.clearTimer('scan');
    this.clearTimer('connect');
    this.clearTimer('list');
  };

  private stopSearch = (): void => {
    try {
      pnote.stopSearch();
    } catch {
      // Best-effort; the card may already be disconnected.
    }
  };

  private sendAppShowState = (state: number): void => {
    try {
      pnote.sendAppShowState(state);
    } catch {
      // The native module may be unavailable during teardown.
    }
  };

  private saveBoundDevice = (device: PNoteDevice, sn: string | null, ownerUserId?: string): void => {
    const bound: PNoteBoundDevice = {
      name: device.name,
      address: device.address,
      sn,
      ownerUserId,
      boundAt: new Date().toISOString(),
    };

    try {
      appStorageService.pnoteLastDevice.set(JSON.stringify(bound));
    } catch {
      // Persistence must not block a connection.
    }

    this.setState({ boundDevice: bound });
  };

  private clearBoundDevice = (): void => {
    try {
      appStorageService.pnoteLastDevice.remove();
    } catch {
      // Best-effort cleanup; the state below is still authoritative this session.
    }

    this.setState({ boundDevice: null });
  };

  /**
   * A card is bound to an account, not to the install. When another account logs
   * in on the same phone the previous binding must not be inherited: otherwise
   * the new user connects to someone else's card and the server refusal only
   * surfaces later, as an unexplained upload failure.
   */
  private dropForeignBinding = (): void => {
    const bound = readBoundDevice();
    const userId = weknoraAuth$.peek().user?.id;

    if (!bound?.ownerUserId || !userId || bound.ownerUserId === userId) {
      return;
    }

    this.clearBoundDevice();
    this.setState({ notice: '上一个账号绑定的录音卡已解除，请重新绑定你的卡。' });
  };

  /**
   * Ownership is checked before connecting, so a card bound to another account
   * never gets a BLE connection. Debounced because the card reports one event per
   * advertisement.
   */
  private scheduleCardLookup = (): void => {
    if (this.cardLookupTimer) {
      return;
    }

    this.cardLookupTimer = setTimeout(() => {
      this.cardLookupTimer = null;
      void this.resolveCardStates();
    }, 300);
  };

  private resolveCardStates = async (): Promise<void> => {
    const pending = this.state.devices.filter((item) => (item.cardState ?? 'unknown') === 'unknown');

    if (pending.length === 0) {
      return;
    }

    const resolved = await Promise.all(
      pending.map(async (device) => {
        try {
          return { address: device.address, state: await lookupCard(device.address) } as const;
        } catch (error) {
          // Offline or server error: stay 'unknown' and let connect() fall back to
          // the locally remembered binding. Keep the reason: "check your network"
          // is a lie when the server answered with 500.
          this.cardLookupFailure = lookupFailureReason(error);
          this.cardRegistryMissing = isCardRegistryMissing(error);

          if (this.cardRegistryMissing) {
            this.setState({ registrationUnverified: true });
          }

          return { address: device.address, state: 'unknown' as const };
        }
      }),
    );

    if (resolved.some((entry) => entry.state !== 'unknown')) {
      this.cardLookupFailure = null;
      this.cardRegistryMissing = false;
      this.setState({ registrationUnverified: false });
    }

    // The server is the authority: if our own card now belongs to another
    // account (released elsewhere, transferred by support), drop the local
    // record so the UI never claims ownership it no longer has.
    const bound = this.state.boundDevice ?? readBoundDevice();
    const lost = resolved.find(
      (entry) => entry.state === 'other' && bound !== null && isBoundCard(bound, { address: entry.address }),
    );

    if (lost) {
      this.clearBoundDevice();
      this.setState({ notice: '这张录音卡已绑定其他账号，已解除本机的绑定记录。' });
    }

    this.setState({
      devices: this.state.devices.map((item) => {
        const hit = resolved.find((entry) => entry.address === item.address);

        return hit ? { ...item, cardState: hit.state } : item;
      }),
    });
  };

  /**
   * Registers the card on the server. Idempotent, and called after every
   * connection: a local binding is an offline cache, never proof that the server
   * knows this card (an install can predate the registry, or a neighbour account
   * can have bound it).
   *
   * `blocking` keeps the session in 'binding' until the server answers — used when
   * this install has no local binding yet, so a card that may belong to someone
   * else never accepts a recording. For an already-bound card the call is a
   * background refresh: only a refusal (409) tears the card down, a network error
   * leaves the offline fallback usable.
   *
   * A null SN means the firmware never answered getSn(); the server then keys the
   * binding on the MAC.
   */
  private registerCard = async (sn: string | null, blocking = true): Promise<void> => {
    const device = this.state.device;

    if (!device?.address) {
      this.pendingRegistration = false;

      return;
    }

    if (this.registerInFlight) {
      return;
    }

    this.registerInFlight = true;

    try {
      const binding = await bindCard({ sn, mac: device.address, name: device.name });
      const ownerUserId = weknoraAuth$.peek().user?.id;

      pnoteLog('card_bind_ok', { blocking });
      this.pendingRegistration = false;
      this.saveBoundDevice({ name: device.name, address: device.address }, binding.sn || sn || null, ownerUserId);

      if (blocking) {
        this.setState({ phase: 'connected', notice: '' });
        this.refreshFiles();
      } else {
        this.setState({ notice: '' });
      }
    } catch (error) {
      this.pendingRegistration = false;
      const status = (error as { status?: number } | null)?.status ?? null;
      const registryMissing = isCardRegistryMissing(error);

      pnoteWarn('card_bind_failed', { blocking, status, registryMissing });

      if (registryMissing) {
        // Old deployment: record the binding locally so the card stays usable and
        // say so, instead of failing a feature the server never had.
        this.cardRegistryMissing = true;
        this.saveBoundDevice({ name: device.name, address: device.address }, sn, weknoraAuth$.peek().user?.id);
        this.setState({ phase: 'connected', notice: '', registrationUnverified: true });
        this.refreshFiles();

        return;
      }

      if (!blocking && !hasApiStatus(error, 409)) {
        // Offline: the matched local binding is the fallback, and the next
        // connection retries the registration.
        this.setState({ notice: '这张录音卡还没和服务器同步，联网后会自动补登记。' });

        return;
      }

      try {
        pnote.closeConnect();
      } catch {
        // Best-effort disconnect.
      }

      this.clearBoundDevice();
      this.setState({
        device: null,
        files: [],
        phase: 'error',
        recordingState: 'idle',
        error: hasApiStatus(error, 409)
          ? '这张录音卡已绑定其他账号，已断开连接。'
          : '需要联网完成录音卡绑定，请检查网络后重试。',
      });
    } finally {
      this.registerInFlight = false;
    }
  };

  private armBindingCheck = (): void => {
    this.clearBindingCheck();

    const timer = setTimeout(() => {
      this.bindingCheck = null;

      if (this.pendingRegistration) {
        // Firmware that never answers getSn(): register by MAC so the card stays usable.
        void this.registerCard(null);

        return;
      }

      if (this.state.phase === 'connected' || this.state.phase === 'listing') {
        this.setState({ notice: '未能核验录音卡身份，请确认这是你的卡。' });
        // Already usable locally: make sure the server has this card too.
        void this.registerCard(null, false);
      }
    }, BINDING_VERIFY_TIMEOUT_MS);

    this.bindingCheck = { timer };
  };

  private clearBindingCheck = (): void => {
    if (!this.bindingCheck) {
      return;
    }

    clearTimeout(this.bindingCheck.timer);
    this.bindingCheck = null;
  };

  private clearCardLookup = (): void => {
    if (!this.cardLookupTimer) {
      return;
    }

    clearTimeout(this.cardLookupTimer);
    this.cardLookupTimer = null;
  };

  /**
   * Runs once per connection, inside the verify window. Never interrupts an
   * active recording: the card has already been trusted by then and dropping it
   * would lose audio.
   */
  private verifyBinding = (sn: string): void => {
    const bound = this.state.boundDevice;

    if (!this.bindingCheck) {
      return;
    }

    if (isRecordingActive(this.state.recordingState)) {
      this.clearBindingCheck();
      this.pendingRegistration = false;

      return;
    }

    if (this.pendingRegistration) {
      this.clearBindingCheck();
      void this.registerCard(sn);

      return;
    }

    if (!bound) {
      this.clearBindingCheck();

      return;
    }

    this.clearBindingCheck();

    const verdict = verifyCardSn(bound, sn);

    if (verdict === 'unverified') {
      this.saveBoundDevice({ name: bound.name, address: bound.address }, sn, bound.ownerUserId);
      this.setState({ notice: '已绑定这张录音卡。' });
      void this.registerCard(sn, false);

      return;
    }

    if (verdict === 'mismatch') {
      try {
        pnote.closeConnect();
      } catch {
        // Best-effort disconnect.
      }

      this.setState({
        device: null,
        files: [],
        phase: 'error',
        recordingState: 'idle',
        error: '这张卡不是已绑定的录音卡，已断开连接。',
      });

      return;
    }

    // Same card: still re-register, because the server row may be missing on an
    // install that bound the card before the registry existed.
    void this.registerCard(sn, false);
  };

  private startRecordTimer = (reset = false): void => {
    if (reset || this.recordStartedAt === null) {
      this.recordStartedAt = Date.now() - this.state.recordingSeconds * 1000;
    }

    if (this.recordTimer) {
      return;
    }

    this.recordTimer = setInterval(() => {
      if (this.recordStartedAt !== null) {
        // Use wall-clock elapsed time so a backgrounded JS timer does not
        // under-count after the app returns to the foreground.
        this.setState({ recordingSeconds: Math.floor((Date.now() - this.recordStartedAt) / 1000) });
      }
    }, 1000);
  };

  private stopRecordTimer = (): void => {
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = null;
    }

    this.recordStartedAt = null;
  };

  private cancelPendingTransfer = (message: string): void => {
    const pending = this.pendingTransfer;

    if (!pending) {
      return;
    }

    pnoteWarn('transfer_cancelled', { name: pending.name, message });
    this.pendingTransfer = null;
    this.clearTransferWatchdog(pending);
    this.stopNativeTransfer(pending.name);
    pending.reject(new Error(message));
    this.setState({ transfer: null });
  };

  private stopNativeTransfer = (name: string): void => {
    try {
      pnote.stopTransfer(name);
    } catch {
      // Best-effort: the caller already abandoned this transfer.
    }
  };

  /**
   * Abandons an in-flight transfer without touching the rest of the state: the
   * teardown paths set their own snapshot. The promise must reject here, or an
   * `await`ed ingest hangs forever and the retry gate never opens again.
   */
  private failPendingTransfer = (message: string): void => {
    const pending = this.pendingTransfer;

    if (!pending) {
      return;
    }

    pnoteWarn('transfer_failed', { name: pending.name, message });
    this.pendingTransfer = null;
    this.clearTransferWatchdog(pending);
    this.stopNativeTransfer(pending.name);
    pending.reject(new Error(message));
  };

  private clearFilesSettle = (): void => {
    if (this.filesSettleTimer) {
      clearTimeout(this.filesSettleTimer);
      this.filesSettleTimer = null;
    }
  };

  private resetFileListBatch = (): void => {
    this.receivedFiles = false;
    this.fileListBatch.clear();
  };

  private armFilesSettle = (): void => {
    this.clearFilesSettle();
    this.filesSettleTimer = setTimeout(() => {
      this.filesSettleTimer = null;

      if (!this.state.filesSettled) {
        this.setState({ filesSettled: true });
      }
    }, FILES_SETTLE_TIMEOUT_MS);
  };

  private clearTransferWatchdog = (pending: PendingTransfer): void => {
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
  };

  private armTransferWatchdog = (pending: PendingTransfer): void => {
    this.clearTransferWatchdog(pending);
    pending.timer = setTimeout(() => {
      if (this.pendingTransfer !== pending) {
        return;
      }

      this.cancelPendingTransfer('录音传输超时');
    }, TRANSFER_STALL_TIMEOUT_MS);
  };

  public autoConnect = async (): Promise<void> => {
    if (
      !this.ensureNative() ||
      this.state.phase === 'connected' ||
      this.state.phase === 'connecting' ||
      this.state.phase === 'scanning' ||
      Boolean(this.state.device)
    ) {
      return;
    }

    const granted = await requestPNotePermissions();

    if (this.consumers === 0 || !this.initialized) {
      return;
    }

    if (!granted) {
      this.autoConnectRequested = false;
      this.setState({
        phase: 'permission-required',
        error: '需要蓝牙扫描和连接权限才能发现录音卡。',
      });

      return;
    }

    const bound = this.state.boundDevice ?? readBoundDevice();

    if (bound) {
      this.autoConnectRequested = true;
      this.connect(bound, true);

      return;
    }

    // First run: list nearby cards instead of grabbing whichever appears first.
    await this.startScan(false);
  };

  public startScan = async (autoConnect = false): Promise<void> => {
    if (!this.ensureNative() || this.state.phase === 'scanning' || this.state.phase === 'connecting') {
      return;
    }

    const granted = await requestPNotePermissions();

    if (this.consumers === 0 || !this.initialized) {
      return;
    }

    if (!granted) {
      this.autoConnectRequested = false;
      this.setState({
        phase: 'permission-required',
        error: '需要蓝牙扫描和连接权限才能发现录音卡。',
      });

      return;
    }

    // Checked after the permission grant: reading the adapter on Android 12+
    // itself needs BLUETOOTH_CONNECT, and an unreadable state must not block.
    if (this.isBluetoothOff()) {
      this.autoConnectRequested = false;
      this.failBluetoothOff();

      return;
    }

    this.clearScanTimers();
    this.autoConnectRequested = autoConnect;
    this.resetFileListBatch();
    this.linkEstablished = false;
    this.setState({
      devices: [],
      files: [],
      device: null,
      phase: 'scanning',
      error: '',
      notice: '',
    });

    try {
      pnote.startSearch();
    } catch (error) {
      this.setAttemptError(error, '无法开始扫描');

      return;
    }

    this.scanTimer = setTimeout(() => {
      this.stopSearch();

      if (this.state.phase === 'scanning') {
        this.autoConnectRequested = false;
        const bound = this.state.boundDevice ?? readBoundDevice();

        this.setState({
          phase: 'idle',
          error: bound
            ? '没有发现你绑定的录音卡。如果换了新卡，请在设备页选择「更换录音卡」。'
            : '没有发现录音卡，请确认录音卡已开机并靠近手机。',
        });
      }
    }, 15000);
  };

  public stopScan = (): void => {
    this.clearTimer('scan');
    this.stopSearch();
    this.autoConnectRequested = false;

    if (this.state.phase === 'scanning') {
      this.setState({ phase: 'idle' });
    }
  };

  public connect = (device: PNoteDevice, fallbackToScan = false): void => {
    if (!this.ensureNative()) {
      return;
    }

    const bound = this.state.boundDevice ?? readBoundDevice();

    pnoteLog('card_connect_request', {
      name: device.name,
      cardState: device.cardState ?? null,
      hasLocalBinding: Boolean(bound),
    });

    // The server says this card belongs to another account: never open a BLE
    // connection to it, regardless of what the phone remembers locally.
    if (device.cardState === 'other') {
      pnoteWarn('card_connect_rejected', { reason: 'other_account' });
      this.setState({
        phase: 'error',
        device: null,
        error: '这张录音卡已绑定其他账号，不能连接。',
      });

      return;
    }

    if (bound && !isBoundCard(bound, device)) {
      pnoteWarn('card_connect_rejected', { reason: 'not_bound_card' });
      this.setState({
        phase: 'error',
        device: null,
        error: '这不是你绑定的录音卡。要换卡，请在设备页选择「更换录音卡」。',
      });

      return;
    }

    // Offline and nothing remembered locally: we cannot tell whose card this is,
    // so it must not be connected. A deployment without the registry is the one
    // exception: there is nothing to ask, and blocking would make the card
    // unusable on that server instead of merely unverified.
    if (device.cardState === 'unknown' && !bound && !this.cardRegistryMissing) {
      pnoteWarn('card_connect_rejected', { reason: 'unverified', lookupFailure: this.cardLookupFailure });
      this.setState({
        phase: 'error',
        device: null,
        error: this.cardLookupFailure
          ? `需要联网验证这张录音卡（${this.cardLookupFailure}），请重试。`
          : '需要联网验证这张录音卡，请检查网络后重试。',
      });

      return;
    }

    // The adapter is the cheapest explanation for a link that never forms, and
    // the vendor SDK cannot tell us: it reports a refused connectGatt as the very
    // same `connect_state=0` a real disconnect produces.
    if (this.isBluetoothOff()) {
      this.failBluetoothOff();

      return;
    }

    this.clearScanTimers();
    this.clearIdleTimer();
    this.stopSearch();
    this.linkEstablished = false;
    this.setState({
      device,
      phase: 'connecting',
      sleeping: false,
      error: '',
      notice: '',
    });

    try {
      pnote.connectDevice(device.name, device.address);
      pnote.sendAppShowState(1);
      pnote.syncTime();
    } catch (error) {
      this.setAttemptError(error, '连接录音卡失败');

      return;
    }

    this.connectTimer = setTimeout(
      () => {
        if (fallbackToScan) {
          this.setState({ device: null, phase: 'idle' });
          void this.startScan(true);

          return;
        }

        try {
          pnote.closeConnect();
        } catch {
          // Best-effort cleanup after timeout.
        }

        pnoteWarn('card_connect_timeout', { fallbackToScan, timeoutMs: fallbackToScan ? 5000 : 12000 });
        this.setState({
          device: null,
          phase: 'error',
          sleeping: false,
          error: '连接超时，可能这张卡正在被其他手机占用，或电量不足。',
        });
      },
      fallbackToScan ? 5000 : 12000,
    );
  };

  public disconnect = (): void => {
    if (isRecordingActive(this.state.recordingState)) {
      this.setState({ error: '请先停止录音，再断开录音卡。' });

      return;
    }

    this.clearScanTimers();
    this.clearIdleTimer();
    this.clearBindingCheck();
    this.clearCardLookup();
    this.stopSearch();
    this.stopRecordTimer();
    this.resetFileListBatch();
    this.autoConnectRequested = false;
    this.linkEstablished = false;

    try {
      pnote.closeConnect();
    } catch {
      // Best-effort disconnect.
    }

    this.resolvePendingDelete(false);
    this.failPendingTransfer(CARD_DISCONNECTED_MESSAGE);
    this.setState({
      device: null,
      files: [],
      phase: 'idle',
      recordingState: 'idle',
      recordingSeconds: 0,
      recordingFileName: null,
      transfer: null,
      sn: null,
      deviceVersion: null,
      gain: null,
      gainSaving: false,
      sleeping: false,
      error: '',
      notice: '',
    });
    this.closeIfUnused();
  };

  /**
   * Releases the bound card so another one can be bound. Local only for now; the
   * server-side unbind arrives with the binding registry.
   */
  /**
   * Releases the card on the server and then locally. A 404 means it was already
   * released elsewhere, which is success for the user. Anything else keeps the
   * local binding so the card stays usable instead of silently half-unbound.
   */
  public forgetDevice = async (): Promise<boolean> => {
    if (isRecordingActive(this.state.recordingState)) {
      this.setState({ error: '录音进行中，请先停止录音再更换录音卡。' });

      return false;
    }

    const bound = this.state.boundDevice ?? readBoundDevice();

    if (bound) {
      try {
        await unbindCard({ sn: bound.sn, mac: bound.address });
      } catch (error) {
        if (!hasApiStatus(error, 404)) {
          this.setState({ error: '解除绑定失败，请检查网络后重试。' });

          return false;
        }
      }
    }

    this.clearBoundDevice();
    this.disconnect();
    this.setState({ devices: [], notice: '已解除绑定，点选你的录音卡即可重新绑定。' });

    return true;
  };

  public refreshFiles = (): void => {
    if (!this.state.device) {
      return;
    }

    this.touch();
    this.clearTimer('list');
    this.resetFileListBatch();
    this.clearFilesSettle();
    this.setState({ phase: 'listing', error: '', notice: '', filesSettled: false });

    this.listTimer = setTimeout(() => {
      if (this.state.phase === 'listing') {
        this.setState({
          phase: 'connected',
          error: '读取录音文件超时，请重试。',
        });
      }
    }, 6000);

    try {
      pnote.getRecordFileList();
    } catch (error) {
      this.setOperationError(error, '读取录音文件失败');
      this.setState({ phase: this.state.device ? 'connected' : 'error' });
    }
  };

  public startRecording = (): void => {
    if (!this.state.device || this.state.phase !== 'connected') {
      pnoteWarn('record_start_blocked', { phase: this.state.phase, hasDevice: Boolean(this.state.device) });
      this.setState({ error: '请先连接录音卡，再开始录音。' });

      return;
    }

    try {
      this.clearIdleTimer();
      pnoteLog('record_start_requested');
      pnote.startRecord();
      this.setState({
        recordingState: 'recording',
        recordingSeconds: 0,
        recordingFileName: null,
        error: '',
        notice: '',
      });
      this.startRecordTimer(true);
    } catch (error) {
      pnoteWarn('record_start_failed', { message: error instanceof Error ? error.message : String(error) });
      this.setOperationError(error, '无法开始录音');
    }
  };

  public pauseRecording = (): void => {
    this.clearIdleTimer();

    try {
      pnote.pauseRecord();
      this.stopRecordTimer();
      this.setState({ recordingState: 'paused' });
    } catch (error) {
      this.setOperationError(error, '无法暂停录音');
    }
  };

  public continueRecording = (): void => {
    this.clearIdleTimer();

    try {
      pnote.continueRecord();
      this.setState({ recordingState: 'recording', error: '' });
      this.startRecordTimer();
    } catch (error) {
      this.setOperationError(error, '无法继续录音');
    }
  };

  public stopRecording = async (): Promise<void> => {
    if (!isRecordingActive(this.state.recordingState)) {
      return;
    }

    this.stopRecordTimer();
    pnoteLog('record_stop_requested', { fileName: this.state.recordingFileName ?? null });
    this.setState({ recordingState: 'saving', error: '' });

    try {
      pnote.stopRecord();
    } catch (error) {
      pnoteWarn('record_stop_failed', { message: error instanceof Error ? error.message : String(error) });
      this.setOperationError(error, '无法停止录音');
      this.setState({ recordingState: 'idle' });
      this.closeIfUnused();

      return;
    }

    await wait(800);

    if (this.state.device) {
      this.refreshFiles();
    }

    this.setState({ recordingState: 'idle' });
    this.closeIfUnused();
  };

  public transferFile = (file: PNoteFile, options?: PNoteTransferOptions): Promise<PNoteTransferComplete> => {
    if (this.pendingTransfer) {
      pnoteWarn('transfer_rejected', { reason: 'busy', name: file.name, activeName: this.pendingTransfer.name });

      return Promise.reject(new Error('已有录音正在传输'));
    }

    pnoteLog('transfer_requested', { name: file.name, size: file.size, timeSeconds: file.time });
    this.progressLogBucket = -1;
    this.clearIdleTimer();
    this.transferProgress = options?.onProgress ?? null;
    this.setState({
      transfer: { name: file.name, bytes: 0, total: file.size },
      error: '',
    });

    return new Promise((resolve, reject) => {
      const pending: PendingTransfer = { name: file.name, timer: null, resolve, reject };

      this.pendingTransfer = pending;
      this.armTransferWatchdog(pending);

      try {
        pnote.startTransfer(file.name, file.size, 0);
      } catch (error) {
        this.cancelPendingTransfer(error instanceof Error ? error.message : '无法开始传输录音');
      }
    });
  };

  /**
   * Ask the card which file the current recording is writing (SDK
   * `getFileNameOnlyRecording`). The reply arrives as `cmd:11 data.recordName`
   * and lands in `recordingFileName` — that name, not the file list order, is
   * the identity of the recording that just stopped.
   */
  public refreshRecordingFileName = (): void => {
    try {
      pnote.getRecordingFileName();
    } catch {
      // Older firmware may not answer; the caller falls back to the file list.
    }
  };

  public setGain = (gain: PNoteGain): void => {
    if (!this.state.device || this.state.gainSaving) {
      return;
    }

    this.touch();
    this.pendingGain = gain;
    this.setState({ gainSaving: true, error: '' });

    try {
      pnote.setDeviceGain(gain);
    } catch (error) {
      this.pendingGain = null;
      this.setState({ gainSaving: false });
      this.setOperationError(error, '设置录音灵敏度失败');
    }
  };

  public cancelTransfer = (): void => {
    if (!this.pendingTransfer) {
      return;
    }

    this.cancelPendingTransfer('已取消传输');
    this.setState({ phase: this.state.device ? 'connected' : this.state.phase });
  };

  public deleteFiles = (names: Array<string>): Promise<boolean> => {
    if (!this.state.device || names.length === 0) {
      return Promise.resolve(false);
    }

    if (this.pendingDelete) {
      this.setState({ error: '请等待上一条删除操作完成。' });

      return Promise.resolve(false);
    }

    pnoteLog('card_delete_files', { count: names.length });

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingDelete = null;
        pnoteWarn('card_delete_timeout', { count: names.length });
        this.setState({ error: '删除录音卡文件超时，请重试。' });
        resolve(false);
      }, 6000);

      this.pendingDelete = { names, clearAll: false, timer, resolve };

      try {
        names.forEach((name) => pnote.deleteFile(name));
      } catch (error) {
        this.resolvePendingDelete(false);
        this.setOperationError(error, '删除录音卡文件失败');
      }
    });
  };

  public clearFiles = (): Promise<boolean> => {
    if (!this.state.device) {
      return Promise.resolve(false);
    }

    if (this.pendingDelete) {
      this.setState({ error: '请等待上一条删除操作完成。' });

      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingDelete = null;
        this.setState({ error: '清空录音卡超时，请重试。' });
        resolve(false);
      }, 6000);

      this.pendingDelete = { names: [], clearAll: true, timer, resolve };

      try {
        pnote.deleteAllFiles();
      } catch (error) {
        this.resolvePendingDelete(false);
        this.setOperationError(error, '清空录音卡失败');
      }
    });
  };

  /**
   * While true, a background transition must not cancel the card transfer.
   * The Android RecordingSyncService owns the foreground notification and
   * keeps the process alive for the transfer/upload window.
   */
  public setBackgroundSync = (active: boolean): void => {
    this.backgroundSync = active;

    if (active) {
      // A background transition may already have armed the native idle
      // disconnect (physical-key stop). The card must stay reachable for the
      // whole sync window, so cancel it here instead of waiting for the next
      // transfer call.
      this.clearIdleTimer();
    }
  };

  public setForeground = (foreground: boolean): void => {
    this.foreground = foreground;
    pnoteLog('foreground_change', {
      foreground,
      backgroundSync: this.backgroundSync,
      hasDevice: Boolean(this.state.device),
      phase: this.state.phase,
      hasTransfer: Boolean(this.state.transfer),
    });

    if (!foreground) {
      this.lastBackgroundAt = Date.now();
      this.clearTimer('scan');
      this.clearTimer('connect');
      this.clearTimer('list');
      this.stopSearch();

      if (!this.backgroundSync) {
        this.cancelPendingTransfer('App 已进入后台');
      }

      if (this.state.phase === 'scanning' || this.state.phase === 'connecting') {
        try {
          pnote.closeConnect();
        } catch {
          // Best-effort cancellation of a connection that was in flight.
        }

        this.setState({ phase: 'idle', device: null });
      } else if (this.state.phase === 'listing') {
        this.setState({ phase: this.state.device ? 'connected' : 'idle' });
      }

      if (!this.backgroundSync) {
        this.sendAppShowState(2);
      }

      if (
        !this.backgroundSync &&
        this.state.device &&
        !isRecordingActive(this.state.recordingState) &&
        !this.state.transfer
      ) {
        this.scheduleIdleDisconnect(IDLE_BACKGROUND_MS);
      }

      return;
    }

    this.sendAppShowState(1);

    if (
      !this.backgroundSync &&
      this.state.device &&
      !isRecordingActive(this.state.recordingState) &&
      !this.state.transfer
    ) {
      if (Date.now() - this.lastActivityAt >= IDLE_BACKGROUND_MS) {
        this.closeConnection(true);
      } else {
        this.scheduleIdleDisconnect();
      }
    }

    if (this.state.device) {
      try {
        pnote.getRecordState();
        pnote.getRecordingFileName();
        pnote.getRecordingTime();
        pnote.getBattery();
        pnote.getCapacity();
        pnote.getSn();
        pnote.getDeviceVersion();
        pnote.getDeviceGain();
      } catch {
        // The card may have disconnected while the app was backgrounded.
      }

      if (this.state.phase === 'connected') {
        this.refreshFiles();
      }
    } else if (this.consumers > 0 && this.autoConnectRequested) {
      void this.autoConnect();
    }
  };

  private setOperationError = (error: unknown, fallback: string): void => {
    this.setState({
      error: error instanceof Error ? error.message : fallback,
    });
  };

  private setAttemptError = (error: unknown, fallback: string): void => {
    this.setState({
      phase: 'error',
      error: error instanceof Error ? error.message : fallback,
    });
  };

  /**
   * True only when the adapter is readable and known to be off. "Unknown" — iOS,
   * a missing BLUETOOTH_CONNECT grant, a bridge without the function — falls
   * through to the normal BLE path: a check we cannot trust must never turn a
   * working card into an unreachable one.
   */
  private isBluetoothOff = (): boolean => {
    try {
      return pnote.isBluetoothEnabled() === false;
    } catch {
      return false;
    }
  };

  private failBluetoothOff = (): void => {
    pnoteWarn('bluetooth_off');
    this.setState({
      phase: 'error',
      device: null,
      error: '手机蓝牙没有打开，请先在系统设置里打开蓝牙，再连接录音卡。',
    });
  };

  /**
   * True when the app was in the background at or after `sinceMs`. Used by the
   * card ingest to tell a real timeout apart from a timer that only ran after a
   * wake-up, where JS timers fire late in one batch.
   */
  public wasBackgroundedSince = (sinceMs: number): boolean =>
    this.lastBackgroundAt > 0 && this.lastBackgroundAt >= sinceMs;

  public touch = (): void => {
    this.lastActivityAt = Date.now();
    this.scheduleIdleDisconnect();
  };

  private clearIdleTimer = (): void => {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    try {
      pnote.cancelIdleDisconnect();
    } catch {
      // Native module may be gone during teardown.
    }
  };

  private scheduleIdleDisconnect = (delay = this.foreground ? IDLE_FOREGROUND_MS : IDLE_BACKGROUND_MS): void => {
    this.clearIdleTimer();

    if (
      !this.state.device ||
      this.backgroundSync ||
      this.state.sleeping ||
      isRecordingActive(this.state.recordingState) ||
      this.state.transfer ||
      this.state.gainSaving
    ) {
      return;
    }

    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;

      if (
        !this.state.device ||
        this.backgroundSync ||
        this.state.sleeping ||
        isRecordingActive(this.state.recordingState) ||
        this.state.transfer ||
        this.state.gainSaving
      ) {
        return;
      }

      this.closeConnection(true);
    }, delay);

    try {
      pnote.scheduleIdleDisconnect(delay);
    } catch {
      // The JS timer above remains the fallback when the native module is gone.
    }
  };

  private closeIfUnused = (): void => {
    if (this.consumers > 0 || isRecordingActive(this.state.recordingState)) {
      return;
    }

    this.closeConnection();
  };

  private closeConnection = (sleeping = false): void => {
    pnoteLog('card_close', {
      sleeping,
      hasDevice: Boolean(this.state.device),
      hasTransfer: Boolean(this.state.transfer),
      backgroundSync: this.backgroundSync,
    });
    this.clearIdleTimer();
    this.clearScanTimers();
    this.stopSearch();
    this.failPendingTransfer(CARD_DISCONNECTED_MESSAGE);

    try {
      pnote.closeConnect();
    } catch {
      // Best-effort teardown.
    }

    this.nativeUnsubscribe?.();
    this.nativeUnsubscribe = null;
    this.initialized = false;
    this.pendingTransfer = null;
    this.pendingGain = null;
    this.resolvePendingDelete(false);
    this.transferProgress = null;
    this.resetFileListBatch();
    this.autoConnectRequested = false;
    this.linkEstablished = false;
    this.setState({
      device: null,
      devices: [],
      files: [],
      phase: 'idle',
      recordingState: 'idle',
      recordingSeconds: 0,
      recordingFileName: null,
      transfer: null,
      battery: null,
      capacity: null,
      sn: null,
      deviceVersion: null,
      gain: null,
      gainSaving: false,
      sleeping,
      error: '',
      notice: '',
    });
  };
}

export const pnoteSession = new PNoteSession();

export function usePNoteSession(): PNoteSessionState {
  return useSyncExternalStore(pnoteSession.subscribe, pnoteSession.getSnapshot, pnoteSession.getSnapshot);
}
