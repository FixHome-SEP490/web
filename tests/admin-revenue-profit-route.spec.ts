import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

// P2-04 (30/12/2026): the profit detail follows ?profit=1 on the same page, back and forward included.
const { report } = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock('../src/api/admin-revenue.api', async (original) => ({ ...(await original<object>()), adminRevenueApi: { report } }));
import AdminRevenuePage from '../src/pages/console/admin/AdminRevenuePage.vue';
import { EMPTY_REVENUE_SUMMARY } from '../src/api/admin-revenue.api';

const PATH = '/console/admin/revenue';
async function open(url: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: PATH, component: AdminRevenuePage }, { path: '/:rest(.*)', component: { template: '<i />' } }] });
  await router.push(url);
  const w = mount(AdminRevenuePage, { global: { plugins: [router] } });
  await flushPromises();
  const navigations: string[] = [];
  router.afterEach((to) => { navigations.push(to.fullPath); });
  const back = async (steps: number) => { router.go(steps); await flushPromises(); await new Promise((r) => setTimeout(r)); await flushPromises(); };
  return { w, router, navigations, back, shown: () => w.find('[data-testid="revenue-profit-detail"]').exists() };
}

describe('revenue profit detail and the address', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    report.mockResolvedValue({ rows: [], page: 1, total: 0, totalPages: 0, from: '', to: '', trend: [], summary: { ...EMPTY_REVENUE_SUMMARY } });
  });

  it('opens and closes when the address changes on the same page, with back and forward', async () => {
    const { w, router, navigations, back, shown } = await open(PATH);
    expect(shown()).toBe(false);
    await router.push(`${PATH}?profit=1`);
    await flushPromises();
    expect(shown()).toBe(true);
    await router.push(PATH);
    await flushPromises();
    expect(shown()).toBe(false);
    await back(-1);
    expect(shown()).toBe(true);
    await back(1);
    expect(shown()).toBe(false);
    // Only the navigations asked for: the page never answers one with another.
    expect(navigations).toEqual([`${PATH}?profit=1`, PATH, `${PATH}?profit=1`, PATH]);
    // The figures were read once: this only shows or hides a detail.
    expect(report).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('a click keeps the address in step, so the same link opens the detail again', async () => {
    const { w, router, navigations, shown } = await open(`${PATH}?profit=1`);
    expect(shown()).toBe(true);
    await w.get('[data-testid="revenue-profit-card"]').trigger('click');
    await flushPromises();
    expect(shown()).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe(PATH);
    await router.push(`${PATH}?profit=1`);
    await flushPromises();
    expect(shown()).toBe(true);
    expect(navigations).toEqual([PATH, `${PATH}?profit=1`]);
    w.unmount();
  });

  it('keeps the uncollected fees filter in the address when both are clicked in a row', async () => {
    const { w, router, shown } = await open(PATH);
    await Promise.all([
      w.get('[data-testid="revenue-unpaid-card"]').trigger('click'),
      w.get('[data-testid="revenue-profit-card"]').trigger('click'),
    ]);
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ unpaid: '1', profit: '1' });
    expect(shown()).toBe(true);
    w.unmount();
  });
});
