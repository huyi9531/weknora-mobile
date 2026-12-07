import type { ExpoConfig } from '@expo/config';
import type { EASConfig } from 'expo-manifests';
import { AppEnv } from '../../libs/shared/utils/app-env/src/env';
// Type-only on purpose: `eas-cli` evaluates this file with its own TS loader,
// which only transpiles files inside the app directory. A value import of
// `app-env.ts` (outside the app) makes every `eas build`/`eas init` fail with
// "Cannot find module .../src/app-env". `env.js` next to it is plain JS and
// resolves everywhere.
import type { AppEnvName } from '../../libs/shared/utils/app-env/src/app-env';
import { compact } from 'lodash-es';

const createConfig = (): Omit<ExpoConfig, 'extra'> & { extra: { eas: EASConfig } & typeof extra } => {
  // EAS project @onductor/guohe-mobile. The id is a public identifier that ends up
  // inside every build artefact, so committing it is fine; the env var still wins.
  const projectId = process.env.EXPO_PUBLIC_PROJECT_ID || 'd06a0f39-ec0a-43c5-b90f-3d71fc4f441c';
  const appEnv = new AppEnv((process.env.EXPO_PUBLIC_APP_ENV as AppEnvName) || 'development');

  const appId = process.env.EXPO_PUBLIC_APP_ID || 'com.guohe.mobile';
  const iosAppStoreId = process.env.EXPO_PUBLIC_IOS_APP_STORE_ID;
  const playStoreAppId = process.env.EXPO_PUBLIC_PLAY_STORE_APP_ID || appId;

  const extra = {
    eas: { projectId } as EASConfig,
    sentry: {
      dsn: process.env.SENTRY_DSN,
    },
    supabase: {
      url: process.env.SUPABASE_URL,
      publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
    },
    env: appEnv.current,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return {
    name: process.env.EXPO_PUBLIC_APP_NAME || '果核',
    slug: process.env.EXPO_PUBLIC_APP_SLUG || 'guohe-mobile',
    scheme: process.env.EXPO_PUBLIC_APP_SCHEME || 'guohe',
    owner: process.env.EXPO_PUBLIC_APP_OWNER as string,
    version: '1.19.1',
    userInterfaceStyle: 'automatic',
    orientation: 'portrait',
    icon: './assets/icon.png',
    runtimeVersion: {
      policy: 'appVersion',
    },
    experiments: {
      reactCompiler: true,
    },
    // Without an EAS project id the URL would be literal "undefined", which
    // expo-updates would retry on every launch.
    updates: projectId ? { url: `https://u.expo.dev/${projectId}` } : undefined,
    ios: {
      bundleIdentifier: appId,
      appStoreUrl: `https://apps.apple.com/app/id${iosAppStoreId}`,
      supportsTablet: false,
      buildNumber: appEnv.select({
        default: '18',
        production: '58',
      }),
      config: {
        usesNonExemptEncryption: false,
      },
      infoPlist: {
        // Allow connecting to self-hosted Guohe servers that are reachable only
        // over plain HTTP (local network, Docker, Raspberry Pi, Tailscale).
        NSAppTransportSecurity: {
          NSAllowsArbitraryLoads: true,
        },
        // The recording card is a BLE peripheral. Without this string iOS never
        // shows the prompt and CoreBluetooth stays unauthorized.
        NSBluetoothAlwaysUsageDescription: '果核需要蓝牙权限，用于连接录音卡、开始录音以及把卡里的录音同步到手机。',
        // Keep the BLE session alive when the app is backgrounded mid-transfer.
        // The vendor SDK drives CoreBluetooth itself.
        UIBackgroundModes: ['bluetooth-central'],
      },
    },
    android: {
      package: appId,
      softwareKeyboardLayoutMode: 'resize',
      playStoreUrl: `https://play.google.com/store/apps/details?id=${playStoreAppId}`,
      versionCode: appEnv.select({
        default: 15,
        production: 58,
      }),
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#F4F5F0',
      },
    },
    web: {
      bundler: 'metro',
    },
    plugins: compact([
      'expo-router',
      [
        'expo-localization',
        {
          supportedLocales: {
            ios: ['en', 'de', 'es', 'fr', 'pt-BR', 'ru', 'zh-Hans', 'ja', 'ro'],
          },
        },
      ],
      'expo-asset',
      [
        'expo-notifications',
        {
          // An ad hoc provisioning profile grants `aps-environment: production`,
          // and signing fails when the app requests `development`. This project
          // is only ever signed with an ad hoc profile (no Mac, no Xcode), so
          // the release value is the correct one for every build.
          mode: 'production',
        },
      ],
      './tools/plugins/withPnoteRepo',
      './tools/plugins/withBuildPerf',
      'expo-secure-store',
      [
        'expo-splash-screen',
        {
          image: './assets/splash.png',
          backgroundColor: '#F4F5F0',
          imageWidth: 180,
          dark: {
            image: './assets/splash-dark.png',
            // 深色底，与 ui-kit 的 darkBackgroundPrimary 一致；浅底 + 浅色墨迹会发灰
            backgroundColor: '#222526',
          },
        },
      ],
      [
        'expo-image-picker',
        {
          photosPermission: '果核需要访问相册，以便在聊天中选择和分享图片，以及设置头像。',
          cameraPermission: '果核需要使用相机，以便拍照并直接分享到聊天中。',
        },
      ],
      [
        'expo-media-library',
        {
          savePhotosPermission: '果核需要保存图片到相册，以便下载聊天中分享的图片。',
        },
      ],
      [
        'expo-audio',
        {
          microphonePermission: '果核需要使用麦克风，以便录音并在聊天中发送语音。',
          enableBackgroundPlayback: false,
          enableBackgroundRecording: false,
        },
      ],
      [
        '@sentry/react-native/expo',
        {
          url: 'https://sentry.io/',
          organization: 'guohe',
          project: 'react-native',
        },
      ],
      [
        'expo-build-properties',
        {
          android: {
            // Allow plain HTTP connections to self-hosted servers (local network,
            // Tailscale, etc.). Mirrors iOS NSAllowsArbitraryLoads above.
            usesCleartextTraffic: true,
          },
        },
      ],
    ]),
    newArchEnabled: true,
    extra,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
};

export default createConfig;
