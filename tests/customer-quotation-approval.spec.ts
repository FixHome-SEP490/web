import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { toast } from 'vue-sonner';

enableAutoUnmount(afterEach);
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'synthetic-customer' } }) }));
const route = reactive({ params: { id: 'o1' }, query: {} });
const { http, visits, listeners } = vi.hoisted(() => ({
  http: { get: vi.fn(), post: vi.fn() },
  visits: { get: vi.fn(), checkout: vi.fn() },
  listeners: new Map<string, () => void>(),
}));
vi.mock('../src/api/client', () => ({ default: http }));
vi.mock('../src/api/visit-groups.api', () => ({ VISIT_DEVICE_LIMIT: 5, visitGroupsApi: visits }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({}) }));
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: { subscribe: () => () => undefined } }));
vi.mock('../src/services/live-updates', () => ({
  LIVE_DEBOUNCE_MS: 150,
  onOrderChange: (id: string, callback: () => void) => { listeners.set(id, callback); return () => listeners.delete(id); },
  onBookingChange: () => () => undefined, onResync: () => () => undefined,
  onOrderLocation: () => () => undefined, whileOffline: () => () => undefined,
  afterRunningRead: async () => undefined,
}));
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
import OrderPage from '../src/pages/customer/CustomerOrderDetailPage.vue';
import VisitPage from '../src/pages/customer/CustomerVisitPage.vue';

