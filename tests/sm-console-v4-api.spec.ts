import { beforeEach, describe, expect, it, vi } from 'vitest';

// V4 SM Console (Backend docs/V4-SM-CONSOLE-CONTRACT.md): inbox, work summary, phone lookup and the versioned claim.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { normalizeLookupPhone, smConsoleApi } from '../src/api/sm-console.api';
import { supportCasesApi } from '../src/api/support-cases.api';
import { keysChangedBy } from '../src/lib/query-keys';
import { normalizeSupportQueueQuery, stopOrReplaceTitle } from '../src/pages/console/support-cases.utils';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const inboxRow = (over: Record<string, unknown> = {}) => ({
  caseId: '6f1c2a9e-0000-4000-8000-000000000001',
  channel: 'customer',
  caseStatus: 'in_review',
  assignment: { isMine: true, displayName: 'Synthetic SM A' },
  context: { serviceOrderId: 'order-1', orderCode: 'FH-3012', bookingId: 'booking-1', orderStatus: 'en_route' },
  counterpart: { displayName: 'Synthetic Khách A', role: 'customer' },
  lastMessage: { id: 'm-1', preview: 'Tôi cần đổi kỹ thuật viên', createdAt: '2026-12-21T07:02:00.000Z', senderRole: 'customer' },
  unreadCount: 2,
  ...over,
});

describe('smConsoleApi.inbox (B1)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends upper-case channel, leaves ALL and empty filters out, and reads lower-case rows', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([inboxRow(), inboxRow({ channel: 'TECHNICIAN', caseId: 'case-2' })], { page: 1, limit: 20, total: 2, totalPages: 1 }));
    const page = await smConsoleApi.inbox({ page: 1, limit: 20, unreadOnly: true, assignee: 'ALL', channel: 'technician', q: '  FH-3012  ' });
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/inbox', {
      params: { page: 1, limit: 20, unreadOnly: 'true', channel: 'TECHNICIAN', q: 'FH-3012' },
      signal: undefined,
    });
    expect(page.data.map((row) => row.channel)).toEqual(['customer', 'technician']);
    expect(page.data[0]).toMatchObject({ unreadCount: 2, context: { orderCode: 'FH-3012' }, counterpart: { displayName: 'Synthetic Khách A' } });
    expect(page.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  it('keeps null names when the role cannot read them and drops rows without a case or a known channel', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([
      inboxRow({ assignment: null, counterpart: { displayName: null }, context: { serviceOrderId: 'o', orderCode: null, bookingId: null, orderStatus: null } }),
      inboxRow({ caseId: '' }),
      inboxRow({ channel: 'staff' }),
    ], { page: 1, limit: 20, total: 3, totalPages: 1 }));
    const page = await smConsoleApi.inbox();
    expect(page.data).toHaveLength(1);
    expect(page.data[0].assignment).toBeNull();
    expect(page.data[0].counterpart.displayName).toBeNull();
    expect(page.data[0].context.orderCode).toBeNull();
  });

  it('refuses an invalid query before calling the server', async () => {
    await expect(smConsoleApi.inbox({ limit: 51 })).rejects.toThrow();
    await expect(smConsoleApi.inbox({ page: 0 })).rejects.toThrow();
    expect(apiClientMock.get).not.toHaveBeenCalled();
  });
});

