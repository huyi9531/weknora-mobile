import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { AppButton, AppHeader, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { uploadDocumentFile, listKnowledgeBases } from '@open-webui-react-native/shared/data-access/weknora';
import { router } from 'expo-router';
import { ReactElement, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, ScrollView } from 'react-native';
// This spike screen is intentionally outside the Nx project graph; the
// production wrapper will move into a registered shared feature lib.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { pnote, parsePNoteEvent, type PNoteDeviceEvent } from '../../modules/pnote';

type Device = { name: string; address: string };

const readDevice = (event: PNoteDeviceEvent): Device | null => {
  const data = event.data as Record<string, unknown> | undefined;

  if (!data || typeof data.name !== 'string' || typeof data.address !== 'string') {
    return null;
  }

  return { name: data.name, address: data.address };
};

export default function PNoteTestScreen(): ReactElement {
  const [events, setEvents] = useState<Array<string>>([]);
  const [device, setDevice] = useState<Device | null>(null);
  const [fileList, setFileList] = useState<Array<Record<string, unknown>>>([]);
  const [transfer, setTransfer] = useState<string>('');
  const [transferPath, setTransferPath] = useState('');
  const [knowledgeBaseId, setKnowledgeBaseId] = useState('');
  const subscriptionRef = useRef<Array<{ remove: () => void }>>([]);

  const log = (message: string): void => {
    setEvents((current) => [message, ...current].slice(0, 30));
  };

  useEffect(() => {
    subscriptionRef.current = [
      pnote.addListener('onDeviceEvent', (payload) => {
        const raw = String((payload as { raw?: string }).raw ?? payload);
        log(`event ${raw}`);
        const event = parsePNoteEvent(raw);
        const nextDevice = readDevice(event);

        if (nextDevice) {
          setDevice(nextDevice);
        }

        try {
          const parsed = JSON.parse(raw) as { cmd?: string; data?: unknown };

          if (parsed.cmd === '4' && Array.isArray(parsed.data) && parsed.data.length > 0) {
            setFileList(parsed.data as Array<Record<string, unknown>>);
          }

          if (parsed.cmd === '5') {
            const data = parsed.data as { record_file_state?: string | number } | undefined;

            if (String(data?.record_file_state) === '0') {
              const result = pnote.getLastTransfer();

              if (result.path) {
                setTransferPath(result.path);
                setTransfer(`complete ${result.format} ${result.path}`);
              }
            }
          }
        } catch {
          // raw log is enough
        }
      }),
      pnote.addListener('onTransferProgress', (payload) => {
        setTransfer(JSON.stringify(payload));
      }),
      pnote.addListener('onTransferComplete', (payload) => {
        setTransfer(`complete ${JSON.stringify(payload)}`);
        log(`complete ${JSON.stringify(payload)}`);
      }),
      pnote.addListener('onTransferError', (payload) => {
        setTransfer(`error ${JSON.stringify(payload)}`);
        log(`error ${JSON.stringify(payload)}`);
      }),
    ];

    pnote.initialize();
    void listKnowledgeBases()
      .then((bases) => setKnowledgeBaseId(bases[0]?.id ?? ''))
      .catch(() => undefined);

    return () => {
      subscriptionRef.current.forEach((subscription) => subscription.remove());
    };
  }, []);

  const requestPermissions = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') {
      return false;
    }

    if (Platform.Version < 31) {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);

      return result === PermissionsAndroid.RESULTS.GRANTED;
    }
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);

    return Object.values(result).every((value) => value === PermissionsAndroid.RESULTS.GRANTED);
  };

  const startScan = async (): Promise<void> => {
    const granted = await requestPermissions();

    if (!granted) {
      log('permission denied');

      return;
    }
    log('start scan');
    pnote.startSearch();
  };

  const connect = (): void => {
    if (!device) {
      return;
    }
    log(`connect ${device.name} ${device.address}`);
    pnote.connectDevice(device.name, device.address);
    // The vendor asks the app to synchronize the clock after connecting;
    // some firmware revisions also refuse file transfer until this runs.
    pnote.sendAppShowState(1);
    pnote.syncTime();
  };

  const listFiles = (): void => {
    log('get file list');
    pnote.getRecordFileList();
  };

  const transferFirst = (): void => {
    const first = fileList[fileList.length - 1];

    if (!first || typeof first.name !== 'string') {
      log('no file');

      return;
    }
    const size = typeof first.size === 'number' ? first.size : Number(first.size ?? 0);
    const path = pnote.startTransfer(first.name, size);
    setTransferPath(path);
    log(`transfer ${first.name} -> ${path}`);
  };

  const uploadTransfer = async (): Promise<void> => {
    if (!transferPath || !knowledgeBaseId) {
      log('upload: missing path or KB');

      return;
    }

    try {
      const uri = transferPath.startsWith('file://') ? transferPath : `file://${transferPath}`;
      const document = await uploadDocumentFile(knowledgeBaseId, {
        uri,
        name: 'pnote-test.ogg',
        mimeType: 'audio/ogg',
      });
      log(`upload ok ${document.id} ${document.parse_status}`);
    } catch (error) {
      log(`upload failed ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <ScreenWrapper
      safeAreaProps={{ edges: ['bottom'] }}
      screenProps={{ header: <AppHeader title='PNote 测试' onGoBack={() => router.back()} /> }}>
      <View className='flex-1 px-16 gap-8'>
        <View className='flex-row flex-wrap gap-8'>
          <AppButton
            text='扫描'
            size='sm'
            onPress={() => void startScan()} />
          <AppButton
            text='停止扫描'
            size='sm'
            variant='outline'
            onPress={() => pnote.stopSearch()} />
          <AppButton
            text='连接'
            size='sm'
            disabled={!device}
            onPress={connect} />
          <AppButton
            text='断开'
            size='sm'
            variant='outline'
            onPress={() => pnote.closeConnect()} />
          <AppButton
            text='文件列表'
            size='sm'
            variant='outline'
            onPress={listFiles} />
          <AppButton
            text='传最新'
            size='sm'
            variant='outline'
            disabled={!fileList.length}
            onPress={transferFirst} />
          <AppButton
            text='上传测试'
            size='sm'
            variant='outline'
            disabled={!transferPath || !knowledgeBaseId}
            onPress={() => void uploadTransfer()}
          />
        </View>
        <AppText className='text-sm text-text-secondary'>
          device: {device ? `${device.name} / ${device.address}` : '未发现'}
        </AppText>
        <AppText className='text-sm text-text-secondary'>files: {fileList.length}</AppText>
        <AppText className='text-sm text-text-secondary'>transfer: {transfer || '无'}</AppText>
        <ScrollView className='flex-1'>
          {events.map((event, index) => (
            <AppText key={`${index}-${event}`} className='text-xs text-text-secondary py-2'>
              {event}
            </AppText>
          ))}
        </ScrollView>
      </View>
    </ScreenWrapper>
  );
}
