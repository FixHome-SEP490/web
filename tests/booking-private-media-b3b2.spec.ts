import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types/auth.types';

const mocks = vi.hoisted(() => ({
  getTechnicianOrder: vi.fn(),
  getCashSettlement: vi.fn(),
  getAdditionalCosts: vi.fn(),
  uploadEvidence: vi.fn(),
  getEvidence: vi.fn(),
  getBooking: vi.fn(),
  getBookingMediaContent: vi.fn(),
  getConsoleOrderContext: vi.fn(),
  routeProxy: { current: null as null | { params: { id: string } } },
}));

vi.mock('../src/api/orders.api', () => ({
  ordersApi: {
    getTechnicianOrder: mocks.getTechnicianOrder,
    getCashSettlement: mocks.getCashSettlement,
    getAdditionalCosts: mocks.getAdditionalCosts,
    uploadEvidence: mocks.uploadEvidence,
    getEvidence: mocks.getEvidence,
  },
  isHistoricalOrder: (order: { historical?: boolean }) => order.historical === true,
  historicalPill: (order: { status: string }) => ({ status: order.status, label: '' }),
}));

vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: { getBooking: mocks.getBooking },
  isFullBookingWithMedia: (booking: { id?: string; media?: unknown[] }, expectedId: string) =>
    booking.id === expectedId && Array.isArray(booking.media) && booking.media.every((media) => {
      if (!media || typeof media !== 'object') return false;
      const item = media as Record<string, unknown>;
      return typeof item.id === 'string'
        && (item.url === null || typeof item.url === 'string')
        && typeof item.isPrivate === 'boolean'
        && typeof item.legacyInsecure === 'boolean'
        && typeof item.mimeType === 'string'
        && (item.sizeBytes === null || typeof item.sizeBytes === 'number')
        && (!item.isPrivate || item.url === null);
    }),
}));

vi.mock('../src/api/media.api', () => ({
  mediaApi: {
    upload: vi.fn(),
    getBookingMediaContent: mocks.getBookingMediaContent,
  },
}));

vi.mock('../src/api/console-order-context.api', () => ({
  consoleOrderContextApi: { getConsoleOrderContext: mocks.getConsoleOrderContext },
}));

vi.mock('../src/stores/chat.store', () => ({
  useChatStore: () => ({
    openConversationForBooking: vi.fn(),
    toggleWidget: vi.fn(),
    conversations: [],
    selectConversation: vi.fn(),
  }),
}));
vi.mock('vue-router', () => ({
  useRoute: () => mocks.routeProxy.current,
  useRouter: () => ({ push: vi.fn() }),
}));

import TechnicianJobDetailPage from '../src/pages/technician/TechnicianJobDetailPage.vue';
import ConsoleOrderDetailPage from '../src/pages/console/ConsoleOrderDetailPage.vue';

const media = {
  id: 'private-media-1',
  url: null,
  isPrivate: true,
  legacyInsecure: false,
  mimeType: 'image/jpeg',
  sizeBytes: 42,
};

const activeJob = {
  id: 'job-1',
  bookingId: 'booking-1',
  code: 'SO-1',
  status: 'ACCEPTED',
  paymentStatus: 'UNPAID',
  laborTotal: 0,
  partsTotal: 0,
  grandTotal: 0,
  customerPhone: '000',
  addressSummary: 'District 1',
};

const fullBooking = (id = 'booking-1') => ({
  id,
  customerId: 'customer-1',
  serviceId: 'service-1',
  addressId: 'address-1',
  serviceName: 'Sửa điều hoà',
  addressSummary: 'District 1',
  description: 'Không lạnh',
  preferredAt: '2026-09-23T08:00:00.000Z',
  urgency: 'NORMAL',
  status: 'MATCHED',
  createdAt: '2026-09-22T08:00:00.000Z',
  media: [media],
});

