import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  ActionSheetItem,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  AppTextInput,
  BottomSheetTextInput,
  IconButton,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { navigationConfig } from '@open-webui-react-native/mobile/shared/utils/navigation';
import {
  deleteSession,
  listSessions,
  pinSession,
  renameSession,
  unpinSession,
  type WkSession,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useDeferredValue, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const formatSessionDate = (value: string): string => {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const now = new Date();
  const start = (input: Date): number => new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
  const diff = Math.round((start(now) - start(date)) / 86_400_000);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

  if (diff === 0) {
    return `今天 ${time}`;
  }

  if (diff === 1) {
    return `昨天 ${time}`;
  }

  return date.getFullYear() === now.getFullYear()
    ? `${date.getMonth() + 1}月${date.getDate()}日`
    : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
};

export default function ChatListScreen(): ReactElement {
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState('');
  const deferredKeyword = useDeferredValue(keyword);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<WkSession | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const actionsSheetRef = useRef<BottomSheetModal>(null);

  const { data, isLoading, isRefetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ['weknora', 'sessions', deferredKeyword],
    queryFn: ({ pageParam }) => listSessions(pageParam, 20, deferredKeyword),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      if (!lastPage.total || lastPage.page * lastPage.pageSize >= lastPage.total) {
        return undefined;
      }

      return lastPage.page + 1;
    },
  });

  const sessions = data?.pages.flatMap((page) => page.items) ?? [];

  const invalidateSessions = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['weknora', 'sessions'] });
  };

  const openSession = (session: WkSession): void => {
    router.push(navigationConfig.main.chat.view({ id: session.id }));
  };

  const handleCreate = (): void => {
    router.replace('/chat');
  };

  const openActions = (session: WkSession): void => {
    setSelected(session);
    setRenameValue(session.title || '');
    setIsRenaming(false);
    requestAnimationFrame(() => actionsSheetRef.current?.present());
  };

  const closeActions = (): void => {
    actionsSheetRef.current?.close();
    setSelected(null);
    setIsRenaming(false);
  };

  const handlePin = async (): Promise<void> => {
    if (!selected) {
      return;
    }

    try {
      if (selected.is_pinned) {
        await unpinSession(selected.id);
      } else {
        await pinSession(selected.id);
      }

      await invalidateSessions();
      closeActions();
    } catch (pinError) {
      setError(pinError instanceof Error ? pinError.message : '操作失败');
    }
  };

  const handleRename = async (): Promise<void> => {
    if (!selected) {
      return;
    }

    const title = renameValue.trim();

    if (!title) {
      return;
    }

    try {
      await renameSession(selected.id, title);
      await invalidateSessions();
      closeActions();
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : '重命名失败');
    }
  };

  const handleDelete = (): void => {
    if (!selected) {
      return;
    }

    Alert.alert('删除会话', `确定删除「${selected.title || '新会话'}」？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteSession(selected.id);
              await invalidateSessions();
              closeActions();
            } catch (deleteError) {
              setError(deleteError instanceof Error ? deleteError.message : '删除失败');
            }
          })();
        },
      },
    ]);
  };

  const renderItem = ({ item }: { item: WkSession }): ReactElement => (
    <AppPressable
      className='border-b border-line py-14 active:opacity-60'
      onPress={() => openSession(item)}
      onLongPress={() => openActions(item)}>
      <AppText numberOfLines={1} className='text-[15px] text-ink'>
        {item.is_pinned ? '[置顶] ' : ''}
        {item.title || '新会话'}
      </AppText>
      <AppText className='mt-4 text-[11.5px] text-ink-faint'>
        {formatSessionDate(item.updated_at || item.created_at)}
      </AppText>
    </AppPressable>
  );

  return (
    <ScreenWrapper safeAreaProps={{ edges: ['bottom'] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <AppHeader
          title='历史会话'
          accessoryLeft={
            <View className='flex-row gap-8'>
              <IconButton
                iconName='strokeLeft'
                className='p-0'
                onPress={() => router.replace('/chat')} />
              <IconButton
                className='p-0'
                iconName='settings'
                onPress={() => router.push(navigationConfig.main.settings)}
              />
            </View>
          }
          accessoryRight={
            <View className='flex-row gap-8'>
              <IconButton
                iconName='database'
                className='p-0'
                onPress={() => router.push('/knowledge')} />
              <IconButton
                iconName='plusInCircle'
                className='p-0'
                onPress={handleCreate} />
            </View>
          }
        />

        <View className='px-20 pb-6 pt-4'>
          <AppTextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder='搜索会话'
            autoCapitalize='none'
            autoCorrect={false}
          />
        </View>

        {error ? <AppText className='px-20 mb-8 text-sm text-status-danger'>{error}</AppText> : null}

        {isLoading ? (
          <AppSpinner isFullScreen />
        ) : (
          <FlatList
            data={sessions}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
            refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
            onEndReached={() => {
              if (hasNextPage && !isFetchingNextPage) {
                void fetchNextPage();
              }
            }}
            onEndReachedThreshold={0.4}
            ListFooterComponent={isFetchingNextPage ? <AppSpinner className='py-12' /> : null}
            ListEmptyComponent={
              <View className='items-center gap-8 pt-40'>
                <AppText className='text-[15px] text-ink-muted'>
                  {deferredKeyword ? '没有匹配的会话' : '还没有会话'}
                </AppText>
                <AppText className='text-[12px] text-ink-faint'>
                  {deferredKeyword ? '换个关键词试试' : '点右上角 + 开始'}
                </AppText>
              </View>
            }
          />
        )}
      </View>

      <AppBottomSheet
        ref={actionsSheetRef}
        onBackdropPress={closeActions}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>{selected?.title || '新会话'}</AppText>

            {isRenaming ? (
              <View className='gap-12'>
                <BottomSheetTextInput
                  value={renameValue}
                  onChangeText={setRenameValue}
                  placeholder='会话标题'
                  autoFocus
                />
                <AppButton text='保存' onPress={handleRename} />
                <AppButton
                  text='取消'
                  variant='outline'
                  onPress={() => setIsRenaming(false)} />
              </View>
            ) : (
              <View className='gap-12'>
                <View className='rounded-2xl overflow-hidden'>
                  <ActionSheetItem
                    title={selected?.is_pinned ? '取消置顶' : '置顶'}
                    iconName={selected?.is_pinned ? 'unpin' : 'pin'}
                    onPress={handlePin}
                  />
                  <ActionSheetItem
                    title='重命名'
                    iconName='editPencil'
                    onPress={() => setIsRenaming(true)} />
                  <ActionSheetItem
                    title='删除'
                    iconName='trashCan'
                    isDanger
                    onPress={handleDelete} />
                </View>
                <ActionSheetItem
                  title='取消'
                  isCentered
                  className='rounded-2xl'
                  onPress={closeActions} />
              </View>
            )}
          </View>
        }
      />
    </ScreenWrapper>
  );
}
