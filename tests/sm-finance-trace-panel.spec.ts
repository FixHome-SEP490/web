import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SmFinanceTracePanel from '../src/components/console/SmFinanceTracePanel.vue';

const get = vi.hoisted(() => vi.fn());
vi.mock('../src/api/sm-finance-trace.api', () => ({ smFinanceTraceApi: { get } }));

const orderId = '11111111-1111-4111-8111-111111111111';
const trace = (extra: Record<string, unknown> = {}) => ({
  orderId, orderCode: 'FH-TEST-1', orderStatus: 'completed', paymentStatus: 'paid', scope: 'SOLO', visitGroupId: null,
  invoice: null, paymentAttempts: [], cashSettlement: null, cashIntents: [], visitGroupPayment: null,
  dues: { commissionDues: [], platformDues: [] }, technicianWalletTransactions: [],
  refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: false, supportCases: [] },
  warranty: { claims: [] }, parts: [], voucherFunding: { available: true, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: true }, ...extra,
});
const mountPanel = (props: Record<string, unknown> = {}) => mount(SmFinanceTracePanel, {
  props: { orderId, accessToken: 'token-a', sessionKey: 'principal-a:token-a', canRead: true, canReadSupport: false, ...props },
  global: { stubs: { FhMoney: { props: ['amount'], template: '<span class="money">{{ amount }} ₫</span>' } } },
});

