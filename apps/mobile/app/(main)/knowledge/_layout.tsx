import { Stack } from 'expo-router/stack';
import { ReactElement } from 'react';

export default function KnowledgeLayout(): ReactElement {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name='[id]' />
    </Stack>
  );
}
