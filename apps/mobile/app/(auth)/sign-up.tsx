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
import { useInitialNavigation, navigationConfig } from '@open-webui-react-native/mobile/shared/utils/navigation';
import {
  getAuthConfig,
  login,
  register,
  registrationErrorMessage,
  registrationPasswordHint,
  validateRegistration,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useState } from 'react';

export default function SignUpScreen(): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  const eyeIconColor = isDarkColorScheme ? colors.darkInkMuted : colors.inkFaint;
  const { resetToCreateChatScreen } = useInitialNavigation();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);

  const authConfigQuery = useQuery({
    queryKey: ['weknora', 'auth-config'],
    queryFn: getAuthConfig,
    staleTime: 60_000,
    retry: false,
  });

  const isRegistrationOpen = authConfigQuery.data?.registration_mode === 'self_serve';
  const complexPasswordEnabled = authConfigQuery.data?.complex_password_enabled ?? false;
  const canSubmit =
    username.trim().length > 0 && email.trim().length > 0 && password.length > 0 && confirmPassword.length > 0;

  const handleSubmit = async (): Promise<void> => {
    if (isLoading || !canSubmit) {
      return;
    }

    if (!isRegistrationOpen) {
      setError('当前服务未开放自助注册，请联系管理员。');

      return;
    }

    const validation = validateRegistration({ username, email, password, confirmPassword }, complexPasswordEnabled);

    if (validation) {
      setError(validation);

      return;
    }

    setError('');
    setIsLoading(true);

    try {
      await register({ username: username.trim(), email: email.trim(), password });

      try {
        await login({ email: email.trim(), password });
        resetToCreateChatScreen();
      } catch {
        // The account exists at this point; retrying the form would only
        // produce a duplicate-email error, so send the user to sign in.
        router.replace(`/${navigationConfig.auth.signIn}`);
      }
    } catch (registerError) {
      setError(registrationErrorMessage(registerError));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ScreenWrapper safeAreaProps={{ edges: ['top', 'bottom'] }}>
      <View className='flex-1 w-full max-w-[420px] self-center px-24 pt-36 pb-24'>
        <View className='items-center gap-6 mb-28'>
          <AppImage
            source={isDarkColorScheme ? Images.aiLogoDark : Images.aiLogo}
            cachePolicy='none'
            style={{ width: 64, height: 64 }}
            contentFit='contain'
            accessibilityLabel='果核'
          />
          <AppText className='text-h2-sm sm:text-h2 font-medium'>创建账号</AppText>
          <AppText className='text-sm-sm sm:text-sm text-text-secondary'>注册后开始记录和整理</AppText>
        </View>

        {!authConfigQuery.isLoading && !isRegistrationOpen ? (
          <View className='mb-16 rounded-xl border border-line bg-wash px-12 py-10'>
            <AppText className='text-[12px] leading-[19px] text-ink-body'>
              {authConfigQuery.isError
                ? '无法确认注册状态，请检查网络后重试。'
                : '当前服务未开放自助注册，请联系管理员。'}
            </AppText>
          </View>
        ) : null}

        <View className='gap-16'>
          <View className='gap-8'>
            <AppText className='text-xs text-text-secondary'>用户名</AppText>
            <AppTextInput
              value={username}
              onChangeText={(value) => {
                setUsername(value);
                setError('');
              }}
              placeholder='你的名字'
              accessibilityLabel='用户名'
              autoCapitalize='none'
              autoCorrect={false}
              autoComplete='username'
              textContentType='username'
              returnKeyType='next'
            />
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
              textContentType='emailAddress'
              keyboardType='email-address'
              returnKeyType='next'
            />
          </View>

          <View className='gap-8'>
            <AppText className='text-xs text-text-secondary'>密码</AppText>
            <AppTextInput
              value={password}
              onChangeText={(value) => {
                setPassword(value);
                setError('');
              }}
              placeholder='设置密码'
              accessibilityLabel='密码'
              autoCapitalize='none'
              autoCorrect={false}
              autoComplete='new-password'
              textContentType='newPassword'
              secureTextEntry={!passwordVisible}
              returnKeyType='next'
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
            <AppText className='text-[11px] leading-[17px] text-ink-faint'>
              {registrationPasswordHint(complexPasswordEnabled)}
            </AppText>
          </View>

          <View className='gap-8'>
            <AppText className='text-xs text-text-secondary'>确认密码</AppText>
            <AppTextInput
              value={confirmPassword}
              onChangeText={(value) => {
                setConfirmPassword(value);
                setError('');
              }}
              placeholder='再输入一次密码'
              accessibilityLabel='确认密码'
              autoCapitalize='none'
              autoCorrect={false}
              autoComplete='new-password'
              textContentType='newPassword'
              secureTextEntry={!confirmVisible}
              returnKeyType='go'
              onSubmitEditing={() => void handleSubmit()}
              accessoryRight={
                <AppPressable
                  accessibilityLabel={confirmVisible ? '隐藏密码' : '显示密码'}
                  hitSlop={8}
                  className='p-4 active:opacity-60'
                  onPress={() => setConfirmVisible((visible) => !visible)}>
                  <Icon
                    name={confirmVisible ? 'eyeClosed' : 'eye'}
                    width={18}
                    height={18}
                    color={eyeIconColor} />
                </AppPressable>
              }
            />
          </View>
        </View>

        {error ? <AppText className='mt-16 text-[13px] text-status-danger'>{error}</AppText> : null}

        <AppButton
          text={isLoading ? '注册中…' : '注册'}
          className='mt-24'
          disabled={!isRegistrationOpen || !canSubmit}
          isLoading={isLoading}
          onPress={() => void handleSubmit()}
        />

        <View className='mt-18 flex-row items-center justify-center gap-4'>
          <AppText className='text-[13px] text-ink-muted'>已有账号？</AppText>
          <AppPressable
            hitSlop={8}
            className='active:opacity-60'
            onPress={() => router.replace(`/${navigationConfig.auth.signIn}`)}>
            <AppText className='text-[13px] font-medium text-brand-primary-text'>去登录</AppText>
          </AppPressable>
        </View>
      </View>
    </ScreenWrapper>
  );
}
