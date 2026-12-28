import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { defineComponent, h } from 'vue';

const cases = vi.hoisted(() => ({ listMine: vi.fn(), listMineThreads: vi.fn(), getMine: vi.fn(), createGeneral: vi.fn(), createHistoricalAppeal: vi.fn() }));
const chat = vi.hoisted(() => ({
  channels: vi.fn(), messages: vi.fn(), send: vi.fn(), markRead: vi.fn(),
  mineChannel: vi.fn(), mineMessages: vi.fn(), mineSend: vi.fn(), mineMarkRead: vi.fn(),
}));
vi.mock('../src/api/support-cases.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/support-cases.api')>();
  return { ...actual, supportCasesApi: cases };
});
// D2: the customer's case detail also reads its booking drafts; these cases have none.
const drafts = vi.hoisted(() => ({ listMine: vi.fn(async () => []), getMine: vi.fn() }));
vi.mock('../src/api/assisted-booking-drafts.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/assisted-booking-drafts.api')>();
  return { ...actual, assistedBookingDraftsApi: drafts };
});
vi.mock('../src/api/support-chat.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/support-chat.api')>();
  return { ...actual, supportChatApi: chat };
});
const live = vi.hoisted(() => new Set<Record<string, ((event?: unknown) => void) | undefined>>());
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: { subscribe: (handlers: Record<string, (event?: unknown) => void>) => { live.add(handlers); return () => { live.delete(handlers); }; }, connected: true },
}));
const emitLive = async (key: string, event?: unknown) => {
  for (const handlers of [...live]) handlers[key]?.(event);
  await new Promise((done) => setTimeout(done, 200));
  await flushPromises();
};

import MySupportCasesPanel from '../src/components/support/MySupportCasesPanel.vue';
import { resetSupportChatSession } from '../src/composables/useSupportChat';
import type { MySupportCase, MySupportThread } from '../src/api/support-cases.api';
import {
  generalCategoryOptions, mySupportContextLabel, mySupportOrderPath, mySupportStatusLabel, readMySupportQuery, scopedCaseFailure,
} from '../src/utils/my-support-case';

const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const ORDER = '9f3e21aa-0000-4000-8000-000000000001';

function row(extra: Partial<MySupportCase> = {}): MySupportCase {
  return {
    id: CASE, caseType: 'quality', status: 'in_review', bookingId: null, serviceOrderId: ORDER, reason: 'Thợ sửa chưa xong',
    description: null, resolutionReason: null, resolutionCode: null, evidenceRefs: null, isUrgent: false, respondBy: null,
    holdCompletion: false, requestIntent: null, resolvedAt: null, waitingOn: 'fixhome', nextStep: 'BEING_HANDLED',
    rebookBookingId: null, canFollowUp: false, parentCaseId: null, rebookProposal: null, rebookServiceOrderId: null,
    createdAt: '2026-12-23T03:30:00.000Z', updatedAt: '2026-12-23T03:42:00.000Z', ...extra,
  };
}
const page = (data: MySupportCase[], total = data.length, totalPages = 1) => ({ data, meta: { page: 1, limit: 20, total, totalPages } });
/** "Tất cả" reads GET mine/threads (N01 + L03): the same case as a thread row with its newest message and unread count. */
function thread(item: MySupportCase, extra: Partial<MySupportThread> = {}): MySupportThread {
  return {
    caseId: item.id, caseType: item.caseType, scope: item.scope ?? 'ORDER', category: item.category ?? null, caseStatus: item.status,
    serviceOrderId: item.serviceOrderId, orderCode: null, bookingId: item.bookingId,
    lastMessage: { id: 'm-1', preview: item.reason, createdAt: item.updatedAt, mine: true, fromFixHome: false },
    unreadCount: 0, activityAt: item.updatedAt, ...extra,
  };
}
const threads = (data: MySupportThread[], total = data.length, totalPages = 1, unreadThreads = 0) => ({
  data, meta: { page: 1, limit: 20, total, totalPages, unreadThreads },
});
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
const channelState = (extra: Record<string, unknown> = {}) => ({
  caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null, ...extra,
});
const message = (id: string) => ({
  id, caseId: CASE, channel: 'customer', senderRole: 'manager', senderId: 'sm-1', senderName: null, mine: false,
  content: 'FixHome đã kiểm tra', clientMessageId: null, createdAt: '2026-12-23T03:42:00.000Z',
});

