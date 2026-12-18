import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const { readRepairFailureSources, push } = vi.hoisted(() => ({ readRepairFailureSources: vi.fn(), push: vi.fn() }));
vi.mock('../src/api/failed-repair.api', () => ({ readRepairFailureSources }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));

import CustomerCancelledRebookAction from '../src/components/customer/CustomerCancelledRebookAction.vue';

// B02: the customer's own case as GET /support/cases/mine returns it for a case the technician opened.
// It carries no bookingId and no resolutionCode; only nextStep says it waits for the customer's new booking.
const technicianOpenedCase = {
  id: '44444444-4444-4444-8444-444444444444',
  caseType: 'technician_replacement',
  status: 'resolved',
  bookingId: null,
  serviceOrderId: '55555555-5555-4555-8555-555555555555',
  reason: 'Kỹ thuật viên không thể tiếp tục sửa chữa.',
  description: null,
  resolutionReason: 'Đơn đã kết thúc để bạn đặt lịch mới.',
  evidenceRefs: null,
  isUrgent: false,
  respondBy: null,
  resolvedAt: '2026-12-18T08:00:00.000Z',
  createdAt: '2026-12-18T07:00:00.000Z',
  updatedAt: '2026-12-18T08:00:00.000Z',
  waitingOn: 'customer',
  nextStep: 'CONFIRM_REBOOK',
  rebookBookingId: '66666666-6666-4666-8666-666666666666',
};

describe('CustomerCancelledRebookAction with the real mine DTO (B02)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    readRepairFailureSources.mockResolvedValue(null);
  });

  it('opens the interruption wizard for a technician-opened case without resolutionCode', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: { success: true, statusCode: 200, message: 'OK',
      data: [technicianOpenedCase], meta: { page: 1, limit: 50, total: 1, totalPages: 1 } } });
    const wrapper = mount(CustomerCancelledRebookAction, { props: {
      bookingId: 'booking-1', orderId: technicianOpenedCase.serviceOrderId, status: 'CANCELLED',
    } });
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/mine', { params: { serviceOrderId: technicianOpenedCase.serviceOrderId, limit: 50 } });
    expect(wrapper.find('[data-testid="cancelled-rebook-legacy"]').exists()).toBe(false);
    await wrapper.get('[data-testid="cancelled-rebook-interrupted"]').trigger('click');
    // The draft of the server's booking, never the order's own booking.
    expect(push).toHaveBeenCalledWith({ path: '/app/bookings/new', query: { interruptionRebook: technicianOpenedCase.rebookBookingId } });
  });

  it('shows no rebook action while the server names no booking (older server or no draft yet)', async () => {
    const olderServer: Record<string, unknown> = { ...technicianOpenedCase };
    delete olderServer.rebookBookingId;
    apiClientMock.get.mockResolvedValueOnce({ data: { success: true, statusCode: 200, message: 'OK',
      data: [olderServer], meta: { page: 1, limit: 50, total: 1, totalPages: 1 } } });
    const wrapper = mount(CustomerCancelledRebookAction, { props: {
      bookingId: 'booking-1', orderId: technicianOpenedCase.serviceOrderId, status: 'CANCELLED',
    } });
    await flushPromises();
    expect(wrapper.find('[data-testid="cancelled-rebook-interrupted"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="cancelled-rebook-legacy"]').exists()).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});
