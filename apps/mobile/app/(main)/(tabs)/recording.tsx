import {
  DeviceChip,
  DeviceSheet,
  pnote,
  pnoteAudioCache,
  pnoteSession,
  usePNoteSession,
  waitForCardFile,
  type CardSyncStatus,
  type PNoteAudioCacheEntry,
  type PNoteFile,
} from '@open-webui-react-native/mobile/shared/features/pnote';
import {
  cardSyncDisplay,
  clearRecordingNotificationBadge,
  ensureRecordingNotificationPermission,
  PendingRecordingRow,
  RecentRecordingRow,
  RecordDock,
  recordingEngine,
  recordingStore,
  useRecordings,
  type CardSyncPhase,
  type RecordDockState,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppBottomSheet, AppPressable, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { getAccessToken, getBaseUrl } from '@open-webui-react-native/shared/data-access/weknora';
import { ToastService } from '@open-webui-react-native/shared/utils/toast-service';
import { router, useFocusEffect } from 'expo-router';
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const deviceAddressOf = (session: ReturnType<typeof usePNoteSession>): string | undefined => session.device?.address;

export default function RecordingScreen(): ReactElement {
  const session = usePNoteSession();
  const localRecordings = useRecordings();
  const deviceSheetRef = useRef<BottomSheetModal>(null);
  const [fileStatuses, setFileStatuses] = useState<Record<string, CardSyncStatus>>({});
  const [ingestingFile, setIngestingFile] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [activeEntry, setActiveEntry] = useState<PNoteAudioCacheEntry | null>(null);
  const [playerPaused, setPlayerPaused] = useState(false);
  const [playerInstance, setPlayerInstance] = useState(0);
  const [cardSync, setCardSync] = useState<{ phase: CardSyncPhase; progress: number } | null>(null);
  const manualStopRef = useRef(false);
  const previousRecordingState = useRef(session.recordingState);
  // Card files that already existed when the recording started. The card's
  // stop event does not always carry a file name (physical key recording), so
  // the new file is identified by "not seen before", exactly like the in-app
  // stop path.
  // Card file names are `noteYYYYMMDD-HHMMSS.opus`, so the lexicographic max is
  // the newest file. Remember it when recording starts; anything strictly
  // greater afterwards is the file this recording just produced. Matching on
  // "not imported yet" alone picks stale card entries and stalls at 0 bytes.
  const newestCardFileAtStart = useRef<string>('');
  const autoIngestPending = useRef(false);
  const sawRecording = useRef(false);
  const finalizedBefore = useRef<string | null>(null);

  useEffect(() => {
    void recordingEngine.resume();
  }, []);

  useEffect(() => {
    pnoteAudioCache.prune();
  }, [session.device?.address]);

  useFocusEffect(
    useCallback(() => {
      pnoteAudioCache.prune();
      void ensureRecordingNotificationPermission().catch(() => false);
      void clearRecordingNotificationBadge();

      return () => {
        setPlayerPaused(true);
        setActiveEntry(null);
      };
    }, []),
  );

  const setFileStatus = (name: string, status: CardSyncStatus): void => {
    setFileStatuses((current) => ({ ...current, [name]: status }));
  };

  const openDeviceSheet = (): void => {
    deviceSheetRef.current?.present();
  };

  const closeDeviceSheet = (): void => {
    setPlayerPaused(true);
    setActiveEntry(null);
    deviceSheetRef.current?.close();
  };

  const handleSheetDismiss = (): void => {
    setPlayerPaused(true);
    setActiveEntry(null);
  };

  const scanDevice = (): void => {
    if (session.phase === 'permission-required') {
      void pnoteSession.autoConnect();

      return;
    }

    void pnoteSession.startScan(false);
  };

  const ingestCardFile = async (file: PNoteFile): Promise<void> => {
    const deviceAddress = pnoteSession.getSnapshot().device?.address;

    if (recordingStore.findByCardFile(deviceAddress, file.name)) {
      setCardSync(null);

      return;
    }

    setFileStatus(file.name, { state: 'queued', progress: 0 });
    setCardSync({ phase: 'transferring', progress: 0 });

    try {
      const cached = await pnoteAudioCache.ensure(file, pnoteSession, {
        onProgress: (progress) => {
          const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
          setFileStatus(progress.name, { state: 'transferring', progress: ratio });
          setCardSync({ phase: 'transferring', progress: ratio });
        },
      });

      // The card recording only becomes a local row once the audio is on the
      // phone; the placeholder row covers the transfer before this point.
      const local = recordingEngine.ingestFromCard({
        audioUri: pnoteAudioCache.toFileUri(cached.path),
        audioBytes: cached.bytes,
        durationSeconds: file.time,
        deviceId: deviceAddress,
        cardFileName: file.name,
      });
      setFileStatus(file.name, { state: 'done', progress: 1 });
      pnote.startRecordingSync(local.id, getBaseUrl(), getAccessToken() ?? '');
      pnoteSession.setBackgroundSync(true);
      void recordingEngine.startProcessing(local.id).catch(() => {
        // The local card and error state already exist; the detail page offers
        // retry and the audio is never discarded. The native service keeps
        // polling only when the server accepted the recording; on upload
        // failure it stops after its missing-row grace period.
      });
      pnoteSession.setBackgroundSync(false);
    } finally {
      setCardSync(null);
    }
  };

  // The card names the file it finished (cmd:5 record_file_state=0). Waiting for
  // that name is the only reliable way to know which recording just stopped;
  // picking by list order or by "not imported yet" grabbed stale card entries.
  const waitForFinalizedFile = async (
    since: string | null,
    fallbackMatches: (file: PNoteFile) => boolean,
  ): Promise<PNoteFile | null> => {
    const deadline = Date.now() + 30_000;

    while (Date.now() < deadline) {
      const snapshot = pnoteSession.getSnapshot();
      const name = snapshot.finalizedFileName;

      if (name && name !== since) {
        const file = snapshot.files.find((item) => item.name === name);

        if (file) {
          return file;
        }
      }

      // Do not touch the card while waiting for it to name the file: every list
      // refresh makes the chip flicker (the link is being re-established) and a
      // churning session is what stalls the following transfer at 0 bytes.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }

    // Firmware that never reports a finalized name: keep the old rule as a last
    // resort so those cards still sync at all.
    if (since !== null) {
      return null;
    }

    return waitForCardFile(pnoteSession, { matches: fallbackMatches });
  };

  const syncStoppedRecording = async (matches: (file: PNoteFile) => boolean): Promise<void> => {
    try {
      const file = await waitForFinalizedFile(finalizedBefore.current, matches);

      if (!file) {
        pnote.stopRecordingSync();
        pnoteSession.setBackgroundSync(false);
        ToastService.showError('录音已停止，但录音卡还没返回文件。可在设备页手动同步。');

        return;
      }

      await ingestCardFile(file);
    } catch (error) {
      ToastService.showError(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
    } finally {
      setCardSync(null);
    }
  };

  const syncPendingFile = async (file: PNoteFile): Promise<void> => {
    if (ingestingFile) {
      return;
    }

    setIngestingFile(file.name);

    try {
      await ingestCardFile(file);
    } catch (error) {
      ToastService.showError(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
    } finally {
      setIngestingFile(null);
    }
  };

  const stopAndIngest = async (): Promise<void> => {
    manualStopRef.current = true;
    finalizedBefore.current = pnoteSession.getSnapshot().finalizedFileName;
    setCardSync({ phase: 'waiting', progress: 0 });
    pnote.startRecordingSync('', '', '');
    pnoteSession.setBackgroundSync(true);

    try {
      await pnoteSession.stopRecording();
    } finally {
      manualStopRef.current = false;
    }

    // Same entry point as a physical-key stop: one ingest at a time, otherwise
    // two transfers race on the card's single channel and cancel each other.
    ingestStoppedRecording();
  };

  // Single entry point for "the card stopped and a new file should be pulled
  // in". The in-app stop calls it directly; the physical key reaches it through
  // the recording-state and file-list watchers below.
  const ingestStoppedRecording = useCallback((): void => {
    if (manualStopRef.current || autoIngestPending.current) {
      return;
    }

    autoIngestPending.current = true;
    finalizedBefore.current = pnoteSession.getSnapshot().finalizedFileName;
    setCardSync({ phase: 'waiting', progress: 0 });
    pnote.startRecordingSync('', '', '');
    pnoteSession.setBackgroundSync(true);

    // Match on "the card has a file we never imported", the same rule the
    // device sheet's 同步 button uses. Name snapshots miss files when the card
    // renames or delays listing them, which is exactly how the stop path used
    // to end up doing nothing at all.
    const deviceAddress = pnoteSession.getSnapshot().device?.address;
    const startMarker = newestCardFileAtStart.current;

    const justRecorded = (file: PNoteFile): boolean => {
      if (recordingStore.findByCardFile(deviceAddress, file.name)) {
        return false;
      }

      // No marker (state event missed): fall back to "newest untracked file".
      return startMarker ? file.name > startMarker : true;
    };

    void syncStoppedRecording(justRecorded).finally(() => {
      autoIngestPending.current = false;
    });
  }, []);

  useEffect(() => {
    const previous = previousRecordingState.current;
    previousRecordingState.current = session.recordingState;

    if (session.recordingState === 'recording' && previous !== 'recording') {
      newestCardFileAtStart.current =
        pnoteSession
          .getSnapshot()
          .files.map((item) => item.name)
          .sort()
          .pop() ?? '';
      autoIngestPending.current = false;
      sawRecording.current = true;

      return;
    }

    if (session.recordingState !== 'idle') {
      return;
    }

    // A physical-key stop can land without JS ever seeing 'recording', so the
    // stop is not required to be a state transition; the file match decides.
    if (previous === 'idle' && !sawRecording.current) {
      return;
    }

    sawRecording.current = false;
    ingestStoppedRecording();
  }, [ingestStoppedRecording, session.recordingState]);

  // Keep the marker current while the card is idle. The recording-start event is
  // not always observed (physical key, or a list that already contained the new
  // file), so the baseline cannot rely on it alone.
  useEffect(() => {
    if (session.recordingState !== 'idle' || autoIngestPending.current || sawRecording.current) {
      return;
    }

    const newest = session.files
      .map((file) => file.name)
      .sort()
      .pop();

    if (newest && newest > newestCardFileAtStart.current) {
      newestCardFileAtStart.current = newest;
    }
  }, [session.files, session.recordingState]);

  const startRecording = (): void => {
    setPlayerPaused(true);
    setActiveEntry(null);
    deviceSheetRef.current?.close();
    pnoteSession.startRecording();
  };

  const retryRecording = async (id: string): Promise<void> => {
    if (retryingId) {
      return;
    }

    setRetryingId(id);

    try {
      await recordingEngine.retry(id);
    } catch (error) {
      ToastService.showError(error instanceof Error ? error.message : '重试失败');
    } finally {
      setRetryingId(null);
    }
  };

  const deleteRecording = (id: string): void => {
    if (deletingId) {
      return;
    }

    Alert.alert('删除录音', '会删除本地录音和服务端草稿；知识库里已保存的文档不会被删除。删除后无法恢复。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setDeletingId(id);

            try {
              await recordingEngine.delete(id, true);
            } catch (error) {
              ToastService.showError(error instanceof Error ? error.message : '删除失败');
            } finally {
              setDeletingId(null);
            }
          })();
        },
      },
    ]);
  };

  const deletePendingFile = (file: PNoteFile): void => {
    const status = fileStatuses[file.name];

    if (status?.state === 'queued' || status?.state === 'transferring' || status?.state === 'uploading') {
      ToastService.showError('这条录音正在处理中，完成后再删除。');

      return;
    }

    Alert.alert('删除录音卡文件', '只从录音卡删除，已同步到 App 的录音不受影响。删除后无法恢复。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const deviceAddress = pnoteSession.getSnapshot().device?.address;
            const success = await pnoteSession.deleteFiles([file.name]);

            if (!success) {
              ToastService.showError('删除失败，录音卡文件仍保留。');

              return;
            }

            const cached = deviceAddress
              ? pnoteAudioCache.find(deviceAddress, file.name)
              : pnoteAudioCache.findByFileName(file.name);

            if (cached) {
              pnoteAudioCache.remove(cached.key);

              if (activeEntry?.key === cached.key) {
                setPlayerPaused(true);
                setActiveEntry(null);
              }
            }

            setFileStatuses((current) => {
              const next = { ...current };
              delete next[file.name];

              return next;
            });
            ToastService.showSuccess('已从录音卡删除');
          })();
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
      ToastService.showError('连接录音卡后才能试听这条录音。');

      return;
    }

    try {
      const entry = await pnoteAudioCache.ensure(file, pnoteSession, {
        onProgress: (progress) => {
          const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
          setFileStatus(progress.name, { state: 'transferring', progress: ratio });
        },
      });
      setFileStatuses((current) => {
        const next = { ...current };
        delete next[file.name];

        return next;
      });
      setPlayerPaused(false);
      setPlayerInstance((value) => value + 1);
      setActiveEntry(entry);
    } catch (error) {
      ToastService.showError(error instanceof Error ? error.message : '试听准备失败');
    }
  };

  const canRecord = Boolean(session.device) && (session.phase === 'connected' || session.phase === 'listing');
  const isRecording = session.recordingState === 'recording';
  const isPaused = session.recordingState === 'paused';
  const isSaving = session.recordingState === 'saving';
  const dockState: RecordDockState =
    isSaving || cardSync ? 'saving' : isRecording ? 'recording' : isPaused ? 'paused' : 'idle';
  const savingLabel = cardSync ? cardSyncDisplay(cardSync.phase, cardSync.progress).meta : undefined;
  const deviceAddress = session.device?.address;
  const pendingFiles = session.files.filter((file) => !recordingStore.findByCardFile(deviceAddress, file.name));
  const now = new Date();
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  const todayLabel = `${now.getMonth() + 1}月${now.getDate()}日 周${weekday}`;

  return (
    <ScreenWrapper safeAreaProps={{ edges: [] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <View className='mt-safe flex-row items-center justify-between px-16 pb-10 pt-10'>
          <AppText className='text-[13px] text-text-secondary-strong'>{todayLabel}</AppText>
          <DeviceChip session={session} onPress={openDeviceSheet} />
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 128 }}
          refreshControl={
            <RefreshControl refreshing={session.phase === 'listing'} onRefresh={() => pnoteSession.refreshFiles()} />
          }>
          {!session.available ? (
            <AppText className='py-8 text-sm text-status-danger'>此版本不支持录音卡，请更新 App。</AppText>
          ) : null}

          <View className='flex-row items-baseline justify-between pt-4 pb-4'>
            <AppText className='text-[13px] font-medium text-text-primary'>最近录音</AppText>
            {localRecordings.length > 5 ? (
              <AppPressable className='px-4 py-4 active:opacity-60' onPress={() => router.push('/recordings')}>
                <AppText className='text-xs text-brand-primary-text'>全部 ›</AppText>
              </AppPressable>
            ) : null}
          </View>

          {localRecordings.length === 0 && !cardSync ? (
            <AppText className='py-8 text-sm text-text-secondary-strong'>还没有录音</AppText>
          ) : null}

          {cardSync ? <PendingRecordingRow phase={cardSync.phase} progress={cardSync.progress} /> : null}

          {localRecordings.slice(0, 5).map((item) => (
            <RecentRecordingRow
              key={item.id}
              recording={item}
              onPress={() => router.push({ pathname: '/recordings/[id]', params: { id: item.id } })}
              onRetry={item.status === 'failed' ? () => void retryRecording(item.id) : undefined}
              onDelete={() => deleteRecording(item.id)}
              retrying={retryingId === item.id}
              deleting={deletingId === item.id}
            />
          ))}
        </ScrollView>

        <View className='absolute bottom-0 left-0 right-0'>
          <RecordDock
            state={dockState}
            seconds={isRecording || isPaused ? session.recordingSeconds : 0}
            disabled={!canRecord && !session.sleeping}
            savingLabel={savingLabel}
            startLabel={session.sleeping ? '连接录音卡' : '开始录音'}
            caption={
              session.sleeping
                ? '录音卡已休眠，点按连接'
                : canRecord
                  ? '也可以按录音卡上的录音键'
                  : '连接录音卡后可录音'
            }
            onStart={session.sleeping ? openDeviceSheet : startRecording}
            onPause={() => pnoteSession.pauseRecording()}
            onResume={() => pnoteSession.continueRecording()}
            onStop={() => void stopAndIngest()}
          />
        </View>

        <AppBottomSheet
          ref={deviceSheetRef}
          onBackdropPress={closeDeviceSheet}
          onDismiss={handleSheetDismiss}
          content={
            <DeviceSheet
              session={session}
              pendingFiles={pendingFiles}
              fileStatuses={fileStatuses}
              activeEntry={activeEntry}
              playerPaused={playerPaused}
              playerKey={playerInstance}
              onClose={closeDeviceSheet}
              onScan={scanDevice}
              onConnect={(device) => pnoteSession.connect(device)}
              onDisconnect={() => pnoteSession.disconnect()}
              onRefresh={() => pnoteSession.refreshFiles()}
              onSetGain={(gain) => pnoteSession.setGain(gain)}
              onSync={(file) => void syncPendingFile(file)}
              onDeleteFile={deletePendingFile}
              onPlay={(file) => void playFile(file)}
              onClosePlayer={() => {
                setPlayerPaused(true);
                setActiveEntry(null);
              }}
            />
          }
        />
      </View>
    </ScreenWrapper>
  );
}
