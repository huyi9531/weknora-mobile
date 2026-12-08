import { AppMarkdownView } from '@open-webui-react-native/mobile/shared/features/markdown-view';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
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
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import {
  deleteMessage,
  extractMessageReferences,
  formatAnswerWithCitations,
  getSession,
  listAgents,
  ensurePlatformAgentModels,
  listKnowledgeBases,
  loadMessages,
  mergeReferences,
  startChatStream,
  type ChatStreamHandle,
  type WkCollaborationTask,
  type WkMessage,
  type WkReference,
} from '@open-webui-react-native/shared/data-access/weknora';
import { ToastService } from '@open-webui-react-native/shared/utils/toast-service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard, ScrollView } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  references: Array<WkReference>;
  createdAt?: string;
  progress?: string;
  collaborationTasks?: Array<WkCollaborationTask>;
  isStreaming?: boolean;
  error?: string | null;
}

const toUiMessage = (message: WkMessage): UiMessage => ({
  id: message.id,
  role: message.role === 'assistant' ? 'assistant' : 'user',
  content: message.content,
  references: extractMessageReferences(message),
  createdAt: message.created_at,
});

const citationTitle = (reference: WkReference): string =>
  reference.knowledge_title || reference.knowledge_filename || '引用内容';

const citationContent = (reference: WkReference): string => reference.content || '（该引用没有正文）';

