import { beforeEach, describe, expect, it, vi } from 'vitest';

// L06 data layer (Backend 0e3c637, /technicians/me/cooperation): the technician's own client. Exact paths and bodies
// (the server forbids unknown fields), meta.replayed, the sandbox flag and strict reads: unknown is null, never 0/clear.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import {
  CooperationContractError,
  cooperationErrorCode,
  cooperationErrorMessage,
  newCooperationRequestId,
  technicianCooperationSelfApi as api,
} from '../src/api/technician-cooperation.api';

const EP = '11111111-1111-4111-8111-111111111111';
const PREVIEW = '22222222-2222-4222-8222-222222222222';
const REQ = '33333333-3333-4333-8333-333333333333';
const RR = '44444444-4444-4444-8444-444444444444';
const HOLD = '55555555-5555-4555-8555-555555555555';
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'Success', data, ...(meta ? { meta } : {}) } });
const obligations = { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: '2026-12-21T03:30:00.000Z' };
const terms = {
  version: 'cooperation-exit-dev-v1', environmentLabel: 'Môi trường kiểm thử', title: 'Điều khoản dừng hợp tác với FixHome',
  sections: [{ title: 'Ngừng nhận đơn mới', body: 'Sau khi bạn xác nhận, FixHome sẽ dừng gửi đơn mới.' }],
  confirmStatement: 'Tôi đã đọc điều khoản.',
};
const receipt = (over: Record<string, unknown> = {}) => ({
  episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-21T03:30:00.000Z', reasonCode: 'TEMPORARY_BREAK', reasonText: null,
  policyVersion: 'cooperation-exit-dev-v1', obligationsAtConfirm: obligations, obligationsClearedAt: null, endedAt: null,
  reserve: { state: 'HELD', amountVnd: 300000, live: false, quoteStatus: 'QUOTED', heldAt: '2026-12-21T03:30:00.000Z', releasedAt: null, holdId: HOLD, sandbox: true },
  ...over,
});
const hold = {
  id: HOLD, ledger: 'SANDBOX', state: 'HELD', amountVnd: 300000, heldAt: '2026-12-21T03:30:00.000Z', releasedAt: null,
  pendingReason: 'OPEN_CLAIMS', lastCheckedAt: '2026-12-22T02:00:00.000Z', reviewRequired: true, reviewReason: 'AMOUNT_BELOW_POLICY', episodeIds: [EP, 'bad'],
};
const returnRequest = (over: Record<string, unknown> = {}) => ({
  id: RR, episodeId: EP, status: 'NEEDS_INFO', reason: 'Tôi muốn quay lại làm việc.', publicNote: 'Vui lòng gửi thêm lịch rảnh.',
  createdAt: '2026-12-22T01:00:00.000Z', decidedAt: '2026-12-22T02:00:00.000Z', version: 1, ...over,
});
const mine = (over: Record<string, unknown> = {}) => ({
  state: 'EXITED', version: 3, policyVersion: 'cooperation-exit-dev-v1', terms, exitEnabled: true, canStartExit: true, canRequestReturn: true,
  currentReceipt: receipt(), currentObligations: obligations, returnRequest: returnRequest(), hasOpenReturnRequest: true,
  jobMinimumBalanceVnd: 200000, securityHold: hold,
  pastReceipts: [{ episodeId: RR, receiptNo: 'EXIT-2026-000001', confirmedAt: '2026-11-01T00:00:00.000Z', endedAt: '2026-11-10T00:00:00.000Z' }, { episodeId: 'bad' }],
  ...over,
});
const preview = (reserve: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  previewId: PREVIEW, expiresAt: '2026-12-21T03:45:00.000Z', policyVersion: 'cooperation-exit-dev-v1', terms, reasonCode: 'OTHER',
  reasonText: 'Về quê chăm con', obligations, reserve, ...over,
});

beforeEach(() => vi.resetAllMocks());

