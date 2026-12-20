import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

const {
  uploadBookingPhoto,
  createBooking,
  getService,
  getCategories,
  getAddresses,
  visitContact,
  createVisit,
  createConsultation,
  currentDraft,
  saveDraft,
  discardDraft,
  submitDraft,
  push,
  route,
} = vi.hoisted(() => ({
  uploadBookingPhoto: vi.fn(),
  createBooking: vi.fn(),
  getService: vi.fn(),
  getCategories: vi.fn(),
  getAddresses: vi.fn(),
  visitContact: vi.fn(),
  createVisit: vi.fn(),
  createConsultation: vi.fn(),
  currentDraft: vi.fn(),
  saveDraft: vi.fn(),
  discardDraft: vi.fn(),
  submitDraft: vi.fn(),
  push: vi.fn(),
  route: { query: {} as Record<string, string> },
}));

// Inspection fee is off here; its consent flow has its own spec.
vi.mock('../src/api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: async () => ({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' }) } }));
vi.mock('../src/api/media.api', () => ({
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
  mediaApi: { uploadBookingPhoto },
}));
vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: { createBooking },
}));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getCategories, getService } }));
// P012: the plain form asks the catalog-v2 pricing preview per selected
// service; this finder suite keeps it feature-off so no test reaches a backend.
vi.mock('../src/api/catalog-pricing.api', () => ({
  catalogPricingApi: { getPreview: vi.fn().mockRejectedValue(Object.assign(new Error('not found'), { response: { status: 404 } })) },
  isCatalogV2PricingUnavailableError: (error: unknown) => (error as { response?: { status?: number } } | undefined)?.response?.status === 404,
}));
vi.mock('../src/api/profile.api', () => ({ profileApi: { getAddresses } }));
vi.mock('../src/api/visit-groups.api', () => ({
  VISIT_DEVICE_LIMIT: 5,
  visitGroupsApi: { contact: visitContact, create: createVisit, consultation: createConsultation },
}));
vi.mock('../src/api/booking-drafts.api', () => ({
  bookingDraftsApi: { current: currentDraft, save: saveDraft, discard: discardDraft, submit: submitDraft },
}));
vi.mock('../src/stores/auth.store', () => ({ useAuthStore: () => ({ user: { id: 'customer-1' } }) }));
vi.mock('../src/utils/image-for-ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/image-for-ai')>();
  return { ...actual, normalizeForUpload: vi.fn(async (file: File) => file) };
});
vi.mock('vue-router', () => ({ useRouter: () => ({ push, back: vi.fn(), replace: vi.fn(), go: vi.fn() }), useRoute: () => route }));

import NewBookingWizardPage from '../src/pages/customer/NewBookingWizardPage.vue';
import BookingDeviceDetails from '../src/components/booking/BookingDeviceDetails.vue';
import { catalogPricingApi } from '../src/api/catalog-pricing.api';

const ActionButton = defineComponent({
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () => h('button', {
      ...attrs,
      type: 'button',
      disabled: props.disabled || props.loading,
      onClick: (event: MouseEvent) => emit('click', event),
    }, slots.default?.());
  },
});

const SlotStub = defineComponent({ setup(_, { slots }) { return () => h('span', slots.default?.()); } });
// Renders the amount it was given, so a wrong price (e.g. a fake 0) is visible in the DOM.
const MoneyStub = defineComponent({
  props: { amount: { type: [Number, String], default: null } },
  setup(props) {
    return () => h('span', { 'data-money': String(props.amount ?? '') });
  },
});
const stubs = {
  FhButton: ActionButton,
  FhMoney: MoneyStub,
  FhDatePicker: SlotStub,
  FhTimeScrollPicker: SlotStub,
  RouterLink: true,
  teleport: true,
};

const sampleCategories = [
  {
    id: 'cat-refrig',
    name: 'Điện lạnh',
    code: 'dien_lanh',
    services: [
      {
        id: 'svc-ac-clean',
        name: 'Vệ sinh điều hòa treo tường',
        pricingMode: 'fixed_price',
        fixedPrice: 200000,
        basePrice: 200000,
        unit: 'máy',
        estimatedMinutes: 45,
        description: 'Vệ sinh xịt rửa dàn nóng và dàn lạnh',
      },
      {
        id: 'svc-ac-repair',
        name: 'Sửa chữa điều hòa mất lạnh',
        pricingMode: 'inspection_required',
        fixedPrice: null,
        basePrice: null,
        unit: null,
        estimatedMinutes: 60,
        description: 'Khảo sát và nạp gas nếu cần',
      },
    ],
  },
  {
    id: 'cat-plumb',
    name: 'Điện & Nước',
    code: 'dien_nuoc',
    services: [
      {
        id: 'svc-siphon',
        name: 'Thay siphon lavabo',
        pricingMode: 'fixed_price',
        fixedPrice: 150000,
        basePrice: 150000,
        unit: 'bộ',
        estimatedMinutes: 30,
        description: 'Chống rò rỉ lavabo',
      },
    ],
  },
];

const cardByText = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('[data-testid="booking-service-card"]').find((card) => card.text().includes(text))!;
const detailsButton = (wrapper: ReturnType<typeof mount>, serviceName: string) =>
  wrapper.findAll('[data-testid="booking-service-details"]')
    .find((button) => (button.attributes('aria-label') ?? '').includes(serviceName))!;
const categoryChip = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('[data-testid="booking-category-filter"]').find((chip) => chip.text().includes(text))!;
const textareaValue = (wrapper: ReturnType<typeof mount>) =>
  (wrapper.get('textarea').element as HTMLTextAreaElement).value;

/**
 * A catalogue-V2 air-conditioner service whose price list still asks how the
 * machine is mounted, as the real one does. Returns the undo.
 */
function askAboutTheAirConditioner(): () => void {
  const acV2 = { id: 'svc-ac-v2', code: 'AC-01', name: 'Sửa điều hòa V2', pricingMode: 'inspection_required', fixedPrice: null, basePrice: null, unit: null, estimatedMinutes: 60 };
  getCategories.mockResolvedValue([{ ...sampleCategories[0], services: [...sampleCategories[0].services, acV2] }, ...sampleCategories.slice(1)]);
  vi.mocked(catalogPricingApi.getPreview).mockImplementation(async (serviceId: string) => {
    if (serviceId !== 'svc-ac-v2') throw Object.assign(new Error('not found'), { response: { status: 404 } });
    return {
      serviceId, serviceCode: 'AC-01', status: 'INSPECTION_REQUIRED', bindingReady: false, selectedVariant: null,
      possibleVariants: [], missingAttributes: ['acMounting'], priceRange: null, messageVi: 'Cần khảo sát để báo giá',
    };
  });
  return () => {
    vi.mocked(catalogPricingApi.getPreview).mockReset().mockRejectedValue(Object.assign(new Error('not found'), { response: { status: 404 } }));
  };
}

async function renderWizard(options: { provide?: Record<string, unknown> } = {}) {
  const wrapper = mount(NewBookingWizardPage, { global: { stubs, provide: options.provide } });
  await flushPromises();
  return wrapper;
}