const envelope = (data: unknown) => ({ data: { data } });
const quote = (id: string, status = 'sent') => ({ id: `q-${id}`, status, items: [{ type: 'labor', description: 'Công sửa', quantity: 1, unitPrice: 100000, lineTotal: 100000 }], laborTotal: 100000, partsTotal: 0 });
const order = (id: string, status = 'sent') => ({
  id, code: `FH-${id}`, bookingId: `b-${id}`, visitGroupId: 'v1', status: 'en_route',
  paymentStatus: 'unpaid', laborTotal: 100000, partsTotal: 0, grandTotal: 100000,
  quotation: quote(id, status), timeline: [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe.each(['solo', 'visit'] as const)('%s quotation approval', kind => {
  let states: Record<string, ReturnType<typeof order>>;
  let read: ((id: string) => Promise<unknown>) | undefined;
  const approveSelector = kind === 'visit' ? '[data-testid="visit-quote-approve"]' : '[data-testid="order-costs"] button:last-child';
  const checkSelector = '[data-testid="quotation-check-status"]';
  async function open() {
    route.params.id = kind === 'visit' ? 'v1' : 'o1';
    const wrapper = mount(kind === 'visit' ? VisitPage : OrderPage, {
      attachTo: document.body,
      global: { stubs: { RouterLink: true, 'router-link': true, CustomerStopReplaceRequest: true, CustomerCancelledRebookAction: true, MapTilerMap: true, BookingMediaViewer: true,
        // Sibling panels are covered by their own specs; keep the single-listener mock focused on approval.
        CustomerContinuationPanel: true,
        OrderComplaintPanel: true, WarrantyClaimCard: true, WarrantyClaimModal: true,
        RebookDialog: true, FailedRepairIncident: true, VoucherCheckoutChooser: true } },
    });
    await flushPromises();
    if (kind === 'visit') await wrapper.get('[data-testid="visit-device-select-2"]').trigger('click');
    return wrapper;
  }
  const targetId = kind === 'visit' ? 'o2' : 'o1';
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    states = { o1: order('o1'), o2: order('o2'), o3: order('o3') };
    read = undefined;
    http.get.mockImplementation(async (url: string) => {
      const match = /^\/service-orders\/(o\d)$/.exec(url);
      if (match) return read ? read(match[1]) : envelope(structuredClone(states[match[1]]));
      return envelope([]);
    });
    http.post.mockImplementation(async () => { states[targetId].quotation.status = 'approved'; return envelope(quote(targetId, 'approved')); });
    visits.get.mockResolvedValue({ id: 'v1', status: 'accepted', leadBookingId: 'b-o1', items: [1, 2, 3].map(n => ({
      id: `i${n}`, sequence: n, serviceId: 's', booking: { id: `b-o${n}`, status: 'MATCHED', serviceName: `Máy ${n}` },
    })) });
    visits.checkout.mockResolvedValue({ visitGroupId: 'v1', total: 0, waiting: 3, ready: false, paid: false,
      devices: [1, 2, 3].map(n => ({ bookingId: `b-o${n}`, serviceOrderId: `o${n}`, state: 'open' })),
    });
  });

  it('sends one APPROVE POST for rapid clicks and stays busy through the confirming GET', async () => {
    const w = await open();
    const post = deferred<ReturnType<typeof envelope>>();
    http.post.mockReturnValue(post.promise);
    const button = w.get(approveSelector);
    // Dispatch twice in one tick: disabled rendering must not be the only lock.
    (button.element as HTMLButtonElement).click();
    (button.element as HTMLButtonElement).click();
    await flushPromises();
    expect(http.post.mock.calls).toEqual([[`/quotations/q-${targetId}/decision`, { action: 'APPROVE' }]]);
    expect(button.attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('Đang duyệt báo giá');
    const get = deferred<ReturnType<typeof envelope>>();
    read = async id => id === targetId ? get.promise : envelope(states[id]);
    post.resolve(envelope(quote(targetId, 'approved')));
    await flushPromises();
    expect(w.text()).not.toContain('Đã duyệt báo giá');
    expect(w.get(approveSelector).attributes('disabled')).toBeDefined();
    if (kind === 'visit') {
      expect(w.get('[data-testid="visit-device-panel-2"]').exists()).toBe(true);
      expect(w.get('[data-testid="visit-device-quotation-status-2"]').exists()).toBe(true);
    }
    get.resolve(envelope(order(targetId, 'approved')));
    await flushPromises();
    expect(w.text()).toContain('Đã duyệt báo giá');
    expect(w.find(approveSelector).exists()).toBe(false);
  });

  /** A button of the teleported quotation refusal dialog, by its label. */
  const dialogButton = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(button => button.textContent?.trim() === label);

  it('asks before rejecting a solo quotation, which cancels the whole order', async () => {
    if (kind !== 'solo') return;
    const w = await open();
    const reject = w.findAll('[data-testid="order-costs"] button').find(b => b.text().includes('Từ chối báo giá'))!;
    await reject.trigger('click');
    await flushPromises();
    // Was window.confirm; the dialog states the same consequence before anything is sent.
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('Đơn sẽ được hủy, thiết bị không được sửa.');
    expect(http.post).not.toHaveBeenCalled();
    dialogButton('Quay lại')!.click();
    await flushPromises();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(http.post).not.toHaveBeenCalled();
    await reject.trigger('click');
    await flushPromises();
    dialogButton('Từ chối báo giá')!.click();
    await flushPromises();
    expect(http.post.mock.calls[0]).toEqual(['/quotations/q-o1/decision', { action: 'REJECT' }]);
  });

  it('shows the inspection fee acknowledgement after 422 INSPECTION_FEE_ACK_REQUIRED and sends it once ticked', async () => {
    if (kind !== 'solo') return;
    http.post
      .mockRejectedValueOnce({ response: { status: 422, data: { error: { code: 'INSPECTION_FEE_ACK_REQUIRED', message: 'x', details: { amountVnd: 50000, policyVersion: 'IF1-50000' } } } } })
      .mockResolvedValueOnce(envelope(quote('o1', 'rejected')));
    const w = await open();
    await w.findAll('[data-testid="order-costs"] button').find(b => b.text().includes('Từ chối báo giá'))!.trigger('click');
    await flushPromises();
    dialogButton('Từ chối báo giá')!.click();
    await flushPromises();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Phí kiểm tra 50.000 ₫ sẽ được thanh toán qua hóa đơn FixHome.');
    expect(dialog.textContent).toContain('Tôi đồng ý thanh toán phí kiểm tra');
    expect(dialogButton('Từ chối báo giá')!.disabled).toBe(true);
    const ack = document.body.querySelector<HTMLInputElement>('[data-testid="reject-inspection-ack"]')!;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    await flushPromises();
    dialogButton('Từ chối báo giá')!.click();
    await flushPromises();
    expect(http.post.mock.calls[1]).toEqual(['/quotations/q-o1/decision', { action: 'REJECT', inspectionFeeAcknowledged: true }]);
  });

  it.each([
    ['unpaid', true],
    ['paid', false],
  ] as const)('shows a cancelled order\'s %s INSPECTION invoice in its own card without vouchers', async (paymentStatus, payable) => {
    if (kind !== 'solo') return;
    states.o1 = { ...order('o1', 'rejected'), status: 'cancelled', visitGroupId: null, paymentStatus } as unknown as ReturnType<typeof order>;
    http.get.mockImplementation(async (url: string) => {
      if (url === '/service-orders/o1') return envelope(structuredClone(states.o1));
      if (url === '/service-orders/o1/invoice') return envelope({ id: 'inv-fee', serviceOrderId: 'o1', kind: 'INSPECTION', laborTotal: 50000, partsTotal: 0, grandTotal: 50000, paymentStatus,
        items: [{ id: 'line-1', type: 'labor', description: 'Phí kiểm tra', quantity: 1, unitPrice: 50000, lineTotal: 50000 }] });
      return envelope([]);
    });
    const w = await open();
    const card = w.get('[data-testid="inspection-invoice"]');
    expect(card.text()).toContain('Hóa đơn phí kiểm tra');
    // FhMoney renders the number and the currency sign in separate elements: text() joins them without a space.
    expect(card.text()).toMatch(/50\.000\s*₫/);
    expect(card.find('[data-testid="inspection-invoice-pay"]').exists()).toBe(payable);
    expect(card.find('[data-testid="inspection-invoice-paid"]').exists()).toBe(!payable);
    if (payable) expect(card.text()).toContain('Không áp dụng ưu đãi');
    // Never warranty or review for a cancelled order.
    expect(w.text()).not.toContain('Đánh giá kỹ thuật viên');
  });

  it('keeps a REPAIR invoice of a cancelled order hidden as before', async () => {
    if (kind !== 'solo') return;
    states.o1 = { ...order('o1', 'rejected'), status: 'cancelled', visitGroupId: null } as unknown as ReturnType<typeof order>;
    http.get.mockImplementation(async (url: string) => {
      if (url === '/service-orders/o1') return envelope(structuredClone(states.o1));
      if (url === '/service-orders/o1/invoice') return envelope({ id: 'inv-1', serviceOrderId: 'o1', kind: 'REPAIR', laborTotal: 100000, partsTotal: 0, grandTotal: 100000, paymentStatus: 'unpaid', items: [] });
      return envelope([]);
    });
    const w = await open();
    expect(w.find('[data-testid="inspection-invoice"]').exists()).toBe(false);
    expect(w.find('[data-testid="pay-after-completion"]').exists()).toBe(false);
  });

  it('says the technician has arrived once the check-in is verified without a pending quote, and Chờ duyệt báo giá when SENT', async () => {
    if (kind !== 'solo') return;
    states.o1 = { ...order('o1'), arrivalVerified: true, technician: { id: 't1', fullName: 'Thợ' }, quotation: quote('o1', 'approved') } as unknown as ReturnType<typeof order>;
    const arrived = await open();
    expect(arrived.get('[data-testid="order-status-pill"]').text()).toBe('Đã đến nơi');

    states.o1 = { ...order('o1'), arrivalVerified: true, technician: { id: 't1', fullName: 'Thợ' }, quotation: quote('o1', 'sent') } as unknown as ReturnType<typeof order>;
    const quoted = await open();
    expect(quoted.get('[data-testid="order-status-pill"]').text()).toBe('Chờ duyệt báo giá');
  });

  it('keeps a solo detail and focused control mounted during a socket refresh', async () => {
    if (kind !== 'solo') return;
    const refresh = deferred<ReturnType<typeof envelope>>();
    const w = await open();
    const approve = w.get(approveSelector);
    approve.element.focus();
    read = async id => id === targetId ? refresh.promise : envelope(structuredClone(states[id]));
    (listeners.get(targetId) as unknown as (event: { kinds: string[] }) => void)({ kinds: ['status'] });
    await flushPromises();
    expect(w.find('[aria-label="Đang tải đơn"]').exists()).toBe(false);
    expect(w.text()).toContain('FH-o1');
    expect(document.activeElement).toBe(approve.element);
    refresh.resolve(envelope(structuredClone(states[targetId])));
    await flushPromises();
    expect(w.find('[aria-label="Đang tải đơn"]').exists()).toBe(false);
    expect(document.activeElement).toBe(approve.element);
    w.unmount();
  });

  it('keeps keyboard focus at the quotation result after its approval button disappears', async () => {
    const w = await open();
    (w.get(approveSelector).element as HTMLButtonElement).focus();
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(document.activeElement?.textContent).toBe(kind === 'visit' ? 'Đã duyệt báo giá của máy này.' : 'Đã duyệt báo giá.');
  });

  it('keeps a successful POST with a stale SENT GET uncertain until a read-only check confirms', async () => {
    const w = await open();
    http.post.mockResolvedValue(envelope(quote(targetId, 'approved')));
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Chưa xác nhận được kết quả');
    expect(w.get(approveSelector).attributes('disabled')).toBeDefined();
    states[targetId].quotation.status = 'approved';
    await w.get(checkSelector).trigger('click');
    await flushPromises();
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(w.text()).toContain('Đã duyệt báo giá');
  });

  it.each([400, 401, 403, 409, 500, 503])('shows HTTP %i errors and reads final state without another POST', async status => {
    const w = await open();
    http.post.mockRejectedValue({ response: { status, data: { message: 'Bạn chưa thể duyệt báo giá này.' } } });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    // A 5xx is a system failure: the server wording is dropped (PO 22/11/2026).
    if (status >= 500) expect(w.text()).not.toContain('Bạn chưa thể duyệt báo giá này.');
    else expect(w.text()).toContain('Bạn chưa thể duyệt báo giá này.');
    expect(w.text()).not.toContain('Đã duyệt báo giá');
    expect(http.get.mock.calls.filter(([url]) => url === `/service-orders/${targetId}`).length).toBeGreaterThan(1);
    expect(http.post).toHaveBeenCalledTimes(1);
    if (status === 409 || status >= 500) expect(w.get(approveSelector).attributes('disabled')).toBeDefined();
  });

  it('recovers a lost POST response from the matching approved GET', async () => {
    const w = await open();
    http.post.mockImplementation(async () => {
      states[targetId].quotation.status = 'approved';
      throw new Error('Network Error');
    });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Đã duyệt báo giá');
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('does not treat a newer approved quotation as confirmation of the submitted version', async () => {
    const w = await open();
    http.post.mockImplementation(async () => {
      states[targetId].quotation = { ...quote(targetId, 'approved'), id: 'q-new-version' };
      return envelope(quote(targetId, 'approved'));
    });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Báo giá đã thay đổi');
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('keeps an unreadable final GET uncertain and locked', async () => {
    const w = await open();
    http.post.mockImplementation(async () => {
      read = async () => { throw new Error('Network Error'); };
      return envelope(quote(targetId, 'approved'));
    });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Chưa xác nhận được kết quả');
    expect(w.find(checkSelector).exists()).toBe(true);
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('requires a read-only check before explicitly retrying a timed-out unconfirmed approval', async () => {
    const w = await open();
    http.post.mockRejectedValue({ code: 'ECONNABORTED' });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(w.get(approveSelector).attributes('disabled')).toBeDefined();
    await w.get(checkSelector).trigger('click');
    await flushPromises();
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(w.get(approveSelector).attributes('disabled')).toBeUndefined();
    http.post.mockImplementation(async () => {
      states[targetId].quotation.status = 'approved';
      return envelope(quote(targetId, 'approved'));
    });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(w.text()).toContain('Đã duyệt báo giá');
  });

  it('does not confirm using a read started before the POST finished', async () => {
    const w = await open();
    const post = deferred<ReturnType<typeof envelope>>();
    const stale = deferred<ReturnType<typeof envelope>>();
    http.post.mockReturnValue(post.promise);
    await w.get(approveSelector).trigger('click');
    let staleStarted = false;
    read = async id => {
      if (id === targetId && !staleStarted) { staleStarted = true; return stale.promise; }
      return envelope(structuredClone(states[id]));
    };
    (listeners.get(targetId) as unknown as (event: { kinds: string[] }) => void)({ kinds: ['quotation'] });
    await vi.waitFor(() => expect(staleStarted).toBe(true));
    states[targetId].quotation.status = 'approved';
    post.resolve(envelope(quote(targetId, 'approved')));
    await flushPromises();
    expect(w.get(approveSelector).attributes('disabled')).toBeDefined();
    stale.resolve(envelope(order(targetId)));
    await flushPromises();
    expect(w.text()).toContain('Đã duyệt báo giá');
    expect(w.find(approveSelector).exists()).toBe(false);
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('does not offer approval after an unauthorized initial read', async () => {
    read = async () => { throw { response: { status: 403 } }; };
    const w = await open();
    expect(w.find(approveSelector).exists()).toBe(false);
    expect(http.post).not.toHaveBeenCalled();
  });

  if (kind === 'visit') it.each([1, 2, 3])('approves only machine %i with one click', async n => {
    const w = await open();
    await w.get(`[data-testid="visit-device-select-${n}"]`).trigger('click');
    http.post.mockImplementation(async () => {
      states[`o${n}`].quotation.status = 'approved';
      return envelope(quote(`o${n}`, 'approved'));
    });
    await w.get(approveSelector).trigger('click');
    await flushPromises();
    expect(http.post.mock.calls).toEqual([[`/quotations/q-o${n}/decision`, { action: 'APPROVE' }]]);
    expect(w.get(`[data-testid="visit-device-panel-${n}"]`).text()).toContain('Đã duyệt báo giá');
    for (const sibling of [1, 2, 3].filter(index => index !== n)) expect(states[`o${sibling}`].quotation.status).toBe('sent');
  });

  if (kind === 'visit') it('keeps a late old-visit POST out of the newly selected visit', async () => {
    const w = await open();
    const post = deferred<ReturnType<typeof envelope>>();
    http.post.mockReturnValue(post.promise);
    await w.get(approveSelector).trigger('click');
    visits.get.mockResolvedValue({ id: 'v2', status: 'submitted', items: [] });
    visits.checkout.mockResolvedValue({ visitGroupId: 'v2', total: 0, waiting: 0, ready: false, paid: false, devices: [] });
    route.params.id = 'v2';
    await flushPromises();
    post.resolve(envelope(quote('o2', 'approved')));
    await flushPromises();
    expect(w.text()).not.toContain('Đã duyệt báo giá');
    expect(w.find('[data-testid="visit-inline-details"]').exists()).toBe(false);
    expect(visits.get.mock.calls.map(([id]) => id)).toEqual(['v1', 'v2']);
  });

  if (kind === 'visit') it('keeps machine2 submission scoped while switching to machine3', async () => {
    const w = await open();
    const post = deferred<ReturnType<typeof envelope>>();
    http.post.mockReturnValue(post.promise);
    await w.get(approveSelector).trigger('click');
    await w.get('[data-testid="visit-device-select-3"]').trigger('click');
    expect(w.text()).not.toContain('Đang duyệt báo giá');
    states.o2.quotation.status = 'approved';
    post.resolve(envelope(quote('o2', 'approved')));
    await flushPromises();
    expect(w.get('[data-testid="visit-device-panel-3"]').exists()).toBe(true);
    expect(w.text()).not.toContain('Đã duyệt báo giá');
    expect(w.get(approveSelector).attributes('disabled')).toBeUndefined();
    await w.get('[data-testid="visit-device-select-2"]').trigger('click');
    expect(w.text()).toContain('Đã duyệt báo giá');
    expect(states.o1.quotation.status).toBe('sent');
    expect(states.o3.quotation.status).toBe('sent');
  });

  // PO 24/12/2026: a quotation can be reported; while a manager looks at it nobody approves or refuses it.
  it('reports an unreasonable quote and blocks the decision until the conclusion', async () => {
    const said = vi.spyOn(toast, 'success');
    const quotation = states[targetId].quotation as Record<string, unknown>;
    quotation.dispute = null;
    (quotation.items as Record<string, unknown>[])[0].id = 'line-1';
    const w = await open();
    await w.get(kind === 'visit' ? '[data-testid="visit-quote-report"]' : '[data-testid="quotation-report"]').trigger('click');
    await flushPromises();
    const body = document.body;
    const reason = body.querySelector<HTMLTextAreaElement>('[data-testid="quote-report-reason"]')!;
    const send = () => body.querySelector<HTMLButtonElement>('[data-testid="quote-report-send"]')!;
    expect(send().disabled).toBe(true);
    reason.value = 'Giá cao hơn nơi khác';
    reason.dispatchEvent(new Event('input'));
    body.querySelector<HTMLInputElement>('[data-testid="quote-report-item"]')!.click();
    await flushPromises();
    http.post.mockImplementation(async () => {
      quotation.dispute = { supportCaseId: 's1', caseCode: '#ABCD1234', status: 'OPEN', conclusionText: null, decidedAt: null };
      return envelope({ supportCaseId: 's1', caseCode: '#ABCD1234', quotation });
    });
    body.querySelector<HTMLFormElement>('[data-testid="quote-report-dialog"]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    body.querySelector<HTMLFormElement>('[data-testid="quote-report-dialog"]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(http.post.mock.calls).toEqual([[`/quotations/q-${targetId}/report`, { requestId: expect.any(String), reason: 'Giá cao hơn nơi khác', itemIds: ['line-1'] }]]);
    const notice = w.get('[data-testid="quote-dispute"]').text();
    expect(notice).toContain('SM đang xem xét');
    expect(notice).toContain('#ABCD1234');
    expect(w.find('[data-testid="quotation-approve"], [data-testid="visit-quote-approve"]').exists()).toBe(false);
    expect(w.text()).not.toContain('Từ chối báo giá');
    if (kind === 'solo') {
      // The dialog and its button are gone: the code is in the toast, the notice has focus and the card stays on top.
      expect(said).toHaveBeenCalledWith('Đã gửi yêu cầu xem xét báo giá. Mã yêu cầu: #ABCD1234');
      expect(document.activeElement?.querySelector('[data-testid="quote-dispute"]')).not.toBeNull();
      expect(w.get('[data-testid="order-costs"]').classes()).toContain('order-1');
    }
  });

  it('shows the conclusion, then the customer decides again with an optional reason', async () => {
    const target = states[targetId] as Record<string, unknown> & { quotation: Record<string, unknown> };
    target.quotation.dispute = { supportCaseId: 's1', caseCode: '#A', status: 'REASONABLE', conclusionText: 'Đúng bảng giá', decidedAt: null };
    const w = await open();
    expect(w.get('[data-testid="quote-dispute"]').text()).toContain('Đúng bảng giá');
    await w.findAll('button').find(b => b.text() === 'Từ chối báo giá')!.trigger('click');
    await flushPromises();
    const reason = document.body.querySelector<HTMLTextAreaElement>('[data-testid="quote-reject-reason"]')!;
    reason.value = 'Tôi đổi ý';
    reason.dispatchEvent(new Event('input'));
    dialogButton('Từ chối báo giá')!.click();
    await flushPromises();
    expect(http.post.mock.calls[0]).toEqual([`/quotations/q-${targetId}/decision`, { action: 'REJECT', reason: 'Tôi đổi ý' }]);
  });

  it('after "gửi báo giá mới": the void quote is not called approved and the conclusion stays readable', async () => {
    const quotation = states[targetId].quotation as Record<string, unknown>;
    quotation.status = 'superseded';
    quotation.dispute = { supportCaseId: 's1', caseCode: '#A', status: 'REVISION_REQUESTED', conclusionText: 'Tách rõ tiền công', decidedAt: null };
    const answer = http.get.getMockImplementation()!;
    http.get.mockImplementation(async (url: string) => (url.endsWith('/invoice') ? envelope(null) : answer(url)));
    const w = await open();
    const notice = w.get('[data-testid="quote-dispute"]').text();
    expect(notice).toContain('yêu cầu gửi báo giá mới');
    expect(notice).toContain('Tách rõ tiền công');
    expect(w.find(approveSelector + ', [data-testid="quotation-approve"]').exists()).toBe(false);
    if (kind === 'solo') {
      const costs = w.get('[data-testid="order-costs"]').text();
      expect(costs).toContain('Đang chờ báo giá mới');
      expect(costs).not.toContain('Tạm tính theo báo giá đã duyệt');
      expect(costs).not.toContain('Chưa xác định');
      expect(w.find('[data-testid="order-awaiting-new-quote"]').exists()).toBe(true);
    }
  });

  it('refusing one device of a visit speaks of the guarantee of the whole visit', async () => {
    const guarantee = { id: 'g1', status: 'HELD', amountVnd: 50000, appliedVnd: 0, releasedVnd: 0, retainedVnd: 0, supportCaseId: null };
    Object.assign(states[targetId], { guarantee });
    visits.get.mockResolvedValue({ ...await visits.get(), guarantee });
    const w = await open();
    await w.findAll('button').find(b => b.text() === 'Từ chối báo giá')!.trigger('click');
    await flushPromises();
    const text = document.body.querySelector('[role="dialog"]')!.textContent!.replace(/\s/g, ' ');
    expect(text).toContain('Khoản đảm bảo 50.000 ₫ là của cả lượt');
    expect(text).not.toContain('được chuyển Quản lý dịch vụ xem xét');
  });

  it('an older backend shows neither the report button nor the reason box', async () => {
    const w = await open();
    expect(w.text()).not.toContain('Báo giá không hợp lý');
    await w.findAll('button').find(b => b.text() === 'Từ chối báo giá')!.trigger('click');
    await flushPromises();
    expect(document.body.querySelector('[data-testid="quote-reject-reason"]')).toBeNull();
  });
});
