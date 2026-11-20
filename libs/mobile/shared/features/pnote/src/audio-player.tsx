import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { ReactElement, useEffect, useState } from 'react';

import { AppButton, AppPressable, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';

import { pnoteAudioCache } from './audio-cache';
import { formatDuration, type PNoteAudioCacheEntry } from './pure';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';

export interface PNoteAudioPlayerProps {
  entry: PNoteAudioCacheEntry;
  paused?: boolean;
  initialPositionSeconds?: number;
  onClose: () => void;
}

export function PNoteAudioPlayer({
  entry,
  paused = false,
  initialPositionSeconds = 0,
  onClose,
}: PNoteAudioPlayerProps): ReactElement {
  const player = useAudioPlayer(pnoteAudioCache.toFileUri(entry.path), { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [seekWidth, setSeekWidth] = useState(1);

  const pausePlayer = (): void => {
    try {
      player.pause();
    } catch {
      // The native shared object may already be released during unmount.
    }
  };

  const playPlayer = (): void => {
    try {
      player.play();
    } catch {
      // The native shared object may already be released during unmount.
    }
  };

  useEffect(() => {
    // Queue playback immediately; ExoPlayer starts as soon as the local OGG is ready.
    // A detail-page timestamp may ask for a non-zero start; seek first so audio
    // never plays a few hundred milliseconds from the beginning.
    if (initialPositionSeconds > 0) {
      void player
        .seekTo(initialPositionSeconds)
        .then(playPlayer)
        .catch(() => playPlayer());
    } else {
      playPlayer();
    }

    return pausePlayer;
  }, [initialPositionSeconds, player]);

  useEffect(() => {
    if (paused) {
      pausePlayer();
    }
  }, [paused, player]);

  const duration = status.duration > 0 ? status.duration : entry.durationSeconds;
  const currentTime = Math.max(0, status.currentTime);
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const togglePlayback = (): void => {
    if (status.playing) {
      pausePlayer();

      return;
    }

    if (status.didJustFinish) {
      void player.seekTo(0).then(() => player.play());

      return;
    }

    playPlayer();
  };

  const seek = (event: GestureResponderEvent): void => {
    if (duration <= 0) {
      return;
    }

    const ratio = Math.max(0, Math.min(1, event.nativeEvent.locationX / seekWidth));
    void player.seekTo(ratio * duration);
  };

  const onSeekLayout = (event: LayoutChangeEvent): void => {
    setSeekWidth(Math.max(1, event.nativeEvent.layout.width));
  };

  const close = (): void => {
    pausePlayer();
    onClose();
  };

  return (
    <View testID='recording-player' className='rounded-2xl bg-background-primary px-16 py-12 gap-8'>
      <View className='flex-row items-start justify-between gap-8'>
        <View className='flex-1 gap-2'>
          <AppText className='text-sm font-medium' numberOfLines={1}>
            {entry.fileName}
          </AppText>
          <AppText className='text-xs text-text-secondary'>{formatDuration(duration)} · 本地试听</AppText>
        </View>
        <AppPressable
          testID='recording-player-close'
          className='px-4 py-2 active:opacity-70'
          onPress={close}>
          <AppText className='text-sm text-text-secondary'>关闭</AppText>
        </AppPressable>
      </View>

      <View className='flex-row items-center gap-12'>
        <AppButton
          testID='recording-player-toggle'
          text={status.playing ? '暂停' : '播放'}
          iconName='play'
          size='sm'
          variant='outline'
          onPress={togglePlayback}
        />
        <AppText className='text-xs text-text-secondary' numberOfLines={1}>
          {formatDuration(currentTime)} / {formatDuration(duration)}
        </AppText>
      </View>

      <AppPressable
        className='justify-center py-8'
        onLayout={onSeekLayout}
        onPress={seek}>
        <View className='h-6 overflow-hidden rounded-full bg-background-tertiary'>
          <View className='h-6 rounded-full bg-brand-primary' style={{ width: `${Math.round(progress * 100)}%` }} />
        </View>
      </AppPressable>

      {status.isBuffering ? <AppText className='text-xs text-text-secondary'>正在缓冲…</AppText> : null}
      {status.error ? <AppText className='text-xs text-status-danger'>{status.error}</AppText> : null}
    </View>
  );
}
