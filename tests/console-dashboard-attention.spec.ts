import './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const { getOperational, getConsoleOrders } = vi.hoisted(() => ({ getOperational: vi.fn(), getConsoleOrders: vi.fn() }));
vi.mock('../src/api/dashboard.api', () => ({ dashboardApi: { getOperational } }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getConsoleOrders } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
import ConsoleDashboard from '../src/pages/console/ConsoleDashboard.vue';
import { useAuthStore } from '../src/stores/auth.store';
import { sharedQueries, prefetchRoute } from '../src/lib/queries';
import { markChanged, refreshAfterChange } from '../src/lib/query-keys';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const mountedWrappers: Array<{ unmount: () => void }> = [];
let visibilityBeforeOverride: PropertyDescriptor | undefined;
let visibilityOverridden = false;
const mountTracked = (...args: Parameters<typeof mount>) => {
  const wrapper = mount(...args);
  mountedWrappers.push(wrapper);
  return wrapper;
};

afterEach(() => {
  mountedWrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  if (visibilityOverridden) {
    if (visibilityBeforeOverride) Object.defineProperty(document, 'visibilityState', visibilityBeforeOverride);
    else Reflect.deleteProperty(document, 'visibilityState');
    visibilityOverridden = false;
  }
});

const setDocumentVisibility = (value: DocumentVisibilityState) => {
  if (!visibilityOverridden) {
    visibilityBeforeOverride = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    visibilityOverridden = true;
  }
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });
};

const ops = (extra: Record<string, unknown> = {}) => ({
  ordersByStatus: [{ status: 'accepted', count: '2' }],
  activeOrders: 2,
  matchingBookings: 0,
  pendingCancellations: 0,
  ...extra,
});

const asRole = (role: string, permissions = ['support:read_all']) => {
  useAuthStore().setAuth('token', { id: 'u1', fullName: 'Quản lý', email: 'sm@test.vn', role, permissions } as never);
};

