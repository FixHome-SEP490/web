import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types/auth.types';

// L02 (preview branch): the Service Manager's cancel shows the server preview, sends its token, and on a
// stale confirm closes and reads the order again, like any changed order. A failed preview keeps the old cancel.
const mocks = vi.hoisted(() => ({
  getConsoleOrderContext: vi.fn(),
  cancelOrder: vi.fn(),
  previewOrder: vi.fn(),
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
vi.mock('../src/api/cancel-preview.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/cancel-preview.api')>()),
  cancelPreviewApi: { order: mocks.previewOrder, visit: vi.fn() },
}));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking: vi.fn() }, isFullBookingWithMedia: () => false }));
vi.mock('vue-router', () => ({ useRoute: () => mocks.route, useRouter: () => ({ push: vi.fn() }) }));
import ConsoleOrderDetailPage from '../src/pages/console/ConsoleOrderDetailPage.vue';
import { readCancelPreview } from '../src/api/cancel-preview.api';

const order = (status: string) => ({
  id: 'order-1', code: 'FH-1', bookingId: '', status, scheduledAt: null, laborTotal: 0, partsTotal: 0, grandTotal: 0,
  paymentStatus: 'UNPAID', activeAssignmentId: 'assign-1' as string | null, visitGroupId: null, createdAt: null, updatedAt: null, timeline: [],
});
const preview = (overrides: Record<string, unknown> = {}) => readCancelPreview({
  scope: 'order', allowed: true, blockedReason: null, technicianHolds: true, ordersAffected: 1,
  orders: [{ orderId: 'order-1', status: 'accepted', activeAssignmentId: 'assign-1' }],
  penalty: { penaltyKnown: true, applies: false, subject: null, rule: 'STAFF_CANCEL_NO_POINTS', configuredPoints: null, pointsBefore: null, delta: null, pointsAfter: null, consequence: null },
  waivers: [], priorityBoostIfOnBehalf: true, snapshot: { expectedStatus: 'accepted', expectedAssignmentId: 'assign-1' },
  previewToken: 'b'.repeat(64), ...overrides,
})!;
const mountPage = async () => {
  const wrapper = mount(ConsoleOrderDetailPage, {
    global: {
      stubs: {
        FhCard: { template: '<section><slot /></section>' }, FhSkeleton: true, FhStatusPill: true, FhMoney: true,
        BookingMediaViewer: true, GroupStopIncidentsPanel: true, StoppedWorkFinancePanel: true, OrderAssignmentHistoryPanel: true,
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
const openAndConfirm = async (wrapper: Awaited<ReturnType<typeof mountPage>>) => {
  await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
  await flushPromises();
  await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Khách gọi tổng đài nhờ huỷ đơn');
  await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
  await flushPromises();
};

describe('Service Manager cancel with preview (L02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().setAuth('staff-test-token', {
      id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role: UserRole.SERVICE_MANAGER, status: 'active',
      permissions: ['order:read_related', 'order:cancel'],
    });
    mocks.getConsoleOrderContext.mockResolvedValue(order('accepted'));
  });

  it('shows the preview and sends its token with the cancel', async () => {
    mocks.previewOrder.mockResolvedValue(preview());
    mocks.cancelOrder.mockResolvedValue({});
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    await flushPromises();
    expect(mocks.previewOrder).toHaveBeenCalledWith('order-1');
    expect(wrapper.get('[data-testid="cancel-preview"]').text()).toContain('Đang có thợ giữ đơn này.');
    expect(wrapper.find('[data-testid="cancel-preview-boost"]').exists()).toBe(true);
    mocks.getConsoleOrderContext.mockResolvedValue(order('cancelled'));
    await wrapper.get('[data-testid="order-cancel-reason"]').setValue('Khách gọi tổng đài nhờ huỷ đơn');
    await wrapper.get('[data-testid="order-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách gọi tổng đài nhờ huỷ đơn', {
      onBehalfOfCustomer: false, expectedAssignmentId: 'assign-1', expectedStatus: 'accepted', previewToken: 'b'.repeat(64),
    });
  });

  it.each([
    [{ outcome: 'RELEASE', outcomeIfOnBehalf: 'REVIEW' }, 'chuyển Quản lý dịch vụ xem xét'],
    [{ outcome: 'RELEASE', outcomeIfOnBehalf: 'RELEASE' }, 'trả đủ về ví khách'],
    [{ outcome: 'RELEASE', outcomeIfOnBehalf: 'LATER' }, 'chuyển Quản lý dịch vụ xem xét'],
    [{ outcome: 'RELEASE' }, 'trả đủ về ví khách'],
  ])('says what happens to the guarantee when cancelling for the customer: %j', async (outcomes, onBehalf) => {
    mocks.previewOrder.mockResolvedValue(preview({ guarantee: { amountVnd: 50000, ...outcomes } }));
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-cancel-open"]').trigger('click');
    await flushPromises();
    const line = () => wrapper.get('[data-testid="cancel-preview-guarantee"]').text();
    expect(line()).toContain('trả đủ về ví khách');
    await wrapper.get('[data-testid="order-cancel-for-customer"]').setValue(true);
    expect(line()).toContain(onBehalf);
    await wrapper.get('[data-testid="order-cancel-for-customer"]').setValue(false);
    expect(line()).toContain('trả đủ về ví khách');
  });

  it('on CANCEL_PREVIEW_STALE closes, reads the order again and says it changed (no second confirm with an old snapshot)', async () => {
    mocks.previewOrder.mockResolvedValue(preview());
    mocks.cancelOrder.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } });
    const wrapper = await mountPage();
    // The technician changed while the dialog was open: the server sees it, the page reads it back.
    mocks.getConsoleOrderContext.mockResolvedValue({ ...order('accepted'), activeAssignmentId: 'assign-2' });
    await openAndConfirm(wrapper);
    expect(mocks.cancelOrder).toHaveBeenCalledTimes(1);
    expect(mocks.getConsoleOrderContext).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="order-cancel-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="order-cancel-notice"]').text()).toBe('Đơn đã thay đổi, vui lòng kiểm tra lại trước khi huỷ.');
    // Opening again takes the new technician into the snapshot and a fresh preview.
    mocks.cancelOrder.mockResolvedValue({});
    await openAndConfirm(wrapper);
    expect(mocks.cancelOrder).toHaveBeenLastCalledWith('order-1', 'Khách gọi tổng đài nhờ huỷ đơn', expect.objectContaining({ expectedAssignmentId: 'assign-2' }));
  });

  it('keeps the old cancel, with no token, when the preview fails', async () => {
    mocks.previewOrder.mockRejectedValue(new Error('offline'));
    mocks.cancelOrder.mockResolvedValue({});
    const wrapper = await mountPage();
    await openAndConfirm(wrapper);
    expect(wrapper.find('[data-testid="cancel-preview"]').exists()).toBe(false);
    expect(mocks.cancelOrder).toHaveBeenCalledWith('order-1', 'Khách gọi tổng đài nhờ huỷ đơn', {
      onBehalfOfCustomer: false, expectedAssignmentId: 'assign-1', expectedStatus: 'accepted',
    });
  });

  it('locks the confirm when the server says several technicians hold the order', async () => {
    mocks.previewOrder.mockResolvedValue(preview({ allowed: false, blockedReason: 'MULTIPLE_ACTIVE_ASSIGNMENTS' }));
    const wrapper = await mountPage();
    await openAndConfirm(wrapper);
    expect(wrapper.get('[data-testid="cancel-preview-blocked"]').text()).toContain('nhiều thợ cùng nhận');
    expect(wrapper.get('[data-testid="order-cancel-confirm"]').attributes('disabled')).toBeDefined();
    expect(mocks.cancelOrder).not.toHaveBeenCalled();
  });
});
