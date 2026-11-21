import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';
import type { LocalRecording } from './local-store';

const timestamp = (ms?: number): string => {
  if (ms === undefined || ms < 0) {
    return '';
  }
  const seconds = Math.floor(ms / 1000);

  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

const duration = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.max(0, seconds % 60)).padStart(2, '0')}`;

export interface ShareRecordingOptions {
  includeTranscript?: boolean;
}

export function renderRecordingShareText(recording: LocalRecording, options: ShareRecordingOptions = {}): string {
  const summary = recording.summary;
  const lines: Array<string> = [];
  lines.push(`# ${summary?.title || recording.title}`);
  lines.push('');
  lines.push(`${formatDate(recording.createdAt)} · ${duration(recording.durationSeconds)}`);

  if (summary) {
    lines.push('');
    lines.push(summary.tldr);

    if ((summary.key_points?.length ?? 0) > 0) {
      lines.push('');
      lines.push('## 要点');

      for (const point of summary.key_points ?? []) {
        lines.push(`- ${point.text}${point.start_ms ? `（${timestamp(point.start_ms)}）` : ''}`);
      }
    }

    if (summary.decisions?.length) {
      lines.push('');
      lines.push('## 决定');

      for (const point of summary.decisions) {
        lines.push(`- ${point.text}${point.start_ms ? `（${timestamp(point.start_ms)}）` : ''}`);
      }
    }

    if (summary.todos?.length) {
      lines.push('');
      lines.push('## 待办');

      for (const todo of summary.todos) {
        const meta = [todo.owner ? `负责人：${todo.owner}` : '', todo.due ? `截止：${todo.due}` : '']
          .filter(Boolean)
          .join('，');
        lines.push(
          `- ${todo.task}${meta ? `（${meta}）` : ''}${todo.start_ms ? `（${timestamp(todo.start_ms)}）` : ''}`,
        );
      }
    }

    if (summary.risks?.length) {
      lines.push('');
      lines.push('## 风险/疑问');

      for (const point of summary.risks) {
        lines.push(`- ${point.text}${point.start_ms ? `（${timestamp(point.start_ms)}）` : ''}`);
      }
    }
  }

  if (options.includeTranscript && recording.transcript) {
    lines.push('');
    lines.push('## 逐字稿');

    if (recording.transcript.segments.length > 0) {
      for (const segment of recording.transcript.segments) {
        if (segment.text.trim()) {
          lines.push(`[${timestamp(segment.start_ms)}] ${segment.text.trim()}`);
        }
      }
    } else {
      lines.push(recording.transcript.text);
    }
  }

  return lines.join('\n').trim() + '\n';
}

export async function copyRecordingText(recording: LocalRecording, options: ShareRecordingOptions = {}): Promise<void> {
  await Clipboard.setStringAsync(renderRecordingShareText(recording, options));
}

export async function shareRecordingText(
  recording: LocalRecording,
  options: ShareRecordingOptions = {},
): Promise<void> {
  const message = renderRecordingShareText(recording, options);
  await Share.share({
    title: recording.summary?.title || recording.title,
    message,
  });
}

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
