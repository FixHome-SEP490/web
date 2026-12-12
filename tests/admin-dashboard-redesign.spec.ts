import './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ConsoleDashboard from '../src/pages/console/ConsoleDashboard.vue';
import AdminOrderStatusDonut from '../src/components/console/AdminOrderStatusDonut.vue';
import AdminOrderTrendChart from '../src/components/console/AdminOrderTrendChart.vue';
import { useAuthStore } from '../src/stores/auth.store';

const { getOperational, getConsoleOrders } = vi.hoisted(() => ({ getOperational: vi.fn(), getConsoleOrders: vi.fn() }));
vi.mock('../src/api/dashboard.api', () => ({ dashboardApi: { getOperational } }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getConsoleOrders } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const makeTrend = () => {
  const points = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 10, 12 + index)).toISOString().slice(0, 10);
    return { date: day, count: index === 0 ? 100 : index === 29 ? 3 : 1 };
  });
  return {
    timeZone: 'Asia/Ho_Chi_Minh',
    fromDate: points[0].date,
    toDateExclusive: '2026-12-12',
    points,
  };
};

const mockOps = (extra: Record<string, unknown> = {}) => ({
  ordersByStatus: [
    { status: 'under_repair', count: '8' },
    { status: 'completed', count: '123' },
    { status: 'cancelled', count: '87' },
  ],
  activeOrders: 8,
  matchingBookings: 0,
  pendingCancellations: 0,
  ...extra,
});

const recentOrder = {
  id: 'ord-1',
  code: 'FH-20261211-0001',
  status: 'UNDER_REPAIR',
  createdAt: '2026-12-11T06:00:00.000Z',
  scheduledAt: '2026-12-11T07:00:00.000Z',
  serviceName: 'Vệ sinh điều hòa',
  customerName: 'Khách hàng A',
  technicianName: 'Kỹ thuật viên A',
};

const asAdmin = () => {
  useAuthStore().setAuth('token', { id: 'admin-1', fullName: 'Admin FixHome', email: 'admin@fixhome.vn', role: 'ADMIN' } as never);
};

const mountedDashboards: Array<{ unmount: () => void }> = [];
afterEach(() => mountedDashboards.splice(0).forEach((wrapper) => wrapper.unmount()));

const mountDashboard = async () => {
  const wrapper = mount(ConsoleDashboard, {
    global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } },
  });
  mountedDashboards.push(wrapper);
  await flushPromises();
  return wrapper;
};

describe('Admin dashboard data and charts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    asAdmin();
  });

  it('keeps the four KPI cards backed by operational totals', async () => {
    getOperational.mockResolvedValue(mockOps({ orderTrend: makeTrend(), recentOrders: [recentOrder] }));
    const wrapper = await mountDashboard();
    expect(wrapper.text()).toContain('Tổng đơn');
    expect(wrapper.text()).toContain('Đang thực hiện');
    expect(wrapper.text()).toContain('Hoàn thành');
    expect(wrapper.text()).toContain('Đã hủy');
    expect(wrapper.text()).toContain('218');
    expect(wrapper.text()).toContain('123');
  });

  it('preserves donut totals and percentages', () => {
    const wrapper = mount(AdminOrderStatusDonut, { props: { completed: 123, active: 8, cancelled: 87 } });
    expect(wrapper.text()).toContain('218');
    expect(wrapper.text()).toContain('123 (56.4%)');
    expect(wrapper.text()).toContain('8 (3.7%)');
    expect(wrapper.text()).toContain('87 (39.9%)');
  });

  it('renders only server trend points and sums the selected ICT range', async () => {
    const wrapper = mount(AdminOrderTrendChart, { props: { orderTrend: makeTrend() } });
    expect(wrapper.find('svg').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="trend-point"]')).toHaveLength(7);
    expect(wrapper.get('[data-testid="trend-total"]').text()).toContain('9');
    await wrapper.get('select').setValue('14');
    expect(wrapper.findAll('[data-testid="trend-point"]')).toHaveLength(14);
    expect(wrapper.get('[data-testid="trend-total"]').text()).toContain('16');
    await wrapper.get('select').setValue('30');
    expect(wrapper.findAll('[data-testid="trend-point"]')).toHaveLength(30);
    expect(wrapper.get('[data-testid="trend-total"]').text()).toContain('131');
  });

  it('does not synthesize chart history or recent orders for an older response shape', async () => {
    getOperational.mockResolvedValue(mockOps());
    const wrapper = await mountDashboard();
    expect(wrapper.findComponent(AdminOrderTrendChart).findAll('[data-testid="trend-point"]')).toHaveLength(0);
    expect(wrapper.get('[data-testid="trend-unavailable"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="recent-orders-unavailable"]').exists()).toBe(true);
    expect(getConsoleOrders).not.toHaveBeenCalled();
  });

  it('shows an empty state only when the bounded recent list is explicitly empty', async () => {
    getOperational.mockResolvedValue(mockOps({ orderTrend: makeTrend(), recentOrders: [] }));
    const wrapper = await mountDashboard();
    expect(wrapper.text()).toContain('Không có đơn hàng gần đây.');
    expect(wrapper.find('[data-testid="recent-orders-unavailable"]').exists()).toBe(false);
  });

  it('renders bounded recent orders and preserves order links', async () => {
    getOperational.mockResolvedValue(mockOps({ orderTrend: makeTrend(), recentOrders: [recentOrder] }));
    const wrapper = await mountDashboard();
    expect(wrapper.text()).toContain('FH-20261211-0001');
    expect(wrapper.text()).toContain('Kỹ thuật viên A');
    expect(wrapper.text()).toContain('11/12/2026 14:00');
    const links = wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'));
    expect(links).toContain('/console/orders/ord-1');
    expect(links).toContain('/console/orders');
    expect(getConsoleOrders).not.toHaveBeenCalled();
  });

  it('reverifies on tab return, hides the previous result and keeps the selected chart range', async () => {
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    getOperational
      .mockResolvedValueOnce(mockOps({ recentOrders: [{ ...recentOrder, customerName: 'Previously visible customer' }], orderTrend: makeTrend() }))
      .mockResolvedValueOnce(mockOps({ orderTrend: makeTrend() }));
    const wrapper = await mountDashboard();
    expect(wrapper.text()).toContain('Previously visible customer');
    const trendRange = () => wrapper.findComponent(AdminOrderTrendChart).get('select');
    await trendRange().setValue('14');
    expect(trendRange().element.value).toBe('14');

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Previously visible customer');

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Previously visible customer');
    expect(trendRange().element.value).toBe('14');
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else Reflect.deleteProperty(document, 'visibilityState');
  });
});
