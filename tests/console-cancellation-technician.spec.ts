import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// L02: the cancellations page names the technician who held the order at cancel only from the
// recorded assignment, filters by who cancelled or Boost pending, and shows whole-list counts.
const { getCancellationsPage } = vi.hoisted(() => ({ getCancellationsPage: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getCancellationsPage, reviewCancellation: vi.fn() } }));

import ConsoleCancellationsPage from '../src/pages/console/ConsoleCancellationsPage.vue';
import { useAuthStore } from '../src/stores/auth.store';

const row = (id: string, technicianAtCancel?: unknown, overrides: Record<string, unknown> = {}) => ({
  id, serviceOrderId: `order-${id}`, actor: 'customer', actorUserId: 'u', reason: 'Đổi ý', stateAtCancel: 'accepted',
  strikeApplied: false, compensationStatus: 'pending_review', reviewedByUserId: null, createdAt: '2026-12-20T03:00:00Z',
  actorName: 'Khách A', orderCode: `FH-${id}`, reputationDelta: null, technicianAtCancel, ...overrides,
});
const counts = { all: 12, byActor: { customer: 5, technician: 4, service_manager: 3, admin: 0 }, boostReviewPending: 2 };
const page = (items: unknown[], withCounts: unknown = counts) => ({ items, total: items.length, page: 1, pageSize: 20, counts: withCounts });

const mountPage = async () => {
  const wrapper = mount(ConsoleCancellationsPage, { global: { stubs: { RouterLink: RouterLinkStub, teleport: true } } });
  await flushPromises();
  return wrapper;
};

describe('Cancellations page: technician at cancel (L02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm-1', fullName: 'Quản lý', email: 'sm@test.vn', role: 'SERVICE_MANAGER', permissions: ['compensation:decide'] } as never);
  });

  it('says exactly what was recorded for each row and never guesses a technician', async () => {
    getCancellationsPage.mockResolvedValue(page([
      row('a', { status: 'recorded', assignmentId: 'as-1', technicianId: 't1', technicianName: 'Thợ Một', assignedAt: '2026-12-20T01:00:00Z', unassignedAt: '2026-12-20T03:00:00Z' }),
      row('b', { status: 'mismatch', assignmentId: 'as-x', technicianId: null, technicianName: null, assignedAt: null, unassignedAt: null }),
      row('c', { status: 'none_at_cancel', assignmentId: null, technicianId: null, technicianName: null, assignedAt: null, unassignedAt: null }),
      row('d', { status: 'not_recorded', assignmentId: null, technicianId: null, technicianName: null, assignedAt: null, unassignedAt: null }),
      row('e', undefined, { actor: 'technician', actorName: 'Thợ Hai' }),
    ]));
    const wrapper = await mountPage();
    const cells = wrapper.findAll('[data-testid="cancellation-technician"]').map((cell) => cell.text());
    expect(cells[0]).toContain('Thợ Một');
    expect(cells[0]).toContain('Nhận');
    expect(cells[0]).toContain('Rời');
    expect(cells[1]).toContain('Dữ liệu thợ không khớp đơn');
    expect(cells[2]).toBe('Lúc huỷ không có thợ giữ đơn');
    expect(cells[3]).toBe('Không có dữ liệu lịch sử');
    // A technician who cancelled is the actor, not proof of who held the order.
    expect(cells[4]).toBe('Không có dữ liệu lịch sử');
    expect(wrapper.text()).not.toContain('as-x');
  });

  it('links each order code to the order detail', async () => {
    getCancellationsPage.mockResolvedValue(page([row('a')]));
    const wrapper = await mountPage();
    const link = wrapper.getComponent(RouterLinkStub);
    expect(link.props('to')).toBe('/console/orders/order-a');
    expect(link.text()).toBe('FH-a');
  });

  it('shows the whole-list counts on the cards and filters with the server names', async () => {
    getCancellationsPage.mockResolvedValue(page([row('a')]));
    const wrapper = await mountPage();
    expect(getCancellationsPage).toHaveBeenLastCalledWith(1, 20, {});
    expect(wrapper.get('[data-testid="cancellation-tab-all"]').text()).toMatch(/^Tất cả\s*12$/);
    expect(wrapper.get('[data-testid="cancellation-tab-admin"]').text()).toMatch(/^Quản trị huỷ\s*0$/);
    expect(wrapper.get('[data-testid="cancellation-tab-boost"]').text()).toMatch(/^Chờ xét Boost\s*2$/);

    getCancellationsPage.mockResolvedValue(page([]));
    await wrapper.get('[data-testid="cancellation-tab-technician"]').trigger('click');
    await flushPromises();
    expect(getCancellationsPage).toHaveBeenLastCalledWith(1, 20, { actor: 'technician' });
    expect(wrapper.text()).toContain('Không có đơn huỷ nào trong mục này.');

    await wrapper.get('[data-testid="cancellation-tab-boost"]').trigger('click');
    await flushPromises();
    expect(getCancellationsPage).toHaveBeenLastCalledWith(1, 20, { boostPending: true });
  });

  it('shows no number on the cards when the server sends no counts', async () => {
    getCancellationsPage.mockResolvedValue(page([row('a')], null));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="cancellation-tab-all"]').text()).toMatch(/^Tất cả\s*—$/);
    expect(wrapper.get('[data-testid="cancellation-tab-boost"]').text()).toMatch(/^Chờ xét Boost\s*—$/);
  });
});
