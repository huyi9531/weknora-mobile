import { ReactElement } from 'react';
import { AppSpinner, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { cardSyncDisplay, type CardSyncPhase } from './recording-display';

export interface PendingRecordingRowProps {
  phase: CardSyncPhase;
  progress: number;
}

/**
 * Placeholder row shown between "停止并保存" and the local recording row. The
 * real row can only exist once the card file reached the phone, so without this
 * the list looks unchanged during a transfer that lasts minutes.
 */
export function PendingRecordingRow({ phase, progress }: PendingRecordingRowProps): ReactElement {
  const { title, meta } = cardSyncDisplay(phase, progress);

  return (
    <View testID='recording-pending' className='flex-row items-center gap-8 border-b border-background-tertiary py-12'>
      <View className='flex-1 gap-2'>
        <AppText className='text-sm font-medium' numberOfLines={1}>
          {title}
        </AppText>
        <AppText className='text-xs text-text-secondary' numberOfLines={1}>
          {meta}
        </AppText>
      </View>
      <AppSpinner size='small' />
    </View>
  );
}
