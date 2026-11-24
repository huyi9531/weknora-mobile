import { ReactElement, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, ScrollView } from 'react-native';
import { AppPressable, AppText, View } from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import { formatClock } from './transport';
import type { WkRecordingSummary, WkRecordingTranscript } from '@open-webui-react-native/shared/data-access/weknora';

const clock = (ms?: number): string => (ms === undefined ? '' : formatClock(ms / 1000));

const shortLabel = (text: string): string => {
  const cleaned = text.replace(/[，。！？、,.!?；;：:\s]/gu, '');

  return cleaned.length > 2 ? cleaned.slice(0, 2) : cleaned;
};

interface Chapter {
  ms: number;
  label: string;
}

const buildChapters = (summary: WkRecordingSummary, durationSeconds: number): Array<Chapter> => {
  const totalMs = Math.max(1, durationSeconds * 1000);
  const anchors: Array<Chapter> = [{ ms: 0, label: '开场' }];

  (summary.key_points ?? []).forEach((point) => {
    if (!point.start_ms || point.start_ms <= 0 || point.start_ms >= totalMs) {
      return;
    }

    const label = shortLabel(point.text);
    const seen = anchors.some((anchor) => anchor.ms === point.start_ms || anchor.label === label);

    if (!seen) {
      anchors.push({ ms: point.start_ms, label });
    }
  });

  // Only long recordings get a closing block. For a 15-second clip the
  // heuristic would put 收尾 at 1ms and swallow the whole ribbon.
  if (totalMs >= 600_000) {
    const closingMs = totalMs - Math.max(60_000, totalMs * 0.08);
    const lastAnchorMs = anchors[anchors.length - 1]?.ms ?? 0;

    if (closingMs > lastAnchorMs + 30_000) {
      anchors.push({ ms: closingMs, label: '收尾' });
    }
  }

  return anchors.sort((a, b) => a.ms - b.ms);
};

const lastIndexWhere = <T,>(items: Array<T>, predicate: (item: T) => boolean): number => {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) {
      return index;
    }
  }

  return -1;
};

const SectionLabel = ({ index, title, aside }: { index: string; title: string; aside?: ReactNode }): ReactElement => (
  <View className='mb-[1px] flex-row items-baseline gap-8'>
    <AppText className='text-[10.5px] text-ink-faint-2' style={{ fontVariant: ['tabular-nums'] }}>
      {index}
    </AppText>
    <AppText className='text-[12px] text-ink-muted' style={{ letterSpacing: 0.4 }}>
      {title}
    </AppText>
    {aside ? <View className='ml-auto'>{aside}</View> : null}
  </View>
);

export interface RecordingReaderProps {
  summary: WkRecordingSummary;
  transcript?: WkRecordingTranscript;
  durationSeconds: number;
  currentTime: number;
  playing: boolean;
  todoChecks?: Record<string, boolean>;
  onSeek: (ms: number) => void;
  onToggleTodo?: (key: string, checked: boolean) => void;
}

