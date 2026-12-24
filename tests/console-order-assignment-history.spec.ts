import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types/auth.types';

// L02: "Thợ từng phụ trách" on the staff order detail, and no "dispatching" text on a cancelled order.
const mocks = vi.hoisted(() => ({
  getConsoleOrderContext: vi.fn(),
  getAssignmentHistory: vi.fn(),
  route: { params: { id: 'order-1' } },
}));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: vi.fn().mockRejectedValue(new Error('No live requests in console tests')) },
}));
vi.mock('../src/api/console-order-context.api', () => ({
  consoleOrderContextApi: { getConsoleOrderContext: mocks.getConsoleOrderContext },
}));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getAssignmentHistory: mocks.getAssignmentHistory } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking: vi.fn() }, isFullBookingWithMedia: () => false }));
vi.mock('vue-router', () => ({ useRoute: () => mocks.route, useRouter: () => ({ push: vi.fn() }) }));
import ConsoleOrderDetailPage from '../src/pages/console/ConsoleOrderDetailPage.vue';

const order = (status: string, activeAssignmentId: string | null = null) => ({
  id: 'order-1', code: 'FH-1', bookingId: '', status, scheduledAt: null, laborTotal: 0, partsTotal: 0, grandTotal: 0,
  paymentStatus: 'UNPAID', activeAssignmentId, visitGroupId: null, createdAt: null, updatedAt: null, timeline: [],
});
const history = {
  currentAssignmentId: null,
  assignments: [
    { id: 'as-2', technicianId: 't2', technicianName: 'Thợ Hai', assignedAt: '2026-12-21T01:00:00Z', unassignedAt: '2026-12-21T04:00:00Z', isActive: false },
    { id: 'as-1', technicianId: 't1', technicianName: 'Thợ Một', assignedAt: '2026-12-20T01:00:00Z', unassignedAt: '2026-12-20T02:00:00Z', isActive: false },
  ].sort((a, b) => a.assignedAt.localeCompare(b.assignedAt)),
  cancellations: [
    { id: 'c-old', actor: 'customer', actorName: null, createdAt: '2026-12-19T01:00:00Z', assignmentAtCancel: { status: 'not_recorded', assignmentId: null, technicianId: null, technicianName: null, assignedAt: null, unassignedAt: null } },
    { id: 'c-1', actor: 'customer', actorName: null, createdAt: '2026-12-21T04:00:00Z', assignmentAtCancel: { status: 'recorded', assignmentId: 'as-2', technicianId: 't2', technicianName: 'Thợ Hai', assignedAt: null, unassignedAt: null } },
  ],
};
const signIn = (permissions: string[], role = UserRole.SERVICE_MANAGER) => useAuthStore().setAuth('staff-test-token', {
  id: 'staff-test-user', fullName: 'Staff Test', email: 'staff@example.test', role, status: 'active', permissions,
});
const mountPage = async () => {
  const wrapper = mount(ConsoleOrderDetailPage, {
    global: {
      stubs: {
        FhCard: { template: '<section><slot /></section>' }, FhSkeleton: true, FhStatusPill: true, FhMoney: true,
        BookingMediaViewer: true, GroupStopIncidentsPanel: true, StoppedWorkFinancePanel: true, SmPartDeclarationsPanel: true, SmFinanceTracePanel: true,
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

describe('Staff order detail: technicians who held the order (L02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    signIn(['order:read_related']);
    mocks.getConsoleOrderContext.mockResolvedValue(order('cancelled'));
    mocks.getAssignmentHistory.mockResolvedValue(history);
  });

  it('lists every technician oldest first and marks the one holding the order at cancel', async () => {
    const wrapper = await mountPage();
    expect(mocks.getAssignmentHistory).toHaveBeenCalledWith('order-1', expect.objectContaining({ accessToken: 'staff-test-token' }));
    const rows = wrapper.findAll('[data-testid="order-assignment-row"]').map((r) => r.text());
    expect(rows[0]).toContain('Thợ Một');
    expect(rows[1]).toContain('Thợ Hai');
    expect(rows[1]).toContain('Giữ đơn lúc huỷ');
    expect(rows[0]).not.toContain('Giữ đơn lúc huỷ');
    expect(wrapper.find('[data-testid="order-assignment-current"]').exists()).toBe(false);
    const notes = wrapper.findAll('[data-testid="order-assignment-cancel-note"]').map((n) => n.text());
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Không có dữ liệu lịch sử');
  });

  it('does not say the cancelled order is being dispatched', async () => {
    const wrapper = await mountPage();
    expect(wrapper.text()).not.toContain('Đang trong quá trình điều phối thợ');
    expect(wrapper.text()).not.toContain('Chưa phân công kỹ thuật viên');
    expect(wrapper.get('[data-testid="technician-card-cancelled"]').text()).toContain('Không còn thợ phụ trách');
  });

  it('marks the current assignment on a live order', async () => {
    mocks.getConsoleOrderContext.mockResolvedValue(order('accepted', 'as-2'));
    mocks.getAssignmentHistory.mockResolvedValue({ ...history, currentAssignmentId: 'as-2', cancellations: [] });
    const wrapper = await mountPage();
    const rows = wrapper.findAll('[data-testid="order-assignment-row"]');
    expect(rows[1].find('[data-testid="order-assignment-current"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Đang trong quá trình điều phối thợ');
  });

  it('does not ask without order:read_related', async () => {
    signIn([]);
    const wrapper = await mountPage();
    expect(mocks.getAssignmentHistory).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="order-assignment-history"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="technician-card-cancelled"]').text()).not.toContain('Thợ từng phụ trách');
  });

  it.each([
    [403, 'Bạn không có quyền xem lịch sử thợ của đơn này.'],
    [404, 'Không tìm thấy lịch sử thợ của đơn này.'],
    [500, 'Chưa tải được lịch sử thợ.'],
  ])('says so honestly on %i', async (status, text) => {
    mocks.getAssignmentHistory.mockRejectedValue({ response: { status } });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="order-assignment-history"]').text()).toContain(text);
    expect(wrapper.findAll('[data-testid="order-assignment-row"]')).toHaveLength(0);
  });

  it('retries after an error', async () => {
    mocks.getAssignmentHistory.mockRejectedValueOnce(new Error('offline'));
    const wrapper = await mountPage();
    await wrapper.get('[data-testid="order-assignment-history-retry"]').trigger('click');
    await flushPromises();
    expect(mocks.getAssignmentHistory).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('[data-testid="order-assignment-row"]')).toHaveLength(2);
  });

  it('says an order nobody took has no technician yet', async () => {
    mocks.getAssignmentHistory.mockResolvedValue({ currentAssignmentId: null, assignments: [], cancellations: [] });
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="order-assignment-history"]').text()).toContain('Đơn chưa có thợ nào nhận.');
  });
});
