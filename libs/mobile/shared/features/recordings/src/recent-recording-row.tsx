import { ReactElement } from 'react';
import { AppPressable, AppSpinner, AppText, IconButton, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { displayStatus, formatDuration, formatRelativeDate, recordingTitle } from './recording-display';
import type { LocalRecordingIndexItem } from './local-store';

export interface RecentRecordingRowProps {
  recording: LocalRecordingIndexItem;
  onPress: () => void;
  onRetry?: () => void;
  onDelete?: () => void;
  retrying?: boolean;
  deleting?: boolean;
}

export function RecentRecordingRow({
  recording,
  onPress,
  onRetry,
  onDelete,
  retrying = false,
  deleting = false,
}: RecentRecordingRowProps): ReactElement {
  const status = displayStatus(recording.status);
  const meta = [formatRelativeDate(recording.createdAt), formatDuration(recording.durationSeconds), recording.tldr]
    .filter(Boolean)
    .join(' · ');

  return (
    <AppPressable
      testID={`recording-recent-${recording.id}`}
      className='flex-row items-center gap-8 border-b border-background-tertiary py-12 active:opacity-60'
      onPress={onPress}>
      <View className='flex-1 gap-2'>
        <AppText className='text-sm font-medium' numberOfLines={1}>
          {recordingTitle(recording.title)}
        </AppText>
        <AppText className='text-xs text-text-secondary' numberOfLines={1}>
          {meta}
        </AppText>
      </View>
      {status ? (
        <View className='items-end gap-4'>
          <AppText className={status.tone === 'danger' ? 'text-xs text-status-danger' : 'text-xs text-text-secondary'}>
            {status.label}
          </AppText>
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
                <AppText className='text-xs text-brand-primary'>重试</AppText>
              </AppPressable>
            )
          ) : null}
        </View>
      ) : null}
      {onDelete ? (
        deleting ? (
          <AppSpinner size='small' />
        ) : (
          <IconButton
            testID={`recording-delete-${recording.id}`}
            accessibilityLabel='删除录音'
            className='p-4'
            iconName='trashCan'
            iconProps={{ className: 'color-text-tertiary', width: 18, height: 18 }}
            onPress={(event) => {
              event.stopPropagation();
              onDelete();
            }}
          />
        )
      ) : null}
    </AppPressable>
  );
}
