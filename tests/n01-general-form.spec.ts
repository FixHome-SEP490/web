import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { defineComponent, h } from 'vue';

// N01 "Liên hệ hỗ trợ" form and L03 appeal (Backend 123187d), driven through the support tab and the cancelled job card.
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
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: { subscribe: () => () => undefined, connected: true },
}));

const upload = vi.hoisted(() => vi.fn());
vi.mock('../src/api/media.api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/media.api')>()), mediaApi: { upload } }));

import MySupportCasesPanel from '../src/components/support/MySupportCasesPanel.vue';
import TechnicianHistoricalAppeal from '../src/components/technician/TechnicianHistoricalAppeal.vue';
import { resetSupportChatSession } from '../src/composables/useSupportChat';
import { pendingMySupportNotice } from '../src/utils/my-support-case';
import type { MySupportCase } from '../src/api/support-cases.api';

const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const ORDER = '9f3e21aa-0000-4000-8000-000000000001';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function general(extra: Partial<MySupportCase> = {}): MySupportCase {
  return {
    id: CASE, caseType: 'other', status: 'open', bookingId: null, serviceOrderId: null, reason: 'Không nhận được OTP khi đăng nhập',
    description: null, resolutionReason: null, resolutionCode: null, evidenceRefs: null, isUrgent: false, respondBy: null,
    holdCompletion: false, requestIntent: null, resolvedAt: null, waitingOn: 'fixhome', nextStep: 'WAIT_FOR_REVIEW',
    rebookBookingId: null, canFollowUp: false, parentCaseId: null, rebookProposal: null, rebookServiceOrderId: null,
    scope: 'GENERAL', category: 'account_login',
    createdAt: '2026-12-24T03:30:00.000Z', updatedAt: '2026-12-24T03:42:00.000Z', ...extra,
  };
}
/** "Tất cả" of the tab reads GET mine/threads (N01 + L03): the same cases as thread rows. */
const threads = (data: MySupportCase[]) => ({
  data: data.map((item) => ({
    caseId: item.id, caseType: item.caseType, scope: item.scope ?? 'ORDER', category: item.category ?? null, caseStatus: item.status,
    serviceOrderId: item.serviceOrderId, orderCode: null, bookingId: item.bookingId, lastMessage: null, unreadCount: 0, activityAt: item.updatedAt,
  })),
  meta: { page: 1, limit: 20, total: data.length, totalPages: 1, unreadThreads: 0 },
});
const apiError = (status: number, code?: string) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: code ? { error: { code } } : {} } });
const channelState = () => ({
  caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null,
});

