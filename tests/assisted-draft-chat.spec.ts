import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, effectScope, h, nextTick, ref } from 'vue';

// PO 27/12/2026: the booking draft in the support chat: button, card, the customer's changes before confirming.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { assistedBookingDraftsApi, readAssistedDraftSummary, sameAssistedRequest, type AssistedRequest } from '../src/api/assisted-booking-drafts.api';
import { normalizeSupportChatMessage } from '../src/api/support-chat.api';
import type { SupportCaseDetail } from '../src/api/support-cases.api';
import AssistedDraftDrawer from '../src/components/console/AssistedDraftDrawer.vue';
import DraftAssistAction from '../src/components/console/DraftAssistAction.vue';
import AssistedDraftCard from '../src/components/support/AssistedDraftCard.vue';
import AssistedDraftMessageCard from '../src/components/support/AssistedDraftMessageCard.vue';
import PartySupportChat from '../src/components/support/PartySupportChat.vue';
import SupportChatThread from '../src/components/support/SupportChatThread.vue';
import { resetSupportChatSession, useSupportChatThread } from '../src/composables/useSupportChat';
import { chatSocketService, type ChatSocketHandlers } from '../src/services/chat-socket.service';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';
import { draftAssistAccess, type DraftAssistViewer } from '../src/utils/assisted-draft-access';

const CASE = '11111111-1111-4111-8111-111111111111';
const DRAFT = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const ADDRESS = '44444444-4444-4444-8444-444444444444';
const OTHER = '55555555-5555-4555-8555-555555555555';
const BOOKING = '66666666-6666-4666-8666-666666666666';
const FP1 = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);
const FP3 = 'c'.repeat(64);
const FUTURE = '2099-12-26T00:00:00.000Z';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number, code?: string, details?: unknown) => ({ response: { status, data: code ? { error: { code, message: 'x', details } } : {} } });
const quote = (fingerprint = FP1, price: number | null = 250000, quantity = 1) => ({
  lines: [{ serviceId: SERVICE, serviceName: 'Vệ sinh máy lạnh', pricingMode: 'fixed_price', unitPriceVnd: price, quantity, variantCode: null, scope: null }],
  computedAt: '2026-12-27T02:00:00.000Z', fingerprint,
});
const okAvailability = { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false };
const summary = (over: Record<string, unknown> = {}) => ({
  id: DRAFT, caseId: CASE, status: 'PENDING', version: 1, kind: 'booking',
  schedule: { mode: 'scheduled', date: '2099-12-26', slot: 'morning' },
  quote: quote(), contextNote: 'Thợ gọi trước 30 phút', expiresAt: FUTURE, bookingId: null, visitGroupId: null, ...over,
});
const message = (id: string, over: Record<string, unknown> = {}) => ({
  id, caseId: CASE, channel: 'customer', senderRole: 'manager', senderId: 'sm-a', senderName: 'Quản lý A', mine: false,
  content: 'FixHome gửi bạn đơn nháp', clientMessageId: null, createdAt: '2026-12-27T02:00:00.000Z', ...over,
});
const requestData = { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning', description: 'Máy chảy nước' };
const mine = (over: Record<string, unknown> = {}) => ({
  ...summary(), request: { kind: 'booking', data: requestData }, proposedBy: 'sm-a', createdAt: '2026-12-27T02:00:00.000Z',
  decidedAt: null, declineNote: null, invalidatedReason: null,
  capabilities: { canRevise: false, canWithdraw: false, canAccept: true, canDecline: true },
  address: { id: ADDRESS, label: 'Nhà', text: '12 Lê Lợi', areaPaused: false }, proposedByName: 'Nguyễn A',
  currentQuote: quote(), availability: okAvailability, quoteChanged: false, ...over,
});
const acceptReceipt = () => envelope({
  receipt: { kind: 'ASSISTED_DRAFT_ACCEPTED', draftId: DRAFT, caseId: CASE, status: 'ACCEPTED', version: 2, bookingId: BOOKING, visitGroupId: null, at: FUTURE },
}, { replayed: false });
const channelState = { caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null };

const q = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const dialogButton = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === text);
async function press(button: HTMLElement | null | undefined) {
  expect(button).toBeTruthy();
  button!.click();
  await flushPromises();
}
async function type(testid: string, value: string) {
  const el = q(testid) as HTMLInputElement;
  el.value = value;
  el.dispatchEvent(new Event('input'));
  await flushPromises();
}
const posts = (suffix: string) => apiClientMock.post.mock.calls.filter(([url]) => String(url).endsWith(suffix));

