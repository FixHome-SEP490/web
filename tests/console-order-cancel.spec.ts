import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types/auth.types';

// W-13 (PO 12/11/2026): a Service Manager cancels an order before repair starts, with a reason;
// an order under repair or finished offers no cancel. The server keeps the final say.
const mocks = vi.hoisted(() => ({
  getConsoleOrderContext: vi.fn(),
  cancelOrder: vi.fn(),
  route: { params: { id: 'order-1' } },
}));
vi.mock('../src/api/console-order-context.api', () => ({
  consoleOrderContextApi: { getConsoleOrderContext: mocks.getConsoleOrderContext },
}));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { cancelOrder: mocks.cancelOrder } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking: vi.fn() }, isFullBookingWithMedia: () => false }));
vi.mock('vue-router', () => ({ useRoute: () => mocks.route, useRouter: () => ({ push: vi.fn() }) }));
import ConsoleOrderDetailPage from '../src/pages/console/ConsoleOrderDetailPage.vue';

const order = (status: string) => ({
  id: 'order-1', code: 'FH-1', bookingId: '', status, scheduledAt: null, laborTotal: 0, partsTotal: 0, grandTotal: 0,
  paymentStatus: 'UNPAID', createdAt: null, updatedAt: null, timeline: [],
});
const mountPage = async () => {
  const wrapper = mount(ConsoleOrderDetailPage, {
    global: {
      stubs: {
        FhCard: { template: '<section><slot /></section>' }, FhSkeleton: true, FhStatusPill: true, FhMoney: true,
        BookingMediaViewer: true, GroupStopIncidentsPanel: true, StoppedWorkFinancePanel: true,
        ConsolePageHeader: { template: '<header><slot name="badges" /><slot name="actions" /></header>' },
        ConsoleLoadError: true, ConsoleMoreMenu: { template: '<div><slot /></div>' },
        ConsoleMenuItem: { template: '<button type="button"><slot /></button>' },
        'router-link': { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe('Service Manager cancels an order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().setAuth('staff-test-token', {
      id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role: UserRole.SERVICE_MANAGER, status: 'active',
      permissions: ['order:read_related', 'compensation:decide'],
    });
    mocks.getConsoleOrderContext.mockResolvedValue(order('accepted'));
  });

  it('asks for a reason, sends one cancel and reloads the order', async () => {
    mocks.cancelOrder.mockResolvedValue({});
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    expect(mocks.cancelOrder).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain('nhập lý do');
    mocks.getConsoleOrderContext.mockResolvedValue(order('cancelled'));
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('  Khách báo đã tự sửa được máy  ');
    const confirm = wrapper.get('[data-testid="order-cancel-confirm"]');
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')]);
    await flushPromises();
    expect(mocks.cancelOrder).toHaveBeenCalledTimes(1);
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách báo đã tự sửa được máy', { onBehalfOfCustomer: false });
    expect(wrapper.text()).toContain('Đã huỷ đơn');
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
  });

  it('marks a cancellation made at the customer request (PO 09/12/2026)', async () => {
    mocks.cancelOrder.mockResolvedValue({});
    mocks.getConsoleOrderContext.mockResolvedValue(order('en_route'));
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    expect(wrapper.text()).toContain('Huỷ theo yêu cầu của khách');
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Khách gọi tổng đài nhờ huỷ đơn');
    await wrapper.get('[data-testid="order-cancel-for-customer"]').setValue(true);
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách gọi tổng đài nhờ huỷ đơn', { onBehalfOfCustomer: true });
    // Opening the dialog again starts unticked.
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    expect((wrapper.get('[data-testid="order-cancel-for-customer"]').element as HTMLInputElement).checked).toBe(false);
  });

  it('shows the server refusal and keeps the dialog open', async () => {
    mocks.cancelOrder.mockRejectedValue({ response: { status: 409, data: { message: 'Đơn đã chuyển sang đang sửa.' } } });
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Thợ báo không tới được hôm nay');
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="order-cancel-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="order-cancel-dialog"] [role="alert"]').text().length).toBeGreaterThan(0);
  });

  it.each(['under_repair', 'completed', 'cancelled'])('offers no cancel on a %s order', async (status) => {
    mocks.getConsoleOrderContext.mockResolvedValue(order(status));
    const wrapper = await mountPage();
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
  });

  it('offers no cancel to the admin on this page', async () => {
    useAuthStore().setAuth('staff-test-token', {
      id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role: UserRole.ADMIN, status: 'active',
    });
    const wrapper = await mountPage();
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
  });
});
