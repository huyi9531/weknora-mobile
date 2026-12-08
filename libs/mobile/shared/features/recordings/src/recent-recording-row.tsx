import { ReactElement } from 'react';
import { AppPressable, AppSpinner, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import {
  displayStatus,
  formatClockTime,
  formatDuration,
  formatRelativeDate,
  recordingTitle,
} from './recording-display';
import type { LocalRecordingIndexItem } from './local-store';

export interface RecentRecordingRowProps {
  recording: LocalRecordingIndexItem;
  onPress: () => void;
  onRetry?: () => void;
  onDelete?: () => void;
  retrying?: boolean;
  deleting?: boolean;
  // Grouped lists already carry the day in their section header, so the row
  // only needs the clock time there.
  showDate?: boolean;
}

const tagToneClass: Record<'ok' | 'danger' | 'muted', { box: string; text: string }> = {
  ok: { box: 'bg-status-success-light', text: 'text-status-success-text' },
  danger: { box: 'bg-status-danger-light', text: 'text-status-danger' },
  muted: { box: 'bg-wash', text: 'text-ink-muted' },
};

export function RecentRecordingRow({
  recording,
  onPress,
  onRetry,
  onDelete,
  retrying = false,
  deleting = false,
  showDate = true,
}: RecentRecordingRowProps): ReactElement {
  const status = displayStatus(recording.status) ?? { label: '已整理', tone: 'ok' as const };
  const date = showDate ? formatRelativeDate(recording.createdAt) : formatClockTime(recording.createdAt);
  const meta = [date, formatDuration(recording.durationSeconds), recording.tldr].filter(Boolean).join(' · ');
  const tone = tagToneClass[status.tone];

  return (
    <AppPressable
      testID={`recording-recent-${recording.id}`}
      className='flex-row items-center gap-10 border-b border-line py-12 active:opacity-60'
      onPress={onPress}
      onLongPress={onDelete}>
      <View className='flex-1 gap-4'>
        <AppText className='text-[14.5px] leading-[20px] text-ink' numberOfLines={1}>
          {recordingTitle(recording.title)}
        </AppText>
        <AppText className='text-[11.5px] leading-[17px] text-ink-muted' numberOfLines={1}>
          {meta}
        </AppText>
      </View>
      {deleting ? <AppSpinner size='small' /> : null}
      <View className='items-end gap-4'>
        <View className={`rounded-[5px] px-6 py-2 ${tone.box}`}>
          <AppText className={`text-[10px] ${tone.text}`}>{status.label}</AppText>
        </View>
        {status.tone === 'danger' && onRetry ? (
          retrying ? (
            <AppSpinner size='small' />
          ) : (
            <AppPressable
              className='px-4 py-2 active:opacity-60'
              onPress={(event) => {
                event.stopPropagation();
                onRetry();
              }}>
              <AppText className='text-[11px] text-ink-muted'>重试</AppText>
            </AppPressable>
          )
        ) : null}
      </View>
    </AppPressable>
  );
}
