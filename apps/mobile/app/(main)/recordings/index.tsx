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
import { Alert, ScrollView } from 'react-native';

export default function AllRecordingsScreen(): ReactElement {
  const recordings = useRecordings();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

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

  const deleteRecording = (item: (typeof recordings)[number]): void => {
    if (deletingId) {
      return;
    }

    Alert.alert('删除录音', '会删除本地录音和服务端草稿；知识库里已保存的文档不会被删除。删除后无法恢复。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setDeletingId(item.id);

            try {
              await recordingEngine.delete(item.id, true);
            } catch (error) {
              ToastService.showError(error instanceof Error ? error.message : '删除失败');
            } finally {
              setDeletingId(null);
            }
          })();
        },
      },
    ]);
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
                onDelete={() => deleteRecording(item)}
                retrying={retryingId === item.id}
                deleting={deletingId === item.id}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </ScreenWrapper>
  );
}
