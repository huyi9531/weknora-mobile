import { ReactElement } from 'react';
import { AppPressable, AppText, Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';

const STEPS = [
  '按住录音卡侧键两秒，等指示灯常亮',
  '在右上角连接它，连过一次之后会自动连',
  '开完会按停止，这里就会出现纪要',
];

export interface RecordingEmptyGuideProps {
  onConnect: () => void;
}

/**
 * Shown when the card has never been connected and this account has no
 * recordings. The inline guide replaces the old one-line "还没有录音" text,
 * which left the screen looking broken on first launch.
 */
export function RecordingEmptyGuide({ onConnect }: RecordingEmptyGuideProps): ReactElement {
  return (
    <View className='pt-4'>
      <View className='mb-14 h-44 w-44 items-center justify-center rounded-[13px] bg-wash'>
        <Icon
          name='microphone'
          width={22}
          height={22}
          className='color-ink-muted' />
      </View>

      <AppText className='text-[17px] font-semibold leading-[25px] text-ink'>还没有录音</AppText>
      <AppText className='mt-6 text-[12.5px] leading-[20px] text-ink-muted'>
        按一下录音卡上的录音键，或者用下面的按钮开始。停下之后音频会自动传上来，整理成要点和待办。
      </AppText>

      <View className='mt-14'>
        {STEPS.map((step, index) => (
          <View key={step} className={`flex-row gap-10 py-8 ${index > 0 ? 'border-t border-line' : ''}`}>
            <AppText className='w-16 shrink-0 text-[10.5px] leading-[19px] text-ink-faint-2'>
              {String(index + 1).padStart(2, '0')}
            </AppText>
            <AppText className='flex-1 text-[12.5px] leading-[19px] text-ink-body'>{step}</AppText>
          </View>
        ))}
      </View>

      <AppPressable
        testID='recording-empty-connect'
        className='mt-16 flex-row items-center gap-6 active:opacity-60'
        onPress={onConnect}>
        <AppText className='text-[13px] text-brand-primary-text'>连接录音卡</AppText>
        <Icon
          name='chevronRight'
          width={14}
          height={14}
          className='color-brand-primary-text' />
      </AppPressable>

      <AppText className='mt-14 text-[11.5px] leading-[18px] text-ink-faint'>
        不需要一直开着手机，录音卡自己会录。
      </AppText>
    </View>
  );
}
