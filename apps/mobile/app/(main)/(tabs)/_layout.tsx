import { Icon } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { Tabs } from 'expo-router';
import { ReactElement } from 'react';

export default function TabsLayout(): ReactElement {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: '#111111',
        tabBarInactiveTintColor: '#8A8A8E',
      }}>
      <Tabs.Screen
        name='chat'
        options={{
          title: '问答',
          tabBarButtonTestID: 'tab-chat',
          tabBarIcon: ({ color, size }) => <Icon
            name='message'
            width={size}
            height={size}
            color={color} />,
        }}
      />
      <Tabs.Screen
        name='recording'
        options={{
          title: '录音',
          tabBarButtonTestID: 'tab-recording',
          tabBarIcon: ({ color, size }) => <Icon
            name='microphone'
            width={size}
            height={size}
            color={color} />,
        }}
      />
      <Tabs.Screen
        name='knowledge'
        options={{
          title: '知识库',
          tabBarButtonTestID: 'tab-knowledge',
          tabBarIcon: ({ color, size }) => <Icon
            name='database'
            width={size}
            height={size}
            color={color} />,
        }}
      />
    </Tabs>
  );
}