describe('NewBookingWizardPage A+ service finder', () => {
  it('rechecks evening at submit and refuses it when the clock reaches 23:00', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T15:59:00Z'));
    let wrapper: Awaited<ReturnType<typeof renderWizard>> | undefined;
    try {
      wrapper = await renderWizard();
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="step1-next"]').trigger('click');
      await wrapper.get('[data-testid="session-2026-10-12-evening"]').trigger('click');
      await wrapper.get('[data-testid="step2-next"]').trigger('click');
      vi.setSystemTime(new Date('2026-10-12T16:00:00Z'));
      await wrapper.get('[data-testid="booking-submit"]').trigger('click');
      await flushPromises();
      expect(createBooking).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="session-2026-10-12-evening"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="mode-urgent"]').exists()).toBe(true);
    } finally { wrapper?.unmount(); vi.useRealTimers(); }
  });
  it.each([
    ['2026-10-12T11:30:00Z', 'scheduled'],
    ['2026-10-12T16:00:00Z', 'urgent'],
  ])('submits %s with mode %s and never offers 23:00 as a start', async (now, mode) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    let wrapper: Awaited<ReturnType<typeof renderWizard>> | undefined;
    try {
      wrapper = await renderWizard();
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="step1-next"]').trigger('click');
      await flushPromises();
      if (mode === 'scheduled') {
        await wrapper.get('[data-testid="session-2026-10-12-evening"]').trigger('click');
      } else {
        expect(wrapper.find('[data-testid="session-2026-10-12-evening"]').exists()).toBe(false);
        await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
      }
      await wrapper.get('[data-testid="step2-next"]').trigger('click');
      await wrapper.get('[data-testid="booking-submit"]').trigger('click');
      await flushPromises();
      expect(createBooking).toHaveBeenCalledWith(expect.objectContaining(mode === 'scheduled'
        ? { mode: 'scheduled', date: '2026-10-12', slot: 'evening' }
        : { mode: 'urgent' }));
      const payload = createBooking.mock.calls[0][0];
      expect(payload).not.toHaveProperty('preferredStartAt');
      if (mode === 'urgent') expect(payload).not.toHaveProperty('slot');
    } finally { wrapper?.unmount(); vi.useRealTimers(); }
  });
  beforeEach(() => {
    setActivePinia(createPinia());
    createBooking.mockReset().mockResolvedValue({ id: 'booking-id' });
    uploadBookingPhoto.mockReset();
    visitContact.mockReset().mockResolvedValue({ enabled: false, deviceLimit: 3, hotline: null });
    createVisit.mockReset().mockResolvedValue({ id: 'visit-id' });
    createConsultation.mockReset().mockResolvedValue(undefined);
    currentDraft.mockReset().mockResolvedValue(null);
    saveDraft.mockReset().mockImplementation(async (snapshot: unknown, version: number | null) => ({
      id: 'draft-1', version: version === null ? 1 : version + 1,
      expiresAt: '2026-12-05T00:00:00.000Z', snapshot,
    }));
    discardDraft.mockReset().mockResolvedValue({ deleted: true });
    submitDraft.mockReset().mockResolvedValue({ kind: 'booking', bookingId: 'booking-draft-id', visitGroupId: null });
    getService.mockReset();
    getCategories.mockReset().mockResolvedValue(sampleCategories);
    getAddresses.mockReset().mockResolvedValue([{
      id: 'addr-1', label: 'Nhà riêng', line1: '123 Test', district: 'Q1', province: 'TP.HCM', isDefault: true,
    }]);
    route.query = {};
  });

  it('writes no draft until the customer clicks the explicit save action', async () => {
    const wrapper = await renderWizard();
    expect(saveDraft).not.toHaveBeenCalled();
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy lạnh chảy nước');
    expect(saveDraft).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="booking-draft-save"]').trigger('click');
    await flushPromises();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    const [snapshot, expectedVersion] = saveDraft.mock.calls[0]!;
    expect(expectedVersion).toBeNull();
    expect(snapshot).toMatchObject({ kind: 'booking', savedDeviceCount: 0, addressId: 'addr-1', items: [{
      serviceId: 'svc-ac-clean', description: 'Máy lạnh chảy nước',
    }] });
    expect(snapshot).not.toHaveProperty('activeDevice');
    expect(snapshot).not.toHaveProperty('extraDevices');
    expect(JSON.stringify(snapshot)).not.toMatch(/previewUrl|blob:|price|quote|transcript/i);
    wrapper.unmount();
  });

  it('restores one active device from the flat draft and shows its expiry', async () => {
    currentDraft.mockResolvedValue({
      id: 'draft-one', version: 2, expiresAt: '2026-12-05T00:00:00.000Z',
      snapshot: { kind: 'booking', addressId: 'addr-1', mode: 'urgent', quantity: 1, step: 1,
        items: [{ serviceId: 'svc-ac-clean', description: 'Máy lạnh chảy nước' }] },
    });
    getService.mockImplementation(async (id: string) => ({ ...sampleCategories[0].services[0], id, isActive: true }));
    const wrapper = await renderWizard();
    expect(wrapper.get('[data-testid="booking-draft-prompt"]').text()).toContain('05/12/2026');
    await wrapper.get('[data-testid="booking-draft-resume"]').trigger('click');
    await flushPromises();
    expect((wrapper.get('[data-testid="booking-description"]').element as HTMLTextAreaElement).value).toBe('Máy lạnh chảy nước');
    expect(wrapper.find('[data-testid="visit-devices-banner"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="booking-draft-expiry"]').text()).toContain('05/12/2026');
    wrapper.unmount();
  });

  it('restores five visit devices, warns photos need re-upload, and submits once through the draft receipt', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 5, hotline: null });
    currentDraft.mockResolvedValue({
      id: 'draft-five', version: 4, expiresAt: '2026-12-05T00:00:00.000Z',
      snapshot: { kind: 'visit_group', addressId: 'addr-1', mode: 'urgent', savedDeviceCount: 4, step: 1,
        items: Array.from({ length: 5 }, (_, index) => ({
          serviceId: 'svc-ac-clean', description: `Máy ${index + 1}`,
          ...(index === 0 ? { photoUploadIds: ['expired-photo-upload'] } : {}),
        })) },
    });
    getService.mockImplementation(async (id: string) => ({ ...sampleCategories[0].services[0], id, isActive: true }));
    submitDraft.mockResolvedValue({ kind: 'visit_group', bookingId: null, visitGroupId: 'visit-draft-id' });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="booking-draft-resume"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-testid^="visit-device-"]').filter((item) => item.attributes('data-testid')?.match(/^visit-device-\d+$/))).toHaveLength(4);
    expect(wrapper.get('[data-testid="booking-draft-photo-note"]').text()).toContain('Ảnh không được khôi phục từ bản nháp');
    expect(wrapper.find('img[src="blob:expired-photo-upload"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toContain('5 thiết bị');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(submitDraft).toHaveBeenCalledTimes(1);
    expect(submitDraft.mock.calls[0]![0]).toBe('draft-five');
    expect(submitDraft.mock.calls[0]![1].request.data.items).toHaveLength(5);
    expect(submitDraft.mock.calls[0]![1].request.data.idempotencyKey).toBe(submitDraft.mock.calls[0]![1].operationKey);
    expect(createVisit).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/app/visits/visit-draft-id');
    wrapper.unmount();
  });

  it('keeps the same draft generation and operation key when retrying an uncertain submit', async () => {
    currentDraft.mockResolvedValue({
      id: 'draft-submit', version: 7, expiresAt: '2026-12-05T00:00:00.000Z',
      snapshot: { kind: 'booking', addressId: 'addr-1', mode: 'urgent', quantity: 1, step: 4,
        items: [{ serviceId: 'svc-ac-clean', description: 'Máy lạnh chảy nước' }] },
    });
    getService.mockImplementation(async (id: string) => ({ ...sampleCategories[0].services[0], id, isActive: true }));
    submitDraft.mockRejectedValueOnce(new Error('network timeout')).mockResolvedValueOnce({
      kind: 'booking', bookingId: 'booking-draft-id', visitGroupId: null,
    });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="booking-draft-resume"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(createBooking).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="booking-draft-submit-retry"]').exists()).toBe(true);
    await wrapper.get('[data-testid="booking-draft-submit-retry"]').trigger('click');
    await flushPromises();
    expect(submitDraft).toHaveBeenCalledTimes(2);
    expect(submitDraft.mock.calls[1]).toEqual(submitDraft.mock.calls[0]);
    expect(push).toHaveBeenCalledWith('/app/bookings/booking-draft-id/candidates');
    wrapper.unmount();
  });

  it('keeps "Huỷ bản nháp" accessible after resuming or saving and discards via confirmation dialog', async () => {
    currentDraft.mockResolvedValue({
      id: 'draft-cancel', version: 3, expiresAt: '2026-12-05T00:00:00.000Z',
      snapshot: { kind: 'booking', addressId: 'addr-1', mode: 'urgent', quantity: 1, step: 1,
        items: [{ serviceId: 'svc-ac-clean', description: 'Máy lạnh chảy nước' }] },
    });
    getService.mockImplementation(async (id: string) => ({ ...sampleCategories[0].services[0], id, isActive: true }));
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="booking-draft-resume"]').trigger('click');
    await flushPromises();

    // Even after resuming (prompt dismissed), the top bar still exposes "Huỷ bản nháp".
    await wrapper.get('[data-testid="booking-draft-bar-discard"]').trigger('click');
    await flushPromises();
    const dialog = wrapper.get('[role="dialog"]');
    const confirmBtn = dialog.findAll('button').find((b) => b.text().trim() === 'Huỷ bản nháp');
    expect(confirmBtn).toBeDefined();
    await confirmBtn!.trigger('click');
    await flushPromises();
    expect(discardDraft).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="booking-draft-expiry"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('auto-resumes the saved draft when opened with resumeDraft=1', async () => {
    route.query = { resumeDraft: '1' };
    currentDraft.mockResolvedValue({
      id: 'draft-auto', version: 2, expiresAt: '2026-12-05T00:00:00.000Z',
      snapshot: { kind: 'booking', addressId: 'addr-1', mode: 'urgent', quantity: 1, step: 1,
        items: [{ serviceId: 'svc-ac-clean', description: 'Tự tiếp tục từ trang đơn' }] },
    });
    getService.mockImplementation(async (id: string) => ({ ...sampleCategories[0].services[0], id, isActive: true }));
    const wrapper = await renderWizard();
    expect(wrapper.find('[data-testid="booking-draft-prompt"]').exists()).toBe(false);
    expect((wrapper.get('[data-testid="booking-description"]').element as HTMLTextAreaElement).value).toBe('Tự tiếp tục từ trang đơn');
    expect(wrapper.find('[data-testid="booking-draft-bar-discard"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows compact categories and selects nothing by default', async () => {
    const wrapper = await renderWizard();

    expect(categoryChip(wrapper, 'Điện lạnh').text()).toBe('Điện lạnh');
    expect(categoryChip(wrapper, 'Điện & Nước').text()).toBe('Điện & Nước');

    const cards = wrapper.findAll('[data-testid="booking-service-card"]');
    expect(cards).toHaveLength(3);
    expect(cards.every((card) => card.attributes('aria-pressed') === 'false')).toBe(true);
    expect(wrapper.find('[data-testid="visit-opt-in"]').exists()).toBe(false);

    // No first-item auto-selection: recap empty, CTA off, description untouched.
    expect(wrapper.find('[data-testid="selected-service-recap"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toBe('Chưa chọn');
    // Step 1 has no step before it, so no "Quay lại" that would leave the form (PO 21/10/2026).
    expect(wrapper.find('[data-testid="booking-summary-back"]').exists()).toBe(false);
    // The fault description belongs to a chosen service; nothing is asked before that.
    expect(wrapper.find('textarea').exists()).toBe(false);
  });

  it('offers group booking early and keeps each same-service device description and photo separate', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    uploadBookingPhoto
      .mockResolvedValueOnce({ uploadId: 'photo-living', mimeType: 'image/jpeg', sizeBytes: 3 })
      .mockResolvedValueOnce({ uploadId: 'photo-bedroom', mimeType: 'image/jpeg', sizeBytes: 3 });
    const wrapper = await renderWizard();

    expect(wrapper.get('[data-testid="visit-opt-in"]').text()).toContain('Có nhiều thiết bị cần sửa?');
    expect(wrapper.get('[data-testid="visit-opt-in-action"]').text()).toBe('Đặt nhiều thiết bị');
    expect(wrapper.get('[data-testid="visit-opt-in-artwork"]').attributes('src')).toBe('/images/ui/booking-multi-visit.png');
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-quantity-increase"]').trigger('click');
    expect(wrapper.get('[data-testid="booking-quantity"]').text()).toBe('2');
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    expect(wrapper.find('[data-testid="booking-quantity"]').exists()).toBe(false);
    const selectPhoto = async (file: File) => {
      const input = wrapper.get('input[type="file"]');
      Object.defineProperty(input.element, 'files', { configurable: true, value: [file] });
      await input.trigger('change');
      await flushPromises();
    };

    await wrapper.get('[data-testid="booking-description"]').setValue('Máy lạnh phòng khách chảy nước');
    await selectPhoto(new File(['one'], 'living.png', { type: 'image/png' }));
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');

    await wrapper.get('[data-testid="visit-device-edit-0"]').trigger('click');
    expect(textareaValue(wrapper)).toBe('Máy lạnh phòng khách chảy nước');
    await wrapper.get('[data-testid="booking-description"]').setValue('Thay đổi chưa lưu');
    await wrapper.get('[data-testid="visit-device-edit-cancel"]').trigger('click');
    expect(wrapper.find('[data-testid="booking-description"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="visit-device-description-0"]').text()).toBe('Máy lạnh phòng khách chảy nước');

    await wrapper.get('[data-testid="visit-device-edit-0"]').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy lạnh phòng khách rò nước');
    expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Lưu thay đổi');
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    expect(wrapper.get('[data-testid="visit-device-description-0"]').text()).toBe('Máy lạnh phòng khách rò nước');

    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy lạnh phòng ngủ không mát');
    await selectPhoto(new File(['two'], 'bedroom.png', { type: 'image/png' }));
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    await wrapper.get('[data-testid="visit-device-remove-0"]').trigger('click');
    await wrapper.get('[data-testid="visit-device-undo"]').trigger('click');
    expect(wrapper.get('[data-testid="visit-device-description-0"]').text()).toBe('Máy lạnh phòng khách rò nước');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();

    expect(createBooking).not.toHaveBeenCalled();
    expect(createVisit).toHaveBeenCalledWith(expect.objectContaining({
      items: [
        { serviceId: 'svc-ac-clean', description: 'Máy lạnh phòng khách rò nước', photoUploadIds: ['photo-living'] },
        { serviceId: 'svc-ac-clean', description: 'Máy lạnh phòng ngủ không mát', photoUploadIds: ['photo-bedroom'] },
      ],
    }));
    expect(createVisit).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/app/visits/visit-id');
    wrapper.unmount();
  });

  it('arrives with every appliance the assistant advised on already chosen, each with its service and photos (PO 29/10/2026)', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
    setAiVisitDraft('sess-ai', [
      { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', isPrimary: true, descriptionVi: 'máy lạnh không mát', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-repair' }, photos: [{ uploadId: 'up-ac', previewUrl: 'data:image/jpeg;base64,AC' }] },
      { deviceType: 'sink', nameVi: 'Chậu rửa', descriptionVi: 'lavabo rò nước', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
    ]);
    route.query = { visit: 'ai', aiSession: 'sess-ai' };
    const wrapper = await renderWizard();

    const note = wrapper.get('[data-testid="ai-visit-note"]');
    expect(note.text()).toContain('Trợ lý AI đã chọn sẵn dịch vụ cho 2 thiết bị');
    expect(note.text()).toContain('bấm Sửa nếu cần đổi');
    // Both saved into the visit, nothing for the customer to tap through.
    expect(wrapper.get('[data-testid="visit-device-0"]').text()).toContain('Máy 1 · Sửa chữa điều hòa mất lạnh');
    expect(wrapper.get('[data-testid="visit-device-description-0"]').text()).toBe('máy lạnh không mát');
    expect(wrapper.get('[data-testid="visit-saved-artwork-0"]').attributes('src')).toBe('/images/services/svc-sua-dieu-hoa.png');
    expect(wrapper.get('[data-testid="visit-device-0"]').find('[aria-label="Ảnh máy 1"] img').attributes('src')).toBe('data:image/jpeg;base64,AC');
    expect(wrapper.get('[data-testid="visit-device-1"]').text()).toContain('Máy 2 · Thay siphon lavabo');
    expect(wrapper.get('[data-testid="visit-saved-artwork-1"]').attributes('src')).toBe('/images/services/svc-thay-siphon-lavabo.png');
    expect(wrapper.find('[data-testid="ai-visit-skip-rest"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Tiếp tục với 2 thiết bị đã lưu');

    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();

    expect(createVisit).toHaveBeenCalledWith(expect.objectContaining({
      aiSessionId: 'sess-ai',
      items: [
        { serviceId: 'svc-ac-repair', deviceLabel: 'Máy lạnh', description: 'máy lạnh không mát', photoUploadIds: ['up-ac'] },
        { serviceId: 'svc-siphon', deviceLabel: 'Chậu rửa', description: 'lavabo rò nước' },
      ],
    }));
    wrapper.unmount();
  });

  it('leaves open an appliance the price list asks about, and saves the rest once it is saved', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const restore = askAboutTheAirConditioner();
    try {
      const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
      setAiVisitDraft('sess-ask', [
        { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', descriptionVi: 'máy lạnh không mát', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-v2' } },
        { deviceType: 'sink', nameVi: 'Chậu rửa', descriptionVi: 'lavabo rò nước', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
      ]);
      route.query = { visit: 'ai', aiSession: 'sess-ask' };
      const wrapper = await renderWizard();

      expect(wrapper.get('[data-testid="ai-visit-device-0"]').text()).toContain('(đang kiểm tra)');
      expect(wrapper.get('[data-testid="ai-visit-note"]').text()).toContain('Cho biết thêm về máy lạnh');
      expect(wrapper.find('[data-testid="visit-device-0"]').exists()).toBe(false);
      // BUG 239: the main action saves this one and moves to the next appliance.
      expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Lưu máy 1, sang chậu rửa');
      expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();
      expect(wrapper.get('[data-testid="visit-add-device-step1"]').text()).toContain('Lưu và mô tả chậu rửa');

      await wrapper.get('[data-testid="step1-next"]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-testid="visit-device-0"]').text()).toContain('Sửa điều hòa V2');
      expect(wrapper.get('[data-testid="visit-device-1"]').text()).toContain('Thay siphon lavabo');
      expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Tiếp tục với 2 thiết bị đã lưu');
      wrapper.unmount();
    } finally { restore(); }
  });

  it('saves the last appliance that needs more detail and goes on to step 2 without adding another (BUG 240)', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 5, hotline: null });
    const restore = askAboutTheAirConditioner();
    try {
      const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
      setAiVisitDraft('sess-last', [
        { deviceType: 'sink', nameVi: 'Chậu rửa', descriptionVi: 'lavabo rò nước', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
        { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', descriptionVi: 'máy lạnh không mát', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-v2' } },
      ]);
      route.query = { visit: 'ai', aiSession: 'sess-last' };
      const wrapper = await renderWizard();

      expect(wrapper.get('[data-testid="visit-device-0"]').text()).toContain('Thay siphon lavabo');
      expect(wrapper.find('[data-testid="visit-device-1"]').exists()).toBe(false);
      const next = wrapper.get('[data-testid="step1-next"]');
      expect(next.text()).toBe('Lưu máy 2 và tiếp tục');
      expect(next.attributes('disabled')).toBeUndefined();

      await next.trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
      wrapper.unmount();
    } finally { restore(); }
  });

  it('lets a customer with one saved address reach "Thêm địa chỉ mới" (BUG 241)', async () => {
    const wrapper = await renderWizard();
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy lạnh chảy nước');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await flushPromises();
    const toggle = wrapper.get('[data-testid="booking-address-toggle"]');
    expect(toggle.text()).toBe('Đổi hoặc thêm');
    await toggle.trigger('click');
    expect(wrapper.find('[role="listbox"] router-link-stub[to="/app/profile"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('lets the customer drop the appliances still waiting and book what is open', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const restore = askAboutTheAirConditioner();
    try {
      const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
      setAiVisitDraft('sess-skip', [
        { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', descriptionVi: 'máy lạnh không mát', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-v2' } },
        { deviceType: 'sink', nameVi: 'Chậu rửa', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
      ]);
      route.query = { visit: 'ai', aiSession: 'sess-skip' };
      const wrapper = await renderWizard();
      await wrapper.get('[data-testid="ai-visit-skip-rest"]').trigger('click');
      expect(wrapper.find('[data-testid="ai-visit-skip-rest"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="step1-next"]').text()).not.toContain('Lưu máy');
      wrapper.unmount();
    } finally { restore(); }
  });

  it('books only the first suggested appliance when several in one visit is switched off', async () => {
    const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
    setAiVisitDraft('sess-off', [
      { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', descriptionVi: 'máy lạnh không mát', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-repair' } },
      { deviceType: 'sink', nameVi: 'Chậu rửa', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
    ]);
    route.query = { visit: 'ai', aiSession: 'sess-off' };
    const wrapper = await renderWizard();
    expect(wrapper.get('[data-testid="ai-visit-single-note"]').text()).toContain('thiết bị đầu tiên');
    expect(wrapper.find('[data-testid="ai-visit-note"]').exists()).toBe(false);
    expect(textareaValue(wrapper)).toBe('máy lạnh không mát');
    wrapper.unmount();
  });

  it('ignores a draft from another conversation', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const { setAiVisitDraft } = await import('../src/composables/aiVisitDraft');
    setAiVisitDraft('sess-a', [
      { deviceType: 'air_conditioner', nameVi: 'Máy lạnh', service: { serviceCode: 'AC-01', nameVi: 'Sửa điều hòa', serviceId: 'svc-ac-repair' } },
      { deviceType: 'sink', nameVi: 'Chậu rửa', service: { serviceCode: 'SA-02', nameVi: 'Thay siphon', serviceId: 'svc-siphon' } },
    ]);
    route.query = { visit: 'ai', aiSession: 'sess-b' };
    const wrapper = await renderWizard();
    expect(wrapper.find('[data-testid="ai-visit-note"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="visit-opt-in"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('routes one saved device back through the ordinary Booking flow with its description and photo', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    uploadBookingPhoto.mockResolvedValue({ uploadId: 'photo-single', mimeType: 'image/jpeg', sizeBytes: 3 });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy phòng khách bẩn');
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['one'], 'single.png', { type: 'image/png' })] });
    await input.trigger('change');
    await flushPromises();
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    expect(wrapper.get('[data-testid="step1-next"]').text()).toContain('Tiếp tục với 1 thiết bị đã lưu');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    expect(wrapper.find('[data-testid="visit-devices-banner"]').exists()).toBe(false);
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();

    expect(createVisit).not.toHaveBeenCalled();
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({
      serviceId: 'svc-ac-clean',
      description: 'Máy phòng khách bẩn',
      photoUploadIds: ['photo-single'],
    }));
    wrapper.unmount();
  });

  it.each([2, 3, 4, 5])('saves and submits %i physical machines without requiring five', async count => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 5, hotline: null });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < count; index++) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Physical machine ${index + 1}`);
      await wrapper.get(index === count - 1 ? '[data-testid="step1-next"]' : '[data-testid="visit-add-device-step1"]').trigger('click');
    }
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-testid^="visit-review-device-"]')).toHaveLength(count);
    if (count === 5) {
      expect(wrapper.find('[data-testid="visit-add-device"]').exists()).toBe(false);
      await wrapper.get('[data-testid="visit-review-consultation"]').trigger('click');
      await flushPromises();
      expect(wrapper.text()).toContain('Mỗi lượt tối đa 5 máy');
      expect(createConsultation).not.toHaveBeenCalled();
      await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
      await flushPromises();
      expect(createConsultation).toHaveBeenCalledWith(expect.objectContaining({ message: 'Tôi muốn sửa nhiều hơn 5 máy. Nhờ Quản lý dịch vụ liên hệ tư vấn.' }));
      await wrapper.get('[data-testid="step1-next"]').trigger('click');
      await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
      await wrapper.get('[data-testid="step2-next"]').trigger('click');
    }
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(createVisit).toHaveBeenCalledTimes(1);
    expect(createVisit.mock.calls[0]![0].items.map((item: { description: string }) => item.description)).toEqual(Array.from({ length: count }, (_, index) => `Physical machine ${index + 1}`));
    expect(createBooking).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('sends a max-device consultation only after the customer submits it', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < 2; index += 1) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Máy số ${index + 1}`);
      await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    }
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy số 3');
    expect(wrapper.get('[data-testid="visit-add-device-step1"]').text()).toBe('Lưu máy 3 và tiếp tục');
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="visit-consultation"]').exists()).toBe(false);
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="visit-consultation"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="booking-service-list"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="visit-device-limit"]').text()).toContain('3/3 thiết bị');
    expect(wrapper.get('[data-testid="visit-review-consultation"]').text()).toBe('Liên hệ FixHome hỗ trợ');
    expect(createConsultation).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="visit-review-consultation"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="visit-consultation"]').text()).toContain('Cần sửa thêm thiết bị?');
    expect(wrapper.get('[data-testid="visit-consultation-submit"]').attributes('disabled')).toBeUndefined();
    expect(createConsultation).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="visit-consultation-message"]').setValue('Nhờ tư vấn lịch cho máy thứ tư.');
    await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
    await flushPromises();

    expect(createConsultation).toHaveBeenCalledTimes(1);
    expect(createConsultation).toHaveBeenCalledWith({
      message: 'Nhờ tư vấn lịch cho máy thứ tư.',
      devices: ['Máy 1: Vệ sinh điều hòa treo tường', 'Máy 2: Vệ sinh điều hòa treo tường', 'Máy 3: Vệ sinh điều hòa treo tường'],
    });
    expect(wrapper.get('[data-testid="visit-devices-banner"]').findAll('li')).toHaveLength(3);
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-testid^="visit-review-device-"]')).toHaveLength(3);
    expect(wrapper.get('[data-testid="booking-review"]').text()).toContain('Lịch và địa chỉ chung');
    expect(wrapper.get('[data-testid="booking-review-artwork"]').attributes('src')).toBe('/images/ui/detail-order-home.png');
    expect(wrapper.get('[data-testid="visit-review-price-artwork"]').attributes('src')).toBe('/images/ui/card-quote-checklist.png');
    expect(wrapper.findAll('[data-testid="booking-submit"]')).toHaveLength(1);
    for (let index = 0; index < 3; index += 1) {
      const machine = wrapper.get(`[data-testid="visit-review-device-${index}"]`);
      expect(machine.text()).toContain(`Máy số ${index + 1}`);
      expect(machine.get(`[data-testid="visit-review-artwork-${index}"]`).attributes('src')).toMatch(/^\/images\/services\/.+\.png$/);
      expect(machine.get(`[data-testid="visit-device-edit-${index}"]`).attributes('aria-label')).toContain(`Sửa máy ${index + 1}`);
    }
    expect(wrapper.find('[data-testid="visit-add-device"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="visit-device-limit"]').text()).toContain('3/3 thiết bị');
    expect(wrapper.get('[data-testid="visit-review-consultation"]').text()).toBe('Liên hệ FixHome hỗ trợ');
    wrapper.unmount();
  });

  async function thirdDeviceEditor() {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < 2; index++) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Máy ${index + 1}`);
      await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    }
    await cardByText(wrapper, 'Thay siphon lavabo').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy thứ ba đang nhập');
    return wrapper;
  }

  it('offers support beside the third editor save and sends once with device names and an optional note', async () => {
    const wrapper = await thirdDeviceEditor();
    expect(wrapper.get('[data-testid="visit-consultation-open"]').text()).toContain('Muốn sửa nhiều hơn 3 máy');
    expect(wrapper.get('[data-testid="visit-current-device"]').text()).toContain('Muốn sửa nhiều hơn 3 máy');
    expect(wrapper.get('[data-testid="visit-add-device-step1"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="visit-consultation-open"]').trigger('click');
    expect(createConsultation).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="visit-consultation-devices"]').text()).toContain('Máy 3: Thay siphon lavabo');
    let finish!: () => void;
    createConsultation.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
    await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
    expect(createConsultation).toHaveBeenCalledTimes(1);
    expect(createConsultation).toHaveBeenCalledWith({
      message: 'Tôi muốn sửa nhiều hơn 3 máy. Nhờ Quản lý dịch vụ liên hệ tư vấn.',
      devices: ['Máy 1: Vệ sinh điều hòa treo tường', 'Máy 2: Vệ sinh điều hòa treo tường', 'Máy 3: Thay siphon lavabo'],
    });
    finish();
    await flushPromises();
    expect(wrapper.get('[data-testid="visit-consultation"]').text()).toContain('Đã gửi yêu cầu hỗ trợ');
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', 'Máy thứ ba đang nhập');
    expect(createVisit).not.toHaveBeenCalled();
    expect(createBooking).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it.each([false, true])('shows consultation error and prevents duplicate requests on unknown result=%s', async (unknown) => {
    const wrapper = await thirdDeviceEditor();
    createConsultation.mockRejectedValue(unknown ? new Error('network') : { response: { status: 400 } });
    await wrapper.get('[data-testid="visit-consultation-open"]').trigger('click');
    await wrapper.get('[data-testid="visit-consultation-message"]').setValue('Nhờ hỗ trợ thêm máy');
    await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="visit-consultation-error"]').attributes('role')).toBe('alert');
    expect(wrapper.get('[data-testid="visit-consultation-error"]').text()).toContain(unknown ? 'Chưa xác nhận' : 'Chưa gửi được');
    if (unknown) {
      await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
      expect(createConsultation).toHaveBeenCalledTimes(1);
    } else {
      createConsultation.mockResolvedValue(undefined);
      await wrapper.get('[data-testid="visit-consultation-submit"]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-testid="visit-consultation"]').text()).toContain('Đã gửi yêu cầu hỗ trợ');
    }
    wrapper.unmount();
  });

  it.each([1, 2, 3])('explicitly switches from %s saved devices with confirmation and preserves the selected device and private photo', async (count) => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    uploadBookingPhoto.mockResolvedValue({ uploadId: 'private-kept-photo', mimeType: 'image/png', sizeBytes: 3 });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < count; index++) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Máy đã lưu ${index + 1}`);
      if (index === count - 1) {
        await flushPromises();
        wrapper.getComponent(BookingDeviceDetails).vm.$emit('update:deviceAttributes', { acMounting: 'ceiling' });
        const input = wrapper.get('input[type="file"]');
        Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['test'], 'kept.png', { type: 'image/png' })] });
        await input.trigger('change');
        await flushPromises();
      }
      await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    }
    if (count === 3) await wrapper.get('[data-testid="booking-summary-back"]').trigger('click');
    await wrapper.get('[data-testid="visit-switch-single"]').trigger('click');
    expect(wrapper.get('[data-testid="visit-switch-confirmation"]').text()).toContain('bị bỏ');
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
    await wrapper.get(`[data-testid="visit-single-choice-${count - 1}"]`).setValue();
    await wrapper.get('[data-testid="visit-switch-cancel"]').trigger('click');
    expect(wrapper.findAll('[data-testid^="visit-device-description-"]')).toHaveLength(count);
    await wrapper.get('[data-testid="visit-switch-single"]').trigger('click');
    await wrapper.get(`[data-testid="visit-single-choice-${count - 1}"]`).setValue();
    await wrapper.get('[data-testid="visit-switch-confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="visit-devices-banner"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', `Máy đã lưu ${count}`);
    expect(wrapper.getComponent(BookingDeviceDetails).props('deviceAttributes')).toEqual({ acMounting: 'ceiling' });
    expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Tiếp tục');
    expect(createBooking).not.toHaveBeenCalled();
    expect(createVisit).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="booking-summary-back"]').trigger('click');
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', `Máy đã lưu ${count}`);
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({ serviceId: 'svc-ac-clean', deviceAttributes: { acMounting: 'ceiling' }, description: `Máy đã lưu ${count}`, photoUploadIds: ['private-kept-photo'] }));
    expect(createVisit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps the unsaved third editor when chosen for single booking, and cancel never loses it', async () => {
    const wrapper = await thirdDeviceEditor();
    await wrapper.get('[data-testid="visit-switch-single"]').trigger('click');
    await wrapper.get('[data-testid="visit-switch-cancel"]').trigger('click');
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', 'Máy thứ ba đang nhập');
    await wrapper.get('[data-testid="visit-switch-single"]').trigger('click');
    await wrapper.get('[data-testid="visit-single-choice-current"]').setValue();
    await wrapper.get('[data-testid="visit-switch-confirm"]').trigger('click');
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', 'Máy thứ ba đang nhập');
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toBe('Thay siphon lavabo');
    expect(createBooking).not.toHaveBeenCalled();
    expect(createVisit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps unsaved edits when the selected saved device is being edited during a single switch', async () => {
    const wrapper = await thirdDeviceEditor();
    await wrapper.get('[data-testid="visit-device-edit-0"]').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Thay đổi của máy một chưa lưu');
    await wrapper.get('[data-testid="visit-switch-single"]').trigger('click');
    await wrapper.get('[data-testid="visit-switch-confirm"]').trigger('click');
    expect(wrapper.get('[data-testid="booking-description"]').element).toHaveProperty('value', 'Thay đổi của máy một chưa lưu');
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toBe('Vệ sinh điều hòa treo tường');
    expect(wrapper.find('[data-testid="visit-devices-banner"]').exists()).toBe(false);
    expect(createBooking).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('saves machine 2 and continues once from the summary, preserving its own description', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy thứ nhất');
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy thứ hai');
    const next = wrapper.get('[data-testid="step1-next"]');
    expect(next.text()).toBe('Lưu máy 2 và tiếp tục');
    expect(next.attributes('disabled')).toBeUndefined();
    await next.trigger('click');
    await next.trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="booking-summary-devices"]').findAll('li')).toHaveLength(2);
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(createVisit).toHaveBeenCalledTimes(1);
    expect(createVisit.mock.calls[0][0].items.map((item: { description: string }) => item.description)).toEqual(['Máy thứ nhất', 'Máy thứ hai']);
    wrapper.unmount();
  });

  it('requires saving the third device before continuing the shared visit', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    uploadBookingPhoto.mockResolvedValue({ uploadId: 'photo-third', mimeType: 'image/jpeg', sizeBytes: 3 });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < 2; index += 1) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Máy ${index + 1}`);
      await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    }

    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy 3');
    const photoInput = wrapper.get('input[type="file"]');
    Object.defineProperty(photoInput.element, 'files', { configurable: true, value: [new File(['three'], 'third.png', { type: 'image/png' })] });
    await photoInput.trigger('change');
    await flushPromises();
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.get('[data-testid="step1-next"]').text()).toBe('Lưu máy 3 và tiếp tục');
    expect(wrapper.get('[data-testid="step1-next-bar"]').text()).toBe('Lưu máy 3 và tiếp tục');
    expect(wrapper.find('[data-testid="visit-device-2"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="visit-add-device-step1"]').text()).toContain('Lưu máy 3 và tiếp tục');

    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="booking-summary-devices"]').findAll('li')).toHaveLength(3);
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toBe('3 thiết bị');
    expect(wrapper.find('[data-testid="booking-service-list"]').exists()).toBe(false);
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    expect(wrapper.get('[data-testid="visit-device-limit"]').text()).toContain('3/3 thiết bị');
    expect(wrapper.find('[data-testid="visit-add-device"]').exists()).toBe(false);
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(createVisit.mock.calls[0][0].items).toHaveLength(3);
    expect(createVisit.mock.calls[0][0].items[2]).toMatchObject({ description: 'Máy 3', photoUploadIds: ['photo-third'] });
    wrapper.unmount();
  });

  it('keeps clearance for the summary bar through address and time, not on the final check', async () => {
    const wrapper = await renderWizard();
    const root = wrapper.get('[data-testid="booking-stepper"]').element.parentElement as HTMLElement;
    expect(root.className).toContain('pb-[calc(8.5rem_+_env(safe-area-inset-bottom))]');
    expect(root.className).toContain('lg:pb-24');
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    expect(root.className).toContain('pb-[calc(8.5rem_+_env(safe-area-inset-bottom))]');
    await wrapper.get('button[data-testid^="session-2"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-submit"]').exists()).toBe(true);
    expect(root.className).toContain('pb-16');
    expect(root.className).not.toContain('8.5rem');
  });

  it('keeps the wide two-column width through address and time, and releases it on leaving the page', async () => {
    const setCustomerBookingWidth = vi.fn();
    const wrapper = await renderWizard({ provide: { 'customer-booking-layout-width': setCustomerBookingWidth } });

    expect(setCustomerBookingWidth).toHaveBeenLastCalledWith(true);
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    expect(setCustomerBookingWidth).toHaveBeenLastCalledWith(true);
    wrapper.unmount();
    expect(setCustomerBookingWidth).toHaveBeenLastCalledWith(false);
  });

  it('explains that a multi-device VisitGroup has one shared repair address', async () => {
    visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
    const wrapper = await renderWizard();
    await wrapper.get('[data-testid="visit-opt-in-action"]').trigger('click');
    for (let index = 0; index < 2; index += 1) {
      await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
      await wrapper.get('[data-testid="booking-description"]').setValue(`Máy ${index + 1}`);
      await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    }
    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    await wrapper.get('[data-testid="booking-description"]').setValue('Máy 3');
    await wrapper.get('[data-testid="visit-add-device-step1"]').trigger('click');
    const note = wrapper.get('[data-testid="visit-shared-address-note"]');
    expect(note.text()).toContain('cùng một địa chỉ');
    expect(note.text()).toContain('tạo đơn mới');
    expect(wrapper.findAll('#booking-address-title')).toHaveLength(1);
    wrapper.unmount();
  });

  it('limits the default catalog to eight, expands it, and shows every match when filtering', async () => {
    const services = Array.from({ length: 12 }, (_, i) => ({ ...sampleCategories[0]!.services[0]!, id: `svc-${i}`, name: `Dịch vụ thử ${i}` }));
    getCategories.mockResolvedValue([{ ...sampleCategories[0], services }]);
    const wrapper = await renderWizard();
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(8);
    const expand = wrapper.get('[data-testid="booking-services-expand"]');
    expect(expand.attributes('aria-expanded')).toBe('false');
    await expand.trigger('click');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(12);
    await wrapper.get('[data-testid="booking-services-expand"]').trigger('click');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(8);
    await wrapper.get('[data-testid="booking-service-search"]').setValue('Dịch vụ thử');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(12);
    expect(wrapper.find('[data-testid="booking-services-expand"]').exists()).toBe(false);
    await wrapper.get('[data-testid="booking-service-search"]').setValue('');
    await categoryChip(wrapper, 'Điện lạnh').trigger('click');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(12);
  });

  it('searches across the loaded catalog, ignores diacritics and can reset the filters', async () => {
    const wrapper = await renderWizard();
    const search = wrapper.get('[data-testid="booking-service-search"]');

    await search.setValue('Vệ sinh');
    expect(wrapper.text()).toContain('Vệ sinh điều hòa treo tường');
    expect(wrapper.text()).not.toContain('Thay siphon lavabo');

    await search.setValue('dieu hoa');
    expect(wrapper.text()).toContain('Sửa chữa điều hòa mất lạnh');
    expect(wrapper.text()).toContain('Vệ sinh điều hòa treo tường');

    await search.setValue('khong co dich vu nao');
    const empty = wrapper.get('[data-testid="booking-services-empty"]');
    expect(empty.text()).toContain('Xóa bộ lọc');

    await empty.get('button').trigger('click');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(3);
  });

  it('narrows the list with search and category only, no price-mode chips (PO 20/10/2026)', async () => {
    const wrapper = await renderWizard();

    expect(wrapper.find('[data-testid="booking-price-filter-inspection"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="booking-price-filter-fixed"]').exists()).toBe(false);
    await categoryChip(wrapper, 'Điện lạnh').trigger('click');
    expect(wrapper.text()).toContain('Sửa chữa điều hòa mất lạnh');
    expect(wrapper.text()).not.toContain('Thay siphon lavabo');
  });

  it('avoids redundant price filters when every service has the same catalog mode', async () => {
    getCategories.mockResolvedValue([sampleCategories[1]]);
    const wrapper = await renderWizard();
    expect(wrapper.find('[aria-label="Lọc theo cách tính giá"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="booking-service-result-count"]').text()).toBe('Đã hiển thị 1 dịch vụ');
    expect(wrapper.text()).not.toContain('1 / 1 dịch vụ');
    const list = wrapper.get('[data-testid="booking-service-list"]').element;
    const count = wrapper.get('[data-testid="booking-service-result-count"]').element;
    expect(list.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('uses the short chips without losing selection or custom description', async () => {
    getCategories.mockResolvedValue([...sampleCategories, ...Array.from({ length: 11 }, (_, i) => ({
      id: `extra-${i}`, name: `Nhóm ${i + 3}`, code: `extra-${i}`, services: [],
    }))]);
    const wrapper = await renderWizard();
    await categoryChip(wrapper, 'Nước').trigger('click');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(1);
    await cardByText(wrapper, 'Thay siphon lavabo').trigger('click');
    await wrapper.get('textarea').setValue('Giữ ghi chú này');
    await wrapper.get('[data-testid="recap-change"]').trigger('click');
    await flushPromises();
    await categoryChip(wrapper, 'Điện lạnh').trigger('click');
    await wrapper.get('[data-testid="booking-service-search"]').setValue('dieu hoa');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(2);
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toBe('Thay siphon lavabo');
    expect(textareaValue(wrapper)).toBe('Giữ ghi chú này');
    await wrapper.get('[data-testid="selected-outside-filter-show"]').trigger('click');
    expect(categoryChip(wrapper, 'Tất cả').attributes('aria-pressed')).toBe('true');
    expect(cardByText(wrapper, 'Thay siphon lavabo').attributes('aria-pressed')).toBe('true');
  });

  it('announces a linked selection without an automatic mobile scroll', async () => {
    route.query = { serviceId: 'svc-ac-clean' };
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const wrapper = await renderWizard();
      expect(wrapper.get('[data-testid="selected-service-recap"]').attributes('aria-live')).toBe('polite');
      expect(wrapper.get('[data-testid="recap-service-name"]').text()).toBe('Vệ sinh điều hòa treo tường');
      expect(scroll).not.toHaveBeenCalled();
      wrapper.unmount();
    } finally { scroll.mockRestore(); }
  });

  it('keeps the selected service when filters hide it, with a way back', async () => {
    const wrapper = await renderWizard();

    await cardByText(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');
    const recap = wrapper.get('[data-testid="selected-service-recap"]');
    expect(recap.text()).toContain('Vệ sinh điều hòa treo tường');
    expect(recap.text()).toContain('/ máy');
    expect(recap.find('[data-money="200000"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();

    // The quantity stepper updates the total in the summary; the description stays the customer's.
    await recap.get('[data-testid="booking-quantity-increase"]').trigger('click');
    expect(recap.get('[data-testid="booking-quantity"]').text()).toBe('2');
    expect(wrapper.get('[data-testid="booking-summary-price"]').find('[data-money="400000"]').exists()).toBe(true);
    expect(textareaValue(wrapper)).toBe('');

    // Filtering to another category hides the card but never drops the choice.
    await wrapper.get('[data-testid="recap-change"]').trigger('click');
    await flushPromises();
    await categoryChip(wrapper, 'Điện & Nước').trigger('click');
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toContain('Vệ sinh điều hòa treo tường');
    expect(wrapper.get('[data-testid="selected-outside-filter"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="booking-service-card"][aria-pressed="true"]').exists()).toBe(false);

    await wrapper.get('[data-testid="selected-outside-filter-show"]').trigger('click');
    expect(wrapper.find('[data-testid="selected-outside-filter"]').exists()).toBe(false);
    expect(cardByText(wrapper, 'Vệ sinh điều hòa treo tường').attributes('aria-pressed')).toBe('true');
  });

  it('shows an inspection service as a quote-first visit, never as a fixed 0 ₫', async () => {
    const wrapper = await renderWizard();

    const card = cardByText(wrapper, 'Sửa chữa điều hòa mất lạnh');
    expect(card.text()).toContain('Khảo sát, báo giá');
    expect(card.find('[data-money]').exists()).toBe(false);

    await card.trigger('click');
    const recap = wrapper.get('[data-testid="selected-service-recap"]');
    expect(recap.text()).toContain('Khảo sát, báo giá');
    expect(recap.find('[data-money]').exists()).toBe(false);

    // A survey visit needs a few words about the fault before going on.
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(false);
    await wrapper.get('textarea').setValue('Máy chạy nhưng không lạnh');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
  });

  it('suggests symptoms for the chosen category and toggles them in the description', async () => {
    const wrapper = await renderWizard();

    await cardByText(wrapper, 'Sửa chữa điều hòa mất lạnh').trigger('click');
    await flushPromises();
    const chip = wrapper.findAll('button').find((button) => button.text().includes('Chảy nước dàn lạnh'));
    expect(chip).toBeDefined();
    await chip?.trigger('click');
    expect(textareaValue(wrapper)).toContain('Chảy nước dàn lạnh');

    await chip?.trigger('click');
    expect(textareaValue(wrapper)).not.toContain('Chảy nước dàn lạnh');
  });

  it('does not expose a customer-facing urgency control', async () => {
    const wrapper = await renderWizard();

    expect(wrapper.find('[data-testid="urgency-slider"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Mức độ khẩn cấp');
  });

  it('keeps every row to the name, one short price and a details button (PO 20/10/2026)', async () => {
    const wrapper = await renderWizard();
    const card = cardByText(wrapper, 'Vệ sinh điều hòa treo tường');

    expect(card.text()).toContain('Vệ sinh điều hòa treo tường');
    expect(card.get('[data-testid="booking-service-price"]').text()).toBe('200k');
    expect(card.text()).not.toContain('phút');

    // The description belongs to the details dialog, never to the scannable list.
    expect(card.text()).not.toContain('Vệ sinh xịt rửa dàn nóng và dàn lạnh');
    expect(wrapper.findAll('[data-testid="booking-service-details"]')).toHaveLength(3);
    expect(detailsButton(wrapper, 'Vệ sinh điều hòa treo tường').attributes('aria-label')).toContain('Xem chi tiết');
  });

  it('opens the full details without choosing the service, and only confirm selects it', async () => {
    const wrapper = await renderWizard();

    await detailsButton(wrapper, 'Vệ sinh điều hòa treo tường').trigger('click');

    const dialog = wrapper.get('[data-testid="booking-service-details-dialog"]');
    expect(dialog.attributes('role')).toBe('dialog');
    expect(dialog.attributes('aria-modal')).toBe('true');
    expect(dialog.text()).toContain('Vệ sinh xịt rửa dàn nóng và dàn lạnh');
    expect(dialog.text()).toContain('~45 phút');

    // Reading the details changes nothing: the recap is still empty and the CTA off.
    expect(wrapper.find('[data-testid="selected-service-recap"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="booking-service-card"][aria-pressed="true"]').exists()).toBe(false);

    await dialog.get('[data-testid="booking-service-details-confirm"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="booking-service-details-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="selected-service-recap"]').text()).toContain('Vệ sinh điều hòa treo tường');
    expect(wrapper.find('[data-testid="booking-service-card"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();
  });

  it('closes the details with Escape and with Đóng alone, choosing nothing', async () => {
    const wrapper = await renderWizard();
    const trigger = detailsButton(wrapper, 'Thay siphon lavabo');

    await trigger.trigger('click');
    await wrapper.get('[data-testid="booking-service-details-dialog"]').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-service-details-dialog"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="selected-service-recap"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();

    await trigger.trigger('click');
    await wrapper.get('[data-testid="booking-service-details-dismiss"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-service-details-dialog"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="selected-service-recap"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
  });

  it.each([false, true])('guides mobile selection to configuration with reduced motion=%s', async (reduced) => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width') || (query.includes('prefers-reduced-motion') && reduced),
      media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: () => true,
    }));
    const wrapper = await renderWizard();
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      await cardByText(wrapper, 'Thay siphon lavabo').trigger('click');
      await flushPromises();
      expect(scroll).toHaveBeenCalledWith({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      expect(scroll.mock.instances[0]).toBe(wrapper.get('[data-testid="booking-request-configuration"]').element);
      expect(wrapper.find('[data-testid="booking-mini-summary"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="recap-service-name"]').text()).toContain('Thay siphon lavabo');
      await wrapper.get('[data-testid="recap-change"]').trigger('click');
      await flushPromises();
      scroll.mockClear();
      await categoryChip(wrapper, 'Điện lạnh').trigger('click');
      await wrapper.get('[data-testid="booking-service-search"]').setValue('khong co');
      expect(scroll).not.toHaveBeenCalled();
    } finally { scroll.mockRestore(); media.mockRestore(); wrapper.unmount(); }
  });

  it('changes service by returning focus to search while preserving the current request', async () => {
    const wrapper = await renderWizard();
    await cardByText(wrapper, 'Thay siphon lavabo').trigger('click');
    await wrapper.get('textarea').setValue('Ghi chú riêng của khách');
    // The list folded after the choice; "Đổi" brings it back with the search focused.
    expect(wrapper.find('[data-testid="booking-service-search"]').exists()).toBe(false);
    const focus = vi.spyOn(HTMLInputElement.prototype, 'focus');
    try {
      await wrapper.get('[data-testid="recap-change"]').trigger('click');
      await flushPromises();
      expect(focus.mock.instances[0]).toBe(wrapper.get('[data-testid="booking-service-search"]').element);
    } finally { focus.mockRestore(); }
    expect(wrapper.get('[data-testid="booking-summary-service"]').text()).toContain('Thay siphon lavabo');
    expect(cardByText(wrapper, 'Thay siphon lavabo').attributes('aria-pressed')).toBe('true');
    expect(textareaValue(wrapper)).toBe('Ghi chú riêng của khách');
  });

  it('combines category and search predictably and shows one non-warning selection hint', async () => {
    const wrapper = await renderWizard();
    await cardByText(wrapper, 'Thay siphon lavabo').trigger('click');
    await wrapper.get('[data-testid="recap-change"]').trigger('click');
    await flushPromises();
    await categoryChip(wrapper, 'Điện lạnh').trigger('click');
    await wrapper.get('[data-testid="booking-service-search"]').setValue('dieu hoa');
    expect(wrapper.findAll('[data-testid="booking-service-card"]')).toHaveLength(2);
    const hint = wrapper.get('[data-testid="selected-outside-filter"]');
    expect(hint.text()).toContain('Dịch vụ đã chọn vẫn được giữ.');
    expect(hint.attributes('role')).toBe('status');
    expect(hint.classes().join(' ')).not.toContain('warning');
    expect(wrapper.find('[data-testid="recap-outside-filter"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeUndefined();
    await hint.get('button').trigger('click');
    expect((wrapper.get('[data-testid="booking-service-search"]').element as HTMLInputElement).value).toBe('');
    expect(cardByText(wrapper, 'Thay siphon lavabo').attributes('aria-pressed')).toBe('true');
  });

  it('has no urgency slider in the first step (PO 18/10/2026)', async () => {
    const wrapper = await renderWizard();
    expect(wrapper.find('[data-testid="urgency-slider"]').exists()).toBe(false);
    expect(wrapper.find('#urgency-range').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Mức độ khẩn cấp');
    expect(wrapper.text()).not.toContain('Cực khẩn');
  });

});
