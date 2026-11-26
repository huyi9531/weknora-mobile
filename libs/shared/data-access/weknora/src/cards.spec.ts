import { bindCard, listMyCards, lookupCard, unbindCard } from './cards';
import { request } from './http';

jest.mock('./http', () => ({ request: jest.fn() }));

const requestMock = request as jest.MockedFunction<typeof request>;

describe('card ownership api', () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  it('looks a card up by mac', async () => {
    requestMock.mockResolvedValue({ success: true, data: { state: 'other' } });

    await expect(lookupCard('D1:A1:D6:00:00:01')).resolves.toBe('other');
    expect(requestMock).toHaveBeenCalledWith('/cards/lookup?mac=D1%3AA1%3AD6%3A00%3A00%3A01');
  });

  it('treats an unknown state as unbound', async () => {
    requestMock.mockResolvedValue({ success: true, data: {} });

    await expect(lookupCard('D1:A1:D6:00:00:01')).resolves.toBe('unbound');
  });

  it('binds with sn, mac and name', async () => {
    requestMock.mockResolvedValue({
      success: true,
      data: { sn: 'SN-1', mac: 'D1:A1:D6:00:00:01', device_name: 'CB08', bound_at: '2026-11-26T00:00:00Z' },
    });

    await expect(bindCard({ sn: 'SN-1', mac: 'D1:A1:D6:00:00:01', name: 'CB08' })).resolves.toMatchObject({
      sn: 'SN-1',
    });

    const [path, init] = requestMock.mock.calls[0];
    expect(path).toBe('/cards/bind');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(init?.body))).toEqual({ sn: 'SN-1', mac: 'D1:A1:D6:00:00:01', name: 'CB08' });
  });

  it('sends an empty sn when the firmware never reported one', async () => {
    requestMock.mockResolvedValue({ success: true, data: {} });

    await bindCard({ mac: 'D1:A1:D6:00:00:01' });

    const [, init] = requestMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ sn: '', mac: 'D1:A1:D6:00:00:01', name: '' });
  });

  it('unbinds by sn or mac', async () => {
    requestMock.mockResolvedValue({ success: true });

    await unbindCard({ sn: 'SN-1' });
    expect(requestMock).toHaveBeenLastCalledWith('/cards/bind?sn=SN-1', { method: 'DELETE' });

    await unbindCard({ mac: 'D1:A1:D6:00:00:01' });
    expect(requestMock).toHaveBeenLastCalledWith('/cards/bind?mac=D1%3AA1%3AD6%3A00%3A00%3A01', { method: 'DELETE' });
  });

  it('propagates a conflict so the caller can refuse the card', async () => {
    requestMock.mockRejectedValue(Object.assign(new Error('card_bound_to_other'), { status: 409 }));

    await expect(bindCard({ sn: 'SN-1', mac: 'D1:A1:D6:00:00:01' })).rejects.toMatchObject({ status: 409 });
  });

  it('lists the account cards', async () => {
    requestMock.mockResolvedValue({ success: true, data: [{ sn: 'SN-1', mac: 'M1', device_name: 'CB08' }] });

    await expect(listMyCards()).resolves.toHaveLength(1);
    expect(requestMock).toHaveBeenCalledWith('/cards');
  });
});
