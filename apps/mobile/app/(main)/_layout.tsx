import { useIsRestoring } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { ReactElement } from 'react';

export default function MainLayout(): ReactElement {
  useIsRestoring();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
      }}>
      <Stack.Screen name='(tabs)' />
      <Stack.Screen name='chat' />
      <Stack.Screen name='knowledge' />
      <Stack.Screen name='recordings' />
      <Stack.Screen name='settings' />
    </Stack>
  );
}
