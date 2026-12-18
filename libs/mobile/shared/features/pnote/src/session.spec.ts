import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import { bindCard, lookupCard, unbindCard } from '@open-webui-react-native/shared/data-access/weknora';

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
    isBluetoothEnabled: jest.fn(() => true),
    startSearch: jest.fn(),
    stopSearch: jest.fn(),
    connectDevice: jest.fn(),
    closeConnect: jest.fn(),
    getRecordFileList: jest.fn(),
    getBattery: jest.fn(),
    getCapacity: jest.fn(),
    getRecordState: jest.fn(),
    getSn: jest.fn(),
    getRecordingFileName: jest.fn(),
    getRecordingTime: jest.fn(),
    getDeviceVersion: jest.fn(),
    getDeviceGain: jest.fn(),
    setDeviceGain: jest.fn(),
    startRecord: jest.fn(),
    pauseRecord: jest.fn(),
    continueRecord: jest.fn(),
    stopRecord: jest.fn(),
    startTransfer: jest.fn(),
    stopTransfer: jest.fn(),
    scheduleIdleDisconnect: jest.fn(),
    cancelIdleDisconnect: jest.fn(),
    deleteFile: jest.fn(),
    deleteAllFiles: jest.fn(),
    syncTime: jest.fn(),
    sendAppShowState: jest.fn(),
    getLastTransfer: jest.fn(),
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/storage', () => ({
  appStorageService: {
    pnoteLastDevice: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
    pnoteTargetKbId: { get: jest.fn(), set: jest.fn() },
    pnoteAudioCache: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
  },
}));

