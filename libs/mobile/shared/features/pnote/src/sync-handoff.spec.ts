import { createRecordingSyncHandoff, type RecordingSyncJob } from './sync-handoff';

const JOB: RecordingSyncJob = {
  recordingId: 'rec-1',
  baseUrl: 'https://mh.example.com/weknora',
  token: 'jwt-1',
};

describe('createRecordingSyncHandoff', () => {
  it('passes a job through and reports success', () => {
    const startSync = jest.fn().mockReturnValue(true);
    const handoff = createRecordingSyncHandoff(startSync);

    expect(handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token)).toBe(true);
    expect(startSync).toHaveBeenCalledWith(JOB);
    expect(handoff.hasPending()).toBe(false);
  });

  it('swallows a refused start and keeps the polling job for the next foreground', () => {
    const startSync = jest.fn().mockReturnValue(false);
    const handoff = createRecordingSyncHandoff(startSync);

    expect(() => handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token)).not.toThrow();
    expect(handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token)).toBe(false);
    expect(handoff.hasPending()).toBe(true);
  });

  it('swallows a native throw instead of taking the React tree down', () => {
    const startSync = jest.fn(() => {
      throw new Error(
        `Call to function 'PNote.startRecordingSync' has been rejected. ` +
          `android.app.ForegroundServiceStartNotAllowedException: mAllowStartForeground false`,
      );
    });
    const handoff = createRecordingSyncHandoff(startSync);

    expect(handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token)).toBe(false);
    expect(handoff.hasPending()).toBe(true);
  });

  it('does not remember the blank window calls used to hold the process open', () => {
    const startSync = jest.fn().mockReturnValue(false);
    const handoff = createRecordingSyncHandoff(startSync);

    expect(handoff.start('', '', '')).toBe(false);
    expect(handoff.hasPending()).toBe(false);
    // Nothing to replay: restarting the service later would post the ongoing
    // notification with no worker behind it and never take it down.
    expect(handoff.retryPending()).toBe(false);
    expect(startSync).toHaveBeenCalledTimes(1);
  });

  it('replays the remembered job once the start is allowed again', () => {
    const startSync = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const handoff = createRecordingSyncHandoff(startSync);

    handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token);

    expect(handoff.retryPending()).toBe(true);
    expect(startSync).toHaveBeenLastCalledWith(JOB);
    expect(handoff.hasPending()).toBe(false);
    expect(handoff.retryPending()).toBe(false);
    expect(startSync).toHaveBeenCalledTimes(2);
  });

  it('keeps the job retryable while the start is still refused', () => {
    const startSync = jest.fn().mockReturnValue(false);
    const handoff = createRecordingSyncHandoff(startSync);

    handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token);

    expect(handoff.retryPending()).toBe(false);
    expect(handoff.hasPending()).toBe(true);
  });

  it('drops the pending job when a newer start succeeds', () => {
    const startSync = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const handoff = createRecordingSyncHandoff(startSync);

    handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token);
    handoff.start(JOB.recordingId, JOB.baseUrl, JOB.token);

    expect(handoff.hasPending()).toBe(false);
  });
});
