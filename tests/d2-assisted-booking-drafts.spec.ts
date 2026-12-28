import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h } from 'vue';

// D2 (Backend cf443ad, contract "D2 · Bản nháp đặt lịch do SM soạn cho khách").
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import {
  AssistedDraftContractError,
  assistedBookingDraftsApi,
  assistedDraftFailure,
} from '../src/api/assisted-booking-drafts.api';
import { supportCasesApi, type SupportCaseDetail, type SupportWorkbench } from '../src/api/support-cases.api';
import { supportChatApi } from '../src/api/support-chat.api';
import SupportDetailPage from '../src/pages/console/SupportDetailPage.vue';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';
import AssistedBookingDraftPanel from '../src/components/console/AssistedBookingDraftPanel.vue';
import AssistedDraftCard from '../src/components/support/AssistedDraftCard.vue';
import BookingSessionPicker from '../src/components/customer/BookingSessionPicker.vue';
import { resolveCustomerNotificationPath, staffSupportNotificationPath, type NotificationItem } from '../src/api/notifications.api';
import { chatSocketService, type ChatSocketHandlers } from '../src/services/chat-socket.service';

const CASE = '11111111-1111-4111-8111-111111111111';
const DRAFT = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const ADDRESS = '44444444-4444-4444-8444-444444444444';
const PAUSED = '55555555-5555-4555-8555-555555555555';
const BOOKING = '66666666-6666-4666-8666-666666666666';
const FP1 = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FUTURE = '2099-12-26T01:00:00.000Z';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number, code?: string, details?: unknown) => ({ response: { status, data: code ? { error: { code, message: 'x', details } } : {} } });
const quote = (fingerprint = FP1, price = 250000) => ({
  lines: [{ serviceId: SERVICE, serviceName: 'Vệ sinh máy lạnh', pricingMode: 'fixed_price', unitPriceVnd: price, quantity: 1, variantCode: null, scope: 'Gói tiêu chuẩn' }],
  computedAt: '2026-12-24T02:00:00.000Z', fingerprint,
});
const okAvailability = { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false };
const draftRow = (over: Record<string, unknown> = {}) => ({
  id: DRAFT, caseId: CASE, status: 'PENDING', version: 1, kind: 'booking',
  schedule: { mode: 'scheduled', date: '2099-12-26', slot: 'morning' },
  request: { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning', description: 'Máy chảy nước' } },
  quote: quote(), contextNote: 'Đã hẹn qua điện thoại', proposedBy: 'sm-a', expiresAt: FUTURE, createdAt: '2026-12-24T02:00:00.000Z',
  decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null,
  capabilities: { canRevise: false, canWithdraw: false, canAccept: false, canDecline: false }, ...over,
});
const receipt = (kind: string, over: Record<string, unknown> = {}) => envelope({
  receipt: { kind, draftId: DRAFT, caseId: CASE, status: 'PENDING', version: 1, bookingId: null, visitGroupId: null, at: '2026-12-24T02:10:00.000Z', ...over },
  draft: draftRow(),
}, { replayed: false });
const context = (over: Record<string, unknown> = {}) => ({
  caseId: CASE, workflowVersion: 3, pendingVisitQuotaOk: true, customerSuspended: false, visitGroupEnabled: false, ttlHours: 48,
  addresses: [
    { id: ADDRESS, label: 'Nhà', text: '12 Lê Lợi, Phường Bến Nghé, Quận 1', isDefault: true, areaPaused: false },
    { id: PAUSED, label: 'Văn phòng', text: '1 Nguyễn Huệ', isDefault: false, areaPaused: true },
  ],
  ...over,
});

describe('assistedBookingDraftsApi (D2)', () => {
  beforeEach(() => vi.resetAllMocks());

  it('propose sends only the contract fields: scheduled single-device request, note, fingerprint, UUID v4 commandId', async () => {
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_PROPOSED'));
    const commandId = crypto.randomUUID();
    const result = await assistedBookingDraftsApi.propose({
      caseId: CASE, commandId, expectedQuoteFingerprint: FP1, contextNote: '  Thợ gọi trước 30 phút  ',
      request: { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning', description: '  ',
        // A service manager never agrees for the customer.
        ...{ inspectionFeeConsent: { policyVersion: 'IF1-50000' } } } },
    });
    expect(apiClientMock.post).toHaveBeenCalledWith('/assisted-booking-drafts', {
      caseId: CASE, commandId, expectedQuoteFingerprint: FP1, contextNote: 'Thợ gọi trước 30 phút',
      request: { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning' } },
    });
    expect(result).toMatchObject({ kind: 'ASSISTED_DRAFT_PROPOSED', draftId: DRAFT, replayed: false });
    await expect(assistedBookingDraftsApi.propose({ caseId: CASE, commandId: 'nope', expectedQuoteFingerprint: FP1,
      request: { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning' } } }))
      .rejects.toBeInstanceOf(AssistedDraftContractError);
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it('customer accept and decline send operationKey, expectedVersion and the seen fingerprint or the optional note', async () => {
    apiClientMock.post.mockResolvedValue(receipt('ASSISTED_DRAFT_ACCEPTED', { status: 'ACCEPTED', bookingId: BOOKING }));
    const operationKey = crypto.randomUUID();
    const accepted = await assistedBookingDraftsApi.accept(DRAFT, { operationKey, expectedVersion: 2, quoteFingerprint: FP2 });
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/assisted-booking-drafts/mine/${DRAFT}/accept`, { operationKey, expectedVersion: 2, quoteFingerprint: FP2 });
    expect(accepted.bookingId).toBe(BOOKING);
    const inspectionFeeConsent = { policyVersion: 'IF1-50000' };
    await assistedBookingDraftsApi.accept(DRAFT, { operationKey, expectedVersion: 2, quoteFingerprint: FP2, inspectionFeeConsent, guaranteeConsent: { policyVersion: 'G1' } });
    expect(apiClientMock.post.mock.lastCall![1]).toEqual({ operationKey, expectedVersion: 2, quoteFingerprint: FP2, guaranteeConsent: { policyVersion: 'G1' } });
    await assistedBookingDraftsApi.decline(DRAFT, { operationKey, expectedVersion: 2, note: '   ' });
    expect(apiClientMock.post).toHaveBeenLastCalledWith(`/assisted-booking-drafts/mine/${DRAFT}/decline`, { operationKey, expectedVersion: 2 });
  });

  it('reads a draft strictly and classifies failures by code (quote changed carries the new quote)', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([draftRow({ status: 'SENT' })]));
    await expect(assistedBookingDraftsApi.listForCase(CASE)).rejects.toBeInstanceOf(AssistedDraftContractError);
    const changed = assistedDraftFailure(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 2, quote: quote(FP2, 300000) }));
    expect(changed).toMatchObject({ kind: 'quote_changed', version: 2, quote: { fingerprint: FP2 } });
    expect(assistedDraftFailure(httpError(409, 'SUPPORT_ACTION_UNAVAILABLE')).kind).toBe('unavailable');
    expect(assistedDraftFailure(httpError(409, 'SUPPORT_COMMAND_REUSED')).kind).toBe('command_reused');
    expect(assistedDraftFailure(httpError(403)).kind).toBe('forbidden');
    expect(assistedDraftFailure(httpError(429)).kind).toBe('rate_limited');
  });
});

const caseRow = (over: Record<string, unknown> = {}) => ({
  id: CASE, caseType: 'other', status: 'in_review', scope: 'GENERAL', category: 'booking_help', customerId: 'customer-1',
  assignedManagerId: 'sm-a', workflowVersion: 3, reason: 'Nhờ đặt lịch', createdAt: '2026-12-24T01:00:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z', ...over,
}) as unknown as SupportCaseDetail;

function smGets(drafts: unknown[], ctx: unknown = context()) {
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url === '/assisted-booking-drafts/context') return envelope(ctx);
    if (url === '/assisted-booking-drafts') return envelope(drafts);
    if (url === '/services') return envelope([{ id: SERVICE, name: 'Vệ sinh máy lạnh', code: 'AC', categoryId: 'c', estimatedMinutes: 60, isActive: true }],
      { page: 1, limit: 100, total: 1, totalPages: 1 });
    if (url.endsWith('/catalog-v2-pricing')) throw httpError(404);
    throw new Error(`unexpected GET ${url}`);
  });
}

describe('AssistedBookingDraftPanel (D2, block A)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    document.body.replaceChildren();
  });
  const mountPanel = async () => {
    const wrapper = mount(AssistedBookingDraftPanel, { props: { supportCase: caseRow(), currentUserId: 'sm-a' }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  };
  const fill = async (wrapper: Awaited<ReturnType<typeof mountPanel>>) => {
    await wrapper.get('[data-testid="assisted-draft-service"]').setValue(SERVICE);
    wrapper.findComponent(BookingSessionPicker).vm.$emit('update:modelValue', { date: '2099-12-26', slot: 'morning' });
    await flushPromises();
  };

  it('Gửi stays locked until Xem giá; any change after it drops the preview; the send carries the seen fingerprint', async () => {
    smGets([]);
    const wrapper = await mountPanel();
    expect(wrapper.get('#case-draft').exists()).toBe(true);
    // The full address shows in this block only; the paused one cannot be picked.
    expect(wrapper.text()).toContain('12 Lê Lợi, Phường Bến Nghé, Quận 1');
    expect((wrapper.find(`input[value="${PAUSED}"]`).element as HTMLInputElement).disabled).toBe(true);
    await fill(wrapper);
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();

    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(), availability: okAvailability }));
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/assisted-booking-drafts/preview', {
      caseId: CASE, request: { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning' } },
    });
    expect(wrapper.get('[data-testid="assisted-draft-quote"]').text()).toContain('Vệ sinh máy lạnh · 1 ×');
    expect(wrapper.get('[data-testid="assisted-draft-quote"]').text()).toContain('không phải lịch rảnh của thợ');
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeUndefined();

    await wrapper.get('[data-testid="assisted-draft-note"]').setValue('Thợ gọi trước');
    expect(wrapper.find('[data-testid="assisted-draft-quote"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();

    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(), availability: okAvailability }));
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_PROPOSED'));
    smGets([draftRow({ capabilities: { canRevise: true, canWithdraw: true, canAccept: false, canDecline: false } })]);
    await wrapper.get('[data-testid="assisted-draft-form"]').trigger('submit');
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls.at(-1)!;
    expect(url).toBe('/assisted-booking-drafts');
    expect(body).toMatchObject({ caseId: CASE, expectedQuoteFingerprint: FP1, contextNote: 'Thợ gọi trước' });
    expect(body.commandId).toMatch(UUID);
    expect(Object.keys(body).sort()).toEqual(['caseId', 'commandId', 'contextNote', 'expectedQuoteFingerprint', 'request']);
    expect(wrapper.get('[data-testid="assisted-draft-notice"]').text()).toContain('Chưa có lịch nào được tạo');
    // The pending draft replaces the form, with Sửa and Rút from its capabilities.
    expect(wrapper.find('[data-testid="assisted-draft-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-draft-pending"]').text()).toContain('Sáng 26/12');
    expect(wrapper.find('[data-testid="assisted-draft-revise"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="assisted-draft-withdraw"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('sends the device, the notes and the message; another service starts the device over', async () => {
    smGets([]);
    const lists = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation(async (url: string, config?: unknown) => (url.endsWith('/catalog-v2-pricing') ? envelope({
      serviceId: SERVICE, serviceCode: 'AC', status: 'INSPECTION_REQUIRED', bindingReady: false, selectedVariant: null, possibleVariants: [],
      missingAttributes: ['acMounting', 'acHorsepower'], priceRange: null, messageVi: '',
    }) : lists(url, config)));
    const wrapper = await mountPanel();
    await fill(wrapper);
    expect(wrapper.get('[data-testid="booking-device-details"]').text()).toContain('Máy của khách');
    await wrapper.get('input[name="booking-ac-mounting"][value="ceiling"]').setValue(true);
    await flushPromises();
    await wrapper.get('[data-testid="assisted-draft-brand"]').setValue(' Daikin ');
    await wrapper.get('[data-testid="assisted-draft-customer-note"]').setValue('Gọi trước khi đến');
    const unpriced = { ...quote(), lines: [{ ...quote().lines[0], unitPriceVnd: null }] };
    apiClientMock.post.mockResolvedValue(envelope({ quote: unpriced, availability: okAvailability }));
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post.mock.calls.at(-1)![1].request.data).toEqual({
      serviceId: SERVICE, addressId: ADDRESS, mode: 'scheduled', date: '2099-12-26', slot: 'morning',
      customerNote: 'Gọi trước khi đến', deviceAttributes: { brand: 'Daikin', acMounting: 'ceiling' },
    });
    // Quoted on site: the server would refuse the booking without a description.
    expect(wrapper.get('[data-testid="assisted-draft-quote"]').text()).toContain('cần có mô tả tình trạng máy');
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="assisted-draft-send"]').text()).toBe('Gửi đơn nháp cho khách');
    await wrapper.get('[data-testid="assisted-draft-description"]').setValue('Máy không mát');
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="assisted-draft-service"]').setValue(SERVICE);
    expect((wrapper.get('[data-testid="assisted-draft-brand"]').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('SM-01: "Tới ngay" goes through price, send and revise without a day or a session', async () => {
    smGets([]);
    const wrapper = await mountPanel();
    await wrapper.get('[data-testid="assisted-draft-service"]').setValue(SERVICE);
    expect(wrapper.get('[data-testid="assisted-draft-preview"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    expect(wrapper.findComponent(BookingSessionPicker).exists()).toBe(false);
    const priced = envelope({ quote: quote(), availability: okAvailability });
    apiClientMock.post.mockResolvedValueOnce(priced);
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    const urgent = { kind: 'booking', data: { serviceId: SERVICE, addressId: ADDRESS, mode: 'urgent' } };
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/assisted-booking-drafts/preview', { caseId: CASE, request: urgent });
    expect(wrapper.get('[data-testid="assisted-draft-quote"]').text()).toContain('Tới ngay · Vùng đang phục vụ');
    // Another arrival needs its price read again before it can be sent.
    await wrapper.get('[data-testid="mode-scheduled"]').trigger('click');
    expect(wrapper.find('[data-testid="assisted-draft-quote"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    apiClientMock.post.mockResolvedValueOnce(priced);
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_PROPOSED'));
    smGets([draftRow({ schedule: { mode: 'urgent', date: null, slot: null }, request: urgent,
      capabilities: { canRevise: true, canWithdraw: true, canAccept: false, canDecline: false } })]);
    await wrapper.get('[data-testid="assisted-draft-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls.at(-1)![1].request).toEqual(urgent);
    expect(wrapper.get('[data-testid="assisted-draft-pending"]').text()).toContain('Tới ngay');

    // Revised into a day and a session.
    await wrapper.get('[data-testid="assisted-draft-revise"]').trigger('click');
    expect(wrapper.get('[data-testid="mode-urgent"]').attributes('aria-checked')).toBe('true');
    await wrapper.get('[data-testid="mode-scheduled"]').trigger('click');
    wrapper.findComponent(BookingSessionPicker).vm.$emit('update:modelValue', { date: '2099-12-27', slot: 'evening' });
    await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(priced);
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    apiClientMock.patch.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_REVISED', { version: 2 }));
    await wrapper.get('[data-testid="assisted-draft-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.patch.mock.calls[0][1]).toMatchObject({ expectedVersion: 1, request: { data: { mode: 'scheduled', date: '2099-12-27', slot: 'evening' } } });
    wrapper.unmount();
  });

  it('a failed check keeps Gửi locked with the reason; a changed price at send asks for Xem giá again', async () => {
    smGets([]);
    const wrapper = await mountPanel();
    await fill(wrapper);
    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(), availability: { ...okAvailability, pendingVisitQuotaOk: false } }));
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="assisted-draft-quote"]').text()).toContain('Khách đã có đủ 2 lịch đang chờ thợ.');
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();

    apiClientMock.post.mockResolvedValueOnce(envelope({ quote: quote(), availability: okAvailability }));
    await wrapper.get('[data-testid="assisted-draft-preview"]').trigger('click');
    await flushPromises();
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: null, quote: quote(FP2) }));
    await wrapper.get('[data-testid="assisted-draft-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="assisted-draft-error"]').text()).toContain('Bấm Xem giá lại');
    expect(wrapper.find('[data-testid="assisted-draft-quote"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-draft-send"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('a suspended customer locks sending; history shows the decline note and the invalidation reason; 403 says why the block cannot be used', async () => {
    smGets([
      draftRow({ status: 'DECLINED', declineNote: 'Tôi muốn buổi chiều', decidedAt: '2026-12-24T03:00:00.000Z' }),
      draftRow({ id: 'd-2', status: 'INVALIDATED', invalidatedReason: 'CASE_REASSIGNED' }),
    ], context({ customerSuspended: true }));
    let wrapper = await mountPanel();
    expect(wrapper.get('[data-testid="assisted-draft-blocked"]').text()).toContain('tạm bị khoá đặt lịch');
    const rows = wrapper.findAll('[data-testid="assisted-draft-history-row"]');
    expect(rows[0].text()).toContain('Khách từ chối');
    expect(rows[0].text()).toContain('Tôi muốn buổi chiều');
    expect(rows[1].text()).toContain('Đổi người phụ trách');
    wrapper.unmount();

    apiClientMock.get.mockRejectedValue(httpError(403));
    wrapper = await mountPanel();
    expect(wrapper.get('[data-testid="assisted-draft-forbidden"]').text()).toContain('nhờ Admin cấp quyền');
    expect(wrapper.find('[data-testid="assisted-draft-form"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

let router: Router;
async function mountCard() {
  router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/messages', component: defineComponent({ render: () => h('div') }) },
    { path: '/app/bookings/new', component: defineComponent({ render: () => h('div') }) },
    { path: '/app/bookings/:id', component: defineComponent({ render: () => h('div') }) },
  ] });
  await router.push('/app/messages?tab=support');
  await router.isReady();
  const wrapper = mount(AssistedDraftCard, { props: { caseId: CASE }, global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
function customerGets(detail: Record<string, unknown> | null) {
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url === '/assisted-booking-drafts/mine') return envelope(detail ? [detail] : [], { page: 1, limit: 1, total: detail ? 1 : 0, totalPages: 1 });
    if (url === `/assisted-booking-drafts/mine/${DRAFT}`) return envelope(detail);
    throw new Error(`unexpected GET ${url}`);
  });
}
/** "Đặt dịch vụ" on the card, then the review's own button (teleported to the body). */
async function openReview(wrapper: { get: (s: string) => { trigger: (e: string) => Promise<void> } }) {
  await wrapper.get('[data-testid="assisted-card-accept"]').trigger('click');
  await flushPromises();
}
const reviewButton = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === text);
const review = () => document.querySelector<HTMLElement>('[data-testid="assisted-review"]');
const mine = (over: Record<string, unknown> = {}) => draftRow({
  capabilities: { canRevise: false, canWithdraw: false, canAccept: true, canDecline: true },
  address: { id: ADDRESS, label: 'Nhà', text: '12 Lê Lợi, Phường Bến Nghé, Quận 1', areaPaused: false },
  proposedByName: 'Nguyễn A', currentQuote: quote(), availability: okAvailability, quoteChanged: false, ...over,
});
/** Several devices in one visit: the kind still reviewed on the card; one device opens the booking form. */
const visit = (over: Record<string, unknown> = {}) => mine({ kind: 'visit_group', request: { kind: 'visit_group', data: { items: [{}, {}, {}] } }, ...over });

describe('AssistedDraftCard (D2, card B)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setActivePinia(createPinia());
    document.body.replaceChildren();
  });

  it('only the customer chooses the optional guarantee, in the review', async () => {
    customerGets(visit());
    const drafts = apiClientMock.get.getMockImplementation()!;
    const policy = { offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 90000, shortfallVnd: 0, minTopUpVnd: 0 };
    apiClientMock.get.mockImplementation(async (url: string) => (url === '/booking-guarantee/policy' ? envelope(policy) : drafts(url)));
    apiClientMock.post.mockRejectedValue(new Error('timeout'));
    const wrapper = await mountCard();
    await openReview(wrapper);
    expect(document.querySelector('[data-testid="booking-contact-note"]')).toBeNull();
    document.querySelector<HTMLInputElement>('[data-testid="guarantee-hold"]')!.click();
    await flushPromises();
    reviewButton('Xác nhận đặt dịch vụ')!.click();
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ guaranteeConsent: { policyVersion: 'G1' } });
    wrapper.unmount();
  });

  describe('the inspection fee of a visit', () => {
    const FEE = { enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' };
    const GUARANTEE = { offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 90000, shortfallVnd: 0, minTopUpVnd: 0 };
    /** One firm line and two quoted on site. */
    const mixed = () => {
      const [line] = quote().lines;
      const onSite = { ...line, pricingMode: 'inspection_required', unitPriceVnd: null, scope: null };
      return { ...quote(), lines: [line, { ...onSite, serviceId: PAUSED }, { ...onSite, serviceId: BOOKING }] };
    };
    const find = <T extends HTMLElement>(testid: string) => document.querySelector<T>(`[data-testid="${testid}"]`);
    const accepts = () => apiClientMock.post.mock.calls.map(([, body]) => body);
    const click = async (element: HTMLElement) => { element.click(); await flushPromises(); };
    async function review(fee: unknown, row = visit({ quote: mixed(), currentQuote: mixed() })) {
      customerGets(row);
      const drafts = apiClientMock.get.getMockImplementation()!;
      apiClientMock.get.mockImplementation(async (url: string) => {
        if (url === '/booking-guarantee/policy') return envelope(GUARANTEE);
        if (url === '/inspection-fee/policy') return envelope(fee);
        return drafts(url);
      });
      const wrapper = await mountCard();
      await openReview(wrapper);
      return wrapper;
    }

    it('policy off, or every price firm: not shown, and the request has no new field', async () => {
      for (const [fee, row] of [[{ ...FEE, enabled: false }, undefined], [FEE, visit()]] as const) {
        const wrapper = await review(fee, row);
        expect(find('inspection-fee-consent')).toBeNull();
        apiClientMock.post.mockRejectedValueOnce(new Error('timeout'));
        await click(reviewButton('Xác nhận đặt dịch vụ')!);
        expect(accepts().at(-1)).toEqual({ operationKey: expect.stringMatching(UUID), expectedVersion: 1, quoteFingerprint: FP1 });
        wrapper.unmount();
        document.body.replaceChildren();
      }
    });

    it('one consent for all devices, sent once; the guarantee replaces it', async () => {
      const wrapper = await review(FEE);
      expect(document.querySelectorAll('[data-testid="inspection-fee-agree"]')).toHaveLength(1);
      expect(reviewButton('Xác nhận đặt dịch vụ')!.disabled).toBe(true);
      await click(find('inspection-fee-agree')!);
      apiClientMock.post.mockRejectedValue(new Error('timeout'));
      await click(reviewButton('Xác nhận đặt dịch vụ')!);
      await click(reviewButton('Gửi lại')!);
      expect(accepts()[0]).toEqual({ operationKey: expect.stringMatching(UUID), expectedVersion: 1, quoteFingerprint: FP1, inspectionFeeConsent: { policyVersion: 'IF1-50000' } });
      expect(accepts()[1]).toEqual(accepts()[0]);
      await click(find('guarantee-hold')!);
      expect(find('inspection-fee-consent')).toBeNull();
      await click(reviewButton('Gửi lại')!);
      expect(accepts()[2]).toEqual({ operationKey: expect.stringMatching(UUID), expectedVersion: 1, quoteFingerprint: FP1, guaranteeConsent: { policyVersion: 'G1' } });
      expect(accepts()[2].operationKey).not.toBe(accepts()[0].operationKey);
      await click(find('guarantee-none')!);
      expect(find<HTMLInputElement>('inspection-fee-agree')!.checked).toBe(false);
      wrapper.unmount();
    });

    it('new terms keep the review open, unticked, and are agreed under a new command', async () => {
      const wrapper = await review(FEE);
      await click(find('inspection-fee-agree')!);
      const reads = apiClientMock.get.mock.calls.length;
      apiClientMock.post.mockRejectedValueOnce(httpError(409, 'INSPECTION_FEE_POLICY_CHANGED', { policy: { enabled: true, amountVnd: 60000, policyVersion: 'IF1-60000' } }));
      await click(reviewButton('Xác nhận đặt dịch vụ')!);
      expect(find('inspection-fee-notice')!.textContent).toContain('vừa thay đổi');
      expect(find('inspection-fee-amount')!.textContent).toContain('60.000');
      expect(find('assisted-review-error')).toBeNull();
      expect(apiClientMock.get.mock.calls).toHaveLength(reads);
      expect(reviewButton('Xác nhận đặt dịch vụ')!.disabled).toBe(true);
      await click(find('inspection-fee-agree')!);
      apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_ACCEPTED', { status: 'ACCEPTED', version: 2, bookingId: BOOKING }));
      await click(reviewButton('Xác nhận đặt dịch vụ')!);
      expect(accepts().map((body) => body.inspectionFeeConsent)).toEqual([{ policyVersion: 'IF1-50000' }, { policyVersion: 'IF1-60000' }]);
      expect(accepts()[1].operationKey).not.toBe(accepts()[0].operationKey);
      expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/${BOOKING}`);
      wrapper.unmount();
    });
  });

  it('says a technician may call only when the server turned that on', async () => {
    customerGets(visit());
    const drafts = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation(async (url: string) => (url === '/booking-guarantee/policy' ? envelope({ offered: false, invitedContact: true }) : drafts(url)));
    const wrapper = await mountCard();
    await openReview(wrapper);
    expect(document.querySelector('[data-testid="booking-contact-note"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('shows the proposal with the agreed wording and opens the new booking once confirmed', async () => {
    customerGets(visit());
    const wrapper = await mountCard();
    expect(apiClientMock.get).toHaveBeenCalledWith('/assisted-booking-drafts/mine', { params: { caseId: CASE, page: 1, limit: 1 } });
    const card = wrapper.get('[data-testid="assisted-card"]');
    expect(card.text()).toContain('Đơn nháp từ FixHome');
    expect(card.text()).toContain('Chờ bạn xác nhận');
    expect(card.text()).toContain('Soạn bởi: Nguyễn A');
    expect(card.text()).not.toContain('Phường Bến Nghé, Quận 1');
    expect(wrapper.get('[data-testid="assisted-card-decline"]').text()).toBe('Từ chối kèm ghi chú');
    expect(wrapper.get('[data-testid="assisted-card-accept"]').text()).toBe('Đặt dịch vụ');
    // The card books nothing: it opens the review, read fresh, as on mobile.
    const readsBefore = apiClientMock.get.mock.calls.length;
    await openReview(wrapper);
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(apiClientMock.get.mock.calls.length).toBeGreaterThan(readsBefore);
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_ACCEPTED', { status: 'ACCEPTED', version: 2, bookingId: BOOKING }));
    reviewButton('Xác nhận đặt dịch vụ')!.click();
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/assisted-booking-drafts/mine/${DRAFT}/accept`);
    expect(body).toMatchObject({ expectedVersion: 1, quoteFingerprint: FP1 });
    expect(body.operationKey).toMatch(UUID);
    expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/${BOOKING}`);
    wrapper.unmount();
  });

  it('a changed price shows the new one and must be confirmed again on its fingerprint', async () => {
    customerGets(visit());
    const wrapper = await mountCard();
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 1, quote: quote(FP2, 300000) }));
    await openReview(wrapper);
    reviewButton('Xác nhận đặt dịch vụ')!.click();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/app/messages');
    expect(wrapper.get('[data-testid="assisted-card-price-changed"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="assisted-card-lines"]').text()).toContain('300.000');
    // The review stays open and lists each line old → new, as on mobile.
    const changed = document.querySelector('[data-testid="assisted-review-changed"]')!.textContent!.replace(/\s+/g, ' ');
    expect(changed).toContain('Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại.');
    expect(changed).toMatch(/Vệ sinh máy lạnh: 1 × 250\.000\s₫ → 1 × 300\.000\s₫/);
    expect(document.querySelector('[data-testid="assisted-review-error"]')!.textContent).toContain('bấm “Xác nhận với giá mới”');
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_ACCEPTED', { status: 'ACCEPTED', version: 2, bookingId: BOOKING }));
    reviewButton('Xác nhận với giá mới')!.click();
    await flushPromises();
    expect(apiClientMock.post.mock.calls[1][1]).toMatchObject({ quoteFingerprint: FP2, expectedVersion: 1 });
    expect(apiClientMock.post.mock.calls[1][1].operationKey).not.toBe(apiClientMock.post.mock.calls[0][1].operationKey);
    wrapper.unmount();
  });

  it('declines with an optional note; an expired draft turns read only; a paused area says why and leaves only a change', async () => {
    customerGets(visit());
    let wrapper = await mountCard();
    await wrapper.get('[data-testid="assisted-card-decline"]').trigger('click');
    await flushPromises();
    // The dialog is teleported to the body.
    const note = document.querySelector<HTMLTextAreaElement>('[data-testid="assisted-card-decline-note"]')!;
    note.value = 'Tôi muốn buổi chiều';
    note.dispatchEvent(new Event('input'));
    await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(receipt('ASSISTED_DRAFT_DECLINED', { status: 'DECLINED', version: 2 }));
    customerGets(mine({ status: 'DECLINED', version: 2, declineNote: 'Tôi muốn buổi chiều', capabilities: { canRevise: false, canWithdraw: false, canAccept: false, canDecline: false } }));
    const confirm = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Gửi từ chối')!;
    confirm.click();
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`/assisted-booking-drafts/mine/${DRAFT}/decline`);
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ expectedVersion: 1, note: 'Tôi muốn buổi chiều' });
    expect(wrapper.get('[data-testid="assisted-card-ended"]').text()).toContain('Tôi muốn buổi chiều');
    expect(wrapper.find('[data-testid="assisted-card-accept"]').exists()).toBe(false);
    wrapper.unmount();

    customerGets(visit());
    wrapper = await mountCard();
    await openReview(wrapper);
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'SUPPORT_ACTION_UNAVAILABLE'));
    customerGets(visit({ status: 'EXPIRED', capabilities: { canRevise: false, canWithdraw: false, canAccept: false, canDecline: false } }));
    reviewButton('Xác nhận đặt dịch vụ')!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(2);
    expect(apiClientMock.post.mock.calls[1][0]).toBe(`/assisted-booking-drafts/mine/${DRAFT}/accept`);
    expect(wrapper.get('[data-testid="assisted-card-error-text"]').text()).toBe('Đơn nháp đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.');
    expect(review()).toBeNull();
    expect(wrapper.get('[data-testid="assisted-card-ended"]').text()).toContain('hết hạn');
    expect(wrapper.find('[data-testid="assisted-card-accept"]').exists()).toBe(false);
    wrapper.unmount();

    // One device in a paused area: said on the card, and the form still opens, where another address can be chosen.
    customerGets(mine({ availability: { ...okAvailability, areaPaused: true } }));
    wrapper = await mountCard();
    expect(wrapper.get('[data-testid="assisted-card-blocked"]').text()).toContain('tạm dừng nhận đơn mới');
    await openReview(wrapper);
    expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/new?assistedDraft=${DRAFT}`);
    wrapper.unmount();
  });

  it('the review shows the whole proposal in the mobile wording, with the "nothing booked yet" notice', async () => {
    customerGets(visit());
    const wrapper = await mountCard();
    await openReview(wrapper);
    const dialog = document.querySelector('[role="dialog"]')!.textContent!.replace(/\s+/g, ' ');
    expect(dialog).toContain('Chưa tạo đơn cho đến khi bạn xác nhận. Chưa thu tiền, chưa giao thợ. Bấm “Xác nhận đặt dịch vụ” để đặt theo nội dung dưới đây.');
    expect(dialog).toContain('Nội dung đơn nháp');
    expect(document.querySelector('[data-testid="assisted-review-lines"]')!.textContent!.replace(/\s+/g, ' ')).toMatch(/Vệ sinh máy lạnh · Gói tiêu chuẩn\s*1 × 250\.000\s₫/);
    // A visit with several devices is confirmed or declined as it is.
    expect(document.querySelector('[data-testid="assisted-review-visit"]')!.textContent).toBe('Đặt nhiều thiết bị (3 thiết bị)');
    // 26/12/2099 is a Saturday.
    expect(document.querySelector('[data-testid="assisted-review-schedule"]')!.textContent).toBe('Lịch: Thứ 7, 26/12/2099 · Buổi sáng (08:00 - 12:00)');
    expect(document.querySelector('[data-testid="assisted-review-address"]')!.textContent).toBe('Địa chỉ: Nhà – 12 Lê Lợi, Phường Bến Nghé, Quận 1');
    expect(dialog).toContain('Lời nhắn của FixHome: Đã hẹn qua điện thoại');
    reviewButton('Quay lại')!.click();
    await flushPromises();
    expect(review()).toBeNull();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('a draft notice for this case reads the card again; other notices and cases do not', async () => {
    let handlers: ChatSocketHandlers = {};
    const subscribe = vi.spyOn(chatSocketService, 'subscribe').mockImplementation((next) => { handlers = next; return () => undefined; });
    customerGets(mine());
    const wrapper = await mountCard();
    const reads = () => apiClientMock.get.mock.calls.filter(([url]) => url === '/assisted-booking-drafts/mine').length;
    expect(reads()).toBe(1);
    const notice = (type: string, referenceId: string) => ({ id: 'n', title: '', message: '', type, referenceId, referenceType: null, isRead: false, createdAt: '' });
    handlers.onNotificationNew!(notice('ASSISTED_BOOKING_DRAFT_SUBMITTED', CASE));
    handlers.onNotificationNew!(notice('ASSISTED_BOOKING_DRAFT_REVISED', 'another-case'));
    await flushPromises();
    expect(reads()).toBe(1);
    customerGets(mine({ status: 'WITHDRAWN', capabilities: { canRevise: false, canWithdraw: false, canAccept: false, canDecline: false } }));
    handlers.onNotificationNew!(notice('ASSISTED_BOOKING_DRAFT_WITHDRAWN', CASE));
    await flushPromises();
    expect(reads()).toBe(2);
    expect(wrapper.get('[data-testid="assisted-card-ended"]').text()).toContain('FixHome đã rút đơn nháp này');
    wrapper.unmount();
    subscribe.mockRestore();
  });

  it('a failed re-read keeps the last content, says so and locks both actions', async () => {
    let handlers: ChatSocketHandlers = {};
    const subscribe = vi.spyOn(chatSocketService, 'subscribe').mockImplementation((next) => { handlers = next; return () => undefined; });
    customerGets(mine());
    const wrapper = await mountCard();
    apiClientMock.get.mockRejectedValue(httpError(500));
    handlers.onNotificationNew!({ id: 'n', title: '', message: '', type: 'ASSISTED_BOOKING_DRAFT_REVISED', referenceId: CASE, referenceType: null, isRead: false, createdAt: '' });
    await flushPromises();
    expect(wrapper.find('[data-testid="assisted-card"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="assisted-card-lines"]').text()).toContain('Vệ sinh máy lạnh');
    expect(wrapper.get('[data-testid="assisted-card-stale"]').text()).toContain('Chưa cập nhật được. Đang hiện nội dung lần đọc trước.');
    expect(wrapper.get('[data-testid="assisted-card-accept"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="assisted-card-decline"]').attributes('disabled')).toBeDefined();
    customerGets(mine());
    await wrapper.get('[data-testid="assisted-card-stale"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="assisted-card-stale"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-card-accept"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
    subscribe.mockRestore();
  });

  it('shows nothing when the case has no draft', async () => {
    customerGets(null);
    const wrapper = await mountCard();
    expect(wrapper.find('[data-testid="assisted-card"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="assisted-card-error"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('D2 notifications', () => {
  beforeEach(() => vi.resetAllMocks());
  const item = (type: string) => ({ id: 'n-1', type, referenceType: 'SUPPORT_CASE', referenceId: CASE, isRead: false, title: '', message: '', createdAt: '' }) as unknown as NotificationItem;

  it('customer drafts open the case in the support tab; the manager lands on #case-draft for an answer', async () => {
    await expect(resolveCustomerNotificationPath(item('ASSISTED_BOOKING_DRAFT_PROPOSED'))).resolves.toBe(`/app/messages?tab=support&caseId=${CASE}`);
    expect(apiClientMock.get).not.toHaveBeenCalled();
    expect(staffSupportNotificationPath(item('ASSISTED_BOOKING_DRAFT_ACCEPTED'))).toBe(`/console/support/${CASE}#case-draft`);
    expect(staffSupportNotificationPath(item('ASSISTED_BOOKING_DRAFT_DECLINED'))).toBe(`/console/support/${CASE}#case-draft`);
    expect(staffSupportNotificationPath(item('SUPPORT_CASE_CREATED'))).toBe(`/console/support/${CASE}`);
  });
});

