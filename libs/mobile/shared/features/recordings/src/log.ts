/**
 * Lightweight diagnostics for the recording sync pipeline.
 *
 * Release builds still surface console.* in logcat (tag ReactNativeJS), so a
 * single `adb logcat | grep GuoheSync` shows the whole flow. Never pass tokens,
 * transcripts, summaries or raw response bodies here.
 */
type Fields = Record<string, unknown>;

const LOG_TAG = 'GuoheSync';

const format = (event: string, fields?: Fields): string => {
  if (!fields) {
    return `[${LOG_TAG}] ${event}`;
  }

  try {
    return `[${LOG_TAG}] ${event} ${JSON.stringify(fields)}`;
  } catch {
    return `[${LOG_TAG}] ${event}`;
  }
};

export const recordingLog = (event: string, fields?: Fields): void => {
  console.log(format(event, fields));
};

export const recordingWarn = (event: string, fields?: Fields): void => {
  console.warn(format(event, fields));
};

export const recordingError = (event: string, fields?: Fields): void => {
  console.error(format(event, fields));
};
