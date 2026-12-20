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
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: vi.fn().mockRejectedValue(new Error('No live requests in console tests')) },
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
  paymentStatus: 'UNPAID', activeAssignmentId: 'assign-1' as string | null | undefined, visitGroupId: null as string | null, createdAt: null, updatedAt: null, timeline: [],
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
      permissions: ['order:read_related', 'order:cancel', 'compensation:decide'],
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
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách báo đã tự sửa được máy', {
      onBehalfOfCustomer: false, expectedAssignmentId: 'assign-1', expectedStatus: 'accepted',
    });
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
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách gọi tổng đài nhờ huỷ đơn', {
      onBehalfOfCustomer: true, expectedAssignmentId: 'assign-1', expectedStatus: 'en_route',
    });
    // Opening the dialog again starts unticked.
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    expect((wrapper.get('[data-testid="order-cancel-for-customer"]').element as HTMLInputElement).checked).toBe(false);
  });

  const confirmCancel = async (wrapper: Awaited<ReturnType<typeof mountPage>>) => {
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Thợ báo không tới được hôm nay');
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    await flushPromises();
  };

  it.each([
    ['CONFLICT', 'Đơn đã thay đổi, vui lòng kiểm tra lại'],
    ['ORDER_INVALID_TRANSITION', 'Không thể huỷ đơn này tại đây'],
  ])('re-reads the order after a 409 %s and never resends', async (code, text) => {
    mocks.cancelOrder.mockRejectedValue({ response: { status: 409, data: { code } } });
    const wrapper = await mountPage();
    await confirmCancel(wrapper);
    expect(wrapper.find('[data-testid="order-cancel-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="order-cancel-notice"]').text()).toContain(text);
    expect(mocks.cancelOrder).toHaveBeenCalledTimes(1);
    expect(mocks.getConsoleOrderContext).toHaveBeenCalledTimes(2);
  });

  it('keeps the dialog open when the server refuses the input', async () => {
    mocks.cancelOrder.mockRejectedValue({ response: { status: 422, data: { message: 'Lý do chưa hợp lệ.' } } });
    const wrapper = await mountPage();
    await confirmCancel(wrapper);
    expect(wrapper.get('[data-testid="order-cancel-dialog"] [role="alert"]').text().length).toBeGreaterThan(0);
  });

  it.each([['cancelled', 'Đã huỷ đơn'], ['accepted', 'Chưa xác nhận được kết quả huỷ']])(
    'reports what the server shows after a lost response: %s', async (status, text) => {
      mocks.cancelOrder.mockImplementation(async () => {
        mocks.getConsoleOrderContext.mockResolvedValue(order(status));
        throw new Error('timeout');
      });
      const wrapper = await mountPage();
      await confirmCancel(wrapper);
      expect(wrapper.text()).toContain(text);
      expect(mocks.cancelOrder).toHaveBeenCalledTimes(1);
    });

  it('drops a late result after the session changes', async () => {
    let finish!: (value: unknown) => void;
    mocks.cancelOrder.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const wrapper = await mountPage();
    await confirmCancel(wrapper);
    useAuthStore().setAuth('other-token', {
      id: 'other-manager', fullName: 'Other', email: 'other@example.test', role: UserRole.SERVICE_MANAGER, status: 'active',
      permissions: ['order:read_related', 'order:cancel'],
    });
    await flushPromises();
    finish({});
    await flushPromises();
    expect(wrapper.find('[data-testid="order-cancel-dialog"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Đã huỷ đơn');
  });

  it('warns that the customer is waiting, without blocking the manager', async () => {
    mocks.getConsoleOrderContext.mockResolvedValue({
      ...order('accepted'), delayNotice: { minutes: 60, decision: 'wait', waitUntil: '2026-12-16T08:30:00.000Z' },
    });
    mocks.cancelOrder.mockResolvedValue({});
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="order-delay-notice"]').text()).toContain('Khách đồng ý đợi đến');
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    expect(wrapper.get('[data-testid="order-cancel-delay-warning"]').text()).toContain('15:30');
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Đã gọi khách và khách đồng ý huỷ');
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.cancelOrder).toHaveBeenCalledTimes(1);
  });

  it('sends an explicit null when the order has no technician', async () => {
    mocks.getConsoleOrderContext.mockResolvedValue({ ...order('accepted'), activeAssignmentId: null });
    mocks.cancelOrder.mockResolvedValue({});
    await confirmCancel(await mountPage());
    expect(mocks.cancelOrder.mock.calls[0][2]).toMatchObject({ expectedAssignmentId: null });
  });

  it.each([
    ['the assignment is unknown', { activeAssignmentId: undefined }],
    ['the order belongs to a visit', { visitGroupId: 'visit-1' }],
  ])('offers no cancel when %s', async (_name, change) => {
    mocks.getConsoleOrderContext.mockResolvedValue({ ...order('accepted'), ...change });
    expect((await mountPage()).find('[data-testid="order-cancel-open"]').exists()).toBe(false);
  });

  it.each(['under_repair', 'completed', 'cancelled'])('offers no cancel on a %s order', async (status) => {
    mocks.getConsoleOrderContext.mockResolvedValue(order(status));
    const wrapper = await mountPage();
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
  });

  it.each([
    ['accepted', 'visit-1', 'Không thể huỷ riêng'],
    ['under_repair', null, 'Đơn đang sửa chữa'],
  ] as const)('explains the unavailable action on %s without requiring the support permission', async (status, visitGroupId, line) => {
    mocks.getConsoleOrderContext.mockResolvedValue({ ...order(status), visitGroupId });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="order-cancel-guidance"]').text()).toContain(line);
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="order-support-link"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Mở yêu cầu hỗ trợ');
    expect(wrapper.text()).toContain('Xem huỷ đơn');
    expect(mocks.cancelOrder).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('offers no cancel to the admin on this page', async () => {
    useAuthStore().setAuth('staff-test-token', {
      id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role: UserRole.ADMIN, status: 'active',
    });
    const wrapper = await mountPage();
    expect(wrapper.find('[data-testid="order-cancel-open"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Xem huỷ đơn');
    expect(wrapper.find('[data-testid="order-cancel-guidance"]').exists()).toBe(false);
  });
});
