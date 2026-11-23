import type { PNoteFile } from './pure';

/**
 * The slice of `PNoteSession` needed to wait for the card to publish a file.
 * Keeping it structural makes the wait testable without the native module.
 */
export interface CardFileSource {
  getSnapshot: () => { files: Array<PNoteFile> };
  subscribe: (listener: () => void) => () => void;
  refreshFiles: () => void;
}

export interface WaitForCardFileOptions {
  matches: (file: PNoteFile) => boolean;
  budgetMs?: number;
  pollMs?: number;
}

// The card writes the file after it acknowledges the stop, and its file list can
// arrive later than the old 5 s polling window. Wait long enough for a slow card
// while still giving up with a message instead of hanging the saving state.
export const CARD_FILE_WAIT_BUDGET_MS = 30_000;
export const CARD_FILE_POLL_MS = 2_000;

/**
 * Resolves with the first card file matching `matches`, or `null` when the budget
 * elapses. The file list event usually arrives on its own after a stop, so this
 * subscribes first and only nudges the card with a refresh as a fallback.
 */
export function waitForCardFile(
  source: CardFileSource,
  { matches, budgetMs = CARD_FILE_WAIT_BUDGET_MS, pollMs = CARD_FILE_POLL_MS }: WaitForCardFileOptions,
): Promise<PNoteFile | null> {
  return new Promise((resolve) => {
    let settled = false;

    const finish = (file: PNoteFile | null): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearInterval(poll);
      clearTimeout(deadline);
      unsubscribe();
      resolve(file);
    };

    const check = (): void => {
      const file = source.getSnapshot().files.find(matches);

      if (file) {
        finish(file);
      }
    };

    const unsubscribe = source.subscribe(check);
    const poll = setInterval(() => {
      source.refreshFiles();
      check();
    }, pollMs);
    const deadline = setTimeout(() => finish(null), budgetMs);

    source.refreshFiles();
    check();
  });
}