let router: Router;
function makeRouter() {
  const blank = defineComponent({ render: () => h('div') });
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/app/messages', component: blank }, { path: '/tech/messages', component: blank }, { path: '/tech/jobs/:id', component: blank }],
  });
}
async function mountPanel(query: Record<string, string>, role: 'customer' | 'technician' = 'customer') {
  router = makeRouter();
  await router.push({ path: role === 'customer' ? '/app/messages' : '/tech/messages', query });
  await router.isReady();
  const wrapper = mount(MySupportCasesPanel, { props: { role }, global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
async function fill(wrapper: VueWrapper, category: string, text: string) {
  await wrapper.get(`[data-testid="my-support-form-category-${category}"]`).setValue(true);
  await wrapper.get('[data-testid="my-support-form-message"]').setValue(text);
}
async function send(wrapper: VueWrapper) {
  await wrapper.get('[data-testid="my-support-form"] form').trigger('submit');
  await flushPromises();
}

describe('N01 Liên hệ hỗ trợ form', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    Object.values(cases).forEach((fn) => fn.mockReset());
    Object.values(chat).forEach((fn) => fn.mockReset());
    resetSupportChatSession();
    pendingMySupportNotice.value = null;
    cases.listMineThreads.mockResolvedValue(threads([]));
    chat.mineChannel.mockResolvedValue(channelState());
    chat.mineMessages.mockResolvedValue({ data: [], nextBefore: null });
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('shows the topics of the role ("Đặt dịch vụ" for customers only) and asks for nothing the server refuses', async () => {
    let wrapper = await mountPanel({ tab: 'support', new: '1' });
    const form = wrapper.get('[data-testid="my-support-form"]');
    expect(form.find('[data-testid="my-support-form-category-booking_help"]').exists()).toBe(true);
    expect(form.text()).toContain('Hồ sơ / xác minh danh tính');
    expect(form.find('input[type="file"]').exists()).toBe(false);
    expect(form.find('select').exists()).toBe(false);
    expect(document.activeElement?.id).toBe('general-form-heading');
    wrapper.unmount();

    wrapper = await mountPanel({ tab: 'support', new: '1' }, 'technician');
    expect(wrapper.find('[data-testid="my-support-form-category-booking_help"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('checks the fields in place and focuses the first wrong one', async () => {
    const wrapper = await mountPanel({ tab: 'support', new: '1' });
    await send(wrapper);
    expect(wrapper.text()).toContain('Chọn nhóm vấn đề.');
    expect(document.activeElement).toBe(wrapper.get('[data-testid="my-support-form-category-account_login"]').element);
    await fill(wrapper, 'app_issue', 'ngắn');
    await send(wrapper);
    expect(wrapper.text()).toContain('Mô tả ít nhất 10 ký tự.');
    expect(wrapper.get('[data-testid="my-support-form-message"]').attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(wrapper.get('[data-testid="my-support-form-message"]').element);
    expect(cases.createGeneral).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('sends, opens the new case with its note, and the list starts again from page 1', async () => {
    cases.createGeneral.mockResolvedValueOnce({ case: general(), reused: false, replayed: false });
    cases.getMine.mockResolvedValue(general());
    const wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'account_login', '  Không nhận được OTP khi đăng nhập  ');
    await send(wrapper);
    const [payload] = cases.createGeneral.mock.calls[0];
    expect(payload).toMatchObject({ category: 'account_login', message: 'Không nhận được OTP khi đăng nhập' });
    expect(payload.requestId).toMatch(UUID_V4);
    expect(router.currentRoute.value.query).toEqual({ tab: 'support', caseId: CASE });
    expect(wrapper.get('[data-testid="my-support-notice"]').text()).toContain('Đã gửi yêu cầu #7D0C1D0E');
    expect(wrapper.get('[data-testid="my-support-detail"] h2').text()).toBe('Hỗ trợ chung · Tài khoản / đăng nhập');
    expect(wrapper.find('[data-testid="my-support-order-link"]').exists()).toBe(false);
    // Behaviour changed (N01 + L03): the list of "Tất cả" is read again from mine/threads.
    expect(cases.listMineThreads).toHaveBeenLastCalledWith({ page: 1, limit: 20 });
    expect(cases.listMineThreads.mock.calls.length).toBeGreaterThan(1);
    wrapper.unmount();
  });

  it('a lost answer keeps the requestId for "Gửi lại"; changed content gets a new one', async () => {
    cases.createGeneral.mockRejectedValueOnce(Object.assign(new Error('Network'), { response: undefined }))
      .mockRejectedValueOnce(apiError(503))
      .mockRejectedValueOnce(apiError(503));
    const wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'app_issue', 'Ứng dụng bị treo khi mở');
    await send(wrapper);
    expect(wrapper.get('[data-testid="my-support-form-error"]').attributes('role')).toBe('alert');
    expect(wrapper.get('[data-testid="my-support-form-error"]').text()).toContain('hệ thống sẽ không tạo trùng');
    expect(wrapper.get('[data-testid="my-support-form-submit"]').text()).toBe('Gửi lại');
    await send(wrapper);
    const ids = cases.createGeneral.mock.calls.map(([p]) => p.requestId);
    expect(ids[1]).toBe(ids[0]);
    await wrapper.get('[data-testid="my-support-form-message"]').setValue('Ứng dụng bị treo khi mở màn hình ví');
    await send(wrapper);
    expect(cases.createGeneral.mock.calls[2][0].requestId).not.toBe(ids[0]);
    wrapper.unmount();
  });

  it('SUPPORT_OPEN_CASE_LIMIT has its own message; SUPPORT_COMMAND_REUSED blocks until the form changes; 429 keeps the form', async () => {
    cases.createGeneral.mockRejectedValueOnce(apiError(409, 'SUPPORT_OPEN_CASE_LIMIT'));
    let wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'other', 'Tôi cần hỏi thêm một việc');
    await send(wrapper);
    const limit = wrapper.get('[data-testid="my-support-form-limit"]');
    expect(limit.attributes('role')).toBe('alert');
    expect(limit.text()).toContain('Bạn đang có 3 yêu cầu hỗ trợ chung chưa xong.');
    await limit.get('button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support' });
    wrapper.unmount();

    cases.createGeneral.mockRejectedValueOnce(apiError(409, 'SUPPORT_COMMAND_REUSED'));
    wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'other', 'Tôi cần hỏi thêm một việc');
    await send(wrapper);
    expect(wrapper.get('[data-testid="my-support-form-error"]').text()).toContain('đã được gửi với nội dung khác');
    expect(wrapper.get('[data-testid="my-support-form-submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="my-support-form-message"]').setValue('Tôi cần hỏi thêm một việc khác');
    expect(wrapper.get('[data-testid="my-support-form-submit"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();

    cases.createGeneral.mockRejectedValueOnce(apiError(429));
    wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'other', 'Tôi cần hỏi thêm một việc');
    await send(wrapper);
    expect(wrapper.get('[data-testid="my-support-form-error"]').text()).toContain('Bạn gửi hơi nhanh');
    expect((wrapper.get('[data-testid="my-support-form-message"]').element as HTMLTextAreaElement).value).toBe('Tôi cần hỏi thêm một việc');
    wrapper.unmount();
  });

  it('replayed answer opens the same case with "đã được gửi trước đó"', async () => {
    cases.createGeneral.mockResolvedValueOnce({ case: general(), reused: false, replayed: true });
    cases.getMine.mockResolvedValue(general());
    const wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'account_login', 'Không nhận được OTP khi đăng nhập');
    await send(wrapper);
    expect(wrapper.get('[data-testid="my-support-notice"]').text()).toBe('Yêu cầu này đã được gửi trước đó.');
    wrapper.unmount();
  });

  it('leaving with a draft asks first', async () => {
    const wrapper = await mountPanel({ tab: 'support', new: '1' });
    await fill(wrapper, 'other', 'Một nội dung đang soạn dở');
    await wrapper.findAll('[data-testid="my-support-form"] button').find((b) => b.text() === 'Hủy')!.trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Bỏ nội dung đang soạn?');
    expect(router.currentRoute.value.query.new).toBe('1');
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === 'Bỏ')!;
    confirm.click();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support' });
    wrapper.unmount();
  });

  it('closed general case: "Đã đóng", and "Mở yêu cầu mới" opens the form with the same topic', async () => {
    const closed = general({ status: 'rejected', resolutionReason: 'Đã hướng dẫn qua tin nhắn' });
    cases.listMineThreads.mockResolvedValue(threads([closed]));
    cases.getMine.mockResolvedValue(closed);
    const wrapper = await mountPanel({ tab: 'support', caseId: CASE });
    expect(wrapper.get('[data-testid="my-support-row"]').text()).toContain('Đã đóng');
    expect(wrapper.get('[data-testid="my-support-row"]').text()).not.toContain('không chấp nhận');
    await wrapper.get('[data-testid="my-support-compose-again"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ tab: 'support', new: '1', category: 'account_login' });
    expect((wrapper.get('[data-testid="my-support-form-category-account_login"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('appeal: "Khiếu nại sau hủy", no order link, closed without a new request', async () => {
    const appeal = general({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review', serviceOrderId: ORDER, status: 'resolved' });
    cases.listMineThreads.mockResolvedValue(threads([appeal]));
    cases.getMine.mockResolvedValue(appeal);
    const wrapper = await mountPanel({ tab: 'support', caseId: CASE }, 'technician');
    const detail = wrapper.get('[data-testid="my-support-detail"]');
    expect(detail.get('h2').text()).toBe('Khiếu nại sau hủy');
    expect(detail.text()).not.toContain('#9F3E21AA');
    expect(detail.find('[data-testid="my-support-order-link"]').exists()).toBe(false);
    expect(detail.get('[data-testid="my-support-closed"]').text()).toBe('Yêu cầu này đã đóng.');
    expect(detail.find('[data-testid="my-support-compose-again"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('L03 appeal on a cancelled job', () => {
  beforeEach(() => {
    Object.values(cases).forEach((fn) => fn.mockReset());
    pendingMySupportNotice.value = null;
  });
  afterEach(() => { document.body.innerHTML = ''; });

  async function mountAppeal() {
    router = makeRouter();
    await router.push(`/tech/jobs/${ORDER}`);
    await router.isReady();
    const wrapper = mount(TechnicianHistoricalAppeal, { props: { orderId: ORDER }, global: { plugins: [router] }, attachTo: document.body });
    await wrapper.get('[data-testid="historical-appeal-start"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="historical-appeal-reason"]').setValue('Tôi đã đến đúng giờ nhưng đơn bị hủy');
    return wrapper;
  }

  it('sends the optional photos of the appeal, holding the button while one uploads', async () => {
    const wrapper = await mountAppeal();
    let finish: (value: { url: string }) => void = () => {};
    upload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await wrapper.get('[data-testid="historical-appeal-reason"]').setValue('Tôi đã đến đúng giờ nhưng đơn bị hủy');
    const input = wrapper.get('[data-testid="historical-appeal-photos"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
    await input.trigger('change');
    expect(wrapper.get('[data-testid="historical-appeal-submit"]').attributes('disabled')).toBeDefined();
    finish({ url: 'https://res.cloudinary.com/demo/image/upload/v1/fixhome/media/a.jpg' });
    await flushPromises();
    expect(wrapper.get('[data-testid="historical-appeal-one-open"]').text()).toContain('không thêm ảnh ở đây vào');
    cases.createHistoricalAppeal.mockResolvedValueOnce({ case: general({ scope: 'HISTORICAL_APPEAL' }), reused: false, replayed: false });
    await wrapper.get('[data-testid="historical-appeal-form"]').trigger('submit');
    await flushPromises();
    expect(cases.createHistoricalAppeal.mock.calls[0][0]).toMatchObject({ evidenceRefs: ['https://res.cloudinary.com/demo/image/upload/v1/fixhome/media/a.jpg'] });
    wrapper.unmount();
  });

  it('sends the appeal and opens it in the support tab; reused opens the open one with a note', async () => {
    cases.createHistoricalAppeal.mockResolvedValueOnce({ case: general({ scope: 'HISTORICAL_APPEAL' }), reused: true, replayed: false });
    const wrapper = await mountAppeal();
    expect(document.activeElement).toBe(wrapper.get('[data-testid="historical-appeal-reason"]').element);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const [payload] = cases.createHistoricalAppeal.mock.calls[0];
    expect(payload).toMatchObject({ serviceOrderId: ORDER, reason: 'Tôi đã đến đúng giờ nhưng đơn bị hủy' });
    expect(payload.requestId).toMatch(UUID_V4);
    expect(router.currentRoute.value.fullPath).toBe(`/tech/messages?tab=support&caseId=${CASE}`);
    expect(pendingMySupportNotice.value).toEqual({ caseId: CASE, kind: 'appeal_reused' });
    wrapper.unmount();
  });

  it.each([
    [404, 'OWNERSHIP_DENIED', 'Không tìm thấy đơn này'],
    [409, 'SUPPORT_ACTION_UNAVAILABLE', 'Chỉ gửi khiếu nại cho đơn đã hủy mà bạn không còn phụ trách'],
    [409, 'SUPPORT_COMMAND_REUSED', 'đã được gửi với nội dung khác'],
    [429, undefined, 'Bạn gửi hơi nhanh'],
  ])('%s %s: says why, stays on the job', async (status, code, text) => {
    cases.createHistoricalAppeal.mockRejectedValueOnce(apiError(status, code));
    const wrapper = await mountAppeal();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const alert = wrapper.get('[data-testid="historical-appeal-error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain(text);
    expect(router.currentRoute.value.path).toBe(`/tech/jobs/${ORDER}`);
    wrapper.unmount();
  });
});

describe('N01 ways in', () => {
  it('"Cần hỗ trợ?" card opens the form or the list on the Messages page of the role', async () => {
    const { default: SupportContactCard } = await import('../src/components/support/SupportContactCard.vue');
    router = makeRouter();
    await router.push('/app/messages');
    await router.isReady();
    let wrapper = mount(SupportContactCard, { props: { role: 'customer' }, global: { plugins: [router] } });
    expect(wrapper.get('[data-testid="support-contact-card-new"]').attributes('href')).toBe('/app/messages?tab=support&new=1');
    expect(wrapper.get('[data-testid="support-contact-card-list"]').attributes('href')).toBe('/app/messages?tab=support');
    expect(wrapper.text()).toContain('đặt dịch vụ');
    wrapper.unmount();
    wrapper = mount(SupportContactCard, { props: { role: 'technician' }, global: { plugins: [router] } });
    expect(wrapper.get('[data-testid="support-contact-card-new"]').attributes('href')).toBe('/tech/messages?tab=support&new=1');
    expect(wrapper.text()).not.toContain('đặt dịch vụ');
    wrapper.unmount();
  });
});
