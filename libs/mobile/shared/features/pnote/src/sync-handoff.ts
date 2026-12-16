/**
 * Hand-off to the native recording sync service.
 *
 * Android 12+ refuses `startForegroundService()` while the process has no visible
 * activity (`ForegroundServiceStartNotAllowedException: mAllowStartForeground
 * false`). The refusal arrives as a throw from the native bridge, and every call
 * site sits inside a React effect or a stop handler: an unguarded throw unmounts
 * the tree and the whole app lands on expo-router's "Something went wrong"
 * screen. The service only anchors the process and posts the "ready" notification,
 * so a refused start must degrade to "no notification", never to a crash.
 *
 * A refused job with a real recording id is remembered and replayed on the next
 * `AppState` active, where the start is allowed again.
 */

import { pnoteLog, pnoteWarn } from './log';

export type RecordingSyncJob = {
  recordingId: string;
  baseUrl: string;
  token: string;
};

export type StartRecordingSync = (job: RecordingSyncJob) => boolean;

export type RecordingSyncHandoff = {
  /** Starts the native window; returns false instead of throwing. */
  start: (recordingId: string, baseUrl: string, token: string) => boolean;
  /** Re-attempts a job the OS refused while the app was in the background. */
  retryPending: () => boolean;
  /** Whether a refused job is waiting for the next foreground. */
  hasPending: () => boolean;
};

const isPollingJob = (job: RecordingSyncJob): boolean =>
  job.recordingId.trim() !== '' && job.baseUrl.trim() !== '' && job.token.trim() !== '';

export const createRecordingSyncHandoff = (startSync: StartRecordingSync): RecordingSyncHandoff => {
  let pending: RecordingSyncJob | null = null;

  const attempt = (job: RecordingSyncJob): boolean => {
    try {
      return startSync(job);
    } catch {
      return false;
    }
  };

  return {
    start: (recordingId, baseUrl, token) => {
      const job = { recordingId, baseUrl, token };

      if (attempt(job)) {
        pending = null;
        pnoteLog('fgs_handoff', { accepted: true, recordingId: recordingId || null });

        return true;
      }

      // The blank calls only hold the process open for the transfer window and
      // hand no job to the service. Replaying one later would post the ongoing
      // notification with no worker behind it and never take it down, so only a
      // real polling job is worth remembering.
      pending = isPollingJob(job) ? job : null;
      pnoteWarn('fgs_handoff', {
        accepted: false,
        recordingId: recordingId || null,
        remembered: pending !== null,
      });

      return false;
    },
    retryPending: () => {
      const job = pending;

      if (!job) {
        return false;
      }

      if (attempt(job)) {
        pending = null;
        pnoteLog('fgs_retry_accepted', { recordingId: job.recordingId });

        return true;
      }

      return false;
    },
    hasPending: () => pending !== null,
  };
};
