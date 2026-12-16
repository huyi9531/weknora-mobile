import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import {
  AppButton,
  AppImage,
  AppPressable,
  AppText,
  AppTextInput,
  Icon,
  Images,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { navigationConfig, useInitialNavigation } from '@open-webui-react-native/mobile/shared/utils/navigation';
import { getAuthConfig, login, WkApiError } from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useRef, useState } from 'react';
import { TextInput } from 'react-native';

const errorText = (error: unknown): string => {
  if (error instanceof WkApiError) {
    if (error.status === 400 || error.status === 401) {
      return '邮箱或密码不正确';
    }

    if (error.status === 429) {
      return '尝试次数过多，请稍后再试';
    }

    if (error.status >= 500) {
      return '服务暂时不可用，请稍后重试';
    }
  }

  if (error instanceof Error && /network request failed|failed to fetch|network error/i.test(error.message)) {
    return '网络连接失败，请稍后重试';
  }

  return error instanceof Error ? error.message : '登录失败，请稍后重试';
};

export default function SignInScreen(): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  const eyeIconColor = isDarkColorScheme ? colors.darkInkMuted : colors.inkFaint;
  const { resetToCreateChatScreen } = useInitialNavigation();
  const passwordRef = useRef<TextInput>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const authConfigQuery = useQuery({
    queryKey: ['weknora', 'auth-config'],
    queryFn: getAuthConfig,
    staleTime: 60_000,
    retry: false,
  });
  const canRegister = authConfigQuery.data?.registration_mode === 'self_serve';

  const canSubmit = email.trim().length > 0 && password.length > 0;

  const handleSubmit = async (): Promise<void> => {
    if (isLoading || !canSubmit) {
      return;
    }

    setError('');
    setIsLoading(true);

    try {
      await login({ email: email.trim(), password });
      resetToCreateChatScreen();
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ScreenWrapper safeAreaProps={{ edges: ['top', 'bottom'] }}>
      <View className='flex-1 w-full max-w-[420px] self-center px-24 pt-48 pb-24'>
        <View className='items-center gap-8 mb-40'>
          <AppImage
            source={isDarkColorScheme ? Images.aiLogoDark : Images.aiLogo}
            cachePolicy='none'
            style={{ width: 76, height: 76 }}
            contentFit='contain'
            accessibilityLabel='果核'
          />
          <AppText className='text-h2-sm sm:text-h2 font-medium'>果核</AppText>
          <AppText className='text-sm-sm sm:text-sm text-text-secondary'>登录你的工作区</AppText>
        </View>

        <View className='gap-8'>
          <AppText className='text-xs text-text-secondary'>邮箱</AppText>
          <AppTextInput
            value={email}
            onChangeText={(value) => {
              setEmail(value);
              setError('');
            }}
            placeholder='you@example.com'
            accessibilityLabel='邮箱'
            autoCapitalize='none'
            autoCorrect={false}
            autoComplete='email'
            textContentType='username'
            keyboardType='email-address'
            returnKeyType='next'
            blurOnSubmit={false}
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
        </View>

        <View className='gap-8 mt-16'>
          <AppText className='text-xs text-text-secondary'>密码</AppText>
          <AppTextInput
            ref={passwordRef}
            value={password}
            onChangeText={(value) => {
              setPassword(value);
              setError('');
            }}
            placeholder='输入密码'
            accessibilityLabel='密码'
            autoCapitalize='none'
            autoCorrect={false}
            autoComplete='current-password'
            textContentType='password'
            secureTextEntry={!passwordVisible}
            returnKeyType='go'
            onSubmitEditing={handleSubmit}
            accessoryRight={
              <AppPressable
                accessibilityLabel={passwordVisible ? '隐藏密码' : '显示密码'}
                hitSlop={8}
                className='p-4 active:opacity-60'
                onPress={() => setPasswordVisible((visible) => !visible)}>
                <Icon
                  name={passwordVisible ? 'eyeClosed' : 'eye'}
                  width={18}
                  height={18}
                  color={eyeIconColor} />
              </AppPressable>
            }
          />
        </View>

        {error ? <AppText className='mt-16 text-[13px] text-status-danger'>{error}</AppText> : null}

        <AppButton
          text='登录'
          className='mt-24'
          disabled={!canSubmit}
          isLoading={isLoading}
          onPress={handleSubmit} />

        {canRegister ? (
          <View className='mt-18 flex-row items-center justify-center gap-4'>
            <AppText className='text-[13px] text-ink-muted'>还没有账号？</AppText>
            <AppPressable
              hitSlop={8}
              className='active:opacity-60'
              onPress={() => router.push(`/${navigationConfig.auth.signUp}`)}>
              <AppText className='text-[13px] font-medium text-brand-primary-text'>注册</AppText>
            </AppPressable>
          </View>
        ) : null}
      </View>
    </ScreenWrapper>
  );
}
