import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  BottomSheetTextInput,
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
import React, { ReactElement, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

export default function KnowledgeListScreen(): ReactElement {
  const queryClient = useQueryClient();
  const createSheetRef = useRef<BottomSheetModal>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [embeddingModelId, setEmbeddingModelId] = useState('');
  const [asrModelId, setAsrModelId] = useState('');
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
  const selectedModelId = embeddingModelId || models[0]?.id || '';
  const asrModels = asrModelsQuery.data ?? [];
  const selectedAsrModelId = asrModelId === 'none' ? '' : asrModelId || asrModels[0]?.id || '';

  const openCreate = (): void => {
    setName('');
    setDescription('');
    setEmbeddingModelId('');
    setAsrModelId('');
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

    if (!trimmedName || !selectedModelId) {
      setError(!trimmedName ? '请填写知识库名称' : '工作区没有 embedding 模型，请先去 Web 控制台配置');

      return;
    }

    setIsCreating(true);
    setError('');

    try {
      await createKnowledgeBase({
        name: trimmedName,
        description: description.trim(),
        embeddingModelId: selectedModelId,
        asrModelId: selectedAsrModelId || undefined,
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

  const renderItem = ({ item }: { item: WkKnowledgeBase }): ReactElement => (
    <AppPressable
      className='px-16 py-14 rounded-2xl bg-background-primary active:opacity-70'
      onPress={() => router.push(`/knowledge/${item.id}`)}
      onLongPress={() => showActions(item)}>
      <View className='flex-row items-baseline gap-8'>
        <AppText className='flex-1 text-[16px] font-medium text-text-primary' numberOfLines={1}>
          {item.is_pinned ? '[置顶] ' : ''}
          {item.name}
        </AppText>
        <AppText className='text-[12px] text-text-secondary-strong'>{item.knowledge_count ?? 0} 篇</AppText>
      </View>
      {item.description ? (
        <AppText numberOfLines={2} className='text-[13px] text-text-secondary-strong mt-6'>
          {item.description}
        </AppText>
      ) : null}
      <View className='flex-row items-center gap-6 mt-8'>
        <View className={`h-6 w-6 rounded-full ${item.is_processing ? 'bg-status-warning' : 'bg-status-success'}`} />
        <AppText
          className={`text-[11px] ${item.is_processing ? 'text-status-warning-text' : 'text-text-secondary-strong'}`}>
          {item.is_processing ? '解析中' : '已解析'}
        </AppText>
      </View>
    </AppPressable>
  );

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: [], className: 'flex-1 bg-background-secondary' }}
      screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1 bg-background-secondary'>
        <AppHeader
          title='知识库'
          className='bg-background-secondary'
          accessoryLeft={<IconButton
            iconName='settings'
            className='p-0'
            onPress={() => router.push('/settings')} />}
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
            contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 10 }}
            refreshControl={
              <RefreshControl refreshing={knowledgeBasesQuery.isRefetching} onRefresh={knowledgeBasesQuery.refetch} />
            }
            ListEmptyComponent={
              <View className='items-center pt-40 gap-8'>
                <AppText className='text-md-sm sm:text-md text-text-secondary'>还没有知识库</AppText>
                <AppText className='text-sm text-text-secondary'>点右上角 + 创建</AppText>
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

            <AppText className='text-xs text-text-secondary'>Embedding 模型</AppText>
            {modelsQuery.isLoading ? (
              <AppSpinner />
            ) : models.length === 0 ? (
              <AppText className='text-sm text-red-500'>工作区没有 embedding 模型，请先去 管理后台配置。</AppText>
            ) : (
              models.map((model) => (
                <AppPressable
                  key={model.id}
                  className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
                  onPress={() => setEmbeddingModelId(model.id)}>
                  <AppText className='text-sm'>{model.name}</AppText>
                  <AppText className='text-brand-primary'>{selectedModelId === model.id ? '✓' : ''}</AppText>
                </AppPressable>
              ))
            )}

            <AppText className='text-xs text-text-secondary'>语音识别（录音入库用，可选）</AppText>
            {asrModelsQuery.isLoading ? (
              <AppSpinner />
            ) : asrModels.length === 0 ? (
              <AppText className='text-sm text-text-secondary'>
                还没有 ASR 模型；录音入库前需要先在 管理后台配置。
              </AppText>
            ) : (
              <React.Fragment>
                <AppPressable
                  className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
                  onPress={() => setAsrModelId('none')}>
                  <AppText className='text-sm'>不启用（只做文字知识库）</AppText>
                  <AppText className='text-brand-primary'>{asrModelId === 'none' ? '✓' : ''}</AppText>
                </AppPressable>
                {asrModels.map((model) => (
                  <AppPressable
                    key={model.id}
                    className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
                    onPress={() => setAsrModelId(model.id)}>
                    <AppText className='text-sm'>{model.name}</AppText>
                    <AppText className='text-brand-primary'>
                      {asrModelId !== 'none' && selectedAsrModelId === model.id ? '✓' : ''}
                    </AppText>
                  </AppPressable>
                ))}
              </React.Fragment>
            )}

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
