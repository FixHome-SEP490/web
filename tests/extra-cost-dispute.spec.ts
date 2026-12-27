import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';

// SM-03 (27/12/2026): an additional cost is reported from its own card and only that cost is locked.
enableAutoUnmount(afterEach);
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'synthetic-customer' } }) }));
const route = reactive({ params: { id: 'o1' }, query: {} });
const { http, visits } = vi.hoisted(() => ({ http: { get: vi.fn(), post: vi.fn() }, visits: { get: vi.fn(), checkout: vi.fn() } }));
vi.mock('../src/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/client')>()), default: http }));
vi.mock('../src/api/visit-groups.api', () => ({ VISIT_DEVICE_LIMIT: 5, visitGroupsApi: visits }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({}) }));
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: { subscribe: () => () => undefined } }));
vi.mock('../src/services/live-updates', () => ({
  LIVE_DEBOUNCE_MS: 150, onOrderChange: () => () => undefined, onBookingChange: () => () => undefined, onResync: () => () => undefined,
  onOrderLocation: () => () => undefined, whileOffline: () => () => undefined, afterRunningRead: async () => undefined,
}));
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
import OrderPage from '../src/pages/customer/CustomerOrderDetailPage.vue';
import VisitPage from '../src/pages/customer/CustomerVisitPage.vue';
import QuoteDisputePanel from '../src/components/console/QuoteDisputePanel.vue';
import QuoteDisputeNotice from '../src/components/common/QuoteDisputeNotice.vue';
import { quoteDisputeApi, readCaseTarget, readQuoteDisputeDetail } from '../src/api/quote-dispute.api';
import { supportCasesApi } from '../src/api/support-cases.api';
import { supportCaseTitle } from '../src/pages/console/support-cases.utils';
import { canCustomerReportCost, canSendCostAgain, canTechnicianReportCost, costStatusLabel, isCostUnderReview } from '../src/utils/extra-cost-dispute';
import { mySupportContextLabel, mySupportRowFromThread } from '../src/utils/my-support-case';

const id = (name: string) => `[data-testid="${name}"]`;
const flat = (value: string) => value.replace(/\s+/g, ' ');
const envelope = (data: unknown) => ({ data: { success: true, data } });
const dispute = (status: string, extra: Record<string, unknown> = {}) => ({ supportCaseId: 's1', caseCode: '#ABCD1234', status, conclusionText: null, decidedAt: null, ...extra });
const later = () => new Date(Date.now() + 3_600_000).toISOString();
const cost = (name: string, extra: Record<string, unknown> = {}) => ({
  id: name, serviceOrderId: 'o1', technicianId: 't1', status: 'pending_approval', reason: `Lý do ${name}`, totalLaborDelta: 80000, totalPartsDelta: 0,
  expiresAt: later(), createdAt: '2026-12-27T01:00:00Z', supersedesId: null, evidenceUrls: null, dispute: null,
  items: [{ id: `${name}-l1`, type: 'labor', description: 'Công thay tụ', quantity: 1, unitPrice: 80000, lineTotal: 80000 }], ...extra,
});
const order = { id: 'o1', code: 'FH-1', bookingId: 'b1', visitGroupId: 'v1', status: 'under_repair', paymentStatus: 'unpaid', laborTotal: 100000, partsTotal: 0, grandTotal: 100000, timeline: [],
  quotation: { id: 'q1', status: 'approved', laborTotal: 100000, partsTotal: 0, items: [{ type: 'labor', description: 'Công sửa', quantity: 1, unitPrice: 100000, lineTotal: 100000 }] } };
const stubs = { RouterLink: true, 'router-link': true, CustomerStopReplaceRequest: true, CustomerCancelledRebookAction: true, MapTilerMap: true, BookingMediaViewer: true, CustomerContinuationPanel: true,
  OrderComplaintPanel: true, WarrantyClaimCard: true, WarrantyClaimModal: true, RebookDialog: true, FailedRepairIncident: true, VoucherCheckoutChooser: true };

