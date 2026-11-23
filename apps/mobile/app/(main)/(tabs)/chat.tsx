import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  AppTextInput,
  Icon,
  IconButton,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { navigationConfig } from '@open-webui-react-native/mobile/shared/utils/navigation';
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import { createSession, listKnowledgeBases } from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

export default function CreateChatScreen(): ReactElement {
  const kbSheetRef = useRef<BottomSheetModal>(null);
  const [input, setInput] = useState('');
  const [selectedKbIds, setSelectedKbIds] = useState<Array<string>>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const insets = useSafeAreaInsets();

  const knowledgeBasesQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
    staleTime: 60_000,
  });

  const knowledgeBases = knowledgeBasesQuery.data ?? [];

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => setKeyboardHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const openKbSheet = (): void => {
    requestAnimationFrame(() => kbSheetRef.current?.present());
  };

  const toggleKb = (id: string): void => {
    setSelectedKbIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const saveKbScope = (sessionId: string): void => {
    try {
      const scopes = JSON.parse(appStorageService.weknoraKbScopes.get() || '{}') as Record<string, Array<string>>;
      scopes[sessionId] = selectedKbIds;
      appStorageService.weknoraKbScopes.set(JSON.stringify(scopes));
    } catch {
      // Scope persistence must not block creating the session.
    }
  };

  const handleSend = async (): Promise<void> => {
    const query = input.trim();

    if (!query || isCreating) {
      return;
    }

    Keyboard.dismiss();
    setIsCreating(true);
    setError('');

    try {
      const session = await createSession();
      saveKbScope(session.id);
      router.replace(
        navigationConfig.main.chat.view({
          id: session.id,
          initialQuery: query,
          isNewChat: 'true',
        }),
      );
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : '创建会话失败');
      setIsCreating(false);
    }
  };

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: [] }}
      screenProps={{
        scrollDisabled: true,
        noOutsideSpacing: true,
        header: (
          <AppHeader
            title='新会话'
            accessoryLeft={<IconButton
              iconName='history'
              className='p-0'
              onPress={() => router.push('/chat/list')} />}
            accessoryRight={<IconButton
              iconName='database'
              className='p-0'
              onPress={openKbSheet} />}
          />
        ),
      }}>
      {/* RN Android reports keyboard height as imeInset - systemBarInset (ReactRootView.checkForKeyboardEvents),
          so the bottom safe-area inset must be added back; the tab bar that normally covers it is hidden while
          typing. Keyboard closed: the tab bar already owns the bottom inset, so keep 0. */}
      <View className='flex-1 px-16' style={{ paddingBottom: keyboardHeight > 0 ? keyboardHeight + insets.bottom : 0 }}>
        <View className='flex-1'>
          <View className='pt-24'>
            <AppText
              className='font-medium text-text-primary'
              style={{ fontSize: 26, lineHeight: 35, letterSpacing: 0.2 }}>
              问一句
            </AppText>
            <AppText className='text-[13.5px] text-text-secondary-strong pt-2'>
              它会翻你存过的录音和文档，答完告诉你出处。
            </AppText>
            <AppText className='text-xs text-text-secondary-strong pt-24 pb-2'>试试这样问</AppText>
            {['这个知识库里有什么？', '帮我总结最近的文档', '用三句话解释一个概念'].map((suggestion, index) => (
              <AppPressable
                key={suggestion}
                className={`flex-row items-center gap-10 py-12 active:opacity-60 ${
                  index > 0 ? 'border-t border-background-tertiary' : ''
                }`}
                onPress={() => setInput(suggestion)}>
                <Icon name='search' className='size-16 color-text-tertiary' />
                <AppText className='flex-1 text-[14px] text-text-primary' numberOfLines={1}>
                  {suggestion}
                </AppText>
                <Icon name='chevronRight' className='size-14 color-text-tertiary' />
              </AppPressable>
            ))}
          </View>
        </View>

        {error ? <AppText className='text-sm text-red-500 pb-8'>{error}</AppText> : null}

        <View className='flex-row items-end gap-8 py-8'>
          <View className='flex-1'>
            <AppTextInput
              value={input}
              onChangeText={setInput}
              placeholder='输入问题…'
              multiline
              maxHeight={120}
              className='max-h-[120px]'
              onSubmitEditing={() => void handleSend()}
            />
          </View>
          <IconButton
            iconName='arrowUp'
            className='p-8 mb-4'
            isInactive={!input.trim()}
            disabled={!input.trim() || isCreating}
            onPress={() => void handleSend()}
          />
        </View>
      </View>

      <AppBottomSheet
        ref={kbSheetRef}
        onBackdropPress={() => kbSheetRef.current?.close()}
        content={
          <View className='gap-8 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>选择知识库</AppText>

            <AppPressable
              className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
              onPress={() => setSelectedKbIds([])}>
              <View>
                <AppText className='text-sm font-medium'>全部知识库</AppText>
                <AppText className='text-[10px] text-text-secondary'>不限制范围，由 Agent 决定检索哪些库</AppText>
              </View>
              <AppText className='text-brand-primary'>{selectedKbIds.length === 0 ? '✓' : ''}</AppText>
            </AppPressable>

            {knowledgeBasesQuery.isLoading ? <AppSpinner /> : null}

            {knowledgeBases.map((knowledgeBase) => {
              const selected = selectedKbIds.includes(knowledgeBase.id);

              return (
                <AppPressable
                  key={knowledgeBase.id}
                  className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
                  onPress={() => toggleKb(knowledgeBase.id)}>
                  <View className='flex-1'>
                    <AppText className='text-sm font-medium'>{knowledgeBase.name}</AppText>
                    {knowledgeBase.description ? (
                      <AppText numberOfLines={1} className='text-[10px] text-text-secondary'>
                        {knowledgeBase.description}
                      </AppText>
                    ) : null}
                  </View>
                  <AppText className='text-brand-primary'>{selected ? '✓' : ''}</AppText>
                </AppPressable>
              );
            })}

            {!knowledgeBasesQuery.isLoading && knowledgeBases.length === 0 ? (
              <AppText className='text-sm text-text-secondary px-12 py-10'>
                工作区还没有知识库，当前会使用全部知识库。
              </AppText>
            ) : null}

            <AppButton text='应用' onPress={() => kbSheetRef.current?.close()} />
          </View>
        }
      />
    </ScreenWrapper>
  );
}
