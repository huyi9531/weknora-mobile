/**
 * Card-session diagnostics. Shares the `GuoheSync` prefix with the recording
 * feature so one logcat/log filter shows card, transfer and upload lines in
 * order. Never pass tokens or file contents here.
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

export const pnoteLog = (event: string, fields?: Fields): void => {
  console.log(format(event, fields));
};

export const pnoteWarn = (event: string, fields?: Fields): void => {
  console.warn(format(event, fields));
};

export const pnoteError = (event: string, fields?: Fields): void => {
  console.error(format(event, fields));
};
