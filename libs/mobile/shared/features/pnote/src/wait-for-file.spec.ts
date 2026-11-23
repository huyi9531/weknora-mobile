import { waitForCardFile, type CardFileSource } from './wait-for-file';
import type { PNoteFile } from './pure';

type FakeCard = CardFileSource & {
  publish: (files: Array<PNoteFile>) => void;
  refreshCount: () => number;
};

const createCard = (onRefresh?: () => Array<PNoteFile>): FakeCard => {
  let files: Array<PNoteFile> = [];
  const listeners = new Set<() => void>();
  let refreshes = 0;

  return {
    getSnapshot: () => ({ files }),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    refreshFiles: () => {
      refreshes += 1;

      if (onRefresh) {
        files = onRefresh();
      }
    },
    publish: (next) => {
      files = next;
      listeners.forEach((listener) => listener());
    },
    refreshCount: () => refreshes,
  };
};

const note = (name: string): PNoteFile => ({ name, size: 7_200, time: 3 });

describe('waitForCardFile', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves as soon as the card publishes a matching file', async () => {
    const card = createCard();
    const waiting = waitForCardFile(card, { matches: (file) => file.name === 'note-b.opus' });

    card.publish([note('note-a.opus'), note('note-b.opus')]);

    await expect(waiting).resolves.toEqual(note('note-b.opus'));
  });

  it('nudges the card with periodic refreshes until the file shows up', async () => {
    let listed = false;
    const card = createCard(() => (listed ? [note('note-new.opus')] : []));
    const waiting = waitForCardFile(card, { matches: (file) => file.name === 'note-new.opus', pollMs: 2_000 });

    jest.advanceTimersByTime(2_000);
    listed = true;
    jest.advanceTimersByTime(2_000);

    await expect(waiting).resolves.toEqual(note('note-new.opus'));
    expect(card.refreshCount()).toBeGreaterThanOrEqual(2);
  });

  it('gives up with null once the budget elapses', async () => {
    const card = createCard();
    const waiting = waitForCardFile(card, { matches: () => true, budgetMs: 30_000 });

    jest.advanceTimersByTime(29_000);
    await expect(Promise.race([waiting, Promise.resolve('pending')])).resolves.toBe('pending');

    jest.advanceTimersByTime(1_000);
    await expect(waiting).resolves.toBeNull();
  });

  it('stops listening after the budget expires', async () => {
    const card = createCard();
    const waiting = waitForCardFile(card, { matches: () => true, budgetMs: 1_000 });

    jest.advanceTimersByTime(1_000);
    await expect(waiting).resolves.toBeNull();

    // A late file list must not resolve a settled waiter nor throw.
    expect(() => card.publish([note('note-late.opus')])).not.toThrow();
    expect(card.refreshCount()).toBe(1);
  });
});
