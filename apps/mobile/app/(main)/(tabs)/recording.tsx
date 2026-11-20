import {
  documentNameForCard,
  formatDuration,
  formatFileSize,
  formatGain,
  isAsrConfigured,
  pnoteAudioCache,
  pnoteSession,
  PNoteAudioPlayer,
  usePNoteSession,
  type PNoteAudioCacheEntry,
  type PNoteFile,
  type PNoteGain,
} from '@open-webui-react-native/mobile/shared/features/pnote';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  Icon,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import {
  listDocuments,
  listKnowledgeBases,
  uploadDocumentFile,
  type WkKnowledgeBase,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, RefreshControl, ScrollView } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

type FileStatus = {
  state: 'queued' | 'transferring' | 'uploading' | 'done' | 'error';
  progress: number;
  message?: string;
};

const parseStatusLabel = (status: string): string => {
  switch (status) {
    case 'pending':
      return '排队中';
    case 'processing':
      return '转写中';
    case 'finalizing':
      return '收尾中';
    case 'completed':
      return '已完成';
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
};

const formatBattery = (battery: number | null): string => {
  if (battery === null) {
    return '—';
  }

  return battery === 110 ? '充电中' : `${battery}%`;
};

const formatCapacity = (capacity: { residueSpace: number; totalSpace: number } | null): string => {
  if (!capacity) {
    return '—';
  }

  const megabytes = capacity.residueSpace / 1024;

  return megabytes >= 1024 ? `${(megabytes / 1024).toFixed(1)} GB 可用` : `${Math.round(megabytes)} MB 可用`;
};

const asrKnowledgeBases = (items: Array<WkKnowledgeBase>): Array<WkKnowledgeBase> =>
  items.filter((item) => isAsrConfigured(item.asr_config));

const GAIN_OPTIONS: Array<{ value: PNoteGain; label: string }> = [
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
];

export default function RecordingScreen(): ReactElement {
  const session = usePNoteSession();
  const queryClient = useQueryClient();
  const kbSheetRef = useRef<BottomSheetModal>(null);
  const focusedRef = useRef(false);
  const mountedRef = useRef(true);
  const [targetKbId, setTargetKbId] = useState(() => appStorageService.pnoteTargetKbId.get() ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Record<string, FileStatus>>({});
  const [isImporting, setIsImporting] = useState(false);
  const [summary, setSummary] = useState('');
  const [cachedEntries, setCachedEntries] = useState<Array<PNoteAudioCacheEntry>>([]);
  const [activeEntry, setActiveEntry] = useState<PNoteAudioCacheEntry | null>(null);
  const [playerPaused, setPlayerPaused] = useState(false);
  const [playerInstance, setPlayerInstance] = useState(0);

  const knowledgeBasesQuery = useQuery({
    queryKey: ['weknora', 'knowledge-bases'],
    queryFn: listKnowledgeBases,
    staleTime: 60_000,
  });
  const knowledgeBases = knowledgeBasesQuery.data ?? [];
  const availableKbs = useMemo(() => asrKnowledgeBases(knowledgeBases), [knowledgeBases]);
  const targetKb = availableKbs.find((item) => item.id === targetKbId) ?? null;

  const documentsQuery = useQuery({
    queryKey: ['weknora', 'documents', targetKbId],
    queryFn: () => listDocuments(targetKbId, 1, 30),
    enabled: Boolean(targetKb),
    refetchInterval: 5000,
  });

  const recentImports = useMemo(
    () =>
      (documentsQuery.data?.items ?? [])
        .filter((item) => /^录音卡-/.test(item.file_name ?? item.title ?? ''))
        .slice(0, 3),
    [documentsQuery.data],
  );

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (availableKbs.length === 0) {
      return;
    }

    if (!availableKbs.some((item) => item.id === targetKbId)) {
      const next = availableKbs[0]?.id ?? '';
      setTargetKbId(next);
      appStorageService.pnoteTargetKbId.set(next || null);
    }
  }, [availableKbs, targetKbId]);

  useEffect(() => {
    setSelected((current) => new Set([...current].filter((name) => session.files.some((file) => file.name === name))));
  }, [session.files]);

  const refreshCache = useCallback((): void => {
    pnoteAudioCache.prune();
    setCachedEntries(pnoteAudioCache.list());
  }, []);

  useEffect(() => {
    refreshCache();
  }, [refreshCache, session.device?.address]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      const release = pnoteSession.acquire({ autoConnect: true });
      refreshCache();

      return () => {
        focusedRef.current = false;
        setPlayerPaused(true);
        release();
      };
    }, [refreshCache]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      const active = status === 'active';
      pnoteSession.setForeground(active);

      if (!active) {
        setPlayerPaused(true);
      }

      if (active && focusedRef.current) {
        const phase = pnoteSession.getSnapshot().phase;

        if (phase === 'idle' || phase === 'error') {
          void pnoteSession.autoConnect();
        }
      }
    });

    return () => subscription.remove();
  }, []);

  const selectTargetKb = (id: string): void => {
    setTargetKbId(id);
    appStorageService.pnoteTargetKbId.set(id);
    kbSheetRef.current?.close();
    void queryClient.invalidateQueries({ queryKey: ['weknora', 'documents', id] });
  };

  const openKbSheet = (): void => {
    requestAnimationFrame(() => kbSheetRef.current?.present());
  };

  const refreshDocuments = (): void => {
    if (targetKbId) {
      void queryClient.invalidateQueries({ queryKey: ['weknora', 'documents', targetKbId] });
    }
  };

  const setFileStatus = (name: string, status: FileStatus): void => {
    setStatuses((current) => ({ ...current, [name]: status }));
  };

  const toggleFile = (fileName: string): void => {
    if (isImporting) {
      return;
    }

    setSelected((current) => {
      const next = new Set(current);

      if (next.has(fileName)) {
        next.delete(fileName);
      } else {
        next.add(fileName);
      }

      return next;
    });
  };

  const importSelected = async (): Promise<void> => {
    if (!targetKb || isImporting) {
      return;
    }

    const items = session.files.filter((file) => selected.has(file.name));

    if (items.length === 0) {
      setSummary('先选择要导入的录音。');

      return;
    }

    setSummary('');
    setIsImporting(true);
    let completed = 0;
    let failed = false;

    for (const file of items) {
      if (!mountedRef.current) {
        return;
      }

      try {
        setFileStatus(file.name, { state: 'queued', progress: 0 });
        const cached = await pnoteAudioCache.ensure(file, pnoteSession, {
          onProgress: (progress) => {
            const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
            setFileStatus(progress.name, { state: 'transferring', progress: ratio });
          },
        });

        if (!mountedRef.current) {
          return;
        }

        setFileStatus(file.name, { state: 'uploading', progress: 1 });
        await uploadDocumentFile(targetKb.id, {
          uri: pnoteAudioCache.toFileUri(cached.path),
          name: documentNameForCard(file.name),
          mimeType: 'audio/ogg',
        });
        setFileStatus(file.name, { state: 'done', progress: 1 });
        completed += 1;
        refreshCache();
      } catch (error) {
        failed = true;

        if (mountedRef.current) {
          setFileStatus(file.name, {
            state: 'error',
            progress: 0,
            message: error instanceof Error ? error.message : '导入失败',
          });
        }
        break;
      }
    }

    if (!mountedRef.current) {
      return;
    }

    setIsImporting(false);
    refreshDocuments();

    if (!failed) {
      setSummary(`已导入 ${completed} 条录音到「${targetKb.name}」，服务端正在转写。`);
      setSelected(new Set());
    }
  };

  const cancelTransfer = (): void => {
    const name = session.transfer?.name;
    pnoteSession.cancelTransfer();
    setIsImporting(false);
    setSummary('已取消传输。');

    if (name) {
      setFileStatus(name, { state: 'error', progress: 0, message: '已取消传输' });
    }
  };

  const deleteSelected = (): void => {
    const names = session.files.filter((file) => selected.has(file.name)).map((file) => file.name);

    if (names.length === 0) {
      return;
    }

    Alert.alert('删除录音卡文件', `确定从录音卡删除选中的 ${names.length} 条录音？删除后无法恢复。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const success = await pnoteSession.deleteFiles(names);

            if (!success) {
              setSummary('删除失败，录音卡文件仍保留。');

              return;
            }

            setSelected(new Set());
            setStatuses((current) => {
              const next = { ...current };
              names.forEach((name) => delete next[name]);

              return next;
            });
            setSummary(`已删除 ${names.length} 条录音卡文件。`);
          })();
        },
      },
    ]);
  };

  const clearCard = (): void => {
    Alert.alert('清空录音卡', '确定删除录音卡里的全部录音？只删除录音卡文件，不会删除知识库文档和本地试听缓存。', [
      { text: '取消', style: 'cancel' },
      {
        text: '清空',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const success = await pnoteSession.clearFiles();
            setSummary(success ? '录音卡文件已清空。' : '清空失败，请重试。');

            if (success) {
              setSelected(new Set());
              setStatuses({});
            }
          })();
        },
      },
    ]);
  };

  const clearCache = (): void => {
    Alert.alert('清理本地缓存', '只删除手机里的试听缓存，不会删除录音卡文件和知识库文档。', [
      { text: '取消', style: 'cancel' },
      {
        text: '清理',
        style: 'destructive',
        onPress: () => {
          setPlayerPaused(true);
          setActiveEntry(null);
          pnoteAudioCache.clear();
          refreshCache();
          setSummary('本地试听缓存已清理。');
        },
      },
    ]);
  };

  const playFile = async (file: PNoteFile): Promise<void> => {
    const deviceAddress = session.device?.address;
    const cached = deviceAddress
      ? pnoteAudioCache.find(deviceAddress, file.name)
      : pnoteAudioCache.findByFileName(file.name);

    if (cached) {
      setPlayerPaused(false);
      setPlayerInstance((value) => value + 1);
      setActiveEntry(cached);

      return;
    }

    if (!deviceAddress) {
      setSummary('连接录音卡后才能试听这条录音。');

      return;
    }

    try {
      setSummary('');
      const entry = await pnoteAudioCache.ensure(file, pnoteSession, {
        onProgress: (progress) => {
          const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
          setFileStatus(progress.name, { state: 'transferring', progress: ratio });
        },
      });
      setStatuses((current) => {
        const next = { ...current };
        delete next[file.name];

        return next;
      });
      refreshCache();
      setPlayerPaused(false);
      setPlayerInstance((value) => value + 1);
      setActiveEntry(entry);
    } catch (error) {
      setFileStatus(file.name, {
        state: 'error',
        progress: 0,
        message: error instanceof Error ? error.message : '试听准备失败',
      });
      setSummary(error instanceof Error ? error.message : '试听准备失败');
    }
  };

  const playCached = (entry: PNoteAudioCacheEntry): void => {
    setPlayerPaused(false);
    setPlayerInstance((value) => value + 1);
    setActiveEntry(entry);
  };

  const startRecording = (): void => {
    setPlayerPaused(true);
    pnoteSession.startRecording();
  };

  const onRefresh = (): void => {
    void knowledgeBasesQuery.refetch();
    pnoteSession.refreshFiles();
    void documentsQuery.refetch();
    refreshCache();
  };

  const connectionStatus = (): string => {
    if (session.phase === 'scanning') {
      return '正在扫描…';
    }

    if (session.phase === 'connecting') {
      return '连接中…';
    }

    if (session.phase === 'listing') {
      return '读取文件…';
    }

    return '已连接';
  };

  const canRecord = Boolean(session.device) && session.phase === 'connected';
  const isRecording = session.recordingState === 'recording';
  const isPaused = session.recordingState === 'paused';
  const isSaving = session.recordingState === 'saving';

  return (
    <ScreenWrapper safeAreaProps={{ edges: [] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <AppHeader
          title='录音'
          accessoryRight={
            <AppPressable className='px-8 py-4 active:opacity-70' onPress={openKbSheet}>
              <AppText className='text-sm text-brand-primary'>知识库</AppText>
            </AppPressable>
          }
        />

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 12 }}
          refreshControl={<RefreshControl refreshing={session.phase === 'listing'} onRefresh={onRefresh} />}>
          {!session.available ? (
            <View className='rounded-2xl bg-status-danger/10 px-12 py-10'>
              <AppText className='text-sm text-status-danger'>
                当前安装包不包含录音卡模块，请安装 Android 正式包。
              </AppText>
            </View>
          ) : null}

          {session.error ? (
            <View className='rounded-2xl bg-status-danger/10 px-12 py-10'>
              <AppText className='text-sm text-status-danger'>{session.error}</AppText>
            </View>
          ) : null}

          {session.notice ? <AppText className='text-sm text-text-secondary'>{session.notice}</AppText> : null}

          <View className='rounded-2xl bg-background-secondary px-16 py-16 gap-10'>
            <View className='flex-row items-center justify-between gap-8'>
              <View className='gap-2'>
                <AppText testID='recording-device-name' className='text-md-sm sm:text-md font-medium'>
                  {session.device?.name || '录音卡'}
                </AppText>
                <AppText className='text-xs text-text-secondary'>
                  {session.device?.address || '打开此页会自动连接上次使用的录音卡'}
                </AppText>
              </View>
              <AppText className='text-xs text-brand-primary'>
                {session.device ? connectionStatus() : session.phase === 'scanning' ? '扫描中' : '未连接'}
              </AppText>
            </View>

            {session.phase === 'scanning' || session.phase === 'connecting' ? (
              <View className='items-center gap-8 py-8'>
                <AppSpinner />
                <AppText className='text-sm text-text-secondary'>
                  {session.phase === 'connecting' ? '正在连接录音卡…' : '正在扫描附近的录音卡…'}
                </AppText>
                <AppButton
                  text={session.phase === 'connecting' ? '取消连接' : '停止扫描'}
                  size='sm'
                  variant='outline'
                  onPress={() => pnoteSession.disconnect()}
                />
              </View>
            ) : null}

            {session.device ? (
              <View className='gap-12'>
                <View className='flex-row gap-16'>
                  <View className='flex-1'>
                    <AppText className='text-xs text-text-secondary'>电量</AppText>
                    <AppText className='text-sm font-medium'>{formatBattery(session.battery)}</AppText>
                  </View>
                  <View className='flex-1'>
                    <AppText className='text-xs text-text-secondary'>存储</AppText>
                    <AppText className='text-sm font-medium'>{formatCapacity(session.capacity)}</AppText>
                  </View>
                  <View className='flex-row gap-8 items-center'>
                    <AppButton
                      text='刷新文件'
                      size='sm'
                      variant='outline'
                      disabled={isImporting || session.phase === 'listing'}
                      onPress={() => pnoteSession.refreshFiles()}
                    />
                    <AppButton
                      text='断开'
                      size='sm'
                      variant='outline'
                      disabled={isImporting || isRecording || isPaused || isSaving}
                      onPress={() => pnoteSession.disconnect()}
                    />
                  </View>
                </View>

                <View className='flex-row gap-16'>
                  <View className='flex-1'>
                    <AppText className='text-xs text-text-secondary'>SN</AppText>
                    <AppText className='text-xs font-medium' numberOfLines={1}>
                      {session.sn || '—'}
                    </AppText>
                  </View>
                  <View className='flex-1'>
                    <AppText className='text-xs text-text-secondary'>固件</AppText>
                    <AppText className='text-xs font-medium' numberOfLines={1}>
                      {session.deviceVersion || '—'}
                    </AppText>
                  </View>
                  <View className='flex-1'>
                    <AppText className='text-xs text-text-secondary'>灵敏度</AppText>
                    <AppText className='text-xs font-medium'>{formatGain(session.gain)}</AppText>
                  </View>
                </View>

                <View className='flex-row items-center gap-8'>
                  <AppText className='text-xs text-text-secondary'>录音灵敏度</AppText>
                  {GAIN_OPTIONS.map((option) => (
                    <AppPressable
                      key={option.value}
                      className={
                        session.gain === option.value
                          ? 'rounded-full bg-brand-primary px-10 py-4'
                          : 'rounded-full bg-background-primary px-10 py-4'
                      }
                      disabled={session.gainSaving || isRecording || isPaused || isSaving}
                      onPress={() => pnoteSession.setGain(option.value)}>
                      <AppText
                        className={
                          session.gain === option.value
                            ? 'text-xs text-background-primary'
                            : 'text-xs text-text-primary'
                        }>
                        {option.label}
                      </AppText>
                    </AppPressable>
                  ))}
                  {session.gainSaving ? <AppSpinner size='small' /> : null}
                </View>
              </View>
            ) : null}

            {!session.device && session.phase !== 'scanning' && session.phase !== 'connecting' ? (
              <View className='gap-8'>
                {session.phase === 'permission-required' ? (
                  <AppButton text='授予蓝牙权限' onPress={() => void pnoteSession.autoConnect()} />
                ) : (
                  <AppButton
                    text='扫描录音卡'
                    variant='outline'
                    onPress={() => void pnoteSession.startScan(false)} />
                )}

                {session.devices.length > 0 ? (
                  <View className='gap-6'>
                    {session.devices.map((device) => (
                      <AppPressable
                        key={device.address}
                        className='flex-row items-center justify-between rounded-xl bg-background-primary px-12 py-10 active:opacity-70'
                        onPress={() => pnoteSession.connect(device)}>
                        <View>
                          <AppText className='text-sm font-medium'>{device.name}</AppText>
                          <AppText className='text-xs text-text-secondary'>{device.address}</AppText>
                        </View>
                        <AppText className='text-sm text-brand-primary'>连接</AppText>
                      </AppPressable>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          <View className='items-center rounded-2xl bg-background-secondary px-16 py-20 gap-8'>
            <AppText className='text-sm text-text-secondary'>
              {isSaving ? '正在保存录音…' : isRecording ? '正在录音' : isPaused ? '录音已暂停' : '准备录音'}
            </AppText>
            <AppText className='text-h1 font-medium'>{formatDuration(session.recordingSeconds)}</AppText>

            {isSaving ? (
              <AppSpinner />
            ) : (
              <View className='items-center gap-12'>
                {!isRecording && !isPaused ? (
                  <AppPressable
                    className='h-64 w-64 items-center justify-center rounded-full bg-text-primary active:opacity-80'
                    disabled={!canRecord}
                    onPress={startRecording}
                    testID='recording-start'>
                    <Icon name='microphone' className='size-32 color-background-primary' />
                  </AppPressable>
                ) : null}

                {isRecording || isPaused ? (
                  <View className='flex-row gap-12'>
                    <AppButton
                      text={isRecording ? '暂停' : '继续'}
                      variant='outline'
                      onPress={() => (isRecording ? pnoteSession.pauseRecording() : pnoteSession.continueRecording())}
                    />
                    <AppButton
                      testID='recording-stop'
                      text='停止并保存'
                      onPress={() => void pnoteSession.stopRecording()}
                    />
                  </View>
                ) : null}

                {!isRecording && !isPaused ? (
                  <AppText className='text-xs text-text-secondary'>
                    {canRecord ? '也可以直接按录音卡上的录音键' : '连接录音卡后即可开始录音'}
                  </AppText>
                ) : null}
              </View>
            )}
          </View>

          <View className='rounded-2xl bg-background-secondary px-16 py-14 gap-8'>
            <View className='flex-row items-center justify-between gap-8'>
              <AppText className='text-sm font-medium'>导入到</AppText>
              <AppPressable onPress={openKbSheet} className='px-4 py-4 active:opacity-70'>
                <AppText className='text-sm text-brand-primary'>更换</AppText>
              </AppPressable>
            </View>
            <AppText className='text-sm'>{targetKb ? targetKb.name : '还没有启用语音识别的知识库'}</AppText>
            <AppText className='text-xs text-text-secondary'>
              {targetKb ? '录音会上传到这个知识库并自动转写。' : '请先到知识库开启 ASR，录音才能入库。'}
            </AppText>
            {!targetKb ? (
              <AppButton
                text='去知识库开启 ASR'
                size='sm'
                variant='outline'
                onPress={() => router.navigate('/knowledge')}
              />
            ) : null}
          </View>

          {activeEntry ? (
            <PNoteAudioPlayer
              key={`${activeEntry.key}-${playerInstance}`}
              entry={activeEntry}
              paused={playerPaused}
              onClose={() => {
                setPlayerPaused(true);
                setActiveEntry(null);
              }}
            />
          ) : null}

          {cachedEntries.length > 0 ? (
            <View className='rounded-2xl bg-background-secondary px-16 py-14 gap-8'>
              <View className='flex-row items-center justify-between gap-8'>
                <AppText className='text-sm font-medium'>本地试听缓存 · {cachedEntries.length} 条</AppText>
                <AppPressable className='px-4 py-4 active:opacity-70' onPress={clearCache}>
                  <AppText className='text-xs text-status-danger'>清理</AppText>
                </AppPressable>
              </View>
              {cachedEntries.map((entry) => (
                <View
                  key={entry.key}
                  className='flex-row items-center gap-8 rounded-xl bg-background-primary px-12 py-8'>
                  <View className='flex-1 gap-2'>
                    <AppText className='text-sm' numberOfLines={1}>
                      {entry.fileName}
                    </AppText>
                    <AppText className='text-xs text-text-secondary'>
                      {formatDuration(entry.durationSeconds)} · {entry.deviceAddress}
                    </AppText>
                  </View>
                  <AppButton
                    text='试听'
                    size='xs'
                    variant='outline'
                    onPress={() => playCached(entry)} />
                </View>
              ))}
            </View>
          ) : null}

          {session.device && session.phase === 'connected' && session.files.length === 0 ? (
            <AppText className='text-xs text-text-tertiary'>录音卡里还没有录音文件，可以按录音键开始录音。</AppText>
          ) : null}

          {session.files.length > 0 ? (
            <View testID='recording-file-list' className='rounded-2xl bg-background-secondary px-16 py-14 gap-8'>
              <View className='flex-row items-center justify-between'>
                <AppText className='text-sm font-medium'>待入库录音 · {session.files.length} 条</AppText>
                <View className='flex-row items-center gap-8'>
                  <AppPressable
                    className='px-4 py-4 active:opacity-70'
                    disabled={isImporting}
                    onPress={() => setSelected(new Set(session.files.map((file) => file.name)))}>
                    <AppText className='text-xs text-brand-primary'>全选</AppText>
                  </AppPressable>
                  <AppPressable
                    className='px-4 py-4 active:opacity-70'
                    disabled={isImporting || session.phase === 'listing'}
                    onPress={clearCard}>
                    <AppText className='text-xs text-status-danger'>清空</AppText>
                  </AppPressable>
                </View>
              </View>

              <View className='gap-6'>
                {session.files.map((file: PNoteFile) => {
                  const status = statuses[file.name];
                  const isSelected = selected.has(file.name);
                  const isCached = cachedEntries.some(
                    (entry) => entry.fileName === file.name && entry.deviceAddress === session.device?.address,
                  );

                  return (
                    <View
                      key={file.name}
                      className='flex-row items-start gap-8 rounded-xl bg-background-primary px-12 py-10'>
                      <AppPressable
                        className='flex-1 active:opacity-70'
                        testID={`recording-file-${file.name}`}
                        disabled={isImporting}
                        onPress={() => toggleFile(file.name)}>
                        <View className='flex-row items-start gap-8'>
                          <AppText className='w-20 text-sm text-brand-primary'>{isSelected ? '✓' : '○'}</AppText>
                          <View className='flex-1 gap-2'>
                            <AppText className='text-sm font-medium' numberOfLines={1}>
                              {file.name}
                            </AppText>
                            <AppText className='text-xs text-text-secondary'>
                              {formatFileSize(file.size)} · {formatDuration(file.time)}
                              {isCached ? ' · 已缓存' : ''}
                            </AppText>

                            {status ? (
                              <View className='gap-4 pt-4'>
                                {status.state === 'transferring' ? (
                                  <View className='h-4 overflow-hidden rounded-full bg-background-tertiary'>
                                    <View
                                      className='h-4 rounded-full bg-brand-primary'
                                      style={{ width: `${Math.round(status.progress * 100)}%` }}
                                    />
                                  </View>
                                ) : null}
                                <AppText
                                  className={
                                    status.state === 'error'
                                      ? 'text-xs text-status-danger'
                                      : 'text-xs text-text-secondary'
                                  }>
                                  {status.state === 'queued' && '等待传输'}
                                  {status.state === 'transferring' && `传输中 ${Math.round(status.progress * 100)}%`}
                                  {status.state === 'uploading' && '上传中…'}
                                  {status.state === 'done' && '已上传，等待服务端解析'}
                                  {status.state === 'error' && (status.message || '导入失败')}
                                </AppText>
                              </View>
                            ) : null}
                          </View>
                        </View>
                      </AppPressable>

                      <AppButton
                        testID={`recording-file-play-${file.name}`}
                        text='试听'
                        size='xs'
                        variant='outline'
                        disabled={isImporting || status?.state === 'transferring' || status?.state === 'uploading'}
                        onPress={() => void playFile(file)}
                      />
                    </View>
                  );
                })}
              </View>

              {isImporting ? (
                session.transfer ? (
                  <AppButton
                    text='取消传输'
                    variant='outline'
                    onPress={cancelTransfer} />
                ) : (
                  <AppText className='text-xs text-text-secondary'>正在上传，请稍候…</AppText>
                )
              ) : (
                <View className='gap-6'>
                  <AppButton
                    key={`import-${selected.size}-${targetKb?.id ?? 'none'}`}
                    text={`导入并入库${selected.size > 0 ? `（${selected.size}）` : ''}`}
                    disabled={!targetKb || selected.size === 0}
                    onPress={() => void importSelected()}
                  />
                  <AppPressable
                    className='self-center px-8 py-4 active:opacity-70'
                    disabled={selected.size === 0}
                    onPress={deleteSelected}>
                    <AppText
                      className={selected.size > 0 ? 'text-xs text-status-danger' : 'text-xs text-text-tertiary'}>
                      删除选中录音卡文件
                    </AppText>
                  </AppPressable>
                </View>
              )}
            </View>
          ) : null}

          {summary ? <AppText className='text-sm text-brand-primary'>{summary}</AppText> : null}

          {recentImports.length > 0 ? (
            <View className='rounded-2xl bg-background-secondary px-16 py-14 gap-8'>
              <View className='flex-row items-center justify-between'>
                <AppText className='text-sm font-medium'>最近导入</AppText>
                <AppPressable className='px-4 py-4 active:opacity-70' onPress={refreshDocuments}>
                  <AppText className='text-xs text-brand-primary'>刷新</AppText>
                </AppPressable>
              </View>
              {recentImports.map((item) => (
                <View key={item.id} className='flex-row items-center justify-between gap-8'>
                  <View className='flex-1'>
                    <AppText className='text-sm' numberOfLines={1}>
                      {item.file_name || item.title}
                    </AppText>
                    {item.error_message ? (
                      <AppText className='text-xs text-status-danger' numberOfLines={2}>
                        {item.error_message}
                      </AppText>
                    ) : null}
                  </View>
                  <AppText
                    className={
                      item.parse_status === 'failed' ? 'text-xs text-status-danger' : 'text-xs text-text-secondary'
                    }>
                    {parseStatusLabel(item.parse_status)}
                  </AppText>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </View>

      <AppBottomSheet
        ref={kbSheetRef}
        onBackdropPress={() => kbSheetRef.current?.close()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>录音导入目标</AppText>
            <AppText className='text-sm text-text-secondary'>只有启用语音识别的知识库才能接收录音卡文件。</AppText>
            {availableKbs.length === 0 ? (
              <View className='rounded-xl bg-status-warning/10 px-12 py-10'>
                <AppText className='text-sm text-status-warning'>
                  还没有启用 ASR 的知识库，请先在知识库设置中开启。
                </AppText>
                <AppButton
                  text='去知识库'
                  size='sm'
                  variant='outline'
                  onPress={() => {
                    kbSheetRef.current?.close();
                    router.navigate('/knowledge');
                  }}
                />
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 340 }} nestedScrollEnabled>
                <View className='gap-6'>
                  {availableKbs.map((item) => (
                    <AppPressable
                      key={item.id}
                      className='flex-row items-center justify-between rounded-xl bg-background-secondary px-12 py-10 active:opacity-70'
                      onPress={() => selectTargetKb(item.id)}>
                      <View className='flex-1'>
                        <AppText className='text-sm font-medium'>{item.name}</AppText>
                        <AppText className='text-xs text-text-secondary'>ASR 已启用</AppText>
                      </View>
                      {item.id === targetKbId ? <AppText className='text-sm text-brand-primary'>当前</AppText> : null}
                    </AppPressable>
                  ))}
                </View>
              </ScrollView>
            )}
            <AppButton
              text='关闭'
              variant='outline'
              onPress={() => kbSheetRef.current?.close()} />
          </View>
        }
      />
    </ScreenWrapper>
  );
}
