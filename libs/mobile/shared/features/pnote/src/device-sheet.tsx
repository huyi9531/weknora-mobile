import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { ReactElement } from 'react';
import { Alert } from 'react-native';
import {
  AppButton,
  AppPressable,
  AppSpinner,
  AppText,
  Icon,
  IconButton,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { PNoteAudioPlayer } from './audio-player';
import { formatDuration, formatFileSize, isBoundCard, type PNoteDevice, type PNoteFile, type PNoteGain } from './pure';
import type { PNoteAudioCacheEntry } from './audio-cache';
import type { PNoteSessionState } from './session';

export type CardSyncStatus = {
  state: 'queued' | 'transferring' | 'uploading' | 'done' | 'error';
  progress: number;
  message?: string;
};

export interface DeviceChipProps {
  session: PNoteSessionState;
  onPress: () => void;
}

export interface DeviceSheetProps {
  session: PNoteSessionState;
  pendingFiles: Array<PNoteFile>;
  fileStatuses: Record<string, CardSyncStatus>;
  activeEntry: PNoteAudioCacheEntry | null;
  playerPaused: boolean;
  playerKey: number;
  onClose: () => void;
  onScan: () => void;
  onConnect: (device: PNoteDevice) => void;
  onDisconnect: () => void;
  onForgetDevice: () => void;
  onRefresh: () => void;
  onSetGain: (gain: PNoteGain) => void;
  onSync: (file: PNoteFile) => void;
  onDeleteFile: (file: PNoteFile) => void;
  onPlay: (file: PNoteFile) => void;
  onClosePlayer: () => void;
}

const GAIN_OPTIONS: Array<{ value: PNoteGain; label: string }> = [
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
];

const formatBattery = (battery: number | null): string => {
  if (battery === null) {
    return '';
  }

  return battery === 110 ? '充电中' : `${battery}%`;
};

const formatCardFileLabel = (fileName: string): string => {
  const match = /^note(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\./u.exec(fileName);

  if (!match) {
    return '录音文件';
  }

  const [, year, month, day, hour, minute] = match;
  const prefix = year === String(new Date().getFullYear()) ? '' : `${year}年`;

  return `${prefix}${Number(month)}月${Number(day)}日 ${hour}:${minute} 的录音`;
};

const phaseLabel = (session: PNoteSessionState): string => {
  if (session.phase === 'scanning') {
    return '扫描中';
  }

  if (session.phase === 'connecting') {
    return '连接中';
  }

  if (session.phase === 'listing') {
    return '读取中';
  }

  if (session.phase === 'permission-required') {
    return '待授权';
  }

  return session.device ? '已连接' : '未连接';
};

const deviceBatterySuffix = (session: PNoteSessionState, battery: string): string => {
  if (!session.device || !battery || session.phase !== 'connected') {
    return '';
  }

  return ` · ${battery}`;
};

/** Shows which card this account is bound to, without leaking the full serial. */
const bindLabel = (session: PNoteSessionState): string => {
  const sn = session.boundDevice?.sn;

  if (!sn) {
    return '尚未核验录音卡身份';
  }

  return `已绑定 · SN ${sn.length > 6 ? `…${sn.slice(-6)}` : sn}`;
};

const confirmForgetCard = (onForgetDevice: () => void): void => {
  Alert.alert('更换录音卡', '解绑后可以绑定另一张卡；当前卡上的录音不会被删除。', [
    { text: '取消', style: 'cancel' },
    {
      text: '解除绑定',
      style: 'destructive',
      onPress: () => {
        void onForgetDevice();
      },
    },
  ]);
};

const showForeignCardAlert = (ownedByOther = false): void => {
  Alert.alert(
    ownedByOther ? '这张卡已绑定其他账号' : '这不是你绑定的录音卡',
    ownedByOther
      ? '只有绑定的账号能使用这张录音卡。如果是你本人换号，请先在原账号里解除绑定。'
      : '要换卡请先选择「更换录音卡」解除绑定，再扫描并点选你的卡。',
    [{ text: '知道了' }],
  );
};

export function DeviceChip({ session, onPress }: DeviceChipProps): ReactElement {
  const battery = formatBattery(session.battery);
  const lowBattery = session.battery !== null && session.battery <= 20;
  const busy = session.phase === 'scanning' || session.phase === 'connecting';
  const hasError = Boolean(session.error) || session.phase === 'error';
  const sleeping = !session.device && session.sleeping;
  const label = session.device ? session.device.name : sleeping ? '已休眠' : phaseLabel(session);

  return (
    <AppPressable
      testID='recording-device-chip'
      className='flex-row items-center gap-6 rounded-full bg-wash px-10 py-6 active:opacity-60'
      onPress={onPress}>
      {busy ? (
        <AppSpinner size='small' />
      ) : (
        <View
          className={
            session.device
              ? lowBattery
                ? 'h-6 w-6 rounded-full bg-status-danger'
                : 'h-6 w-6 rounded-full bg-status-success'
              : hasError
                ? 'h-6 w-6 rounded-full bg-status-danger'
                : 'h-6 w-6 rounded-full bg-text-tertiary'
          }
        />
      )}
      <AppText
        className={
          session.device
            ? lowBattery
              ? 'max-w-96 text-[11px] text-status-danger'
              : 'max-w-96 text-[11px] text-ink'
            : hasError
              ? 'max-w-96 text-[11px] text-status-danger'
              : sleeping
                ? 'max-w-96 text-xs text-ink-muted'
                : 'max-w-96 text-[11px] text-ink'
        }
        numberOfLines={1}>
        {label}
        {deviceBatterySuffix(session, battery)}
      </AppText>
      <Icon name='chevronRight' className='size-12 color-ink-faint' />
    </AppPressable>
  );
}

export function DeviceSheet({
  session,
  pendingFiles,
  fileStatuses,
  activeEntry,
  playerPaused,
  playerKey,
  onClose,
  onScan,
  onConnect,
  onDisconnect,
  onForgetDevice,
  onRefresh,
  onSetGain,
  onSync,
  onDeleteFile,
  onPlay,
  onClosePlayer,
}: DeviceSheetProps): ReactElement {
  const isBusy = session.recordingState !== 'idle' || session.gainSaving;
  const syncing = Object.values(fileStatuses).some(
    (status) => status.state === 'queued' || status.state === 'transferring' || status.state === 'uploading',
  );

  return (
    <View className='flex-1 gap-12 pb-8'>
      <View className='flex-row items-center justify-between'>
        <AppText className='text-md-sm sm:text-md font-medium'>录音卡</AppText>
        <AppPressable className='px-8 py-4 active:opacity-60' onPress={onClose}>
          <AppText className='text-xs text-brand-primary'>完成</AppText>
        </AppPressable>
      </View>

      {session.error ? <AppText className='text-xs text-status-danger'>{session.error}</AppText> : null}

      {session.registrationUnverified ? (
        <AppText className='text-xs text-ink-muted'>服务器暂不支持录音卡归属校验，这张卡目前只在本机生效。</AppText>
      ) : null}

      <BottomSheetScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}>
        {session.device ? (
          <View className='gap-12'>
            <View className='flex-row items-center justify-between'>
              <View className='gap-2'>
                <AppText className='text-sm font-medium'>{session.device.name}</AppText>
                <AppText className='text-xs text-ink-muted'>{phaseLabel(session)}</AppText>
                <AppText className='text-xs text-ink-muted'>{bindLabel(session)}</AppText>
              </View>
              <View className='flex-row items-center gap-8'>
                {session.battery !== null ? (
                  <AppText className={session.battery <= 20 ? 'text-xs text-status-danger' : 'text-xs text-ink-muted'}>
                    {formatBattery(session.battery)}
                  </AppText>
                ) : null}
                <AppButton
                  text='刷新'
                  size='xs'
                  variant='outline'
                  disabled={isBusy || syncing || session.phase === 'listing'}
                  onPress={onRefresh}
                />
                <AppButton
                  text='断开'
                  size='xs'
                  variant='outline'
                  disabled={isBusy || syncing}
                  onPress={onDisconnect}
                />
              </View>
            </View>
            <AppPressable
              className='self-start py-2 active:opacity-60'
              onPress={() => confirmForgetCard(onForgetDevice)}>
              <AppText className='text-xs text-brand-primary-text'>更换录音卡</AppText>
            </AppPressable>
          </View>
        ) : session.phase === 'scanning' ? (
          <View className='items-center gap-8 py-8'>
            <AppSpinner />
            <AppText className='text-sm text-ink-muted'>正在扫描附近的录音卡…</AppText>
            <AppButton
              text='停止扫描'
              size='sm'
              variant='outline'
              onPress={onDisconnect} />
          </View>
        ) : session.phase === 'connecting' ? (
          <View className='items-center gap-8 py-8'>
            <AppSpinner />
            <AppText className='text-sm text-ink-muted'>正在连接录音卡…</AppText>
            <AppButton
              text='取消'
              size='sm'
              variant='outline'
              onPress={onDisconnect} />
          </View>
        ) : (
          <View className='gap-8'>
            <AppPressable className='items-center rounded-xl bg-ink py-12 active:opacity-80' onPress={onScan}>
              <AppText className='text-[14px] font-medium text-paper'>
                {session.phase === 'permission-required' ? '授予蓝牙权限' : '扫描录音卡'}
              </AppText>
            </AppPressable>
            {session.devices.length > 0 ? (
              <View className='gap-6'>
                {session.devices.map((device) => {
                  const ownedByOther = device.cardState === 'other';
                  const foreign =
                    ownedByOther || (session.boundDevice !== null && !isBoundCard(session.boundDevice, device));

                  return (
                    <AppPressable
                      key={device.address}
                      className={`flex-row items-center justify-between rounded-xl bg-wash px-12 py-10 ${
                        foreign ? 'opacity-50' : 'active:opacity-60'
                      }`}
                      onPress={() => (foreign ? showForeignCardAlert(ownedByOther) : onConnect(device))}>
                      <View className='gap-2'>
                        <AppText className='text-sm font-medium'>{device.name}</AppText>
                        <AppText className='text-xs text-ink-muted'>{device.address}</AppText>
                      </View>
                      <AppText className='text-sm text-brand-primary'>
                        {ownedByOther ? '其他账号' : foreign ? '未绑定' : '连接'}
                      </AppText>
                    </AppPressable>
                  );
                })}
              </View>
            ) : null}
            {session.boundDevice ? (
              <AppPressable
                className='items-center py-8 active:opacity-60'
                onPress={() => confirmForgetCard(onForgetDevice)}>
                <AppText className='text-xs text-ink-muted'>{bindLabel(session)} · 更换录音卡</AppText>
              </AppPressable>
            ) : null}
          </View>
        )}

        {pendingFiles.length > 0 ? (
          <View className='gap-8 border-t border-line pt-12'>
            <AppText className='text-sm font-medium'>待同步 · {pendingFiles.length} 条</AppText>
            {pendingFiles.map((file) => {
              const status = fileStatuses[file.name];
              const transferring = status?.state === 'queued' || status?.state === 'transferring';
              const uploading = status?.state === 'uploading';

              return (
                <View key={file.name} className='flex-row items-center gap-8 rounded-xl bg-wash px-12 py-10'>
                  <View className='flex-1 gap-2'>
                    <AppText className='text-sm font-medium' numberOfLines={1}>
                      {formatCardFileLabel(file.name)}
                    </AppText>
                    <AppText className='text-xs text-ink-muted'>
                      {formatFileSize(file.size)} · {formatDuration(file.time)}
                    </AppText>
                    {status?.state === 'error' && status.message ? (
                      <AppText className='text-xs text-status-danger'>{status.message}</AppText>
                    ) : null}
                    {status?.state === 'transferring' ? (
                      <View className='h-4 overflow-hidden rounded-full bg-background-tertiary'>
                        <View
                          className='h-4 rounded-full bg-brand-primary'
                          style={{ width: `${Math.round(status.progress * 100)}%` }}
                        />
                      </View>
                    ) : null}
                  </View>
                  <AppButton
                    text='试听'
                    size='xs'
                    variant='outline'
                    disabled={transferring || uploading}
                    onPress={() => onPlay(file)}
                  />
                  <AppButton
                    text={transferring ? '同步中' : uploading ? '整理中' : status?.state === 'error' ? '重试' : '同步'}
                    size='xs'
                    isLoading={uploading}
                    disabled={transferring || uploading}
                    onPress={() => onSync(file)}
                  />
                  <IconButton
                    testID={`pnote-delete-${file.name}`}
                    accessibilityLabel='删除录音卡文件'
                    className='p-4'
                    iconName='trashCan'
                    iconProps={{ className: 'color-status-danger', width: 18, height: 18 }}
                    disabled={transferring || uploading}
                    onPress={() => onDeleteFile(file)}
                  />
                </View>
              );
            })}
          </View>
        ) : null}

        {session.device ? (
          <View className='gap-8 border-t border-line pt-12'>
            <AppText className='text-sm font-medium'>录音设置</AppText>
            <View className='flex-row items-center gap-8'>
              <AppText className='flex-1 text-xs text-ink-muted'>收音灵敏度</AppText>
              {GAIN_OPTIONS.map((option) => (
                <AppPressable
                  key={option.value}
                  className={
                    session.gain === option.value
                      ? 'rounded-full bg-brand-primary px-10 py-4'
                      : 'rounded-full bg-wash px-10 py-4'
                  }
                  disabled={isBusy || session.gainSaving}
                  onPress={() => onSetGain(option.value)}>
                  <AppText
                    className={session.gain === option.value ? 'text-xs text-text-foreground' : 'text-xs text-ink'}>
                    {option.label}
                  </AppText>
                </AppPressable>
              ))}
              {session.gainSaving ? <AppSpinner size='small' /> : null}
            </View>
          </View>
        ) : null}

        {activeEntry ? (
          <View className='gap-8 border-t border-line pt-12'>
            <PNoteAudioPlayer
              key={`${activeEntry.key}-${playerKey}`}
              entry={activeEntry}
              paused={playerPaused}
              onClose={onClosePlayer}
            />
          </View>
        ) : null}
      </BottomSheetScrollView>
    </View>
  );
}
