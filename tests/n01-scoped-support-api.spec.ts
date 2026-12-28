import { beforeEach, describe, expect, it, vi } from 'vitest';

// N01 + L03 (Backend 123187d, docs/V4-SM-CONSOLE-CONTRACT.md "N01 + L03"): general case, historical appeal, my threads.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { supportCasesApi } from '../src/api/support-cases.api';
import { smConsoleApi } from '../src/api/sm-console.api';

const REQUEST = '1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b';
const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const ORDER = '9f3e21aa-0000-4000-8000-000000000001';
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 201, message: 'OK', data, ...(meta ? { meta } : {}) } });
const mine = (over: Record<string, unknown> = {}) => ({
  id: CASE, caseType: 'other', status: 'open', bookingId: null, serviceOrderId: null, reason: 'Tôi không đăng nhập được bằng số mới',
  description: null, scope: 'GENERAL', category: 'account_login', createdAt: '2026-12-24T03:00:00.000Z', updatedAt: '2026-12-24T03:00:00.000Z', ...over,
});

describe('N01 general case and L03 appeal API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a general case with requestId, category and the trimmed message only', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope({ ...mine(), firstMessageId: 'm-1', reused: false }, { replayed: true }));
    const result = await supportCasesApi.createGeneral({ requestId: REQUEST, category: 'account_login', message: '  Tôi không đăng nhập được bằng số mới  ' });
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/general', {
      requestId: REQUEST, category: 'account_login', message: 'Tôi không đăng nhập được bằng số mới',
    });
    expect(result.case).toMatchObject({ id: CASE, scope: 'GENERAL', category: 'account_login' });
    expect(result.replayed).toBe(true);
    expect(result.reused).toBe(false);
  });

  it('refuses a bad general request before calling, and an answer that is not a general case', async () => {
    await expect(supportCasesApi.createGeneral({ requestId: 'x', category: 'account_login', message: 'Đủ mười ký tự rồi' })).rejects.toThrow();
    await expect(supportCasesApi.createGeneral({ requestId: REQUEST, category: 'account_login', message: 'ngắn' })).rejects.toThrow();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    apiClientMock.post.mockResolvedValueOnce(envelope(mine({ scope: 'ORDER' })));
    await expect(supportCasesApi.createGeneral({ requestId: REQUEST, category: 'app_issue', message: 'Ứng dụng bị treo khi mở' })).rejects.toThrow();
  });

  it('sends an appeal and reads reused', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope({
      ...mine({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review', serviceOrderId: ORDER }), firstMessageId: null, reused: true,
    }));
    const result = await supportCasesApi.createHistoricalAppeal({ requestId: REQUEST, serviceOrderId: ORDER, reason: 'Tôi đã đến đúng giờ nhưng đơn bị hủy' });
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/historical-appeals', {
      requestId: REQUEST, serviceOrderId: ORDER, reason: 'Tôi đã đến đúng giờ nhưng đơn bị hủy',
    });
    expect(result.reused).toBe(true);
    expect(result.case.scope).toBe('HISTORICAL_APPEAL');

    // No photo field at all without photos (an older server refuses it), the links when there are some, never more than 3.
    const base = { requestId: REQUEST, serviceOrderId: ORDER, reason: 'Tôi đã đến đúng giờ nhưng đơn bị hủy' };
    const answer = envelope({ ...mine({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review', serviceOrderId: ORDER }), firstMessageId: null, reused: false });
    apiClientMock.post.mockResolvedValue(answer);
    await supportCasesApi.createHistoricalAppeal({ ...base, evidenceRefs: [] });
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/historical-appeals', base);
    await supportCasesApi.createHistoricalAppeal({ ...base, evidenceRefs: ['https://cdn.test/a.jpg'] });
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/historical-appeals', { ...base, evidenceRefs: ['https://cdn.test/a.jpg'] });
    await expect(supportCasesApi.createHistoricalAppeal({ ...base, evidenceRefs: ['1', '2', '3', '4'] })).rejects.toThrow();
  });

  it('reads scope and category on my cases; an older server sends none', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([mine(), mine({ scope: undefined, category: undefined }), mine({ scope: 'ORDER', category: 'app_issue' })],
      { page: 1, limit: 20, total: 3, totalPages: 1 }));
    const { data } = await supportCasesApi.listMine();
    expect(data[0]).toMatchObject({ scope: 'GENERAL', category: 'account_login' });
    expect(data[1].scope).toBeUndefined();
    expect(data[2]).toMatchObject({ scope: 'ORDER', category: null });
  });

  it('reads meta.unreadThreads of my threads and refuses a missing count', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([], { page: 1, limit: 1, total: 4, totalPages: 4, unreadThreads: 2 }));
    await expect(supportCasesApi.mineUnreadThreads()).resolves.toBe(2);
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/mine/threads', { params: { page: 1, limit: 1 } });
    apiClientMock.get.mockResolvedValueOnce(envelope([], { page: 1, limit: 1, total: 0, totalPages: 0 }));
    await expect(supportCasesApi.mineUnreadThreads()).rejects.toThrow();
  });

  it('lists my threads with the newest message and unread count of each, and refuses a malformed row', async () => {
    const thread = {
      caseId: CASE, caseType: 'cancellation_review', scope: 'HISTORICAL_APPEAL', category: 'app_issue', caseStatus: 'open', channel: 'technician',
      context: { serviceOrderId: ORDER, orderCode: 'FH-1', bookingId: null },
      lastMessage: { id: 'm-1', preview: 'FixHome đã nhận', createdAt: '2026-12-24T03:00:00.000Z', senderRole: 'manager', mine: false },
      unreadCount: 2, activityAt: '2026-12-24T03:00:00.000Z',
    };
    apiClientMock.get.mockResolvedValueOnce(envelope([thread], { page: 1, limit: 20, total: 1, totalPages: 1, unreadThreads: 1 }));
    const result = await supportCasesApi.listMineThreads({ page: 1, limit: 20 });
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/mine/threads', { params: { page: 1, limit: 20 } });
    expect(result.meta).toMatchObject({ total: 1, unreadThreads: 1 });
    expect(result.data[0]).toMatchObject({
      caseId: CASE, scope: 'HISTORICAL_APPEAL', category: null, caseStatus: 'open', serviceOrderId: ORDER, unreadCount: 2,
      lastMessage: { preview: 'FixHome đã nhận', fromFixHome: true, mine: false },
    });
    apiClientMock.get.mockResolvedValueOnce(envelope([{ ...thread, unreadCount: -1 }], { page: 1, limit: 20, total: 1, totalPages: 1, unreadThreads: 0 }));
    await expect(supportCasesApi.listMineThreads()).rejects.toThrow();
  });

  it('inbox rows carry the subject of a general case or an appeal', async () => {
    const row = (subject: unknown) => ({
      caseId: CASE, channel: 'customer', caseStatus: 'open', assignment: null,
      context: { serviceOrderId: null, orderCode: null, bookingId: null, orderStatus: null }, counterpart: { displayName: null },
      lastMessage: null, unreadCount: 0, subject,
    });
    apiClientMock.get.mockResolvedValueOnce({ data: { success: true, data: [
      row({ scope: 'GENERAL', category: 'wallet_payment', caseType: 'other' }),
      row({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review' }),
      row(undefined),
    ], meta: { page: 1, limit: 20, total: 3, totalPages: 1 } } });
    const page = await smConsoleApi.inbox();
    expect(page.data.map((r) => r.subject)).toEqual([
      { scope: 'GENERAL', category: 'wallet_payment', caseType: 'other', target: null, reasonSnippet: null },
      { scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review', target: null, reasonSnippet: null },
      undefined,
    ]);
  });
});
