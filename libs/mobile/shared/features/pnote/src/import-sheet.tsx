import { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, PermissionsAndroid, Platform, ScrollView } from 'react-native';
import { AppButton, AppPressable, AppSpinner, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { uploadDocumentFile } from '@open-webui-react-native/shared/data-access/weknora';

import {
  isPNoteAvailable,
  pnote,
  subscribePNote,
  type PNoteTransferComplete,
  type PNoteTransferProgress,
} from './native';
import {
  documentNameForCard,
  formatDuration,
  formatFileSize,
  parseConnection,
  parseDevice,
  parseFileList,
  parseTransferState,
  type PNoteDevice,
  type PNoteFile,
} from './pure';

type ImportPhase =
  'idle' | 'scanning' | 'connecting' | 'connected' | 'listing' | 'files' | 'importing' | 'done' | 'error';

type FileStatus = {
  state: 'queued' | 'transferring' | 'uploading' | 'done' | 'error';
  progress: number;
  message?: string;
};

type PendingTransfer = {
  name: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: PNoteTransferComplete) => void;
  reject: (error: Error) => void;
};

export interface PNoteImportContentProps {
  knowledgeBaseId: string;
  asrEnabled: boolean;
  onClose: () => void;
  onImported: () => Promise<void> | void;
  onOpenAsrSettings: () => void;
}

const isGranted = (result: string): boolean => result === PermissionsAndroid.RESULTS.GRANTED;

const requestBluetoothPermissions = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') {
    return false;
  }

  if (Number(Platform.Version) >= 31) {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);

    return Object.values(result).every(isGranted);
  }

  return isGranted(await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION));
};

