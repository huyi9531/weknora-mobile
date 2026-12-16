import { Asset } from 'expo-asset';

import type { PNoteEvent, PNoteFile } from './pure';

/**
 * A deterministic PNote backend for emulators and UI work. It has no BLE
 * dependency; it emits the same JSON events as the vendor SDK and serves a
 * bundled three-second OGG through the normal transfer-complete event.
 *
 * Enabled only when EXPO_PUBLIC_PNOTE_MOCK=1 is compiled into the bundle.
 */
type MockHandlers = {
  onEvent?: (event: PNoteEvent) => void;
  onProgress?: (progress: { name: string; bytes: number; total: number }) => void;
  onComplete?: (result: { name: string; path: string; bytes: number; format: string }) => void;
  onError?: (error: { name: string; message: string }) => void;
};

const DEVICE = {
  name: 'CB08',
  address: 'D1:A1:D6:00:00:01',
  productType: '2',
};

const FILES: Array<PNoteFile> = [
  { name: 'note20260601-093000.opus', size: 7_200, time: 3 },
  { name: 'note20260528-104500.opus', size: 7_200, time: 3 },
];

let handlers: MockHandlers | null = null;
let connected = false;
let connectedName = DEVICE.name;
let connectedAddress = DEVICE.address;
let files = [...FILES];
let recordState = 2;
let recordingFileName = '';
const currentFile = FILES[0].name;
let lastTransferPath = '';
let lastTransferFormat = 'unknown';
let gain: 1 | 2 | 3 = 2;
let audioUri = '';
let audioPromise: Promise<string> | null = null;
const transferTimers = new Map<string, ReturnType<typeof setTimeout>>();

const emit = (event: PNoteEvent): void => handlers?.onEvent?.(event);
const emitData = (cmd: string, data: unknown): void => emit({ cmd, state: '0', data });
const delay = (ms: number, fn: () => void): ReturnType<typeof setTimeout> => setTimeout(fn, ms);

const emitConnection = (nextConnected: boolean): void => {
  connected = nextConnected;
  emitData('2', {
    connect_state: nextConnected ? 'true' : 'false',
    name: connectedName,
    address: connectedAddress,
  });
};

const emitFiles = (): void => {
  emit({ cmd: '4', state: '0', finish: '1', data: files });
};

const emitRecordState = (state: number): void => {
  recordState = state;
  emitData('3', { record_state: String(state), fileName: recordingFileName });
};

const emitDeviceInfo = (): void => {
  emitData('6', { cbc: '88' });
  emitData('13', { residueSpace: '30000000', totalSpace: '61000000' });
  emitData('7', { sn: 'MOCK-SN-0001' });
  emitData('17', { version: 'V1.0.0-mock' });
  emitData('15', { gain: String(gain) });
};

const loadAudio = (): Promise<string> => {
  if (audioUri) {
    return Promise.resolve(audioUri);
  }

  if (!audioPromise) {
    audioPromise = Asset.fromModule(require('../assets/mock-note.ogg'))
      .downloadAsync()
      .then((asset) => {
        audioUri = asset.localUri ?? asset.uri;

        return audioUri;
      })
      .catch(() => '');
  }

  return audioPromise;
};

const finishTransfer = (name: string, path: string): void => {
  const bytes = 7_200;
  lastTransferPath = path;
  lastTransferFormat = 'ogg';
  handlers?.onProgress?.({ name, bytes, total: bytes });
  handlers?.onComplete?.({ name, path, bytes, format: 'ogg' });
};

