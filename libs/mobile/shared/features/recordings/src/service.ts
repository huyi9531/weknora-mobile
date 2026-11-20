import { RecordingEngine } from './engine';
import { RecordingStore } from './local-store';
import { installRecordingNotificationHandler, notifyRecordingTerminal } from './notifications';

export const recordingStore = new RecordingStore();
installRecordingNotificationHandler();
export const recordingEngine = new RecordingEngine(recordingStore, undefined, {
  onTerminalStatus: (recording) => {
    void notifyRecordingTerminal(recording).catch(() => undefined);
  },
});
