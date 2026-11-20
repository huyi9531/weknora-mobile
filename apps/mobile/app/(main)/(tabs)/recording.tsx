import {
  formatDuration,
  formatFileSize,
  formatGain,
  pnote,
  pnoteAudioCache,
  pnoteSession,
  PNoteAudioPlayer,
  usePNoteSession,
  type PNoteAudioCacheEntry,
  type PNoteFile,
  type PNoteGain,
} from '@open-webui-react-native/mobile/shared/features/pnote';
import {
  clearRecordingNotificationBadge,
  ensureRecordingNotificationPermission,
  recordingEngine,
  recordingStore,
  useRecordings,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppButton,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  Icon,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { getAccessToken, getBaseUrl } from '@open-webui-react-native/shared/data-access/weknora';
import { router, useFocusEffect } from 'expo-router';
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, RefreshControl, ScrollView } from 'react-native';

type FileStatus = {
  state: 'queued' | 'transferring' | 'uploading' | 'done' | 'error';
  progress: number;
  message?: string;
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

const GAIN_OPTIONS: Array<{ value: PNoteGain; label: string }> = [
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
];

export default function RecordingScreen(): ReactElement {
  const session = usePNoteSession();
  const localRecordings = useRecordings();
  const focusedRef = useRef(false);
  const mountedRef = useRef(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Record<string, FileStatus>>({});
  const [isImporting, setIsImporting] = useState(false);
  const [summary, setSummary] = useState('');
  const [cachedEntries, setCachedEntries] = useState<Array<PNoteAudioCacheEntry>>([]);
  const [activeEntry, setActiveEntry] = useState<PNoteAudioCacheEntry | null>(null);
  const [playerPaused, setPlayerPaused] = useState(false);
  const [playerInstance, setPlayerInstance] = useState(0);
  const manualStopRef = useRef(false);
  const previousRecordingState = useRef(session.recordingState);
  const autoIngestedFile = useRef<string | null>(null);

  useEffect(() => {
    void recordingEngine.resume();
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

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
      void ensureRecordingNotificationPermission().catch(() => false);
      void clearRecordingNotificationBadge();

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

  const syncSelected = async (): Promise<void> => {
    if (isImporting) {
      return;
    }

    const items = session.files.filter((file) => selected.has(file.name));

    if (items.length === 0) {
      setSummary('先选择要整理的录音。');

      return;
    }

    setSummary('');
    setIsImporting(true);
    let completed = 0;

    for (const file of items) {
      if (!mountedRef.current) {
        return;
      }

      try {
        await ingestCardFile(file);
        completed += 1;
      } catch (error) {
        if (mountedRef.current) {
          setSummary(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
        }
        break;
      }
    }

    if (!mountedRef.current) {
      return;
    }

    setIsImporting(false);

    if (completed > 0) {
      setSelected(new Set());
      setSummary(`已同步 ${completed} 条录音，正在自动整理。`);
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

  const waitForNewCardFile = async (before: Set<string>): Promise<PNoteFile | null> => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const snapshot = pnoteSession.getSnapshot();
      const file = snapshot.files.find((item) => !before.has(item.name));

      if (file) {
        return file;
      }

      pnoteSession.refreshFiles();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    return null;
  };

  const waitForNamedCardFile = async (name: string): Promise<PNoteFile | null> => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const file = pnoteSession.getSnapshot().files.find((item) => item.name === name);

      if (file) {
        return file;
      }

      pnoteSession.refreshFiles();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    return null;
  };

  const ingestCardFile = async (file: PNoteFile): Promise<void> => {
    const deviceAddress = pnoteSession.getSnapshot().device?.address;

    if (recordingStore.findByCardFile(deviceAddress, file.name)) {
      return;
    }

    setFileStatus(file.name, { state: 'queued', progress: 0 });
    const cached = await pnoteAudioCache.ensure(file, pnoteSession, {
      onProgress: (progress) => {
        const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
        setFileStatus(progress.name, { state: 'transferring', progress: ratio });
      },
    });

    const local = recordingEngine.ingestFromCard({
      audioUri: pnoteAudioCache.toFileUri(cached.path),
      audioBytes: cached.bytes,
      durationSeconds: file.time,
      deviceId: deviceAddress,
      cardFileName: file.name,
    });
    setFileStatus(file.name, { state: 'done', progress: 1 });
    refreshCache();
    pnote.startRecordingSync(local.id, getBaseUrl(), getAccessToken() ?? '');
    pnoteSession.setBackgroundSync(true);
    void recordingEngine.startProcessing(local.id).catch(() => {
      // The local card and error state already exist; the detail page offers
      // retry and the audio is never discarded. The native service keeps
      // polling only when the server accepted the recording; on upload
      // failure it stops after its missing-row grace period.
    });
  };

  const stopAndIngest = async (): Promise<void> => {
    const before = new Set(pnoteSession.getSnapshot().files.map((file) => file.name));
    manualStopRef.current = true;
    pnote.startRecordingSync('', '', '');
    pnoteSession.setBackgroundSync(true);
    await pnoteSession.stopRecording();
    const file = await waitForNewCardFile(before);

    if (!file) {
      pnote.stopRecordingSync();
      pnoteSession.setBackgroundSync(false);
      manualStopRef.current = false;
      setSummary('录音已停止，但录音卡文件还没同步。请稍后刷新文件。');

      return;
    }

    try {
      await ingestCardFile(file);
      setSummary('录音已保存，正在自动整理。可以锁屏离开。');
    } catch (error) {
      setSummary(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
    } finally {
      manualStopRef.current = false;
    }
  };

  useEffect(() => {
    const previous = previousRecordingState.current;
    previousRecordingState.current = session.recordingState;

    if (session.recordingState !== 'idle' || previous === 'idle') {
      return;
    }

    if (manualStopRef.current) {
      return;
    }

    const fileName = session.recordingFileName;

    if (!fileName || autoIngestedFile.current === fileName) {
      return;
    }

    autoIngestedFile.current = fileName;
    pnote.startRecordingSync('', '', '');
    pnoteSession.setBackgroundSync(true);

    void (async () => {
      try {
        const file = await waitForNamedCardFile(fileName);

        if (!file) {
          pnote.stopRecordingSync();
          pnoteSession.setBackgroundSync(false);
          setSummary('录音已停止，但录音卡文件还没同步。请稍后刷新文件。');

          return;
        }

        await ingestCardFile(file);
        setSummary('录音已保存，正在自动整理。');
      } catch (error) {
        setSummary(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
      }
    })();
  }, [session.recordingFileName, session.recordingState]);

  const startRecording = (): void => {
    setPlayerPaused(true);
    pnoteSession.startRecording();
  };

  const onRefresh = (): void => {
    pnoteSession.refreshFiles();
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
        <AppHeader title='录音' />

        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 12 }}
          refreshControl={<RefreshControl refreshing={session.phase === 'listing'} onRefresh={onRefresh} />}>
          <View testID='recording-recent' className='rounded-2xl bg-background-secondary px-16 py-14 gap-8'>
            <View className='flex-row items-center justify-between gap-8'>
              <AppText className='text-sm font-medium'>最近录音</AppText>
              {localRecordings.length > 0 ? (
                <AppText className='text-xs text-text-secondary'>{localRecordings.length} 条</AppText>
              ) : null}
            </View>
            {localRecordings.length === 0 ? (
              <AppText className='text-xs text-text-secondary'>录完后会自动出现在这里，并开始整理。</AppText>
            ) : (
              localRecordings.slice(0, 5).map((item) => (
                <AppPressable
                  key={item.id}
                  testID={`recording-recent-${item.id}`}
                  className='flex-row items-center gap-8 rounded-xl bg-background-primary px-12 py-10 active:opacity-70'
                  onPress={() => router.push({ pathname: '/recordings/[id]', params: { id: item.id } })}>
                  <View className='flex-1 gap-2'>
                    <AppText className='text-sm font-medium' numberOfLines={1}>
                      {item.title}
                    </AppText>
                    <AppText className='text-xs text-text-secondary' numberOfLines={1}>
                      {new Date(item.createdAt).toLocaleString('zh-CN')} · {formatDuration(item.durationSeconds)}
                      {item.tldr ? ` · ${item.tldr}` : ''}
                    </AppText>
                  </View>
                  <AppText
                    className={
                      item.status === 'failed'
                        ? 'text-xs text-status-danger'
                        : item.status === 'ready' || item.status === 'archived'
                          ? 'text-xs text-brand-primary'
                          : 'text-xs text-text-secondary'
                    }>
                    {item.status === 'failed'
                      ? '整理失败'
                      : item.status === 'ready' || item.status === 'archived'
                        ? '可以看'
                        : '正在整理'}
                  </AppText>
                </AppPressable>
              ))
            )}
          </View>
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
                      onPress={() => void stopAndIngest()} />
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
                <AppText className='text-sm font-medium'>录音卡文件 · {session.files.length} 条</AppText>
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
                    key={`sync-${selected.size}`}
                    text={`同步并整理${selected.size > 0 ? `（${selected.size}）` : ''}`}
                    disabled={selected.size === 0}
                    onPress={() => void syncSelected()}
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
        </ScrollView>
      </View>
    </ScreenWrapper>
  );
}
