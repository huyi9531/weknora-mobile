import type { LocalRecordingStatus } from './local-store';

export interface RecordingDisplayStatus {
  label: string;
  tone: 'muted' | 'danger';
}

export type CardSyncPhase = 'waiting' | 'transferring';

export interface CardSyncDisplay {
  title: string;
  meta: string;
}

const GENERATED_TITLE = /^录音 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u;

export function isGeneratedRecordingTitle(title: string): boolean {
  return GENERATED_TITLE.test(title.trim());
}

export function recordingTitle(title: string): string {
  return isGeneratedRecordingTitle(title) ? '录音' : title;
}

export function displayStatus(status: LocalRecordingStatus): RecordingDisplayStatus | null {
  if (status === 'ready' || status === 'archived') {
    return null;
  }

  if (status === 'failed') {
    return { label: '整理失败', tone: 'danger' };
  }

  return { label: '正在整理', tone: 'muted' };
}

/**
 * Title and detail line for the placeholder row shown between Stop and the moment
 * the card recording becomes a local row. Without it the list stays unchanged
 * during the card-to-phone transfer, which can take minutes on a long recording.
 */
export function cardSyncDisplay(phase: CardSyncPhase, progress: number): CardSyncDisplay {
  const title = '录音';

  if (phase === 'waiting') {
    return { title, meta: '正在等待录音卡文件…' };
  }

  const percent = Math.round((Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0) * 100);

  return { title, meta: `正在从录音卡同步 ${percent}%` };
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));

  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function formatRelativeDate(value: string, now: Date = new Date()): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const startOfDay = (input: Date): Date => new Date(input.getFullYear(), input.getMonth(), input.getDate());
  const dayDifference = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

  if (dayDifference === 0) {
    return `今天 ${time}`;
  }

  if (dayDifference === 1) {
    return `昨天 ${time}`;
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** Clock-only label for lists that already group rows by day. */
export function formatClockTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function cardFileLabel(fileName: string): string {
  const match = /^note(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\./u.exec(fileName);

  if (!match) {
    return '录音文件';
  }

  const [, year, month, day, hour, minute] = match;

  if (year !== String(new Date().getFullYear())) {
    return `${year}年${Number(month)}月${Number(day)}日 ${hour}:${minute} 的录音`;
  }

  return `${Number(month)}月${Number(day)}日 ${hour}:${minute} 的录音`;
}
