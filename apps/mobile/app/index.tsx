import { useSelector } from '@legendapp/state/react';
import { AppSplashScreen } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { navigationConfig, useInitialNavigation } from '@open-webui-react-native/mobile/shared/utils/navigation';
import { appState$ } from '@open-webui-react-native/shared/data-access/app-state';
import { weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import { useRootNavigationState, useRouter } from 'expo-router';
import { ReactElement, useEffect } from 'react';

export default function RootScreen(): ReactElement {
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();
  const { resetToCreateChatScreen } = useInitialNavigation();

  const isAuthenticated = useSelector(weknoraAuth$.isAuthenticated);
  const isAuthHydrated = useSelector(weknoraAuth$.isHydrated);
  const isInitialLoadingFinished = useSelector(appState$.isInitialLoadingFinished);
  const isNavigationReady = Boolean(rootNavigationState?.key);

  useEffect(() => {
    if (!isInitialLoadingFinished || !isAuthHydrated || !isNavigationReady) return;

    if (!isAuthenticated) {
      router.replace(`/${navigationConfig.auth.signIn}`);

      return;
    }
    resetToCreateChatScreen();
  }, [isAuthenticated, isAuthHydrated, isInitialLoadingFinished, isNavigationReady]);

  return <AppSplashScreen />;
}
