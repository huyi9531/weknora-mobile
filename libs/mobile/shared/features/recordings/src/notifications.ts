import * as Notifications from 'expo-notifications';
import type { LocalRecording } from './local-store';

const CHANNEL_ID = 'recording_summary';

let handlerInstalled = false;

export function installRecordingNotificationHandler(): void {
  if (handlerInstalled) {
    return;
  }

  handlerInstalled = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export async function ensureRecordingNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();

  if (current.granted) {
    return true;
  }

  if (!current.canAskAgain) {
    return false;
  }

  const requested = await Notifications.requestPermissionsAsync();

  return requested.granted;
}

async function ensureChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: '录音整理',
    importance: Notifications.AndroidImportance.DEFAULT,
    showBadge: true,
    sound: null,
  });
}

export async function notifyRecordingTerminal(recording: LocalRecording): Promise<void> {
  if (recording.status !== 'ready' && recording.status !== 'failed' && recording.status !== 'archived') {
    return;
  }

  const granted = await ensureRecordingNotificationPermission().catch(() => false);

  if (!granted) {
    return;
  }

  await ensureChannel().catch(() => undefined);
  const failed = recording.status === 'failed';

  await Notifications.scheduleNotificationAsync({
    content: {
      title: failed ? '录音整理失败' : '录音已整理好',
      // Never put transcript or summary into the lock-screen notification.
      body: failed ? '打开 App 查看并重试' : '打开查看纪要，或直接分享',
      data: { recordingId: recording.id },
      sound: false,
      ...(failed ? {} : { badge: 1 }),
    },
    trigger: { channelId: CHANNEL_ID },
  });
}

export async function clearRecordingNotificationBadge(): Promise<void> {
  await Notifications.setBadgeCountAsync(0).catch(() => undefined);
}
