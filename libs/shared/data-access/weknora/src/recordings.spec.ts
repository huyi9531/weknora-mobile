import { File } from 'expo-file-system';
import { refreshAccessToken, WkApiError } from './http';
import { createRecording } from './recordings';
import { getAccessToken } from './secure-store';

const mockUpload = jest.fn();
const mockConstructedUris: Array<string> = [];

jest.mock('expo-file-system', () => ({
  UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  File: class MockFile {
    public readonly uri: string;

    constructor(uri: string) {
      this.uri = uri;
      mockConstructedUris.push(uri);
    }

    public upload(...args: Array<unknown>): unknown {
      return mockUpload(...args);
    }
  },
}));

jest.mock('./http', () => {
  class MockWkApiError extends Error {
    public readonly status: number;
    public readonly details: unknown;

    constructor(status: number, message: string, details?: unknown) {
      super(message);
      this.name = 'WkApiError';
      this.status = status;
      this.details = details;
    }
  }

  return {
    WkApiError: MockWkApiError,
    refreshAccessToken: jest.fn(),
    request: jest.fn(),
    apiErrorMessage: (body: unknown, fallback: string): string => {
      if (body && typeof body === 'object') {
        const error = (body as { error?: unknown }).error;

        if (typeof error === 'string') {
          return error;
        }

        if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
          return (error as { message: string }).message;
        }
      }

      return fallback;
    },
  };
});

jest.mock('./secure-store', () => ({
  getAccessToken: jest.fn(),
  getRefreshToken: jest.fn(),
  saveTokens: jest.fn(),
  clearTokens: jest.fn(),
}));

const getAccessTokenMock = getAccessToken as jest.Mock;
const refreshAccessTokenMock = refreshAccessToken as jest.Mock;

const okBody = JSON.stringify({
  success: true,
  data: {
    id: 'rec-1',
    title: '会议',
    status: 'transcribing',
    source: 'card',
    duration_seconds: 9000,
    file_name: 'rec-1.ogg',
    mime_type: 'audio/ogg',
    file_size: 123,
    exports: [],
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
  },
});

describe('createRecording upload', () => {
  beforeEach(() => {
    mockUpload.mockReset();
    mockConstructedUris.length = 0;
    getAccessTokenMock.mockReset();
    refreshAccessTokenMock.mockReset();
    getAccessTokenMock.mockReturnValue('token-1');
  });

  it('streams the audio through the native multipart upload instead of loading it into JS', async () => {
    mockUpload.mockResolvedValue({ status: 201, body: okBody, headers: {} });

    const created = await createRecording(
      { uri: 'file:///data/note.ogg', name: 'meeting.ogg' },
      {
        id: 'rec-1',
        title: '项目会议',
        durationSeconds: 9000,
        source: 'card',
        deviceId: 'D1:A1:D6:00:00:01',
        cardSn: 'SN-1',
      },
    );

    expect(created.id).toBe('rec-1');
    expect(mockConstructedUris).toEqual(['file:///data/note.ogg']);
    expect(mockUpload).toHaveBeenCalledTimes(1);

    const [url, options] = mockUpload.mock.calls[0] as [string, Record<string, unknown>];

    expect(url).toMatch(/\/api\/v1\/recordings$/);
    expect(options).toMatchObject({
      httpMethod: 'POST',
      uploadType: 1,
      fieldName: 'audio',
      mimeType: 'audio/ogg',
      headers: { Authorization: 'Bearer token-1' },
      parameters: {
        id: 'rec-1',
        title: '项目会议',
        duration_seconds: '9000',
        source: 'card',
        device_id: 'D1:A1:D6:00:00:01',
        card_sn: 'SN-1',
      },
    });
    expect(options.signal).toBeDefined();
    expect(File).toBeDefined();
  });

  it('omits optional card fields for manual uploads', async () => {
    mockUpload.mockResolvedValue({ status: 201, body: okBody, headers: {} });

    await createRecording(
      { uri: 'file:///cache/meeting.mp3', name: 'meeting.mp3' },
      { id: 'rec-2', title: '导入音频', durationSeconds: 60, source: 'upload' },
    );

    const [, options] = mockUpload.mock.calls[0] as [string, Record<string, unknown>];

    expect(options.mimeType).toBe('audio/mpeg');
    expect(options.parameters).toEqual({
      id: 'rec-2',
      title: '导入音频',
      duration_seconds: '60',
      source: 'upload',
    });
  });

  it('refreshes the token once and retries after a 401', async () => {
    mockUpload
      .mockResolvedValueOnce({ status: 401, body: '{"error":{"message":"Unauthorized"}}', headers: {} })
      .mockResolvedValueOnce({ status: 201, body: okBody, headers: {} });
    refreshAccessTokenMock.mockImplementation(async () => {
      getAccessTokenMock.mockReturnValue('token-2');
    });

    await createRecording(
      { uri: 'file:///data/note.ogg', name: 'note.ogg' },
      {
        id: 'rec-1',
        title: '会议',
        durationSeconds: 10,
      },
    );

    expect(refreshAccessTokenMock).toHaveBeenCalledTimes(1);
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect((mockUpload.mock.calls[1][1] as { headers: Record<string, string> }).headers).toEqual({
      Authorization: 'Bearer token-2',
    });
  });

  it('throws the server message for a rejected upload', async () => {
    mockUpload.mockResolvedValue({
      status: 400,
      body: '{"success":false,"error":{"code":1010,"message":"当前版本支持 12 小时内的录音"}}',
      headers: {},
    });

    const failure = createRecording(
      { uri: 'file:///data/note.ogg', name: 'note.ogg' },
      {
        id: 'rec-1',
        title: '会议',
        durationSeconds: 50000,
      },
    );

    await expect(failure).rejects.toThrow('当前版本支持 12 小时内的录音');
    await expect(failure).rejects.toBeInstanceOf(WkApiError);
    expect(refreshAccessTokenMock).not.toHaveBeenCalled();
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
});