export function RecordingReader({
  summary,
  transcript,
  durationSeconds,
  currentTime,
  playing,
  todoChecks,
  onSeek,
  onToggleTodo,
}: RecordingReaderProps): React.ReactElement {
  const currentMs = currentTime * 1000;
  const chapters = useMemo(() => buildChapters(summary, durationSeconds), [durationSeconds, summary]);
  const activeChapter = Math.max(
    0,
    lastIndexWhere(chapters, (chapter) => chapter.ms <= currentMs),
  );

  const points = summary.key_points ?? [];
  const activePoint = lastIndexWhere(points, (point) => (point.start_ms ?? Number.POSITIVE_INFINITY) <= currentMs);
  const showRibbon = chapters.length > 1;

  let sectionCursor = 0;
  const nextSection = (present: boolean): string => (present ? String(++sectionCursor).padStart(2, '0') : '');

  const pointsNo = nextSection(points.length > 0);
  const todosNo = nextSection((summary.todos?.length ?? 0) > 0);
  const decisionsNo = nextSection((summary.decisions?.length ?? 0) + (summary.risks?.length ?? 0) > 0);
  const questionsNo = nextSection((summary.open_questions?.length ?? 0) > 0);
  const transcriptNo = nextSection(Boolean(transcript));

  const segments = transcript?.segments ?? [];
  // -1 means the playhead is before the first segment; do not highlight line 0
  // early (real ASR often starts a few seconds into the file).
  const activeSegment = lastIndexWhere(segments, (segment) => segment.start_ms <= currentMs);

  const paneRef = useRef<ScrollView>(null);
  const offsets = useRef<Array<number>>([]);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    if (!follow || activeSegment < 0) {
      return;
    }

    const y = offsets.current[activeSegment];

    if (typeof y === 'number') {
      paneRef.current?.scrollTo({ y: Math.max(0, y - 6), animated: true });
    }
  }, [activeSegment, follow]);

  const scrollToActive = (): void => {
    setFollow(true);

    if (activeSegment < 0) {
      return;
    }

    const y = offsets.current[activeSegment];

    if (typeof y === 'number') {
      paneRef.current?.scrollTo({ y: Math.max(0, y - 6), animated: true });
    }
  };

  const chapterSpan = (index: number): number => {
    const next = chapters[index + 1];
    const current = chapters[index];
    const totalMs = Math.max(1, durationSeconds * 1000);

    return Math.max(1, (next ? next.ms : totalMs) - current.ms);
  };

  return (
    <View>
      {showRibbon ? (
        <View className='mt-6'>
          <View className='flex-row items-baseline gap-8'>
            <AppText className='text-[11.5px] text-ink-muted' style={{ fontVariant: ['tabular-nums'] }}>
              {formatClock(chapters[activeChapter].ms / 1000)}
            </AppText>
            <AppText className='text-[11.5px] text-ink-faint'>·</AppText>
            <AppText className='text-[11.5px] font-medium text-ink'>{chapters[activeChapter].label}</AppText>
          </View>

          <View className='mt-[2px] h-[34px] flex-row gap-[2px]'>
            {chapters.map((chapter, index) => {
              const active = index === activeChapter;

              return (
                <AppPressable
                  key={`${chapter.ms}-${chapter.label}`}
                  className={`items-center justify-center overflow-hidden rounded-[6px] ${
                    active ? 'bg-ink' : 'bg-[#F1EFEA]'
                  } active:opacity-70`}
                  style={{ flexGrow: chapterSpan(index), flexShrink: 1, flexBasis: 0, minWidth: 0 }}
                  onPress={() => onSeek(chapter.ms)}>
                  <AppText
                    className={`text-[10.5px] font-medium ${active ? 'text-white' : 'text-ink-muted'}`}
                    numberOfLines={1}>
                    {chapter.label}
                  </AppText>
                </AppPressable>
              );
            })}
          </View>
          <View className='mt-[1px] flex-row justify-between'>
            <AppText className='text-[10.5px] text-ink-faint-2' style={{ fontVariant: ['tabular-nums'] }}>
              00:00
            </AppText>
            <AppText className='text-[10.5px] text-ink-faint-2' style={{ fontVariant: ['tabular-nums'] }}>
              {formatClock(durationSeconds)}
            </AppText>
          </View>
        </View>
      ) : null}

      {points.length > 0 ? (
        <View className='mt-10'>
          <SectionLabel index={pointsNo} title='要点' />
          {points.map((point, index) => {
            const active = Boolean(point.start_ms) && index === activePoint;
            const seekable = Boolean(point.start_ms);

            return (
              <AppPressable
                key={`point-${index}`}
                className={`flex-row rounded-lg py-[9px] active:opacity-60 ${
                  active ? '-ml-8 bg-wash pl-8 pr-8' : index > 0 ? 'border-t border-line' : ''
                }`}
                disabled={!seekable}
                onPress={() => point.start_ms && onSeek(point.start_ms)}>
                {seekable ? (
                  <AppText
                    className={`w-[46px] shrink-0 pt-[1px] text-[11.5px] leading-[25px] ${
                      active ? 'text-ink' : 'text-ink-faint'
                    }`}
                    style={{ fontVariant: ['tabular-nums'] }}>
                    {clock(point.start_ms)}
                  </AppText>
                ) : null}
                <AppText className={`flex-1 text-[15.5px] leading-[26px] ${active ? 'text-ink' : 'text-ink-body'}`}>
                  {point.text}
                </AppText>
              </AppPressable>
            );
          })}
        </View>
      ) : null}

      {summary.todos?.length ? (
        <View className='mt-10'>
          <SectionLabel index={todosNo} title='待办' />
          {summary.todos.map((todo, index) => {
            const key = todo.task;
            const checked = Boolean(todoChecks?.[key]);

            return (
              <View
                key={`todo-${index}`}
                className={`flex-row items-start py-[10px] ${index > 0 ? 'border-t border-line' : ''}`}>
                <AppPressable
                  accessibilityRole='checkbox'
                  accessibilityState={{ checked }}
                  className='mr-10 mt-[3px] h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] active:opacity-60'
                  style={{
                    backgroundColor: checked ? '#16181B' : 'transparent',
                    borderColor: checked ? '#16181B' : '#C9C4BA',
                  }}
                  hitSlop={10}
                  onPress={() => onToggleTodo?.(key, !checked)}>
                  {checked ? <AppText className='text-[11px] leading-[14px] text-white'>✓</AppText> : null}
                </AppPressable>
                <AppPressable
                  className='flex-1 pr-8 active:opacity-60'
                  onPress={() => todo.start_ms && onSeek(todo.start_ms)}>
                  <AppText
                    className={`text-[15px] leading-[25px] ${checked ? 'text-ink-faint-2' : 'text-ink-body'}`}
                    style={checked ? { textDecorationLine: 'line-through' } : undefined}>
                    {todo.task}
                  </AppText>
                  {todo.owner || todo.due ? (
                    <AppText
                      className={`mt-[1px] text-[11.5px] leading-[18px] ${
                        checked ? 'text-ink-faint-2' : 'text-ink-faint'
                      }`}>
                      {[todo.owner || '我', todo.due ? `截止 ${todo.due}` : ''].filter(Boolean).join(' · ')}
                    </AppText>
                  ) : null}
                </AppPressable>
                <AppText
                  className='text-[11.5px] leading-[25px] text-ink-faint'
                  style={{ fontVariant: ['tabular-nums'] }}>
                  {clock(todo.start_ms)}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}

      {summary.decisions?.length || summary.risks?.length ? (
        <View className='mt-10'>
          <SectionLabel index={decisionsNo} title='决定 / 风险' />
          {[
            ...(summary.decisions ?? []).map((item) => ({ ...item, kind: '决定' })),
            ...(summary.risks ?? []).map((item) => ({ ...item, kind: '风险' })),
          ].map((item, index) => (
            <AppPressable
              key={`${item.kind}-${index}`}
              className={`flex-row py-[10px] active:opacity-60 ${index > 0 ? 'border-t border-line' : ''}`}
              onPress={() => item.start_ms && onSeek(item.start_ms)}>
              <View className='flex-1 pr-8'>
                <AppText className='mb-[3px] text-[11.5px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
                  {item.kind}
                </AppText>
                <AppText className='text-[15px] leading-[25px] text-ink-body'>{item.text}</AppText>
              </View>
              <AppText
                className='text-[11.5px] leading-[25px] text-ink-faint'
                style={{ fontVariant: ['tabular-nums'] }}>
                {clock(item.start_ms)}
              </AppText>
            </AppPressable>
          ))}
        </View>
      ) : null}

      {summary.open_questions?.length ? (
        <View className='mt-10'>
          <SectionLabel index={questionsNo} title='开放问题' />
          {summary.open_questions.map((question, index) => (
            <AppText key={`question-${index}`} className='py-[4px] text-[15px] leading-[25px] text-ink-body'>
              · {question}
            </AppText>
          ))}
        </View>
      ) : null}

      {transcript ? (
        <View className='mt-10'>
          <SectionLabel
            index={transcriptNo}
            title='逐字稿'
            aside={
              <View className='flex-row items-center gap-8'>
                <AppText className='text-[10.5px] text-ink-faint-2'>{segments.length} 段</AppText>
                {!follow && playing ? (
                  <AppPressable
                    className='rounded-full bg-ink px-[9px] py-[4px] active:opacity-70'
                    onPress={scrollToActive}>
                    <AppText className='text-[10.5px] text-white'>已暂停跟随 · 恢复</AppText>
                  </AppPressable>
                ) : null}
              </View>
            }
          />
          <View className='overflow-hidden rounded-xl border border-line bg-wash'>
            {segments.length > 0 ? (
              <ScrollView
                ref={paneRef}
                style={{ maxHeight: 336 }}
                nestedScrollEnabled
                scrollEventThrottle={16}
                onScrollBeginDrag={() => setFollow(false)}>
                {segments.map((segment, index) => {
                  const active = index === activeSegment;

                  return (
                    <AppPressable
                      key={`segment-${index}`}
                      className={`flex-row px-14 py-[7px] active:opacity-60 ${active ? 'bg-paper' : ''}`}
                      onLayout={(event: LayoutChangeEvent) => {
                        offsets.current[index] = event.nativeEvent.layout.y;
                      }}
                      onPress={() => onSeek(segment.start_ms)}>
                      {active ? <View className='absolute bottom-0 left-0 top-0 w-[3px] bg-ink' /> : null}
                      <AppText
                        className={`w-[46px] shrink-0 text-[11px] leading-[23px] ${
                          active ? 'text-ink' : 'text-ink-faint-2'
                        }`}
                        style={{ fontVariant: ['tabular-nums'] }}>
                        {clock(segment.start_ms)}
                      </AppText>
                      <AppText
                        className={`flex-1 text-[14.5px] leading-[23px] ${
                          active ? 'font-medium text-ink' : 'text-ink-body'
                        }`}>
                        {segment.text}
                      </AppText>
                    </AppPressable>
                  );
                })}
              </ScrollView>
            ) : (
              <AppText className='px-14 py-10 text-[13.5px] leading-[23px] text-ink-body'>{transcript.text}</AppText>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}