const mountPage = async () => {
  const wrapper = mountTracked(ConsoleDashboard, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
  await flushPromises();
  return wrapper;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('Manager overview: operational attention', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    asRole('service_manager');
  });

  it('keeps support counts separate and links to exact queue filters', async () => {
    getOperational.mockResolvedValue(ops({
      supportByStatus: { open: 5, inReview: 3, replacementOpen: 2, replacementInReview: 1 },
      openSupportCases: 8,
      openReplacementCases: 3,
      noDepartureCancellations7d: 2,
    }));
    const wrapper = await mountPage();
    const support = wrapper.get('[data-testid="ops-support-cases"]');
    expect(support.text()).toContain('8');
    expect(wrapper.get('[data-testid="ops-replacements"]').text()).toContain('3');
    const links = wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'));
    expect(links).toEqual(expect.arrayContaining([
      '/console/support?status=open',
      '/console/support?status=in_review',
      '/console/support?status=open&caseType=technician_replacement',
      '/console/support?status=in_review&caseType=technician_replacement',
    ]));
    expect(links).not.toContain('/console/cancellations');
    expect(wrapper.get('[data-testid="ops-no-departure"]').text()).toContain('2');
    expect(wrapper.find('[data-testid="attention-total"]').exists()).toBe(false);
    expect(getConsoleOrders).not.toHaveBeenCalled();
  });

  it('shows unavailable counts when the response does not authorize a support breakdown', async () => {
    getOperational.mockResolvedValue(ops({ openSupportCases: 5, openReplacementCases: 2 }));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('—');
    expect(wrapper.get('[data-testid="ops-replacements"]').text()).toContain('—');
    expect(wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to')))
      .not.toContain('/console/support?status=open');
  });

  it('keeps matching bookings and no-departure history as separate non-link counts without booking:read_all', async () => {
    getOperational.mockResolvedValue(ops({ matchingBookings: 4, noDepartureCancellations7d: 2 }));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="ops-matching"]').text()).toContain('4');
    expect(wrapper.get('[data-testid="ops-no-departure"]').text()).toContain('2');
    const links = wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'));
    expect(links).not.toContain('/console/bookings');
    expect(links).not.toContain('/console/matching?bucket=waiting');
  });

  it('links ops-matching to the read-only matching queue only with booking:read_all and preserves booking count', async () => {
    asRole('service_manager', ['support:read_all', 'booking:read_all']);
    getOperational.mockResolvedValue(ops({ matchingBookings: 7 }));
    const wrapper = await mountPage();
    const matchingRow = wrapper.get('[data-testid="ops-matching"]');
    expect(matchingRow.text()).toContain('7');
    const drillDown = matchingRow.get('[data-testid="ops-matching-link"]');
    expect(wrapper.findAllComponents(RouterLinkStub).find((link) => link.props('to') === '/console/matching?bucket=waiting')).toBeTruthy();
    expect(drillDown.text()).not.toContain('7');
    expect(matchingRow.get('[data-testid="ops-matching-scope-note"]').text()).toContain('yêu cầu đặt lịch');
    expect(matchingRow.get('[data-testid="ops-matching-scope-note"]').text()).toContain('nhiều thiết bị');
  });

  it('shows authorized admin support links without service-manager cancellation pages', async () => {
    setActivePinia(createPinia());
    asRole('admin');
    getOperational.mockResolvedValue(ops({
      supportByStatus: { open: 4, inReview: 0, replacementOpen: 1, replacementInReview: 0 },
      openSupportCases: 4,
      openReplacementCases: 1,
      noDepartureCancellations7d: 1,
    }));
    const wrapper = await mountPage();
    const links = wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'));
    expect(links).toContain('/console/support?status=open');
    expect(links).not.toContain('/console/cancellations');
    expect(wrapper.get('[data-testid="ops-replacements"]').text()).toContain('1');
  });

  it('gives only a manager the cancellation review row, opening the Boost tab (30/12/2026)', async () => {
    asRole('service_manager');
    getOperational.mockResolvedValue(ops({ pendingCancellations: 3 }));
    const sm = await mountPage();
    expect(sm.get('[data-testid="ops-cancellations"]').text()).toContain('3');
    expect(sm.findAllComponents(RouterLinkStub).map((link) => link.props('to'))).toContain('/console/cancellations?view=boost');

    setActivePinia(createPinia());
    asRole('admin');
    getOperational.mockResolvedValue(ops({ pendingCancellations: 3 }));
    const admin = await mountPage();
    expect(admin.find('[data-testid="ops-cancellations"]').exists()).toBe(false);
    expect(admin.findAllComponents(RouterLinkStub).map((link) => link.props('to'))).not.toContain('/console/cancellations?view=boost');
  });

  it('hides metrics after a forbidden dashboard read and allows retry', async () => {
    getOperational.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="console-load-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(false);
    getOperational.mockResolvedValueOnce(ops());
    await wrapper.get('[data-testid="console-load-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(true);
  });

  it('does not reuse an earlier permission-scoped dashboard after access is removed', async () => {
    getOperational
      .mockResolvedValueOnce(ops({ supportByStatus: { open: 49, inReview: 0, replacementOpen: 0, replacementInReview: 0 } }))
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('49');

    asRole('service_manager', []);
    await flushPromises();

    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="console-load-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('49');
  });

  it('does not prefetch the protected console dashboard on hover', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);

    prefetchRoute(client, '/console');
    await flushPromises();

    expect(getOperational).not.toHaveBeenCalled();
  });

  it('rechecks on reopen and rejects an earlier response even when the old cache is fresh', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const oldResponse = ops({
      supportByStatus: { open: 98765, inReview: 0, replacementOpen: 0, replacementInReview: 0 },
      recentOrders: [{ id: 'old', code: 'OLD-PRIVATE', status: 'OPEN', customerName: 'Old private customer', technicianName: 'Old private technician' }],
    });
    client.setQueryData(sharedQueries.consoleDashboard.key(), { ops: oldResponse });
    const oldRequest = deferred<ReturnType<typeof ops>>();
    const verifiedResponse = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(verifiedResponse.promise);

    const firstVisit = mountTracked(ConsoleDashboard, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(1);
    expect(firstVisit.text()).not.toContain('Old private customer');
    firstVisit.unmount();

    const reopened = mountTracked(ConsoleDashboard, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(reopened.text()).not.toContain('Old private customer');
    expect(reopened.text()).not.toContain('Old private technician');
    expect(reopened.text()).not.toContain('OLD-PRIVATE');

    verifiedResponse.resolve(ops());
    await flushPromises();
    expect(reopened.find('[data-testid="ops-attention"]').exists()).toBe(true);
    expect(reopened.get('[data-testid="ops-support-cases"]').text()).toContain('—');

    oldRequest.resolve(oldResponse);
    await flushPromises();
    expect(reopened.text()).not.toContain('Old private customer');
    expect(reopened.text()).not.toContain('Old private technician');
    expect(reopened.text()).not.toContain('OLD-PRIVATE');
    expect(reopened.get('[data-testid="ops-support-cases"]').text()).toContain('—');
  });

  it('rejects a pending dashboard result after switching to another account', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    setDocumentVisibility('visible');
    const previousAccountRead = deferred<ReturnType<typeof ops>>();
    const currentAccountRead = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(previousAccountRead.promise).mockReturnValueOnce(currentAccountRead.promise);

    const wrapper = await mountPage();
    expect(getOperational).toHaveBeenCalledTimes(1);

    useAuthStore().setAuth('token', {
      id: 'u2', fullName: 'Quản lý mới', email: 'other@test.vn', role: 'service_manager', permissions: ['support:read_all'],
    } as never);
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);

    previousAccountRead.resolve(ops({ recentOrders: [{ id: 'old', code: 'OLD-ACCOUNT', status: 'OPEN', customerName: 'Previous account customer' }] }));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Previous account customer');
    expect(wrapper.text()).not.toContain('OLD-ACCOUNT');

    currentAccountRead.resolve(ops({ recentOrders: [{ id: 'new', code: 'CURRENT-ACCOUNT', status: 'OPEN', customerName: 'Current account customer' }] }));
    await flushPromises();
    expect(wrapper.text()).toContain('Current account customer');
    expect(wrapper.text()).not.toContain('Previous account customer');
  });

  it('keeps cached dashboard data hidden while offline and verifies after reconnecting', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    client.setQueryData(sharedQueries.consoleDashboard.key(), {
      ops: ops({
        supportByStatus: { open: 98765, inReview: 0, replacementOpen: 0, replacementInReview: 0 },
        recentOrders: [{ id: 'old', code: 'OLD-PRIVATE', status: 'OPEN', customerName: 'Old private customer', technicianName: 'Old private technician' }],
      }),
    });
    const originalOnline = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    const wrapper = mountTracked(ConsoleDashboard, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
    await flushPromises();
    expect(getOperational).not.toHaveBeenCalled();
    expect(wrapper.text()).not.toContain('Old private customer');
    expect(wrapper.text()).not.toContain('Old private technician');
    expect(wrapper.find('[data-testid="dashboard-verification-paused"]').exists()).toBe(true);

    getOperational.mockResolvedValueOnce(ops());
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('—');
    expect(wrapper.text()).not.toContain('Old private customer');
    wrapper.unmount();
    if (originalOnline) Object.defineProperty(window.navigator, 'onLine', originalOnline);
    else Reflect.deleteProperty(window.navigator, 'onLine');
  });

  it('reverifies after the shared markChanged helper and ignores a pending result after hiding the tab', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const key = sharedQueries.consoleDashboard.key();
    setDocumentVisibility('visible');
    const previouslyAuthorized = ops({
      supportByStatus: { open: 76543, inReview: 0, replacementOpen: 0, replacementInReview: 0 },
      recentOrders: [{ id: 'old', code: 'OLD-MARK', status: 'OPEN', customerName: 'Previously authorized customer' }],
    });
    getOperational.mockResolvedValueOnce(previouslyAuthorized);
    const wrapper = await mountPage();
    expect(wrapper.text()).toContain('Previously authorized customer');
    expect(client.getQueryCache().find({ queryKey: key, exact: true })?.isActive()).toBe(true);
    const removedDashboard = vi.fn();
    const stopWatchingCache = client.getQueryCache().subscribe((event) => {
      if (event.type === 'removed' && JSON.stringify(event.query.queryKey) === JSON.stringify(key)) removedDashboard();
    });
    const pendingRefresh = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(pendingRefresh.promise).mockResolvedValueOnce(ops());

    markChanged(client, [key]);
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(removedDashboard).not.toHaveBeenCalled();
    stopWatchingCache();
    // PO 23/12/2026: a re-read of the same account keeps the verified numbers until the fresh ones arrive
    // (clearing them made the cards count up from 0 and disagree with the table); hiding the tab still hides them.
    expect(wrapper.text()).toContain('Previously authorized customer');
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(true);

    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Previously authorized customer');
    expect(wrapper.text()).not.toContain('OLD-MARK');
    pendingRefresh.resolve(previouslyAuthorized);
    await flushPromises();
    expect(wrapper.text()).not.toContain('Previously authorized customer');

    setDocumentVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(3);
    expect(wrapper.text()).not.toContain('Previously authorized customer');
  });

  it('starts a post-invalidation read when markChanged arrives during the initial uncached request', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const key = sharedQueries.consoleDashboard.key();
    setDocumentVisibility('visible');
    const initialRead = deferred<ReturnType<typeof ops>>();
    const supersededRead = deferred<ReturnType<typeof ops>>();
    const latestRead = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(initialRead.promise)
      .mockReturnValueOnce(supersededRead.promise)
      .mockReturnValueOnce(latestRead.promise);

    const wrapper = await mountPage();
    expect(getOperational).toHaveBeenCalledTimes(1);

    markChanged(client, [key]);
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);

    markChanged(client, [key]);
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(3);
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(false);

    initialRead.resolve(ops({ recentOrders: [{ id: 'initial', code: 'INITIAL-PRIVATE', status: 'OPEN', customerName: 'Initial private customer' }] }));
    supersededRead.resolve(ops({ recentOrders: [{ id: 'superseded', code: 'SUPERSEDED-PRIVATE', status: 'OPEN', customerName: 'Superseded private customer' }] }));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Initial private customer');
    expect(wrapper.text()).not.toContain('Superseded private customer');
    expect(wrapper.text()).not.toContain('INITIAL-PRIVATE');
    expect(wrapper.text()).not.toContain('SUPERSEDED-PRIVATE');

    latestRead.resolve(ops({ recentOrders: [{ id: 'latest', code: 'LATEST-VERIFIED', status: 'OPEN', customerName: 'Latest verified customer' }] }));
    await flushPromises();
    expect(wrapper.text()).toContain('Latest verified customer');
    expect(getOperational).toHaveBeenCalledTimes(3);
  });

  it('keeps refreshAfterChange pending through the post-invalidation read when the initial request has no cache', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const key = sharedQueries.consoleDashboard.key();
    setDocumentVisibility('visible');
    const initialRead = deferred<ReturnType<typeof ops>>();
    const supersededRead = deferred<ReturnType<typeof ops>>();
    const latestRead = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(initialRead.promise)
      .mockReturnValueOnce(supersededRead.promise)
      .mockReturnValueOnce(latestRead.promise);

    const wrapper = await mountPage();
    expect(getOperational).toHaveBeenCalledTimes(1);
    let settled = false;
    const refresh = refreshAfterChange(client, [key]).then(() => { settled = true; });
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(settled).toBe(false);

    markChanged(client, [key]);
    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(3);

    initialRead.resolve(ops({ recentOrders: [{ id: 'old', code: 'INITIAL-PRIVATE', status: 'OPEN', customerName: 'Initial private customer' }] }));
    supersededRead.resolve(ops({ recentOrders: [{ id: 'superseded', code: 'SUPERSEDED-PRIVATE', status: 'OPEN', customerName: 'Superseded private customer' }] }));
    await flushPromises();
    expect(settled).toBe(false);
    expect(wrapper.text()).not.toContain('Initial private customer');
    expect(wrapper.text()).not.toContain('Superseded private customer');

    latestRead.resolve(ops({ recentOrders: [{ id: 'fresh', code: 'FRESH-VERIFIED', status: 'OPEN', customerName: 'Fresh verified customer' }] }));
    await refresh;
    await flushPromises();
    expect(settled).toBe(true);
    expect(wrapper.text()).toContain('Fresh verified customer');
  });

  it('keeps refreshAfterChange pending until the active dashboard receives its fresh result', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const key = sharedQueries.consoleDashboard.key();
    setDocumentVisibility('visible');
    getOperational.mockResolvedValueOnce(ops({ supportByStatus: { open: 2, inReview: 0, replacementOpen: 0, replacementInReview: 0 } }));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('2');
    expect(client.getQueryCache().find({ queryKey: key, exact: true })?.isActive()).toBe(true);
    const freshResult = deferred<ReturnType<typeof ops>>();
    getOperational.mockReturnValueOnce(freshResult.promise);
    const removedDashboard = vi.fn();
    const stopWatchingCache = client.getQueryCache().subscribe((event) => {
      if (event.type === 'removed' && JSON.stringify(event.query.queryKey) === JSON.stringify(key)) removedDashboard();
    });
    let settled = false;
    const refresh = refreshAfterChange(client, [key]).then(() => { settled = true; });

    await flushPromises();
    expect(getOperational).toHaveBeenCalledTimes(2);
    // The verified count stays on screen while the fresh read runs, then is replaced by it.
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('2');
    expect(settled).toBe(false);
    freshResult.resolve(ops());
    await refresh;
    await flushPromises();
    expect(settled).toBe(true);
    expect(removedDashboard).not.toHaveBeenCalled();
    stopWatchingCache();
    expect(wrapper.get('[data-testid="ops-support-cases"]').text()).toContain('—');
  });

  it('does not issue a fallback read after refreshAfterChange already completed its active read', async () => {
    const client = createTestQueryClient();
    installQueryClient(client);
    const key = sharedQueries.consoleDashboard.key();
    setDocumentVisibility('visible');
    getOperational.mockResolvedValueOnce(ops());
    const wrapper = await mountPage();
    getOperational.mockResolvedValueOnce(ops());

    await refreshAfterChange(client, [key]);
    await flushPromises();

    expect(getOperational).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="ops-attention"]').exists()).toBe(true);
  });
});
