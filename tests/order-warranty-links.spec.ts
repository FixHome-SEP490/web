import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// SM UAT L05: "Bảo hành của đơn này" reads again when the page shows another order and when the server
// announces a warranty change of this order; a failed read is told apart from an order without claims.
const { getOrderWarrantyClaims } = vi.hoisted(() => ({ getOrderWarrantyClaims: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getOrderWarrantyClaims } }));
const resyncListeners = vi.hoisted(() => new Set<() => void>());
vi.mock('../src/services/live-updates', () => ({
  onResync: (listener: () => void) => { resyncListeners.add(listener); return () => resyncListeners.delete(listener); },
}));

import OrderWarrantyLinks from '../src/components/common/OrderWarrantyLinks.vue';
import { publishOrderChanges } from '../src/services/order-change-bus';

const claim = (id: string, status = 'submitted') => ({
  id, serviceOrderId: 'o1', warrantyCoverageId: null, status, description: '', evidenceRefs: null, submittedAfterExpiry: false,
  customerResponse: null, awaitingPrompt: null, resolutionNotes: null, submittedAt: '2026-12-20T03:00:00.000Z', resolvedAt: null, technician: null,
});
const change = (serviceOrderId: string, kinds?: string[]) => ({ serviceOrderId, bookingId: 'b', status: 'completed', ...(kinds ? { kinds } : {}) }) as never;
const stubs = { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' } };
const mounted: ReturnType<typeof mount>[] = [];
const mountLinks = (orderId = 'o1') => {
  const wrapper = mount(OrderWarrantyLinks, { props: { orderId, basePath: '/console/warranty' }, global: { stubs } });
  mounted.push(wrapper);
  return wrapper;
};

describe('OrderWarrantyLinks', () => {
  beforeEach(() => { vi.clearAllMocks(); resyncListeners.clear(); });
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    vi.useRealTimers();
  });

  it('lists the claims of the order as links and stays hidden for an order without claims', async () => {
    getOrderWarrantyClaims.mockResolvedValueOnce([claim('c1')]);
    const withClaims = mountLinks();
    await flushPromises();
    expect(getOrderWarrantyClaims).toHaveBeenCalledWith('o1');
    expect(withClaims.get('[data-testid="order-warranty-links"]').text()).toContain('Bảo hành của đơn này');
    expect(withClaims.get('a').attributes('href')).toBe('/console/warranty/c1');

    getOrderWarrantyClaims.mockResolvedValueOnce([]);
    const empty = mountLinks();
    await flushPromises();
    expect(empty.find('[data-testid="order-warranty-links"]').exists()).toBe(false);
  });

  it('says it is loading during the first read, apart from an order without claims and from a failed read', async () => {
    let finish!: (rows: unknown) => void;
    getOrderWarrantyClaims.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const wrapper = mountLinks();
    await flushPromises();
    expect(wrapper.get('[data-testid="order-warranty-links"]').attributes('aria-busy')).toBe('true');
    expect(wrapper.get('[data-testid="order-warranty-links-loading"]').text()).toBe('Đang tải bảo hành của đơn này…');
    expect(wrapper.find('[data-testid="order-warranty-links-error"]').exists()).toBe(false);
    finish([]);
    await flushPromises();
    // Read and empty: no block at all.
    expect(wrapper.find('[data-testid="order-warranty-links"]').exists()).toBe(false);

    // Another order: loading again, never the previous answer.
    getOrderWarrantyClaims.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await wrapper.setProps({ orderId: 'o2' });
    await flushPromises();
    expect(wrapper.find('[data-testid="order-warranty-links-loading"]').exists()).toBe(true);
    finish([claim('c2')]);
    await flushPromises();
    expect(wrapper.find('[data-testid="order-warranty-links-loading"]').exists()).toBe(false);
    expect(wrapper.findAll('a')).toHaveLength(1);
  });

  it('keeps the error on screen while "Thử lại" reads again', async () => {
    getOrderWarrantyClaims.mockRejectedValueOnce({ response: { status: 500 } });
    const wrapper = mountLinks();
    await flushPromises();
    let finish!: (rows: unknown) => void;
    getOrderWarrantyClaims.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await wrapper.get('[data-testid="order-warranty-links-error"] button').trigger('click');
    expect(wrapper.get('[data-testid="order-warranty-links-error"] button').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="order-warranty-links-loading"]').exists()).toBe(false);
    finish([]);
    await flushPromises();
    expect(wrapper.find('[data-testid="order-warranty-links"]').exists()).toBe(false);
  });

  it('says a failed read apart from no claim, and reads again on "Thử lại"', async () => {
    getOrderWarrantyClaims.mockRejectedValueOnce({ response: { status: 500 } });
    const wrapper = mountLinks();
    await flushPromises();
    expect(wrapper.get('[data-testid="order-warranty-links-error"]').text()).toContain('Chưa tải được bảo hành của đơn này');

    getOrderWarrantyClaims.mockResolvedValueOnce([claim('c1')]);
    await wrapper.get('[data-testid="order-warranty-links-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="order-warranty-links-error"]').exists()).toBe(false);
    expect(wrapper.findAll('a')).toHaveLength(1);

    // Not allowed to read them: the order page goes on without the block, as before.
    getOrderWarrantyClaims.mockRejectedValueOnce({ response: { status: 403 } });
    const forbidden = mountLinks();
    await flushPromises();
    expect(forbidden.find('[data-testid="order-warranty-links"]').exists()).toBe(false);
  });

  it('keeps the last list when a refresh fails and says it is not up to date', async () => {
    vi.useFakeTimers();
    getOrderWarrantyClaims.mockResolvedValueOnce([claim('c1')]);
    const wrapper = mountLinks();
    await flushPromises();
    getOrderWarrantyClaims.mockRejectedValueOnce(new Error('offline'));
    publishOrderChanges([change('o1', ['warranty'])]);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(wrapper.findAll('a')).toHaveLength(1);
    expect(wrapper.get('[data-testid="order-warranty-links-error"]').text()).toContain('đang hiện dữ liệu trước đó');
  });

  it('reads the new order when the page moves to another one, and never shows the old claims or a late old answer', async () => {
    let finishOld!: (rows: unknown) => void;
    getOrderWarrantyClaims.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    const wrapper = mountLinks('o1');
    await flushPromises();
    getOrderWarrantyClaims.mockResolvedValueOnce([claim('c-new')]);
    await wrapper.setProps({ orderId: 'o2' });
    await flushPromises();
    expect(getOrderWarrantyClaims).toHaveBeenLastCalledWith('o2');
    finishOld([claim('c-old')]);
    await flushPromises();
    const links = wrapper.findAll('a').map((a) => a.attributes('href'));
    expect(links).toEqual(['/console/warranty/c-new']);
  });

  it('reads again after a warranty change of this order or a reconnect, not for another order or another kind', async () => {
    vi.useFakeTimers();
    getOrderWarrantyClaims.mockResolvedValue([claim('c1')]);
    mountLinks('o1');
    await flushPromises();
    expect(getOrderWarrantyClaims).toHaveBeenCalledTimes(1);

    publishOrderChanges([change('o2', ['warranty'])]);
    publishOrderChanges([change('o1', ['invoice'])]);
    await vi.advanceTimersByTimeAsync(250);
    expect(getOrderWarrantyClaims).toHaveBeenCalledTimes(1);

    getOrderWarrantyClaims.mockResolvedValue([claim('c1', 'accepted'), claim('c2')]);
    publishOrderChanges([change('o1', ['warranty'])]);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(getOrderWarrantyClaims).toHaveBeenCalledTimes(2);

    for (const listener of [...resyncListeners]) listener();
    await vi.advanceTimersByTimeAsync(250);
    expect(getOrderWarrantyClaims).toHaveBeenCalledTimes(3);
  });
});
