import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppButton, AppText, AppTextInput, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { useInitialNavigation } from '@open-webui-react-native/mobile/shared/utils/navigation';
import { getBaseUrl, login } from '@open-webui-react-native/shared/data-access/weknora';
import { ReactElement, useState } from 'react';

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : '登录失败，请检查服务器地址和账号';

export default function SignInScreen(): ReactElement {
  const { resetToCreateChatScreen } = useInitialNavigation();
  const [baseUrl, setBaseUrl] = useState(getBaseUrl());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (): Promise<void> => {
    if (isLoading) {
      return;
    }

    setError('');
    setIsLoading(true);

    try {
      await login({ baseUrl, email: email.trim(), password });
      resetToCreateChatScreen();
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ScreenWrapper isKeyboardAvoiding safeAreaProps={{ edges: ['top', 'bottom'] }}>
      <View className='flex-1 px-20 pt-40 gap-16'>
        <View className='gap-4 mb-16'>
          <AppText className='text-h2-sm sm:text-h2 font-medium'>WeKnora Mobile</AppText>
          <AppText className='text-sm-sm sm:text-sm text-text-secondary'>登录你的 WeKnora 工作区</AppText>
        </View>

        <AppText className='text-xs text-text-secondary'>服务器地址</AppText>
        <AppTextInput
          value={baseUrl}
          onChangeText={setBaseUrl}
          autoCapitalize='none'
          autoCorrect={false}
          keyboardType='url'
          placeholder='http://192.168.8.7:8080'
        />

        <AppText className='text-xs text-text-secondary'>邮箱</AppText>
        <AppTextInput
          value={email}
          onChangeText={setEmail}
          autoCapitalize='none'
          autoCorrect={false}
          keyboardType='email-address'
          placeholder='you@example.com'
        />

        <AppText className='text-xs text-text-secondary'>密码</AppText>
        <AppTextInput
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholder='输入密码'
          onSubmitEditing={handleSubmit}
        />

        {error ? <AppText className='text-sm text-red-500'>{error}</AppText> : null}

        <AppButton
          text='登录'
          className='mt-16'
          isLoading={isLoading}
          onPress={handleSubmit} />
      </View>
    </ScreenWrapper>
  );
}
