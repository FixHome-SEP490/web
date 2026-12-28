import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: { get }, getHttpStatus: () => undefined, staffKycRequestConfig: () => ({}) }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: {}, query: {} }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ conversations: [] }) }));
import CancellationNote from '../src/components/common/CancellationNote.vue';
import SmFinanceTracePanel from '../src/components/console/SmFinanceTracePanel.vue';
import CustomerWalletPage from '../src/pages/customer/CustomerWalletPage.vue';
import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';
import { ordersApi } from '../src/api/orders.api';
import { readCancellation } from '../src/utils/cancellation';
import { readTechnicianOutcome, readWalletGuarantee, technicianOutcomeText } from '../src/utils/guarantee';

// SM-05: the customer, the technician and the manager each read what became of a guarantee, never guessed from a balance.
const ORDER = '11111111-1111-4111-8111-111111111111';
const REASON = 'Báo giá đúng với thiết bị';
const RouterLink = { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : `${to.path}?caseId=${to.query?.caseId}`"><slot /></a>' };
const stubs = { RouterLink };
const kept = { guaranteeId: 'g1', status: 'RETAINED', amountVnd: 50000, releasedVnd: 0, appliedVnd: 0, retainedVnd: 50000, orderId: ORDER, orderCode: 'FH-1', bookingId: 'b1', visitGroupId: null,
  supportCaseId: 's1', settledAt: '2026-12-26T10:00:00Z', reasonText: REASON };
const hold = (guarantee: unknown) => ({ id: 't1', type: 'guarantee_hold', amount: 50000, balanceAfter: 30000, description: 'Giữ khoản đảm bảo đặt lịch', createdAt: '2026-12-25T10:00:00Z', guarantee });
const plain = (text: string) => text.replace(/\s+/g, ' ');

beforeEach(() => get.mockReset());

describe('customer wallet', () => {
  const open = async (...transactions: unknown[]) => {
    get.mockResolvedValue({ data: { data: { balance: 30000, heldVnd: 0, transactions, meta: { page: 1, limit: 20, total: transactions.length, totalPages: 1 } } } });
    const w = mount(CustomerWalletPage, { global: { stubs } });
    await flushPromises();
    return w;
  };

  it('shows the original hold and what became of it, with the reason, the time, the order and the case', async () => {
    const w = await open(hold(kept));
    const row = w.get('[data-testid="wallet-transactions"]').get('li');
    expect(plain(row.text())).toContain('−50.000');
    const outcome = row.get('[data-testid="wallet-guarantee"]');
    expect(outcome.attributes('data-status')).toBe('RETAINED');
    expect(plain(outcome.text())).toMatch(/Đã giữ lại 50\.000 ₫.*Kết quả lúc.*Lý do: Báo giá đúng với thiết bị/);
    expect(outcome.findAll('a').map(a => [a.text(), a.attributes('href')])).toEqual([['Đơn #FH-1', `/app/orders/${ORDER}`], ['Xem yêu cầu hỗ trợ', '/app/messages?caseId=s1']]);
  });

  it('a held one opens its booking or visit; other entries and an older server show nothing more', async () => {
    const held = { ...kept, status: 'HELD', retainedVnd: 0, orderId: null, orderCode: null, supportCaseId: null, settledAt: null, reasonText: null };
    const w = await open(hold(held), { ...hold({ ...held, visitGroupId: 'v1', bookingId: null }), id: 't2' }, { ...hold(undefined), id: 't3' }, { id: 't4', type: 'top_up', amount: 1, balanceAfter: 1, description: null, createdAt: '2026-12-25T10:00:00Z', guarantee: null });
    const rows = w.get('[data-testid="wallet-transactions"]').findAll('li');
    expect(rows.slice(0, 2).map(r => r.get('a').attributes('href'))).toEqual(['/app/bookings/b1', '/app/visits/v1']);
    expect(rows[0].text()).toContain('Đang giữ');
    expect(rows.slice(2).map(r => r.find('[data-testid="wallet-guarantee"]').exists())).toEqual([false, false]);
  });

  it('a state it does not know reads as not confirmed, never as kept or returned', () => {
    expect(readWalletGuarantee({ ...kept, status: 'LATER' })?.status).toBe('UNKNOWN');
    expect(readWalletGuarantee(null)).toBeNull();
  });
});

describe('a cancelled order', () => {
  it('carries the manager\'s words beside the decision', () => {
    const cancellation = readCancellation({ by: 'customer', quoteDispute: { decision: 'REASONABLE', decidedAt: null, caseId: null, conclusionText: REASON } })!;
    const w = mount(CancellationNote, { props: { cancellation, audience: 'customer' }, global: { stubs } });
    expect(w.get('[data-testid="cancellation-conclusion"]').text()).toBe(`Lý do kết luận: ${REASON}`);
  });

  it('the technician reads the share they received; anything else the server might send is dropped', async () => {
    const outcome = { status: 'RETAINED', creditedVnd: 45000, reasonText: REASON, supportCaseId: 's1', settledAt: '2026-12-26T10:00:00Z' };
    const row = { id: ORDER, code: 'FH-1', status: 'cancelled', historical: true, createdAt: '2026-12-25T10:00:00Z', cancelledAt: '2026-12-26T10:00:00Z',
      guaranteeOutcome: { ...outcome, amountVnd: 50000, platformShareVnd: 5000 } };
    get.mockResolvedValue({ data: { data: row } });
    expect((await ordersApi.getTechnicianOrder(ORDER) as { guaranteeOutcome?: unknown }).guaranteeOutcome).toEqual(outcome);
    get.mockResolvedValue({ data: { data: [row], meta: { total: 1 } } });
    const w = mount(TechnicianJobsPage, { global: { stubs } });
    await flushPromises();
    const text = plain(w.get('[data-testid="technician-historical-order"]').text());
    expect(text).toContain('Ví của bạn được cộng 45.000 ₫ từ khoản đảm bảo');
    expect(text).toContain(`Lý do: ${REASON}`);
    expect(text).not.toMatch(/50\.000|\b5\.000/);
    w.unmount();
  });

  it('a missing amount says nothing instead of 0đ', () => {
    expect(readTechnicianOutcome({ status: 'RETAINED' })).toBeNull();
    expect(technicianOutcomeText(readTechnicianOutcome({ status: 'RELEASED', creditedVnd: 0 })!)).toContain('trả lại khách');
  });
});

describe('finance trace of the service manager', () => {
  const guarantee = { id: 'g1', scope: 'BOOKING', status: 'RETAINED', amountVnd: 50000, heldAt: '2026-12-25T10:00:00Z', settledAt: '2026-12-26T10:00:00Z', releasedVnd: 0, appliedVnd: 0, retainedVnd: 50000,
    technicianShareVnd: 45000, platformShareVnd: 5000, technicianShareBps: 9000, reasonText: REASON, supportCaseId: 's1',
    ledger: [{ id: 'e1', side: 'CUSTOMER', kind: 'HOLD', amountVnd: 50000, createdAt: '2026-12-25T10:00:00Z' }, { id: 'e2', side: 'TECHNICIAN', kind: 'COMPENSATION', amountVnd: 45000, createdAt: '2026-12-26T10:00:00Z' }] };
  const open = async (extra: Record<string, unknown>, canReadSupport = true) => {
    get.mockResolvedValue({ data: { data: { orderId: ORDER, orderCode: 'FH-1', orderStatus: 'cancelled', paymentStatus: 'unpaid', scope: 'SOLO', visitGroupId: null, invoice: null, paymentAttempts: [], cashSettlement: null,
      cashIntents: [], visitGroupPayment: null, dues: { commissionDues: [], platformDues: [] }, technicianWalletTransactions: [],
      refunds: { totalRefundedVnd: null, customerWalletTransactions: [], supportCasesAvailable: false, supportCases: [] },
      voucherFunding: { available: true, link: null, entries: [] }, dataAvailability: { voucherLedgerAvailable: true }, ...extra } } });
    const w = mount(SmFinanceTracePanel, { props: { orderId: ORDER, accessToken: 'token', sessionKey: 's', canRead: true, canReadSupport }, global: { stubs } });
    await w.get('button').trigger('click');
    await flushPromises();
    return w;
  };

  it('shows the guarantee of a cancelled order that has no invoice, with both shares and its entries', async () => {
    const w = await open({ guarantee });
    expect(w.text()).toContain('Đơn này chưa có hóa đơn được ghi nhận.');
    const section = w.get('[data-testid="finance-guarantee"]');
    const text = plain(section.text());
    for (const part of ['Đã giữ lại theo kết luận', REASON, 'Phần kỹ thuật viên (90%)', '45.000', 'Phần FixHome', 'Giữ từ ví khách', 'Cộng vào ví kỹ thuật viên']) expect(text).toContain(part);
    expect(section.get('a').attributes('href')).toBe('/console/support/s1');
  });

  it('none, and could not be read, are said apart; reading again only reads', async () => {
    const none = await open({ guarantee: null, dataAvailability: { voucherLedgerAvailable: true, guaranteeAvailable: true } });
    expect(none.get('[data-testid="finance-guarantee-none"]').text()).toBe('Đơn này không có khoản đảm bảo.');
    expect(none.find('[data-testid="finance-guarantee-unread"]').exists()).toBe(false);
    const unavailable = { dataAvailability: { voucherLedgerAvailable: true, guaranteeAvailable: false } };
    for (const extra of [{}, { guarantee: 'x' }, { guarantee: {} }, unavailable, { ...unavailable, guarantee: null }]) {
      const w = await open(extra);
      expect(w.get('[data-testid="finance-guarantee-unread"]').text()).toContain('Chưa đọc được khoản đảm bảo.');
      expect(w.find('[data-testid="finance-guarantee-none"]').exists()).toBe(false);
      expect(w.find('[data-testid="finance-guarantee"]').exists()).toBe(false);
      expect(w.text()).toContain('Hóa đơn đã chốt');
    }
    const w = await open({});
    const body = (await get.mock.results.at(-1)!.value).data.data;
    get.mockResolvedValue({ data: { data: { ...body, guarantee } } });
    const reads = get.mock.calls.length;
    await w.get('[data-testid="finance-guarantee-unread"] button').trigger('click');
    await flushPromises();
    expect(get.mock.calls.length).toBe(reads + 1);
    expect(w.find('[data-testid="finance-guarantee"]').exists()).toBe(true);
  });

  it('a cash order names the credit to the technician; a visit shows the whole and this order apart', async () => {
    const applied = { ...guarantee, status: 'APPLIED', appliedVnd: 50000, appliedToOrderVnd: 20000, retainedVnd: 0, technicianShareVnd: 0, platformShareVnd: 0,
      ledger: [guarantee.ledger[0], { id: 'e3', side: 'TECHNICIAN', kind: 'APPLY', amountVnd: 20000, createdAt: '2026-12-26T10:00:00Z' }] };
    const solo = plain((await open({ guarantee: applied })).get('[data-testid="finance-guarantee"]').text());
    expect(solo).toContain('Cộng vào ví kỹ thuật viên (phần hóa đơn khách trả bằng đảm bảo)');
    expect(solo).not.toMatch(/cả lượt|của đơn này|Dùng chung/);
    const visit = await open({ guarantee: { ...applied, scope: 'VISIT_GROUP' } });
    const text = plain(visit.get('[data-testid="finance-guarantee"]').text());
    expect(text).toContain('Dùng chung cho cả lịch nhiều thiết bị, không tính riêng từng thiết bị');
    expect(text).toMatch(/Đã trừ vào hóa đơn \(cả lượt\) ?50\.000.*Trừ vào hóa đơn của đơn này ?20\.000/);
    const empty = await open({ guarantee: { ...applied, ledger: [] } });
    expect(empty.get('[data-testid="finance-guarantee"]').text()).toContain('Chưa đọc được giao dịch ví của khoản đảm bảo.');
  });

  it('missing figures are said to be missing, an unknown state is being verified, and the case link follows the permission', async () => {
    const section = (await open({ guarantee: { id: 'g1', status: 'LATER', supportCaseId: 's1' } }, false)).get('[data-testid="finance-guarantee"]');
    expect(section.text()).toContain('Đang xác minh kết quả');
    expect(section.text()).toContain('Chưa có dữ liệu');
    expect(section.text()).not.toContain('0 ₫');
    expect(section.find('a').exists()).toBe(false);
    // The server names no state it does not know: the record stays, its outcome is being verified.
    expect((await open({ guarantee: { ...guarantee, status: null } })).get('[data-testid="finance-guarantee"]').text()).toContain('Đang xác minh kết quả');
  });
});
