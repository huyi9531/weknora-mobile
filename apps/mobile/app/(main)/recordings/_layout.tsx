import { Stack } from 'expo-router/stack';
import { ReactElement } from 'react';

export default function RecordingsLayout(): ReactElement {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name='index' />
      <Stack.Screen name='[id]' />
    </Stack>
  );
}
