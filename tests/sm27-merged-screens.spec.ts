import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

// The screens of the 27/12 round read together: one fact is said once, and no amount reads as money taken twice.
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: { get }, getHttpStatus: () => undefined, staffKycRequestConfig: () => ({}) }));
import CancellationNote from '../src/components/common/CancellationNote.vue';
import TechnicianGuaranteeNote from '../src/components/common/TechnicianGuaranteeNote.vue';
import SmFinanceTracePanel from '../src/components/console/SmFinanceTracePanel.vue';
import GuaranteeStatusCard from '../src/components/customer/GuaranteeStatusCard.vue';
import WalletGuaranteeOutcome from '../src/components/customer/WalletGuaranteeOutcome.vue';
import { readCancellation } from '../src/utils/cancellation';
import { readWalletGuarantee, type TechnicianGuaranteeOutcome } from '../src/utils/guarantee';

enableAutoUnmount(afterEach);
const RouterLink = { props: ['to'], template: '<a><slot /></a>' };
const global = { stubs: { RouterLink } };
const ORDER = '11111111-1111-4111-8111-111111111111';
const plain = (text: string) => text.replace(/\s+/g, ' ');
const base = { guaranteeId: 'g1', amountVnd: 50000, appliedVnd: 0, releasedVnd: 0, retainedVnd: 0, orderId: 'o1', orderCode: 'FH-1', supportCaseId: 's1', settledAt: '2026-12-26T10:00:00Z' };

describe('the guarantee of a customer, state by state', () => {
  const cases = [
    { status: 'HELD', reasonText: null, settledAt: null, title: 'Đang giữ 50.000 ₫ đảm bảo', reason: false },
    // The texts the server stores for these two only repeat the state.
    { status: 'REVIEW_PENDING', reasonText: 'Quản lý dịch vụ đang xem xét. Tiền chưa bị thu.', settledAt: null, title: 'Khoản đảm bảo 50.000 ₫ đang được xem xét', reason: false },
    { status: 'APPLIED', appliedVnd: 30000, releasedVnd: 20000, reasonText: 'Đã trừ vào hóa đơn sửa chữa, phần còn lại trả về ví.', title: 'Đã trừ 30.000 ₫ vào hóa đơn', reason: false },
    { status: 'RELEASED', releasedVnd: 50000, reasonText: 'Quản lý dịch vụ kết luận báo giá không hợp lý.', title: 'Đã trả 50.000 ₫ về ví', reason: true },
    { status: 'RETAINED', retainedVnd: 50000, reasonText: 'Báo giá đúng với thiết bị', title: 'Đã giữ lại 50.000 ₫', reason: true },
  ];

  it.each(cases)('$status: the wallet and the order say the same, and the reason only when it adds something', ({ title, reason, ...over }) => {
    const guarantee = { ...base, ...over };
    const wallet = plain(mount(WalletGuaranteeOutcome, { props: { guarantee: readWalletGuarantee(guarantee)! }, global }).text());
    const card = plain(mount(GuaranteeStatusCard, { props: { guarantee }, global }).text());
    for (const text of [wallet, card]) {
      expect(text).toContain(title);
      expect(text.includes('Lý do:')).toBe(reason);
      expect(text.includes('không bị trừ thêm')).toBe(over.status === 'RETAINED');
    }
  });

  it('on a cancelled order the conclusion and the case link above are not repeated', () => {
    const reasonText = 'Báo giá đúng với thiết bị';
    const guarantee = { ...base, status: 'RETAINED', retainedVnd: 50000, reasonText };
    const cancellation = readCancellation({ by: 'customer', quoteDispute: { decision: 'REASONABLE', caseId: 's1', conclusionText: reasonText } })!;
    const card = mount(GuaranteeStatusCard, { props: { guarantee, cancellation }, global });
    expect(plain(card.text())).toContain('Đã giữ lại 50.000 ₫');
    expect(card.text()).not.toContain(reasonText);
    expect(card.findAll('a')).toHaveLength(0);
  });
});