describe('technicianCooperationSelfApi.getMine', () => {
  it('reads GET /technicians/me/cooperation every time and keeps what the server says', async () => {
    apiClientMock.get.mockResolvedValue(envelope(mine()));
    const result = await api.getMine();
    await api.getMine();
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(apiClientMock.get).toHaveBeenCalledWith('/technicians/me/cooperation', { signal: undefined });
    expect(result).toMatchObject({
      state: 'EXITED', version: 3, terms, exitEnabled: true, canStartExit: false, canRequestReturn: true,
      currentObligations: obligations, hasOpenReturnRequest: true, jobMinimumBalanceVnd: 200000,
      returnRequest: { id: RR, status: 'NEEDS_INFO', publicNote: 'Vui lòng gửi thêm lịch rảnh.', version: 1 },
    });
    expect(result.currentReceipt?.reserve).toEqual({ state: 'HELD', amountVnd: 300000, live: false, quoteStatus: 'QUOTED',
      heldAt: '2026-12-21T03:30:00.000Z', releasedAt: null, holdId: HOLD, sandbox: true });
    expect(result.securityHold).toEqual({ ...hold, episodeIds: [EP] });
    expect(result.pastReceipts).toEqual([{ episodeId: RR, receiptNo: 'EXIT-2026-000001', confirmedAt: '2026-11-01T00:00:00.000Z', endedAt: '2026-11-10T00:00:00.000Z' }]);
  });

  it('a partial obligations read is unknown (null), never "nothing left"', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({
      currentObligations: { activeOrders: 0, activeWarranties: 0 },
      currentReceipt: receipt({ obligationsAtConfirm: { activeOrders: 0, activeWarranties: 0, openClaims: -1 } }),
    })));
    const result = await api.getMine();
    expect(result.currentObligations).toBeNull();
    expect(result.currentReceipt?.obligationsAtConfirm).toBeNull();
  });

  it('incomplete terms are none, so the UI keeps confirming locked', async () => {
    for (const broken of [
      { ...terms, version: '' },
      { ...terms, title: undefined },
      { ...terms, sections: [] },
      { ...terms, sections: [...terms.sections, { title: 'Thiếu nội dung' }] },
      { ...terms, confirmStatement: ' ' },
    ]) {
      apiClientMock.get.mockResolvedValueOnce(envelope(mine({ terms: broken })));
      expect((await api.getMine()).terms).toBeNull();
    }
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ terms: { ...terms, environmentLabel: null } })));
    expect((await api.getMine()).terms?.environmentLabel).toBeNull();
  });

  it('unknown enums and bad numbers are null, never a guess or 0', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({
      version: -1, jobMinimumBalanceVnd: Number.NaN,
      securityHold: { ...hold, pendingReason: 'SOMETHING', reviewReason: 'NEW_REASON' },
      returnRequest: returnRequest({ status: 'ARCHIVED' }),
      currentReceipt: receipt({ reasonCode: 'BORED', reserve: { ...receipt().reserve, state: 'DEDUCTED' } }),
    })));
    const result = await api.getMine();
    expect(result).toMatchObject({ version: null, jobMinimumBalanceVnd: null, returnRequest: null });
    expect(result.securityHold).toMatchObject({ pendingReason: null, reviewReason: null });
    expect(result.currentReceipt).toMatchObject({ reasonCode: null, reserve: null });

    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ securityHold: { ...hold, ledger: 'WALLET' }, currentReceipt: receipt({ reserve: { ...receipt().reserve, amountVnd: 'x' } }) })));
    const second = await api.getMine();
    expect(second.securityHold).toBeNull();
    expect(second.currentReceipt?.reserve).toBeNull();

    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ securityHold: { ...hold, state: 'RELEASED', releasedAt: '2026-12-23T00:00:00.000Z' } })));
    expect((await api.getMine()).securityHold?.pendingReason).toBeNull();
  });

  it('an unknown state throws; an action opens only for the matching state', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ state: 'PAUSED' })));
    await expect(api.getMine()).rejects.toBeInstanceOf(CooperationContractError);
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ state: 'ACTIVE', currentReceipt: null, returnRequest: null })));
    expect(await api.getMine()).toMatchObject({ canStartExit: true, canRequestReturn: false });
  });
});

