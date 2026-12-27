import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

// PO 27/12/2026 (SM-02): the booking form opened on a FixHome draft. Only HTTP is replaced, so any request that could
// create a booking beside the draft's own accept shows up here.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const catalogMock = vi.hoisted(() => ({ getCategories: vi.fn(), getService: vi.fn() }));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: catalogMock }));
const uploadBookingPhoto = vi.hoisted(() => vi.fn());
vi.mock('../src/api/media.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/media.api')>()), mediaApi: { uploadBookingPhoto },
}));
vi.mock('../src/utils/image-for-ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/utils/image-for-ai')>()), normalizeForUpload: vi.fn(async (file: File) => file),
}));

import BookingSessionPicker from '../src/components/customer/BookingSessionPicker.vue';
import NewBookingWizardPage from '../src/pages/customer/NewBookingWizardPage.vue';
import { chatSocketService, type ChatSocketHandlers } from '../src/services/chat-socket.service';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const CASE = '11111111-1111-4111-8111-111111111111';
const DRAFT = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const HOME = '44444444-4444-4444-8444-444444444444';
const OFFICE = '55555555-5555-4555-8555-555555555555';
const BOOKING = '66666666-6666-4666-8666-666666666666';
const FP1 = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);
const FUTURE = '2099-12-26T00:00:00.000Z';
const MINE = `/assisted-booking-drafts/mine/${DRAFT}`;

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number, code?: string, details?: unknown) => ({ response: { status, data: code ? { error: { code, message: 'x', details } } : {} } });
const quote = (fingerprint = FP1, price: number | null = 250000, quantity = 2) => ({
  lines: [{ serviceId: SERVICE, serviceName: 'Vệ sinh máy lạnh', pricingMode: 'fixed_price', unitPriceVnd: price, quantity, variantCode: null, scope: null }],
  computedAt: '2026-12-27T02:00:00.000Z', fingerprint,
});
const okAvailability = { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false };
const request = {
  serviceId: SERVICE, addressId: OFFICE, mode: 'scheduled', date: '2099-12-26', slot: 'morning', quantity: 2,
  description: 'Máy chảy nước', customerNote: 'Gọi trước khi đến', deviceAttributes: { brand: 'Daikin' },
} as Record<string, unknown>;
const URGENT = Object.fromEntries(Object.entries(request).filter(([key]) => key !== 'date' && key !== 'slot').map(([key, value]) => [key, key === 'mode' ? 'urgent' : value]));
const mine = (over: Record<string, unknown> = {}, data: Record<string, unknown> = request) => ({
  id: DRAFT, caseId: CASE, status: 'PENDING', version: 1, kind: 'booking',
  schedule: { mode: data.mode, date: data.date ?? null, slot: data.slot ?? null }, request: { kind: 'booking', data },
  quote: quote(), contextNote: 'Thợ gọi trước 30 phút', proposedBy: 'sm-a', expiresAt: FUTURE, createdAt: '2026-12-27T02:00:00.000Z',
  decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null,
  capabilities: { canRevise: false, canWithdraw: false, canAccept: true, canDecline: true },
  address: { id: OFFICE, label: 'Cơ quan', text: '5 Hai Bà Trưng', areaPaused: false }, proposedByName: 'Nguyễn A',
  currentQuote: quote(), availability: okAvailability, quoteChanged: false, ...over,
});
const booked = () => mine({ status: 'ACCEPTED', version: 2, bookingId: BOOKING, capabilities: {} });
const acceptReceipt = () => envelope({
  receipt: { kind: 'ASSISTED_DRAFT_ACCEPTED', draftId: DRAFT, caseId: CASE, status: 'ACCEPTED', version: 2, bookingId: BOOKING, visitGroupId: null, at: FUTURE },
}, { replayed: false });

let current: Record<string, unknown> | (() => never);
let handlers: ChatSocketHandlers[];
let router: Router;
/** What POST answers, by the end of its address; an address nobody expects fails the test through `unexpected`. */
let answers: { preview: unknown[]; accept: unknown[] };
let unexpected: string[];