const consoleOrder = (bookingId = 'booking-console') => ({
  id: 'order-1',
  code: 'SO-CONSOLE-1',
  bookingId,
  status: 'UNDER_REPAIR',
  scheduledAt: null,
  laborTotal: 100,
  partsTotal: 200,
  grandTotal: 300,
  paymentStatus: 'UNPAID',
  createdAt: null,
  updatedAt: null,
});

const stubs = {
  FhButton: true,
  FhCard: true,
  FhStatusPill: true,
  FhCostBreakdown: true,
  FhMoney: true,
  FhTimeline: true,
};

beforeEach(() => {
  setActivePinia(createPinia());
  useAuthStore().setAuth('staff-test-token', {
    id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role: UserRole.ADMIN, status: 'active',
  });
  mocks.getTechnicianOrder.mockReset().mockResolvedValue(activeJob);
  mocks.getCashSettlement.mockReset().mockResolvedValue(null);
  mocks.getAdditionalCosts.mockReset().mockResolvedValue([]);
  mocks.uploadEvidence.mockReset();
  mocks.getEvidence.mockReset().mockResolvedValue([]);
  mocks.getBooking.mockReset().mockResolvedValue(fullBooking());
  mocks.getBookingMediaContent.mockReset().mockResolvedValue(new Blob(['private'], { type: 'image/jpeg' }));
  mocks.getConsoleOrderContext.mockReset().mockResolvedValue(consoleOrder());
  if (!mocks.routeProxy.current) {
    mocks.routeProxy.current = reactive({ params: { id: 'job-1' } });
  } else {
    mocks.routeProxy.current.params.id = 'job-1';
  }
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:b3b2-preview'),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('technician ServiceOrder private media access', () => {
  // The customer's media sits inside the job summary card, so the card renders its slot.
  const pickerStubs = { ...stubs, FhCard: { template: '<section><slot /></section>' } };
  it('shows private media only for an active assigned winner with a full Booking response', async () => {
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();

    expect(mocks.getBooking).toHaveBeenCalledWith('booking-1');
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(true);
    wrapper.unmount();
  });

  // Before photos come from the camera only (PO 11/10/2026): the tile opens CameraCapture, never a file input.
  const cameraStubs = {
    ...pickerStubs,
    CameraCapture: { name: 'CameraCapture', props: ['mode', 'title'], emits: ['capture', 'close'], template: '<div data-testid="camera-capture" :data-mode="mode" />' },
  };
  const closeCamera = async (wrapper: ReturnType<typeof mount>) => {
    wrapper.findComponent({ name: 'CameraCapture' }).vm.$emit('close');
    await flushPromises();
  };

  it('opens the BEFORE camera only after verified check-in with the face photo; no file input, no upload on open', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      ...activeJob, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 0,
    });
    mocks.getEvidence.mockResolvedValue([{ id: 'face-1', type: 'checkin_face', mediaUrl: 'https://img.test/face.jpg' }]);
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: cameraStubs } });
    await flushPromises();
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    const picker = wrapper.get('[data-testid="before-evidence-picker"]');
    expect(picker.attributes('aria-disabled')).toBe('false');
    expect(wrapper.find('[data-testid="camera-capture"]').exists()).toBe(false);
    await picker.trigger('click');
    expect(wrapper.get('[data-testid="camera-capture"]').attributes('data-mode')).toBe('product');
    await closeCamera(wrapper);
    expect(wrapper.find('[data-testid="camera-capture"]').exists()).toBe(false);
    await picker.trigger('keydown.enter');
    expect(wrapper.get('[data-testid="camera-capture"]').attributes('data-mode')).toBe('product');
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    expect(mocks.uploadEvidence).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not open the BEFORE camera before verified check-in', async () => {
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: cameraStubs } });
    await flushPromises();
    const picker = wrapper.get('[data-testid="before-evidence-picker"]');
    expect(picker.attributes('aria-disabled')).toBe('true');
    expect(picker.attributes('tabindex')).toBe('-1');
    await picker.trigger('click');
    await picker.trigger('keydown.enter');
    expect(wrapper.find('[data-testid="camera-capture"]').exists()).toBe(false);
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    expect(mocks.uploadEvidence).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not open the BEFORE camera after check-in while the face photo is missing', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      ...activeJob, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 0,
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: cameraStubs } });
    await flushPromises();
    const picker = wrapper.get('[data-testid="before-evidence-picker"]');
    expect(picker.attributes('aria-disabled')).toBe('true');
    expect(picker.attributes('tabindex')).toBe('-1');
    await picker.trigger('click');
    expect(wrapper.find('[data-testid="camera-capture"]').exists()).toBe(false);
    expect(mocks.uploadEvidence).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('renders the persisted fixed-price Booking snapshot instead of a new quotation form', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      ...activeJob, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 1,
      pricingMode: 'fixed_price', fixedUnitPrice: 85000, quantity: 2,
      scopeDescription: 'Dịch vụ niêm yết đã chọn',
    });
    const priceStubs = { ...pickerStubs, FhMoney: { props: ['amount'], template: '<span>{{ amount }}</span>' } };
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: priceStubs } });
    await flushPromises();
    const fixed = wrapper.get('[data-testid="fixed-price-order-summary"]');
    expect(fixed.text()).toContain('Dịch vụ niêm yết đã chọn');
    expect(wrapper.get('[data-testid="fixed-price-breakdown"]').text()).toContain('170000');
    expect(wrapper.find('[data-testid="fixed-price-auto-start"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Gửi báo giá cho khách duyệt');
    wrapper.unmount();
  });

  it('keeps the official quotation form for inspection-required jobs', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      ...activeJob, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 1,
      pricingMode: 'inspection_required',
    });
    const buttonsVisible = { ...pickerStubs, FhButton: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' } };
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: buttonsVisible } });
    await flushPromises();
    expect(wrapper.find('[data-testid="fixed-price-order-summary"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Gửi báo giá cho khách duyệt');
    wrapper.unmount();
  });

  it('does not invent a fixed price when Backend has no saved price snapshot', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      ...activeJob, status: 'EN_ROUTE', arrivalVerified: true, beforeEvidenceCount: 1,
      pricingMode: 'fixed_price', fixedUnitPrice: null, quantity: 1,
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="fixed-price-order-summary"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="fixed-price-breakdown"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Chưa có giá cố định đã lưu');
    wrapper.unmount();
  });
  it('does not fetch Booking media for historical former technicians', async () => {
    mocks.getTechnicianOrder.mockResolvedValueOnce({
      id: 'job-old', code: 'SO-OLD', status: 'ACCEPTED', historical: true,
      createdAt: '2026-01-01T00:00:00.000Z', completedAt: null, cancelledAt: null,
    });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();

    expect(mocks.getBooking).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['missing bookingId', { ...activeJob, bookingId: '' }, fullBooking()],
    ['failed full Booking GET', activeJob, new Error('403')],
    ['preview-only Booking response', activeJob, { ...fullBooking(), media: undefined }],
  ])('does not render private media for %s', async (_label, job, bookingResponse) => {
    mocks.getTechnicianOrder.mockResolvedValueOnce(job);
    mocks.getBooking.mockReset();
    if (bookingResponse instanceof Error) mocks.getBooking.mockRejectedValueOnce(bookingResponse);
    else mocks.getBooking.mockResolvedValueOnce(bookingResponse);
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(false);
    if (!job.bookingId) expect(mocks.getBooking).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('ignores a late Booking response after detail unmount', async () => {
    let resolveBooking!: (value: unknown) => void;
    mocks.getBooking.mockImplementationOnce(() => new Promise((resolve) => { resolveBooking = resolve; }));
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();
    wrapper.unmount();
    resolveBooking(fullBooking());
    await flushPromises();

    expect(document.body.querySelector('[data-testid="booking-media-viewer"]')).toBeNull();
  });

  it('ignores a late Booking response after navigating to another ServiceOrder', async () => {
    let resolveOldBooking!: (value: unknown) => void;
    mocks.getBooking.mockImplementationOnce(() => new Promise((resolve) => { resolveOldBooking = resolve; }));
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: pickerStubs } });
    await flushPromises();

    mocks.getTechnicianOrder.mockResolvedValueOnce({ ...activeJob, id: 'job-2', bookingId: 'booking-2' });
    mocks.getBooking.mockResolvedValueOnce(fullBooking('booking-2'));
    mocks.routeProxy.current!.params.id = 'job-2';
    await flushPromises();

    expect(mocks.getBooking).toHaveBeenNthCalledWith(2, 'booking-2');
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(true);
    resolveOldBooking(fullBooking('booking-1'));
    await flushPromises();

    expect(mocks.getBookingMediaContent).toHaveBeenCalledWith('booking-2', 'private-media-1');
    expect(mocks.getBookingMediaContent).not.toHaveBeenCalledWith('booking-1', 'private-media-1');
    wrapper.unmount();
  });
});