let router: Router;
async function mountAt(query: Record<string, string>, role: 'customer' | 'technician' = 'customer') {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/app/messages', component: defineComponent({ render: () => h('div') }) },
      { path: '/app/orders/:id', component: defineComponent({ render: () => h('div') }) },
      { path: '/tech/jobs/:id', component: defineComponent({ render: () => h('div') }) },
    ],
  });
  await router.push({ path: '/app/messages', query });
  await router.isReady();
  const wrapper = mount(MySupportCasesPanel, { props: { role }, global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}

describe('N01 Hỗ trợ FixHome tab', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    Object.values(cases).forEach((fn) => fn.mockReset());
    Object.values(chat).forEach((fn) => fn.mockReset());
    resetSupportChatSession();
    chat.mineChannel.mockResolvedValue(channelState());
    chat.mineMessages.mockResolvedValue({ data: [], nextBefore: null });
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('lists my cases from the server page with status and order context, and offers the contact form', async () => {
    cases.listMineThreads.mockResolvedValue(threads([thread(row())]));
    const wrapper = await mountAt({ tab: 'support' });
    // Behaviour changed (N01 + L03): "Tất cả" reads mine/threads, never the plain case list.
    expect(cases.listMineThreads).toHaveBeenCalledWith({ page: 1, limit: 20 });
    expect(cases.listMine).not.toHaveBeenCalled();
    const item = wrapper.get('[data-testid="my-support-row"]');
    expect(item.text()).toContain('Đơn #9F3E21AA · Chất lượng sửa chữa chưa đạt');
    expect(item.text()).toContain('#7D0C1D0E');
    expect(item.text()).toContain('Đang xử lý');
    // The general-case endpoint is on the server: the button opens the form in the query, no route of its own.
    expect(wrapper.find('form').exists()).toBe(false);
    await wrapper.get('[data-testid="my-support-compose"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support', new: '1' });
    expect(wrapper.find('[data-testid="my-support-form"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('follows a new support message while open: the row gets its count, and a failed read keeps the list', async () => {
    cases.listMineThreads.mockResolvedValue(threads([thread(row())]));
    const wrapper = await mountAt({ tab: 'support' });
    expect(wrapper.find('[data-testid="my-support-row-unread"]').exists()).toBe(false);
    cases.listMineThreads.mockResolvedValue(threads([thread(row(), { unreadCount: 2 })], 1, 1, 1));
    await emitLive('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: {} });
    expect(wrapper.get('[data-testid="my-support-row-unread"]').text()).toBe('2');
    cases.listMineThreads.mockRejectedValue(httpError(500));
    await emitLive('onReconnected');
    expect(wrapper.find('[data-testid="my-support-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="my-support-row-unread"]').text()).toBe('2');
    wrapper.unmount();
    expect(live.size).toBe(0);
  });

  it('a message during the first read is read once more after it, and a list that failed offline comes back', async () => {
    let first!: (value: unknown) => void;
    cases.listMineThreads.mockReturnValueOnce(new Promise((done) => { first = done; }));
    let wrapper = await mountAt({ tab: 'support' });
    await emitLive('onSupportChatMessage', { caseId: CASE, channel: 'customer', message: {} });
    expect(cases.listMineThreads).toHaveBeenCalledTimes(1);
    cases.listMineThreads.mockResolvedValue(threads([thread(row(), { unreadCount: 1 })], 1, 1, 1));
    first(threads([thread(row())]));
    await flushPromises();
    expect(cases.listMineThreads).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="my-support-row-unread"]').text()).toBe('1');
    wrapper.unmount();

    cases.listMineThreads.mockRejectedValueOnce(httpError(503));
    wrapper = await mountAt({ tab: 'support' });
    expect(wrapper.find('[data-testid="my-support-error"]').exists()).toBe(true);
    await emitLive('onReconnected');
    expect(wrapper.find('[data-testid="my-support-error"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="my-support-row"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('filters by one server status, back to page 1, and keeps it in the query', async () => {
    cases.listMineThreads.mockResolvedValue(threads([thread(row())], 45, 3));
    cases.listMine.mockResolvedValue(page([row()], 45, 3));
    const wrapper = await mountAt({ tab: 'support', page: '2' });
    expect(cases.listMineThreads).toHaveBeenLastCalledWith({ page: 2, limit: 20 });
    const resolved = wrapper.findAll('[data-testid="my-support-filters"] button').find((b) => b.text() === 'Đã giải quyết')!;
    await resolved.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support', status: 'resolved' });
    expect(cases.listMine).toHaveBeenLastCalledWith({ page: 1, limit: 20, status: 'resolved' });
    expect(resolved.attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });

  it('shows the empty, filtered-empty, 429 and 403 states', async () => {
    cases.listMineThreads.mockResolvedValueOnce(threads([]));
    let wrapper = await mountAt({ tab: 'support' });
    expect(wrapper.find('[data-testid="my-support-empty"]').text()).toContain('Bạn chưa có yêu cầu hỗ trợ nào.');
    wrapper.unmount();

    cases.listMine.mockResolvedValueOnce(page([]));
    wrapper = await mountAt({ tab: 'support', status: 'rejected' });
    expect(wrapper.find('[data-testid="my-support-empty-filter"]').text()).toContain('Không có yêu cầu ở trạng thái này.');
    wrapper.unmount();

    cases.listMineThreads.mockRejectedValueOnce(httpError(429)).mockResolvedValueOnce(threads([thread(row())]));
    wrapper = await mountAt({ tab: 'support' });
    const alert = wrapper.get('[data-testid="my-support-error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain('Bạn thao tác hơi nhanh');
    // Two "Tất cả" mounts read threads; the status mount between them read the case list.
    expect(cases.listMineThreads).toHaveBeenCalledTimes(2);
    expect(cases.listMine).toHaveBeenCalledTimes(1);
    await alert.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="my-support-row"]').exists()).toBe(true);
    wrapper.unmount();

    cases.listMineThreads.mockRejectedValueOnce(httpError(403));
    wrapper = await mountAt({ tab: 'support' });
    expect(wrapper.get('[data-testid="my-support-error"]').text()).toContain('không xem được mục hỗ trợ');
    expect(wrapper.get('[data-testid="my-support-error"]').find('button').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a case from the list into the query and shows it with its chat and a link to the order', async () => {
    cases.listMineThreads.mockResolvedValue(threads([thread(row())]));
    cases.getMine.mockResolvedValue(row());
    const wrapper = await mountAt({ tab: 'support' });
    await wrapper.get('[data-testid="my-support-row"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support', caseId: CASE });
    expect(cases.getMine).toHaveBeenCalledWith(CASE);
    const detail = wrapper.get('[data-testid="my-support-detail"]');
    expect(detail.get('h2').text()).toBe('Đơn #9F3E21AA · Chất lượng sửa chữa chưa đạt');
    expect(document.activeElement).toBe(detail.get('h2').element);
    expect(detail.get('[data-testid="my-support-order-link"]').attributes('href')).toBe(`/app/orders/${ORDER}?supportCaseId=${CASE}#order-support`);
    expect(chat.mineChannel).toHaveBeenCalledWith(CASE);
    expect(detail.find('[data-testid="support-chat-input"]').exists()).toBe(true);
    expect(detail.find('[data-testid="my-support-closed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('marks read only once the newest message is on screen, never for an empty thread', async () => {
    cases.listMineThreads.mockResolvedValue(threads([thread(row())]));
    cases.getMine.mockResolvedValue(row());
    chat.mineChannel.mockResolvedValue(channelState({ unreadCount: 2 }));
    chat.mineMessages.mockResolvedValue({ data: [], nextBefore: null });
    let wrapper = await mountAt({ tab: 'support', caseId: CASE });
    expect(chat.mineMarkRead).not.toHaveBeenCalled();
    wrapper.unmount();

    resetSupportChatSession();
    chat.mineMessages.mockResolvedValue({ data: [message('m-1'), { ...message('m-2'), createdAt: '2026-12-23T03:43:00.000Z' }], nextBefore: null });
    chat.mineMarkRead.mockResolvedValue(undefined);
    wrapper = await mountAt({ tab: 'support', caseId: CASE });
    expect(wrapper.findAll('[data-testid="support-chat-message"]')).toHaveLength(2);
    expect(chat.mineMarkRead).toHaveBeenCalledWith(CASE, 'm-2');
    wrapper.unmount();
  });

  it('closed case: read only, its result, and the follow-up stays on the order', async () => {
    const closed = row({ status: 'rejected', resolutionReason: 'Không đủ căn cứ', canFollowUp: true });
    cases.listMineThreads.mockResolvedValue(threads([thread(closed)]));
    cases.getMine.mockResolvedValue(closed);
    chat.mineChannel.mockResolvedValue(channelState({ canSend: false, readOnlyReason: 'case_closed' }));
    const wrapper = await mountAt({ tab: 'support', caseId: CASE });
    expect(wrapper.get('[data-testid="my-support-row"]').text()).toContain('Đã đóng, không chấp nhận yêu cầu');
    const detail = wrapper.get('[data-testid="my-support-detail"]');
    expect(detail.find('[data-testid="support-chat-input"]').exists()).toBe(false);
    expect(detail.get('[data-testid="my-support-resolution"]').text()).toContain('Không đủ căn cứ');
    expect(detail.get('[data-testid="my-support-closed"]').text()).toContain('mở đơn hàng để gửi yêu cầu tiếp nối');
    expect(detail.text()).not.toContain('Mở yêu cầu mới');
    wrapper.unmount();
  });

  it('detail errors: 404 hides the case, 429 offers a retry', async () => {
    cases.listMineThreads.mockResolvedValue(threads([]));
    cases.getMine.mockRejectedValueOnce(httpError(404));
    let wrapper = await mountAt({ tab: 'support', caseId: CASE });
    expect(wrapper.get('[data-testid="my-support-detail-error"]').text()).toContain('Không tìm thấy yêu cầu này');
    expect(wrapper.find('[data-testid="my-support-detail-retry"]').exists()).toBe(false);
    expect(chat.mineChannel).not.toHaveBeenCalled();
    wrapper.unmount();

    cases.getMine.mockRejectedValueOnce(httpError(429)).mockResolvedValueOnce(row());
    wrapper = await mountAt({ tab: 'support', caseId: CASE });
    expect(wrapper.get('[data-testid="my-support-detail-error"]').text()).toContain('Bạn thao tác hơi nhanh');
    await wrapper.get('[data-testid="my-support-detail-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="my-support-detail"] h2').text()).toContain('Đơn #9F3E21AA');
    wrapper.unmount();
  });

  it('"Tất cả" shows the newest message and the server unread count on each row, in the server order', async () => {
    const general = row({ id: '11111111-2222-4333-8444-555555555555', scope: 'GENERAL', category: 'app_issue', serviceOrderId: null });
    cases.listMineThreads.mockResolvedValue(threads([
      thread(general, { unreadCount: 3, lastMessage: { id: 'm-9', preview: 'Bạn thử cập nhật ứng dụng', createdAt: '2026-12-24T02:00:00.000Z', mine: false, fromFixHome: true }, activityAt: '2026-12-24T02:00:00.000Z' }),
      thread(row()),
    ], 2, 1, 1));
    const wrapper = await mountAt({ tab: 'support' });
    const items = wrapper.findAll('[data-testid="my-support-row"]');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('Hỗ trợ chung · Ứng dụng');
    expect(items[0].text()).toContain('FixHome: Bạn thử cập nhật ứng dụng');
    expect(items[0].get('[data-testid="my-support-row-unread"]').text()).toBe('3');
    expect(items[0].attributes('aria-label')).toContain('3 tin chưa đọc');
    expect(items[1].find('[data-testid="my-support-row-unread"]').exists()).toBe(false);
    expect(items[1].text()).toContain('Bạn: Thợ sửa chưa xong');
    expect(wrapper.find('[data-testid="my-support-filter-note"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a status chip reads the case list with the server status (threads has no status filter) and says so', async () => {
    cases.listMine.mockResolvedValue(page([row({ status: 'open' })]));
    const wrapper = await mountAt({ tab: 'support', status: 'open' });
    expect(cases.listMine).toHaveBeenCalledWith({ page: 1, limit: 20, status: 'open' });
    expect(cases.listMineThreads).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="my-support-row"]').text()).toContain('Thợ sửa chưa xong');
    expect(wrapper.find('[data-testid="my-support-row-unread"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="my-support-filter-note"]').text()).toContain('chỉ hiện ở mục Tất cả');
    wrapper.unmount();
  });

  it('technician: the job link, and the technician wording of the case type', async () => {
    const own = row({ caseType: 'arrival_abnormal' });
    cases.listMineThreads.mockResolvedValue(threads([thread(own)]));
    cases.getMine.mockResolvedValue(own);
    const wrapper = await mountAt({ tab: 'support', caseId: CASE }, 'technician');
    const detail = wrapper.get('[data-testid="my-support-detail"]');
    expect(detail.get('h2').text()).toContain('Khách hàng vắng mặt');
    expect(detail.get('[data-testid="my-support-order-link"]').attributes('href')).toBe(`/tech/jobs/${ORDER}?supportCaseId=${CASE}#order-support`);
    wrapper.unmount();
  });
});

describe('N01 helpers', () => {
  it('reads only well-formed query values', () => {
    expect(readMySupportQuery({ caseId: CASE, page: '3', status: 'open' })).toEqual({ caseId: CASE, page: 3, status: 'open', compose: false, category: null });
    expect(readMySupportQuery({ caseId: '../x', page: '-1', status: 'closed' })).toEqual({ caseId: null, page: 1, status: null, compose: false, category: null });
    expect(readMySupportQuery({ new: '1', category: 'app_issue' })).toMatchObject({ compose: true, category: 'app_issue' });
    expect(readMySupportQuery({ new: '1', category: 'nope' })).toMatchObject({ compose: true, category: null });
    // A case and the form never share the screen.
    expect(readMySupportQuery({ new: '1', caseId: CASE })).toMatchObject({ compose: false, caseId: CASE });
  });

  it('says "Đã đóng" only for a rejected case about no order', () => {
    expect(mySupportStatusLabel({ status: 'rejected', serviceOrderId: null, bookingId: null })).toBe('Đã đóng');
    expect(mySupportStatusLabel({ status: 'rejected', serviceOrderId: ORDER, bookingId: null })).toBe('Đã đóng, không chấp nhận yêu cầu');
    expect(mySupportStatusLabel({ status: 'rejected', serviceOrderId: null, bookingId: null, scope: 'GENERAL' })).toBe('Đã đóng');
    // An appeal carries its order on the server but has something to refuse.
    expect(mySupportStatusLabel({ status: 'rejected', serviceOrderId: ORDER, bookingId: null, scope: 'HISTORICAL_APPEAL' })).toBe('Đã đóng, không chấp nhận yêu cầu');
  });

  it('context line: general topic, appeal without order, booking only', () => {
    expect(mySupportContextLabel(row({ scope: 'GENERAL', category: 'wallet_payment', serviceOrderId: null }), 'customer')).toBe('Hỗ trợ chung · Tiền nạp / rút');
    expect(mySupportContextLabel(row({ scope: 'HISTORICAL_APPEAL', caseType: 'cancellation_review' }), 'technician')).toBe('Khiếu nại sau hủy');
    expect(mySupportOrderPath(row({ scope: 'HISTORICAL_APPEAL', caseType: 'cancellation_review' }), 'technician')).toBeNull();
    expect(mySupportContextLabel(row({ serviceOrderId: null, bookingId: ORDER }), 'customer')).toMatch(/^Lịch hẹn #9F3E21AA · /);
    expect(generalCategoryOptions('technician')).not.toContain('booking_help');
    expect(generalCategoryOptions('customer')).toContain('booking_help');
  });

  it('reads the send failure from the error code', () => {
    const err = (status: number, code?: string) => ({ response: { status, data: code ? { error: { code } } : {} } });
    expect(scopedCaseFailure(err(409, 'SUPPORT_OPEN_CASE_LIMIT'))).toBe('open_limit');
    expect(scopedCaseFailure(err(409, 'SUPPORT_COMMAND_REUSED'))).toBe('command_reused');
    expect(scopedCaseFailure(err(409, 'SUPPORT_ACTION_UNAVAILABLE'))).toBe('unavailable');
    expect(scopedCaseFailure(err(404, 'OWNERSHIP_DENIED'))).toBe('not_found');
    expect(scopedCaseFailure(err(429))).toBe('rate_limited');
    expect(scopedCaseFailure(err(400))).toBe('invalid');
    expect(scopedCaseFailure(err(503))).toBe('retryable');
  });
});