jest.mock('@open-webui-react-native/shared/data-access/weknora', () => ({
  bindCard: jest.fn(),
  lookupCard: jest.fn(),
  unbindCard: jest.fn(),
  weknoraAuth$: { peek: jest.fn(() => ({ user: { id: 'user-1' }, tenant: { id: 1 } })) },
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
    (lookupCard as jest.Mock).mockResolvedValue('unbound');
    (bindCard as jest.Mock).mockImplementation(async (input: { sn?: string | null; mac: string; name?: string }) => ({
      sn: input.sn ?? '',
      mac: input.mac,
      device_name: input.name ?? '',
      bound_at: new Date().toISOString(),
    }));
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

  it('shows a freshly connected card as binding until the server registers it', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    expect(session.getSnapshot().device).toEqual({ name: 'CB08', address: 'D1:A1:D6:00:00:01' });
    expect(session.getSnapshot().phase).toBe('binding');
    expect(bindCard).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(3001);

    expect(bindCard).toHaveBeenCalledWith({ sn: null, mac: 'D1:A1:D6:00:00:01', name: 'CB08' });
    expect(['connected', 'listing']).toContain(session.getSnapshot().phase);
    expect(appStorageService.pnoteLastDevice.set).toHaveBeenCalled();

    release();
  });

  it('hydrates the bound card from storage, tolerating old records', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    expect(session.getSnapshot().boundDevice).toEqual({
      name: 'CB08',
      address: 'D1:A1:D6:00:00:01',
      sn: null,
      ownerUserId: undefined,
      boundAt: undefined,
    });

    release();
  });

  it('treats a corrupt binding record as unbound', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue('{oops');
    const session = new PNoteSession();
    const release = session.acquire();

    expect(session.getSnapshot().boundDevice).toBeNull();

    release();
  });

  it('writes sn and owner into the local binding after registration', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    subscriptionHandlers().onEvent({ cmd: '7', state: '0', data: { sn: 'SN-NEW' } });
    await jest.advanceTimersByTimeAsync(0);

    const lastWrite = (appStorageService.pnoteLastDevice.set as jest.Mock).mock.calls.at(-1);
    expect(JSON.parse(String(lastWrite?.[0]))).toMatchObject({
      name: 'CB08',
      address: 'D1:A1:D6:00:00:01',
      sn: 'SN-NEW',
      ownerUserId: 'user-1',
    });
    expect(session.getSnapshot().boundDevice).toMatchObject({ sn: 'SN-NEW', ownerUserId: 'user-1' });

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

  it('scans without auto-connecting when no card is bound yet', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    await session.autoConnect();

    expect(pnote.startSearch).toHaveBeenCalledTimes(1);
    expect(pnote.connectDevice).not.toHaveBeenCalled();

    subscriptionHandlers().onEvent({
      cmd: '1',
      state: '0',
      data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    expect(pnote.connectDevice).not.toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('idle');

    release();
  });

  it('ignores a different card while waiting for the bound one', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    await session.autoConnect();
    expect(pnote.connectDevice).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(5001);
    expect(pnote.startSearch).toHaveBeenCalled();

    subscriptionHandlers().onEvent({
      cmd: '1',
      state: '0',
      data: { name: 'CB08', address: 'D1:A1:D6:00:00:02' },
    });

    expect(pnote.connectDevice).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().phase).toBe('scanning');

    release();
  });

  it('connects as soon as the bound card appears', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    await session.autoConnect();
    await jest.advanceTimersByTimeAsync(5001);

    subscriptionHandlers().onEvent({
      cmd: '1',
      state: '0',
      data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    expect(pnote.connectDevice).toHaveBeenCalledTimes(2);
    expect(pnote.connectDevice).toHaveBeenLastCalledWith('CB08', 'D1:A1:D6:00:00:01');

    release();
  });

  it('refuses to connect a card that is not the bound one', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:02' });

    expect(pnote.connectDevice).not.toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('error');
    expect(session.getSnapshot().error).toContain('不是你绑定的录音卡');
    expect(session.getSnapshot().device).toBeNull();

    release();
  });

  it('registers a card on the first explicit connection', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01' });
    expect(pnote.connectDevice).toHaveBeenCalledWith('CB08', 'D1:A1:D6:00:00:01');

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    // Not usable until the server confirms ownership.
    expect(session.getSnapshot().phase).toBe('binding');

    await jest.advanceTimersByTimeAsync(3001);

    expect(bindCard).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().boundDevice).toMatchObject({
      name: 'CB08',
      address: 'D1:A1:D6:00:00:01',
      ownerUserId: 'user-1',
    });

    release();
  });

  it('drops a connection that reports a different card than the bound one', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:02' },
    });

    expect(pnote.closeConnect).toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('error');
    expect(appStorageService.pnoteLastDevice.set).not.toHaveBeenCalled();

    release();
  });

  it('registers with the SN the card reports', async () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01' });
    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '7', state: '0', data: { sn: 'SN-NEW' } });
    await jest.advanceTimersByTimeAsync(0);

    expect(bindCard).toHaveBeenCalledWith({ sn: 'SN-NEW', mac: 'D1:A1:D6:00:00:01', name: 'CB08' });
    expect(session.getSnapshot().boundDevice?.sn).toBe('SN-NEW');

    release();
  });

  it('registers a locally bound card the server does not know yet', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN-LOCAL' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'unbound' });
    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    subscriptionHandlers().onEvent({ cmd: '7', state: '0', data: { sn: 'SN-LOCAL' } });
    await jest.advanceTimersByTimeAsync(0);

    expect(bindCard).toHaveBeenCalledWith({ sn: 'SN-LOCAL', mac: 'D1:A1:D6:00:00:01', name: 'CB08' });
    expect(session.getSnapshot().boundDevice?.sn).toBe('SN-LOCAL');

    release();
  });

  it('drops the local binding when the server says the card is someone else’s', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    (lookupCard as jest.Mock).mockResolvedValue('other');
    const session = new PNoteSession();
    const release = session.acquire();

    await session.startScan(false);
    subscriptionHandlers().onEvent({
      cmd: '1',
      state: '0',
      data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    await jest.advanceTimersByTimeAsync(400);

    expect(session.getSnapshot().boundDevice).toBeNull();
    expect(session.getSnapshot().notice).toContain('已绑定其他账号');
    expect(session.getSnapshot().devices[0]?.cardState).toBe('other');

    release();
  });

  it('keeps a bound card whose SN matches', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '7', state: '0', data: { sn: 'SN1' } });

    expect(session.getSnapshot().phase).toBe('connected');
    expect(pnote.closeConnect).not.toHaveBeenCalled();

    release();
  });

  it('drops a bound card whose SN differs', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '7', state: '0', data: { sn: 'SN2' } });

    expect(pnote.closeConnect).toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('error');
    expect(session.getSnapshot().error).toContain('不是已绑定的录音卡');
    expect(session.getSnapshot().files).toEqual([]);

    release();
  });

  it('lets the card stay usable when the SN never arrives', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    jest.advanceTimersByTime(3001);

    expect(session.getSnapshot().phase).not.toBe('error');
    expect(session.getSnapshot().notice).toContain('未能核验');
    expect(pnote.closeConnect).not.toHaveBeenCalled();

    release();
  });

  it('does not interrupt an active recording on SN mismatch', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });
    handlers.onEvent({ cmd: '7', state: '0', data: { sn: 'SN2' } });

    expect(session.getSnapshot().recordingState).toBe('recording');
    expect(pnote.closeConnect).not.toHaveBeenCalled();

    release();
  });

  it('explains a connection timeout as a possibly occupied card', () => {
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01' });
    jest.advanceTimersByTime(12001);

    expect(session.getSnapshot().error).toContain('被其他手机占用');

    release();
  });

  it('points a scan timeout at changing the card when one is already bound', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    await session.autoConnect();
    await jest.advanceTimersByTimeAsync(5001);
    await jest.advanceTimersByTimeAsync(15001);

    expect(session.getSnapshot().error).toContain('没有发现你绑定的录音卡');
    expect(session.getSnapshot().error).toContain('更换录音卡');

    release();
  });

  it('releases the card on the server before clearing it locally', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    await session.forgetDevice();

    expect(unbindCard).toHaveBeenCalledWith({ sn: 'SN1', mac: 'D1:A1:D6:00:00:01' });
    expect(appStorageService.pnoteLastDevice.remove).toHaveBeenCalled();
    expect(session.getSnapshot().boundDevice).toBeNull();
    expect(session.getSnapshot().notice).toContain('已解除绑定');

    release();
  });

  it('refuses to unbind while a recording is running', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    subscriptionHandlers().onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });

    await session.forgetDevice();

    expect(session.getSnapshot().boundDevice).not.toBeNull();
    expect(session.getSnapshot().error).toContain('请先停止录音');

    release();
  });

  it('resolves card ownership from the server after scanning', async () => {
    (lookupCard as jest.Mock).mockResolvedValue('mine');
    const session = new PNoteSession();
    const release = session.acquire();

    await session.startScan(false);
    subscriptionHandlers().onEvent({
      cmd: '1',
      state: '0',
      data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    await jest.advanceTimersByTimeAsync(400);

    expect(lookupCard).toHaveBeenCalledWith('D1:A1:D6:00:00:01');
    expect(session.getSnapshot().devices[0]?.cardState).toBe('mine');

    release();
  });

  it('never connects to a card bound to another account', () => {
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:02', cardState: 'other' });

    expect(pnote.connectDevice).not.toHaveBeenCalled();
    expect(session.getSnapshot().error).toContain('已绑定其他账号');

    release();
  });

  it('disconnects when registration reports the card belongs to someone else', async () => {
    (bindCard as jest.Mock).mockRejectedValue(Object.assign(new Error('card_bound_to_other'), { status: 409 }));
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    subscriptionHandlers().onEvent({ cmd: '7', state: '0', data: { sn: 'SN-X' } });
    await jest.advanceTimersByTimeAsync(0);

    expect(pnote.closeConnect).toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('error');
    expect(session.getSnapshot().error).toContain('已绑定其他账号');
    expect(session.getSnapshot().boundDevice).toBeNull();

    release();
  });

  it('allows the remembered card when the ownership lookup fails offline', () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'unknown' });

    expect(pnote.connectDevice).toHaveBeenCalledWith('CB08', 'D1:A1:D6:00:00:01');

    release();
  });

  it('refuses an unknown card offline when nothing is bound', () => {
    const session = new PNoteSession();
    const release = session.acquire();

    session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'unknown' });

    expect(pnote.connectDevice).not.toHaveBeenCalled();
    expect(session.getSnapshot().error).toContain('需要联网');

    release();
  });

  it('keeps the local binding when the server refuses to release it', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    (unbindCard as jest.Mock).mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
    const session = new PNoteSession();
    const release = session.acquire();

    await expect(session.forgetDevice()).resolves.toBe(false);
    expect(session.getSnapshot().boundDevice).not.toBeNull();
    expect(session.getSnapshot().error).toContain('解除绑定失败');

    release();
  });

  it('treats an already released card as unbound', async () => {
    (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' }),
    );
    (unbindCard as jest.Mock).mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }));
    const session = new PNoteSession();
    const release = session.acquire();

    await expect(session.forgetDevice()).resolves.toBe(true);
    expect(session.getSnapshot().boundDevice).toBeNull();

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

  it('puts an idle connected card to sleep after five minutes in the foreground', () => {
    const session = new PNoteSession();
    const release = session.acquire();

    subscriptionHandlers().onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });

    jest.advanceTimersByTime(5 * 60 * 1000 + 1_000);

    expect(pnote.closeConnect).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().sleeping).toBe(true);
    expect(session.getSnapshot().device).toBeNull();
    release();
  });

  it('does not sleep while recording', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });

    jest.advanceTimersByTime(5 * 60 * 1000 + 1_000);

    expect(pnote.closeConnect).not.toHaveBeenCalled();
    expect(session.getSnapshot().sleeping).toBe(false);
    release();
  });

  it('keeps the card awake for five minutes after recording stops in the foreground', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '0' } });
    jest.advanceTimersByTime(800);

    // Foreground: a user who stops a recording is likely to start another one.
    jest.advanceTimersByTime(60 * 1000);
    expect(pnote.closeConnect).not.toHaveBeenCalled();

    jest.advanceTimersByTime(4 * 60 * 1000);
    expect(pnote.closeConnect).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().sleeping).toBe(true);
    release();
  });

  it('sleeps one minute after recording stops while backgrounded', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    session.setForeground(false);
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '1' } });
    handlers.onEvent({ cmd: '3', state: '0', data: { record_state: '0' } });
    jest.advanceTimersByTime(800);
    jest.advanceTimersByTime(60 * 1000);

    expect(pnote.closeConnect).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().sleeping).toBe(true);
    release();
  });

  it('restores recording status, time, name and device info from SDK events', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({ cmd: '9', state: '0', data: { recordState: '1' } });
    expect(session.getSnapshot().recordingState).toBe('recording');

    handlers.onEvent({ cmd: '10', state: '0', data: { recordTime: '42' } });
    expect(session.getSnapshot().recordingSeconds).toBe(42);

    handlers.onEvent({ cmd: '11', state: '0', data: { recordName: 'note-current.opus' } });
    expect(session.getSnapshot().recordingFileName).toBe('note-current.opus');

    handlers.onEvent({ cmd: '7', state: '0', data: { sn: 'SN-1' } });
    handlers.onEvent({ cmd: '17', state: '0', data: { version: '1.2.3' } });
    handlers.onEvent({ cmd: '15', state: '0', data: { gain: '2' } });

    expect(session.getSnapshot().sn).toBe('SN-1');
    expect(session.getSnapshot().deviceVersion).toBe('1.2.3');
    expect(session.getSnapshot().gain).toBe(2);

    release();
  });

  it('waits for cmd:14 before removing deleted files', async () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    handlers.onEvent({
      cmd: '4',
      state: '0',
      finish: '1',
      data: [{ name: 'note.opus', size: 100, time: 1 }],
    });

    const deletion = session.deleteFiles(['note.opus']);
    expect(pnote.deleteFile).toHaveBeenCalledWith('note.opus');
    expect(session.getSnapshot().files).toHaveLength(1);

    handlers.onEvent({ cmd: '14', state: '0', data: { delete_state: '0' } });

    await expect(deletion).resolves.toBe(true);
    expect(session.getSnapshot().files).toEqual([]);

    release();
  });

  it('confirms gain changes only after cmd:16 succeeds', () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();

    handlers.onEvent({
      cmd: '2',
      state: '0',
      data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
    });
    session.setGain(3);

    expect(pnote.setDeviceGain).toHaveBeenCalledWith(3);
    expect(session.getSnapshot().gain).toBeNull();
    expect(session.getSnapshot().gainSaving).toBe(true);

    handlers.onEvent({ cmd: '16', state: '0', data: { gain_state: '0' } });

    expect(session.getSnapshot().gain).toBe(3);
    expect(session.getSnapshot().gainSaving).toBe(false);

    release();
  });

  it('aborts a transfer that stops reporting progress', async () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
    const settled = promise.catch((error: Error) => error.message);

    jest.advanceTimersByTime(59_000);
    expect(session.getSnapshot().transfer).toEqual({ name: 'note.opus', bytes: 0, total: 7_200 });

    jest.advanceTimersByTime(1_000);

    await expect(settled).resolves.toBe('录音传输超时');
    expect(pnote.stopTransfer).toHaveBeenCalledWith('note.opus');
    expect(session.getSnapshot().transfer).toBeNull();

    release();
  });

  it('keeps a long transfer alive while progress keeps arriving', async () => {
    const session = new PNoteSession();
    const release = session.acquire();
    const handlers = subscriptionHandlers();
    const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
    let settled = false;
    void promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    // Five minutes of steady progress, well past the old fixed 180 s ceiling.
    for (let tick = 1; tick <= 10; tick += 1) {
      jest.advanceTimersByTime(30_000);
      handlers.onProgress({ name: 'note.opus', bytes: tick * 600, total: 7_200 });
    }

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(session.getSnapshot().transfer).toMatchObject({ bytes: 6_000 });

    jest.advanceTimersByTime(60_000);

    await expect(promise.catch((error: Error) => error.message)).resolves.toBe('录音传输超时');

    release();
  });

  it('starts a scan after permission is granted', async () => {
    const session = new PNoteSession();
    const release = session.acquire();

    await session.startScan(false);

    expect(pnote.startSearch).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().phase).toBe('scanning');

    release();
  });

  describe('card sync while the app is in the background', () => {
    const boundCard = JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' });

    const connectBoundCard = (session: PNoteSession): void => {
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
    };

    beforeEach(() => {
      (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(boundCard);
    });

    it('does not arm the idle disconnect while a card sync owns the connection', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      session.setBackgroundSync(true);
      (pnote.scheduleIdleDisconnect as jest.Mock).mockClear();
      session.setForeground(false);

      expect(pnote.scheduleIdleDisconnect).not.toHaveBeenCalled();
      expect(pnote.cancelIdleDisconnect).toHaveBeenCalled();

      release();
    });

    it('still arms the idle disconnect when the background is not a card sync', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      session.setForeground(false);

      expect(pnote.scheduleIdleDisconnect).toHaveBeenCalledWith(60_000);

      release();
    });

    it('keeps the card connected when returning to the foreground during a card sync', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);
      (pnote.closeConnect as jest.Mock).mockClear();

      session.setBackgroundSync(true);
      session.setForeground(false);
      jest.advanceTimersByTime(61_000);
      session.setForeground(true);

      // A long transfer can spend minutes waiting for the card's file list;
      // coming back to the foreground must not tear the session down.
      expect(pnote.closeConnect).not.toHaveBeenCalled();
      expect(session.getSnapshot().device).not.toBeNull();

      release();
    });

    it('rejects the in-flight transfer when the card disconnects', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      subscriptionHandlers().onEvent({ cmd: '2', state: '1', data: { connect_state: 'false' } });

      await expect(settled).resolves.toBe('录音卡连接已断开，请重新连接后再同步');
      expect(session.getSnapshot().transfer).toBeNull();

      release();
    });

    it('rejects the in-flight transfer when the user disconnects', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      session.disconnect();

      await expect(settled).resolves.toBe('录音卡连接已断开，请重新连接后再同步');

      release();
    });

    it('holds the card file list back until the card finishes sending it', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });

      // A first packet: the firmware has been observed to report files it already
      // deleted, then correct itself. Rendering it would flash stale rows.
      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [
          { name: 'note20261120-211000.opus', size: 1_000, time: 10 },
          { name: 'note20261204-110100.opus', size: 2_000, time: 20 },
        ],
      });

      expect(session.getSnapshot().files).toHaveLength(2);
      expect(session.getSnapshot().filesSettled).toBe(false);

      subscriptionHandlers().onEvent({ cmd: '4', state: '0', data: [], finish: '1' });

      expect(session.getSnapshot().filesSettled).toBe(true);

      release();
    });

    it('accumulates file-list chunks until the card finishes sending', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });

      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [
          { name: 'note20261215-123507.opus', size: 2_780_840, time: 1_390 },
          { name: 'note20261216-115043.opus', size: 50_640, time: 25 },
        ],
      });
      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [
          { name: 'note20261215-094308.opus', size: 14_569_120, time: 7_284 },
          { name: 'note20261216-113645.opus', size: 1_674_840, time: 837 },
        ],
      });

      expect(session.getSnapshot().files.map((file) => file.name)).toEqual([
        'note20261216-115043.opus',
        'note20261216-113645.opus',
        'note20261215-123507.opus',
        'note20261215-094308.opus',
      ]);
      expect(session.getSnapshot().filesSettled).toBe(false);

      subscriptionHandlers().onEvent({ cmd: '4', state: '0', data: [], finish: '1' });

      expect(session.getSnapshot().files).toHaveLength(4);
      expect(session.getSnapshot().filesSettled).toBe(true);

      release();
    });

    it('resets the accumulated file-list chunks when a new refresh starts', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
      await jest.advanceTimersByTimeAsync(400);
      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [{ name: 'note20261215-094308.opus', size: 14_569_120, time: 7_284 }],
      });
      subscriptionHandlers().onEvent({ cmd: '4', state: '0', data: [], finish: '1' });

      session.refreshFiles();
      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [{ name: 'note20261216-113645.opus', size: 1_674_840, time: 837 }],
      });

      expect(session.getSnapshot().files.map((file) => file.name)).toEqual(['note20261216-113645.opus']);

      release();
    });

    it('settles a file list whose firmware never sends the finish marker', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
      // The connection triggers a list refresh 300 ms in; answer it like the card does.
      await jest.advanceTimersByTimeAsync(400);
      subscriptionHandlers().onEvent({
        cmd: '4',
        state: '0',
        data: [{ name: 'note20261207-104729.opus', size: 2_999_080, time: 1499 }],
      });

      expect(session.getSnapshot().filesSettled).toBe(false);

      await jest.advanceTimersByTimeAsync(2_100);

      expect(session.getSnapshot().filesSettled).toBe(true);

      release();
    });

    it('reports whether the app went to the background since a timestamp', () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const startedAt = Date.now();

      expect(session.wasBackgroundedSince(startedAt)).toBe(false);

      session.setForeground(false);
      expect(session.wasBackgroundedSince(startedAt)).toBe(true);

      jest.advanceTimersByTime(5_000);
      session.setForeground(true);
      expect(session.wasBackgroundedSince(Date.now())).toBe(false);

      release();
    });
  });

  describe('one card, one account', () => {
    const boundCard = (ownerUserId?: string): string =>
      JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1', ownerUserId });

    const connectBoundCard = (session: PNoteSession): void => {
      session.connect({ name: 'CB08', address: 'D1:A1:D6:00:00:01', cardState: 'mine' });
      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
    };

    it('forgets a card another account bound on this phone', () => {
      (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(boundCard('user-2'));
      const session = new PNoteSession();
      const release = session.acquire();

      expect(appStorageService.pnoteLastDevice.remove).toHaveBeenCalled();
      expect(session.getSnapshot().boundDevice).toBeNull();

      release();
    });

    it('re-registers a locally bound card on every connection', async () => {
      (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(boundCard('user-1'));
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      expect(session.getSnapshot().phase).toBe('connected');
      expect(bindCard).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(3001);

      // A local binding is an offline cache, never proof the server knows it.
      expect(bindCard).toHaveBeenCalledTimes(1);
      expect(session.getSnapshot().boundDevice).toMatchObject({ ownerUserId: 'user-1' });

      release();
    });

    it('drops the card when the server says it belongs to another account', async () => {
      (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(boundCard('user-1'));
      (bindCard as jest.Mock).mockRejectedValue(Object.assign(new Error('已绑定其他账号'), { status: 409 }));
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      await jest.advanceTimersByTimeAsync(3001);

      expect(pnote.closeConnect).toHaveBeenCalled();
      expect(session.getSnapshot().boundDevice).toBeNull();
      expect(session.getSnapshot().phase).toBe('error');

      release();
    });

    it('still binds a new card when the server has no card registry yet', async () => {
      // An app update can reach users before the backend does; a 404 on /cards/*
      // must not brick card binding.
      (lookupCard as jest.Mock).mockRejectedValue(Object.assign(new Error('404'), { status: 404 }));
      (bindCard as jest.Mock).mockRejectedValue(Object.assign(new Error('404'), { status: 404 }));
      const session = new PNoteSession();
      const release = session.acquire();

      await session.startScan(false);
      subscriptionHandlers().onEvent({
        cmd: '1',
        state: '0',
        data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
      await jest.advanceTimersByTimeAsync(400);

      expect(session.getSnapshot().devices[0]?.cardState).toBe('unknown');
      session.connect(session.getSnapshot().devices[0]);
      expect(session.getSnapshot().phase).toBe('connecting');

      subscriptionHandlers().onEvent({
        cmd: '2',
        state: '0',
        data: { connect_state: 'true', name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
      await jest.advanceTimersByTimeAsync(3001);

      expect(session.getSnapshot().phase).not.toBe('error');
      expect(session.getSnapshot().boundDevice).toMatchObject({ address: 'D1:A1:D6:00:00:01' });
      expect(session.getSnapshot().registrationUnverified).toBe(true);

      release();
    });

    it('refuses a new card when the registry is broken rather than missing', async () => {
      (lookupCard as jest.Mock).mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
      const session = new PNoteSession();
      const release = session.acquire();

      await session.startScan(false);
      subscriptionHandlers().onEvent({
        cmd: '1',
        state: '0',
        data: { name: 'CB08', address: 'D1:A1:D6:00:00:01' },
      });
      await jest.advanceTimersByTimeAsync(400);

      session.connect(session.getSnapshot().devices[0]);

      expect(session.getSnapshot().phase).toBe('error');
      expect(session.getSnapshot().error).toContain('HTTP 500');
      expect(session.getSnapshot().registrationUnverified).toBe(false);

      release();
    });

    it('keeps a locally bound card usable when the registration is offline', async () => {
      (appStorageService.pnoteLastDevice.get as jest.Mock).mockReturnValue(boundCard('user-1'));
      (bindCard as jest.Mock).mockRejectedValue(new Error('network unavailable'));
      const session = new PNoteSession();
      const release = session.acquire();
      connectBoundCard(session);

      await jest.advanceTimersByTimeAsync(3001);

      expect(pnote.closeConnect).not.toHaveBeenCalled();
      expect(['connected', 'listing']).toContain(session.getSnapshot().phase);
      expect(session.getSnapshot().boundDevice).not.toBeNull();

      release();
    });
  });

  describe('transfer cleanup and error attribution', () => {
    const card = { name: 'CB08', address: 'D1:A1:D6:00:00:01' } as const;

    const connectCard = (session: PNoteSession): void => {
      session.connect({ ...card, cardState: 'mine' });
      subscriptionHandlers().onEvent({ cmd: '2', state: '0', data: { connect_state: 'true', ...card } });
    };

    it('keeps the active transfer when a stale error names another file', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const handlers = subscriptionHandlers();
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      let settled = false;
      void promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );

      handlers.onError({ name: 'older.opus', message: 'previous transfer replaced' });
      await Promise.resolve();

      expect(settled).toBe(false);
      expect(session.getSnapshot().error).toBe('');
      expect(session.getSnapshot().transfer).toEqual({ name: 'note.opus', bytes: 0, total: 7_200 });

      handlers.onComplete({ name: 'note.opus', path: '/tmp/note.ogg', bytes: 7_200, format: 'ogg' });
      await expect(promise).resolves.toMatchObject({ name: 'note.opus' });

      release();
    });

    it('stops the native transfer when the app leaves the foreground', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      session.setForeground(false);

      await expect(settled).resolves.toBe('App 已进入后台');
      expect(pnote.stopTransfer).toHaveBeenCalledWith('note.opus');
      expect(session.getSnapshot().transfer).toBeNull();

      release();
    });

    it('stops the native transfer when the page releases the session', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      release();

      await expect(settled).resolves.toBe('页面已关闭');
      expect(pnote.stopTransfer).toHaveBeenCalledWith('note.opus');
    });

    it('stops the native transfer when the card disconnects mid-transfer', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectCard(session);
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      subscriptionHandlers().onEvent({ cmd: '2', state: '1', data: { connect_state: 'false' } });

      await expect(settled).resolves.toBe('录音卡连接已断开，请重新连接后再同步');
      expect(pnote.stopTransfer).toHaveBeenCalledWith('note.opus');

      release();
    });

    it('stops the native transfer when the user disconnects mid-transfer', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      connectCard(session);
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      session.disconnect();

      await expect(settled).resolves.toBe('录音卡连接已断开，请重新连接后再同步');
      expect(pnote.stopTransfer).toHaveBeenCalledWith('note.opus');

      release();
    });

    it('ignores a late error for a transfer the session already abandoned', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      session.setForeground(false);
      await expect(settled).resolves.toBe('App 已进入后台');

      subscriptionHandlers().onError({ name: 'note.opus', message: 'previous transfer replaced' });

      expect(session.getSnapshot().error).toBe('');
      expect(session.getSnapshot().transfer).toBeNull();

      release();
    });

    it('still fails the active transfer when its own error arrives', async () => {
      const session = new PNoteSession();
      const release = session.acquire();
      const promise = session.transferFile({ name: 'note.opus', size: 7_200, time: 3 });
      const settled = promise.catch((error: Error) => error.message);

      subscriptionHandlers().onError({ name: 'note.opus', message: 'record_file_state=1' });

      await expect(settled).resolves.toBe('录音卡上找不到这个文件，请刷新文件列表。');
      expect(session.getSnapshot().transfer).toBeNull();
      expect(session.getSnapshot().error).toBe('录音卡上找不到这个文件，请刷新文件列表。');

      release();
    });
  });

  describe('error attribution and the bluetooth gate', () => {
    const card = { name: 'CB08', address: 'D1:A1:D6:00:00:01' } as const;

    it('reports a failed attempt, not a disconnect, when the card never connected', () => {
      const session = new PNoteSession();
      const release = session.acquire();

      // The vendor SDK reports a refused/aborted connectGatt as connect_state=0,
      // so this packet alone cannot mean "it disconnected".
      subscriptionHandlers().onEvent({ cmd: '2', state: '0', data: { connect_state: '0' } });

      expect(session.getSnapshot().device).toBeNull();
      expect(session.getSnapshot().error).toContain('连接失败');
      expect(session.getSnapshot().error).not.toContain('已断开');

      release();
    });

    it('still reports a disconnect after a real connection', () => {
      const session = new PNoteSession();
      const release = session.acquire();

      session.connect({ ...card, cardState: 'mine' });
      subscriptionHandlers().onEvent({ cmd: '2', state: '0', data: { connect_state: 'true', ...card } });
      subscriptionHandlers().onEvent({ cmd: '2', state: '0', data: { connect_state: '0' } });

      expect(session.getSnapshot().error).toBe('录音卡连接已断开，请重新连接。');

      release();
    });

    it('keeps the idle sleep silent', () => {
      const session = new PNoteSession();
      const release = session.acquire();

      session.connect({ ...card, cardState: 'mine' });
      subscriptionHandlers().onEvent({ cmd: '2', state: '0', data: { connect_state: 'true', ...card } });
      jest.advanceTimersByTime(5 * 60 * 1000 + 1_000);

      expect(session.getSnapshot().sleeping).toBe(true);
      expect(session.getSnapshot().error).toBe('');

      release();
    });

    it('does not open a BLE connection while the phone bluetooth is off', () => {
      (pnote.isBluetoothEnabled as jest.Mock).mockReturnValue(false);
      const session = new PNoteSession();
      const release = session.acquire();

      session.connect({ ...card, cardState: 'mine' });

      expect(pnote.connectDevice).not.toHaveBeenCalled();
      expect(session.getSnapshot().phase).toBe('error');
      expect(session.getSnapshot().error).toContain('蓝牙');

      release();
    });

    it('does not start searching while the phone bluetooth is off', async () => {
      (pnote.isBluetoothEnabled as jest.Mock).mockReturnValue(false);
      const session = new PNoteSession();
      const release = session.acquire();

      await session.startScan(false);

      expect(pnote.startSearch).not.toHaveBeenCalled();
      expect(session.getSnapshot().error).toContain('蓝牙');

      release();
    });

    it('connects anyway when the adapter state cannot be read', () => {
      (pnote.isBluetoothEnabled as jest.Mock).mockImplementation(() => {
        throw new Error('bridge missing');
      });
      const session = new PNoteSession();
      const release = session.acquire();

      session.connect({ ...card, cardState: 'mine' });

      // A state we cannot read must never block a card that would have connected.
      expect(pnote.connectDevice).toHaveBeenCalledWith('CB08', 'D1:A1:D6:00:00:01');

      release();
    });
  });
});