describe('SupportDetailPage with block A (D2)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    document.body.replaceChildren();
    vi.spyOn(supportChatApi, 'channels').mockRejectedValue({ response: { status: 404, data: {} } });
  });

  const mountPage = async (over: Record<string, unknown>, permissions: string[]) => {
    useAuthStore().setAuth('test-token', { id: 'sm-a', fullName: 'Quản lý', email: 'sm@example.test', status: 'ACTIVE', role: UserRole.SERVICE_MANAGER, permissions });
    vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async (row) => ({
      caseId: row.id, workflowVersion: 3, assignedManagerId: 'sm-a', ownerName: null, customerName: null, technicianName: null,
      serviceName: null, scheduledAt: null, etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE', verifiedStop: false,
      nextAction: 'REVIEW', reason: 'Theo máy chủ.', canEscalate: false,
      rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
    } as unknown as SupportWorkbench));
    const row = { ...caseRow(), bookingId: null, serviceOrderId: null, technicianId: null, description: null, resolutionCode: null,
      resolutionReason: null, evidenceRefs: null, resolvedAt: null, isUrgent: false, respondBy: null, holdCompletion: false, ...over };
    smGets([]);
    const lists = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation(async (url: string, config?: unknown) => (url === `/support/cases/${CASE}` ? envelope(row) : lists(url, config)));
    const r = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support/:id', component: SupportDetailPage },
      { path: '/console/support', component: { template: '<div />' } },
    ] });
    await r.push(`/console/support/${CASE}#case-draft`);
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [r] }, attachTo: document.body });
    await r.isReady();
    await flushPromises();
    return wrapper;
  };

  it('FH-12: account help is on an account case and not on a booking one', async () => {
    const perms = ['support:read_all', 'support:resolve', 'user:read_all'];
    const account = await mountPage({ category: 'account_login' }, perms);
    expect(account.find('[data-testid="account-help-panel"]').exists()).toBe(true);
    account.unmount();
    const booking = await mountPage({}, perms);
    expect(booking.find('[data-testid="account-help-panel"]').exists()).toBe(false);
    booking.unmount();
  });

  it('FH-04: the block shows the form to the owner of any open case with a customer, or the exact reason it cannot be used', async () => {
    const perms = ['support:read_all', 'support:resolve', 'booking:read_all', 'booking:draft_assist'];
    let wrapper = await mountPage({}, perms);
    expect(wrapper.find('[data-testid="assisted-draft-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="assisted-draft-unavailable"]').exists()).toBe(false);
    // The topic the customer picked names the case, never "Trường hợp khác".
    expect(wrapper.get('h1').text()).toBe('Đặt dịch vụ');
    expect(wrapper.text()).not.toContain('Trường hợp khác');
    // The D3 block stays its own thing and is not shown for this case type.
    expect(wrapper.find('#case-refund').exists()).toBe(false);
    wrapper.unmount();

    for (const [over, permissions, words] of [
      [{}, ['support:read_all', 'support:resolve'], 'thiếu quyền: Soạn đơn hộ khách (booking:draft_assist), Xem yêu cầu đặt lịch (booking:read_all). Cần Admin cấp quyền.'],
      [{ assignedManagerId: 'sm-b' }, perms, 'Quản lý khác đang phụ trách'],
      [{ assignedManagerId: null, status: 'open' }, perms, 'Bấm "Nhận phụ trách" trước'],
      [{ status: 'resolved' }, perms, 'Yêu cầu đã đóng'],
    ] as const) {
      wrapper = await mountPage(over, [...permissions]);
      expect(wrapper.find('[data-testid="assisted-draft-panel"]').exists()).toBe(false);
      expect(wrapper.get('#case-draft').text()).toContain(words);
      // The button at the top stays, with the same reason beside it.
      expect(wrapper.get('[data-testid="draft-assist-open"]').attributes('disabled')).toBeDefined();
      expect(wrapper.get('[data-testid="draft-assist-reason"]').text()).toContain(words);
      wrapper.unmount();
    }
    // PO 27/12/2026: any topic, with or without an order.
    for (const over of [{ category: 'app_issue' }, { scope: 'ORDER', category: null }]) {
      wrapper = await mountPage(over, perms);
      expect(wrapper.find('[data-testid="assisted-draft-panel"]').exists()).toBe(true);
      const button = wrapper.get('[data-testid="draft-assist-open"]');
      expect(button.text()).toBe('Soạn đơn hộ khách');
      expect(button.attributes('disabled')).toBeUndefined();
      await button.trigger('click');
      expect(document.activeElement?.id).toBe('case-draft');
      wrapper.unmount();
    }
    // No customer chat to send it to: nothing to say.
    for (const over of [{ scope: 'HISTORICAL_APPEAL', category: null }, { scope: 'ORDER', category: null, caseType: 'technician_delay' }, { customerId: null }]) {
      wrapper = await mountPage(over, perms);
      expect(wrapper.find('#case-draft').exists()).toBe(false);
      expect(wrapper.find('[data-testid="draft-assist"]').exists()).toBe(false);
      wrapper.unmount();
    }
  });
});
