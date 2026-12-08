import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  BottomSheetTextInput,
  Icon,
  IconButton,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import {
  createKnowledgeBase,
  deleteKnowledgeBase,
  listKnowledgeBases,
  listModels,
  toggleKnowledgeBasePin,
  type WkKnowledgeBase,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const MONTH_DAY_UPDATE = (value?: string): string | null => {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return `${date.getMonth() + 1} 月 ${date.getDate()} 日更新`;
};

export default function KnowledgeListScreen(): ReactElement {
  const queryClient = useQueryClient();
  const createSheetRef = useRef<BottomSheetModal>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');

  const knowledgeBasesQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
  });

  const modelsQuery = useQuery({
    queryKey: ['weknora', 'models', 'Embedding'],
    queryFn: () => listModels('Embedding'),
    enabled: isSheetOpen,
  });

  const asrModelsQuery = useQuery({
    queryKey: ['weknora', 'models', 'ASR'],
    queryFn: () => listModels('ASR'),
    enabled: isSheetOpen,
  });

  const models = modelsQuery.data ?? [];
  const asrModels = asrModelsQuery.data ?? [];
  const platformEmbedding =
    models.find((model) => model.is_builtin && model.is_default) ??
    models.find((model) => model.is_builtin) ??
    models.find((model) => model.is_default) ??
    models[0];
  const platformAsr =
    asrModels.find((model) => model.is_builtin && model.is_default) ??
    asrModels.find((model) => model.is_builtin) ??
    asrModels.find((model) => model.is_default) ??
    asrModels[0];
  const selectedModelId = platformEmbedding?.id ?? '';
  const selectedAsrModelId = platformAsr?.id ?? '';

  const openCreate = (): void => {
    setName('');
    setDescription('');
    setError('');
    setIsSheetOpen(true);
    requestAnimationFrame(() => createSheetRef.current?.present());
  };

  const closeCreate = (): void => {
    createSheetRef.current?.close();
    setIsSheetOpen(false);
  };

  const handleCreate = async (): Promise<void> => {
    const trimmedName = name.trim();

    if (!trimmedName) {
      setError('请填写知识库名称');

      return;
    }

    if (!selectedModelId) {
      setError('平台 Embedding 模型未就绪，请联系管理员');

      return;
    }

    if (!selectedAsrModelId) {
      setError('平台语音识别模型未就绪，请联系管理员');

      return;
    }

    setIsCreating(true);
    setError('');

    try {
      await createKnowledgeBase({
        name: trimmedName,
        description: description.trim(),
        embeddingModelId: selectedModelId,
        asrModelId: selectedAsrModelId,
      });
      await queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] });
      closeCreate();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : '创建知识库失败');
    } finally {
      setIsCreating(false);
    }
  };

  const showActions = (knowledgeBase: WkKnowledgeBase): void => {
    Alert.alert(knowledgeBase.name, '选择操作', [
      {
        text: knowledgeBase.is_pinned ? '取消置顶' : '置顶',
        onPress: () => {
          void (async () => {
            try {
              await toggleKnowledgeBasePin(knowledgeBase.id);
              await queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] });
            } catch (pinError) {
              Alert.alert('操作失败', pinError instanceof Error ? pinError.message : '无法切换置顶');
            }
          })();
        },
      },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteKnowledgeBase(knowledgeBase.id);
              await queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] });
            } catch (deleteError) {
              Alert.alert('删除失败', deleteError instanceof Error ? deleteError.message : '无法删除知识库');
            }
          })();
        },
      },
      { text: '取消', style: 'cancel' },
    ]);
  };

  const knowledgeBases = knowledgeBasesQuery.data ?? [];

  const renderItem = ({ item }: { item: WkKnowledgeBase }): ReactElement => {
    const updated = MONTH_DAY_UPDATE(item.updated_at);

    return (
      <AppPressable
        className='rounded-[14px] bg-wash px-14 py-14 active:opacity-75'
        onPress={() => router.push(`/knowledge/${item.id}`)}
        onLongPress={() => showActions(item)}>
        <View className='flex-row items-center gap-8'>
          {item.is_pinned ? <Icon name='pin' className='size-12 color-ink-faint' /> : null}
          <AppText className='flex-1 text-[14.5px] font-medium leading-[20px] text-ink' numberOfLines={1}>
            {item.name}
          </AppText>
          <AppText className='text-[11.5px] text-ink-muted'>{item.knowledge_count ?? 0} 篇</AppText>
        </View>
        {item.description ? (
          <AppText numberOfLines={2} className='mt-4 text-[12.5px] leading-[19px] text-ink-body'>
            {item.description}
          </AppText>
        ) : null}
        {updated || item.is_processing ? (
          <View className='mt-8 flex-row items-center gap-8'>
            {updated ? <AppText className='text-[11px] leading-[16px] text-ink-muted'>{updated}</AppText> : null}
            {item.is_processing ? (
              <AppText className='rounded-[5px] bg-status-success-light px-6 py-2 text-[10px] text-status-success-text'>
                解析中
              </AppText>
            ) : null}
          </View>
        ) : null}
      </AppPressable>
    );
  };

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: [], className: 'flex-1 bg-background-primary' }}
      screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1 bg-background-primary'>
        <AppHeader
          variant='large'
          title='知识库'
          accessoryRight={<IconButton
            iconName='plusInCircle'
            className='p-0'
            onPress={openCreate} />}
        />

        {knowledgeBasesQuery.isLoading ? (
          <AppSpinner isFullScreen />
        ) : (
          <FlatList
            data={knowledgeBasesQuery.data ?? []}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 24, gap: 10 }}
            refreshControl={
              <RefreshControl refreshing={knowledgeBasesQuery.isRefetching} onRefresh={knowledgeBasesQuery.refetch} />
            }
            // The pull-to-refresh indicator is drawn near the top of the list,
            // not at its very edge. Reserve a full block above the first card so
            // the spinner has somewhere to land that is not card content.
            ListHeaderComponent={
              knowledgeBases.length > 0 ? (
                <View className='h-[56px] justify-end pb-2'>
                  <AppText className='text-[12px] leading-[18px] text-ink-muted'>
                    {knowledgeBases.length} 个库 · 共{' '}
                    {knowledgeBases.reduce((total, item) => total + (item.knowledge_count ?? 0), 0)} 篇
                  </AppText>
                </View>
              ) : null
            }
            ListEmptyComponent={
              <View className='pt-8'>
                <View className='mb-14 h-44 w-44 items-center justify-center rounded-[13px] bg-wash'>
                  <Icon
                    name='database'
                    width={22}
                    height={22}
                    className='color-ink-muted' />
                </View>
                <AppText className='text-[17px] font-semibold leading-[25px] text-ink'>还没有知识库</AppText>
                <AppText className='mt-6 text-[12.5px] leading-[20px] text-ink-muted'>
                  建一个库，把文档和录音放进去，问答就会从里面找答案并标出处。
                </AppText>
                <AppPressable className='mt-16 flex-row items-center gap-6 active:opacity-60' onPress={openCreate}>
                  <AppText className='text-[13px] text-brand-primary-text'>新建知识库</AppText>
                  <Icon
                    name='chevronRight'
                    width={14}
                    height={14}
                    className='color-brand-primary-text' />
                </AppPressable>
              </View>
            }
          />
        )}
      </View>

      <AppBottomSheet
        ref={createSheetRef}
        onBackdropPress={closeCreate}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>新建知识库</AppText>
            <AppText className='text-xs text-text-secondary'>名称</AppText>
            <BottomSheetTextInput
              value={name}
              onChangeText={setName}
              placeholder='例如：产品手册'
              autoFocus />
            <AppText className='text-xs text-text-secondary'>描述（可选）</AppText>
            <BottomSheetTextInput
              value={description}
              onChangeText={setDescription}
              placeholder='这个知识库放什么' />

            <AppText className='text-[11px] leading-[18px] text-ink-faint'>
              模型由平台统一配置，无需选择；Embedding 与语音识别会自动使用百炼默认模型。
            </AppText>

            {error ? <AppText className='text-sm text-red-500'>{error}</AppText> : null}

            <AppButton
              text='创建'
              isLoading={isCreating}
              disabled={!selectedModelId}
              onPress={handleCreate} />
          </View>
        }
      />
    </ScreenWrapper>
  );
}