describe('technicianCooperationSelfApi.preview', () => {
  it('sends reasonCode and a trimmed reasonText only when not blank', async () => {
    apiClientMock.post.mockResolvedValue(envelope(preview({ status: 'NOT_APPLIED', amountVnd: 0, live: false, sufficient: null, sandbox: false })));
    await api.preview({ reasonCode: 'OTHER', reasonText: '  Về quê chăm con  ' });
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/exit-preview', { reasonCode: 'OTHER', reasonText: 'Về quê chăm con' });
    await api.preview({ reasonCode: 'TEMPORARY_BREAK', reasonText: '   ' });
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/exit-preview', { reasonCode: 'TEMPORARY_BREAK' });
    await api.preview({ reasonCode: 'CHANGE_JOB' });
    expect(apiClientMock.post.mock.calls[2][1]).toEqual({ reasonCode: 'CHANGE_JOB' });
  });

  it('reads sandbox as sent (Backend 0e3c637)', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: true })));
    const result = await api.preview({ reasonCode: 'TEMPORARY_BREAK' });
    expect(result).toMatchObject({ previewId: PREVIEW, policyVersion: 'cooperation-exit-dev-v1', terms, obligations,
      reserve: { status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: true } });
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'QUOTED', amountVnd: 300000, live: true, sufficient: false, sandbox: false })));
    expect((await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).reserve.sandbox).toBe(false);
  });

  it('an older server that does not send sandbox leaves it unknown (null): live off alone never means test ledger', async () => {
    const cases: Array<Record<string, unknown>> = [
      { status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true },
      { status: 'UNKNOWN', amountVnd: 300000, live: false, sufficient: null },
      { status: 'NOT_APPLIED', amountVnd: 0, live: false, sufficient: null },
      { status: 'QUOTED', amountVnd: 300000, live: true, sufficient: true },
      { status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: 'yes' },
    ];
    for (const reserve of cases) {
      apiClientMock.post.mockResolvedValueOnce(envelope(preview(reserve)));
      expect((await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).reserve.sandbox).toBeNull();
    }
  });

  it('reads reserve.sharedHold strictly (Backend 47734de): a known id and amount, else null', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: true,
      sharedHold: { id: HOLD, amountVnd: 250000 } })));
    expect((await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).reserve.sharedHold).toEqual({ id: HOLD, amountVnd: 250000 });
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true,
      sharedHold: { id: HOLD, amountVnd: 250000, ledger: 'LIVE' } })));
    expect((await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).reserve.sharedHold).toEqual({ id: HOLD, amountVnd: 250000, ledger: 'LIVE' });
    const broken: unknown[] = [undefined, null, 'x', { id: 'nope', amountVnd: 1 }, { id: HOLD }, { id: HOLD, amountVnd: '250000' },
      { id: HOLD, amountVnd: -1 }, { id: HOLD, amountVnd: 1.5 }, [HOLD, 1]];
    for (const sharedHold of broken) {
      apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sharedHold })));
      expect((await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).reserve.sharedHold).toBeNull();
    }
  });

  it('partial obligations are null and incomplete terms none; a preview without id or reserve throws', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'NOT_APPLIED', amountVnd: 0, live: false, sufficient: null, sandbox: false },
      { obligations: { activeOrders: 1 }, terms: { ...terms, confirmStatement: null } })));
    expect(await api.preview({ reasonCode: 'TEMPORARY_BREAK' })).toMatchObject({ obligations: null, terms: null });
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'NOT_APPLIED', amountVnd: 0 }, { previewId: 'nope' })));
    await expect(api.preview({ reasonCode: 'TEMPORARY_BREAK' })).rejects.toBeInstanceOf(CooperationContractError);
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'NOT_APPLIED', amountVnd: -5 })));
    await expect(api.preview({ reasonCode: 'TEMPORARY_BREAK' })).rejects.toBeInstanceOf(CooperationContractError);
    apiClientMock.post.mockResolvedValueOnce(envelope(preview({ status: 'MAYBE', amountVnd: 0 })));
    await expect(api.preview({ reasonCode: 'TEMPORARY_BREAK' })).rejects.toBeInstanceOf(CooperationContractError);
  });
});

describe('technicianCooperationSelfApi.confirm', () => {
  it('sends exactly previewId, acceptedPolicyVersion and requestId, and reads meta.replayed', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(receipt(), { replayed: true }));
    const first = await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'cooperation-exit-dev-v1', requestId: REQ });
    expect(apiClientMock.post).toHaveBeenCalledWith('/technicians/me/cooperation/exit-confirm',
      { previewId: PREVIEW, acceptedPolicyVersion: 'cooperation-exit-dev-v1', requestId: REQ });
    expect(first).toMatchObject({ replayed: true, receipt: { episodeId: EP, receiptNo: 'EXIT-2026-000123' } });

    apiClientMock.post.mockResolvedValueOnce(envelope(receipt(), { replayed: false }));
    expect((await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'cooperation-exit-dev-v1', requestId: REQ })).replayed).toBe(false);
    apiClientMock.post.mockResolvedValueOnce(envelope(receipt()));
    expect((await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'cooperation-exit-dev-v1', requestId: REQ })).replayed).toBe(false);
  });

  it('an older receipt: sandbox only from a hold id, otherwise unknown; throws on a receipt that is not one', async () => {
    // A receipt from before F11: no holdId and no sandbox -> unknown, never guessed from live off.
    const oldReserve: Record<string, unknown> = { ...receipt().reserve, state: 'OWNER_REVIEW' };
    delete oldReserve.holdId;
    delete oldReserve.sandbox;
    apiClientMock.post.mockResolvedValueOnce(envelope(receipt({ reserve: oldReserve })));
    expect((await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'v', requestId: REQ })).receipt.reserve)
      .toMatchObject({ state: 'OWNER_REVIEW', holdId: null, sandbox: null });
    // A hold id without the flag proves the test ledger.
    const heldReserve: Record<string, unknown> = { ...receipt().reserve };
    delete heldReserve.sandbox;
    apiClientMock.post.mockResolvedValueOnce(envelope(receipt({ reserve: heldReserve })));
    expect((await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'v', requestId: REQ })).receipt.reserve)
      .toMatchObject({ state: 'HELD', holdId: HOLD, sandbox: true });
    apiClientMock.post.mockResolvedValueOnce(envelope(receipt({ episodeId: 'x' })));
    await expect(api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'v', requestId: REQ })).rejects.toBeInstanceOf(CooperationContractError);
  });
});