let router: Router;
async function withRouter() {
  const empty = defineComponent({ render: () => h('div') });
  router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/messages', component: empty }, { path: '/app/bookings/:id', component: empty }, { path: '/console/matching', component: empty },
  ] });
  await router.push('/app/messages');
  await router.isReady();
  return { plugins: [router] };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  resetSupportChatSession();
  document.body.replaceChildren();
});

describe('draftAssistAccess and its button', () => {
  const row = (over: Record<string, unknown> = {}) => ({ status: 'in_review', scope: 'GENERAL', caseType: 'other', customerId: 'c-1', assignedManagerId: 'sm-a', ...over }) as unknown as SupportCaseDetail;
  const viewer = (over: Partial<DraftAssistViewer> = {}): DraftAssistViewer => ({ userId: 'sm-a', role: 'SERVICE_MANAGER', can: () => true, ...over });

  it('is ready on every open case of the manager in charge, and hidden without a customer chat', () => {
    for (const over of [{}, { scope: 'ORDER' }, { scope: undefined }, { status: 'open' }]) {
      expect(draftAssistAccess(row(over), viewer())).toEqual({ visible: true, ready: true, unclaimed: false, reasons: [] });
    }
    for (const over of [{ customerId: null }, { scope: 'HISTORICAL_APPEAL' }, { caseType: 'technician_delay' }]) {
      expect(draftAssistAccess(row(over), viewer()).visible).toBe(false);
    }
    expect(draftAssistAccess(row(), viewer({ role: 'ADMIN' })).visible).toBe(false);
    expect(draftAssistAccess(null, viewer()).visible).toBe(false);
  });

  it('stays visible with the reason, and offers the claim only when nobody is in charge', async () => {
    const access = draftAssistAccess(row({ assignedManagerId: null, status: 'open' }), viewer({ can: (code) => code !== 'booking:draft_assist' }));
    expect(access).toMatchObject({ visible: true, ready: false, unclaimed: true });
    const wrapper = mount(DraftAssistAction, { props: { access, canClaim: true } });
    expect(wrapper.get('[data-testid="draft-assist-open"]').attributes('disabled')).toBeDefined();
    const reason = wrapper.get('[data-testid="draft-assist-reason"]');
    expect(reason.text()).toContain('Nhận phụ trách');
    expect(reason.text()).toContain('Soạn đơn hộ khách (booking:draft_assist)');
    expect(wrapper.get('[data-testid="draft-assist-open"]').attributes('aria-describedby')).toBe(reason.attributes('id'));
    await wrapper.get('[data-testid="draft-assist-claim"]').trigger('click');
    expect(wrapper.emitted('claim')).toHaveLength(1);
    await wrapper.setProps({ access: draftAssistAccess(row({ assignedManagerId: 'sm-b' }), viewer()) });
    expect(wrapper.find('[data-testid="draft-assist-claim"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Quản lý khác đang phụ trách');
    await wrapper.setProps({ access: draftAssistAccess(row({ status: 'resolved' }), viewer()) });
    expect(wrapper.text()).toContain('Yêu cầu đã đóng');
  });

  it('opens the same form in a drawer that keeps what was typed when it is closed', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/assisted-booking-drafts/context') return envelope({ caseId: CASE, addresses: [{ id: ADDRESS, label: 'Nhà', text: '12 Lê Lợi', isDefault: true }], pendingVisitQuotaOk: true, customerSuspended: false });
      return envelope([], { page: 1, limit: 100, total: 0, totalPages: 1 });
    });
    const wrapper = mount(AssistedDraftDrawer, { attachTo: document.body, props: {
      open: true, supportCase: { ...row(), id: CASE } as SupportCaseDetail, currentUserId: 'sm-a', access: draftAssistAccess(row(), viewer()), customerName: 'Khách B',
    } });
    await flushPromises();
    const contexts = () => apiClientMock.get.mock.calls.filter(([url]) => url === '/assisted-booking-drafts/context').length;
    expect(contexts()).toBe(1);
    expect(q('assisted-draft-drawer')!.textContent).toContain('Khách B');
    await type('assisted-draft-note', 'Em gửi anh đơn nháp');
    q('assisted-draft-drawer-close')!.click();
    expect(wrapper.emitted('close')).toHaveLength(1);
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(contexts()).toBe(2);
    expect((q('assisted-draft-note') as HTMLTextAreaElement).value).toBe('Em gửi anh đơn nháp');
    wrapper.unmount();
  });
});

