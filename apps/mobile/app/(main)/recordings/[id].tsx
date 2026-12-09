import { pnoteAudioCache } from '@open-webui-react-native/mobile/shared/features/pnote';
import {
  copyRecordingText,
  recordingEngine,
  recordingStore,
  recordingTitle,
  RecordingReader,
  RecordingTransportBar,
  renderRecordingShareText,
  shareRecordingText,
  SummaryEditor,
  useRecording,
  useRecordingTransport,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import {
  createRecordingShare,
  getRecordingShare,
  listKnowledgeBases,
  recordingShareUrl,
  revokeRecordingShare,
  type WkKnowledgeBase,
  type WkRecordingShare,
  type WkRecordingSummary,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const MONTH_DAY = (value: string): string => {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
};

// Hermes' Intl is partial: toLocaleDateString('zh-CN') falls back to M/D/YYYY
// on some devices, so the expiry date is formatted by hand.
const linkErrorMessage = (error: unknown, fallback: string): string => {
  const raw = error instanceof Error ? error.message : '';

  if (/fetch failed|Network request failed|UnknownHost|timeout|ECONN/i.test(raw)) {
    return '网络不可用，稍后再试';
  }

  return raw || fallback;
};

const shortDate = (value: string): string => {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const pad = (part: number): string => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const durationLong = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);

  return minutes > 0 ? `${minutes} 分 ${total % 60} 秒` : `${total} 秒`;
};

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
  const insets = useSafeAreaInsets();
  const kbSheetRef = useRef<BottomSheetModal>(null);
  const moreSheetRef = useRef<BottomSheetModal>(null);
  const editSheetRef = useRef<BottomSheetModal>(null);
  const [draft, setDraft] = useState<WkRecordingSummary | null>(recording?.summary ?? null);
  const [kbChoice, setKbChoice] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  // The server owns the link: it is idempotent per recording, so the page never
  // keeps a local copy that could go stale after a revoke on another device.
  const [shareLink, setShareLink] = useState<WkRecordingShare | null>(null);
  const [shareHint, setShareHint] = useState('');
  const [isLinking, setIsLinking] = useState(false);

  const audioUri = recording ? pnoteAudioCache.toFileUri(recording.audioUri.replace(/^file:\/\//u, '')) : undefined;
  const transport = useRecordingTransport(audioUri, recording?.durationSeconds ?? 0);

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

  const recordingId = recording?.id;

  useEffect(() => {
    if (!recordingId) {
      return;
    }

    let cancelled = false;
    getRecordingShare(recordingId)
      .then((link) => {
        if (!cancelled) {
          setShareLink(link);
        }
      })
      .catch(() => {
        // Offline, or a server that predates share links: no link state, and the
        // page still offers the text share.
      });

    return () => {
      cancelled = true;
    };
  }, [recordingId]);

  useEffect(() => {
    if (recording?.summary) {
      setDraft(cloneSummary(recording.summary));
    }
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

  // The link carries summary + transcript: the point of the URL is handing the
  // recording to an external agent, which needs the verbatim detail to draft a
  // contract or write a plan.
  //
  // These run while the "更多" sheet is still open and never dismiss it first:
  // dismissing that sheet and then firing a request wedged input on HyperOS 2 /
  // Android 16 (about one time in three — process healthy, JS ticking, every
  // later tap swallowed). Feedback therefore lands in `shareHint`, inside the
  // sheet, not in a message behind it.
  const createLink = async (): Promise<void> => {
    if (!recording) {
      return;
    }

    setIsLinking(true);
    setShareHint('');

    try {
      const created = await createRecordingShare({
        recordingId: recording.id,
        title: recording.summary?.title || recording.title,
        markdown: renderRecordingShareText(recording, { includeTranscript: true }),
      });
      setShareLink(created);
      setShareHint('链接已生成，复制后发给对方');
    } catch (error) {
      setShareHint(linkErrorMessage(error, '生成链接失败'));
    } finally {
      setIsLinking(false);
    }
  };

  const copyLink = async (): Promise<void> => {
    if (!shareLink) {
      return;
    }

    try {
      await Clipboard.setStringAsync(recordingShareUrl(shareLink));
      setShareHint('链接已复制');
    } catch (error) {
      setShareHint(linkErrorMessage(error, '复制失败'));
    }
  };

  const revokeLink = async (): Promise<void> => {
    if (!shareLink) {
      return;
    }

    setIsLinking(true);
    setShareHint('');

    try {
      await revokeRecordingShare(shareLink.id);
      setShareLink(null);
      setShareHint('链接已失效，别人再打开会看到 404');
    } catch (error) {
      setShareHint(linkErrorMessage(error, '撤销失败'));
    } finally {
      setIsLinking(false);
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

  const openKbSheet = (): void => {
    setKbChoice(defaultKbId ?? knowledgeBases[0]?.id ?? null);
    kbSheetRef.current?.present();
  };

  const seekTo = (ms?: number): void => {
    if (ms === undefined || !recording) {
      return;
    }

    transport.seekTo(ms / 1000);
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

  const goBack = (): void => {
    if (router.canGoBack()) {
      router.back();

      return;
    }

    router.replace('/recording');
  };

  if (!recording) {
    return (
      <ScreenWrapper safeAreaProps={{ edges: ['bottom'] }}>
        <AppHeader title='录音详情' onGoBack={goBack} />
        <View className='px-20 py-20'>
          <AppText className='text-sm text-ink-muted'>这条录音不在本机。</AppText>
        </View>
      </ScreenWrapper>
    );
  }

  const summary = draft ?? recording.summary;

  return (
    <ScreenWrapper safeAreaProps={{ edges: ['bottom'] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1 bg-paper'>
        <AppHeader
          title='录音详情'
          onGoBack={goBack}
          accessoryRight={
            summary ? (
              <AppPressable className='px-8 py-4 active:opacity-60' onPress={openKbSheet}>
                <AppText className='text-[13px] text-brand-primary-text'>存知识库</AppText>
              </AppPressable>
            ) : undefined
          }
        />

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }}>
          <View className='flex-row items-center gap-6 pt-[2px] pb-10'>
            <AppText className='text-[12px] text-ink-muted' style={{ fontVariant: ['tabular-nums'] }}>
              {MONTH_DAY(recording.createdAt)}
            </AppText>
            <View className='h-[3px] w-[3px] rounded-full bg-ink-faint-2' />
            <AppText className='text-[12px] text-ink-muted' style={{ fontVariant: ['tabular-nums'] }}>
              {durationLong(recording.durationSeconds)}
            </AppText>
            <View className='h-[3px] w-[3px] rounded-full bg-ink-faint-2' />
            <AppText className='text-[12px] text-ink-muted'>{recording.source === 'card' ? '录音卡' : '上传'}</AppText>
          </View>

          <AppPressable
            className='active:opacity-70'
            disabled={!summary}
            onPress={() => editSheetRef.current?.present()}>
            <AppText className='text-[26px] font-semibold text-ink' style={{ lineHeight: 34, letterSpacing: -0.3 }}>
              {summary?.title || recordingTitle(recording.title)}
            </AppText>
          </AppPressable>

          {summary?.tldr ? (
            <AppText className='mt-[3px] text-[16px] text-ink-body' style={{ lineHeight: 28 }}>
              {summary.tldr}
            </AppText>
          ) : null}

          {recording.status === 'failed' ? (
            <View className='mt-16 rounded-xl bg-wash px-16 py-12'>
              <AppText className='text-[13px] leading-[21px] text-status-danger'>
                {recording.error?.message || '整理失败，音频仍保存在本机。'}
              </AppText>
              <AppPressable
                className='mt-8 self-start rounded-full border border-line px-14 py-6 active:opacity-60'
                onPress={() => void retry()}>
                <AppText className='text-[12px] text-ink'>重试整理</AppText>
              </AppPressable>
            </View>
          ) : !summary ? (
            <View className='mt-16 flex-row items-center gap-10 rounded-xl bg-wash px-16 py-14'>
              <AppSpinner size='small' />
              <View className='gap-[2px]'>
                <AppText className='text-[13px] font-medium text-ink'>正在整理录音…</AppText>
                <AppText className='text-[11.5px] text-ink-muted'>录音已保存在本机，整理失败也不会丢。</AppText>
              </View>
            </View>
          ) : null}

          {summary ? (
            <RecordingReader
              summary={summary}
              transcript={recording.transcript}
              durationSeconds={recording.durationSeconds}
              currentTime={transport.currentTime}
              playing={transport.playing}
              todoChecks={recording.todoChecks}
              onSeek={seekTo}
              onToggleTodo={(key, checked) => recordingEngine.setTodoChecked(recording.id, key, checked)}
            />
          ) : null}

          {summary ? (
            <View className='mt-24 flex-row gap-8'>
              <AppButton
                text='分享纪要'
                className='flex-[1.4]'
                onPress={() => void share(false)} />
              <AppButton
                testID='recording-more'
                text='更多'
                variant='outline'
                onPress={() => {
                  setShareHint('');
                  moreSheetRef.current?.present();

                  // The link state is server-owned (read count, revoke from
                  // another device), so refresh it on every open.
                  if (recording) {
                    getRecordingShare(recording.id)
                      .then(setShareLink)
                      .catch(() => undefined);
                  }
                }}
              />
            </View>
          ) : null}

          {message ? <AppText className='mt-12 text-[12px] text-brand-primary-text'>{message}</AppText> : null}
          {isSaving ? <AppText className='mt-4 text-[11px] text-ink-faint'>保存中…</AppText> : null}
          {recording.exports.length > 0 ? (
            <AppText className='mt-8 text-[11px] text-ink-faint'>已存知识库 · {recording.exports.length} 个</AppText>
          ) : null}
        </ScrollView>

        <RecordingTransportBar transport={transport} />

        <AppBottomSheet
          ref={kbSheetRef}
          onBackdropPress={() => kbSheetRef.current?.close()}
          content={
            <View className='gap-8 pb-8'>
              <AppText className='text-[15px] font-semibold text-ink'>保存到知识库</AppText>
              <AppText className='text-[11.5px] text-ink-muted'>
                {defaultKb ? `默认：${defaultKb.name}` : '保存后可被问答检索'}
              </AppText>
              {knowledgeBases.map((kb) => {
                const selected = kb.id === kbChoice;

                return (
                  <AppPressable
                    key={kb.id}
                    className={`mb-8 flex-row items-center justify-between rounded-xl bg-wash px-12 py-12 active:opacity-70 ${
                      selected ? 'border-[1.5px] border-ink' : ''
                    }`}
                    onPress={() => setKbChoice(kb.id)}>
                    <View className='flex-1'>
                      <AppText className='text-[14px] text-ink'>{kb.name}</AppText>
                      <AppText className='mt-[2px] text-[10.5px] text-ink-muted'>
                        {kb.knowledge_count ?? 0} 篇{kb.description ? ` · ${kb.description}` : ''}
                      </AppText>
                    </View>
                    {selected ? <AppText className='text-[12px] text-ink'>✓</AppText> : null}
                  </AppPressable>
                );
              })}
              <AppPressable
                className={`mb-8 mt-4 w-full items-center rounded-xl py-12 ${
                  kbChoice ? 'bg-ink active:opacity-80' : 'bg-line'
                }`}
                disabled={!kbChoice}
                onPress={() => {
                  const kb = knowledgeBases.find((item) => item.id === kbChoice);

                  if (kb) {
                    void saveToKb(kb);
                  }
                }}>
                <AppText className='text-[14px] font-medium text-paper'>保存</AppText>
              </AppPressable>
              <AppPressable
                className='w-full items-center rounded-xl border border-line py-[11px] active:opacity-60'
                onPress={() => kbSheetRef.current?.close()}>
                <AppText className='text-[13.5px] text-ink-body'>取消</AppText>
              </AppPressable>
            </View>
          }
        />

        <AppBottomSheet
          ref={moreSheetRef}
          onBackdropPress={() => moreSheetRef.current?.close()}
          content={
            <View className='gap-8 pb-8'>
              <AppText className='text-[15px] font-semibold text-ink'>更多</AppText>
              {summary ? (
                <React.Fragment>
                  <AppPressable
                    className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                    onPress={() => {
                      moreSheetRef.current?.close();
                      setTimeout(() => editSheetRef.current?.present(), 220);
                    }}>
                    <AppText className='text-[14px] text-ink'>编辑纪要</AppText>
                  </AppPressable>
                  <AppPressable
                    className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                    onPress={() => {
                      moreSheetRef.current?.close();
                      void copy(false);
                    }}>
                    <AppText className='text-[14px] text-ink'>复制纪要</AppText>
                  </AppPressable>
                </React.Fragment>
              ) : null}
              {summary || recording.transcript ? (
                <React.Fragment>
                  {shareLink ? (
                    <React.Fragment>
                      <View className='rounded-xl bg-wash px-12 py-12'>
                        <AppText className='text-[14px] text-ink'>分享链接已开启</AppText>
                        <AppText className='mt-[2px] text-[11px] text-ink-muted'>
                          {shortDate(shareLink.expires_at)} 到期 · 已被读取 {shareLink.access_count} 次
                        </AppText>
                      </View>
                      <AppPressable
                        testID='recording-share-copy'
                        disabled={isLinking}
                        className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                        onPress={() => void copyLink()}>
                        <AppText className='text-[14px] text-ink'>复制链接</AppText>
                      </AppPressable>
                      <AppPressable
                        testID='recording-share-revoke'
                        disabled={isLinking}
                        className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                        onPress={() => void revokeLink()}>
                        <AppText className='text-[14px] text-status-danger'>停止分享</AppText>
                      </AppPressable>
                    </React.Fragment>
                  ) : (
                    <AppPressable
                      testID='recording-share-create'
                      disabled={isLinking}
                      className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                      onPress={() => void createLink()}>
                      <AppText className='text-[14px] text-ink'>{isLinking ? '正在生成链接…' : '分享链接'}</AppText>
                      <AppText className='mt-[2px] text-[11px] text-ink-muted'>
                        含纪要+逐字稿 · 任何人凭链接可读 · 7 天后自动失效
                      </AppText>
                    </AppPressable>
                  )}
                  {shareHint ? (
                    <AppText className='px-12 text-[11px] text-brand-primary-text'>{shareHint}</AppText>
                  ) : null}
                </React.Fragment>
              ) : null}
              {recording.transcript ? (
                <AppPressable
                  className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                  onPress={() => {
                    moreSheetRef.current?.close();
                    void share(true);
                  }}>
                  <AppText className='text-[14px] text-ink'>分享含逐字稿</AppText>
                </AppPressable>
              ) : null}
              <AppPressable
                className='rounded-xl bg-wash px-12 py-12 active:opacity-60'
                onPress={() => {
                  moreSheetRef.current?.close();
                  remove();
                }}>
                <AppText className='text-[14px] text-status-danger'>删除这条录音</AppText>
              </AppPressable>
            </View>
          }
        />

        <AppBottomSheet
          ref={editSheetRef}
          snapPoints={['92%']}
          isScrollable
          onBackdropPress={() => editSheetRef.current?.close()}
          content={
            draft ? (
              <SummaryEditor
                summary={draft}
                onChange={setDraft}
                bottomInset={insets.bottom}
                onDone={() => {
                  void saveDraft();
                  editSheetRef.current?.close();
                }}
              />
            ) : null
          }
        />
      </View>
    </ScreenWrapper>
  );
}
