import { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { AppButton, AppPressable, AppSpinner, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { uploadDocumentFile } from '@open-webui-react-native/shared/data-access/weknora';

import { pnoteAudioCache } from './audio-cache';
import { documentNameForCard, formatDuration, formatFileSize, isBoundCard, type PNoteFile } from './pure';
import { pnoteSession, usePNoteSession } from './session';

type FileStatus = {
  state: 'queued' | 'transferring' | 'uploading' | 'done' | 'error';
  progress: number;
  message?: string;
};

export interface PNoteImportContentProps {
  knowledgeBaseId: string;
  asrEnabled: boolean;
  onClose: () => void;
  onImported: () => Promise<void> | void;
  onOpenAsrSettings: () => void;
}

export function PNoteImportContent({
  knowledgeBaseId,
  asrEnabled,
  onClose,
  onImported,
  onOpenAsrSettings,
}: PNoteImportContentProps): ReactElement {
  const session = usePNoteSession();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Record<string, FileStatus>>({});
  const [summary, setSummary] = useState('');
  const [done, setDone] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    if (!asrEnabled) {
      return;
    }

    mountedRef.current = true;
    const release = pnoteSession.acquire();

    return () => {
      mountedRef.current = false;
      release();
    };
  }, [asrEnabled]);

  useEffect(() => {
    setSelected((current) => new Set([...current].filter((name) => session.files.some((file) => file.name === name))));
  }, [session.files]);

  const phase = session.phase;
  const connectedDevice = session.device;
  const devices = session.devices;
  const files = session.files;
  const error = session.error;

  const setFileStatus = (name: string, status: FileStatus): void => {
    setStatuses((current) => ({ ...current, [name]: status }));
  };

  const startScan = async (): Promise<void> => {
    setSummary('');
    setDone(false);
    setSelected(new Set());
    setStatuses({});
    await pnoteSession.startScan(false);
  };

  const stopScan = (): void => {
    pnoteSession.stopScan();
  };

  const connect = (device: Parameters<typeof pnoteSession.connect>[0]): void => {
    setSummary('');
    setDone(false);
    pnoteSession.connect(device);
  };

  const disconnect = (): void => {
    setSummary('');
    setDone(false);
    setSelected(new Set());
    setStatuses({});
    pnoteSession.disconnect();
  };

  const refreshFiles = (): void => {
    setDone(false);
    pnoteSession.refreshFiles();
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

  const uploadCachedFile = async (file: PNoteFile, path: string): Promise<void> => {
    setFileStatus(file.name, { state: 'uploading', progress: 1 });

    await uploadDocumentFile(knowledgeBaseId, {
      uri: pnoteAudioCache.toFileUri(path),
      name: documentNameForCard(file.name),
      mimeType: 'audio/ogg',
    });
    setFileStatus(file.name, { state: 'done', progress: 1 });
  };

  const importSelected = async (): Promise<void> => {
    if (isImporting) {
      return;
    }

    const items = session.files.filter((file) => selected.has(file.name));

    if (items.length === 0) {
      setSummary('先选择要导入的录音。');

      return;
    }

    setSummary('');
    setDone(false);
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

        await uploadCachedFile(file, cached.path);
        completed += 1;
      } catch (importError) {
        failed = true;

        if (mountedRef.current) {
          setFileStatus(file.name, {
            state: 'error',
            progress: 0,
            message: importError instanceof Error ? importError.message : '导入失败',
          });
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

    setIsImporting(false);

    if (!failed) {
      setDone(true);
      setSummary(`已导入 ${completed} 条录音，服务端正在转写并解析。`);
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

            setStatuses((current) => {
              const next = { ...current };
              names.forEach((name) => delete next[name]);

              return next;
            });
            setSelected(new Set());
            setSummary(`已删除 ${names.length} 条录音卡文件。`);
          })();
        },
      },
    ]);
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

      {session.notice ? <AppText className='text-sm text-text-secondary'>{session.notice}</AppText> : null}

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
          {devices.map((device) => {
            const ownedByOther = device.cardState === 'other';
            const foreign = ownedByOther || (session.boundDevice !== null && !isBoundCard(session.boundDevice, device));

            return (
              <AppPressable
                key={device.address}
                className={`flex-row items-center justify-between px-12 py-10 rounded-xl bg-background-secondary ${
                  foreign ? 'opacity-50' : 'active:opacity-70'
                }`}
                onPress={() => connect(device)}>
                <View>
                  <AppText className='text-sm font-medium'>{device.name}</AppText>
                  <AppText className='text-xs text-text-secondary'>{device.address}</AppText>
                </View>
                <AppText className='text-sm text-brand-primary'>
                  {ownedByOther ? '其他账号' : foreign ? '未绑定' : '连接'}
                </AppText>
              </AppPressable>
            );
          })}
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
              disabled={isImporting || phase === 'connecting'}
              onPress={refreshFiles}
            />
            <AppButton
              text='断开'
              size='sm'
              variant='outline'
              disabled={isImporting}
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
            disabled={isImporting}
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
              disabled={isImporting}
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
                    disabled={isImporting}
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
                key={`import-${selected.size}`}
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

      {phase === 'connected' || done || phase === 'error' ? (
        <AppText className='text-xs text-text-tertiary'>
          导入后录音会保留在录音卡上；需要释放空间时可在卡上手动删除。
        </AppText>
      ) : null}
    </View>
  );
}
