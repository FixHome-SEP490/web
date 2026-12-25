import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { getCustomerOrderDisplayStatus } from '../src/utils/customer-order-display-status';

enableAutoUnmount(afterEach);

const { getOrder, getMyOrdersPage, getInvoice } = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getMyOrdersPage: vi.fn(),
  getInvoice: vi.fn(),
}));

vi.mock('../src/api/orders.api', () => ({
  ordersApi: new Proxy(
    { getOrder, getMyOrdersPage, getInvoice } as Record<string, unknown>,
    { get: (target, key: string) => target[key] ?? vi.fn().mockResolvedValue([]) },
  ),
}));
vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: {
    getMyBookingsPage: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10 }),
    getBooking: vi.fn().mockRejectedValue(new Error('not needed')),
  },
}));
vi.mock('../src/api/visit-groups.api', () => ({
  visitGroupsApi: { minePage: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10 }) },
}));
vi.mock('../src/api/booking-drafts.api', () => ({
  bookingDraftsApi: { getCurrent: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../src/api/part-requests.api', () => ({
  partRequestsApi: { getByOrderId: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../src/api/reviews.api', () => ({
  reviewsApi: { getByOrder: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../src/api/cash-intents.api', () => ({
  cashIntentsApi: { get: vi.fn().mockResolvedValue({ cashFirstEnabled: false, intent: null }), create: vi.fn(), cancel: vi.fn() },
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'o-336' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  RouterLink: { template: '<a><slot /></a>' },
}));

import CustomerOrdersPage from '../src/pages/customer/CustomerOrdersPage.vue';
import CustomerOrderDetailPage from '../src/pages/customer/CustomerOrderDetailPage.vue';

const tech = { id: 'tech-1', fullName: 'Nguyễn Văn Thợ' };

describe('Bug #336 getCustomerOrderDisplayStatus', () => {
  it('maps each core Backend status and supplementary state accurately', () => {
    expect(getCustomerOrderDisplayStatus({ status: 'ACCEPTED', technician: tech }).label).toBe('Đã nhận đơn');
    expect(getCustomerOrderDisplayStatus({ status: 'en_route', technician: tech, arrivalVerified: false }).label).toBe('Đang di chuyển');
    expect(getCustomerOrderDisplayStatus({ status: 'EN_ROUTE', technician: tech, arrivalVerified: true }).label).toBe('Đã đến nơi');
    expect(getCustomerOrderDisplayStatus({ status: 'EN_ROUTE', technician: tech, arrivalVerified: true, quotation: { status: 'sent' } }).label).toBe('Chờ duyệt báo giá');
    // Reported: nobody approves until the manager answers.
    expect(getCustomerOrderDisplayStatus({ status: 'EN_ROUTE', technician: tech, arrivalVerified: true, quotation: { status: 'sent', dispute: { status: 'OPEN' } } }).label).toBe('Báo giá đang được xem xét');
    expect(getCustomerOrderDisplayStatus({ status: 'EN_ROUTE', technician: tech, arrivalVerified: true, quotation: { status: 'sent', dispute: { status: 'REASONABLE' } } }).label).toBe('Chờ duyệt báo giá');
    expect(getCustomerOrderDisplayStatus({ status: 'UNDER_REPAIR', technician: tech }).label).toBe('Đang sửa chữa');
    expect(getCustomerOrderDisplayStatus({ status: 'UNDER_REPAIR', technician: tech, completionRequestedAt: '2026-12-03T10:00:00Z', customerConfirmed: false, paymentStatus: 'UNPAID' }).label).toBe('Chờ nghiệm thu');
    expect(getCustomerOrderDisplayStatus({ status: 'UNDER_REPAIR', technician: tech, completionRequestedAt: '2026-12-03T10:00:00Z', customerConfirmed: true, paymentStatus: 'UNPAID' }).label).toBe('Chờ thanh toán');
    expect(getCustomerOrderDisplayStatus({ status: 'UNDER_REPAIR', technician: tech, completionRequestedAt: '2026-12-03T10:00:00Z', customerConfirmed: true, paymentStatus: 'PAID' }).label).toBe('Đang hoàn tất');
    expect(getCustomerOrderDisplayStatus({ status: 'COMPLETED', technician: tech }).label).toBe('Hoàn thành');
    expect(getCustomerOrderDisplayStatus({ status: 'CANCELLED', technician: tech }).label).toBe('Đã hủy');
  });

  it('does not treat SUPERSEDED, APPROVED, or REJECTED quotations as Chờ duyệt báo giá', () => {
    for (const qStatus of ['SUPERSEDED', 'APPROVED', 'REJECTED', null, undefined]) {
      expect(
        getCustomerOrderDisplayStatus({
          status: 'EN_ROUTE',
          technician: tech,
          arrivalVerified: true,
          quotation: qStatus === undefined ? undefined : { status: qStatus },
        }).label,
      ).toBe('Đã đến nơi');
    }
  });

  it('respects strict priority order (workStopped > terminal > awaitingReplacement > stages)', () => {
    expect(
      getCustomerOrderDisplayStatus({
        status: 'UNDER_REPAIR',
        workStopped: true,
        completionRequestedAt: '2026-12-03T10:00:00Z',
        customerConfirmed: false,
      }).label,
    ).toBe('Đã dừng công việc');

    expect(
      getCustomerOrderDisplayStatus({
        status: 'EN_ROUTE',
        operationalDisposition: 'STOPPED',
        quotation: { status: 'SENT' },
      }).label,
    ).toBe('Đã dừng công việc');

    expect(
      getCustomerOrderDisplayStatus({
        status: 'COMPLETED',
        completionRequestedAt: '2026-12-03T10:00:00Z',
        customerConfirmed: false,
        paymentStatus: 'UNPAID',
      }).label,
    ).toBe('Hoàn thành');

    expect(
      getCustomerOrderDisplayStatus({
        status: 'CANCELLED',
        quotation: { status: 'SENT' },
      }).label,
    ).toBe('Đã hủy');

    expect(
      getCustomerOrderDisplayStatus({
        status: 'EN_ROUTE',
        technician: null,
      }).label,
    ).toBe('Đang tìm thợ thay thế');
  });

  it('handles null, undefined, and unknown enums safely', () => {
    expect(getCustomerOrderDisplayStatus(null)).toEqual({ status: 'UNKNOWN', label: 'Trạng thái chưa xác định' });
    expect(getCustomerOrderDisplayStatus(undefined)).toEqual({ status: 'UNKNOWN', label: 'Trạng thái chưa xác định' });
    expect(getCustomerOrderDisplayStatus({ status: 'SOME_NEW_ENUM' }).label).toBe('Trạng thái chưa xác định');
  });
});

describe('Bug #336 list & detail synchronization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    getInvoice.mockResolvedValue({ id: 'inv-1', grandTotal: 200000 });
  });

  const stubs = {
    RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
    'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' },
    FhButton: true,
    FhMoney: true,
    FhPagination: true,
    FhSkeleton: true,
    BookingNoticeBanner: true,
    BookingDraftBanner: true,
    RebookDialog: true,
    CustomerStopReplaceRequest: true,
    CustomerCancelledRebookAction: true,
    OrderComplaintPanel: true,
    WarrantyClaimCard: true,
    WarrantyClaimModal: true,
    ChatThread: true,
    MapTilerMap: true,
  };

  it.each([
    ['EN_ROUTE with SENT quote', { status: 'EN_ROUTE', arrivalVerified: true, quotation: { status: 'SENT' } }, 'Chờ duyệt báo giá'],
    ['UNDER_REPAIR awaiting acceptance', { status: 'UNDER_REPAIR', completionRequestedAt: '2026-12-03T10:00:00Z', customerConfirmed: false, paymentStatus: 'UNPAID' }, 'Chờ nghiệm thu'],
    ['UNDER_REPAIR awaiting payment', { status: 'UNDER_REPAIR', completionRequestedAt: '2026-12-03T10:00:00Z', customerConfirmed: true, paymentStatus: 'UNPAID' }, 'Chờ thanh toán'],
  ])('renders identical label between CustomerOrdersPage and CustomerOrderDetailPage (%s)', async (_name, extra, expectedLabel) => {
    const sample = {
      id: 'o-336',
      code: 'FH-336',
      bookingId: 'b-336',
      serviceName: 'Sửa điều hòa',
      customerName: 'Khách',
      customerPhone: '0900000000',
      addressSummary: 'Hà Nội',
      scheduledAt: '2026-12-03T10:00:00Z',
      createdAt: '2026-12-03T08:00:00Z',
      grandTotal: 200000,
      technician: tech,
      timeline: [],
      ...extra,
    };
    getMyOrdersPage.mockResolvedValue({ items: [sample], total: 1, page: 1, pageSize: 10 });
    getOrder.mockResolvedValue(sample);

    const listWrapper = mount(CustomerOrdersPage, { global: { stubs } });
    const detailWrapper = mount(CustomerOrderDetailPage, { global: { stubs } });
    await flushPromises();

    expect(listWrapper.text()).toContain(expectedLabel);
    expect(detailWrapper.get('[data-testid="order-status-pill"]').text()).toBe(expectedLabel);
  });
});