describe('SM-03 rules', () => {
  const now = Date.parse('2026-12-27T10:00:00Z');
  const record = (extra: Record<string, unknown> = {}) => ({ id: 'c1', status: 'PENDING_APPROVAL', dispute: null, expiresAt: '2026-12-27T11:00:00Z', ...extra }) as never;

  it('offers the customer a report only while the cost waits, and not on an older backend', () => {
    expect(canCustomerReportCost(record(), now)).toBe(true);
    expect(canCustomerReportCost(record({ dispute: undefined }), now)).toBe(false);
    expect(canCustomerReportCost(record({ dispute: dispute('REASONABLE') }), now)).toBe(false);
    expect(canCustomerReportCost(record({ expiresAt: '2026-12-27T09:00:00Z' }), now)).toBe(false);
    expect(canCustomerReportCost(record({ status: 'APPROVED' }), now)).toBe(false);
  });

  it('offers the technician a report for 7 days after a refusal, once', () => {
    const refused = (extra: Record<string, unknown> = {}) => record({ status: 'REJECTED', decidedAt: '2026-12-21T10:00:00Z', ...extra });
    expect(canTechnicianReportCost(refused(), now)).toBe(true);
    expect(canTechnicianReportCost(refused({ decidedAt: '2026-12-20T09:59:59Z' }), now)).toBe(false);
    expect(canTechnicianReportCost(refused({ dispute: dispute('OPEN') }), now)).toBe(false);
    expect(canTechnicianReportCost(record(), now)).toBe(false);
  });

  it('sends again after a refusal, a lapse or a conclusion that cancelled it, never during the review or twice', () => {
    expect(canSendCostAgain(record({ status: 'REJECTED' }), [])).toBe(true);
    expect(canSendCostAgain(record({ status: 'REJECTED', dispute: dispute('OPEN') }), [])).toBe(false);
    for (const status of ['UNREASONABLE', 'REVISION_REQUESTED']) {
      const cancelled = record({ status: 'CANCELLED', dispute: dispute(status) });
      expect(canSendCostAgain(cancelled, [])).toBe(true);
      expect(canSendCostAgain(cancelled, [record({ id: 'c2', supersedesId: 'c1' })])).toBe(false);
    }
    expect(canSendCostAgain(record({ status: 'CANCELLED' }), [])).toBe(false);
    expect(isCostUnderReview(record({ dispute: dispute('OPEN') }))).toBe(true);
    expect(costStatusLabel(record({ dispute: dispute('OPEN') }), { PENDING_APPROVAL: 'Chờ khách duyệt' })).toBe('SM đang xem xét');
    expect(costStatusLabel(record(), { PENDING_APPROVAL: 'Chờ khách duyệt' })).toBe('Chờ khách duyệt');
  });
});

