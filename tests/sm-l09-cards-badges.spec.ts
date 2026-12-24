import './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { ordersApi } from '../src/api/orders.api';
import { catalogApi } from '../src/api/catalog.api';
import { dashboardApi } from '../src/api/dashboard.api';
import { useAuthStore } from '../src/stores/auth';
import ConsoleOrdersPage from '../src/pages/console/ConsoleOrdersPage.vue';
import { withWorkBadges } from '../src/components/console/console-work-badges';
import { consoleNavigation } from '../src/components/console/console-navigation';
import type { WorkCounter, WorkCounterKey } from '../src/api/sm-console.api';
import { createTestQueryClient, installQueryClient } from './support/query-client';

// L09: small count cards never show a made-up 0, and a sidebar badge opens the list filtered to what it counts.
enableAutoUnmount(afterEach);

describe('L09 · repair order cards', () => {
  let pinia = createPinia();

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
    useAuthStore().setAuth('token-sm', {
      id: 'sm-1', fullName: 'Quản lý', email: 'sm-1@fixhome.vn', role: 'SERVICE_MANAGER', permissions: ['order:read_related'],
    } as never);
    vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
    vi.spyOn(ordersApi, 'getConsoleOrdersBoardPage').mockResolvedValue({ items: [], total: 7, page: 1, pageSize: 20 });
  });

  async function mountPage() {
    installQueryClient(createTestQueryClient());
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/orders', component: ConsoleOrdersPage },
      { path: '/console/orders/:id', component: { template: '<div />' } },
    ] });
    await router.push('/console/orders');
    await router.isReady();
    const wrapper = mount(ConsoleOrdersPage, {
      global: { plugins: [pinia, router], stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } },
    });
    await flushPromises();
    return { wrapper, router };
  }

  it('shows "Chưa tải được" on every card when the counts cannot be read, never 0', async () => {
    vi.spyOn(dashboardApi, 'getOperational').mockRejectedValue(new Error('offline'));
    const { wrapper } = await mountPage();
    for (const key of ['total', 'active', 'completed', 'cancelled']) {
      const card = wrapper.get(`[data-testid="orders-kpi-${key}"]`);
      expect(card.text()).toContain('Chưa tải được');
      expect(card.text()).not.toMatch(/(^|\D)0(\D|$)/);
    }
  });

  it('keeps "Chưa tải được" on the small line, never in the large number slot', async () => {
    vi.spyOn(dashboardApi, 'getOperational').mockRejectedValue(new Error('offline'));
    const { wrapper } = await mountPage();
    const card = wrapper.get('[data-testid="orders-kpi-total"]');
    const number = card.get('.font-num');
    expect(number.text()).not.toContain('Chưa tải được');
    expect(number.text()).toBe('—');
    expect(card.get('p').text()).toBe('Toàn hệ thống · Chưa tải được');
  });

  it('never borrows the filtered list total when the status counts are missing', async () => {
    // The list below holds 7 orders under its filters; the platform counts came back without statuses.
    vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
      activeOrders: 5, matchingBookings: 0, pendingCancellations: 0,
    } as never);
    const { wrapper } = await mountPage();
    for (const key of ['total', 'completed', 'cancelled']) {
      const card = wrapper.get(`[data-testid="orders-kpi-${key}"]`);
      expect(card.get('.font-num').text()).toBe('—');
      expect(card.text()).toContain('Chưa có dữ liệu');
      expect(card.text()).not.toMatch(/(^|\D)[07](\D|$)/);
    }
    expect(wrapper.get('[data-testid="orders-kpi-active"] .font-num').text()).toBe('5');
  });

  it('counts a status missing from a returned list as 0, and never uses the list total', async () => {
    vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
      ordersByStatus: [], activeOrders: 0, matchingBookings: 0, pendingCancellations: 0,
    });
    const { wrapper } = await mountPage();
    expect(wrapper.get('[data-testid="orders-kpi-total"] .font-num').text()).toBe('0');
    expect(wrapper.get('[data-testid="orders-kpi-total"]').text()).not.toContain('7');
    expect(wrapper.get('[data-testid="orders-kpi-cancelled"] .font-num').text()).toBe('0');
  });

  it('shows the platform-wide counts with their scope, and a card still filters the list', async () => {
    vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
      ordersByStatus: [{ status: 'completed', count: 5 }, { status: 'cancelled', count: 2 }, { status: 'accepted', count: 3 }],
      activeOrders: 3, matchingBookings: 0, pendingCancellations: 0,
    });
    const { wrapper, router } = await mountPage();
    const completed = wrapper.get('[data-testid="orders-kpi-completed"]');
    expect(completed.text()).toContain('5');
    expect(completed.text()).toContain('Toàn hệ thống');
    expect(wrapper.get('[data-testid="orders-kpi-cancelled"]').text()).toContain('2');
    expect(wrapper.text()).not.toContain('Chưa tải được');
    await completed.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.status).toBe('COMPLETED');
  });

  it('keeps the cards loading (no number) while the counts are on their way', async () => {
    vi.spyOn(dashboardApi, 'getOperational').mockReturnValue(new Promise(() => undefined));
    const { wrapper } = await mountPage();
    const card = wrapper.get('[data-testid="orders-kpi-total"]');
    expect(card.text()).not.toContain('Chưa tải được');
    expect(card.text()).not.toMatch(/(^|\D)0(\D|$)/);
  });
});