const stripLeadingHeading = (content: string, title?: string): string => {
  const lines = content.split(/\r?\n/);
  const cleanTitle = title?.trim();

  if (cleanTitle && lines[0]?.replace(/^#{1,6}\s*/, '').trim() === cleanTitle) {
    lines.shift();
  }

  return lines.join('\n').trim();
};

const collaborationStatusLabel = (status: string): string => {
  switch (status) {
    case 'queued':
      return '排队中';
    case 'running':
      return '运行中';
    case 'waiting':
      return '等待确认';
    case 'succeeded':
      return '已完成';
    case 'failed':
      return '失败';
    case 'interrupted':
      return '已中断';
    case 'cancelled':
      return '已取消';
    case 'cancelling':
      return '取消中';
    case 'needs_attention':
      return '需要处理';
    default:
      return status;
  }
};

export default function ChatScreen(): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  const params = useLocalSearchParams<{ id: string; isNewChat?: string; initialQuery?: string }>();
  const sessionId = Array.isArray(params.id) ? params.id[0] : params.id;
  const initialQuery = Array.isArray(params.initialQuery) ? params.initialQuery[0] : params.initialQuery;
  const queryClient = useQueryClient();

  const [messages, setMessages] = useState<Array<UiMessage>>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState('builtin-smart-reasoning');
  const [selectedKbIds, setSelectedKbIds] = useState<Array<string>>([]);
  const [draftAgentId, setDraftAgentId] = useState('builtin-smart-reasoning');
  const [draftKbIds, setDraftKbIds] = useState<Array<string>>([]);
  const [title, setTitle] = useState('');
  const [selectedCitation, setSelectedCitation] = useState<{
    title: string;
    content: string;
  } | null>(null);

  const streamHandle = useRef<ChatStreamHandle | null>(null);
  // The composer and the user bubble paint `ink`, which flips with the theme:
  // white-on-charcoal in light mode, near-black-on-near-white in dark mode.
  const onInkColor = isDarkColorScheme ? colors.darkPaper : colors.paper;
  const sendIconColor = input.trim() ? onInkColor : isDarkColorScheme ? colors.darkInkFaint2 : colors.inkFaint2;
  const citationSheetRef = useRef<BottomSheetModal>(null);
  const scopeSheetRef = useRef<BottomSheetModal>(null);
  const streamingRef = useRef(false);
  const listRef = useRef<FlatList<UiMessage>>(null);
  const mountedRef = useRef(true);
  const initialQuerySentRef = useRef(false);

  const sessionQuery = useQuery({
    queryKey: ['weknora', 'session', sessionId],
    queryFn: () => getSession(sessionId),
    enabled: Boolean(sessionId),
  });

  const messagesQuery = useQuery({
    queryKey: ['weknora', 'messages', sessionId],
    queryFn: () => loadMessages(sessionId),
    enabled: Boolean(sessionId),
  });

  const agentQuery = useQuery({
    queryKey: ['weknora', 'agents'],
    queryFn: listAgents,
    staleTime: 60_000,
  });

  const kbQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
    staleTime: 60_000,
  });

  const agents = (agentQuery.data ?? []).filter(
    (agent) => agent.id !== 'builtin-quick-answer' && agent.config.agent_mode !== 'quick-answer',
  );
  const knowledgeBases = kbQuery.data ?? [];
  const selectedAgent =
    agents.find((agent) => agent.id === selectedAgentId) ??
    agents.find((agent) => agent.id === 'builtin-smart-reasoning') ??
    agents[0];
  const effectiveAgentId = selectedAgent?.id || 'builtin-smart-reasoning';
  const isAgentUnbound = Boolean(selectedAgent && !selectedAgent.config.model_id);
  const agentLabel = selectedAgent?.name || '智能推理';
  const [isBindingAgent, setIsBindingAgent] = useState(false);

  useEffect(() => {
    let active = true;
    setIsBindingAgent(true);
    void ensurePlatformAgentModels()
      .then(() => queryClient.invalidateQueries({ queryKey: ['weknora', 'agents'] }))
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setIsBindingAgent(false);
        }
      });

    return () => {
      active = false;
    };
  }, [queryClient]);

  useEffect(() => {
    const sessionAgentId = sessionQuery.data?.last_request_state?.agent_id;

    if (sessionAgentId && sessionAgentId !== 'builtin-quick-answer') {
      setSelectedAgentId(sessionAgentId);
      setDraftAgentId(sessionAgentId);
    }
  }, [sessionQuery.data?.id]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }

    try {
      const scopes = JSON.parse(appStorageService.weknoraKbScopes.get() || '{}') as Record<string, Array<string>>;
      const scoped = Array.isArray(scopes[sessionId]) ? scopes[sessionId] : [];

      setSelectedKbIds(scoped);
      setDraftKbIds(scoped);
    } catch {
      setSelectedKbIds([]);
      setDraftKbIds([]);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!kbQuery.data) {
      return;
    }

    const valid = new Set(kbQuery.data.map((knowledgeBase) => knowledgeBase.id));

    setSelectedKbIds((current) => current.filter((id) => valid.has(id)));
    setDraftKbIds((current) => current.filter((id) => valid.has(id)));
  }, [kbQuery.data]);

  useEffect(() => {
    if (!messagesQuery.data || streamingRef.current) {
      return;
    }

    setMessages(messagesQuery.data.map(toUiMessage));
    setHasMore(messagesQuery.data.length >= 50);
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
  }, [messagesQuery.data]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      streamHandle.current?.abort();
    };
  }, []);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => setKeyboardHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const scrollToEnd = useCallback((): void => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const loadOlder = useCallback(async (): Promise<void> => {
    if (!sessionId || isLoadingOlder || !hasMore || streamingRef.current) {
      return;
    }

    const oldest = messages.find((message) => message.createdAt)?.createdAt;

    if (!oldest) {
      return;
    }

    setIsLoadingOlder(true);

    try {
      const older = await loadMessages(sessionId, 50, oldest);
      const olderUi = older.map(toUiMessage);
      const byId = new Map([...olderUi, ...messages].map((message) => [message.id, message]));

      setMessages([...byId.values()]);
      setHasMore(older.length >= 50);
    } catch (historyError) {
      Alert.alert('加载失败', historyError instanceof Error ? historyError.message : '无法加载更早的消息');
    } finally {
      setIsLoadingOlder(false);
    }
  }, [hasMore, isLoadingOlder, messages, sessionId]);

  const handleDeleteMessage = useCallback(
    (message: UiMessage): void => {
      if (!sessionId || message.id.startsWith('local-') || message.isStreaming) {
        return;
      }

      Alert.alert('删除消息', '确定删除这条消息？', [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await deleteMessage(sessionId, message.id);
                setMessages((current) => current.filter((item) => item.id !== message.id));
                await queryClient.invalidateQueries({
                  queryKey: ['weknora', 'messages', sessionId],
                });
              } catch (deleteError) {
                Alert.alert('删除失败', deleteError instanceof Error ? deleteError.message : '无法删除消息');
              }
            })();
          },
        },
      ]);
    },
    [queryClient, sessionId],
  );

  const handleSend = useCallback(
    async (override?: string): Promise<void> => {
      const query = (override ?? input).trim();

      if (!query || streamingRef.current || !sessionId) {
        return;
      }

      Keyboard.dismiss();
      setInput('');

      const stamp = Date.now();
      const userMessage: UiMessage = {
        id: `local-user-${stamp}`,
        role: 'user',
        content: query,
        references: [],
      };
      const assistantId = `local-assistant-${stamp}`;
      const assistantMessage: UiMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        references: [],
        collaborationTasks: [],
        isStreaming: true,
      };

      setMessages((current) => [...current, userMessage, assistantMessage]);
      streamingRef.current = true;
      setIsStreaming(true);
      scrollToEnd();

      const handle = startChatStream({
        sessionId,
        query,
        agentId: effectiveAgentId,
        knowledgeBaseIds: selectedKbIds,
        onState: (state) => {
          if (state.title) {
            setTitle(state.title);
          }

          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId
                ? {
                    ...message,
                    content: state.answer,
                    references: state.references,
                    progress: state.progress,
                    collaborationTasks: state.collaborationTasks,
                    isStreaming: state.status === 'streaming',
                    error: state.error,
                  }
                : message,
            ),
          );
          scrollToEnd();
        },
      });

      streamHandle.current = handle;
      const finalState = await handle.done;

      if (!mountedRef.current) {
        return;
      }

      streamingRef.current = false;
      streamHandle.current = null;
      setIsStreaming(false);

      if (finalState.status === 'complete') {
        await queryClient.invalidateQueries({ queryKey: ['weknora', 'sessions'] });
        await queryClient.invalidateQueries({ queryKey: ['weknora', 'session', sessionId] });
      }
    },
    [effectiveAgentId, input, queryClient, scrollToEnd, selectedKbIds, sessionId],
  );

  const handleStop = useCallback(async (): Promise<void> => {
    await streamHandle.current?.stop();
    streamingRef.current = false;
    setIsStreaming(false);
  }, []);

  useEffect(() => {
    if (!initialQuery || initialQuerySentRef.current || !sessionId) {
      return;
    }

    initialQuerySentRef.current = true;
    void handleSend(initialQuery);
  }, [handleSend, initialQuery, sessionId]);

  const openCitation = useCallback((reference: WkReference): void => {
    setSelectedCitation({
      title: citationTitle(reference),
      content: citationContent(reference),
    });
    requestAnimationFrame(() => citationSheetRef.current?.present());
  }, []);

  const closeCitation = useCallback((): void => {
    citationSheetRef.current?.close();
    setSelectedCitation(null);
  }, []);

  const openScope = useCallback((): void => {
    setDraftAgentId(effectiveAgentId);
    setDraftKbIds(selectedKbIds);
    requestAnimationFrame(() => scopeSheetRef.current?.present());
  }, [effectiveAgentId, selectedKbIds]);

  const applyScope = useCallback((): void => {
    setSelectedAgentId(draftAgentId);
    setSelectedKbIds(draftKbIds);

    if (sessionId) {
      try {
        const scopes = JSON.parse(appStorageService.weknoraKbScopes.get() || '{}') as Record<string, Array<string>>;
        scopes[sessionId] = draftKbIds;
        appStorageService.weknoraKbScopes.set(JSON.stringify(scopes));
      } catch {
        // Local scope persistence must not block applying the selection.
      }
    }

    scopeSheetRef.current?.close();
  }, [draftAgentId, draftKbIds, sessionId]);

  const toggleKb = useCallback((id: string): void => {
    setDraftKbIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }, []);

  const handleCopy = useCallback(async (text: string): Promise<void> => {
    await Clipboard.setStringAsync(text);
    ToastService.showSuccess('已复制');
  }, []);

  const renderMessage = ({ item }: { item: UiMessage }): ReactElement => {
    const isUser = item.role === 'user';
    const documents = mergeReferences(item.references);

    return (
      <AppPressable
        className={isUser ? 'items-end' : 'items-start'}
        key={item.id}
        onLongPress={() => handleDeleteMessage(item)}>
        <View className={isUser ? 'max-w-[82%] rounded-[16px] rounded-br-[4px] bg-ink px-14 py-10' : 'max-w-full'}>
          {isUser ? (
            <AppText className='text-[15px] leading-[24px] text-paper'>{item.content}</AppText>
          ) : (
            <AppMarkdownView isContentReady={!item.isStreaming}>
              {formatAnswerWithCitations(item.content, item.references)}
            </AppMarkdownView>
          )}

          {!isUser && item.collaborationTasks?.length ? (
            <View className='mb-8 gap-6'>
              {item.collaborationTasks.map((task) => (
                <View key={task.id} className='gap-[2px] rounded-lg bg-wash px-8 py-6'>
                  <View className='flex-row items-center justify-between'>
                    <AppText className='text-[12.5px] font-medium text-ink'>{task.display_name || task.name}</AppText>
                    <AppText className='text-[10px] text-ink-faint'>{collaborationStatusLabel(task.status)}</AppText>
                  </View>
                  {task.progress?.tool_name ? (
                    <AppText className='text-[10px] text-ink-faint'>正在调用 {task.progress.tool_name}</AppText>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          {item.isStreaming ? (
            <AppText numberOfLines={3} className='mt-8 text-[11px] text-ink-faint'>
              {formatAnswerWithCitations(item.progress || (item.content ? '' : '正在处理…'), item.references)}
            </AppText>
          ) : null}

          {item.error ? <AppText className='mt-8 text-sm text-status-danger'>{item.error}</AppText> : null}

          {documents.length > 0 ? (
            <View className='mt-10 flex-row flex-wrap gap-6'>
              {documents.map((document, index) => (
                <AppPressable
                  key={document.key}
                  className='max-w-full flex-row items-center gap-[5px] rounded-lg border border-line bg-paper px-8 py-6 active:opacity-70'
                  onPress={() => openCitation(document.references[0])}>
                  <View className='h-[14px] w-[14px] items-center justify-center rounded-[3px] bg-wash'>
                    <AppText className='text-[9px] text-ink-muted' style={{ fontVariant: ['tabular-nums'] }}>
                      {index + 1}
                    </AppText>
                  </View>
                  <AppText numberOfLines={1} className='text-[11.5px] text-ink-body'>
                    {document.title}
                  </AppText>
                </AppPressable>
              ))}
            </View>
          ) : null}

          {!isUser && item.content ? (
            <AppPressable className='mt-8 self-start active:opacity-60' onPress={() => void handleCopy(item.content)}>
              <AppText className='text-[10.5px] text-ink-faint'>复制</AppText>
            </AppPressable>
          ) : null}
        </View>
      </AppPressable>
    );
  };

  const displayTitle = title || sessionQuery.data?.title || '聊天';

  const handleGoBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();

      return;
    }

    router.replace('/chat');
  }, []);

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: ['bottom'] }}
      screenProps={{
        scrollDisabled: true,
        noOutsideSpacing: true,
        header: (
          <AppHeader
            title={
              <AppPressable className='flex-row items-center gap-4 max-w-full' onPress={openScope}>
                <View className='items-center'>
                  <AppText numberOfLines={1} className='text-[15px] font-medium text-ink'>
                    {displayTitle}
                  </AppText>
                  <AppText numberOfLines={1} className='text-[10px] text-ink-faint'>
                    {agentLabel}
                  </AppText>
                </View>
                <Icon
                  name='chevronDown'
                  width={14}
                  height={14} />
              </AppPressable>
            }
            onGoBack={handleGoBack}
            accessoryRight={<IconButton
              iconName='database'
              className='p-0'
              onPress={openScope} />}
          />
        ),
      }}>
      <View className='flex-1' style={{ paddingBottom: keyboardHeight }}>
        {messagesQuery.isLoading ? (
          <AppSpinner isFullScreen />
        ) : (
          <FlatList
            ref={listRef}
            style={{ flex: 1 }}
            data={messages}
            keyExtractor={(message) => message.id}
            renderItem={renderMessage}
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 16, gap: 14 }}
            keyboardShouldPersistTaps='handled'
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            ListHeaderComponent={
              hasMore ? (
                <AppButton
                  text={isLoadingOlder ? '加载中…' : '加载更早'}
                  variant='ghost'
                  size='sm'
                  isLoading={isLoadingOlder}
                  onPress={loadOlder}
                />
              ) : null
            }
            ListEmptyComponent={
              <View className='items-center gap-8 pt-40'>
                <AppText className='text-[15px] text-ink-muted'>问点什么吧</AppText>
                <AppText className='text-[12px] text-ink-faint'>回答会流式出现，引用可点开查看</AppText>
              </View>
            }
          />
        )}

        {isAgentUnbound ? (
          <AppText className={`px-16 py-8 text-sm ${isBindingAgent ? 'text-ink-muted' : 'text-status-danger'}`}>
            {isBindingAgent ? '正在准备平台模型…' : '平台模型暂未就绪，请稍后重试。'}
          </AppText>
        ) : null}

        <View className='flex-row items-end gap-8 border-t border-line bg-paper px-12 py-8'>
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
          {isStreaming ? (
            <AppPressable
              accessibilityLabel='停止'
              className='mb-[2px] h-[36px] w-[36px] items-center justify-center rounded-full bg-ink active:opacity-70'
              onPress={handleStop}>
              <View className='h-[10px] w-[10px] rounded-[2px] bg-paper' />
            </AppPressable>
          ) : (
            <AppPressable
              accessibilityLabel='发送'
              className={`mb-[2px] h-[36px] w-[36px] items-center justify-center rounded-full ${
                input.trim() ? 'bg-ink active:opacity-70' : 'bg-line'
              }`}
              disabled={!input.trim() || isStreaming}
              onPress={() => void handleSend()}>
              <Icon
                name='arrowUp'
                width={17}
                height={17}
                color={sendIconColor} />
            </AppPressable>
          )}
        </View>
      </View>

      <AppBottomSheet
        ref={scopeSheetRef}
        onBackdropPress={() => scopeSheetRef.current?.close()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-xs text-text-secondary'>Agent</AppText>
            <ScrollView className='max-h-[220px]'>
              {agents.map((agent) => (
                <AppPressable
                  key={agent.id}
                  className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary mb-6 active:opacity-70'
                  onPress={() => setDraftAgentId(agent.id)}>
                  <View className='flex-1'>
                    <AppText className='text-sm font-medium'>{agent.name}</AppText>
                    <AppText numberOfLines={2} className='text-[10px] text-text-secondary'>
                      {agent.description || agent.config.agent_mode || '智能体'}
                    </AppText>
                  </View>
                  <AppText className='text-brand-primary'>{draftAgentId === agent.id ? '✓' : ''}</AppText>
                </AppPressable>
              ))}
            </ScrollView>

            <AppText className='text-xs text-text-secondary'>知识库（不选 = 全部）</AppText>
            <ScrollView className='max-h-[260px]'>
              <AppPressable
                className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary mb-6 active:opacity-70'
                onPress={() => setDraftKbIds([])}>
                <AppText className='text-sm font-medium'>全部知识库</AppText>
                <AppText className='text-brand-primary'>{draftKbIds.length === 0 ? '✓' : ''}</AppText>
              </AppPressable>

              {knowledgeBases.map((knowledgeBase) => {
                const selected = draftKbIds.includes(knowledgeBase.id);

                return (
                  <AppPressable
                    key={knowledgeBase.id}
                    className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary mb-6 active:opacity-70'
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

              {!kbQuery.isLoading && knowledgeBases.length === 0 ? (
                <AppText className='text-sm text-text-secondary px-12 py-10'>工作区还没有知识库</AppText>
              ) : null}
            </ScrollView>

            <AppButton text='应用' onPress={applyScope} />
          </View>
        }
      />

      <AppBottomSheet
        ref={citationSheetRef}
        onBackdropPress={closeCitation}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>{selectedCitation?.title}</AppText>
            <ScrollView className='max-h-[360px]'>
              <AppMarkdownView>
                {stripLeadingHeading(selectedCitation?.content || '', selectedCitation?.title)}
              </AppMarkdownView>
            </ScrollView>
            <AppButton
              text='关闭'
              variant='outline'
              onPress={closeCitation} />
          </View>
        }
      />
    </ScreenWrapper>
  );
}
