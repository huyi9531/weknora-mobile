import { requireNativeModule } from 'expo-modules-core';

export type PNoteDeviceEvent = {
  cmd?: string;
  state?: string;
  data?: Record<string, unknown>;
};

export type PNoteFile = {
  name: string;
  size?: number;
  time?: number;
};

export type PNoteTransferComplete = {
  name: string;
  path: string;
  bytes: number;
  format: 'ogg' | 'unknown';
};

type PNoteNativeModule = {
  initialize: () => void;
  startSearch: () => void;
  stopSearch: () => void;
  connectDevice: (name: string, address: string) => void;
  closeConnect: () => void;
  isDeviceConnected: () => void;
  getRecordFileList: () => void;
  startTransfer: (name: string, totalBytes: number) => string;
  getLastTransfer: () => { path: string | null; format: string };
  stopTransfer: (name: string) => void;
  deleteFile: (name: string) => void;
  deleteAllFiles: () => void;
  getBattery: () => void;
  getSn: () => void;
  getCapacity: () => void;
  getRecordState: () => void;
  getRecordingFileName: () => void;
  getRecordingTime: () => void;
  syncTime: () => void;
  sendAppShowState: (state: number) => void;
  addListener: (event: string, listener: (payload: unknown) => void) => { remove: () => void };
};

const native = requireNativeModule<PNoteNativeModule>('PNote');

export const pnote = native;

export function parsePNoteEvent(raw: string): PNoteDeviceEvent {
  try {
    return JSON.parse(raw) as PNoteDeviceEvent;
  } catch {
    return { state: undefined, data: { raw } };
  }
}
