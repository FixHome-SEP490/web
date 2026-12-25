import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// The optional guarantee in the booking wizard: never the default, never in the way, never booked by itself.
const m = vi.hoisted(() => ({
  policy: vi.fn(), topUp: vi.fn(), createBooking: vi.fn(), push: vi.fn(), currentDraft: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(),
}));
vi.mock('../src/api/booking-guarantee.api', () => ({ bookingGuaranteeApi: { policy: m.policy } }));
vi.mock('../src/api/customer-wallet.api', () => ({ customerWalletApi: { topUp: m.topUp } }));
vi.mock('../src/api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: async () => ({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' }) } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { createBooking: m.createBooking } }));
const service = { id: 'svc-1', name: 'Vệ sinh máy lạnh', pricingMode: 'fixed_price', fixedPrice: 200000, basePrice: 200000, isActive: true };
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getCategories: async () => [{ id: 'c1', name: 'Điện lạnh', code: 'dl', services: [service] }], getService: async () => service } }));
vi.mock('../src/api/catalog-pricing.api', () => ({ catalogPricingApi: { getPreview: async () => { throw { response: { status: 404 } }; } }, isCatalogV2PricingUnavailableError: () => true }));
vi.mock('../src/api/profile.api', () => ({ profileApi: { getAddresses: async () => [{ id: 'a1', label: 'Nhà', line1: '1 Lê Lợi', district: 'Quận 1', province: 'HCM', isDefault: true }] } }));
vi.mock('../src/api/visit-groups.api', () => ({ VISIT_DEVICE_LIMIT: 5, visitGroupsApi: { contact: async () => ({ enabled: false, deviceLimit: 3, hotline: null }) } }));
vi.mock('../src/api/booking-drafts.api', () => ({ bookingDraftsApi: { current: m.currentDraft, save: m.saveDraft, discard: vi.fn(), submit: m.submitDraft } }));
vi.mock('../src/stores/auth.store', () => ({ useAuthStore: () => ({ user: { id: 'customer-1' } }) }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: m.push, back: vi.fn(), replace: vi.fn(), go: vi.fn() }), useRoute: () => ({ query: {}, meta: {} }) }));
import Wizard from '../src/pages/customer/NewBookingWizardPage.vue';

enableAutoUnmount(afterEach);
const offered = (extra: Record<string, unknown> = {}) => ({ offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 200000, shortfallVnd: 0, minTopUpVnd: 0, ...extra });
const id = (name: string) => `[data-testid="${name}"]`;
const refusal = (code: string, details: Record<string, unknown> = {}) => ({ response: { status: 409, data: { error: { code, message: 'x', details } } } });
const tab = () => ({ closed: false, opener: {} as unknown, location: { href: '' }, close: vi.fn() });

async function toReview() {
  const w = mount(Wizard, { attachTo: document.body, global: { stubs: { RouterLink: true, 'router-link': true, teleport: true } } });
  await flushPromises();
  await w.get(id('booking-service-card')).trigger('click');
  await w.get(id('step1-next')).trigger('click');
  await flushPromises();
  await w.get(id('mode-urgent')).trigger('click');
  await w.get(id('step2-next')).trigger('click');
  await flushPromises();
  return w;
}
const submit = async (w: Awaited<ReturnType<typeof toReview>>) => { await w.get(id('booking-submit')).trigger('click'); await flushPromises(); };

