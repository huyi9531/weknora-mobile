import {
  recordingEngine,
  RecentRecordingRow,
  useRecordings,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppHeader, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { ToastService } from '@open-webui-react-native/shared/utils/toast-service';
import { router } from 'expo-router';
import { ReactElement, useState } from 'react';
import { ScrollView } from 'react-native';

export default function AllRecordingsScreen(): ReactElement {
  const recordings = useRecordings();
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const retry = async (id: string): Promise<void> => {
    if (retryingId) {
      return;
    }

    setRetryingId(id);

    try {
      await recordingEngine.retry(id);
    } catch (error) {
      ToastService.showError(error instanceof Error ? error.message : '重试失败');
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <ScreenWrapper>
      <AppHeader
        title='全部录音'
        onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/recording'))}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
        {recordings.length === 0 ? (
          <AppText className='py-8 text-sm text-text-secondary'>还没有录音</AppText>
        ) : (
          <View>
            {recordings.map((item) => (
              <RecentRecordingRow
                key={item.id}
                recording={item}
                onPress={() => router.push({ pathname: '/recordings/[id]', params: { id: item.id } })}
                onRetry={item.status === 'failed' ? () => void retry(item.id) : undefined}
                retrying={retryingId === item.id}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </ScreenWrapper>
  );
}