describe('smConsoleApi.workSummary (B1b)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads each counter on its own: ok, unavailable, hidden; anything malformed is unavailable, never 0', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope({
      counters: {
        unreadThreads: { state: 'ok', count: 3 },
        actionableCases: { state: 'unavailable' },
        pendingProfileReviews: { state: 'ok', count: -1 },
        pendingReturns: { state: 'hidden' },
        pendingWarrantyClaims: { state: 'ok', count: 5 },
      },
      items: [
        { kind: 'SUPPORT_CASE', refs: { caseId: 'case-1', serviceOrderId: 'order-1' }, label: 'Hỗ trợ · FH-3012', reason: 'Chưa có người phụ trách', dueAt: '2026-12-21T09:00:00.000Z', updatedAt: '2026-12-21T07:00:00.000Z' },
        { kind: 'SUPPORT_CASE', refs: {}, label: 'Không có id', reason: '', dueAt: null, updatedAt: null },
        { kind: 'OTHER', refs: { caseId: 'x' }, label: 'Lạ', reason: '', dueAt: null, updatedAt: null },
        { kind: 'RETURN_REQUEST', refs: { technicianId: 't-1', episodeId: 'e-1', returnRequestId: 'r-1' }, label: 'Xin quay lại · KTV', reason: 'Xin hợp tác lại', dueAt: null, updatedAt: null },
      ],
      generatedAt: '2026-12-21T07:05:00.000Z',
    }));
    const summary = await smConsoleApi.workSummary();
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/work-summary', { signal: undefined });
    expect(summary.counters).toEqual({
      unreadThreads: { state: 'ok', count: 3 },
      actionableCases: { state: 'unavailable' },
      pendingProfileReviews: { state: 'unavailable' },
      pendingReturns: { state: 'hidden' },
      pendingWarrantyClaims: { state: 'ok', count: 5 },
    });
    expect(summary.items.map((item) => item.kind)).toEqual(['SUPPORT_CASE', 'RETURN_REQUEST']);
  });
});

describe('smConsoleApi.phoneLookup (B2)', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['0901112233', '0901112233'],
    ['+84 90 111 2233', '0901112233'],
    ['84.90.111.2233', '0901112233'],
    ['(090) 111-2233', '0901112233'],
    ['090111', null],
    ['FH-3012', null],
    ['+1 555 0100 200', null],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeLookupPhone(input)).toBe(expected);
  });

  it('posts the whole number in the body with the board filters and never a search', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope([
      { id: 'order-1', code: 'FH-3012', customerName: 'Khách A', currentTechnicianName: 'KTV Minh', status: 'en_route', scheduledAt: '2026-12-21T02:00:00.000Z', matchedRoles: ['CUSTOMER', 'BOGUS'], maskedPhone: '090•••2233' },
    ], { total: 1, page: 1, pageSize: 20 }));
    const result = await smConsoleApi.phoneLookup('+84 90 111 2233', {
      match: 'CURRENT_TECHNICIAN', page: 1, pageSize: 20,
      filter: { statuses: ['ACCEPTED', 'EN_ROUTE'], search: 'should not go', serviceId: 'svc', dateField: 'scheduledAt', dateFrom: '2026-12-01' },
    });
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe('/service-orders/board/phone-lookup');
    expect(body).toEqual({
      phone: '0901112233', match: 'CURRENT_TECHNICIAN', page: 1, pageSize: 20,
      statuses: ['accepted', 'en_route'], serviceId: 'svc', dateFrom: '2026-12-01', dateField: 'scheduledAt',
    });
    expect(body).not.toHaveProperty('search');
    expect(result.items[0].matchedRoles).toEqual(['CUSTOMER']);
    expect(result.total).toBe(1);
  });

  it('never sends a partial number', async () => {
    await expect(smConsoleApi.phoneLookup('0901', { page: 1, pageSize: 20 })).rejects.toThrow();
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('is a read: the cache is not invalidated by the lookup POST', () => {
    expect(keysChangedBy('/api/v1/service-orders/board/phone-lookup')).toEqual([]);
  });
});

