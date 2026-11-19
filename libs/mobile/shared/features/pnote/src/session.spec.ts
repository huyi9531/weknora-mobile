import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';

import { pnote, subscribePNote } from './native';
import { PNoteSession } from './session';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 33 },
  PermissionsAndroid: {
    PERMISSIONS: { BLUETOOTH_SCAN: 'scan', BLUETOOTH_CONNECT: 'connect', ACCESS_FINE_LOCATION: 'location' },
    RESULTS: { GRANTED: 'granted' },
    requestMultiple: jest.fn().mockResolvedValue({ scan: 'granted', connect: 'granted' }),
    request: jest.fn().mockResolvedValue('granted'),
  },
}));

jest.mock('./native', () => ({
  isPNoteAvailable: jest.fn(() => true),
  subscribePNote: jest.fn(() => jest.fn()),
  pnote: {
    initialize: jest.fn(),
    startSearch: jest.fn(),
    stopSearch: jest.fn(),
    connectDevice: jest.fn(),
    closeConnect: jest.fn(),
    getRecordFileList: jest.fn(),
    getBattery: jest.fn(),
    getCapacity: jest.fn(),
    getRecordState: jest.fn(),
    startRecord: jest.fn(),
    pauseRecord: jest.fn(),
    continueRecord: jest.fn(),
    stopRecord: jest.fn(),
    startTransfer: jest.fn(),
    stopTransfer: jest.fn(),
    deleteFile: jest.fn(),
    syncTime: jest.fn(),
    sendAppShowState: jest.fn(),
    getLastTransfer: jest.fn(),
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/storage', () => ({
  appStorageService: {
    pnoteLastDevice: { get: jest.fn(), set: jest.fn() },
    pnoteTargetKbId: { get: jest.fn(), set: jest.fn() },
  },
}));

const subscriptionHandlers = (): {
  onEvent: (event: unknown) => void;
  onProgress: (progress: unknown) => void;
  onComplete: (result: unknown) => void;
  onError: (error: unknown) => void;
} => {
  const call = (subscribePNote as jest.Mock).mock.calls[0];
  const handlers = call?.[0];

  if (!handlers) {
    throw new Error('subscribePNote was not called');
  }

  return handlers;
};

describe('PNoteSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shares one native subscription across acquired consumers', () => {
    const session = new PNoteSession();
    const releaseFirst = session.acquire();
    const releaseSecond = session.acquire();

    expect(subscribePNote).toHaveBeenCalledTimes(1);

    releaseFirst();
    expect(pnote.closeConnect).not.toHaveBeenCalled();

    releaseSecond();
    expect(pnote.closeConnect).toHaveBeenCalledTimes(1);
  });

  it('marks a device as connected and persists its address', () => {
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    expect(session.getSnapshot().device).toEqual({ name: 'CB08', address: 'D1:A1:D6:00:00:01' });
    expect(session.getSnapshot().phase).toBe('connected');
    expect(appStorageService.pnoteLastDevice.set).toHaveBeenCalled();

    release();
  });

  it('updates recording state and timer from record events', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });
    expect(session.getSnapshot().recordingState).toBe('recording');

    jest.advanceTimersByTime(1000);
    expect(session.getSnapshot().recordingSeconds).toBe(1);

    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '2' } });
    expect(session.getSnapshot().recordingState).toBe('paused');

    release();
  });

  it('connects to the remembered device before scanning', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    await session.autoConnect();

    expect(pnote.connectDevice).toHaveBeenCalledWith('CB08', 'D1:A1:D6:00:00:01');
    expect(pnote.startSearch).not.toHaveBeenCalled();

    release();
  });

  it('keeps the connection when the last consumer leaves during recording', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });

    release();
    expect(pnote.closeConnect).not.toHaveBeenCalled();
    expect(session.getSnapshot().recordingState).toBe('recording');

    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '0' } });
    expect(session.getSnapshot().recordingState).toBe('idle');

    jest.advanceTimersByTime(800);
    expect(pnote.closeConnect).toHaveBeenCalledTimes(1);
  });

  it('starts a scan after permission is granted', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    await session.startScan(false);

    expect(pnote.startSearch).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().phase).toBe('scanning');

    release();
  });
});
