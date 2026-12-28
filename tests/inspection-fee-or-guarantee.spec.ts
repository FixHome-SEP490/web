import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// FH-P02: the customer books alone. A chosen guarantee replaces the inspection fee, exactly as on a FixHome draft.
const m = vi.hoisted(() => ({
  fee: vi.fn(), createVisit: vi.fn(), policy: vi.fn(), topUp: vi.fn(), createBooking: vi.fn(), push: vi.fn(), currentDraft: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(),
}));
vi.mock('../src/api/booking-guarantee.api', () => ({ bookingGuaranteeApi: { policy: m.policy } }));
vi.mock('../src/api/customer-wallet.api', () => ({ customerWalletApi: { topUp: m.topUp } }));
vi.mock('../src/api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: m.fee } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { createBooking: m.createBooking } }));
const service = { id: 'svc-1', name: 'Vệ sinh máy lạnh', pricingMode: 'inspection_required', fixedPrice: null, basePrice: null, isActive: true };
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getCategories: async () => [{ id: 'c1', name: 'Điện lạnh', code: 'dl', services: [service] }], getService: async () => service } }));
vi.mock('../src/api/catalog-pricing.api', () => ({ catalogPricingApi: { getPreview: async () => { throw { response: { status: 404 } }; } }, isCatalogV2PricingUnavailableError: () => true }));
vi.mock('../src/api/profile.api', () => ({ profileApi: { getAddresses: async () => [{ id: 'a1', label: 'Nhà', line1: '1 Lê Lợi', district: 'Quận 1', province: 'HCM', isDefault: true }] } }));
vi.mock('../src/api/visit-groups.api', () => ({ VISIT_DEVICE_LIMIT: 5, visitGroupsApi: { contact: async () => ({ enabled: true, deviceLimit: 3, hotline: null }), create: m.createVisit } }));
vi.mock('../src/api/booking-drafts.api', () => ({ bookingDraftsApi: { current: m.currentDraft, save: m.saveDraft, discard: vi.fn(), submit: m.submitDraft } }));
vi.mock('../src/stores/auth.store', () => ({ useAuthStore: () => ({ user: { id: 'customer-1' } }) }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: m.push, back: vi.fn(), replace: vi.fn(), go: vi.fn() }), useRoute: () => ({ query: {}, meta: {} }) }));
import Wizard from '../src/pages/customer/NewBookingWizardPage.vue';

enableAutoUnmount(afterEach);
const offered = (extra: Record<string, unknown> = {}) => ({ offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 200000, shortfallVnd: 0, minTopUpVnd: 0, ...extra });
const id = (name: string) => `[data-testid="${name}"]`;
const FEE = { enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' };

async function toReview(devices = 1) {
  const w = mount(Wizard, { attachTo: document.body, global: { stubs: { RouterLink: true, 'router-link': true, teleport: true } } });
  await flushPromises();
  await w.get(id('booking-service-card')).trigger('click');
  if (devices > 1) {
    await w.get(id('visit-opt-in-action')).trigger('click');
    await w.get(id('booking-description')).setValue('Máy phòng khách chảy nước');
    await w.get(id('visit-add-device-step1')).trigger('click');
    await w.get(id('booking-service-card')).trigger('click');
  }
  await w.get(id('booking-description')).setValue('Máy phòng ngủ không mát');
  await w.get(id('step1-next')).trigger('click');
  await flushPromises();
  await w.get(id('mode-urgent')).trigger('click');
  await w.get(id('step2-next')).trigger('click');
  await flushPromises();
  return w;
}
const agree = (w: Awaited<ReturnType<typeof toReview>>) => w.find<HTMLInputElement>(id('inspection-fee-agree'));
const locked = (w: Awaited<ReturnType<typeof toReview>>) => w.get(id('booking-submit')).attributes('disabled') !== undefined;
const choose = async (w: Awaited<ReturnType<typeof toReview>>, which: 'hold' | 'none') => { await w.get(id(`guarantee-${which}`)).setValue(true); await flushPromises(); };
const submit = async (w: Awaited<ReturnType<typeof toReview>>) => { await w.get(id('booking-submit')).trigger('click'); await flushPromises(); };

beforeEach(() => {
  setActivePinia(createPinia());
  Object.values(m).forEach((fn) => fn.mockReset());
  m.createBooking.mockResolvedValue({ id: 'b1' });
  m.createVisit.mockResolvedValue({ id: 'v1' });
  m.fee.mockResolvedValue(FEE);
  m.policy.mockResolvedValue(offered());
  m.currentDraft.mockResolvedValue(null);
  // No draft kept: a booking goes straight to POST /bookings.
  m.saveDraft.mockRejectedValue(new Error('off'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe.each([['one device', 1], ['several devices', 2]] as const)('own booking, %s · fee or guarantee, never both', (_name, devices) => {
  const sent = () => (devices > 1 ? m.createVisit : m.createBooking).mock.calls.map(([body]) => body as Record<string, unknown>);

  it('a chosen guarantee: the fee is neither asked nor sent, and a double click books once', async () => {
    const w = await toReview(devices);
    expect(agree(w).exists()).toBe(true);
    expect(locked(w)).toBe(true);
    await choose(w, 'hold');
    expect(agree(w).exists()).toBe(false);
    expect(locked(w)).toBe(false);
    const button = w.get(id('booking-submit'));
    await Promise.all([button.trigger('click'), button.trigger('click')]);
    await flushPromises();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ guaranteeConsent: { policyVersion: 'G1' } });
    expect(sent()[0]).not.toHaveProperty('inspectionFeeConsent');
  });

  it('the guarantee dropped again: the fee is read anew and the earlier tick no longer counts', async () => {
    const w = await toReview(devices);
    await agree(w).setValue(true);
    expect(locked(w)).toBe(false);
    await choose(w, 'hold');
    m.fee.mockResolvedValue({ ...FEE, amountVnd: 70000, policyVersion: 'IF1-70000' });
    await choose(w, 'none');
    expect(m.fee).toHaveBeenCalledTimes(2);
    expect(w.get(id('inspection-fee-amount')).text()).toContain('70.000');
    expect(agree(w).element.checked).toBe(false);
    expect(locked(w)).toBe(true);
    await agree(w).setValue(true);
    await submit(w);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ inspectionFeeConsent: { policyVersion: 'IF1-70000' } });
    expect(sent()[0]).not.toHaveProperty('guaranteeConsent');
  });

  it('fee off: nothing about it is shown or sent, with or without the guarantee', async () => {
    m.fee.mockResolvedValue({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' });
    const w = await toReview(devices);
    expect(agree(w).exists()).toBe(false);
    await choose(w, 'hold');
    await choose(w, 'none');
    expect(agree(w).exists()).toBe(false);
    await submit(w);
    expect(sent()[0]).not.toHaveProperty('inspectionFeeConsent');
  });
});