describe('versioned claim (B3)', () => {
  beforeEach(() => vi.clearAllMocks());
  const detail = (over: Record<string, unknown> = {}) => ({
    id: 'case-1', caseType: 'property_damage', status: 'in_review', reason: 'Vỡ gạch', workflowVersion: 1,
    assignedManagerId: 'sm-1', createdAt: '2026-12-21T07:00:00.000Z', updatedAt: '2026-12-21T07:00:00.000Z', ...over,
  });

  it('sends expectedVersion, including 0, and keeps the empty body for older callers', async () => {
    apiClientMock.post.mockResolvedValue(envelope(detail()));
    await supportCasesApi.startReview('case-1', 0);
    await supportCasesApi.startReview('case-1');
    expect(apiClientMock.post).toHaveBeenNthCalledWith(1, '/support/cases/case-1/review', { expectedVersion: 0 });
    expect(apiClientMock.post).toHaveBeenNthCalledWith(2, '/support/cases/case-1/review');
  });

  it('refuses a negative or fractional version without calling the server', async () => {
    await expect(supportCasesApi.startReview('case-1', -1)).rejects.toThrow();
    await expect(supportCasesApi.startReview('case-1', 1.5)).rejects.toThrow();
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });
});

describe('support helpers (W2/W3)', () => {
  it('says "Khách yêu cầu" only when the customer opened the case in the app', () => {
    expect(stopOrReplaceTitle({ customerId: 'c-1', createdByUserId: 'c-1', contactSource: null })).toBe('Khách yêu cầu dừng sửa / Đổi thợ');
    expect(stopOrReplaceTitle({ customerId: 'c-1', createdByUserId: 'sm-1', contactSource: 'customer_call' })).toBe('Dừng sửa / Đổi kỹ thuật viên');
    expect(stopOrReplaceTitle({ customerId: 'c-1', createdByUserId: 'c-1', contactSource: 'manager_initiated' })).toBe('Dừng sửa / Đổi kỹ thuật viên');
    expect(stopOrReplaceTitle({ customerId: 'c-1', createdByUserId: 'tech-1', contactSource: null })).toBe('Dừng sửa / Đổi kỹ thuật viên');
  });

  it('carries the support tab and the inbox view back from a case, ids and enums only', () => {
    expect(normalizeSupportQueueQuery({
      tab: 'inbox', iq: ' FH-3012 ', iunread: '1', iassignee: 'MINE', ipage: '2', icase: 'case-1', ichannel: 'technician', evil: 'x',
    })).toEqual({ tab: 'inbox', iq: 'FH-3012', iunread: '1', iassignee: 'MINE', ipage: '2', icase: 'case-1', ichannel: 'technician' });
    expect(normalizeSupportQueueQuery({ tab: 'other', icase: 'case-1', ichannel: 'staff', iassignee: 'ALL' })).toEqual({});
    expect(normalizeSupportQueueQuery({ tab: 'cases', status: 'open' })).toEqual({ tab: 'cases', status: 'open' });
  });
});

describe('V4b B1c · listCases actionable', () => {
  beforeEach(() => { apiClientMock.get.mockReset(); });
  const caseRow = { id: 'case-1', caseType: 'property_damage', status: 'open', reason: 'x', createdAt: '2026-12-21T07:00:00.000Z', updatedAt: '2026-12-21T07:00:00.000Z' };

  it('sends actionable=true only when asked and reads the echo', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([caseRow], { page: 1, limit: 10, total: 1, totalPages: 1, appliedScope: 'actionable' }));
    const scoped = await supportCasesApi.listCases({ actionable: true });
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases', { params: { actionable: true } });
    expect(scoped.appliedScope).toBe('actionable');
    apiClientMock.get.mockResolvedValueOnce(envelope([caseRow], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    const plain = await supportCasesApi.listCases({ actionable: false });
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases', { params: {} });
    expect(plain.appliedScope).toBeNull();
  });

  it('any other echo is not a confirmation', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([caseRow], { page: 1, limit: 10, total: 1, totalPages: 1, appliedScope: 'all' }));
    expect((await supportCasesApi.listCases({ actionable: true })).appliedScope).toBeNull();
  });

  it('keeps scope=actionable in the queue address carried to a case', () => {
    expect(normalizeSupportQueueQuery({ tab: 'cases', scope: 'actionable' })).toMatchObject({ scope: 'actionable' });
  });
});