describe.each(['solo', 'visit'] as const)('%s · an additional cost reported by the customer', (kind) => {
  let costs: ReturnType<typeof cost>[];
  const prefix = kind === 'visit' ? 'visit-cost' : 'cost';
  async function open() {
    route.params.id = kind === 'visit' ? 'v1' : 'o1';
    const wrapper = mount(kind === 'visit' ? VisitPage : OrderPage, { attachTo: document.body, global: { stubs } });
    await flushPromises();
    return wrapper;
  }
  beforeEach(() => {
    setActivePinia(createPinia());
    costs = [cost('c1'), cost('c2')];
    http.post.mockReset();
    http.get.mockReset().mockImplementation(async (url: string) => {
      if (url === '/service-orders/o1') return envelope(structuredClone(order));
      if (url.endsWith('/additional-costs')) return envelope(structuredClone(costs));
      return envelope(url.endsWith('/invoice') || url.endsWith('/cash-settlement') ? null : []);
    });
    visits.get.mockResolvedValue({ id: 'v1', status: 'accepted', leadBookingId: 'b1', items: [{ id: 'i1', sequence: 1, serviceId: 's', booking: { id: 'b1', status: 'MATCHED', serviceName: 'Máy 1' } }] });
    visits.checkout.mockResolvedValue({ visitGroupId: 'v1', total: 0, waiting: 1, ready: false, paid: false, devices: [{ bookingId: 'b1', serviceOrderId: 'o1', state: 'open' }] });
  });
  const buttons = (w: Awaited<ReturnType<typeof open>>, text: string) => w.findAll('button').filter((b) => b.text() === text);

  it('sends one report for a double submit, locks that cost and leaves the other one to decide', async () => {
    const w = await open();
    expect(buttons(w, 'Đồng ý chi phí')).toHaveLength(2);
    await w.get(id(`${prefix}-report-c1`)).trigger('click');
    await flushPromises();
    const form = document.body.querySelector<HTMLFormElement>(id('quote-report-dialog'))!;
    expect(form.textContent).toContain('Báo chi phí phát sinh không hợp lý');
    expect(form.textContent).toContain('Phần việc đã duyệt vẫn tiếp tục');
    const reason = form.querySelector<HTMLTextAreaElement>(id('quote-report-reason'))!;
    reason.value = 'Phần này không cần làm';
    reason.dispatchEvent(new Event('input'));
    await flushPromises();
    http.post.mockImplementation(async () => {
      costs[0].dispute = dispute('OPEN') as never;
      return envelope({ supportCaseId: 's1', caseCode: '#ABCD1234', additionalCost: costs[0] });
    });
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(http.post.mock.calls).toEqual([['/additional-costs/c1/report', { requestId: expect.any(String), reason: 'Phần này không cần làm' }]]);
    const notice = w.get(id('quote-dispute')).text();
    expect(notice).toContain('SM đang xem xét');
    expect(notice).toContain('#ABCD1234');
    expect(w.find(id(`${prefix}-report-c1`)).exists()).toBe(false);
    expect(buttons(w, 'Đồng ý chi phí')).toHaveLength(1);
    expect(buttons(w, 'Từ chối')).toHaveLength(1);
  });

  it('found reasonable: the customer decides again and cannot report it twice', async () => {
    costs = [cost('c1', { dispute: dispute('REASONABLE', { conclusionText: 'Tụ hỏng thật' }) })];
    const w = await open();
    const notice = w.get(id('quote-dispute')).text();
    expect(notice).toContain('chi phí phát sinh hợp lý');
    expect(notice).toContain('Tụ hỏng thật');
    expect(w.find(id(`${prefix}-report-c1`)).exists()).toBe(false);
    http.post.mockResolvedValue(envelope({ ...costs[0], status: 'approved' }));
    await buttons(w, 'Đồng ý chi phí')[0].trigger('click');
    await flushPromises();
    expect(http.post.mock.calls[0]).toEqual(['/additional-costs/c1/decision', { action: 'APPROVE' }]);
  });
});

describe('SM-03 words', () => {
  const notice = (status: string, props: Record<string, unknown> = {}) => mount(QuoteDisputeNotice, { props: { dispute: dispute(status), target: 'ADDITIONAL_COST', ...props }, global: { stubs } }).text();

  it('says to each side what the conclusion changes', () => {
    expect(notice('UNREASONABLE')).toContain('Bạn không phải trả khoản này. Phần đã duyệt không thay đổi.');
    expect(notice('REVISION_REQUESTED', { audience: 'technician' })).toContain('Vui lòng sửa và gửi lại');
    expect(notice('OPEN', { audience: 'technician' })).toContain('Bạn tiếp tục phần việc đã duyệt');
    // The technician asked after a refusal: the customer has nothing left to decide.
    expect(notice('OPEN', { pending: false })).toContain('Bạn không cần làm gì thêm');
    expect(notice('REASONABLE', { pending: false })).not.toContain('Bạn có thể đồng ý');
  });

  it('names the case by its target in "Hỗ trợ FixHome" and on the manager screens', async () => {
    const target = { type: 'ADDITIONAL_COST', id: 'c1' };
    const row = { caseId: '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e', caseType: 'quote_dispute', scope: 'ORDER', category: null, caseStatus: 'open', channel: 'customer',
      context: { serviceOrderId: '9f3e21aa-0000-4000-8000-000000000001', orderCode: 'FH-1', bookingId: null }, lastMessage: null, unreadCount: 0, activityAt: '2026-12-27T01:00:00Z' };
    http.get.mockResolvedValue({ data: { success: true, statusCode: 200, message: 'OK', data: [{ ...row, target }, { ...row, target: null }], meta: { page: 1, limit: 20, total: 2, totalPages: 1, unreadThreads: 0 } } });
    const [extra, first] = (await supportCasesApi.listMineThreads()).data.map(mySupportRowFromThread);
    expect(mySupportContextLabel(extra as never, 'customer')).toBe('Đơn #9F3E21AA · Chi phí phát sinh');
    expect(mySupportContextLabel(first as never, 'customer')).toBe('Đơn #9F3E21AA · Xem xét báo giá');
    expect(supportCaseTitle({ caseType: 'quote_dispute', target } as never)).toBe('Chi phí phát sinh');
    expect(supportCaseTitle({ caseType: 'quote_dispute' } as never)).toBe('Tranh chấp báo giá');
    expect(readCaseTarget({ type: 'SOMETHING', id: 'x' })).toBeNull();
  });
});

