import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, staffKycRequestConfig } = vi.hoisted(() => ({
  get: vi.fn(),
  staffKycRequestConfig: vi.fn((scope: { accessToken: string; signal: AbortSignal }) => ({ headers: { Authorization: `Bearer ${scope.accessToken}` }, signal: scope.signal, staffKycScoped: true })),
}));
vi.mock('../src/api/client', () => ({ default: { get }, staffKycRequestConfig }));

import { smFinanceTraceApi } from '../src/api/sm-finance-trace.api';

const orderId = '11111111-1111-4111-8111-111111111111';
const scope = { accessToken: 'staff-token', signal: new AbortController().signal };
const baseTrace = (extra: Record<string, unknown> = {}) => ({
  orderId, orderCode: 'FH-TEST-1', orderStatus: 'completed', paymentStatus: 'paid', scope: 'SOLO', visitGroupId: null,
  invoice: null, paymentAttempts: [], cashSettlement: null, cashIntents: [], visitGroupPayment: null,
  dues: { commissionDues: [], platformDues: [] }, technicianWalletTransactions: [],
  refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: false, supportCases: [] },
  voucherFunding: { available: true, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: true }, ...extra,
});
const invoice = {
  id: 'private-invoice-id', issuedAt: null, paidAt: null, paymentStatus: 'paid', laborTotal: 0, partsTotal: null,
  fixHomePartsTotal: 0, technicianPartsTotal: null, technicianPartWarrantyFeeTotal: null, shippingFee: null,
  shippingPolicyVersion: null, customerShippingShare: null, technicianShippingShare: null, grandTotal: 0,
  commissionBase: null, commissionRateSnapshot: null, commissionAmount: null, voucherDiscount: null, amountDue: null,
  items: [],
};

describe('SM finance trace API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the captured staff request scope, verifies the order ID, and preserves null versus zero', async () => {
    get.mockResolvedValueOnce({ data: { success: true, statusCode: 200, message: 'Success', data: baseTrace({ invoice }) } });
    const trace = await smFinanceTraceApi.get(orderId, scope, false);
    expect(staffKycRequestConfig).toHaveBeenCalledWith(scope);
    expect(get).toHaveBeenCalledWith(`/service-orders/${orderId}/finance-trace`, expect.objectContaining({ signal: scope.signal, staffKycScoped: true }));
    expect(trace.invoice?.laborTotal).toBe(0);
    expect(trace.invoice?.partsTotal).toBeNull();
    expect(trace.invoice?.grandTotal).toBe(0);
    expect(trace.invoice?.items).toEqual([]);
  });

  it('keeps group amount and the selected invoice allocation as separate facts', async () => {
    const allocation = { serviceOrderId: orderId, invoiceId: 'private-invoice-id', amount: 25, originalGrossVnd: 50, eligibleBaseVnd: 40, subsidyVnd: 15, customerDueVnd: 25 };
    get.mockResolvedValueOnce({ data: { data: baseTrace({ scope: 'VISIT_GROUP', visitGroupId: 'private-group-id', visitGroupPayment: { visitGroupId: 'private-group-id', payments: [{ id: 'private-payment-id', rail: 'wallet', status: 'verified', amount: 150, selectedAllocation: allocation, requestedAt: null, verifiedAt: null, failureCode: null }] }, cashIntents: [{ id: 'private-cash-id', scopeKind: 'VISIT_GROUP', status: 'received', grossVnd: 50, customerDueVnd: 25, groupReceivedAmountVnd: 150, receivedAt: null, cashSettlementId: null, visitGroupPaymentId: null }] }) } });
    const trace = await smFinanceTraceApi.get(orderId, scope, false);
    expect(trace.visitGroupPayment?.payments[0]).toMatchObject({ amount: 150, selectedAllocation: { amount: 25, originalGrossVnd: 50, customerDueVnd: 25 } });
    expect(trace.cashIntents[0]).toMatchObject({ groupReceivedAmountVnd: 150, grossVnd: 50 });
  });

  it('rejects mismatched order data and invalid order IDs without accepting unverified results', async () => {
    get.mockResolvedValueOnce({ data: { data: baseTrace({ orderId: '22222222-2222-4222-8222-222222222222' }) } });
    await expect(smFinanceTraceApi.get(orderId, scope, false)).rejects.toThrow('Finance trace order does not match the open order.');
    await expect(smFinanceTraceApi.get('not-a-uuid', scope, false)).rejects.toThrow('không hợp lệ');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('keeps support records out of the local projection when the permission scope is absent', async () => {
    get.mockResolvedValueOnce({ data: { data: baseTrace({ refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: true, supportCases: [{ id: 'private-case-id', caseType: 'billing', status: 'resolved', resolutionCode: 'refund_recorded', amount: 0, voucherGrossRefundVnd: null, liableParty: 'platform', resolvedAt: null }] } }) } });
    const trace = await smFinanceTraceApi.get(orderId, scope, false);
    expect(trace.refunds.supportCasesAvailable).toBe(false);
    expect(trace.refunds.supportCases).toEqual([]);
  });
});

describe('SM finance trace API (21/12/2026 fields)', () => {
  it('reads the fee, wallet direction, warranty claims and parts, and defaults them on an older backend', async () => {
    get.mockResolvedValueOnce({ data: { data: baseTrace({
      invoice: { ...invoice, partsWarrantyOpsFee: 3000, partsWarrantyOpsRateSnapshot: 0.015 },
      technicianWalletTransactions: [{ id: 'w1', type: 'ADJUSTMENT', amount: 5, source: 'service_order', direction: 'debit', createdAt: null }],
      warranty: { claims: [{ id: 'c1', status: 'resolved', handoverCount: 1, refundAmount: 7, handovers: [{ sequence: 1, advanceAmount: 9, charged: true, refundedAt: null, platformCoveredAmount: 4 }], walletTransactions: [{ id: 't', kind: 'parts_charge', direction: 'debit', amount: 3, createdAt: null }] }] },
      parts: [{ id: 'p', name: 'Tụ', status: 'installed', referencePriceVnd: 8, billed: true, warrantyClaimId: null }],
    }) } });
    const trace = await smFinanceTraceApi.get(orderId, scope, false);
    expect(trace.invoice).toMatchObject({ partsWarrantyOpsFee: 3000, partsWarrantyOpsRateSnapshot: 0.015 });
    expect(trace.technicianWalletTransactions[0].direction).toBe('debit');
    expect(trace.warranty.claims[0]).toMatchObject({ id: 'c1', refundAmount: 7 });
    expect(trace.warranty.claims[0].walletTransactions[0].kind).toBe('parts_charge');
    expect(trace.parts[0]).toMatchObject({ name: 'Tụ', billed: true });

    get.mockResolvedValueOnce({ data: { data: baseTrace({ invoice }) } });
    const old = await smFinanceTraceApi.get(orderId, scope, false);
    expect(old.invoice?.partsWarrantyOpsFee).toBeNull();
    expect(old.warranty.claims).toEqual([]);
    expect(old.parts).toEqual([]);
  });
});