describe('a technician reading a cancelled order', () => {
  const REASON = 'Báo giá đúng với thiết bị';
  const outcome: TechnicianGuaranteeOutcome = { status: 'RETAINED', creditedVnd: 45000, reasonText: REASON, supportCaseId: 's1', settledAt: null };
  const cancellation = readCancellation({ by: 'customer', reason: 'Khách từ chối báo giá', quoteDispute: { decision: 'REASONABLE', caseId: 's1', conclusionText: REASON } })!;

  it('reads the conclusion and the case link once, next to the share credited', () => {
    const wrapper = mount({ components: { CancellationNote, TechnicianGuaranteeNote }, setup: () => ({ outcome, cancellation }),
      template: '<div><CancellationNote :cancellation="cancellation" audience="technician" /><TechnicianGuaranteeNote :outcome="outcome" :cancellation="cancellation" /></div>' }, { global });
    expect(plain(wrapper.text())).toContain('Ví của bạn được cộng 45.000 ₫ từ khoản đảm bảo');
    expect(wrapper.text().split(REASON)).toHaveLength(2);
    expect(wrapper.findAll('a')).toHaveLength(1);
  });

  it('keeps the reason and the link when nothing above says them', () => {
    const alone = mount(TechnicianGuaranteeNote, { props: { outcome }, global });
    expect(alone.text()).toContain(`Lý do: ${REASON}`);
    expect(alone.findAll('a')).toHaveLength(1);
  });
});

describe('finance trace of a cancelled order without an invoice', () => {
  const ledger = (kind: string) => [{ id: 'e1', side: 'CUSTOMER', kind: 'HOLD', amountVnd: 50000, createdAt: null }, { id: 'e2', side: 'CUSTOMER', kind, amountVnd: 50000, createdAt: null }];
  const open = async (guarantee?: unknown) => {
    get.mockResolvedValue({ data: { data: { orderId: ORDER, orderCode: 'FH-1', orderStatus: 'cancelled', paymentStatus: 'unpaid', scope: 'SOLO', visitGroupId: null, invoice: null, paymentAttempts: [], cashSettlement: null,
      cashIntents: [], visitGroupPayment: null, dues: { commissionDues: [], platformDues: [] }, technicianWalletTransactions: [],
      refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: false, supportCases: [] },
      voucherFunding: { available: true, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: true }, ...(guarantee ? { guarantee } : {}) } } });
    const wrapper = mount(SmFinanceTracePanel, { props: { orderId: ORDER, accessToken: 't', sessionKey: 's', canRead: true, canReadSupport: true }, global });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    return plain(wrapper.text());
  };
  const money = { id: 'g1', scope: 'BOOKING', amountVnd: 50000, releasedVnd: 0, appliedVnd: 0, retainedVnd: 0, technicianShareVnd: null, platformShareVnd: null, technicianShareBps: 9000 };

  it('tells the first hold from what was finally kept, and points the empty lists to the guarantee', async () => {
    const kept = await open({ ...money, status: 'RETAINED', retainedVnd: 50000, ledger: ledger('COMPENSATION') });
    expect(kept).toContain('Số tiền giữ lúc đặt lịch');
    expect(kept).toContain('Giữ lại theo kết luận');
    expect(kept).toContain('Khoản cộng từ đảm bảo xem ở mục Khoản đảm bảo.');
    expect(kept).not.toContain('Khoản đảm bảo trả về ví xem ở mục');
    const released = await open({ ...money, status: 'RELEASED', releasedVnd: 50000, ledger: ledger('RELEASE') });
    expect(released).toContain('Khoản đảm bảo trả về ví xem ở mục Khoản đảm bảo.');
  });

  it('says the guarantee could not be read when the server does not send it, never that there is none', async () => {
    const text = await open();
    expect(text).toContain('Đơn này chưa có hóa đơn được ghi nhận.');
    expect(text).toContain('Chưa đọc được khoản đảm bảo.');
    expect(text).not.toContain('không có khoản đảm bảo');
  });
});