describe('SM-03 · the manager concludes on an additional cost', () => {
  const raw = (extra: Record<string, unknown> = {}) => ({
    targetType: 'ADDITIONAL_COST', quotationId: null, additionalCostRequestId: 'c1', targetPending: true, quotationNo: 'FH-1-PS1', orderClosed: false,
    proposalReason: 'Tụ hỏng cần thay', proposalPhotoUrls: ['https://example.test/a.jpg', 'cloudinary://x'], laborTotal: 80000, partsTotal: 0, grandTotal: 80000,
    items: [{ id: 'l1', name: 'Công thay tụ', type: 'labor', quantity: 1, unitPrice: 80000, amount: 80000, reported: true }],
    customerReason: 'Không cần thiết', technicianReason: null, guarantee: null, allowedDecisions: ['REASONABLE', 'UNREASONABLE', 'REQUEST_REVISION'], ...extra,
  });
  const panel = (value: Record<string, unknown>, props: Record<string, unknown> = {}) => mount(QuoteDisputePanel, {
    props: { caseId: 'case-1', dispute: readQuoteDisputeDetail(value), review: null, canDecide: true, ...props }, global: { stubs: { teleport: true } },
  });

  it('shows the proposal and says only it changes, even when the case carries a guarantee', async () => {
    const w = panel(raw(), { guarantee: { status: 'HELD', amountVnd: 50000 } });
    const text = flat(w.text());
    expect(text).toContain('Chi phí phát sinh đang tranh chấp');
    expect(text).toContain('Đề xuất FH-1-PS1 · Đơn còn mở');
    expect(text).toContain('Tụ hỏng cần thay');
    expect(w.findAll('img').map((img) => img.attributes('src'))).toEqual(['https://example.test/a.jpg']);
    expect(w.find(id('quote-dispute-guarantee')).exists()).toBe(false);
    expect(text).not.toContain('50.000');
    for (const words of ['Khách được đồng ý hoặc từ chối khoản này', 'Chỉ khoản phát sinh này bị hủy', 'kỹ thuật viên gửi lại khoản mới']) expect(text).toContain(words);
    expect(text).not.toContain('Đơn sẽ đóng');
    http.post.mockReset().mockResolvedValue({ data: {} });
    await w.get(id('quote-decision-UNREASONABLE')).setValue(true);
    await w.get(id('quote-decision-reason')).setValue('Không cần thay phần này');
    await w.get(id('quote-dispute-form')).trigger('submit');
    const dialog = w.get('[role="dialog"]');
    expect(flat(dialog.text())).toContain('Đơn vẫn tiếp tục, phần đã duyệt và khoản đảm bảo không thay đổi.');
    await dialog.findAll('button').find((b) => b.text() === 'Xác nhận kết luận')!.trigger('click');
    await flushPromises();
    expect(http.post.mock.calls).toEqual([['/support/cases/case-1/quote-dispute/decision', { requestId: expect.any(String), decision: 'UNREASONABLE', reason: 'Không cần thay phần này' }]]);
    expect(w.emitted('done')).toEqual([['Đã ghi kết luận: Chi phí phát sinh không hợp lý.']]);
  });

  it('a finding after a refusal, or on an ended order, says nothing changes', () => {
    const text = flat(panel(raw({ targetPending: false, allowedDecisions: ['REASONABLE', 'UNREASONABLE'] })).text());
    expect(text).toContain('Chỉ ghi nhận kết luận. Khoản này, đơn và khoản đảm bảo không thay đổi.');
    expect(readQuoteDisputeDetail(raw({ additionalCostRequestId: null }))).toBeNull();
  });

  it('a quotation still goes to its own route', async () => {
    http.post.mockReset().mockResolvedValue(envelope({ supportCaseId: 's1' }));
    await quoteDisputeApi.report('q1', { requestId: 'r', reason: 'x' });
    expect(http.post.mock.calls[0][0]).toBe('/quotations/q1/report');
  });
});
