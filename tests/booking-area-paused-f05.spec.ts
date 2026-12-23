import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

const {
  createBooking,
  getService,
  getCategories,
  getAddresses,
  visitContact,
  createVisit,
  currentDraft,
  saveDraft,
  discardDraft,
  submitDraft,
  push,
  route,
} = vi.hoisted(() => ({
  createBooking: vi.fn(),
  getService: vi.fn(),
  getCategories: vi.fn(),
  getAddresses: vi.fn(),
  visitContact: vi.fn(),
  createVisit: vi.fn(),
  currentDraft: vi.fn(),
  saveDraft: vi.fn(),
  discardDraft: vi.fn(),
  submitDraft: vi.fn(),
  push: vi.fn(),
  route: { query: {} as Record<string, string>, meta: {} as Record<string, unknown> },
}));

// Inspection fee is off here; its consent flow has its own spec.
vi.mock('../src/api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: async () => ({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' }) } }));
vi.mock('../src/api/media.api', () => ({
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
  mediaApi: { uploadBookingPhoto: vi.fn() },
}));
vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: { createBooking },
}));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getCategories, getService } }));
vi.mock('../src/api/catalog-pricing.api', () => ({
  catalogPricingApi: { getPreview: vi.fn().mockRejectedValue(Object.assign(new Error('not found'), { response: { status: 404 } })) },
  isCatalogV2PricingUnavailableError: () => true,
}));
vi.mock('../src/api/profile.api', () => ({ profileApi: { getAddresses } }));
vi.mock('../src/api/visit-groups.api', () => ({
  VISIT_DEVICE_LIMIT: 5,
  visitGroupsApi: { contact: visitContact, create: createVisit, consultation: vi.fn() },
}));
vi.mock('../src/api/booking-drafts.api', () => ({
  bookingDraftsApi: { current: currentDraft, save: saveDraft, discard: discardDraft, submit: submitDraft },
}));
vi.mock('../src/stores/auth.store', () => ({ useAuthStore: () => ({ user: { id: 'customer-1' } }) }));
vi.mock('../src/utils/image-for-ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/image-for-ai')>();
  return { ...actual, normalizeForUpload: vi.fn(async (file: File) => file) };
});
vi.mock('vue-router', () => ({
  useRouter: () => ({ push, back: vi.fn(), replace: vi.fn(), go: vi.fn() }),
  useRoute: () => route,
}));

import NewBookingWizardPage from '../src/pages/customer/NewBookingWizardPage.vue';

const ActionButton = defineComponent({
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () =>
      h(
        'button',
        {
          ...attrs,
          type: 'button',
          disabled: props.disabled || props.loading,
          onClick: (event: MouseEvent) => emit('click', event),
        },
        slots.default?.(),
      );
  },
});

const SlotStub = defineComponent({ setup(_, { slots }) { return () => h('span', slots.default?.()); } });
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
  'router-link': true,
  teleport: true,
};

const sampleCategories = [
  {
    id: 'cat-1',
    name: 'Điện lạnh',
    code: 'dien_lanh',
    services: [
      {
        id: 'svc-1',
        name: 'Vệ sinh máy lạnh',
        pricingMode: 'fixed_price',
        fixedPrice: 200000,
        basePrice: 200000,
        unit: 'máy',
        estimatedMinutes: 45,
        isActive: true,
        category: { id: 'cat-1', name: 'Điện lạnh', code: 'dien_lanh' },
      },
    ],
  },
];

const sampleAddresses = [
  {
    id: 'addr-1',
    label: 'Nhà riêng',
    street: '123 Nguyễn Huệ',
    ward: 'Bến Nghé',
    district: 'Quận 1',
    city: 'Hồ Chí Minh',
    isDefault: true,
  },
];

describe('NewBookingWizardPage - SERVICE_AREA_PAUSED (FINAL F05)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    getCategories.mockResolvedValue(sampleCategories);
    getService.mockResolvedValue(sampleCategories[0].services[0]);
    getAddresses.mockResolvedValue(sampleAddresses);
    visitContact.mockResolvedValue({ enabled: false, deviceLimit: 3, hotline: null });
    currentDraft.mockResolvedValue(null);
    saveDraft.mockResolvedValue({ id: 'draft-1', version: 1, expiresAt: '2026-11-21T00:00:00Z', snapshot: {} });
  });

  const message = 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.';
  const paused = () => Object.assign(new Error('paused'), {
    response: { status: 422, data: { success: false, statusCode: 422, code: 'SERVICE_AREA_PAUSED', message } },
  });

  async function reachReview() {
    const wrapper = mount(NewBookingWizardPage, { global: { stubs }, attachTo: document.body });
    await flushPromises();
    await wrapper.findAll('[data-testid="booking-service-card"]')[0]!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="mode-urgent"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  it('shows the server message by code, keeps the request, and "Chọn địa chỉ khác" opens the address step', async () => {
    createBooking.mockRejectedValue(paused());
    submitDraft.mockRejectedValue(paused());
    const wrapper = await reachReview();
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();

    const banner = wrapper.get('[data-testid="booking-area-paused"]');
    expect(banner.find('[data-testid="banner-description"]').text()).toBe(message);
    expect(wrapper.text()).toContain('Kiểm tra lần cuối');
    // Not an unknown outcome: sending again stays possible after another address is chosen.
    expect(wrapper.get('[data-testid="booking-submit"]').attributes('disabled')).toBeUndefined();

    await banner.findAll('button').find((b) => b.text() === 'Chọn địa chỉ khác')!.trigger('click');
    await flushPromises();
    expect(wrapper.find('#booking-address-title').exists()).toBe(true);
    expect(wrapper.get('[data-testid="booking-area-paused"]').text()).toContain(message);
    // The service and description the customer entered are still there.
    expect(wrapper.text()).toContain('Vệ sinh máy lạnh');
    wrapper.unmount();
  });

  it('does not treat another 422 as a paused area', async () => {
    const other = Object.assign(new Error('bad'), { response: { status: 422, data: { code: 'VALIDATION_FAILED', message: 'Thiếu thông tin.' } } });
    createBooking.mockRejectedValue(other);
    submitDraft.mockRejectedValue(other);
    const wrapper = await reachReview();
    await wrapper.get('[data-testid="booking-submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-area-paused"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