describe('L09 · sidebar badge opens the matching filter', () => {
  const smNav = () => consoleNavigation('SERVICE_MANAGER', ['user:read_all', 'technician_cooperation:read', 'support:read_all']);
  const counters = (values: Partial<Record<WorkCounterKey, WorkCounter>>) => (key: WorkCounterKey) => values[key] ?? null;
  const find = (groups: ReturnType<typeof withWorkBadges>, path: string) =>
    groups.flatMap((group) => group.items).find((item) => item.path === path);

  it('links each counted badge to the list filtered the same way', () => {
    const groups = withWorkBadges(smNav(), true, counters({
      unreadThreads: { state: 'ok', count: 3 },
      pendingProfileReviews: { state: 'ok', count: 2 },
      pendingReturns: { state: 'ok', count: 1 },
      pendingWarrantyClaims: { state: 'ok', count: 4 },
    }));
    expect(find(groups, '/console/support')).toMatchObject({ badge: '3', badgeTo: '/console/support?tab=inbox&iunread=1' });
    expect(find(groups, '/console/admin/profile-reviews')).toMatchObject({ badge: '2', badgeTo: '/console/admin/profile-reviews?card=WAITING_SKILL' });
    expect(find(groups, '/console/directory/technicians')).toMatchObject({ badge: '1', badgeTo: '/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED' });
    // The warranty queue has no filter in the address yet: its badge opens the page as is.
    expect(find(groups, '/console/warranty')?.badge).toBe('4');
    expect(find(groups, '/console/warranty')?.badgeTo).toBeUndefined();
  });

  it('no badge or a "!" badge keeps the ordinary link; no summary means no badge', () => {
    const groups = withWorkBadges(smNav(), true, counters({
      unreadThreads: { state: 'unavailable' },
      pendingReturns: { state: 'ok', count: 0 },
    }));
    expect(find(groups, '/console/support')).toMatchObject({ badge: '!', badgeTone: 'unknown' });
    expect(find(groups, '/console/support')?.badgeTo).toBeUndefined();
    expect(find(groups, '/console/directory/technicians')?.badge).toBeUndefined();
    expect(find(groups, '/console/directory/technicians')?.badgeTo).toBeUndefined();
    const hidden = withWorkBadges(smNav(), false, counters({ unreadThreads: { state: 'ok', count: 9 } }));
    expect(find(hidden, '/console/support')?.badge).toBeUndefined();
  });
});
