import { request } from './http';
import {
  createRecordingShare,
  getRecordingShare,
  recordingShareMarkdownUrl,
  recordingShareUrl,
  revokeRecordingShare,
} from './recording-shares';

jest.mock('./http', () => ({ request: jest.fn() }));

const requestMock = request as jest.MockedFunction<typeof request>;

const shareFixture = {
  id: 'share-1',
  path: '/share/abcdefghijklmnopqrstuvwxyz012345',
  markdown_path: '/share/abcdefghijklmnopqrstuvwxyz012345.md',
  recording_id: 'rec-1',
  title: '周会',
  expires_at: '2026-12-16T06:00:00Z',
  access_count: 0,
  created_at: '2026-12-09T06:00:00Z',
};

describe('recording share api', () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  it('creates a share with the snapshot body and ttl', async () => {
    requestMock.mockResolvedValue({ success: true, data: shareFixture });

    await expect(
      createRecordingShare({ recordingId: 'rec-1', title: '周会', markdown: '# 周会', ttlDays: 3 }),
    ).resolves.toMatchObject({ id: 'share-1' });

    const [path, init] = requestMock.mock.calls[0];
    expect(path).toBe('/recording-shares');
    expect(init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(String(init?.body))).toEqual({
      recording_id: 'rec-1',
      title: '周会',
      markdown: '# 周会',
      ttl_days: 3,
    });
  });

  it('omits ttl_days so the server default applies', async () => {
    requestMock.mockResolvedValue({ success: true, data: shareFixture });

    await createRecordingShare({ recordingId: 'rec-1', title: '周会', markdown: '# 周会' });

    expect(JSON.parse(String(requestMock.mock.calls[0][1]?.body))).not.toHaveProperty('ttl_days');
  });

  it('returns null when the recording has no live link', async () => {
    requestMock.mockResolvedValue({ success: true, data: [] });

    await expect(getRecordingShare('rec-1')).resolves.toBeNull();
    expect(requestMock).toHaveBeenCalledWith('/recording-shares?recording_id=rec-1');
  });

  it('returns the live link when one exists', async () => {
    requestMock.mockResolvedValue({ success: true, data: [shareFixture] });

    await expect(getRecordingShare('rec-1')).resolves.toMatchObject({ access_count: 0 });
  });

  it('revokes by id', async () => {
    requestMock.mockResolvedValue({ success: true });

    await revokeRecordingShare('share-1');

    expect(requestMock).toHaveBeenCalledWith('/recording-shares/share-1', { method: 'DELETE' });
  });

  it('builds urls from the origin, never from the api mount prefix', () => {
    const url = recordingShareUrl(shareFixture);

    expect(url).toMatch(/^https?:\/\/[^/]+\/share\/abcdefghijklmnopqrstuvwxyz012345$/);
    expect(url).not.toContain('/weknora');
    expect(recordingShareMarkdownUrl(shareFixture)).toBe(`${url}.md`);
  });
});