describe('SM finance trace panel', () => {
  beforeEach(() => { vi.clearAllMocks(); get.mockResolvedValue(trace()); });
  afterEach(() => vi.useRealTimers());

  it('does not fetch without both local permissions and clears late responses on principal change', async () => {
    const denied = mountPanel({ canRead: false });
    await denied.get('button').trigger('click');
    expect(get).not.toHaveBeenCalled();
    denied.unmount();

    let resolveRequest!: (result: unknown) => void;
    get.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    expect(get).toHaveBeenCalledWith(orderId, expect.objectContaining({ accessToken: 'token-a', signal: expect.any(AbortSignal) }), false);
    await wrapper.setProps({ sessionKey: 'principal-b:token-b', accessToken: 'token-b' });
    resolveRequest(trace({ orderCode: 'LATE-ORDER-A' }));
    await flushPromises();
    expect(wrapper.text()).not.toContain('LATE-ORDER-A');
    expect(wrapper.text()).not.toContain('Đơn này chưa có hóa đơn được ghi nhận.');
  });

  it('aborts and clears the panel when either permission is revoked while open', async () => {
    let resolveRequest!: (result: unknown) => void;
    get.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    const requestSignal = (get.mock.calls[0]?.[1] as { signal: AbortSignal }).signal;
    await wrapper.setProps({ canRead: false });
    expect(requestSignal.aborted).toBe(true);
    resolveRequest(trace({ orderCode: 'REVOKED-DATA' }));
    await flushPromises();
    expect(wrapper.text()).not.toContain('REVOKED-DATA');
    expect(wrapper.text()).toContain('Cần quyền xem đơn và hóa đơn');
  });

  it('shows absent invoice, null and zero distinctly, and separates unavailable voucher data from an empty ledger', async () => {
    get.mockResolvedValueOnce(trace({
      invoice: { id: 'private-invoice', paymentStatus: 'paid', issuedAt: null, paidAt: null, laborTotal: 0, partsTotal: null, fixHomePartsTotal: null, technicianPartsTotal: null, technicianPartWarrantyFeeTotal: null, shippingFee: null, customerShippingShare: null, technicianShippingShare: null, grandTotal: 0, commissionBase: null, commissionRateSnapshot: null, commissionAmount: null, shippingPolicyVersion: null, items: [] },
      voucherFunding: { available: false, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: false },
    }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Tiền công lúc chốt');
    expect(wrapper.text()).toContain('0 ₫');
    expect(wrapper.text()).toContain('Linh kiện lúc chốt');
    expect(wrapper.text()).toContain('Chưa có dữ liệu');
    expect(wrapper.text()).toContain('Sổ voucher chưa khả dụng');
    expect(wrapper.text()).not.toContain('Không có liên kết hoặc bút toán voucher');
    expect(wrapper.text()).not.toContain('Đơn này chưa có hóa đơn được ghi nhận.');

    get.mockResolvedValueOnce(trace({ voucherFunding: { available: true, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: true } }));
    await wrapper.get('button').trigger('click');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Không có liên kết hoặc bút toán voucher đã ghi');
  });

  it('says there is no guarantee only when the server confirms it', async () => {
    for (const [extra, shown] of [[{ guarantee: null }, 'none'], [{}, 'unread']] as const) {
      get.mockResolvedValueOnce(trace(extra));
      const wrapper = mountPanel();
      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(['none', 'unread'].filter((one) => wrapper.find(`[data-testid="finance-guarantee-${one}"]`).exists())).toEqual([shown]);
      wrapper.unmount();
    }
  });

  it('distinguishes an absent invoice and a network error, with a manual retry', async () => {
    get.mockResolvedValueOnce(trace());
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Đơn này chưa có hóa đơn được ghi nhận.');
    expect(wrapper.text()).toContain('Chưa có lần thanh toán được ghi nhận.');
    wrapper.unmount();

    get.mockRejectedValueOnce(new Error('network'));
    const retry = mountPanel();
    await retry.get('button').trigger('click');
    await flushPromises();
    expect(retry.text()).toContain('Chưa tải được dữ liệu đối chiếu tài chính.');
    get.mockResolvedValueOnce(trace());
    await retry.findAll('button').find((button) => button.text().includes('Tải lại'))?.trigger('click');
    await flushPromises();
    expect(retry.text()).toContain('Đơn này chưa có hóa đơn được ghi nhận.');
  });

  it('renders group payment gross separately from its selected allocation without calculating a summary', async () => {
    get.mockResolvedValueOnce(trace({
      scope: 'VISIT_GROUP', visitGroupId: 'private-group-id',
      visitGroupPayment: { visitGroupId: 'private-group-id', payments: [{ id: 'private-payment-id', rail: 'wallet', status: 'verified', amount: 150, selectedAllocation: { serviceOrderId: orderId, invoiceId: 'private-invoice', amount: 25, originalGrossVnd: 50, eligibleBaseVnd: 40, subsidyVnd: 15, customerDueVnd: 25 }, requestedAt: null, verifiedAt: null, failureCode: null }] },
      cashIntents: [{ id: 'private-cash-id', scopeKind: 'VISIT_GROUP', status: 'received', grossVnd: 50, customerDueVnd: 25, groupReceivedAmountVnd: 150, receivedAt: null, cashSettlementId: null, visitGroupPaymentId: null }],
    }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Số tiền lượt này của toàn nhóm');
    expect(wrapper.text()).toContain('Phần phân bổ của đơn');
    expect(wrapper.text()).toContain('Giá trị gốc phân bổ cho đơn');
    expect(wrapper.text()).toContain('Phần khách cần trả cho đơn');
    expect(wrapper.text()).toContain('Đã nhận cho toàn nhóm');
    expect(wrapper.text().match(/150 ₫/g)?.length).toBeGreaterThanOrEqual(2);
    expect(wrapper.text()).toContain('25 ₫');
    expect(wrapper.text()).not.toContain('Tổng đã đối chiếu');
    expect(wrapper.text()).not.toContain('private-invoice');
    expect(wrapper.text()).not.toContain('private-payment-id');
  });

  it('attributes a recorded cash declaration to the technician', async () => {
    get.mockResolvedValueOnce(trace({
      cashSettlement: {
        id: 'private-settlement-id', status: 'pending_confirmation', declaredAmount: 50,
        declaredAt: null, confirmedAmount: null, confirmedAt: null, resolvedAt: null,
      },
    }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Kỹ thuật viên khai báo');
    expect(wrapper.text()).toContain('50 ₫');
  });

  it('shows support evidence only when server availability and local support scope both allow it', async () => {
    const supportCase = { id: 'private-case-id', caseType: 'billing', status: 'resolved', resolutionCode: 'refund_recorded', amount: 0, voucherGrossRefundVnd: null, liableParty: 'platform', resolvedAt: null };
    get.mockResolvedValueOnce(trace({ refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: true, supportCases: [supportCase] } }));
    const noLocalScope = mountPanel({ canReadSupport: false });
    await noLocalScope.get('button').trigger('click');
    await flushPromises();
    expect(noLocalScope.text()).not.toContain('Chứng từ hỗ trợ');
    expect(noLocalScope.text()).not.toContain('refund_recorded');
    noLocalScope.unmount();

    get.mockResolvedValueOnce(trace({ refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: true, supportCases: [supportCase] } }));
    const allowed = mountPanel({ canReadSupport: true });
    await allowed.get('button').trigger('click');
    await flushPromises();
    expect(allowed.text()).toContain('Chứng từ hỗ trợ');
    expect(allowed.text()).toContain('Đã ghi nhận hoàn tiền');
    expect(allowed.text()).toContain('0 ₫');
    expect(allowed.text()).not.toContain('private-case-id');
  });

  it('shows the warranty-operations fee, the technician net payout, billed parts and the warranty money flow', async () => {
    get.mockResolvedValueOnce(trace({
      invoice: { id: 'inv', paymentStatus: 'paid', issuedAt: null, paidAt: null, laborTotal: 500000, partsTotal: 200000, fixHomePartsTotal: 0, technicianPartsTotal: 200000, technicianPartWarrantyFeeTotal: 0, shippingFee: 0, shippingPolicyVersion: null, customerShippingShare: null, technicianShippingShare: null, grandTotal: 700000, commissionBase: 'LABOR', commissionRateSnapshot: 0.1, commissionAmount: 50000, voucherDiscount: null, amountDue: null, partsWarrantyOpsFee: 3000, partsWarrantyOpsRateSnapshot: 0.015, items: [] },
      parts: [{ id: 'p1', name: 'Tụ đề', status: 'installed', referencePriceVnd: 200000, billed: true, warrantyClaimId: null }, { id: 'p2', name: 'Tụ thay', status: 'installed', referencePriceVnd: 250000, billed: false, warrantyClaimId: 'c1' }],
      technicianWalletTransactions: [{ id: 'w1', type: 'ONLINE_EARNING', amount: 647000, source: 'service_order', direction: 'credit', createdAt: null }],
      warranty: { claims: [{ id: 'c1c1c1c1-0000', status: 'resolved', handoverCount: 1, refundAmount: null, handovers: [{ sequence: 1, advanceAmount: 100000, charged: true, refundedAt: null, platformCoveredAmount: 250000 }], walletTransactions: [{ id: 't1', kind: 'replacement_payout', direction: 'credit', amount: 550000, createdAt: null }] }] },
    }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain('Phí vận hành bảo hành');
    expect(text).toContain('647000');
    expect(text).toContain('Đã tính vào tổng hóa đơn');
    expect(text).toContain('Thay trong bảo hành, không tính tiền');
    expect(text).toContain('Cộng ví');
    expect(text).toContain('Trả thợ mới (công và linh kiện)');
    expect(text).toContain('FixHome chịu');
  });
});
