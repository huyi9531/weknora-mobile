import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import { parsePNoteEvent, type PNoteEvent } from './pure';
import { createRecordingSyncHandoff } from './sync-handoff';

export type PNoteTransferProgress = {
  name: string;
  bytes: number;
  total: number;
};

export type PNoteTransferComplete = {
  name: string;
  path: string;
  bytes: number;
  format: string;
};

export type PNoteTransferError = {
  name: string;
  message: string;
};

type NativeSubscription = { remove: () => void };

type PNoteNativeModule = {
  initialize: () => void;
  startSearch: () => void;
  stopSearch: () => void;
  connectDevice: (name: string, address: string) => void;
  closeConnect: () => void;
  scheduleIdleDisconnect: (delayMs: number) => void;
  cancelIdleDisconnect: () => void;
  isDeviceConnected: () => void;
  /**
   * Optional: the iOS bridge does not expose an adapter switch. Callers must
   * treat a missing function as "unknown", never as "off".
   */
  isBluetoothEnabled?: () => boolean;
  getRecordFileList: () => void;
  startRecord: () => void;
  pauseRecord: () => void;
  continueRecord: () => void;
  stopRecord: () => void;
  startTransfer: (name: string, totalBytes: number, offset?: number) => string;
  startTransferRange: (name: string, totalBytes: number, offset: number, end: number) => string;
  getLastTransfer: () => { path: string | null; format: string };
  stopTransfer: (name: string) => void;
  deleteFile: (name: string) => void;
  deleteAllFiles: () => void;
  getBattery: () => void;
  getSn: () => void;
  getCapacity: () => void;
  getDeviceVersion: () => void;
  getDeviceGain: () => void;
  setDeviceGain: (gain: number) => void;
  getRecordState: () => void;
  getRecordingFileName: () => void;
  getRecordingTime: () => void;
  syncTime: () => void;
  sendAppShowState: (state: number) => void;
  /**
   * Returns false when Android refuses the foreground service start (the app
   * was in the background): the JS side still drives the row, only the
   * "ready" notification is lost.
   */
  startRecordingSync: (recordingId: string, baseUrl: string, token: string) => boolean;
  stopRecordingSync: () => void;
  /** Optional: older installed native builds do not expose it. */
  setKeepScreenOn?: (keepOn: boolean) => void;
  addListener: (event: string, listener: (payload: unknown) => void) => NativeSubscription;
};

let nativeModule: PNoteNativeModule | null | undefined;

function native(): PNoteNativeModule {
  if (nativeModule === undefined) {
    try {
      nativeModule = requireNativeModule<PNoteNativeModule>('PNote');
    } catch {
      nativeModule = null;
    }
  }

  if (!nativeModule) {
    throw new Error('录音卡模块不可用，请确认安装的是 Android 正式包');
  }

  return nativeModule;
}

export function isPNoteAvailable(): boolean {
  if (process.env.EXPO_PUBLIC_PNOTE_MOCK === '1') {
    return true;
  }

  if (Platform.OS !== 'android') {
    return false;
  }

  try {
    native();

    return true;
  } catch {
    return false;
  }
}

const rawFromPayload = (payload: unknown): string => {
  if (typeof payload === 'string') {
    return payload;
  }

  if (typeof payload === 'object' && payload !== null && typeof (payload as { raw?: unknown }).raw === 'string') {
    return (payload as { raw: string }).raw;
  }

  return JSON.stringify(payload);
};

const asNumber = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(value);

  return Number.isFinite(parsed) ? parsed : 0;
};

export interface PNoteSubscriptions {
  onEvent?: (event: PNoteEvent) => void;
  onProgress?: (progress: PNoteTransferProgress) => void;
  onComplete?: (result: PNoteTransferComplete) => void;
  onError?: (error: PNoteTransferError) => void;
}

/**
 * Keep the vendor SDK's JSON shape behind one adapter. UI code should never
 * parse expo event payloads or vendor cmd numbers directly.
 */