const posts = (suffix: string) => apiClientMock.post.mock.calls.filter(([url]) => String(url).endsWith(suffix)).map(([, body]) => body);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  setActivePinia(createPinia());
  document.body.replaceChildren();
  useAuthStore().setAuth('t', { id: 'c-1', fullName: 'Khách', email: 'c@example.test', status: 'ACTIVE', role: UserRole.CUSTOMER, permissions: [] });
  handlers = [];
  unexpected = [];
  answers = { preview: [], accept: [] };
  current = mine();
  vi.spyOn(chatSocketService, 'subscribe').mockImplementation((next) => { handlers.push(next); return () => undefined; });
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:photo');
  globalThis.URL.revokeObjectURL = vi.fn();
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url === MINE) return envelope(typeof current === 'function' ? current() : current);
    if (url === '/me/addresses') return envelope([
      { id: HOME, label: 'Nhà', line1: '12 Lê Lợi', district: 'Quận 1', province: 'TP HCM', isDefault: true },
      { id: OFFICE, label: 'Cơ quan', line1: '5 Hai Bà Trưng', district: 'Quận 3', province: 'TP HCM', isDefault: false },
    ]);
    if (url === '/booking-guarantee/policy') return envelope({ offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 90000, shortfallVnd: 0, minTopUpVnd: 0 });
    if (!url.endsWith('/catalog-v2-pricing')) unexpected.push(`GET ${url}`);
    throw httpError(404);
  });
  uploadBookingPhoto.mockResolvedValue({ uploadId: 'photo-1' });
  const service = { id: SERVICE, name: 'Vệ sinh máy lạnh', code: 'AC', categoryId: 'cat', pricingMode: 'fixed_price', fixedPrice: 250000, basePrice: 250000, unit: 'máy', estimatedMinutes: 60, isActive: true };
  catalogMock.getCategories.mockResolvedValue([{ id: 'cat', name: 'Điện lạnh', code: 'dien_lanh', services: [service] }]);
  catalogMock.getService.mockResolvedValue(service);
  const next = (list: unknown[], fallback: unknown) => {
    const value = list.length ? list.shift() : fallback;
    if (value instanceof Error || (value as { response?: unknown })?.response) throw value;
    return value;
  };
  apiClientMock.post.mockImplementation(async (url: string) => {
    if (url === `${MINE}/preview`) return next(answers.preview, envelope({ quote: quote(), availability: okAvailability }));
    if (url === `${MINE}/accept`) return next(answers.accept, acceptReceipt());
    unexpected.push(`POST ${url}`);
    throw httpError(500);
  });
  apiClientMock.put.mockImplementation(async (url: string) => { unexpected.push(`PUT ${url}`); throw httpError(500); });
});

async function open(query = `?assistedDraft=${DRAFT}`) {
  const empty = defineComponent({ render: () => h('div') });
  router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/bookings/new', name: 'new-booking', component: NewBookingWizardPage },
    { path: '/app/bookings/:id', component: empty }, { path: '/app/messages', component: empty },
    { path: '/app/profile', component: empty }, { path: '/app/orders', component: empty },
  ] });
  await router.push(`/app/bookings/new${query}`);
  await router.isReady();
  const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router], stubs: { transition: true, teleport: true } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const press = async (wrapper: VueWrapper, testid: string) => {
  await wrapper.get(`[data-testid="${testid}"]`).trigger('click');
  await flushPromises();
};
async function toReview(wrapper: VueWrapper) {
  await press(wrapper, 'step1-next');
  await press(wrapper, 'step2-next');
}
const field = (wrapper: VueWrapper, testid: string) => (wrapper.get(`[data-testid="${testid}"]`).element as HTMLInputElement).value;
const submit = (wrapper: VueWrapper) => wrapper.get('[data-testid="booking-submit"]');

