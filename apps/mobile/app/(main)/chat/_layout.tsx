import { Stack } from 'expo-router/stack';
import { ReactElement } from 'react';

export default function ChatLayout(): ReactElement {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name='list' />
      <Stack.Screen name='[id]' />
    </Stack>
  );
}
