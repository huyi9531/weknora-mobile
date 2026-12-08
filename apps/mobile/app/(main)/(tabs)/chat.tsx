import { useSelector } from '@legendapp/state/react';
import {
  formatDuration,
  formatRelativeDate,
  recordingTitle,
  useRecordings,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import {
  AppBottomSheet,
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
import { createSession, listKnowledgeBases, weknoraAuth$ } from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ReactElement, useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

export default function CreateChatScreen(): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  const kbSheetRef = useRef<BottomSheetModal>(null);
  const user = useSelector(weknoraAuth$.user);
  const avatarLetter = (user?.username?.trim() || user?.email?.trim() || '我').slice(0, 1).toUpperCase();
  const [input, setInput] = useState('');
  const [selectedKbIds, setSelectedKbIds] = useState<Array<string>>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const insets = useSafeAreaInsets();

  // The send button paints `ink` under its icon, and ink flips with the theme:
  // white on charcoal in light mode, near-black on near-white in dark mode.
  const sendIconColor = input.trim()
    ? isDarkColorScheme
      ? colors.darkPaper
      : colors.paper
    : isDarkColorScheme
      ? colors.darkInkFaint2
      : colors.inkFaint2;

  const knowledgeBasesQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
    staleTime: 60_000,
  });

  const knowledgeBases = knowledgeBasesQuery.data ?? [];
  const recentRecording = useRecordings()[0];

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
            variant='large'
            title='问答'
            accessoryRight={
              <View className='flex-row items-center gap-4'>
                <IconButton
                  iconName='history'
                  className='p-0'
                  onPress={() => router.push('/chat/list')} />
                <IconButton
                  iconName='database'
                  className='p-0'
                  onPress={openKbSheet} />
                <AppPressable
                  accessibilityLabel='我的'
                  hitSlop={8}
                  className='h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-wash active:opacity-70'
                  onPress={() => router.push(navigationConfig.main.settings)}>
                  <AppText className='text-[12px] font-medium text-ink'>{avatarLetter}</AppText>
                </AppPressable>
              </View>
            }
          />
        ),
      }}>
      {/* RN Android reports keyboard height as imeInset - systemBarInset (ReactRootView.checkForKeyboardEvents),
          so the bottom safe-area inset must be added back; the tab bar that normally covers it is hidden while
          typing. Keyboard closed: the tab bar already owns the bottom inset, so keep 0. */}
      <View className='flex-1 px-20' style={{ paddingBottom: keyboardHeight > 0 ? keyboardHeight + insets.bottom : 0 }}>
        <View className='flex-1 justify-center pb-24'>
          <View>
            <AppText className='font-medium text-ink' style={{ fontSize: 20, lineHeight: 28, letterSpacing: -0.2 }}>
              问一句
            </AppText>
            <AppText className='pt-6 text-[12.5px] leading-[20px] text-ink-muted'>
              它会翻你存过的录音和文档，答完告诉你出处。
            </AppText>
            <AppText className='pb-8 pt-24 text-[12px] text-ink-muted'>试试这样问</AppText>
            <View className='overflow-hidden rounded-xl bg-wash px-14'>
              {['这个知识库里有什么？', '帮我总结最近的文档', '用三句话解释一个概念'].map((suggestion, index) => (
                <AppPressable
                  key={suggestion}
                  className={`flex-row items-center gap-8 py-12 active:opacity-60 ${
                    index > 0 ? 'border-t border-line' : ''
                  }`}
                  onPress={() => setInput(suggestion)}>
                  <AppText className='flex-1 text-[14.5px] text-ink' numberOfLines={1}>
                    {suggestion}
                  </AppText>
                  <Icon name='chevronRight' className='size-14 color-ink-faint-2' />
                </AppPressable>
              ))}
            </View>
          </View>

          {recentRecording ? (
            <AppPressable
              testID='chat-recent-recording'
              className='mt-24 flex-row items-center gap-12 rounded-xl bg-wash px-14 py-12 active:opacity-70'
              onPress={() => router.push({ pathname: '/recordings/[id]', params: { id: recentRecording.id } })}>
              <View className='flex-1 gap-2'>
                <AppText className='text-[11px] text-ink-faint'>继续上次</AppText>
                <AppText className='text-[14.5px] text-ink' numberOfLines={1}>
                  {recordingTitle(recentRecording.title)}
                </AppText>
                <AppText className='text-[11.5px] text-ink-muted' numberOfLines={1}>
                  {formatRelativeDate(recentRecording.createdAt)} · {formatDuration(recentRecording.durationSeconds)}
                </AppText>
              </View>
              <Icon name='chevronRight' className='size-16 color-ink-faint-2' />
            </AppPressable>
          ) : null}
        </View>

        {error ? <AppText className='pb-8 text-[13px] text-status-danger'>{error}</AppText> : null}

        <View className='-mx-20 flex-row items-end gap-10 px-20 pb-10 pt-8'>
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
          <AppPressable
            accessibilityLabel='发送'
            className={`mb-[1px] h-[40px] w-[40px] items-center justify-center rounded-full ${
              input.trim() ? 'bg-ink active:opacity-70' : 'bg-line'
            }`}
            disabled={!input.trim() || isCreating}
            onPress={() => void handleSend()}>
            <Icon
              name='arrowUp'
              width={17}
              height={17}
              color={sendIconColor} />
          </AppPressable>
        </View>
      </View>

      <AppBottomSheet
        ref={kbSheetRef}
        onBackdropPress={() => kbSheetRef.current?.close()}
        content={
          <View className='gap-8 pb-8'>
            <AppText className='text-[15px] font-semibold text-ink'>选择知识库</AppText>

            <AppPressable
              className={`mb-8 flex-row items-center justify-between rounded-xl bg-wash px-12 py-10 active:opacity-70 ${
                selectedKbIds.length === 0 ? 'border-[1.5px] border-ink' : ''
              }`}
              onPress={() => setSelectedKbIds([])}>
              <View>
                <AppText className='text-[14px] text-ink'>全部知识库</AppText>
                <AppText className='text-[11px] text-ink-muted'>不限制范围，由 Agent 决定检索哪些库</AppText>
              </View>
              <AppText className='text-[12px] text-ink'>{selectedKbIds.length === 0 ? '✓' : ''}</AppText>
            </AppPressable>

            {knowledgeBasesQuery.isLoading ? <AppSpinner /> : null}

            {knowledgeBases.map((knowledgeBase) => {
              const selected = selectedKbIds.includes(knowledgeBase.id);

              return (
                <AppPressable
                  key={knowledgeBase.id}
                  className={`mb-8 flex-row items-center justify-between rounded-xl bg-wash px-12 py-10 active:opacity-70 ${
                    selected ? 'border-[1.5px] border-ink' : ''
                  }`}
                  onPress={() => toggleKb(knowledgeBase.id)}>
                  <View className='flex-1'>
                    <AppText className='text-[14px] text-ink'>{knowledgeBase.name}</AppText>
                    {knowledgeBase.description ? (
                      <AppText numberOfLines={1} className='text-[11px] text-ink-muted'>
                        {knowledgeBase.description}
                      </AppText>
                    ) : null}
                  </View>
                  <AppText className='text-[12px] text-ink'>{selected ? '✓' : ''}</AppText>
                </AppPressable>
              );
            })}

            {!knowledgeBasesQuery.isLoading && knowledgeBases.length === 0 ? (
              <AppText className='text-sm text-text-secondary px-12 py-10'>
                工作区还没有知识库，当前会使用全部知识库。
              </AppText>
            ) : null}

            <AppPressable
              className='mt-4 w-full items-center rounded-xl bg-ink py-12 active:opacity-80'
              onPress={() => kbSheetRef.current?.close()}>
              <AppText className='text-[14px] font-medium text-paper'>应用</AppText>
            </AppPressable>
          </View>
        }
      />
    </ScreenWrapper>
  );
}
