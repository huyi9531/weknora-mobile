import {
  documentNameForCard,
  formatDuration,
  formatFileSize,
  isAsrConfigured,
  parseConnection,
  parseDevice,
  parseFileList,
  parseBattery,
  parseCapacity,
  parsePNoteEvent,
  parseRecordState,
  parseTransferState,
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