describe('the draft carried by chat messages', () => {
  it('reads the draft of a message; a missing or broken one never breaks the thread', () => {
    expect(normalizeSupportChatMessage(message('m-1', { assistedDraft: summary() })).assistedDraft).toMatchObject({ id: DRAFT, date: '2099-12-26', slot: 'morning', quote: { fingerprint: FP1 } });
    for (const value of [undefined, null, 'x', { id: DRAFT }, summary({ status: 'SENT' })]) {
      expect('assistedDraft' in normalizeSupportChatMessage(message('m-1', { assistedDraft: value }))).toBe(false);
    }
  });

  it('shows the card on the newest message of a draft only, and follows support-chat:draft', async () => {
    const handlers: ChatSocketHandlers[] = [];
    vi.spyOn(chatSocketService, 'subscribe').mockImplementation((next) => { handlers.push(next); return () => undefined; });
    apiClientMock.get.mockImplementation(async (url: string) => (url.endsWith('/messages')
      ? envelope([message('m-1', { assistedDraft: summary() }), message('m-2', { createdAt: '2026-12-27T03:00:00.000Z', content: 'Đã sửa', assistedDraft: summary({ version: 2 }) })], { nextBefore: null })
      : envelope(channelState)));
    apiClientMock.post.mockResolvedValue(envelope(null));
    const scope = effectScope();
    const thread = scope.run(() => useSupportChatThread({ caseId: ref(CASE), side: 'party', userId: ref('c-1') }))!;
    const wrapper = mount(SupportChatThread, { props: { thread, side: 'party', placeholder: 'Nhắn', draftActions: true }, global: await withRouter() });
    await flushPromises();
    const rows = wrapper.findAll('[data-testid="support-chat-message"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].find('[data-testid="chat-draft-card"]').exists()).toBe(false);
    const card = rows[1].get('[data-testid="chat-draft-card"]');
    expect(card.text()).toContain('Đơn nháp từ FixHome');
    expect(card.text()).toContain('Vệ sinh máy lạnh');
    expect(card.text()).toContain('Thứ 7, 26/12/2099 · Buổi sáng');
    expect(card.text()).toContain('Lời nhắn: Thợ gọi trước 30 phút');
    expect(card.text().replace(/\s+/g, ' ')).toContain('Chưa tạo đơn cho đến khi bạn xác nhận.');
    await card.get('[data-testid="chat-draft-book"]').trigger('click');
    expect(wrapper.emitted('draft-book')![0][0]).toMatchObject({ id: DRAFT, version: 2 });

    const send = (draft: unknown, caseId = CASE) => handlers.forEach((one) => one.onSupportChatDraft?.({ caseId, channel: 'customer', draft }));
    // Another case, or an older state that arrives late, changes nothing.
    send(summary({ version: 9, status: 'WITHDRAWN' }), 'other');
    send(summary({ version: 1, status: 'WITHDRAWN' }));
    await nextTick();
    expect(wrapper.get('[data-testid="chat-draft-card"]').attributes('data-status')).toBe('PENDING');
    send(summary({ version: 3, status: 'ACCEPTED', bookingId: BOOKING }));
    await nextTick();
    const accepted = wrapper.get('[data-testid="chat-draft-card"]');
    expect(accepted.text()).toContain('Đã đặt lịch');
    expect(accepted.find('[data-testid="chat-draft-book"]').exists()).toBe(false);
    expect(accepted.get('[data-testid="chat-draft-booking"]').attributes('href')).toBe(`/app/bookings/${BOOKING}`);
    // Without the socket, reading the messages again never goes back to an older state.
    await thread.load(false);
    await flushPromises();
    expect(wrapper.get('[data-testid="chat-draft-card"]').attributes('data-status')).toBe('ACCEPTED');
    wrapper.unmount();
    scope.stop();
  });

  it('the manager revises from the card and opens the booking; an overdue draft turns by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const global = await withRouter();
      const draft = readAssistedDraftSummary(summary({ expiresAt: new Date(Date.now() + 1000).toISOString() }))!;
      const wrapper = mount(AssistedDraftMessageCard, { props: { draft, audience: 'manager', actionable: true, canOpenBooking: true }, global });
      expect(wrapper.text()).toContain('Chờ khách xác nhận');
      expect(wrapper.text().replace(/\s+/g, ' ')).toContain('Chưa tạo đơn cho đến khi khách xác nhận.');
      expect(wrapper.find('[data-testid="chat-draft-book"]').exists()).toBe(false);
      await wrapper.get('[data-testid="chat-draft-manage"]').trigger('click');
      expect(wrapper.emitted('manage')).toHaveLength(1);
      vi.advanceTimersByTime(1100);
      await nextTick();
      expect(wrapper.attributes('data-status')).toBe('EXPIRED');
      expect(wrapper.find('[data-testid="chat-draft-manage"]').exists()).toBe(false);
      await wrapper.setProps({ draft: { ...draft, status: 'ACCEPTED', bookingId: BOOKING } });
      expect(wrapper.get('[data-testid="chat-draft-booking"]').attributes('href')).toBe(`/console/matching?unitId=${BOOKING}`);
      await wrapper.setProps({ canOpenBooking: false });
      expect(wrapper.find('[data-testid="chat-draft-booking"]').exists()).toBe(false);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the customer changes the draft before confirming', () => {
  function customerGets(detail: () => Record<string, unknown>, addresses: unknown[] = [
    { id: ADDRESS, label: 'Nhà', line1: '12 Lê Lợi', district: 'Quận 1', province: 'TP HCM', isDefault: true },
    { id: OTHER, label: 'Cơ quan', line1: '5 Hai Bà Trưng', district: 'Quận 3', province: 'TP HCM', isDefault: false },
  ]) {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/assisted-booking-drafts/mine') return envelope([detail()], { page: 1, limit: 1, total: 1, totalPages: 1 });
      if (url === `/assisted-booking-drafts/mine/${DRAFT}`) return envelope(detail());
      if (url === '/me/addresses') return envelope(addresses);
      throw httpError(404);
    });
  }
  async function mountCard(props: Record<string, unknown> = {}) {
    const wrapper = mount(AssistedDraftCard, { props: { caseId: CASE, ...props }, global: await withRouter(), attachTo: document.body });
    await flushPromises();
    return wrapper;
  }
  const chooseOther = async () => {
    const radio = document.querySelector<HTMLInputElement>(`input[value="${OTHER}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    await flushPromises();
  };

  it('edits, reads the new price, then accepts with the request; the same content keeps its operationKey', async () => {
    customerGets(() => mine());
    const wrapper = await mountCard();
    await press(q('assisted-card-accept'));
    await press(q('assisted-review-edit-open'));
    expect(q('assisted-edit-form')!.textContent).toContain('5 Hai Bà Trưng, Quận 3, TP HCM');
    await chooseOther();
    await type('assisted-edit-quantity', '2');
    await type('assisted-edit-note', 'Gọi trước khi đến');
    const edited = { kind: 'booking', data: { ...requestData, addressId: OTHER, quantity: 2, customerNote: 'Gọi trước khi đến' } };

    // An area that takes no orders keeps the form open with the reason.
    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(FP2, 200000, 2), availability: { ...okAvailability, areaPaused: true } }));
    await press(dialogButton('Xem giá'));
    expect(posts('/preview')[0]).toEqual([`/assisted-booking-drafts/mine/${DRAFT}/preview`, { request: edited }]);
    expect(q('assisted-edit-error')!.textContent).toContain('tạm dừng nhận đơn mới');

    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(FP2, 200000, 2), availability: okAvailability }));
    // The buttons are at the end of the box: the priced content, then the notice of a new price, are read from its top.
    const box = () => q('assisted-edit-form')?.closest('[role="dialog"]') ?? q('assisted-review')!.closest('[role="dialog"]')!;
    box().scrollTop = 500;
    await press(dialogButton('Xem giá'));
    expect(box().scrollTop).toBe(0);
    expect(q('assisted-review-edited')).not.toBeNull();
    expect(q('assisted-review-lines')!.textContent).toMatch(/2 × 200\.000/);
    expect(q('assisted-review-address')!.textContent).toContain('Cơ quan – 5 Hai Bà Trưng');
    expect(posts('/accept')).toHaveLength(0);

    apiClientMock.post.mockRejectedValueOnce(new Error('timeout'));
    await press(dialogButton('Xác nhận đặt dịch vụ'));
    expect(q('assisted-review-error')!.textContent).toContain('hệ thống không tạo trùng');
    // Resending the same content is the same intent; a new price is another one.
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 1, quote: quote(FP3, 220000, 2) }));
    box().scrollTop = 500;
    await press(dialogButton('Gửi lại'));
    expect(box().scrollTop).toBe(0);
    expect(q('assisted-review-edited')).not.toBeNull();
    apiClientMock.post.mockResolvedValueOnce(acceptReceipt());
    await press(dialogButton('Xác nhận với giá mới'));
    const sent = posts('/accept').map(([, body]) => body);
    expect(sent.map((body) => body.quoteFingerprint)).toEqual([FP2, FP2, FP3]);
    expect(sent.map((body) => body.request)).toEqual([edited, edited, edited]);
    expect(sent[1].operationKey).toBe(sent[0].operationKey);
    expect(sent[2].operationKey).not.toBe(sent[0].operationKey);
    expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/${BOOKING}`);
    wrapper.unmount();
  });

  it('a double press sends once; unchanged content is confirmed without a request', async () => {
    customerGets(() => mine());
    const wrapper = await mountCard();
    await press(q('assisted-card-accept'));
    await press(q('assisted-review-edit-open'));
    await press(dialogButton('Xem giá'));
    expect(posts('/preview')).toHaveLength(0);
    expect(q('assisted-review-edited')).toBeNull();
    let answer: (value: unknown) => void = () => undefined;
    apiClientMock.post.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const confirm = dialogButton('Xác nhận đặt dịch vụ')!;
    confirm.click();
    confirm.click();
    await flushPromises();
    expect(posts('/accept')).toHaveLength(1);
    expect(Object.keys(posts('/accept')[0][1]).sort()).toEqual(['expectedVersion', 'operationKey', 'quoteFingerprint']);
    answer(acceptReceipt());
    await flushPromises();
    wrapper.unmount();
  });

  it('a version FixHome sent meanwhile drops the edit and says so', async () => {
    const handlers: ChatSocketHandlers[] = [];
    vi.spyOn(chatSocketService, 'subscribe').mockImplementation((next) => { handlers.push(next); return () => undefined; });
    let current = mine();
    customerGets(() => current);
    const wrapper = await mountCard();
    await press(q('assisted-card-accept'));
    await press(q('assisted-review-edit-open'));
    current = mine({ version: 2, contextNote: 'Đổi sang gói khác' });
    handlers.forEach((one) => one.onSupportChatDraft?.({ caseId: CASE, channel: 'customer', draft: summary({ version: 2 }) }));
    await flushPromises();
    expect(q('assisted-edit-form')).toBeNull();
    expect(q('assisted-review-edit-notice')!.textContent).toContain('FixHome vừa cập nhật đơn nháp');
    expect(q('assisted-review')!.textContent).toContain('Đổi sang gói khác');
    wrapper.unmount();
  });

  it('a lost answer that did book is shown as booked, not as an error', async () => {
    let current = mine();
    customerGets(() => current);
    const wrapper = await mountCard();
    await press(q('assisted-card-accept'));
    current = mine({ status: 'ACCEPTED', version: 2, bookingId: BOOKING, capabilities: {} });
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'SUPPORT_ACTION_UNAVAILABLE'));
    await press(dialogButton('Xác nhận đặt dịch vụ'));
    expect(q('assisted-review')).toBeNull();
    expect(q('assisted-card-error-text')).toBeNull();
    expect(q('assisted-card-notice')!.textContent).toBe('Đơn này đã được đặt.');
    expect(wrapper.get('[data-testid="assisted-card-accepted"] a').attributes('href')).toBe(`/app/bookings/${BOOKING}`);
    expect(wrapper.emitted('changed')).toBeTruthy();
    wrapper.unmount();
  });

  it('without another address it leads to the address page; a service quoted on site asks for a description', async () => {
    const bare = { ...requestData, description: undefined };
    customerGets(() => mine({ request: { kind: 'booking', data: bare }, currentQuote: quote(FP1, null) }), [
      { id: ADDRESS, label: 'Nhà', line1: '12 Lê Lợi', district: 'Quận 1', province: 'TP HCM', isDefault: true },
    ]);
    const wrapper = await mountCard();
    await press(q('assisted-card-accept'));
    expect(q('assisted-review-blocked')!.textContent).toContain('mô tả tình trạng máy');
    expect(dialogButton('Xác nhận đặt dịch vụ')!.disabled).toBe(true);
    await press(q('assisted-review-edit-open'));
    expect(q('assisted-edit-addresses')!.textContent).toContain('Bạn chưa có địa chỉ khác.');
    expect(q('assisted-edit-address-link')!.getAttribute('href')).toBe('/app/profile');
    wrapper.unmount();
  });

  it('on an order page, "Đặt dịch vụ" in the chat opens the review there', async () => {
    useAuthStore().setAuth('t', { id: 'c-1', fullName: 'Khách', email: 'c@example.test', status: 'ACTIVE', role: UserRole.CUSTOMER, permissions: [] });
    customerGets(() => mine());
    const drafts = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === `/support/cases/mine/${CASE}/chat`) return envelope(channelState);
      if (url === `/support/cases/mine/${CASE}/chat/messages`) return envelope([message('m-1', { assistedDraft: summary() })], { nextBefore: null });
      return drafts(url);
    });
    const wrapper = mount(PartySupportChat, { props: { caseId: CASE, caseOpen: true }, global: await withRouter(), attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-testid="party-support-chat-toggle"]').trigger('click');
    await flushPromises();
    // The card is in the chat only, not repeated above it.
    expect(wrapper.find('[data-testid="assisted-card"]').exists()).toBe(false);
    await press(q('chat-draft-book'));
    expect(q('assisted-review')!.textContent).toContain('Vệ sinh máy lạnh');
    expect(dialogButton('Xác nhận đặt dịch vụ')!.disabled).toBe(false);
    wrapper.unmount();
  });

  it('sends only the known fields and compares two requests by content', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(), availability: okAvailability }));
    const request = { kind: 'booking', data: { ...requestData, deviceAttributes: { brand: ' LG ', acMounting: 'wall', other: 1 }, mediaUrls: ['x'] } } as unknown as AssistedRequest;
    await assistedBookingDraftsApi.previewMine(DRAFT, request);
    expect(apiClientMock.post.mock.calls[0][1].request.data).toEqual({ ...requestData, deviceAttributes: { brand: 'LG', acMounting: 'wall' } });
    expect(sameAssistedRequest(request, { kind: 'booking', data: { ...request.data, deviceAttributes: { acMounting: 'wall', brand: 'LG' }, quantity: 1 } })).toBe(true);
    expect(sameAssistedRequest(request, { kind: 'booking', data: { ...request.data, slot: 'evening' } })).toBe(false);
  });
});
