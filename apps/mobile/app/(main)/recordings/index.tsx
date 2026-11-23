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

  const dayLabel = (value: string): string => {
    const date = new Date(value);
    const now = new Date();
    const startOfDay = (input: Date): number =>
      new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
    const diff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);

    if (diff === 0) {
      return '今天';
    }

    if (diff === 1) {
      return '昨天';
    }

    if (date.getFullYear() === now.getFullYear()) {
      return `${date.getMonth() + 1}月${date.getDate()}日`;
    }

    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  };

  const groups = recordings.reduce<Array<{ label: string; items: typeof recordings }>>((result, item) => {
    const label = dayLabel(item.createdAt);
    const group = result.find((entry) => entry.label === label);

    if (group) {
      group.items.push(item);
    } else {
      result.push({ label, items: [item] });
    }

    return result;
  }, []);

  return (
    <ScreenWrapper>
      <AppHeader
        title='全部录音'
        onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/recording'))}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
        {recordings.length === 0 ? (
          <AppText className='py-8 text-sm text-ink-faint'>还没有录音</AppText>
        ) : (
          <View>
            {groups.map((group) => (
              <View key={group.label}>
                <View className='flex-row items-baseline gap-6 pt-16 pb-[2px]'>
                  <AppText className='text-[10.5px] text-ink-faint-2' style={{ letterSpacing: 0.8 }}>
                    {group.label}
                  </AppText>
                  <AppText className='text-[10.5px] text-ink-faint-2'>· {group.items.length} 条</AppText>
                </View>
                {group.items.map((item) => (
                  <RecentRecordingRow
                    key={item.id}
                    recording={item}
                    showDate={false}
                    onPress={() => router.push({ pathname: '/recordings/[id]', params: { id: item.id } })}
                    onRetry={item.status === 'failed' ? () => void retry(item.id) : undefined}
                    onDelete={() => deleteRecording(item)}
                    retrying={retryingId === item.id}
                    deleting={deletingId === item.id}
                  />
                ))}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </ScreenWrapper>
  );
}
