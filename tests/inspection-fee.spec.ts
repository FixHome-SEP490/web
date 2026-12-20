import { beforeEach, describe, expect, it, vi } from 'vitest';

const { client } = vi.hoisted(() => ({ client: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../src/api/client', () => ({ default: client, getHttpStatus: (error: { response?: { status?: number } }) => error?.response?.status }));

import {
  cancelledInspectionInvoice,
  deviceMayNeedInspection,
  inspectionConsentPayload,
  inspectionFeeError,
  invoiceKind,
  readInspectionFeePolicy,
  readVisitInspectionFee,
  showsInspectionConsent,
  visitInspectionFeeInvoiced,
  visitInspectionFeeLine,
} from '../src/utils/inspection-fee';
import { inspectionFeeApi } from '../src/api/inspection-fee.api';
import { ordersApi } from '../src/api/orders.api';
import { bookingsApi } from '../src/api/bookings.api';
import { visitGroupsApi } from '../src/api/visit-groups.api';

const policy = { enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' };
const axiosError = (status: number, code: string, details: unknown) => ({ response: { status, data: { error: { code, message: 'x', details } } } });

describe('inspection fee policy and errors', () => {
  it('reads only a well-formed policy', () => {
    expect(readInspectionFeePolicy(policy)).toEqual(policy);
    expect(readInspectionFeePolicy({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' })).toEqual({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' });
    expect(readInspectionFeePolicy({ enabled: true, amountVnd: 0, policyVersion: 'IF1-0' })).toBeNull();
    expect(readInspectionFeePolicy({ enabled: true, amountVnd: '50000', policyVersion: 'IF1-50000' })).toBeNull();
    expect(readInspectionFeePolicy({ enabled: true, amountVnd: 50000.5, policyVersion: 'IF1-50000' })).toBeNull();
    expect(readInspectionFeePolicy({ enabled: true, amountVnd: 50000, policyVersion: '' })).toBeNull();
    expect(readInspectionFeePolicy(null)).toBeNull();
  });

  it('maps the three inspection fee error codes and ignores everything else', () => {
    expect(inspectionFeeError(axiosError(409, 'INSPECTION_FEE_POLICY_CHANGED', { policy }))).toEqual({ code: 'INSPECTION_FEE_POLICY_CHANGED', policy, amountVnd: 50000 });
    expect(inspectionFeeError(axiosError(422, 'INSPECTION_FEE_CONSENT_REQUIRED', { policy }))?.code).toBe('INSPECTION_FEE_CONSENT_REQUIRED');
    expect(inspectionFeeError(axiosError(422, 'INSPECTION_FEE_ACK_REQUIRED', { amountVnd: 70000, policyVersion: 'IF1-70000' }))).toEqual({ code: 'INSPECTION_FEE_ACK_REQUIRED', policy: null, amountVnd: 70000 });
    expect(inspectionFeeError(axiosError(409, 'INSPECTION_FEE_POLICY_CHANGED', { policy: { enabled: true } }))).toEqual({ code: 'INSPECTION_FEE_POLICY_CHANGED', policy: null, amountVnd: null });
    expect(inspectionFeeError(axiosError(409, 'CONFLICT', { policy }))).toBeNull();
    expect(inspectionFeeError(new Error('network'))).toBeNull();
  });
});

describe('booking consent gating', () => {
  it('asks only for devices without a firm price', () => {
    expect(deviceMayNeedInspection('inspection_required')).toBe(true);
    expect(deviceMayNeedInspection('INSPECTION_REQUIRED')).toBe(true);
    expect(deviceMayNeedInspection(undefined)).toBe(true);
    expect(deviceMayNeedInspection('fixed_price')).toBe(false);
    expect(deviceMayNeedInspection('inspection_required', 'AC-01-01')).toBe(false);
  });

  it('shows the block when the policy is on for an inspected device, or whenever the server asked', () => {
    expect(showsInspectionConsent(policy, true)).toBe(true);
    expect(showsInspectionConsent(policy, false)).toBe(false);
    expect(showsInspectionConsent({ ...policy, enabled: false }, true)).toBe(false);
    // Unknown or unreadable policy: nothing shown, nothing blocked; the server decides.
    expect(showsInspectionConsent(null, true)).toBe(false);
    expect(showsInspectionConsent(null, true, true)).toBe(true);
    // The server asked even though the device guess said "firm price": no 422 loop without a tick box.
    expect(showsInspectionConsent(policy, false, true)).toBe(true);
    expect(showsInspectionConsent(null, false, true)).toBe(true);
    // A fresh read after the request says the fee is off.
    expect(showsInspectionConsent({ ...policy, enabled: false }, false, true)).toBe(false);
  });

  it('sends the consent only when shown, ticked and on', () => {
    expect(inspectionConsentPayload(policy, true, true)).toEqual({ inspectionFeeConsent: { policyVersion: 'IF1-50000' } });
    expect(inspectionConsentPayload(policy, true, false)).toEqual({});
    expect(inspectionConsentPayload(policy, false, true)).toEqual({});
    expect(inspectionConsentPayload({ ...policy, enabled: false }, true, true)).toEqual({});
    expect(inspectionConsentPayload(null, true, true)).toEqual({});
  });
});

describe('invoice kind gating', () => {
  const fee = { id: 'inv-1', kind: 'INSPECTION', grandTotal: 50000, paymentStatus: 'unpaid' };
  it('treats a missing kind as REPAIR', () => {
    expect(invoiceKind({ id: 'x' })).toBe('REPAIR');
    expect(invoiceKind(fee)).toBe('INSPECTION');
    expect(invoiceKind(null)).toBeNull();
  });
  it('returns an INSPECTION invoice only on a cancelled order, with the server total', () => {
    expect(cancelledInspectionInvoice('CANCELLED', fee)).toEqual({ id: 'inv-1', grandTotal: 50000, paid: false });
    expect(cancelledInspectionInvoice('cancelled', { ...fee, paymentStatus: 'PAID' })).toEqual({ id: 'inv-1', grandTotal: 50000, paid: true });
    expect(cancelledInspectionInvoice('UNDER_REPAIR', fee)).toBeNull();
    expect(cancelledInspectionInvoice('CANCELLED', { ...fee, kind: 'REPAIR' })).toBeNull();
    expect(cancelledInspectionInvoice('CANCELLED', { ...fee, kind: undefined })).toBeNull();
    expect(cancelledInspectionInvoice('CANCELLED', { ...fee, grandTotal: '50000' })).toBeNull();
    expect(cancelledInspectionInvoice('CANCELLED', { ...fee, grandTotal: 0 })).toBeNull();
  });
});

describe('visit inspection fee', () => {
  it('reads the checkout field leniently', () => {
    expect(readVisitInspectionFee({ status: 'due', amountVnd: 50000, serviceOrderId: 'o1', invoiceId: null })).toEqual({ status: 'due', amountVnd: 50000, serviceOrderId: 'o1', invoiceId: null });
    expect(readVisitInspectionFee(null)).toBeNull();
    expect(readVisitInspectionFee({ status: 'owed', amountVnd: 50000 })).toBeNull();
    expect(readVisitInspectionFee({ status: 'due', amountVnd: -1 })).toBeNull();
  });
  it.each([
    ['due', { text: 'Phí kiểm tra', amount: 50000 }, 50000],
    ['paid', { text: 'Đã thanh toán phí kiểm tra', amount: null }, 50000],
    ['included_in_labor', { text: 'Phí kiểm tra đã nằm trong tiền công', amount: null }, 0],
    ['pending', { text: 'Phí kiểm tra (nếu có) được xác định khi mọi thiết bị có kết quả', amount: null }, 0],
    ['not_applicable', null, 0],
  ] as const)('shows the %s state as one line', (status, line, invoiced) => {
    const fee = { status, amountVnd: 50000, serviceOrderId: null, invoiceId: null };
    expect(visitInspectionFeeLine(fee)).toEqual(line);
    expect(visitInspectionFeeInvoiced(fee)).toBe(invoiced);
  });
  it('shows nothing without a fee', () => {
    expect(visitInspectionFeeLine(null)).toBeNull();
    expect(visitInspectionFeeInvoiced(null)).toBe(0);
  });
});

describe('inspection fee api payloads', () => {
  beforeEach(() => {
    client.get.mockReset();
    client.post.mockReset();
  });

  it('reads GET /inspection-fee/policy and refuses a malformed answer', async () => {
    client.get.mockResolvedValueOnce({ data: { data: policy } });
    await expect(inspectionFeeApi.policy()).resolves.toEqual(policy);
    expect(client.get).toHaveBeenCalledWith('/inspection-fee/policy');
    client.get.mockResolvedValueOnce({ data: { data: { enabled: true } } });
    await expect(inspectionFeeApi.policy()).rejects.toThrow();
  });

  it('sends inspectionFeeAcknowledged only when acknowledged', async () => {
    client.post.mockResolvedValue({ data: { data: {} } });
    await ordersApi.rejectQuotation('q1', 'Khách từ chối báo giá', { inspectionFeeAcknowledged: true });
    expect(client.post).toHaveBeenLastCalledWith('/quotations/q1/decision', { action: 'REJECT', inspectionFeeAcknowledged: true });
    await ordersApi.rejectQuotation('q1', 'Khách từ chối báo giá', { inspectionFeeAcknowledged: false });
    expect(client.post).toHaveBeenLastCalledWith('/quotations/q1/decision', { action: 'REJECT' });
  });

  it('passes the consent through POST /bookings and POST /visit-groups', async () => {
    client.post.mockResolvedValueOnce({ data: { data: { id: 'b1', status: 'submitted' } } });
    await bookingsApi.createBooking({ serviceId: 's', addressId: 'a', description: 'd', mode: 'urgent', urgency: 'NORMAL', inspectionFeeConsent: { policyVersion: 'IF1-50000' } });
    expect(client.post).toHaveBeenLastCalledWith('/bookings', expect.objectContaining({ inspectionFeeConsent: { policyVersion: 'IF1-50000' } }));
    client.post.mockResolvedValueOnce({ data: { data: { id: 'v1', status: 'submitted', items: [] } } });
    await visitGroupsApi.create({ addressId: 'a', mode: 'urgent', urgency: 'NORMAL', idempotencyKey: 'visit-key-123', inspectionFeeConsent: { policyVersion: 'IF1-50000' }, items: [{ serviceId: 's' }] });
    expect(client.post).toHaveBeenLastCalledWith('/visit-groups', expect.objectContaining({ inspectionFeeConsent: { policyVersion: 'IF1-50000' } }));
  });
});
