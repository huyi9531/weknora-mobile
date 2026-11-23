import { pnoteSession } from '@open-webui-react-native/mobile/shared/features/pnote';
import { Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { Tabs } from 'expo-router';
import { ReactElement, useEffect } from 'react';
import { AppState } from 'react-native';

interface TabIconProps {
  name: 'message' | 'microphone' | 'database';
  color: string;
  size: number;
  focused: boolean;
}

function TabIcon({ name, color, size, focused }: TabIconProps): ReactElement {
  return (
    <View
      className={`items-center justify-center rounded-xl px-10 py-4 ${focused ? 'bg-brand-primary-transparent-hover' : ''}`}>
      <Icon
        name={name}
        width={size}
        height={size}
        color={color} />
    </View>
  );
}

export default function TabsLayout(): ReactElement {
  useEffect(() => {
    const release = pnoteSession.acquire({ autoConnect: true });
    const subscription = AppState.addEventListener('change', (status) => {
      const active = status === 'active';
      pnoteSession.setForeground(active);

      if (active) {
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
        tabBarActiveTintColor: '#0C64D0',
        tabBarInactiveTintColor: '#6B7177',
        tabBarLabelStyle: { fontSize: 11, fontWeight: '500' },
        tabBarItemStyle: { paddingTop: 4 },
      }}>
      <Tabs.Screen
        name='chat'
        options={{
          title: '问答',
          tabBarButtonTestID: 'tab-chat',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon
              name='message'
              color={color as string}
              size={size}
              focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name='recording'
        options={{
          title: '录音',
          tabBarButtonTestID: 'tab-recording',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon
              name='microphone'
              color={color as string}
              size={size}
              focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name='knowledge'
        options={{
          title: '知识库',
          tabBarButtonTestID: 'tab-knowledge',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon
              name='database'
              color={color as string}
              size={size}
              focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
