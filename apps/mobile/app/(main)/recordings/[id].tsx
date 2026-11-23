import { PNoteAudioPlayer } from '@open-webui-react-native/mobile/shared/features/pnote';
import {
  recordingEngine,
  recordingStore,
  useRecording,
  recordingTitle,
  copyRecordingText,
  shareRecordingText,
} from '@open-webui-react-native/mobile/shared/features/recordings';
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
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import {
  listKnowledgeBases,
  type WkKnowledgeBase,
  type WkRecordingSummary,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const timestamp = (ms?: number): string => {
  if (!ms || ms < 0) {
    return '';
  }
  const seconds = Math.floor(ms / 1000);

  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

const duration = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.max(0, seconds % 60)).padStart(2, '0')}`;

const cloneSummary = (summary: WkRecordingSummary): WkRecordingSummary => ({
  ...summary,
  key_points: (summary.key_points ?? []).map((point) => ({ ...point })),
  decisions: summary.decisions?.map((point) => ({ ...point })),
  todos: summary.todos?.map((todo) => ({ ...todo })),
  risks: summary.risks?.map((point) => ({ ...point })),
  open_questions: summary.open_questions ? [...summary.open_questions] : undefined,
});

export default function RecordingDetailScreen(): ReactElement {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const recording = useRecording(id);
  const kbSheetRef = useRef<BottomSheetModal>(null);
  const moreSheetRef = useRef<BottomSheetModal>(null);
  const [draft, setDraft] = useState<WkRecordingSummary | null>(recording?.summary ?? null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [playerKey, setPlayerKey] = useState(0);
  const [playerPosition, setPlayerPosition] = useState(0);
  const [showPlayer, setShowPlayer] = useState(false);
  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const knowledgeBasesQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
    enabled: Boolean(recording),
    staleTime: 60_000,
  });
  const knowledgeBases = knowledgeBasesQuery.data ?? [];
  const defaultKbId = recordingStore.getDefaultKbId();
  const defaultKb = useMemo(
    () => knowledgeBases.find((kb) => kb.id === defaultKbId) ?? null,
    [defaultKbId, knowledgeBases],
  );

  useEffect(() => {
    void recordingEngine.resume();
  }, []);

  useEffect(() => {
    if (!recording?.summary) {
      return;
    }
    setDraft(cloneSummary(recording.summary));
  }, [recording?.summary]);

  const saveDraft = useCallback(async (): Promise<void> => {
    if (!recording || !draft) {
      return;
    }
    setIsSaving(true);

    try {
      await recordingEngine.updateLocal(recording.id, { title: draft.title, summary: draft });
    } finally {
      setIsSaving(false);
    }
  }, [draft, recording]);

  const retry = async (): Promise<void> => {
    if (!recording) {
      return;
    }

    try {
      await recordingEngine.retry(recording.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '重试失败');
    }
  };

  const share = async (includeTranscript: boolean): Promise<void> => {
    if (!recording) {
      return;
    }

    try {
      await shareRecordingText(recording, { includeTranscript });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '分享失败');
    }
  };

  const copy = async (includeTranscript: boolean): Promise<void> => {
    if (!recording) {
      return;
    }

    try {
      await copyRecordingText(recording, { includeTranscript });
      setMessage('已复制纪要');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '复制失败');
    }
  };

  const saveToKb = async (kb: WkKnowledgeBase): Promise<void> => {
    if (!recording) {
      return;
    }

    try {
      setIsSaving(true);
      await recordingEngine.save(recording.id, kb.id);
      recordingStore.setDefaultKbId(kb.id);
      kbSheetRef.current?.close();
      setMessage(`已保存到「${kb.name}」`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setIsSaving(false);
    }
  };

  const seekTo = (ms?: number): void => {
    if (!ms || !recording) {
      return;
    }
    setPlayerPosition(Math.max(0, Math.floor(ms / 1000)));
    setPlayerKey((value) => value + 1);
    setShowPlayer(true);
  };

  const remove = (): void => {
    if (!recording) {
      return;
    }

    Alert.alert('删除录音', '默认删除本地音频和草稿。删除后无法恢复；知识库里已保存的文档不会被删除。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await recordingEngine.delete(recording.id, true);
            router.back();
          })();
        },
      },
    ]);
  };

  if (!recording) {
    return (
      <ScreenWrapper>
        <AppHeader
          title='录音详情'
          onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/recording'))}
        />
        <View className='px-16 py-20'>
          <AppText className='text-sm text-text-secondary'>这条录音不在本机。</AppText>
        </View>
      </ScreenWrapper>
    );
  }

  const summary = draft ?? recording.summary;
  const playerEntry = {
    key: recording.id,
    deviceAddress: recording.deviceId ?? 'local',
    fileName: recording.title,
    path: recording.audioUri.replace(/^file:\/\//, ''),
    bytes: recording.audioBytes ?? 0,
    durationSeconds: recording.durationSeconds,
    updatedAt: recording.updatedAt,
  };

  return (
    <ScreenWrapper safeAreaProps={{ edges: [] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <AppHeader
          title='录音详情'
          onGoBack={() => (router.canGoBack() ? router.back() : router.replace('/recording'))}
          accessoryRight={
            summary ? (
              <AppPressable className='px-8 py-4' onPress={() => kbSheetRef.current?.present()}>
                <AppText className='text-sm text-brand-primary'>存知识库</AppText>
              </AppPressable>
            ) : undefined
          }
        />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 12 }}>
          <AppText className='text-xs text-text-secondary-strong'>
            {new Date(recording.createdAt).toLocaleString('zh-CN')} · {duration(recording.durationSeconds)}
          </AppText>

          {summary ? (
            <AppTextInput
              value={summary.title}
              onChangeText={(value) => setDraft((current) => (current ? { ...current, title: value } : current))}
              onEndEditing={() => void saveDraft()}
              placeholder='标题'
              className='bg-transparent px-0 py-0'
              textClassName='text-h3 font-medium'
            />
          ) : (
            <AppText className='text-h3 font-medium'>{recordingTitle(recording.title)}</AppText>
          )}

          {recording.status === 'failed' ? (
            <View className='rounded-2xl bg-status-danger/10 px-16 py-12 gap-8'>
              <AppText className='text-sm text-status-danger'>{recording.error?.message || '整理失败'}</AppText>
              <AppButton
                text='重试整理'
                size='sm'
                variant='outline'
                onPress={() => void retry()} />
            </View>
          ) : !summary ? (
            <View className='flex-row items-center gap-8 rounded-2xl bg-background-secondary px-16 py-14'>
              <AppSpinner size='small' />
              <View className='gap-2'>
                <AppText className='text-sm font-medium'>正在整理录音…</AppText>
                <AppText className='text-xs text-text-secondary'>录音已保存在本机，整理失败也不会丢。</AppText>
              </View>
            </View>
          ) : null}

          {summary ? (
            <React.Fragment>
              <AppTextInput
                value={summary.tldr}
                onChangeText={(value) => setDraft((current) => (current ? { ...current, tldr: value } : current))}
                onEndEditing={() => void saveDraft()}
                multiline
                placeholder='一句话总结'
                textClassName='text-sm'
              />

              {(summary.key_points?.length ?? 0) > 0 ? (
                <Section title='要点'>
                  {(summary.key_points ?? []).map((point, index) => (
                    <View key={`${index}-${point.text}`} className='gap-4'>
                      <AppTextInput
                        value={point.text}
                        multiline
                        onChangeText={(value) =>
                          setDraft((current) => {
                            if (!current) {
                              return current;
                            }
                            const next = cloneSummary(current);
                            next.key_points[index] = { ...next.key_points[index], text: value };

                            return next;
                          })
                        }
                        onEndEditing={() => void saveDraft()}
                        textClassName='text-sm'
                      />
                      {point.start_ms ? (
                        <AppPressable className='self-start px-4 py-2' onPress={() => seekTo(point.start_ms)}>
                          <AppText className='text-[12px] text-brand-primary-text'>
                            {timestamp(point.start_ms)} · 回到原音
                          </AppText>
                        </AppPressable>
                      ) : null}
                    </View>
                  ))}
                </Section>
              ) : null}

              {summary.decisions?.length ? (
                <Section title='决定'>
                  {summary.decisions.map((point, index) => (
                    <EditablePoint
                      key={`decision-${index}`}
                      point={point}
                      onText={(value) =>
                        setDraft((current) => {
                          if (!current) {
                            return current;
                          }
                          const next = cloneSummary(current);
                          next.decisions = next.decisions ?? [];
                          next.decisions[index] = { ...next.decisions[index], text: value };

                          return next;
                        })
                      }
                      onBlur={() => void saveDraft()}
                      onSeek={() => seekTo(point.start_ms)}
                    />
                  ))}
                </Section>
              ) : null}

              {summary.todos?.length ? (
                <Section title='待办'>
                  {summary.todos.map((todo, index) => (
                    <View key={`todo-${index}`} className='gap-4'>
                      <AppTextInput
                        value={todo.task}
                        multiline
                        onChangeText={(value) =>
                          setDraft((current) => {
                            if (!current) {
                              return current;
                            }
                            const next = cloneSummary(current);
                            next.todos = next.todos ?? [];
                            next.todos[index] = { ...next.todos[index], task: value };

                            return next;
                          })
                        }
                        onEndEditing={() => void saveDraft()}
                        textClassName='text-sm'
                      />
                      <AppText className='text-xs text-text-secondary'>
                        {[todo.owner ? `负责人：${todo.owner}` : '', todo.due ? `截止：${todo.due}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </AppText>
                      {todo.start_ms ? (
                        <AppPressable className='self-start px-4 py-2' onPress={() => seekTo(todo.start_ms)}>
                          <AppText className='text-[12px] text-brand-primary-text'>
                            {timestamp(todo.start_ms)} · 回到原音
                          </AppText>
                        </AppPressable>
                      ) : null}
                    </View>
                  ))}
                </Section>
              ) : null}

              {summary.risks?.length ? (
                <Section title='风险/疑问'>
                  {summary.risks.map((point, index) => (
                    <EditablePoint
                      key={`risk-${index}`}
                      point={point}
                      onText={(value) =>
                        setDraft((current) => {
                          if (!current) {
                            return current;
                          }
                          const next = cloneSummary(current);
                          next.risks = next.risks ?? [];
                          next.risks[index] = { ...next.risks[index], text: value };

                          return next;
                        })
                      }
                      onBlur={() => void saveDraft()}
                      onSeek={() => seekTo(point.start_ms)}
                    />
                  ))}
                </Section>
              ) : null}

              {summary.open_questions?.length ? (
                <Section title='开放问题'>
                  {summary.open_questions.map((question, index) => (
                    <AppText key={`question-${index}`} className='text-sm'>
                      · {question}
                    </AppText>
                  ))}
                </Section>
              ) : null}
            </React.Fragment>
          ) : null}

          {showPlayer ? (
            <PNoteAudioPlayer
              key={`${playerEntry.key}-${playerKey}`}
              entry={playerEntry}
              paused={false}
              initialPositionSeconds={playerPosition}
              onClose={() => setShowPlayer(false)}
            />
          ) : null}

          {summary ? (
            <View className='flex-row gap-8 pt-4'>
              <AppButton
                text='分享纪要'
                className='flex-[1.4]'
                onPress={() => void share(false)} />
              <AppButton
                text='更多'
                variant='outline'
                onPress={() => moreSheetRef.current?.present()} />
            </View>
          ) : null}

          {recording.transcript ? (
            <View className='border-t border-background-tertiary pt-8'>
              <AppPressable
                className='flex-row items-center justify-between py-8 active:opacity-60'
                onPress={() => setShowTranscript((value) => !value)}>
                <AppText className='text-[14px] text-text-primary'>逐字稿</AppText>
                <Icon name={showTranscript ? 'chevronDown' : 'chevronRight'} className='size-16 color-text-tertiary' />
              </AppPressable>
              {showTranscript ? (
                <View className='gap-8'>
                  {recording.transcript.segments.length > 0 ? (
                    recording.transcript.segments.map((segment, index) => (
                      <AppPressable
                        key={`segment-${index}`}
                        className='flex-row gap-8 py-4 active:opacity-70'
                        onPress={() => seekTo(segment.start_ms)}>
                        <AppText className='w-44 text-xs text-brand-primary'>{timestamp(segment.start_ms)}</AppText>
                        <AppText className='flex-1 text-sm'>{segment.text}</AppText>
                      </AppPressable>
                    ))
                  ) : (
                    <AppText className='text-sm'>{recording.transcript.text}</AppText>
                  )}
                  <AppPressable className='self-start px-4 py-4 active:opacity-60' onPress={() => void copy(true)}>
                    <AppText className='text-[12px] text-brand-primary-text'>复制逐字稿</AppText>
                  </AppPressable>
                </View>
              ) : null}
            </View>
          ) : null}

          {message ? <AppText className='text-sm text-brand-primary'>{message}</AppText> : null}
          {isSaving ? <AppText className='text-xs text-text-secondary'>保存中…</AppText> : null}
          {recording.exports.length > 0 ? (
            <AppText className='text-xs text-text-secondary-strong'>已存知识库 · {recording.exports.length} 个</AppText>
          ) : null}
        </ScrollView>

        <AppBottomSheet
          ref={kbSheetRef}
          onBackdropPress={() => kbSheetRef.current?.close()}
          content={
            <View className='gap-12 pb-8'>
              <AppText className='text-md-sm sm:text-md font-medium'>保存到知识库</AppText>
              <AppText className='text-xs text-text-secondary'>
                {defaultKb ? `默认：${defaultKb.name}` : '选择一次后会记住'}
              </AppText>
              {knowledgeBases.map((kb) => (
                <AppPressable
                  key={kb.id}
                  className='flex-row items-center justify-between rounded-xl bg-background-secondary px-12 py-10 active:opacity-70'
                  onPress={() => void saveToKb(kb)}>
                  <AppText className='text-sm'>{kb.name}</AppText>
                  {kb.id === defaultKbId ? <AppText className='text-xs text-brand-primary'>默认</AppText> : null}
                </AppPressable>
              ))}
              <AppButton
                text='取消'
                variant='outline'
                onPress={() => kbSheetRef.current?.close()} />
            </View>
          }
        />

        <AppBottomSheet
          ref={moreSheetRef}
          onBackdropPress={() => moreSheetRef.current?.close()}
          content={
            <View className='gap-8 pb-8'>
              <AppText className='text-md-sm sm:text-md font-medium'>更多</AppText>
              {summary ? (
                <AppPressable
                  className='rounded-xl bg-background-secondary px-12 py-12 active:opacity-60'
                  onPress={() => {
                    moreSheetRef.current?.close();
                    void copy(false);
                  }}>
                  <AppText className='text-sm'>复制纪要</AppText>
                </AppPressable>
              ) : null}
              {recording.transcript ? (
                <AppPressable
                  className='rounded-xl bg-background-secondary px-12 py-12 active:opacity-60'
                  onPress={() => {
                    moreSheetRef.current?.close();
                    void share(true);
                  }}>
                  <AppText className='text-sm'>分享含逐字稿</AppText>
                </AppPressable>
              ) : null}
              <AppPressable
                className='rounded-xl bg-background-secondary px-12 py-12 active:opacity-60'
                onPress={() => {
                  moreSheetRef.current?.close();
                  remove();
                }}>
                <AppText className='text-sm text-status-danger'>删除这条录音</AppText>
              </AppPressable>
            </View>
          }
        />
      </View>
    </ScreenWrapper>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): ReactElement {
  return (
    <View className='rounded-2xl border border-background-tertiary bg-background-primary px-16 py-12 gap-8'>
      <AppText className='text-[12px] text-text-secondary-strong'>{title}</AppText>
      {children}
    </View>
  );
}

function EditablePoint({
  point,
  onText,
  onBlur,
  onSeek,
}: {
  point: { text: string; start_ms?: number };
  onText: (value: string) => void;
  onBlur: () => void;
  onSeek: () => void;
}): ReactElement {
  return (
    <View className='gap-4'>
      <AppTextInput
        value={point.text}
        multiline
        onChangeText={onText}
        onEndEditing={onBlur}
        textClassName='text-sm' />
      {point.start_ms ? (
        <AppPressable className='self-start px-4 py-2' onPress={onSeek}>
          <AppText className='text-xs text-brand-primary'>{timestamp(point.start_ms)} · 回到原音</AppText>
        </AppPressable>
      ) : null}
    </View>
  );
}
