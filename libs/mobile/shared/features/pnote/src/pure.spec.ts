import {
  audioCacheKey,
  audioCacheNamespace,
  documentNameForCard,
  formatDuration,
  formatFileSize,
  formatGain,
  isAsrConfigured,
  isBoundCard,
  parseAudioCache,
  parseBattery,
  parseBoundDevice,
  parseCapacity,
  parseConnection,
  parseDeleteResult,
  parseDevice,
  parseDeviceRecordingStatus,
  parseDeviceVersion,
  parseFileList,
  parseGain,
  parseGainResult,
  parsePNoteEvent,
  parseRecordState,
  parseRecordTime,
  parseRecordingFileName,
  parseSn,
  parseTransferState,
  pruneAudioCache,
  upsertAudioCache,
  verifyCardSn,
  type PNoteAudioCacheEntry,
} from './pure';

describe('parsePNoteEvent', () => {
  it('parses a scan event with string values', () => {
    const event = parsePNoteEvent(
      '{"cmd":"1","state":"0","data":{"name":"CB08","address":"D1:A1:D6:00:00:01","productType":"2"}}',
    );

    expect(parseDevice(event)).toEqual({
      name: 'CB08',
      address: 'D1:A1:D6:00:00:01',
      productType: '2',
    });
  });

  it('returns an empty event for malformed JSON', () => {
    const event = parsePNoteEvent('not-json');

    expect(event.cmd).toBe('');
    expect(event.data).toEqual({ raw: 'not-json' });
  });

  it('parses connected and disconnected events', () => {
    expect(
      parseConnection(
        parsePNoteEvent('{"cmd":"2","state":"0","data":{"connect_state":"1","name":"CB08","address":"aa"}}'),
      ),
    ).toEqual({ connected: true, name: 'CB08', address: 'aa' });

    expect(
      parseConnection(parsePNoteEvent('{"cmd":"2","state":"0","data":{"connect_state":"0","name":"CB08"}}')),
    ).toEqual({ connected: false, name: 'CB08', address: undefined });

    expect(parseConnection(parsePNoteEvent('{"cmd":"2","data":{"connect_state":"true"}}'))).toEqual({
      connected: true,
      name: undefined,
      address: undefined,
    });

    expect(
      parseConnection(parsePNoteEvent('{"cmd":"2","data":{"connect_state":"true","name":"null","address":"null"}}')),
    ).toEqual({ connected: true, name: undefined, address: undefined });
  });

  it('normalizes file fields and sorts newest first', () => {
    const files = parseFileList(
      parsePNoteEvent(
        '{"cmd":"4","state":"0","finish":"1","data":[{"size":"4360","time":"2","name":"note20260408-040832.opus"},{"size":30320,"time":15,"name":"note20260408-063435.opus"},{"name":""}]}',
      ),
    );

    expect(files).toEqual([
      { name: 'note20260408-063435.opus', size: 30320, time: 15 },
      { name: 'note20260408-040832.opus', size: 4360, time: 2 },
    ]);
  });

  it('ignores empty file-list packets', () => {
    expect(parseFileList(parsePNoteEvent('{"cmd":"4","state":"0","finish":"1","data":[]}'))).toEqual([]);
    expect(parseFileList(parsePNoteEvent('{"cmd":"3","data":[]}'))).toBeNull();
  });

  it('parses transfer state', () => {
    expect(
      parseTransferState(
        parsePNoteEvent('{"cmd":"5","state":"0","data":{"record_file_state":"4","name":"note.opus"}}'),
      ),
    ).toEqual({ state: 4, name: 'note.opus' });
  });

  it('parses record state and filename', () => {
    expect(
      parseRecordState(parsePNoteEvent('{"cmd":"3","state":"0","data":{"record_state":"1","fileName":"note.opus"}}')),
    ).toEqual({ state: 1, fileName: 'note.opus' });
    expect(parseRecordState(parsePNoteEvent('{"cmd":"3","data":{"record_state":2}}'))).toEqual({
      state: 2,
      fileName: undefined,
    });
    expect(parseRecordState(parsePNoteEvent('{"cmd":"4","data":[]}'))).toBeNull();
  });

  it('parses battery and capacity events', () => {
    expect(parseBattery(parsePNoteEvent('{"cmd":"6","data":{"cbc":"82"}}'))).toBe(82);
    expect(parseBattery(parsePNoteEvent('{"cmd":"6","data":{"cbc":"110"}}'))).toBe(110);
    expect(parseCapacity(parsePNoteEvent('{"cmd":"13","data":{"residueSpace":"1024","totalSpace":8192}}'))).toEqual({
      residueSpace: 1024,
      totalSpace: 8192,
    });
    expect(parseCapacity(parsePNoteEvent('{"cmd":"6","data":{}}'))).toBeNull();
  });

  it('parses the SDK status and device-info events', () => {
    expect(parseDeviceRecordingStatus(parsePNoteEvent('{"cmd":"9","data":{"recordState":"1"}}'))).toEqual({
      recording: true,
    });
    expect(parseDeviceRecordingStatus(parsePNoteEvent('{"cmd":"9","data":{"recordState":2}}'))).toEqual({
      recording: false,
    });
    expect(parseRecordTime(parsePNoteEvent('{"cmd":"10","data":{"recordTime":"42"}}'))).toBe(42);
    expect(parseRecordTime(parsePNoteEvent('{"cmd":"10","data":{"fileLength":7}}'))).toBe(7);
    expect(parseRecordingFileName(parsePNoteEvent('{"cmd":"11","data":{"recordName":"note.opus"}}'))).toBe('note.opus');
    expect(parseSn(parsePNoteEvent('{"cmd":"7","data":{"sn":"SN-1"}}'))).toBe('SN-1');
    expect(parseDeviceVersion(parsePNoteEvent('{"cmd":"17","data":{"version":"1.2.3"}}'))).toBe('1.2.3');
    expect(parseDeleteResult(parsePNoteEvent('{"cmd":"14","data":{"delete_state":0}}'))).toEqual({ success: true });
    expect(parseGain(parsePNoteEvent('{"cmd":"15","data":{"gain":"3"}}'))).toBe(3);
    expect(parseGainResult(parsePNoteEvent('{"cmd":"16","data":{"gain_state":1}}'))).toEqual({ success: false });
    expect(formatGain(1)).toBe('低');
    expect(formatGain(null)).toBe('—');
  });
});