describe('technicianCooperationSelfApi.receipt', () => {
  it('reads one receipt by episode', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(receipt()));
    expect(await api.receipt(EP)).toMatchObject({ episodeId: EP, receiptNo: 'EXIT-2026-000123' });
    expect(apiClientMock.get).toHaveBeenCalledWith(`/technicians/me/cooperation/receipts/${EP}`, { signal: undefined });
  });

  it('throws when the server answers with another exit', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(receipt({ episodeId: RR })));
    await expect(api.receipt(EP)).rejects.toThrow('another exit');
  });
});

describe('technicianCooperationSelfApi.requestReturn', () => {
  it('sends only reason (trimmed) and requestId, and reads meta.replayed', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(returnRequest({ status: 'REQUESTED', publicNote: null, decidedAt: null, version: 2 }), { replayed: false }));
    const result = await api.requestReturn({ reason: '  Tôi muốn quay lại làm việc.  ', requestId: REQ });
    expect(apiClientMock.post).toHaveBeenCalledWith('/technicians/me/cooperation/return-requests', { reason: 'Tôi muốn quay lại làm việc.', requestId: REQ });
    expect(result).toEqual({ replayed: false, request: { id: RR, episodeId: EP, status: 'REQUESTED', reason: 'Tôi muốn quay lại làm việc.',
      publicNote: null, createdAt: '2026-12-22T01:00:00.000Z', decidedAt: null, version: 2 } });
  });

  it('adds the L06b guard (episodeId, expectedVersion, returnRequestId) only when set, never as null', async () => {
    apiClientMock.post.mockResolvedValue(envelope(returnRequest({ status: 'REQUESTED' }), { replayed: true }));
    await api.requestReturn({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, expectedVersion: undefined, episodeId: undefined, returnRequestId: undefined });
    expect(Object.keys(apiClientMock.post.mock.calls[0][1])).toEqual(['reason', 'requestId']);
    // A first request: only the exit is known.
    await api.requestReturn({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, episodeId: EP });
    expect(apiClientMock.post.mock.calls[1][1]).toEqual({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, episodeId: EP });
    const replay = await api.requestReturn({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, expectedVersion: 0, episodeId: EP, returnRequestId: RR });
    expect(apiClientMock.post.mock.calls[2][1]).toEqual({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, episodeId: EP, expectedVersion: 0, returnRequestId: RR });
    expect(replay.replayed).toBe(true);
    // Bad values are left out, not sent.
    await api.requestReturn({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ, expectedVersion: -1, episodeId: '', returnRequestId: '' });
    expect(Object.keys(apiClientMock.post.mock.calls[3][1])).toEqual(['reason', 'requestId']);
  });

  it('throws on a request the server sent without a known status', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(returnRequest({ status: 'LOST' })));
    await expect(api.requestReturn({ reason: 'Tôi muốn quay lại làm việc.', requestId: REQ })).rejects.toBeInstanceOf(CooperationContractError);
  });
});

describe('errors and request ids', () => {
  it('reads the 409 code from the backend envelope', async () => {
    for (const code of ['COOPERATION_EXIT_DISABLED', 'COOPERATION_ALREADY_EXITED', 'COOPERATION_PREVIEW_STALE', 'COOPERATION_COMMAND_REUSED', 'COOPERATION_RETURN_OPEN']) {
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { success: false, error: { code, message: 'x' } } } });
      const error = await api.confirm({ previewId: PREVIEW, acceptedPolicyVersion: 'v', requestId: REQ }).catch((reason: unknown) => reason);
      expect(cooperationErrorCode(error)).toBe(code);
    }
    expect(cooperationErrorCode(new Error('Network Error'))).toBeNull();
  });

  it('reads the server sentence of an error, or null', () => {
    const error = (message: unknown) => ({ response: { status: 409, data: { error: { code: 'COOPERATION_PREVIEW_STALE', message } } } });
    expect(cooperationErrorMessage(error('  Bản xem trước đã hết hạn.  '))).toBe('Bản xem trước đã hết hạn.');
    expect(cooperationErrorMessage(error('   '))).toBeNull();
    expect(cooperationErrorMessage(error(42))).toBeNull();
    expect(cooperationErrorMessage(new Error('Network Error'))).toBeNull();
  });

  it('makes a fresh UUID v4 per call', () => {
    const a = newCooperationRequestId();
    const b = newCooperationRequestId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});
