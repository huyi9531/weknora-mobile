import { useSelector } from '@legendapp/state/react';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppHeader, AppPressable, AppText, Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { logout, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ReactElement, useState } from 'react';

const SettingRow = ({
  icon,
  label,
  value,
  onPress,
}: {
  icon: 'database' | 'file';
  label: string;
  value?: string;
  onPress?: () => void;
}): ReactElement => (
  <AppPressable
    className='flex-row items-center gap-10 border-b border-line py-[13px] active:opacity-60'
    onPress={onPress}>
    <Icon
      name={icon}
      width={17}
      height={17}
      color='#6B6F76' />
    <AppText className='text-[14.5px] text-ink'>{label}</AppText>
    {value ? <AppText className='ml-auto text-[12.5px] text-ink-faint'>{value}</AppText> : null}
    {onPress && !value ? <Icon
      name='chevronRight'
      width={14}
      height={14}
      color='#B4B0A8' /> : null}
  </AppPressable>
);

export default function SettingsScreen(): ReactElement {
  const user = useSelector(weknoraAuth$.user);
  const tenant = useSelector(weknoraAuth$.tenant);
  const membership = useSelector(weknoraAuth$.memberships);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const appVersion = Constants.expoConfig?.version || '1.19.1';

  const handleLogout = async (): Promise<void> => {
    setIsLoggingOut(true);

    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
      router.replace('/sign-in');
    }
  };

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: ['bottom'] }}
      screenProps={{
        scrollDisabled: true,
        noOutsideSpacing: true,
        header: (
          <AppHeader
            title='设置'
            onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/knowledge'))}
          />
        ),
      }}>
      <View className='flex-1 px-20 pt-20'>
        <AppText className='text-[12px] text-ink-muted'>当前账号</AppText>
        <AppText className='mt-4 text-[16px] font-medium text-ink'>{user?.email || '—'}</AppText>
        <AppText className='mt-4 text-[12px] text-ink-muted'>
          {tenant?.name || '—'}
          {membership[0]?.role ? ` · ${membership[0].role}` : ''}
        </AppText>

        <View className='mt-18 border-t border-line'>
          <SettingRow
            icon='database'
            label='知识库管理'
            onPress={() => router.push('/knowledge')} />
          <SettingRow
            icon='file'
            label='关于果核'
            value={`v${appVersion}`} />
        </View>

        <AppPressable
          className='mt-[26px] items-center rounded-xl border border-[#F3C9C9] py-12 active:opacity-60'
          disabled={isLoggingOut}
          onPress={() => void handleLogout()}>
          <AppText className='text-[14px] text-[#C01724]'>{isLoggingOut ? '正在退出…' : '退出登录'}</AppText>
        </AppPressable>

        <AppText className='mt-20 text-center text-[10.5px] text-ink-faint-2'>果核 · v{appVersion}</AppText>
      </View>
    </ScreenWrapper>
  );
}
