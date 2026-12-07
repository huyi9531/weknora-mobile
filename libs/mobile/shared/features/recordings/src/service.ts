import { AppState } from 'react-native';
import { listRecordings, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import { recordingApi, RecordingEngine } from './engine';
import { RecordingStore } from './local-store';
import { installRecordingNotificationHandler } from './notifications';

export const recordingStore = new RecordingStore();
export const recordingEngine = new RecordingEngine(recordingStore, recordingApi, {
  listServerRecordings: listRecordings,
  // Uploads only start while the UI is visible: a multipart POST opened with the
  // screen off is exactly the request Doze suspends into a zombie, and the row
  // then sits at 「正在整理」 until the 30-minute upload timeout.
  canUpload: () => AppState.currentState !== 'background',
});
installRecordingNotificationHandler();

const accountScope = (): string | null => {
  const { user, tenant } = weknoraAuth$.peek();

  return user && tenant ? `${tenant.id}:${user.id}` : null;
};

const applyAuthScope = (): void => {
  const scope = accountScope();

  if (recordingStore.getScope() === scope) {
    return;
  }

  recordingStore.setScope(scope);
  recordingEngine.refresh();
};

applyAuthScope();
weknoraAuth$.onChange(applyAuthScope);