export const mockPNote = {
  initialize: (): void => {
    void loadAudio();
  },

  // The emulator has no BLE adapter; the mock flow must stay usable.
  isBluetoothEnabled: (): boolean => true,

  startSearch: (): void => {
    delay(250, () => emitData('1', DEVICE));
  },

  stopSearch: (): void => {
    // No scan state to clear.
  },

  connectDevice: (name: string, address: string): void => {
    connectedName = name || DEVICE.name;
    connectedAddress = address || DEVICE.address;
    delay(300, () => {
      emitConnection(true);
      emitDeviceInfo();
      delay(300, emitFiles);
    });
  },

  closeConnect: (): void => {
    if (connected) {
      emitConnection(false);
    }
  },

  isDeviceConnected: (): void => {
    // The real SDK method is intentionally a void probe; state comes from cmd:2.
  },

  getRecordFileList: (): void => {
    delay(150, emitFiles);
  },

  getBattery: (): void => emitData('6', { cbc: '88' }),
  getCapacity: (): void => emitData('13', { residueSpace: '30000000', totalSpace: '61000000' }),
  getSn: (): void => emitData('7', { sn: 'MOCK-SN-0001' }),
  getDeviceVersion: (): void => emitData('17', { version: 'V1.0.0-mock' }),
  getDeviceGain: (): void => emitData('15', { gain: String(gain) }),
  setDeviceGain: (nextGain: number): void => {
    if (nextGain !== 1 && nextGain !== 2 && nextGain !== 3) {
      emitData('16', { gain_state: '1' });

      return;
    }

    gain = nextGain;
    delay(150, () => {
      emitData('16', { gain_state: '0' });
      emitData('15', { gain: String(gain) });
    });
  },

  getRecordState: (): void => emitData('9', { recordState: String(recordState) }),
  getRecordingFileName: (): void => emitData('11', { recordName: recordingFileName }),
  getRecordingTime: (): void => emitData('10', { recordTime: '0' }),

  startRecord: (): void => {
    recordingFileName = `note20260601-${String(Date.now()).slice(-6)}.opus`;
    emitRecordState(1);
  },

  pauseRecord: (): void => emitRecordState(2),
  continueRecord: (): void => emitRecordState(1),

  stopRecord: (): void => {
    emitRecordState(0);
    const next: PNoteFile = { name: recordingFileName || currentFile, size: 7_200, time: 3 };

    if (!files.some((file) => file.name === next.name)) {
      files = [next, ...files];
    }
    delay(250, emitFiles);
  },

  startTransfer: (name: string, _totalBytes: number, _offset = 0): string => {
    const previous = transferTimers.get(name);

    if (previous) {
      clearTimeout(previous);
    }

    void loadAudio().then((path) => {
      if (!path) {
        handlers?.onError?.({ name, message: 'mock audio asset is unavailable' });

        return;
      }

      const total = 7_200;
      let bytes = 0;
      const timer = setInterval(() => {
        bytes = Math.min(total, bytes + 1_200);
        handlers?.onProgress?.({ name, bytes, total });

        if (bytes >= total) {
          clearInterval(timer);
          transferTimers.delete(name);
          finishTransfer(name, path);
        }
      }, 60);

      transferTimers.set(name, timer);
    });

    return audioUri;
  },

  startTransferRange: (name: string, totalBytes: number, offset: number): string =>
    mockPNote.startTransfer(name, totalBytes, offset),

  stopTransfer: (name: string): void => {
    const timer = transferTimers.get(name);

    if (timer) {
      clearInterval(timer);
      transferTimers.delete(name);
    }

    handlers?.onError?.({ name, message: 'transfer cancelled' });
  },

  deleteFile: (name: string): void => {
    files = files.filter((file) => file.name !== name);
    delay(100, () => emitData('14', { delete_state: '0' }));
  },

  deleteAllFiles: (): void => {
    files = [];
    delay(100, () => emitData('14', { delete_state: '0' }));
  },

  getLastTransfer: (): { path: string | null; format: string } => ({
    path: lastTransferPath || null,
    format: lastTransferFormat,
  }),

  syncTime: (): void => {
    // No-op for the mock.
  },

  sendAppShowState: (): void => {
    // No-op for the mock.
  },

  scheduleIdleDisconnect: (): void => {
    // The mock does not need a native timer.
  },

  cancelIdleDisconnect: (): void => {
    // The mock does not need a native timer.
  },

  startRecordingSync: (): boolean =>
    // The mock has no Android service; reporting success keeps the UI path
    // identical to a foreground start.
    true,

  stopRecordingSync: (): void => {
    // No-op for the mock.
  },

  setKeepScreenOn: (): void => {
    // No-op for the mock.
  },
};

export function subscribeMockPNote(nextHandlers: MockHandlers): () => void {
  handlers = nextHandlers;

  return () => {
    if (handlers === nextHandlers) {
      handlers = null;
    }
  };
}