function subscribeNativePNote(handlers: PNoteSubscriptions): () => void {
  let module: PNoteNativeModule;

  try {
    module = native();
  } catch {
    return () => undefined;
  }

  const subscriptions: Array<NativeSubscription> = [
    module.addListener('onDeviceEvent', (payload) => {
      handlers.onEvent?.(parsePNoteEvent(rawFromPayload(payload)));
    }),
    module.addListener('onTransferProgress', (payload) => {
      const record = (payload ?? {}) as Record<string, unknown>;
      handlers.onProgress?.({
        name: String(record.name ?? ''),
        bytes: asNumber(record.bytes),
        total: asNumber(record.total),
      });
    }),
    module.addListener('onTransferComplete', (payload) => {
      const record = (payload ?? {}) as Record<string, unknown>;
      const path = typeof record.path === 'string' ? record.path : '';

      if (!path) {
        handlers.onError?.({ name: String(record.name ?? ''), message: '录音文件路径为空' });

        return;
      }

      handlers.onComplete?.({
        name: String(record.name ?? ''),
        path,
        bytes: asNumber(record.bytes),
        format: String(record.format ?? 'unknown'),
      });
    }),
    module.addListener('onTransferError', (payload) => {
      const record = (payload ?? {}) as Record<string, unknown>;
      handlers.onError?.({
        name: String(record.name ?? ''),
        message: String(record.message ?? '录音传输失败'),
      });
    }),
  ];

  return () => subscriptions.forEach((subscription) => subscription.remove());
}

const nativePNote = {
  initialize: (): void => native().initialize(),
  // Adapter state is advisory. Android 12+ gates isEnabled() behind
  // BLUETOOTH_CONNECT and iOS has no public switch API, so an unreadable state
  // (null) must fall through to the normal BLE path instead of blocking it.
  isBluetoothEnabled: (): boolean | null => {
    const module = native();

    if (typeof module.isBluetoothEnabled !== 'function') {
      return null;
    }

    return module.isBluetoothEnabled();
  },
  startSearch: (): void => native().startSearch(),
  stopSearch: (): void => native().stopSearch(),
  connectDevice: (name: string, address: string): void => native().connectDevice(name, address),
  closeConnect: (): void => native().closeConnect(),
  scheduleIdleDisconnect: (delayMs: number): void => native().scheduleIdleDisconnect(delayMs),
  cancelIdleDisconnect: (): void => native().cancelIdleDisconnect(),
  getRecordFileList: (): void => native().getRecordFileList(),
  getBattery: (): void => native().getBattery(),
  getCapacity: (): void => native().getCapacity(),
  getDeviceVersion: (): void => native().getDeviceVersion(),
  getDeviceGain: (): void => native().getDeviceGain(),
  setDeviceGain: (gain: 1 | 2 | 3): void => native().setDeviceGain(gain),
  getSn: (): void => native().getSn(),
  getRecordState: (): void => native().getRecordState(),
  getRecordingFileName: (): void => native().getRecordingFileName(),
  getRecordingTime: (): void => native().getRecordingTime(),
  startRecord: (): void => native().startRecord(),
  pauseRecord: (): void => native().pauseRecord(),
  continueRecord: (): void => native().continueRecord(),
  stopRecord: (): void => native().stopRecord(),
  startTransfer: (name: string, totalBytes: number, offset = 0): string =>
    native().startTransfer(name, totalBytes, offset),
  startTransferRange: (name: string, totalBytes: number, offset: number, end: number): string =>
    native().startTransferRange(name, totalBytes, offset, end),
  stopTransfer: (name: string): void => native().stopTransfer(name),
  deleteFile: (name: string): void => native().deleteFile(name),
  deleteAllFiles: (): void => native().deleteAllFiles(),
  getLastTransfer: (): { path: string | null; format: string } => native().getLastTransfer(),
  syncTime: (): void => native().syncTime(),
  sendAppShowState: (state: number): void => native().sendAppShowState(state),
  startRecordingSync: (recordingId: string, baseUrl: string, token: string): boolean =>
    native().startRecordingSync(recordingId, baseUrl, token) === true,
  stopRecordingSync: (): void => native().stopRecordingSync(),
  setKeepScreenOn: (keepOn: boolean): void => {
    try {
      native().setKeepScreenOn?.(keepOn);
    } catch {
      // Older dev clients may not have the bridge yet; never let the flag break sync.
    }
  },
};

// Select the mock at bundle time. The mock lives in a separate module so Jest
// and production builds never touch expo-asset unless the flag is enabled.
const mockModule: typeof import('./mock') | null =
  process.env.EXPO_PUBLIC_PNOTE_MOCK === '1' ? require('./mock') : null;

export const pnote = mockModule ? mockModule.mockPNote : nativePNote;
export const subscribePNote = mockModule ? mockModule.subscribeMockPNote : subscribeNativePNote;

// Android 12+ rejects a foreground-service start from the background with a
// throw across the bridge. Every call site is inside a React effect or a stop
// handler, so the throw used to unmount the tree; the handoff turns it into a
// false and remembers the job for the next foreground.
const recordingSyncHandoff = createRecordingSyncHandoff((job) =>
  pnote.startRecordingSync(job.recordingId, job.baseUrl, job.token),
);

export const startRecordingSyncSafely = recordingSyncHandoff.start;
export const retryPendingRecordingSync = recordingSyncHandoff.retryPending;