describe('staff console private media access', () => {
  it.each([UserRole.ADMIN, UserRole.SERVICE_MANAGER])('shows private media for authorized %s context', async (role) => {
    useAuthStore().setAuth('staff-test-token', {
      id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test',
      role, status: 'active',
    });
    mocks.getBooking.mockResolvedValueOnce(fullBooking('booking-console'));
    const wrapper = mount(ConsoleOrderDetailPage, { global: { stubs } });
    await flushPromises();

    expect(mocks.getConsoleOrderContext).toHaveBeenCalledWith('job-1', expect.objectContaining({
      accessToken: 'staff-test-token',
      signal: expect.any(AbortSignal),
    }));
    expect(mocks.getBooking).toHaveBeenCalledWith('booking-console');
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('does not fetch or show private media for other roles', async () => {
    useAuthStore().setAuth('technician-test-token', {
      id: 'tech-test-user', fullName: 'Technician Test', email: 'tech@example.test', role: UserRole.TECHNICIAN, status: 'active',
    });
    const wrapper = mount(ConsoleOrderDetailPage, { global: { stubs } });
    await flushPromises();

    expect(mocks.getBooking).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('clears private media when the authenticated role changes', async () => {
    mocks.getBooking.mockResolvedValueOnce(fullBooking('booking-console'));
    const wrapper = mount(ConsoleOrderDetailPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(true);

    useAuthStore().setAuth('technician-test-token', {
      id: 'tech-test-user', fullName: 'Technician Test', email: 'tech@example.test', role: UserRole.TECHNICIAN, status: 'active',
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(false);
    expect(mocks.getBooking).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it.each([
    ['missing bookingId', { ...consoleOrder(), bookingId: '' }, fullBooking()],
    ['failed full Booking GET', consoleOrder(), new Error('403')],
    ['preview-only Booking response', consoleOrder(), { ...fullBooking('booking-console'), media: undefined }],
  ])('does not render private media for %s', async (_label, context, bookingResponse) => {
    mocks.getConsoleOrderContext.mockResolvedValueOnce(context);
    mocks.getBooking.mockReset();
    if (bookingResponse instanceof Error) mocks.getBooking.mockRejectedValueOnce(bookingResponse);
    else mocks.getBooking.mockResolvedValueOnce(bookingResponse);
    const wrapper = mount(ConsoleOrderDetailPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="booking-media-viewer"]').exists()).toBe(false);
    if (!context.bookingId) expect(mocks.getBooking).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('ignores a late Booking response after console detail unmount', async () => {
    let resolveBooking!: (value: unknown) => void;
    mocks.getBooking.mockImplementationOnce(() => new Promise((resolve) => { resolveBooking = resolve; }));
    const wrapper = mount(ConsoleOrderDetailPage, { global: { stubs } });
    await flushPromises();
    wrapper.unmount();
    resolveBooking(fullBooking('booking-console'));
    await flushPromises();

    expect(document.body.querySelector('[data-testid="booking-media-viewer"]')).toBeNull();
  });
});
