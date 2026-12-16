import { useSelector } from '@legendapp/state/react';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import {
  AppBottomSheet,
  AppHeader,
  AppPressable,
  AppText,
  Icon,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { logout, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ReactElement, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const SettingRow = ({
  icon,
  label,
  value,
  onPress,
}: {
  icon: 'file';
  label: string;
  value?: string;
  onPress?: () => void;
}): ReactElement => {
  const { isDarkColorScheme } = useColorScheme();

  return (
    <AppPressable
      className='flex-row items-center gap-10 border-b border-line py-[13px] active:opacity-60'
      onPress={onPress}>
      <Icon
        name={icon}
        width={17}
        height={17}
        color={isDarkColorScheme ? colors.darkInkMuted : colors.inkMuted} />
      <AppText className='text-[15px] text-ink'>{label}</AppText>
      {value ? <AppText className='ml-auto text-[13px] text-ink-faint'>{value}</AppText> : null}
      {onPress ? (
        <Icon
          name='chevronRight'
          width={14}
          height={14}
          color={isDarkColorScheme ? colors.darkInkMuted : colors.inkFaint2}
        />
      ) : null}
    </AppPressable>
  );
};

export default function SettingsScreen(): ReactElement {
  const user = useSelector(weknoraAuth$.user);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const aboutSheetRef = useRef<BottomSheetModal>(null);
  const appVersion = Constants.expoConfig?.version || '1.19.1';
  const account = user?.email || '—';
  const avatarLetter = (user?.username?.trim() || account).slice(0, 1).toUpperCase();

  const handleLogout = async (): Promise<void> => {
    setIsLoggingOut(true);

    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
      router.replace('/sign-in');
    }
  };

  const confirmLogout = (): void => {
    Alert.alert('退出登录', '退出后需要重新登录才能继续使用。', [
      { text: '取消', style: 'cancel' },
      {
        text: '退出',
        style: 'destructive',
        onPress: () => {
          void handleLogout();
        },
      },
    ]);
  };

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: ['bottom'] }}
      screenProps={{
        scrollDisabled: true,
        noOutsideSpacing: true,
        header: (
          <AppHeader title='我的' onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/chat'))} />
        ),
      }}>
      <View className='flex-1 px-20 pt-20'>
        <View className='flex-row items-center gap-12'>
          <View className='h-[44px] w-[44px] items-center justify-center rounded-full bg-ink'>
            <AppText className='text-[17px] font-medium text-paper'>{avatarLetter}</AppText>
          </View>
          <View className='flex-1'>
            <AppText className='text-[11px] text-ink-faint'>登录账号</AppText>
            <AppText className='mt-2 text-[15px] font-medium text-ink' numberOfLines={1}>
              {account}
            </AppText>
          </View>
        </View>

        <View className='mt-20 border-t border-line'>
          <SettingRow
            icon='file'
            label='关于果核'
            value={`v${appVersion}`}
            onPress={() => aboutSheetRef.current?.present()}
          />
        </View>

        <AppPressable
          className='mt-[26px] items-center rounded-xl border border-status-danger-light py-12 active:opacity-60'
          disabled={isLoggingOut}
          onPress={confirmLogout}>
          <AppText className='text-[15px] text-status-danger'>{isLoggingOut ? '正在退出…' : '退出登录'}</AppText>
        </AppPressable>
      </View>

      <AppBottomSheet
        ref={aboutSheetRef}
        onBackdropPress={() => aboutSheetRef.current?.close()}
        content={
          <View className='items-center gap-6 pb-12'>
            <AppText className='text-[17px] font-semibold text-ink'>果核</AppText>
            <AppText className='text-[11px] text-ink-muted'>v{appVersion}</AppText>
            <AppText className='mt-6 text-center text-[13px] leading-[21px] text-ink-body'>
              面向录音卡与 AI 纪要的 Android App。录完自动转写、整理，也能按时间点回到原音。
            </AppText>
          </View>
        }
      />
    </ScreenWrapper>
  );
}
