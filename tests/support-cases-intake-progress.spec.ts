import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: apiClientMock }));

import { supportCasesApi, SupportCaseContractError } from '../src/api/support-cases.api';

const ORDER = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const REQUEST = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });
const mine = (extra: Record<string, unknown> = {}) => ({
  id: 'case-1', caseType: 'quality', status: 'open', serviceOrderId: ORDER, reason: 'Máy lạnh vẫn chảy nước sau khi sửa.',
  createdAt: '2026-12-18T01:00:00.000Z', updatedAt: '2026-12-18T01:00:00.000Z', ...extra,
});

describe('B2 progress on my cases', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses waitingOn and nextStep from the server', async () => {
    apiClientMock.get.mockResolvedValue(envelope(mine({ status: 'resolved', waitingOn: 'customer', nextStep: 'CONFIRM_REBOOK' })));
    const row = await supportCasesApi.getMine('case-1');
    expect(row).toMatchObject({ waitingOn: 'customer', nextStep: 'CONFIRM_REBOOK' });
  });

  it.each([
    ['open', 'fixhome', 'WAIT_FOR_REVIEW'],
    ['in_review', 'fixhome', 'BEING_HANDLED'],
    ['resolved', 'none', 'VIEW_RESULT'],
    ['rejected', 'none', 'VIEW_RESULT'],
  ])('derives progress from status %s on an older backend', async (status, waitingOn, nextStep) => {
    apiClientMock.get.mockResolvedValue(envelope(mine({ status })));
    expect(await supportCasesApi.getMine('case-1')).toMatchObject({ waitingOn, nextStep });
  });

  it('never exposes the resolution reason while the case is open', async () => {
    apiClientMock.get.mockResolvedValue(envelope(mine({ status: 'in_review', resolutionReason: 'Ghi chú nội bộ' })));
    expect((await supportCasesApi.getMine('case-1')).resolutionReason).toBeNull();
  });
});

describe('B1 open a case from an order', () => {
  beforeEach(() => vi.clearAllMocks());
  const payload = { requestId: REQUEST, serviceOrderId: ORDER, caseType: 'quality' as const, contactSource: 'customer_call' as const, reason: '  Khách gọi báo máy vẫn chảy nước.  ' };

  it('posts a trimmed body and reads the reuse flags', async () => {
    apiClientMock.post.mockResolvedValue(envelope({ ...mine({ contactSource: 'customer_call' }), reused: true, reusedReason: 'open_case' }));
    const result = await supportCasesApi.openFromOrder(payload);
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/from-order', {
      requestId: REQUEST, serviceOrderId: ORDER, caseType: 'quality', contactSource: 'customer_call', reason: 'Khách gọi báo máy vẫn chảy nước.',
    });
    expect(result).toMatchObject({ reused: true, reusedReason: 'open_case', case: { id: 'case-1', contactSource: 'customer_call' } });
  });

  it('treats a response without the flags as a new case', async () => {
    apiClientMock.post.mockResolvedValue(envelope(mine()));
    expect(await supportCasesApi.openFromOrder(payload)).toMatchObject({ reused: false, reusedReason: null });
  });

  it('refuses a short reason or a type with its own workflow before calling', async () => {
    await expect(supportCasesApi.openFromOrder({ ...payload, reason: 'ngắn' })).rejects.toBeInstanceOf(SupportCaseContractError);
    // FINAL 19/12 (Backend hoang_sm_r2 MANAGER_OPENABLE_CASE_TYPES): technician_replacement is now openable from an
    // order; the types with their own workflow still are not.
    for (const caseType of ['mid_job_interruption', 'technician_delay', 'cash_non_response', 'cash_mismatch', 'matching_exhausted']) {
      await expect(supportCasesApi.openFromOrder({ ...payload, caseType: caseType as never })).rejects.toBeInstanceOf(SupportCaseContractError);
    }
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });
});
