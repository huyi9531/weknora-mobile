import { pnoteSession, retryPendingRecordingSync } from '@open-webui-react-native/mobile/shared/features/pnote';
import { recordingEngine, recordingLog } from '@open-webui-react-native/mobile/shared/features/recordings';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import { Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { Tabs } from 'expo-router';
import { ReactElement, useEffect } from 'react';
import { AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface TabIconProps {
  name: 'message' | 'microphone' | 'database';
  color: string;
  focused: boolean;
}

function TabIcon({ name, color, focused }: TabIconProps): ReactElement {
  return (
    <View className={`h-[25px] w-[46px] items-center justify-center rounded-[9px] ${focused ? 'bg-wash' : ''}`}>
      <Icon
        name={name}
        width={21}
        height={21}
        color={color} />
    </View>
  );
}

export default function TabsLayout(): ReactElement {
  const insets = useSafeAreaInsets();
  // The tab bar is drawn by React Navigation, so its colors are plain strings,
  // not CSS variables: without this the bar stays white in dark mode.
  const { isDarkColorScheme } = useColorScheme();
  const tintActive = isDarkColorScheme ? colors.darkInk : colors.ink;
  const tintInactive = isDarkColorScheme ? colors.darkInkMuted : colors.inkMuted;
  const tabBackground = isDarkColorScheme ? colors.darkBackgroundPrimary : colors.backgroundPrimary;
  const tabBorder = isDarkColorScheme ? colors.darkLine : colors.line;

  useEffect(() => {
    const release = pnoteSession.acquire({ autoConnect: true });
    // Resume the recording store for every tab, not just the recording tab:
    // the chat home surfaces the latest recording and would otherwise mount
    // with an empty list on a cold start.
    void recordingEngine.resume();
    const subscription = AppState.addEventListener('change', (status) => {
      const active = status === 'active';

      recordingLog('app_state', { status, phase: pnoteSession.getSnapshot().phase });
      pnoteSession.setForeground(active);

      if (active) {
        // Android 12+ refuses to start the recording sync service while the app
        // has no visible activity, so a stop that happened behind a locked
        // screen leaves a job waiting. This is the first moment it can start.
        retryPendingRecordingSync();

        // A background pass can leave rows half-processed: the JS timers that
        // drive upload/poll freeze while the screen is off, and Doze can fail an
        // upload outright. Re-drive both without a tap.
        void recordingEngine.resume();
        void recordingEngine.autoRetryUploadFailures();
        void recordingEngine.recoverStalledUploads();

        const phase = pnoteSession.getSnapshot().phase;

        if (phase === 'idle' || phase === 'error') {
          void pnoteSession.autoConnect();
        }
      }
    });

    return () => {
      subscription.remove();
      release();
    };
  }, []);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: tintActive,
        tabBarInactiveTintColor: tintInactive,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '500', marginTop: 1 },
        tabBarItemStyle: { paddingTop: 5 },
        tabBarStyle: {
          backgroundColor: tabBackground,
          borderTopColor: tabBorder,
          height: 58 + insets.bottom,
          paddingTop: 4,
          paddingBottom: insets.bottom + 4,
        },
      }}>
      <Tabs.Screen
        name='chat'
        options={{
          title: '问答',
          tabBarButtonTestID: 'tab-chat',
          tabBarIcon: ({ color, focused }) => <TabIcon
            name='message'
            color={color as string}
            focused={focused} />,
        }}
      />
      <Tabs.Screen
        name='recording'
        options={{
          title: '录音',
          tabBarButtonTestID: 'tab-recording',
          tabBarIcon: ({ color, focused }) => <TabIcon
            name='microphone'
            color={color as string}
            focused={focused} />,
        }}
      />
      <Tabs.Screen
        name='knowledge'
        options={{
          title: '知识库',
          tabBarButtonTestID: 'tab-knowledge',
          tabBarIcon: ({ color, focused }) => <TabIcon
            name='database'
            color={color as string}
            focused={focused} />,
        }}
      />
    </Tabs>
  );
}
