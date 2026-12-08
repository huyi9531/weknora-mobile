import { ReactElement } from 'react';
import { AppPressable, AppSpinner, AppText, Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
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
    <View className='bg-background-primary px-16 pb-10 pt-8'>
      {state === 'saving' ? (
        <View className='flex-row items-center justify-center gap-8 rounded-full bg-background-secondary py-16'>
          <AppSpinner size='small' />
          <AppText className='text-sm text-text-secondary-strong'>{savingLabel}</AppText>
        </View>
      ) : state === 'recording' || state === 'paused' ? (
        // Fixed charcoal instrument panel, deliberately independent of the theme:
        // the white type and white discs below are the point, not a missed token.
        <View className='rounded-3xl bg-[#16181B] px-16 py-14'>
          <View className='flex-row items-center gap-6'>
            <View className={`h-6 w-6 rounded-full ${state === 'recording' ? 'bg-[#FF5A46]' : 'bg-[#8A9096]'}`} />
            <AppText className='text-xs text-[#B9BEC4]'>{state === 'recording' ? '正在录音' : '已暂停'}</AppText>
            <AppText className='ml-auto text-xs text-[#7D848B]'>手机放下就行</AppText>
          </View>
          <View className='flex-row items-center gap-10 pt-8'>
            <AppText className='flex-1 text-[30px] font-light text-white'>{formatDuration(seconds)}</AppText>
            <AppPressable
              className='h-44 w-44 items-center justify-center rounded-full bg-[#2A2D31] active:opacity-70'
              onPress={state === 'recording' ? onPause : onResume}>
              <AppText className='text-[13px] text-white'>{state === 'recording' ? '暂停' : '继续'}</AppText>
            </AppPressable>
            <AppPressable
              testID='recording-stop'
              className='rounded-full bg-white px-16 py-12 active:opacity-70'
              onPress={onStop}>
              <AppText className='text-[13px] font-medium text-[#16181B]'>停止并保存</AppText>
            </AppPressable>
          </View>
        </View>
      ) : (
        <View className='gap-6'>
          <AppPressable
            testID='recording-start'
            className={`flex-row items-center gap-10 rounded-full bg-[#16181B] pl-16 pr-8 py-8 active:opacity-80 ${disabled ? 'opacity-55' : ''}`}
            disabled={disabled}
            onPress={onStart}>
            <View className={`h-6 w-6 rounded-full ${disabled ? 'bg-[#8A9096]' : 'bg-[#FF5A46]'}`} />
            <AppText className='flex-1 text-[15px] font-medium text-white'>{startLabel}</AppText>
            <View className='h-44 w-44 items-center justify-center rounded-full bg-white'>
              <Icon
                name='microphone'
                width={22}
                height={22}
                color='#16181B' />
            </View>
          </AppPressable>
          {caption ? <AppText className='text-center text-xs text-text-secondary-strong'>{caption}</AppText> : null}
        </View>
      )}
    </View>
  );
}
