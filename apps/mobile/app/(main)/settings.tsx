import { useSelector } from '@legendapp/state/react';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppButton, AppHeader, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { getBaseUrl, logout, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ReactElement, useState } from 'react';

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
      screenProps={{ header: <AppHeader title='设置' onGoBack={router.back} /> }}>
      <View className='flex-1 px-20 pt-24 gap-16'>
        <View className='p-16 rounded-2xl bg-background-secondary gap-8'>
          <AppText className='text-xs text-text-secondary'>当前账号</AppText>
          <AppText className='text-md-sm sm:text-md font-medium'>{user?.email || '—'}</AppText>
          <AppText className='text-sm text-text-secondary'>
            {tenant?.name || '—'}
            {membership[0]?.role ? ` · ${membership[0].role}` : ''}
          </AppText>
        </View>

        <View className='p-16 rounded-2xl bg-background-secondary gap-8'>
          <AppText className='text-xs text-text-secondary'>服务器</AppText>
          <AppText className='text-sm'>{getBaseUrl()}</AppText>
        </View>

        <AppButton
          text='知识库管理'
          variant='outline'
          onPress={() => router.push('/knowledge')} />

        <AppButton
          text='录音卡测试'
          variant='outline'
          onPress={() => router.push('/pnote-test')} />

        <AppButton
          text='退出登录'
          variant='outline'
          isLoading={isLoggingOut}
          onPress={handleLogout}
          className='mt-auto mb-16'
        />

        <AppText className='text-[10px] text-text-tertiary text-center'>WeKnora Mobile · v{appVersion}</AppText>
      </View>
    </ScreenWrapper>
  );
}
