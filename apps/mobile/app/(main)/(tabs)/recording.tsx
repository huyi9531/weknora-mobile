import {
  DeviceChip,
  DeviceSheet,
  pnote,
  pnoteAudioCache,
  pnoteSession,
  startRecordingSyncSafely,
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
  RecordingEmptyGuide,
  readAudioDuration,
  recordingEngine,
  recordingError,
  recordingLog,
  recordingStore,
  recordingWarn,
  useRecordings,
  type CardSyncPhase,
  type RecordDockState,
} from '@open-webui-react-native/mobile/shared/features/recordings';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import {
  AppBottomSheet,
  AppHeader,
  AppPressable,
  AppText,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { getAccessToken, getBaseUrl } from '@open-webui-react-native/shared/data-access/weknora';
import { ToastService } from '@open-webui-react-native/shared/utils/toast-service';
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect } from 'expo-router';
import { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView } from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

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
  /**
   * "A recording that just stopped still has to reach the phone." Survives a
   * backgrounded/frozen JS pass so the resume effect can pick the sync up again;
   * cleared on success and when the card genuinely has nothing for us.
   */
  const ingestIntent = useRef<{
    matches: (file: PNoteFile) => boolean;
    attempts: number;
    lastAttemptAt: number;
  } | null>(null);

  useEffect(() => {
    pnoteAudioCache.prune();
  }, [session.device?.address]);

  // A multi-hour card transfer can run for minutes; keep the screen awake
  // while it is on screen so the user can watch progress without the phone
  // sleeping and locking the app mid-sync. Manual lock still works.
  const syncingCard = Boolean(cardSync);

  useEffect(() => {
    if (!syncingCard) {
      return undefined;
    }

    pnote.setKeepScreenOn(true);

    return () => pnote.setKeepScreenOn(false);
  }, [syncingCard]);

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

  const ingestCardFile = async (file: PNoteFile): Promise<boolean> => {
    const deviceAddress = pnoteSession.getSnapshot().device?.address;

    if (recordingStore.findByCardFile(deviceAddress, file.name)) {
      setCardSync(null);

      return false;
    }

    const transferStartedAt = Date.now();
    // The user started this sync while the UI was visible. Keep uploads allowed
    // for this pass even if the screen locks during the BLE transfer; ordinary
    // background work still waits for the foreground.
    const releaseSyncWindow = recordingEngine.beginForegroundSyncWindow();

    setFileStatus(file.name, { state: 'queued', progress: 0 });
    setCardSync({ phase: 'transferring', progress: 0 });
    recordingLog('card_ingest_start', {
      name: file.name,
      size: file.size,
      durationSeconds: file.time,
    });
    // Hold a foreground-service window for the whole transfer. Stopping a
    // recording already did this, but a manual sync from the device sheet had
    // no process anchor: a multi-hour file takes minutes over BLE and the OS
    // can freeze the app once the screen locks.
    const handedOff = startRecordingSyncSafely('', '', '');
    // One protected window for the whole import: a background transition must
    // neither idle-disconnect the card nor cancel the BLE transfer half way.
    pnoteSession.setBackgroundSync(true);

    try {
      const cached = await pnoteAudioCache.ensure(file, pnoteSession, {
        onProgress: (progress) => {
          const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
          setFileStatus(progress.name, { state: 'transferring', progress: ratio });
          setCardSync({ phase: 'transferring', progress: ratio });
        },
      });

      recordingLog('card_transfer_done', {
        name: file.name,
        bytes: cached.bytes,
        elapsedMs: Date.now() - transferStartedAt,
      });

      // The card recording only becomes a local row once the audio is on the
      // phone; the placeholder row covers the transfer before this point.
      const local = recordingEngine.ingestFromCard({
        audioUri: pnoteAudioCache.toFileUri(cached.path),
        audioBytes: cached.bytes,
        durationSeconds: file.time,
        deviceId: deviceAddress,
        cardSn: pnoteSession.getSnapshot().sn ?? undefined,
        cardFileName: file.name,
      });
      setFileStatus(file.name, { state: 'done', progress: 1 });

      // The blank foreground service only anchors the process while the file
      // transfers and uploads. Hand the real id to its polling worker after the
      // server has created the row; starting it before the upload makes the
      // worker give up on a missing row after 30s when the screen locks right
      // as the BLE transfer finishes.
      recordingLog('card_ingest_ok', { id: local.id, durationSeconds: local.durationSeconds, handedOff });

      void recordingEngine
        .startProcessing(local.id, {
          onUploadAccepted: (accepted) => {
            const pollHandedOff = startRecordingSyncSafely(accepted.id, getBaseUrl(), getAccessToken() ?? '');

            recordingLog('card_upload_poll_handoff', { id: accepted.id, handedOff: pollHandedOff });
          },
        })
        .catch((error) => {
          // The local card and error state already exist; the detail page offers
          // retry and the audio is never discarded. Release the transfer anchor
          // so its ongoing notification does not outlive a failed upload.
          recordingError('card_upload_failed', {
            id: local.id,
            message: error instanceof Error ? error.message : String(error),
          });
          pnote.stopRecordingSync();
        });

      return handedOff;
    } catch (error) {
      // Leave the row retryable in the device sheet instead of freezing it on
      // 「同步中」 forever; the card file is still there.
      recordingError('card_ingest_failed', {
        name: file.name,
        elapsedMs: Date.now() - transferStartedAt,
        message: error instanceof Error ? error.message : String(error),
      });
      setFileStatus(file.name, {
        state: 'error',
        progress: 0,
        message: error instanceof Error ? error.message : '同步失败',
      });
      pnote.stopRecordingSync();
      throw error;
    } finally {
      releaseSyncWindow();
      pnoteSession.setBackgroundSync(false);
      setCardSync(null);
    }
  };

  const syncStoppedRecording = async (matches: (file: PNoteFile) => boolean): Promise<void> => {
    const waitStartedAt = Date.now();

    try {
      const file = await waitForCardFile(pnoteSession, { matches });

      if (!file) {
        const backgrounded = pnoteSession.wasBackgroundedSince(waitStartedAt);

        pnote.stopRecordingSync();
        recordingWarn('stopped_wait_file_timeout', {
          elapsedMs: Date.now() - waitStartedAt,
          backgrounded,
        });

        // JS timers stop while the screen is off, so a wait that expires right
        // after a wake-up says nothing about the card. Keep the intent and stay
        // quiet: the resume effect takes over once the card is back.
        if (!backgrounded) {
          ingestIntent.current = null;
          ToastService.showError('录音已停止，但录音卡还没返回文件。可在设备页手动同步。');
        }

        return;
      }

      recordingLog('stopped_file_found', {
        name: file.name,
        size: file.size,
        durationSeconds: file.time,
        waitedMs: Date.now() - waitStartedAt,
      });

      const handedOff = await ingestCardFile(file);

      if (!handedOff) {
        pnote.stopRecordingSync();
      }

      ingestIntent.current = null;
    } catch (error) {
      pnote.stopRecordingSync();
      recordingError('stopped_sync_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      ToastService.showError(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
    } finally {
      pnoteSession.setBackgroundSync(false);
      setCardSync(null);
    }
  };

  const syncPendingFile = async (file: PNoteFile): Promise<void> => {
    if (ingestingFile) {
      return;
    }

    setIngestingFile(file.name);
    recordingLog('manual_sync_start', {
      name: file.name,
      size: file.size,
      durationSeconds: file.time,
    });

    try {
      const handedOff = await ingestCardFile(file);

      if (!handedOff) {
        pnote.stopRecordingSync();
      }
    } catch (error) {
      recordingWarn('manual_sync_failed', {
        name: file.name,
        message: error instanceof Error ? error.message : String(error),
      });
      ToastService.showError(error instanceof Error ? error.message : '录音同步失败，文件仍在录音卡里。');
    } finally {
      setIngestingFile(null);
    }
  };

  const importAudio = async (): Promise<void> => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (picked.canceled || !picked.assets?.length) {
        return;
      }

      const file = picked.assets[0];
      // Imported audio starts in the foreground too. Hold the same service
      // anchor and sync window as a card import so a lock during upload/poll
      // still finishes and posts the ready notification.
      const releaseSyncWindow = recordingEngine.beginForegroundSyncWindow();
      const handedOff = startRecordingSyncSafely('', '', '');

      try {
        const durationSeconds = await readAudioDuration(file.uri);

        recordingLog('import_audio_selected', {
          ext: /\.([a-z0-9]+)$/i.exec(file.name ?? '')?.[1]?.toLowerCase() ?? null,
          size: file.size ?? null,
          durationSeconds,
        });
        const local = recordingEngine.ingestUpload({
          audioUri: file.uri,
          audioBytes: file.size ?? undefined,
          durationSeconds,
          title: file.name?.replace(/\.[^.]+$/, ''),
          fileName: file.name,
        });

        recordingLog('import_audio_ingest', {
          id: local.id,
          durationSeconds,
          bytes: file.size ?? null,
          handedOff,
        });

        void recordingEngine
          .startProcessing(local.id, {
            onUploadAccepted: (accepted) => {
              const pollHandedOff = startRecordingSyncSafely(accepted.id, getBaseUrl(), getAccessToken() ?? '');

              recordingLog('import_audio_poll_handoff', { id: accepted.id, handedOff: pollHandedOff });
            },
          })
          .catch((error) => {
            recordingError('import_audio_upload_failed', {
              id: local.id,
              message: error instanceof Error ? error.message : String(error),
            });
            pnote.stopRecordingSync();
            ToastService.showError('导入的音频上传失败，可以稍后在列表里重试。');
          });
      } catch (error) {
        pnote.stopRecordingSync();
        throw error;
      } finally {
        releaseSyncWindow();
      }
    } catch (error) {
      recordingError('import_audio_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      ToastService.showError(error instanceof Error ? error.message : '无法读取这个音频文件。');
    }
  };

  const stopAndIngest = async (): Promise<void> => {
    manualStopRef.current = true;
    setCardSync({ phase: 'waiting', progress: 0 });
    // Holds the process open for the transfer window; a refusal is not fatal
    // (no notification, everything else unchanged).
    startRecordingSyncSafely('', '', '');
    pnoteSession.setBackgroundSync(true);

    // Ask the card which file it is writing before stopping (SDK
    // getFileNameOnlyRecording); the answer is the only reliable identity.
    pnoteSession.refreshRecordingFileName();
    await new Promise((resolve) => setTimeout(resolve, 400));
    recordingLog('stop_requested', {
      method: 'in_app',
      fileName: pnoteSession.getSnapshot().recordingFileName ?? null,
    });

    try {
      await pnoteSession.stopRecording();
    } finally {
      manualStopRef.current = false;
    }

    // A fresh recording gets a fresh intent: the previous marker is stale.
    ingestIntent.current = null;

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
    setCardSync({ phase: 'waiting', progress: 0 });
    startRecordingSyncSafely('', '', '');
    pnoteSession.setBackgroundSync(true);

    if (!ingestIntent.current) {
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

      ingestIntent.current = { matches: justRecorded, attempts: 0, lastAttemptAt: Date.now() };
    }

    void syncStoppedRecording(ingestIntent.current.matches).finally(() => {
      autoIngestPending.current = false;
    });
  }, []);

  // Resume path: intent + card back in place + a file that matches it.
  // Screen-on and card reconnection both land here, so a sync interrupted by a
  // sleep, a BLE drop or a Doze-stalled upload continues without a tap.
  useEffect(() => {
    if (session.phase !== 'connected' || !session.device) {
      return;
    }

    const intent = ingestIntent.current;

    if (!intent || autoIngestPending.current || manualStopRef.current) {
      return;
    }

    // Give the failed attempt's own cleanup a moment before trying again.
    if (Date.now() - intent.lastAttemptAt < 5_000) {
      return;
    }

    if (!session.files.some(intent.matches)) {
      return;
    }

    if (intent.attempts >= 2) {
      ingestIntent.current = null;
      recordingWarn('intent_retry_give_up');
      ToastService.showError('录音还没同步完，可到设备面板手动同步。');

      return;
    }

    intent.attempts += 1;
    intent.lastAttemptAt = Date.now();
    recordingLog('intent_retry', { attempt: intent.attempts });
    ingestStoppedRecording();
  }, [session.phase, session.device?.address, session.files, ingestStoppedRecording]);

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
  // Both inputs of the subtraction can be transiently unavailable: the store has no
  // scope until auth hydrates, and the card list can arrive before its address is
  // known. Either way every file would look unsynced and the sheet flashes the
  // already-imported recordings, so claim nothing while the answer is unknown.
  const cardFilesComparable = recordingStore.getScope() !== null && Boolean(deviceAddress);
  // Wait for the card's own "list complete" marker: firmware has been observed to
  // report files it already deleted and then correct itself, which used to flash
  // five stale rows for about a second on every connect.
  const pendingFiles =
    cardFilesComparable && session.filesSettled
      ? session.files.filter((file) => !recordingStore.findByCardFile(deviceAddress, file.name))
      : [];
  const now = new Date();
  const todayLabel = `${now.getMonth() + 1}月${now.getDate()}日`;

  return (
    <ScreenWrapper safeAreaProps={{ edges: [] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <AppHeader
          variant='large'
          title='录音'
          accessoryRight={<DeviceChip session={session} onPress={openDeviceSheet} />}
        />

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 128 }}
          refreshControl={
            <RefreshControl refreshing={session.phase === 'listing'} onRefresh={() => pnoteSession.refreshFiles()} />
          }>
          {!session.available ? (
            <AppText className='py-8 text-sm text-status-danger'>此版本不支持录音卡，请更新 App。</AppText>
          ) : null}

          <AppText className='pt-14 text-[12px] leading-[18px] text-ink-muted'>{todayLabel}</AppText>

          <View className='flex-row items-baseline justify-between pb-4 pt-20'>
            <AppText className='text-[12px] leading-[18px] text-ink-muted'>最近录音</AppText>
            <View className='flex-row items-center gap-4'>
              <AppPressable className='px-4 py-4 active:opacity-60' onPress={() => void importAudio()}>
                <AppText className='text-[11px] text-brand-primary-text'>导入音频</AppText>
              </AppPressable>
              {localRecordings.length > 5 ? (
                <AppPressable className='px-4 py-4 active:opacity-60' onPress={() => router.push('/recordings')}>
                  <AppText className='text-[11px] text-brand-primary-text'>全部 ›</AppText>
                </AppPressable>
              ) : null}
            </View>
          </View>

          {localRecordings.length === 0 && !cardSync ? <RecordingEmptyGuide onConnect={openDeviceSheet} /> : null}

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
            disabled={false}
            savingLabel={savingLabel}
            startLabel={canRecord ? '开始录音' : '连接录音卡'}
            caption={canRecord ? '也可以按录音卡上的录音键' : '连上之后，卡里的录音会自动传上来'}
            onStart={canRecord ? startRecording : openDeviceSheet}
            onPause={() => pnoteSession.pauseRecording()}
            onResume={() => pnoteSession.continueRecording()}
            onStop={() => void stopAndIngest()}
          />
        </View>

        <AppBottomSheet
          ref={deviceSheetRef}
          snapPoints={['88%']}
          isScrollable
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
              onForgetDevice={() => {
                void pnoteSession.forgetDevice();
              }}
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
