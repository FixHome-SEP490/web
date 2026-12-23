import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', () => ({
  default: apiClientMock,
  getHttpStatus: (error: { response?: { status?: number } }) => error?.response?.status,
}));

import { supportChatApi, supportChatFailure, SupportChatContractError } from '../src/api/support-chat.api';

const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const MSG = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const ok = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const message = (extra: Record<string, unknown> = {}) => ({
  id: MSG, caseId: CASE, channel: 'customer', senderRole: 'manager', senderId: null, senderName: 'FixHome', mine: false,
  content: 'Tôi đang liên hệ thợ.', clientMessageId: null, createdAt: '2026-12-18T02:00:00.000Z', ...extra,
});
const httpError = (status: number, code?: string) => ({ response: { status, data: { error: code ? { code } : undefined } } });

describe('support chat api', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the manager channels and keeps a read-only reason over canSend', async () => {
    apiClientMock.get.mockResolvedValue(ok([
      { caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: 'unclaimed', counterpart: { userId: 'u1', fullName: null }, unreadCount: 2, lastMessage: null, lastReadAt: null, counterpartLastReadAt: null },
    ]));
    const [channel] = await supportChatApi.channels(CASE);
    expect(apiClientMock.get).toHaveBeenCalledWith(`/support/cases/${CASE}/chat`);
    expect(channel).toMatchObject({ canSend: false, readOnlyReason: 'unclaimed', unreadCount: 2, counterpart: { fullName: null } });
  });

  it('F06: reads the message each read mark stops at, and none on an older server', async () => {
    apiClientMock.get.mockResolvedValueOnce(ok([
      { caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0, lastMessage: null,
        lastReadAt: '2026-12-18T02:00:00.000Z', counterpartLastReadAt: '2026-12-18T02:01:00.000Z', lastReadMessageId: 'm-1', counterpartLastReadMessageId: MSG },
    ]));
    expect((await supportChatApi.channels(CASE))[0]).toMatchObject({ lastReadMessageId: 'm-1', counterpartLastReadMessageId: MSG });
    apiClientMock.get.mockResolvedValueOnce(ok([
      { caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0, lastMessage: null, lastReadAt: null, counterpartLastReadAt: null },
    ]));
    expect((await supportChatApi.channels(CASE))[0]).toMatchObject({ lastReadMessageId: null, counterpartLastReadMessageId: null });
  });

  it('pages with before and returns nextBefore', async () => {
    apiClientMock.get.mockResolvedValue(ok([message()], { nextBefore: MSG }));
    const page = await supportChatApi.mineMessages(CASE, { before: MSG });
    expect(apiClientMock.get).toHaveBeenCalledWith(`/support/cases/mine/${CASE}/chat/messages`, { params: { limit: 30, before: MSG } });
    expect(page).toMatchObject({ nextBefore: MSG, data: [{ senderName: 'FixHome', senderId: null }] });
  });

  it('sends trimmed text with the client id and reports a duplicate', async () => {
    apiClientMock.post.mockResolvedValue(ok(message({ mine: true, clientMessageId: 'c-1' }), { duplicate: true }));
    const result = await supportChatApi.send(CASE, 'technician', '  Xin chào  ', 'c-1');
    expect(apiClientMock.post).toHaveBeenCalledWith(`/support/cases/${CASE}/chat/technician/messages`, { content: 'Xin chào', clientMessageId: 'c-1' });
    expect(result.duplicate).toBe(true);
  });

  it('refuses empty or too long text before calling', async () => {
    await expect(supportChatApi.mineSend(CASE, '   ', 'c-1')).rejects.toBeInstanceOf(SupportChatContractError);
    await expect(supportChatApi.mineSend(CASE, 'a'.repeat(2001), 'c-1')).rejects.toBeInstanceOf(SupportChatContractError);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('V5: marks read through one message only when its id is real; otherwise reads up to now without a body', async () => {
    apiClientMock.post.mockResolvedValue(ok(null));
    await supportChatApi.markRead(CASE, 'customer', MSG);
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/support/cases/${CASE}/chat/customer/read`, { throughMessageId: MSG });
    await supportChatApi.mineMarkRead(CASE, MSG);
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE}/chat/read`, { throughMessageId: MSG });
    await supportChatApi.markRead(CASE, 'technician', 'local-1');
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/support/cases/${CASE}/chat/technician/read`);
    await supportChatApi.mineMarkRead(CASE);
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE}/chat/read`);
  });

  it('classifies failures for the UI', () => {
    expect(supportChatFailure(httpError(403, 'SUPPORT_CHAT_READ_ONLY'))).toBe('read_only');
    expect(supportChatFailure(httpError(429, 'TOO_MANY_REQUESTS'))).toBe('rate_limited');
    expect(supportChatFailure(httpError(409, 'SUPPORT_CHAT_CLIENT_ID_REUSED'))).toBe('client_id_reused');
    expect(supportChatFailure(httpError(404))).toBe('not_found');
    expect(supportChatFailure(httpError(403))).toBe('forbidden');
    expect(supportChatFailure(new Error('offline'))).toBe('network');
  });
});