export function PNoteImportContent({
  knowledgeBaseId,
  asrEnabled,
  onClose,
  onImported,
  onOpenAsrSettings,
}: PNoteImportContentProps): ReactElement {
  const [phase, setPhase] = useState<ImportPhase>('idle');
  const [devices, setDevices] = useState<Array<PNoteDevice>>([]);
  const [connectedDevice, setConnectedDevice] = useState<PNoteDevice | null>(null);
  const [files, setFiles] = useState<Array<PNoteFile>>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Record<string, FileStatus>>({});
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');

  const mountedRef = useRef(true);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTransfer = useRef<PendingTransfer | null>(null);
  const receivedFiles = useRef(false);

  const clearTimer = (timer: { current: ReturnType<typeof setTimeout> | null }): void => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const setFileStatus = (name: string, status: FileStatus): void => {
    setStatuses((current) => ({ ...current, [name]: status }));
  };

  const settleTransfer = (result?: PNoteTransferComplete, message?: string): void => {
    const pending = pendingTransfer.current;

    if (!pending) {
      return;
    }

    pendingTransfer.current = null;
    clearTimeout(pending.timer);

    if (result) {
      pending.resolve(result);
    } else {
      pending.reject(new Error(message ?? '录音传输失败'));
    }
  };

  useEffect(() => {
    mountedRef.current = true;

    if (!isPNoteAvailable()) {
      setError('当前安装包不包含录音卡模块，请重新安装 Android 正式包。');

      return () => {
        mountedRef.current = false;
      };
    }

    try {
      pnote.initialize();
    } catch (initError) {
      setError(initError instanceof Error ? initError.message : '录音卡初始化失败');

      return () => {
        mountedRef.current = false;
      };
    }

    const unsubscribe = subscribePNote({
      onEvent: (event) => {
        const device = parseDevice(event);

        if (device) {
          clearTimer(scanTimer);
          setDevices((current) =>
            current.some((item) => item.address === device.address) ? current : [...current, device],
          );
          setPhase((current) => (current === 'scanning' ? 'idle' : current));

          try {
            pnote.stopSearch();
          } catch {
            // Scanning may already be stopped by the firmware.
          }
        }

        const connection = parseConnection(event);

        if (connection) {
          if (connection.connected) {
            clearTimer(connectTimer);
            receivedFiles.current = false;
            setFiles([]);
            setSelected(new Set());
            setConnectedDevice((current) => ({
              name: connection.name || current?.name || '录音卡',
              address: connection.address || current?.address || '',
            }));
            setPhase('connected');
            setError('');
            setTimeout(() => {
              if (!mountedRef.current) {
                return;
              }

              try {
                setPhase('listing');
                pnote.getRecordFileList();
              } catch (listError) {
                setError(listError instanceof Error ? listError.message : '读取录音文件失败');
              }
            }, 300);
          } else {
            clearTimer(connectTimer);
            receivedFiles.current = false;
            setFiles([]);
            setSelected(new Set());
            setConnectedDevice(null);
            setPhase('idle');
            setError('录音卡连接已断开，请重新连接。');
          }
        }

        const list = parseFileList(event);

        if (list) {
          clearTimer(listTimer);

          if (list.length > 0) {
            receivedFiles.current = true;
            setFiles(list);
            setSelected((current) => new Set([...current].filter((name) => list.some((file) => file.name === name))));
            setError('');
            setPhase('files');
          } else if (event.finish === '1' && !receivedFiles.current) {
            // The card sends the real rows first and then an empty finish
            // packet. Never let that terminal packet erase the list.
            setFiles([]);
            setError('录音卡里还没有录音文件。');
            setPhase('files');
          }
        }

        const transfer = parseTransferState(event);

        if (transfer?.state === 4 && transfer.name) {
          setStatuses((current) => ({
            ...current,
            [transfer.name as string]: {
              state: 'transferring',
              progress: current[transfer.name as string]?.progress ?? 0,
            },
          }));
        }
      },
      onProgress: (progress: PNoteTransferProgress) => {
        const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;

        setFileStatus(progress.name, {
          state: 'transferring',
          progress: ratio,
        });
      },
      onComplete: (result) => {
        setFileStatus(result.name, { state: 'uploading', progress: 1 });
        settleTransfer(result);
      },
      onError: (transferError) => {
        setFileStatus(transferError.name, {
          state: 'error',
          progress: 0,
          message: transferError.message,
        });
        settleTransfer(undefined, transferError.message);
      },
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
      clearTimer(scanTimer);
      clearTimer(connectTimer);
      clearTimer(listTimer);

      try {
        pnote.stopSearch();
      } catch {
        // Best-effort cleanup.
      }

      const pending = pendingTransfer.current;

      if (pending) {
        pendingTransfer.current = null;
        clearTimeout(pending.timer);
        pending.reject(new Error('窗口已关闭'));

        try {
          pnote.stopTransfer(pending.name);
        } catch {
          // Best-effort cleanup.
        }
      }

      try {
        pnote.closeConnect();
      } catch {
        // Best-effort cleanup.
      }
    };
    // The subscription owns the PNote lifecycle; state callbacks use setters.
  }, []);

  const startScan = async (): Promise<void> => {
    if (phase === 'scanning') {
      return;
    }

    setError('');
    setSummary('');
    setDevices([]);
    setFiles([]);
    receivedFiles.current = false;
    setSelected(new Set());
    setStatuses({});

    try {
      const granted = await requestBluetoothPermissions();

      if (!granted) {
        setError('需要蓝牙扫描和连接权限才能发现录音卡。');
        setPhase('error');

        return;
      }

      setPhase('scanning');
      pnote.startSearch();
      scanTimer.current = setTimeout(() => {
        try {
          pnote.stopSearch();
        } catch {
          // Best-effort stop.
        }

        if (mountedRef.current) {
          setPhase((current) => (current === 'scanning' ? 'idle' : current));
          setError('没有发现录音卡，请确认录音卡已开机并靠近手机。');
        }
      }, 15000);
    } catch (scanError) {
      setPhase('error');
      setError(scanError instanceof Error ? scanError.message : '无法开始扫描');
    }
  };

  const stopScan = (): void => {
    clearTimer(scanTimer);

    try {
      pnote.stopSearch();
    } catch {
      // Best-effort stop.
    }

    setPhase(devices.length > 0 ? 'idle' : 'idle');
  };

  const connect = (device: PNoteDevice): void => {
    setError('');
    setPhase('connecting');
    setConnectedDevice(device);
    clearTimer(connectTimer);

    try {
      pnote.stopSearch();
    } catch {
      // Best-effort stop.
    }

    try {
      pnote.connectDevice(device.name, device.address);
      pnote.sendAppShowState(1);
      pnote.syncTime();
    } catch (connectError) {
      setError(connectError instanceof Error ? connectError.message : '连接录音卡失败');
      setPhase('error');

      return;
    }

    connectTimer.current = setTimeout(() => {
      if (mountedRef.current) {
        setConnectedDevice(null);
        setError('连接超时，请确认录音卡在身边后重试。');
        setPhase('error');
      }
    }, 12000);
  };

  const disconnect = (): void => {
    clearTimer(connectTimer);
    clearTimer(listTimer);

    try {
      pnote.closeConnect();
    } catch {
      // Best-effort disconnect.
    }

    setConnectedDevice(null);
    setFiles([]);
    receivedFiles.current = false;
    setSelected(new Set());
    setStatuses({});
    setPhase('idle');
  };

  const refreshFiles = (): void => {
    if (!connectedDevice) {
      return;
    }

    setError('');
    setPhase('listing');
    receivedFiles.current = false;
    clearTimer(listTimer);
    listTimer.current = setTimeout(() => {
      if (mountedRef.current) {
        setError('读取录音文件超时，请重试。');
        setPhase('files');
      }
    }, 6000);

    try {
      pnote.getRecordFileList();
    } catch (listError) {
      setError(listError instanceof Error ? listError.message : '读取录音文件失败');
      setPhase('error');
    }
  };

  const toggleFile = (fileName: string): void => {
    if (phase === 'importing') {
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

  const transferFile = (file: PNoteFile): Promise<PNoteTransferComplete> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        settleTransfer(undefined, '录音传输超时');
      }, 180000);

      pendingTransfer.current = {
        name: file.name,
        timer,
        resolve,
        reject,
      };
      setFileStatus(file.name, { state: 'transferring', progress: 0 });

      try {
        pnote.startTransfer(file.name, file.size);
      } catch (transferError) {
        settleTransfer(undefined, transferError instanceof Error ? transferError.message : '无法开始传输录音');
      }
    });

  const uploadTransfer = async (file: PNoteFile, transfer: PNoteTransferComplete): Promise<void> => {
    setFileStatus(file.name, { state: 'uploading', progress: 1 });
    const uri = transfer.path.startsWith('file://') ? transfer.path : `file://${transfer.path}`;

    await uploadDocumentFile(knowledgeBaseId, {
      uri,
      name: documentNameForCard(file.name),
      mimeType: 'audio/ogg',
    });
    setFileStatus(file.name, { state: 'done', progress: 1 });
  };

  const importSelected = async (): Promise<void> => {
    if (phase === 'importing') {
      return;
    }

    const items = files.filter((file) => selected.has(file.name));

    if (items.length === 0) {
      setError('先选择要导入的录音。');

      return;
    }

    setError('');
    setSummary('');
    setPhase('importing');
    let completed = 0;
    let failed = false;

    for (const file of items) {
      if (!mountedRef.current) {
        return;
      }

      try {
        setFileStatus(file.name, { state: 'queued', progress: 0 });
        const transfer = await transferFile(file);

        if (!mountedRef.current) {
          return;
        }

        await uploadTransfer(file, transfer);
        completed += 1;
      } catch (importError) {
        failed = true;

        if (mountedRef.current) {
          setFileStatus(file.name, {
            state: 'error',
            progress: 0,
            message: importError instanceof Error ? importError.message : '导入失败',
          });
          setError(importError instanceof Error ? importError.message : '导入失败');
          setPhase('error');
        }
        break;
      }
    }

    if (completed > 0) {
      await Promise.resolve(onImported()).catch(() => undefined);
    }

    if (!mountedRef.current) {
      return;
    }

    if (!failed) {
      setPhase('done');
      setSummary(`已导入 ${completed} 条录音，服务端正在转写并解析。`);
    }
  };

  const deleteSelected = (): void => {
    const names = files.filter((file) => selected.has(file.name)).map((file) => file.name);

    if (names.length === 0) {
      return;
    }

    Alert.alert('删除录音卡文件', `确定从录音卡删除选中的 ${names.length} 条录音？删除后无法恢复。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          names.forEach((name) => {
            try {
              pnote.deleteFile(name);
            } catch {
              // The refresh below reports what remains on the card.
            }
          });
          setFiles((current) => current.filter((file) => !names.includes(file.name)));
          setStatuses((current) => {
            const next = { ...current };
            names.forEach((name) => delete next[name]);

            return next;
          });
          setSelected(new Set());
          setSummary(`已请求删除 ${names.length} 条录音卡文件。`);
          setTimeout(refreshFiles, 600);
        },
      },
    ]);
  };

  const cancelTransfer = (): void => {
    const pending = pendingTransfer.current;

    if (!pending) {
      return;
    }

    try {
      pnote.stopTransfer(pending.name);
    } catch {
      // Best-effort cancellation.
    }

    settleTransfer(undefined, '已取消传输');
    setPhase('files');
  };

  const selectableFiles = useMemo(() => files.filter((file) => file.name), [files]);

  if (!asrEnabled) {
    return (
      <View className='gap-12 pb-8'>
        <AppText className='text-md-sm sm:text-md font-medium'>录音卡导入</AppText>
        <AppText className='text-sm text-text-secondary'>
          这个知识库还没有开启语音识别。录音卡导入需要先选择一个 ASR 模型。
        </AppText>
        <View className='flex-row gap-8'>
          <AppButton
            text='去开启'
            className='flex-1'
            onPress={onOpenAsrSettings} />
          <AppButton
            text='关闭'
            variant='outline'
            className='flex-1'
            onPress={onClose} />
        </View>
      </View>
    );
  }

  return (
    <View className='gap-12 pb-8'>
      <View className='flex-row items-center justify-between gap-8'>
        <AppText className='text-md-sm sm:text-md font-medium'>录音卡导入</AppText>
        <AppPressable onPress={onClose} className='px-8 py-4 active:opacity-70'>
          <AppText className='text-sm text-text-secondary'>关闭</AppText>
        </AppPressable>
      </View>

      <AppText className='text-sm text-text-secondary'>
        录音卡连接后，选择文件下载并上传到当前知识库。服务端会转写并解析，不会在手机上处理音频。
      </AppText>

      {error ? (
        <View className='rounded-xl bg-status-danger/10 px-12 py-10'>
          <AppText className='text-sm text-status-danger'>{error}</AppText>
        </View>
      ) : null}

      {phase === 'scanning' ? (
        <View className='items-center gap-8 py-16'>
          <AppSpinner />
          <AppText className='text-sm text-text-secondary'>正在扫描附近的录音卡…</AppText>
          <AppButton
            text='停止扫描'
            size='sm'
            variant='outline'
            onPress={stopScan} />
        </View>
      ) : null}

      {(phase === 'idle' || phase === 'error') && devices.length > 0 ? (
        <View className='gap-6'>
          <AppText className='text-xs text-text-secondary'>发现的设备</AppText>
          {devices.map((device) => (
            <AppPressable
              key={device.address}
              className='flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary active:opacity-70'
              onPress={() => connect(device)}>
              <View>
                <AppText className='text-sm font-medium'>{device.name}</AppText>
                <AppText className='text-xs text-text-secondary'>{device.address}</AppText>
              </View>
              <AppText className='text-sm text-brand-primary'>连接</AppText>
            </AppPressable>
          ))}
        </View>
      ) : null}

      {connectedDevice ? (
        <View className='rounded-xl bg-background-secondary px-12 py-10 gap-4'>
          <View className='flex-row items-center justify-between'>
            <AppText className='text-sm font-medium'>{connectedDevice.name}</AppText>
            <AppText className='text-xs text-brand-primary'>
              {phase === 'connecting' ? '连接中…' : phase === 'listing' ? '读取中…' : '已连接'}
            </AppText>
          </View>
          <AppText className='text-xs text-text-secondary'>{connectedDevice.address}</AppText>
          <View className='flex-row gap-8 mt-4'>
            <AppButton
              text='刷新文件'
              size='sm'
              variant='outline'
              disabled={phase === 'importing' || phase === 'connecting'}
              onPress={refreshFiles}
            />
            <AppButton
              text='断开'
              size='sm'
              variant='outline'
              disabled={phase === 'importing'}
              onPress={disconnect} />
          </View>
        </View>
      ) : null}

      {!connectedDevice && phase !== 'scanning' && phase !== 'connecting' && phase !== 'listing' ? (
        <View className='flex-row gap-8'>
          <AppButton
            text={devices.length > 0 ? '重新扫描' : '扫描录音卡'}
            size='sm'
            variant='outline'
            disabled={phase === 'importing'}
            onPress={() => void startScan()}
          />
        </View>
      ) : null}

      {selectableFiles.length > 0 ? (
        <View className='gap-6'>
          <View className='flex-row items-center justify-between'>
            <AppText className='text-xs text-text-secondary'>录音文件 · {selectableFiles.length} 条</AppText>
            <AppPressable
              className='px-4 py-4 active:opacity-70'
              disabled={phase === 'importing'}
              onPress={() => setSelected(new Set(selectableFiles.map((file) => file.name)))}>
              <AppText className='text-xs text-brand-primary'>全选</AppText>
            </AppPressable>
          </View>

          <ScrollView style={{ maxHeight: 320 }} nestedScrollEnabled>
            <View className='gap-6'>
              {selectableFiles.map((file) => {
                const status = statuses[file.name];
                const isSelected = selected.has(file.name);

                return (
                  <AppPressable
                    key={file.name}
                    className='rounded-xl bg-background-secondary px-12 py-10 active:opacity-70'
                    disabled={phase === 'importing'}
                    onPress={() => toggleFile(file.name)}>
                    <View className='flex-row items-start gap-8'>
                      <AppText className='text-sm text-brand-primary w-20'>{isSelected ? '✓' : '○'}</AppText>
                      <View className='flex-1 gap-2'>
                        <AppText className='text-sm font-medium' numberOfLines={1}>
                          {file.name}
                        </AppText>
                        <AppText className='text-xs text-text-secondary'>
                          {formatFileSize(file.size)} · {formatDuration(file.time)}
                        </AppText>

                        {status ? (
                          <View className='gap-4 pt-4'>
                            {status.state === 'transferring' ? (
                              <View className='h-4 rounded-full bg-background-primary overflow-hidden'>
                                <View
                                  className='h-4 rounded-full bg-brand-primary'
                                  style={{ width: `${Math.round(status.progress * 100)}%` }}
                                />
                              </View>
                            ) : null}
                            <AppText
                              className={
                                status.state === 'error' ? 'text-xs text-status-danger' : 'text-xs text-text-secondary'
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
                );
              })}
            </View>
          </ScrollView>

          {phase === 'importing' ? (
            <AppButton
              text='取消传输'
              variant='outline'
              onPress={cancelTransfer} />
          ) : (
            <View className='gap-6'>
              <AppButton
                text={`导入并入库${selected.size > 0 ? `（${selected.size}）` : ''}`}
                disabled={selected.size === 0}
                onPress={() => void importSelected()}
              />
              <AppPressable
                className='self-center px-8 py-4 active:opacity-70'
                disabled={selected.size === 0}
                onPress={deleteSelected}>
                <AppText className={selected.size > 0 ? 'text-xs text-status-danger' : 'text-xs text-text-tertiary'}>
                  删除选中录音卡文件
                </AppText>
              </AppPressable>
            </View>
          )}
        </View>
      ) : null}

      {summary ? <AppText className='text-sm text-brand-primary'>{summary}</AppText> : null}

      {phase === 'files' || phase === 'done' || phase === 'error' ? (
        <AppText className='text-xs text-text-tertiary'>
          导入后录音会保留在录音卡上；需要释放空间时可在卡上手动删除。
        </AppText>
      ) : null}
    </View>
  );
}

export function isPNoteImportSupported(): boolean {
  return isPNoteAvailable();
}
