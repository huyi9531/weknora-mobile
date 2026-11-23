import {
  cardFileLabel,
  cardSyncDisplay,
  displayStatus,
  formatDuration,
  formatClockTime,
  formatRelativeDate,
  isGeneratedRecordingTitle,
  recordingTitle,
} from './recording-display';

describe('recording-display', () => {
  it('maps local statuses to user-facing states', () => {
    expect(displayStatus('ready')).toBeNull();
    expect(displayStatus('archived')).toBeNull();
    expect(displayStatus('failed')).toEqual({ label: '整理失败', tone: 'danger' });
    expect(displayStatus('uploading')).toEqual({ label: '正在整理', tone: 'muted' });
    expect(displayStatus('transcribing')).toEqual({ label: '正在整理', tone: 'muted' });
    expect(displayStatus('summarizing')).toEqual({ label: '正在整理', tone: 'muted' });
    expect(displayStatus('recorded')).toEqual({ label: '正在整理', tone: 'muted' });
  });

  it('detects generated recording titles', () => {
    expect(isGeneratedRecordingTitle('录音 2026-11-20 21:55')).toBe(true);
    expect(isGeneratedRecordingTitle('客户拜访')).toBe(false);
  });

  it('hides the generated timestamp from row titles', () => {
    expect(recordingTitle('录音 2026-11-20 21:55')).toBe('录音');
    expect(recordingTitle('客户拜访')).toBe('客户拜访');
  });

  it('formats duration as minutes and seconds', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(7)).toBe('00:07');
    expect(formatDuration(754)).toBe('12:34');
  });

  it('formats relative dates without exposing a full timestamp', () => {
    const now = new Date(2026, 10, 20, 21, 30);
    const sameDay = new Date(2026, 10, 20, 9, 42).toISOString();
    const yesterday = new Date(2026, 10, 19, 16, 43).toISOString();
    const sameYear = new Date(2026, 9, 1, 16, 43).toISOString();
    const previousYear = new Date(2025, 9, 1, 16, 43).toISOString();

    expect(formatRelativeDate(sameDay, now)).toBe('今天 09:42');
    expect(formatRelativeDate(yesterday, now)).toBe('昨天 16:43');
    expect(formatRelativeDate(sameYear, now)).toBe('10月1日');
    expect(formatRelativeDate(previousYear, now)).toBe('2025年10月1日');
    expect(formatClockTime(sameDay)).toBe('09:42');
  });

  it('turns card file names into human labels', () => {
    const currentYear = new Date().getFullYear();

    expect(cardFileLabel(`note${currentYear}1120-211048.opus`)).toBe('11月20日 21:10 的录音');
    expect(cardFileLabel('recording.opus')).toBe('录音文件');
  });

  it('describes the card sync placeholder row', () => {
    expect(cardSyncDisplay('waiting', 0)).toEqual({ title: '录音', meta: '正在等待录音卡文件…' });
    expect(cardSyncDisplay('transferring', 0).meta).toBe('正在从录音卡同步 0%');
    expect(cardSyncDisplay('transferring', 0.456).meta).toBe('正在从录音卡同步 46%');
    expect(cardSyncDisplay('transferring', 1).meta).toBe('正在从录音卡同步 100%');
  });

  it('clamps a nonsensical sync progress to 0-100%', () => {
    expect(cardSyncDisplay('transferring', 1.4).meta).toBe('正在从录音卡同步 100%');
    expect(cardSyncDisplay('transferring', -0.2).meta).toBe('正在从录音卡同步 0%');
    expect(cardSyncDisplay('transferring', Number.NaN).meta).toBe('正在从录音卡同步 0%');
  });
});