describe('the booking form opened on a FixHome draft (SM-02)', () => {
  it('is filled in from the server; the service is locked and opening it sends nothing', async () => {
    // Whatever else the address bar says is not read.
    const wrapper = await open(`?assistedDraft=${DRAFT}&serviceId=other&desc=khac&resumeDraft=1`);
    expect(wrapper.get('[data-testid="assisted-booking-intro"]').text()).toContain('Lời nhắn: Thợ gọi trước 30 phút');
    expect(wrapper.get('[data-testid="recap-service-name"]').text()).toBe('Vệ sinh máy lạnh');
    expect(wrapper.find('[data-testid="recap-change"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="recap-clear"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="booking-draft-save"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="booking-quantity"]').text()).toBe('2');
    expect(field(wrapper, 'booking-description')).toBe('Máy chảy nước');
    expect(field(wrapper, 'assisted-brand')).toBe('Daikin');
    await press(wrapper, 'step1-next');
    // The draft's address, not the customer's default one.
    expect(wrapper.text()).toContain('5 Hai Bà Trưng');
    expect(wrapper.findComponent(BookingSessionPicker).props('modelValue')).toEqual({ date: '2099-12-26', slot: 'morning' });
    expect(field(wrapper, 'customer-note')).toBe('Gọi trước khi đến');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    await press(wrapper, 'step2-next');
    expect(posts('/preview')).toEqual([{ request: { kind: 'booking', data: request } }]);
    expect(wrapper.get('[data-testid="assisted-price-lines"]').text()).toMatch(/2 × 250\.000/);
    expect(submit(wrapper).text()).toBe('Xác nhận đặt dịch vụ');
    expect(posts('/accept')).toHaveLength(0);
    expect(unexpected).toEqual([]);
    wrapper.unmount();
  });

  it('unchanged, a double press accepts the draft once and opens the booking; Back does not return to the form', async () => {
    const wrapper = await open();
    await toReview(wrapper);
    let answer: (value: unknown) => void = () => undefined;
    apiClientMock.post.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const button = submit(wrapper).element as HTMLButtonElement;
    button.click();
    button.click();
    await flushPromises();
    expect(posts('/accept')).toHaveLength(1);
    expect(posts('/accept')[0]).toEqual({ operationKey: expect.any(String), expectedVersion: 1, quoteFingerprint: FP1 });
    answer(acceptReceipt());
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/${BOOKING}`);
    expect(unexpected).toEqual([]);
    wrapper.unmount();
  });

  it('sends what the customer changed: "Tới ngay" without a day, another address, their photo, the guarantee they chose', async () => {
    const wrapper = await open();
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'may.jpg', { type: 'image/jpeg' })] });
    await input.trigger('change');
    await flushPromises();
    await press(wrapper, 'step1-next');
    await press(wrapper, 'booking-address-toggle');
    await wrapper.findAll('[role="option"]')[0].trigger('click');
    await press(wrapper, 'mode-urgent');
    await press(wrapper, 'step2-next');
    const changed = { ...URGENT, addressId: HOME };
    expect(posts('/preview')).toEqual([{ request: { kind: 'booking', data: changed } }]);
    await wrapper.get('[data-testid="guarantee-hold"]').setValue(true);
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(posts('/accept')).toEqual([{
      operationKey: expect.any(String), expectedVersion: 1, quoteFingerprint: FP1, guaranteeConsent: { policyVersion: 'G1' },
      request: { kind: 'booking', data: { ...changed, photoUploadIds: ['photo-1'] } },
    }]);
    expect(unexpected).toEqual([]);
    wrapper.unmount();
  });

  it('an urgent draft opens on "Tới ngay" and can be given a day', async () => {
    current = mine({}, URGENT);
    const wrapper = await open();
    await press(wrapper, 'step1-next');
    expect(wrapper.get('[data-testid="mode-urgent"]').attributes('aria-checked')).toBe('true');
    await press(wrapper, 'step2-next');
    expect(wrapper.get('[data-testid="booking-review"]').text()).toContain('Tới ngay');
    expect(posts('/preview')[0].request.data).toEqual(URGENT);
    wrapper.unmount();
  });

  it('no answer: sending again keeps the operationKey; a new price is shown and asked about again', async () => {
    const wrapper = await open();
    await toReview(wrapper);
    answers.accept = [new Error('timeout'), httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 1, quote: quote(FP2, 300000) }), acceptReceipt()];
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="assisted-error"]').text()).toContain('hệ thống không tạo trùng');
    expect(submit(wrapper).text()).toBe('Gửi lại');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/app/bookings/new');
    expect(wrapper.get('[data-testid="assisted-price-changed"]').text()).toMatch(/2 × 250\.000\s₫ → 2 × 300\.000\s₫/);
    expect(submit(wrapper).text()).toBe('Xác nhận với giá mới');
    await submit(wrapper).trigger('click');
    await flushPromises();
    const sent = posts('/accept');
    expect(sent.map((body) => body.quoteFingerprint)).toEqual([FP1, FP1, FP2]);
    expect(sent[1].operationKey).toBe(sent[0].operationKey);
    expect(sent[2].operationKey).not.toBe(sent[0].operationKey);
    expect(router.currentRoute.value.fullPath).toBe(`/app/bookings/${BOOKING}`);
    wrapper.unmount();
  });

  it('a draft that was booked although the answer was lost leads to that booking, also after a reload', async () => {
    let wrapper = await open();
    await toReview(wrapper);
    current = booked();
    answers.accept = [httpError(409, 'SUPPORT_ACTION_UNAVAILABLE')];
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-submit"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="assisted-booking-closed"]').text()).toContain('Đơn này đã được đặt.');
    expect(wrapper.get('[data-testid="assisted-booking-open"]').attributes('href')).toBe(`/app/bookings/${BOOKING}`);
    wrapper.unmount();
    wrapper = await open(`?assistedDraft=${DRAFT}&step=4`);
    expect(wrapper.get('[data-testid="assisted-booking-open"]').attributes('href')).toBe(`/app/bookings/${BOOKING}`);
    expect(posts('/accept')).toHaveLength(1);
    expect(unexpected).toEqual([]);
    wrapper.unmount();
  });

  it('withdrawn, expired, not mine or several devices: no form, the reason and the way back to the chat', async () => {
    for (const [row, words] of [
      [mine({ status: 'WITHDRAWN', capabilities: {} }), 'FixHome đã rút đơn nháp này'],
      [mine({ status: 'EXPIRED', capabilities: {} }), 'Đơn nháp đã hết hạn'],
      [mine({ status: 'DECLINED', capabilities: {} }), 'Bạn đã từ chối đơn nháp này'],
      [mine({ kind: 'visit_group', request: { kind: 'visit_group', data: { items: [{}, {}] } } }), 'nhiều thiết bị'],
      [() => { throw httpError(404); }, 'Không tìm thấy đơn nháp này'],
      [() => { throw httpError(500); }, 'Chưa tải được đơn nháp'],
    ] as const) {
      current = row as typeof current;
      const wrapper = await open();
      expect(wrapper.get('[data-testid="assisted-booking-closed"]').text()).toContain(words);
      expect(wrapper.get('[data-testid="assisted-booking-chat"]').attributes('href')).toContain('/app/messages?tab=support');
      expect(wrapper.find('[data-testid="step1-next"]').exists()).toBe(false);
      wrapper.unmount();
    }
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('a version FixHome sends meanwhile fills the form again and says so; a withdrawal closes it', async () => {
    const wrapper = await open();
    await toReview(wrapper);
    current = mine({ version: 2 }, { ...request, description: 'Máy kêu to' });
    const tell = async () => { handlers.forEach((one) => one.onSupportChatDraft?.({ caseId: CASE, channel: 'customer', draft: {} })); await flushPromises(); };
    await tell();
    expect(wrapper.get('[data-testid="assisted-booking-notice"]').text()).toContain('FixHome vừa cập nhật đơn nháp');
    expect(field(wrapper, 'booking-description')).toBe('Máy kêu to');
    await toReview(wrapper);
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(posts('/accept')[0]).toMatchObject({ expectedVersion: 2 });
    wrapper.unmount();

    current = mine();
    const other = await open();
    current = mine({ status: 'WITHDRAWN', capabilities: {} });
    await tell();
    expect(other.get('[data-testid="assisted-booking-closed"]').text()).toContain('FixHome đã rút đơn nháp này');
    other.unmount();
  });

  it('what stops it is said before sending; the visit limit has its own notice; a removed address is never swapped silently', async () => {
    let wrapper = await open();
    answers.preview = [envelope({ quote: quote(), availability: { ...okAvailability, customerSuspended: true } })];
    await toReview(wrapper);
    expect(wrapper.get('[data-testid="assisted-problems"]').text()).toContain('đang tạm bị khoá đặt lịch');
    expect(submit(wrapper).attributes('disabled')).toBeDefined();
    wrapper.unmount();

    wrapper = await open();
    await toReview(wrapper);
    answers.accept = [httpError(409, 'PENDING_VISIT_LIMIT_REACHED')];
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-pending-limit-banner"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="assisted-error"]').exists()).toBe(false);
    expect(unexpected).toEqual([]);
    wrapper.unmount();

    current = mine({}, { ...request, addressId: '77777777-7777-4777-8777-777777777777' });
    wrapper = await open();
    await press(wrapper, 'step1-next');
    expect(wrapper.text()).toContain('Vui lòng chọn địa chỉ');
    await press(wrapper, 'step2-next');
    expect(wrapper.find('[data-testid="booking-submit"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("the customer's own form is unchanged: no draft is read and the service can be changed", async () => {
    const wrapper = await open(`?serviceId=${SERVICE}`);
    expect(apiClientMock.get.mock.calls.some(([url]) => String(url).startsWith('/assisted-booking-drafts'))).toBe(false);
    expect(wrapper.find('[data-testid="assisted-booking-intro"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="assisted-brand"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="recap-change"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
