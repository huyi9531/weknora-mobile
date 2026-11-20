import { renderRecordingShareText } from './share';
import type { LocalRecording } from './local-store';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('react-native', () => ({ Share: { share: jest.fn() } }));

const recording: LocalRecording = {
  id: 'rec-1',
  title: '客户拜访',
  createdAt: '2026-11-20T02:00:00Z',
  durationSeconds: 1938,
  audioUri: 'file:///audio/rec-1.ogg',
  source: 'card',
  status: 'ready',
  exports: [],
  updatedAt: 1,
  summary: {
    title: '客户拜访：预算与下一步',
    tldr: '客户预算 80 万，先做试点。',
    key_points: [{ text: '客户最在意实施周期', start_ms: 760000 }],
    todos: [{ task: '下周五前发试点方案', due: '下周五', start_ms: 1690000 }],
  },
  transcript: {
    text: '你好',
    segments: [{ start_ms: 0, end_ms: 1000, text: '你好' }],
  },
};

describe('renderRecordingShareText', () => {
  it('renders the summary by default and omits missing sections', () => {
    const text = renderRecordingShareText(recording);

    expect(text).toContain('# 客户拜访：预算与下一步');
    expect(text).toContain('客户预算 80 万');
    expect(text).toContain('12:40');
    expect(text).toContain('## 待办');
    expect(text).not.toContain('## 决定');
    expect(text).not.toContain('## 逐字稿');
    expect(text).not.toContain('file://');
  });

  it('includes transcript only when requested', () => {
    const text = renderRecordingShareText(recording, { includeTranscript: true });

    expect(text).toContain('## 逐字稿');
    expect(text).toContain('[00:00] 你好');
  });
});
