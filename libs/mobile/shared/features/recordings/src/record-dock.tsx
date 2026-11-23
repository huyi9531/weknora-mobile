import { ReactElement } from 'react';
import { AppButton, AppSpinner, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { formatDuration } from './recording-display';

export type RecordDockState = 'idle' | 'recording' | 'paused' | 'saving';

export interface RecordDockProps {
  state: RecordDockState;
  seconds: number;
  disabled: boolean;
  caption?: string;
  startLabel?: string;
  savingLabel?: string;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

export function RecordDock({
  state,
  seconds,
  disabled,
  caption,
  startLabel = '开始录音',
  savingLabel = '正在保存录音…',
  onStart,
  onPause,
  onResume,
  onStop,
}: RecordDockProps): ReactElement {
  return (
    <View className='border-t border-background-tertiary bg-background-primary px-16 pt-12 pb-12'>
      {state === 'saving' ? (
        <View className='flex-row items-center justify-center gap-8 py-12'>
          <AppSpinner size='small' />
          <AppText className='text-sm text-text-secondary'>{savingLabel}</AppText>
        </View>
      ) : state === 'recording' || state === 'paused' ? (
        <View className='flex-row items-center gap-8'>
          <AppText className='flex-1 text-h2 font-medium'>{formatDuration(seconds)}</AppText>
          <AppButton
            text={state === 'recording' ? '暂停' : '继续'}
            size='sm'
            variant='outline'
            onPress={state === 'recording' ? onPause : onResume}
          />
          <AppButton
            testID='recording-stop'
            text='停止并保存'
            size='sm'
            onPress={onStop} />
        </View>
      ) : (
        <View className='gap-8'>
          <AppButton
            testID='recording-start'
            text={startLabel}
            iconName='microphone'
            iconClassName={disabled ? 'color-text-secondary' : 'color-background-primary'}
            className='w-full'
            disabled={disabled}
            onPress={onStart}
          />
          {caption ? <AppText className='text-center text-xs text-text-tertiary'>{caption}</AppText> : null}
        </View>
      )}
    </View>
  );
}