describe('audio cache helpers', () => {
  const entry: PNoteAudioCacheEntry = {
    key: 'aa|note.opus',
    deviceAddress: 'AA',
    fileName: 'note.opus',
    path: '/data/pnote/aa/note.opus.ogg',
    bytes: 10,
    durationSeconds: 1,
    updatedAt: 1,
  };

  it('builds a stable key and native namespace', () => {
    expect(audioCacheKey('D1:A1:D6:00:00:01', 'note.opus')).toBe('d1:a1:d6:00:00:01|note.opus');
    expect(audioCacheNamespace('D1:A1:D6:00:00:01')).toBe('d1-a1-d6-00-00-01');
    expect(audioCacheNamespace('')).toBe('default');
  });

  it('ignores malformed cache data and keeps valid entries', () => {
    expect(parseAudioCache('not-json')).toEqual([]);
    expect(parseAudioCache(JSON.stringify([entry, { key: 'bad' }]))).toEqual([entry]);
  });

  it('upserts and prunes cache entries', () => {
    const updated = { ...entry, bytes: 20 };
    expect(upsertAudioCache([entry], updated)).toEqual([updated]);
    expect(pruneAudioCache([entry], () => true)).toEqual([entry]);
    expect(pruneAudioCache([entry], () => false)).toEqual([]);
  });
});

describe('display helpers', () => {
  it('formats sizes', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB');
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(75)).toBe('01:15');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('uses the card timestamp in the document name', () => {
    expect(documentNameForCard('note20260408-063435.opus')).toBe('录音卡-20260408-063435.ogg');
    expect(documentNameForCard('recording.opus')).toMatch(/^录音卡-\d{8}-\d{6}\.ogg$/);
  });

  it('requires both enabled and a model id', () => {
    expect(isAsrConfigured({ enabled: true, model_id: 'asr-1' })).toBe(true);
    expect(isAsrConfigured({ enabled: true, model_id: '' })).toBe(false);
    expect(isAsrConfigured({ enabled: false, model_id: 'asr-1' })).toBe(false);
    expect(isAsrConfigured()).toBe(false);
  });
});

describe('card binding', () => {
  const bound = { name: 'CB08', address: 'D1:A1:D6:00:00:01', sn: 'SN1' };

  it('parses a stored binding', () => {
    expect(parseBoundDevice(JSON.stringify(bound))).toEqual(bound);
  });

  it('keeps old records without sn as unverified', () => {
    expect(parseBoundDevice(JSON.stringify({ name: 'CB08', address: 'D1:A1:D6:00:00:01' }))).toEqual({
      name: 'CB08',
      address: 'D1:A1:D6:00:00:01',
      sn: null,
    });
  });

  it('falls back to a generic name when the firmware sends none', () => {
    expect(parseBoundDevice(JSON.stringify({ address: 'D1:A1:D6:00:00:01' }))).toEqual({
      name: '录音卡',
      address: 'D1:A1:D6:00:00:01',
      sn: null,
    });
  });

  it('rejects unusable records', () => {
    expect(parseBoundDevice(undefined)).toBeNull();
    expect(parseBoundDevice('')).toBeNull();
    expect(parseBoundDevice('{oops')).toBeNull();
    expect(parseBoundDevice(JSON.stringify({ name: 'CB08', address: 'null' }))).toBeNull();
    expect(parseBoundDevice(JSON.stringify({ name: 'CB08' }))).toBeNull();
  });

  it('matches only the bound address regardless of case', () => {
    expect(isBoundCard(bound, { address: 'D1:A1:D6:00:00:01' })).toBe(true);
    expect(isBoundCard(bound, { address: 'd1:a1:d6:00:00:01' })).toBe(true);
    expect(isBoundCard(bound, { address: ' D1:A1:D6:00:00:01 ' })).toBe(true);
    expect(isBoundCard(bound, { address: 'D1:A1:D6:00:00:02' })).toBe(false);
    expect(isBoundCard(null, { address: 'D1:A1:D6:00:00:01' })).toBe(false);
  });

  it('classifies SN verification', () => {
    expect(verifyCardSn(bound, 'SN1')).toBe('ok');
    expect(verifyCardSn(bound, ' SN1 ')).toBe('ok');
    expect(verifyCardSn(bound, 'SN2')).toBe('mismatch');
    expect(verifyCardSn(bound, null)).toBe('unverified');
    expect(verifyCardSn(bound, '')).toBe('unverified');
    expect(verifyCardSn({ ...bound, sn: null }, 'SN9')).toBe('unverified');
  });

  it('never surfaces the firmware literal "null" as a device name', () => {
    const device = parseDevice({ cmd: '1', state: '0', data: { name: 'null', address: 'D1:A1:D6:00:00:01' } });

    expect(device).toEqual({ name: '录音卡', address: 'D1:A1:D6:00:00:01', productType: undefined });
  });
});