beforeEach(() => {
  setActivePinia(createPinia());
  Object.values(m).forEach((fn) => fn.mockReset());
  m.createBooking.mockResolvedValue({ id: 'b1' });
  m.currentDraft.mockResolvedValue(null);
  // No draft kept: a booking goes straight to POST /bookings.
  m.saveDraft.mockRejectedValue(new Error('off'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('booking wizard · optional guarantee', () => {
  it('says a failed read with a retry, holds nothing and still books; a retry brings both choices back', async () => {
    m.policy.mockRejectedValue(new Error('offline'));
    const w = await toReview();
    expect(w.find(id('booking-guarantee')).exists()).toBe(false);
    expect(w.get(id('guarantee-load-error')).text()).toContain('chưa có khoản tiền nào bị giữ');
    expect(w.get(id('booking-submit')).attributes('disabled')).toBeUndefined();
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 0, shortfallVnd: 50000 }));
    await w.get(id('guarantee-retry')).trigger('click');
    await flushPromises();
    expect(w.find(id('guarantee-load-error')).exists()).toBe(false);
    expect(w.get(id('booking-guarantee')).text()).toContain('Đặt lịch không cần đảm bảo');
    expect(w.find(id('guarantee-hold')).exists()).toBe(true);
    // An empty wallet still books without the guarantee.
    await submit(w);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('books without the choice when it could not be read', async () => {
    m.policy.mockRejectedValue(new Error('offline'));
    const w = await toReview();
    await submit(w);
    expect(m.createBooking).toHaveBeenCalledTimes(1);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('books as before when the policy is off', async () => {
    m.policy.mockResolvedValue({ ...offered(), offered: false });
    const w = await toReview();
    expect(w.find(id('guarantee-load-error')).exists()).toBe(false);
    expect(w.find(id('booking-guarantee')).exists()).toBe(false);
    expect(w.find(id('guarantee-notice')).exists()).toBe(false);
    await submit(w);
    expect(m.createBooking).toHaveBeenCalledTimes(1);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('defaults to no guarantee and never says "rủi ro" to the customer', async () => {
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 0, shortfallVnd: 50000, invitedContact: true }));
    const w = await toReview();
    expect((w.get(id('guarantee-none')).element as HTMLInputElement).checked).toBe(true);
    expect(w.text().toLowerCase()).not.toContain('rủi ro');
    expect(w.get(id('booking-contact-note')).text()).toBe('Kỹ thuật viên được mời có thể gọi hoặc nhắn tin để xác nhận lịch với bạn.');
    await submit(w);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('shows balance, hold and what is left, then sends one consent even on a double click', async () => {
    m.policy.mockResolvedValue(offered());
    let answer!: (value: unknown) => void;
    m.createBooking.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    expect(w.get(id('guarantee-amounts')).text().replace(/\s/g, ' ')).toMatch(/200\.000 ?₫.*50\.000 ?₫.*150\.000 ?₫/);
    const button = w.get(id('booking-submit')).element as HTMLButtonElement;
    button.click();
    button.click();
    await flushPromises();
    expect(m.createBooking).toHaveBeenCalledTimes(1);
    expect(m.createBooking.mock.calls[0][0].guaranteeConsent).toEqual({ policyVersion: 'G1' });
    answer({ id: 'b1' });
    await flushPromises();
  });

  it('tops up in a new tab, keeps the form, reads the balance on return and never books by itself', async () => {
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 20000, shortfallVnd: 30000, minTopUpVnd: 10000 }));
    m.topUp.mockResolvedValue('https://sandbox.vnpay.test/pay');
    const opened = tab();
    vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window);
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    expect(w.get(id('booking-submit')).attributes('disabled')).toBeDefined();
    await w.get(id('guarantee-topup')).trigger('click');
    await flushPromises();
    expect(m.topUp).toHaveBeenCalledWith(30000);
    expect(opened.location.href).toBe('https://sandbox.vnpay.test/pay');
    expect(w.find(id('booking-guarantee')).exists()).toBe(true);
    // Money not there yet: said plainly, the choice is kept.
    await w.get(id('guarantee-recheck')).trigger('click');
    await flushPromises();
    expect(w.get(id('guarantee-notice')).text()).toContain('Ví chưa nhận được tiền nạp');
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 50000 }));
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(w.get(id('booking-submit')).attributes('disabled')).toBeUndefined();
    expect(m.createBooking).not.toHaveBeenCalled();
    await submit(w);
    expect(m.createBooking.mock.calls[0][0].guaranteeConsent).toEqual({ policyVersion: 'G1' });
  });

  it('offers a link when the tab is blocked, a retry when VNPay fails, and going on without', async () => {
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 0, shortfallVnd: 50000 }));
    vi.spyOn(window, 'open').mockReturnValue(null);
    m.topUp.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('https://sandbox.vnpay.test/pay');
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    await w.get(id('guarantee-topup')).trigger('click');
    await flushPromises();
    expect(w.find(id('guarantee-topup-error')).exists()).toBe(true);
    await w.get(id('guarantee-topup')).trigger('click');
    await flushPromises();
    expect(w.get(id('guarantee-topup-link')).attributes('href')).toBe('https://sandbox.vnpay.test/pay');
    await w.get(id('guarantee-skip')).trigger('click');
    await submit(w);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('a changed amount is chosen again; a withdrawn offer books without it on the next press', async () => {
    m.policy.mockResolvedValue(offered());
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    m.createBooking.mockRejectedValueOnce(refusal('GUARANTEE_POLICY_CHANGED', { policy: offered({ policyVersion: 'G2', amountVnd: 60000 }) }));
    await submit(w);
    expect((w.get(id('guarantee-none')).element as HTMLInputElement).checked).toBe(true);
    expect(w.get(id('booking-guarantee')).text().replace(/\s/g, ' ')).toContain('60.000 ₫');
    await w.get(id('guarantee-hold')).setValue(true);
    m.createBooking.mockRejectedValueOnce(refusal('GUARANTEE_INSUFFICIENT_BALANCE', { requiredVnd: 60000, availableVnd: 10000, shortfallVnd: 50000 }));
    await submit(w);
    expect(m.createBooking.mock.calls[1][0].guaranteeConsent).toEqual({ policyVersion: 'G2' });
    expect(w.find(id('guarantee-topup')).exists()).toBe(true);
    await w.get(id('guarantee-skip')).trigger('click');
    m.createBooking.mockRejectedValueOnce(refusal('GUARANTEE_NOT_OFFERED'));
    await submit(w);
    expect(w.find(id('booking-guarantee')).exists()).toBe(false);
    await submit(w);
    expect(m.createBooking).toHaveBeenCalledTimes(4);
    expect(m.createBooking.mock.calls[3][0]).not.toHaveProperty('guaranteeConsent');
  });

  it('says a technician may call only when the server turned that on, guarantee offered or not', async () => {
    m.policy.mockResolvedValue({ ...offered(), offered: false, invitedContact: true });
    expect((await toReview()).find(id('booking-contact-note')).exists()).toBe(true);
    for (const policy of [offered(), { ...offered(), offered: false }]) {
      m.policy.mockResolvedValue(policy);
      expect((await toReview()).find(id('booking-contact-note')).exists()).toBe(false);
    }
  });

  it('a chosen guarantee that is no longer offered is said, not dropped in silence', async () => {
    m.policy.mockResolvedValue(offered({ availableBalanceVnd: 0, shortfallVnd: 50000 }));
    m.topUp.mockResolvedValue('https://sandbox.vnpay.test/pay');
    vi.spyOn(window, 'open').mockReturnValue(tab() as unknown as Window);
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    await w.get(id('guarantee-topup')).trigger('click');
    await flushPromises();
    m.policy.mockResolvedValue({ ...offered(), offered: false });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(w.find(id('booking-guarantee')).exists()).toBe(false);
    expect(w.text()).toContain('Khoản đảm bảo hiện không áp dụng. Bạn vẫn đặt lịch bình thường, tiền đã nạp vẫn ở trong ví.');
    await submit(w);
    expect(m.createBooking.mock.calls[0][0]).not.toHaveProperty('guaranteeConsent');
  });

  it.each([
    ['an unverified phone', { response: { status: 403, data: { error: { code: 'PHONE_NOT_VERIFIED', message: 'x' } } } }, false],
    ['too many waiting visits', refusal('PENDING_VISIT_LIMIT_REACHED'), true],
  ])('after %s the next request carries the choice on screen, not the refused one', async (_name, error, limited) => {
    m.policy.mockResolvedValue(offered());
    m.saveDraft.mockResolvedValue({ id: 'd1', version: 1, expiresAt: '2030-01-01T00:00:00.000Z', snapshot: {} });
    m.submitDraft.mockRejectedValueOnce(error).mockResolvedValue({ kind: 'booking', bookingId: 'b1', visitGroupId: null });
    const w = await toReview();
    await w.get(id('booking-draft-save')).trigger('click');
    await flushPromises();
    await w.get(id('guarantee-hold')).setValue(true);
    await submit(w);
    expect(m.submitDraft.mock.calls[0][1].request.data.guaranteeConsent).toEqual({ policyVersion: 'G1' });
    if (limited) {
      await w.findAll('button').find((b) => b.text() === 'Để sau')!.trigger('click');
      await flushPromises();
    }
    await w.get(id('guarantee-none')).setValue(true);
    await submit(w);
    expect(m.submitDraft).toHaveBeenCalledTimes(2);
    expect(m.submitDraft.mock.calls[1][1].request.data).not.toHaveProperty('guaranteeConsent');
    expect(m.createBooking).not.toHaveBeenCalled();
  });

  it('a gateway error while the guarantee is offered freezes the choice; without the offer it reads as before', async () => {
    const timeout = { response: { status: 504, data: {} } };
    m.policy.mockResolvedValue(offered());
    m.createBooking.mockRejectedValue(timeout);
    const w = await toReview();
    await w.get(id('guarantee-hold')).setValue(true);
    await submit(w);
    expect(w.get(id('booking-submit')).attributes('disabled')).toBeDefined();
    expect(w.get(id('guarantee-none')).element.closest('fieldset')!.disabled).toBe(true);
    await submit(w);
    expect(m.createBooking).toHaveBeenCalledTimes(1);
    w.unmount();
    m.createBooking.mockClear();
    m.policy.mockResolvedValue({ ...offered(), offered: false });
    const old = await toReview();
    await submit(old);
    expect(old.get(id('booking-submit')).attributes('disabled')).toBeUndefined();
    await submit(old);
    expect(m.createBooking).toHaveBeenCalledTimes(2);
  });

  it('opens the short explanation and Escape closes it', async () => {
    m.policy.mockResolvedValue(offered());
    const w = await toReview();
    await w.get(id('guarantee-help-open')).trigger('click');
    await flushPromises();
    await w.get(id('guarantee-help')).trigger('keydown', { key: 'Escape' });
    expect(w.find(id('guarantee-help')).exists()).toBe(false);
  });
});
