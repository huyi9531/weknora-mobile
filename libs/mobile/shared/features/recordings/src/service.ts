import { RecordingEngine } from './engine';
import { RecordingStore } from './local-store';
import { installRecordingNotificationHandler } from './notifications';

export const recordingStore = new RecordingStore();
installRecordingNotificationHandler();
export const recordingEngine = new RecordingEngine(recordingStore);
