import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { ReactElement, useCallback, useEffect, useState } from 'react';
import { LayoutChangeEvent } from 'react-native';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import { AppPressable, AppText, Icon, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

export const formatClock = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));

  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

export interface RecordingTransportState {
  currentTime: number;
  duration: number;
  playing: boolean;
  buffering: boolean;
  error?: string;
  rate: number;
  seekTo: (seconds: number, play?: boolean) => void;
  toggle: () => void;
  skip: (delta: number) => void;
  cycleRate: () => void;
}

/**
 * Page-level audio transport. The recording detail page owns it so the
 * transcript, the chapter ribbon and the player all read the same clock.
 */
export function useRecordingTransport(uri: string | undefined, fallbackDuration: number): RecordingTransportState {
  const player = useAudioPlayer(uri ?? null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [rate, setRate] = useState(1);
  const duration = status.duration > 0 ? status.duration : fallbackDuration;
  const currentTime = Math.max(0, Math.min(status.currentTime, duration || status.currentTime));

  useEffect(() => {
    try {
      player.setPlaybackRate(rate);
    } catch {
      // The native player may be released while the source is being replaced.
    }
  }, [player, rate]);

  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // Unmounting already released the shared object.
      }
    },
    [player],
  );

  const seekTo = useCallback(
    (seconds: number, play = true): void => {
      const target = Math.max(0, duration > 0 ? Math.min(seconds, duration) : seconds);

      void player
        .seekTo(target)
        .then(() => {
          if (play) {
            player.play();
          }
        })
        .catch(() => undefined);
    },
    [duration, player],
  );

  const toggle = useCallback((): void => {
    if (status.playing) {
      try {
        player.pause();
      } catch {
        // ignore
      }

      return;
    }

    if (status.didJustFinish) {
      void player
        .seekTo(0)
        .then(() => player.play())
        .catch(() => undefined);

      return;
    }

    try {
      player.play();
    } catch {
      // ignore
    }
  }, [player, status.didJustFinish, status.playing]);

  const skip = useCallback(
    (delta: number): void => {
      seekTo(currentTime + delta, status.playing);
    },
    [currentTime, seekTo, status.playing],
  );

  const cycleRate = useCallback((): void => {
    const index = PLAYBACK_RATES.indexOf(rate as (typeof PLAYBACK_RATES)[number]);
    setRate(PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length]);
  }, [rate]);

  return {
    currentTime,
    duration,
    playing: status.playing,
    buffering: status.isBuffering,
    error: status.error ?? undefined,
    rate,
    seekTo,
    toggle,
    skip,
    cycleRate,
  };
}

export interface RecordingTransportBarProps {
  transport: RecordingTransportState;
}

export function RecordingTransportBar({ transport }: RecordingTransportBarProps): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  // The play/pause disc paints `ink`; its glyph has to flip with the theme or it
  // disappears into the disc (white-on-white in dark mode).
  const onInkColor = isDarkColorScheme ? colors.darkPaper : colors.paper;
  const [trackWidth, setTrackWidth] = useState(1);
  const progress = transport.duration > 0 ? Math.min(1, transport.currentTime / transport.duration) : 0;

  const seekAt = (locationX: number): void => {
    if (transport.duration <= 0) {
      return;
    }

    const ratio = Math.max(0, Math.min(1, locationX / trackWidth));

    transport.seekTo(ratio * transport.duration);
  };

  const onTrackLayout = (event: LayoutChangeEvent): void => {
    setTrackWidth(Math.max(1, event.nativeEvent.layout.width));
  };

  return (
    <View className='border-t border-line bg-paper px-0 pb-[2px]'>
      <View className='px-20'>
        <AppPressable
          accessibilityLabel='播放进度'
          className='h-[22px] w-full justify-center'
          onLayout={onTrackLayout}
          onPress={(event) => seekAt(event.nativeEvent.locationX)}>
          <View className='h-[3px] w-full rounded-full bg-line'>
            <View className='h-[3px] rounded-full bg-ink' style={{ width: `${Math.round(progress * 100)}%` }} />
            <View
              className='absolute top-[-4px] h-[11px] w-[11px] rounded-full bg-ink'
              style={{ left: `${Math.round(progress * 100)}%`, marginLeft: -5.5 }}
            />
          </View>
        </AppPressable>
      </View>

      <View className='flex-row items-center gap-8 px-20'>
        <AppPressable
          testID='recording-detail-play'
          accessibilityLabel={transport.playing ? '暂停' : '播放'}
          className='mr-4 h-[38px] w-[38px] items-center justify-center rounded-full bg-ink active:opacity-70'
          onPress={transport.toggle}>
          {transport.playing ? (
            <View className='flex-row gap-[3px]'>
              <View className='h-[14px] w-[3px] rounded-[1px] bg-paper' />
              <View className='h-[14px] w-[3px] rounded-[1px] bg-paper' />
            </View>
          ) : (
            <Icon
              name='play'
              width={15}
              height={15}
              color={onInkColor} />
          )}
        </AppPressable>

        <AppText className='mr-auto text-[12px] text-ink' style={{ fontVariant: ['tabular-nums'] }}>
          {formatClock(transport.currentTime)}
          <AppText className='text-[12px] text-ink-faint-2'> / {formatClock(transport.duration)}</AppText>
        </AppText>

        {transport.buffering ? <AppText className='text-[10.5px] text-ink-faint'>缓冲中</AppText> : null}
        <AppPressable className='px-6 py-6 active:opacity-60' onPress={() => transport.skip(-15)}>
          <AppText className='text-[11.5px] text-ink-body'>−15″</AppText>
        </AppPressable>
        <AppPressable className='px-6 py-6 active:opacity-60' onPress={() => transport.skip(15)}>
          <AppText className='text-[11.5px] text-ink-body'>+15″</AppText>
        </AppPressable>
        <AppPressable className='px-6 py-6 active:opacity-60' onPress={transport.cycleRate}>
          <AppText className='text-[11.5px] text-ink-body'>
            {transport.rate === 1 ? '1.0×' : `${transport.rate}×`}
          </AppText>
        </AppPressable>
      </View>

      {transport.error ? (
        <AppText className='px-20 pt-4 text-[11px] text-status-danger'>{transport.error}</AppText>
      ) : null}
    </View>
  );
}
