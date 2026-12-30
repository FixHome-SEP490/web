import './setup';
import { AxiosError, CanceledError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import apiClient, { registerAuthSessionInvalidator, registerTokenRefreshed } from '../src/api/client';
import { ordersApi, type ServiceOrderItem } from '../src/api/orders.api';
import { catalogApi } from '../src/api/catalog.api';
import { dashboardApi } from '../src/api/dashboard.api';
import { useAuthStore } from '../src/stores/auth';
import ConsoleOrdersPage from '../src/pages/console/ConsoleOrdersPage.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const SVC_AC = '11111111-1111-4111-8111-111111111111';
const SVC_WASHER = '22222222-2222-4222-8222-222222222222';

function makeOrder(id: string, overrides: Partial<ServiceOrderItem> = {}): ServiceOrderItem {
  return {
    id,
    code: `FH-${id.toUpperCase()}`,
    bookingId: `b-${id}`,
    serviceName: 'Vệ sinh điều hòa',
    customerName: 'Nguyễn Văn Khách',
    customerPhone: '0901234567',
    addressSummary: '12 Nguyễn Huệ, Quận 1',
    scheduledAt: '2026-12-13T02:00:00.000Z',
    createdAt: '2026-12-12T18:00:00.000Z',
    status: 'ACCEPTED',
    laborTotal: 200000,
    partsTotal: 50000,
    grandTotal: 250000,
    paymentStatus: 'UNPAID',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function httpError(config: InternalAxiosRequestConfig, status: 401 | 403) {
  return new AxiosError('HTTP failure', undefined, config, undefined, {
    status,
    statusText: status === 401 ? 'Unauthorized' : 'Forbidden',
    data: {},
    headers: {},
    config,
  });
}

describe('R5-51 Console Orders Server Board Filtering', () => {
  const originalAdapter = apiClient.defaults.adapter;
  const mounted: Array<{ unmount: () => void }> = [];

  let activePinia = createPinia();

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    activePinia = createPinia();
    setActivePinia(activePinia);
  });

  afterEach(() => {
    mounted.splice(0).forEach((w) => w.unmount());
    apiClient.defaults.adapter = originalAdapter;
    registerAuthSessionInvalidator(null);
    registerTokenRefreshed(null);
    vi.useRealTimers();
  });

  function signInStaff(id = 'sm-1', role: 'SERVICE_MANAGER' | 'ADMIN' = 'SERVICE_MANAGER', token = `secret-bearer-${id}`) {
    useAuthStore().setAuth(token, {
      id,
      fullName: 'Quản lý dịch vụ',
      email: `${id}@fixhome.vn`,
      role,
      permissions: ['order:read_related'],
    } as never);
    return token;
  }

  async function mountWithRouter(initialUrl = '/console/orders', queryClient = createTestQueryClient()) {
    installQueryClient(queryClient);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/console/orders', name: 'console-orders', component: ConsoleOrdersPage },
        { path: '/console/orders/:id', name: 'console-order-detail', component: { template: '<div />' } },
        { path: '/console/support', name: 'console-support', component: { template: '<div />' } },
      ],
    });
    await router.push(initialUrl);
    await router.isReady();
    const wrapper = mount(ConsoleOrdersPage, {
      global: {
        plugins: [activePinia, router],
        stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub },
      },
    });
    mounted.push(wrapper);
    await flushPromises();
    return { wrapper, router, queryClient };
  }

  describe('1. Before-paging query wire & ordersApi opt-in contract', () => {
    it('sends GET /service-orders/board with serviceId, dateField, ICT bounds and preserves legacy endpoints', async () => {
      const seen: Array<{ url?: string; params: Record<string, unknown>; auth?: unknown; scoped?: boolean; signal?: AbortSignal }> = [];
      apiClient.defaults.adapter = async (config) => {
        seen.push({
          url: config.url,
          params: (config.params ?? {}) as Record<string, unknown>,
          auth: config.headers?.Authorization,
          scoped: (config as typeof config & { staffKycScoped?: boolean }).staffKycScoped,
          signal: config.signal as AbortSignal | undefined,
        });
        return {
          data: { data: [makeOrder('o1')], meta: { total: 42 } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      };

      const controller = new AbortController();
      const pageRes = await ordersApi.getConsoleOrdersBoardPage(
        2,
        20,
        {
          statuses: ['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR'],
          search: '  Nguyễn Văn A  ',
          serviceId: SVC_AC,
          dateField: 'scheduledAt',
          dateFrom: '2026-12-01',
          dateTo: '2026-12-10',
        },
        { accessToken: 'captured-staff-jwt', signal: controller.signal },
      );

      expect(pageRes.total).toBe(42);
      expect(pageRes.items).toHaveLength(1);
      expect(seen[0]).toMatchObject({
        url: '/service-orders/board',
        params: {
          page: 2,
          pageSize: 20,
          statuses: 'accepted,en_route,under_repair',
          search: 'Nguyễn Văn A',
          serviceId: SVC_AC,
          dateField: 'scheduledAt',
          dateFrom: '2026-12-01',
          dateTo: '2026-12-10',
        },
        auth: 'Bearer captured-staff-jwt',
        scoped: true,
        signal: controller.signal,
      });

      // Independent one-sided bounds
      await ordersApi.getConsoleOrdersBoardPage(
        1,
        20,
        { dateFrom: '2026-12-05' },
        { accessToken: 'captured-staff-jwt', signal: controller.signal },
      );
      expect(seen[1]?.params).toEqual({ page: 1, pageSize: 20, dateFrom: '2026-12-05' });

      await ordersApi.getConsoleOrdersBoardPage(
        1,
        20,
        { dateTo: '2026-12-15' },
        { accessToken: 'captured-staff-jwt', signal: controller.signal },
      );
      expect(seen[2]?.params).toEqual({ page: 1, pageSize: 20, dateTo: '2026-12-15' });

      // Old callers remain on /service-orders
      await ordersApi.getConsoleOrdersPage(1, 20, { status: 'COMPLETED' });
      expect(seen[3]?.url).toBe('/service-orders');
      expect(seen[3]?.params).toEqual({ page: 1, pageSize: 20, status: 'completed' });
    });

    it('validates UUID, calendar days, and reversed bounds before sending any request', async () => {
      const adapterSpy = vi.fn();
      apiClient.defaults.adapter = adapterSpy;
      const scope = { accessToken: 'staff-jwt', signal: new AbortController().signal };

      await expect(ordersApi.getConsoleOrdersBoardPage(1, 20, { serviceId: 'not-a-uuid' }, scope)).rejects.toThrow();
      await expect(ordersApi.getConsoleOrdersBoardPage(1, 20, { dateFrom: '2026-02-29' }, scope)).rejects.toThrow();
      await expect(ordersApi.getConsoleOrdersBoardPage(1, 20, { dateTo: '2026-04-31' }, scope)).rejects.toThrow();
      await expect(
        ordersApi.getConsoleOrdersBoardPage(1, 20, { dateFrom: '2026-12-20', dateTo: '2026-12-10' }, scope),
      ).rejects.toThrow();
      await expect(
        ordersApi.getConsoleOrdersBoardPage(1, 20, {}, { accessToken: '', signal: new AbortController().signal }),
      ).rejects.toThrow();

      expect(adapterSpy).not.toHaveBeenCalled();
    });
  });

  describe('2. ISO ICT presets at non-ICT browser boundary & atomic custom draft', () => {
    it('computes TODAY, 7_DAYS, 30_DAYS, THIS_MONTH, LAST_MONTH in ICT even across UTC/LA midnight boundary', async () => {
      // 2026-12-12T20:00:00Z => 12:00 Dec 12 in UTC-8 (America/Los_Angeles), 03:00 Dec 13 in ICT (+07:00)
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-12T20:00:00Z'));

      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [],
        activeOrders: 0,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
      const boardSpy = vi
        .spyOn(ordersApi, 'getConsoleOrdersBoardPage')
        .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

      const { wrapper, router } = await mountWithRouter();

      const pickPreset = async (label: string) => {
        await wrapper.get('button[aria-label="Chọn khoảng thời gian"]').trigger('click');
        const btn = wrapper.findAll('button').find((b) => b.text().trim() === label);
        expect(btn, `preset ${label}`).toBeTruthy();
        await btn!.trigger('click');
        await flushPromises();
      };

      await pickPreset('Hôm nay');
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateField: 'createdAt',
        dateFrom: '2026-12-13',
        dateTo: '2026-12-13',
      });
      expect(router.currentRoute.value.query).toMatchObject({ from: '2026-12-13', to: '2026-12-13' });

      await pickPreset('7 ngày qua');
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateFrom: '2026-12-07',
        dateTo: '2026-12-13',
      });

      await pickPreset('30 ngày qua');
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateFrom: '2026-11-14',
        dateTo: '2026-12-13',
      });

      await pickPreset('Tháng này');
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      });

      await pickPreset('Tháng trước');
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
      });
    });

    it('handles year-crossing and leap-year LAST_MONTH presets in ICT', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2024-02-29T18:30:00Z')); // 2024-03-01 01:30 ICT (leap year March -> Feb 29)

      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [],
        activeOrders: 0,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
      const boardSpy = vi
        .spyOn(ordersApi, 'getConsoleOrdersBoardPage')
        .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

      const { wrapper } = await mountWithRouter();
      await wrapper.get('button[aria-label="Chọn khoảng thời gian"]').trigger('click');
      await wrapper.findAll('button').find((b) => b.text().trim() === 'Tháng trước')!.trigger('click');
      await flushPromises();
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateFrom: '2024-02-01',
        dateTo: '2024-02-29',
      });
    });

    it('applies custom draft atomically and blocks reversed/invalid dates before sending', async () => {
      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [],
        activeOrders: 0,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
      const boardSpy = vi
        .spyOn(ordersApi, 'getConsoleOrdersBoardPage')
        .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

      const { wrapper, router } = await mountWithRouter();
      const initialCalls = boardSpy.mock.calls.length;

      await wrapper.get('button[aria-label="Chọn khoảng thời gian"]').trigger('click');
      await wrapper.get('input[aria-label="Từ ngày"]').setValue('2026-12-20');
      await wrapper.get('input[aria-label="Đến ngày"]').setValue('2026-12-10');
      await flushPromises();

      // Typing alone must NOT send requests or touch URL
      expect(boardSpy.mock.calls.length).toBe(initialCalls);
      expect(router.currentRoute.value.query.from).toBeUndefined();

      // Clicking apply with reversed dates must block and show validation alert
      const applyBtn = () => wrapper.findAll('button').find((b) => b.text().trim() === 'Áp dụng')!;
      await applyBtn().trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-testid="date-filter-error"]').text()).toContain('Từ ngày không được lớn hơn đến ngày');
      expect(boardSpy.mock.calls.length).toBe(initialCalls);

      // Valid one-sided bound (to only) applies atomically
      await wrapper.get('input[aria-label="Từ ngày"]').setValue('');
      await wrapper.get('input[aria-label="Đến ngày"]').setValue('2026-12-10');
      await applyBtn().trigger('click');
      await flushPromises();

      expect(boardSpy.mock.calls.length).toBe(initialCalls + 1);
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        dateField: 'createdAt',
        dateFrom: undefined,
        dateTo: '2026-12-10',
      });
      expect(router.currentRoute.value.query).toEqual({ to: '2026-12-10' });
    });

    it('blocks reversed date bounds already present in URL without sending a request', async () => {
      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [],
        activeOrders: 0,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
      const boardSpy = vi
        .spyOn(ordersApi, 'getConsoleOrdersBoardPage')
        .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });

      const { wrapper } = await mountWithRouter('/console/orders?from=2026-12-20&to=2026-12-10');
      expect(boardSpy).not.toHaveBeenCalled();
      expect(wrapper.get('[data-testid="orders-invalid-date-range"]').text()).toContain('Từ ngày không được lớn hơn đến ngày');
    });
  });

  describe('3. URL sync, page reset, back/forward restore, catalog & no client filtering', () => {
    it('loads catalog from /services, syncs URL, resets page on own changes, preserves page on back/forward, and avoids bearer in queryKey', async () => {
      const token = signInStaff('sm-url', 'SERVICE_MANAGER', 'secret-jwt-should-not-be-in-cache-key');
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [{ status: 'completed', count: '5' }],
        activeOrders: 2,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({
        data: [
          { id: SVC_AC, name: 'Vệ sinh điều hòa', categoryId: 'c1', code: 'AC', isActive: true, estimatedMinutes: 45 },
          { id: SVC_WASHER, name: 'Sửa máy giặt', categoryId: 'c2', code: 'WM', isActive: true, estimatedMinutes: 60 },
        ],
        meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
      });

      const page1Rows = Array.from({ length: 20 }, (_, i) => makeOrder(`p1-${i + 1}`, { serviceName: 'Dịch vụ bất kỳ từ server' }));
      const page2Rows = [makeOrder('p2-1', { serviceName: 'Sửa máy giặt' })];
      const boardSpy = vi.spyOn(ordersApi, 'getConsoleOrdersBoardPage').mockImplementation(async (page) => ({
        items: page === 2 ? page2Rows : page1Rows,
        total: 25,
        page,
        pageSize: 20,
      }));

      const { wrapper, router, queryClient } = await mountWithRouter('/console/orders?page=2');
      expect(boardSpy.mock.calls[0]?.[0]).toBe(2);

      // No hard-coded service options: dropdown only contains catalog services (+ default option)
      const serviceOptions = wrapper.findAll('select[aria-label="Lọc theo loại dịch vụ"] option').map((o) => ({
        value: o.attributes('value'),
        text: o.text(),
      }));
      expect(serviceOptions).toEqual([
        { value: 'ALL', text: 'Tất cả dịch vụ' },
        { value: SVC_AC, text: 'Vệ sinh điều hòa' },
        { value: SVC_WASHER, text: 'Sửa máy giặt' },
      ]);

      // Own filter change (serviceId) resets page to 1 and syncs URL
      await wrapper.get('select[aria-label="Lọc theo loại dịch vụ"]').setValue(SVC_WASHER);
      await flushPromises();
      expect(boardSpy.mock.calls.at(-1)?.[0]).toBe(1);
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({ serviceId: SVC_WASHER });
      expect(router.currentRoute.value.query).toEqual({ serviceId: SVC_WASHER });

      // No post-page client filtering: all 20 server rows render even though serviceName differs
      expect(wrapper.findAll('tbody tr')).toHaveLength(20);
      expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 25');

      // Switch dateField to scheduledAt + go to page 2
      await wrapper.get('select[aria-label="Lọc theo mốc thời gian"]').setValue('scheduledAt');
      await flushPromises();
      expect(router.currentRoute.value.query).toEqual({ serviceId: SVC_WASHER, dateField: 'scheduledAt' });

      await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query).toEqual({ serviceId: SVC_WASHER, dateField: 'scheduledAt', page: '2' });
      expect(boardSpy.mock.calls.at(-1)?.[0]).toBe(2);

      // Back/forward restoration keeps page=2 and restored filters without clobbering page back to 1
      await router.push(`/console/orders?serviceId=${SVC_AC}&dateField=scheduledAt&from=2026-12-01&to=2026-12-10&page=2`);
      await flushPromises();
      expect(boardSpy.mock.calls.at(-1)?.[0]).toBe(2);
      expect(boardSpy.mock.calls.at(-1)?.[2]).toMatchObject({
        serviceId: SVC_AC,
        dateField: 'scheduledAt',
        dateFrom: '2026-12-01',
        dateTo: '2026-12-10',
      });
      expect(router.currentRoute.value.query).toEqual({
        serviceId: SVC_AC,
        dateField: 'scheduledAt',
        from: '2026-12-01',
        to: '2026-12-10',
        page: '2',
      });

      // Verify durable query cache keys never contain the bearer token
      const serializedKeys = JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.queryKey));
      expect(serializedKeys).not.toContain(token);
      expect(serializedKeys).toContain(SVC_AC);
      expect(serializedKeys).toContain('scheduledAt');
    });
  });

  describe('4. Session pinning, 401/403 denial, principal switch & abort', () => {
    it('scopes catalog and KPI reads to the board session and aborts them on account change', async () => {
      const oldToken = signInStaff('sm-old');
      const late = deferred<void>();
      const invalidator = vi.fn();
      registerAuthSessionInvalidator(invalidator);
      const requests: InternalAxiosRequestConfig[] = [];
      apiClient.defaults.adapter = async (config) => {
        if (['/services', '/dashboard/operations'].includes(config.url ?? '') &&
            config.headers.Authorization === `Bearer ${oldToken}`) {
          requests.push(config);
          await late.promise;
          throw httpError(config, 401);
        }
        return {
          data: { data: [], meta: { total: 0 } },
          status: 200, statusText: 'OK', headers: {}, config,
        };
      };

      await mountWithRouter();
      expect(requests.map(({ url }) => url).sort()).toEqual(['/dashboard/operations', '/services']);
      expect(requests).toEqual(expect.arrayContaining([
        expect.objectContaining({ url: '/services', staffKycScoped: true, signal: expect.any(AbortSignal) }),
        expect.objectContaining({ url: '/dashboard/operations', staffKycScoped: true, signal: expect.any(AbortSignal) }),
      ]));
      const newToken = signInStaff('sm-new');
      expect(requests.every(({ signal }) => signal?.aborted)).toBe(true);
      late.resolve();
      await flushPromises();
      expect(invalidator).not.toHaveBeenCalled();
      expect(useAuthStore().token).toBe(newToken);
    });

    it('denies unauthorized roles and signed-out users without making board requests', async () => {
      const boardSpy = vi.spyOn(ordersApi, 'getConsoleOrdersBoardPage');
      const opsSpy = vi.spyOn(dashboardApi, 'getOperational');

      // Signed out
      const { wrapper: signedOutWrapper } = await mountWithRouter();
      expect(boardSpy).not.toHaveBeenCalled();
      expect(opsSpy).not.toHaveBeenCalled();
      expect(signedOutWrapper.find('[data-testid="orders-session-expired"]').exists()).toBe(true);

      // CUSTOMER role
      useAuthStore().setAuth('cust-token', { id: 'c1', fullName: 'Khách', email: 'c@fixhome.vn', role: 'CUSTOMER' } as never);
      const { wrapper: customerWrapper } = await mountWithRouter();
      expect(boardSpy).not.toHaveBeenCalled();
      expect(opsSpy).not.toHaveBeenCalled();
      expect(customerWrapper.find('[data-testid="orders-access-denied"]').exists()).toBe(true);
    });

    it('never retries 401/403 into another session, clears stale rows, and isolates principal switches', async () => {
      const refreshSpy = vi.fn();
      const invalidateSpy = vi.fn();
      registerAuthSessionInvalidator(invalidateSpy);
      registerTokenRefreshed(refreshSpy);

      const seenAuthHeaders: unknown[] = [];
      const seenSignals: AbortSignal[] = [];
      const lateOldResponse = deferred<{ data: { data: ServiceOrderItem[]; meta: { total: number } } }>();
      let mode: 'ok-a' | '403' | '401-late' | 'hang-a' | 'ok-b' = 'ok-a';

      apiClient.defaults.adapter = async (config) => {
        if (config.url === '/dashboard/operations') {
          return { data: { data: { ordersByStatus: [], activeOrders: 0, matchingBookings: 0, pendingCancellations: 0 } }, status: 200, statusText: 'OK', headers: {}, config };
        }
        if (config.url === '/services') {
          return { data: { success: true, statusCode: 200, message: 'ok', data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } }, status: 200, statusText: 'OK', headers: {}, config };
        }
        if (config.url === '/auth/refresh') {
          refreshSpy();
        }
        seenAuthHeaders.push(config.headers?.Authorization);
        if (config.signal) seenSignals.push(config.signal as AbortSignal);

        if (mode === 'ok-a') {
          return { data: { data: [makeOrder('a1', { code: 'FH-USER-A' })], meta: { total: 1 } }, status: 200, statusText: 'OK', headers: {}, config };
        }
        if (mode === '403') {
          throw httpError(config, 403);
        }
        if (mode === '401-late') {
          localStorage.setItem('access_token', 'other-account-token');
          localStorage.setItem('refresh_token', 'other-account-refresh');
          throw httpError(config, 401);
        }
        if (mode === 'hang-a') {
          return await new Promise((resolve, reject) => {
            config.signal?.addEventListener('abort', () => reject(new CanceledError('aborted', config)), { once: true });
            void lateOldResponse.promise.then((res) => resolve({ ...res, status: 200, statusText: 'OK', headers: {}, config }));
          });
        }
        return { data: { data: [makeOrder('b1', { code: 'FH-USER-B' })], meta: { total: 1 } }, status: 200, statusText: 'OK', headers: {}, config };
      };

      signInStaff('sm-a', 'SERVICE_MANAGER', 'token-sm-a');
      const { wrapper } = await mountWithRouter();
      expect(wrapper.text()).toContain('FH-USER-A');
      expect(seenAuthHeaders[0]).toBe('Bearer token-sm-a');

      // 403 revocation on filter change clears stale rows and does not retry
      mode = '403';
      await wrapper.get('select[aria-label="Lọc theo trạng thái"]').setValue('COMPLETED');
      await flushPromises();
      expect(wrapper.find('[data-testid="orders-access-denied"]').exists()).toBe(true);
      expect(wrapper.text()).not.toContain('FH-USER-A');
      expect(refreshSpy).not.toHaveBeenCalled();

      // Principal switch to SM-A2 with slow request, then switch to SM-B aborts SM-A2 and ignores late response
      mode = 'hang-a';
      signInStaff('sm-a2', 'SERVICE_MANAGER', 'token-sm-a2');
      await flushPromises();
      const signalFromA2 = seenSignals.at(-1)!;
      expect(signalFromA2.aborted).toBe(false);

      mode = 'ok-b';
      signInStaff('sm-b', 'SERVICE_MANAGER', 'token-sm-b');
      await flushPromises();
      expect(signalFromA2.aborted).toBe(true);
      expect(wrapper.text()).toContain('FH-USER-B');
      expect(wrapper.text()).not.toContain('FH-USER-A');

      lateOldResponse.resolve({ data: { data: [makeOrder('stale', { code: 'FH-STALE-OLD' })], meta: { total: 1 } } });
      await flushPromises();
      expect(wrapper.text()).not.toContain('FH-STALE-OLD');

      // 401 on SM-C with another session token already in localStorage must NOT refresh or wipe localStorage
      mode = '401-late';
      signInStaff('sm-c', 'SERVICE_MANAGER', 'token-sm-c');
      await flushPromises();
      expect(wrapper.find('[data-testid="orders-session-expired"]').exists()).toBe(true);
      expect(wrapper.text()).not.toContain('FH-USER-B');
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(invalidateSpy).not.toHaveBeenCalled();
      expect(localStorage.getItem('access_token')).toBe('other-account-token');
      expect(localStorage.getItem('refresh_token')).toBe('other-account-refresh');
    });

    it('aborts an in-flight board request when the page unmounts', async () => {
      const seenSignals: AbortSignal[] = [];
      apiClient.defaults.adapter = (config) => {
        if (config.url === '/service-orders/board' && config.signal) {
          seenSignals.push(config.signal as AbortSignal);
          return new Promise(() => undefined);
        }
        if (config.url === '/dashboard/operations') {
          return Promise.resolve({ data: { data: { ordersByStatus: [], activeOrders: 0, matchingBookings: 0, pendingCancellations: 0 } }, status: 200, statusText: 'OK', headers: {}, config });
        }
        return Promise.resolve({ data: { success: true, statusCode: 200, message: 'ok', data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } }, status: 200, statusText: 'OK', headers: {}, config });
      };

      signInStaff('sm-unmount', 'SERVICE_MANAGER', 'token-sm-unmount');
      const { wrapper } = await mountWithRouter();
      expect(seenSignals).toHaveLength(1);
      expect(seenSignals[0]?.aborted).toBe(false);

      wrapper.unmount();
      expect(seenSignals[0]?.aborted).toBe(true);
    });
  });

  describe('5. CSV export reflects every order matching the filters (PO 23/12/2026)', () => {
    it('V4b W2: the phone lookup mode never offers or runs the export of the list it hides', async () => {
      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({ ordersByStatus: [], activeOrders: 0, matchingBookings: 0, pendingCancellations: 0 });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } });
      vi.spyOn(ordersApi, 'getConsoleOrdersBoardPage').mockResolvedValue({
        items: [makeOrder('csv-text', { code: 'FH-TEXT-ONLY' })], total: 1, page: 1, pageSize: 20,
      });
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock-csv');
      const { wrapper, router } = await mountWithRouter('/console/orders');
      expect(wrapper.find('[data-testid="orders-export"]').exists()).toBe(true);
      await wrapper.get('[data-testid="orders-search-mode-phone"]').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query.smode).toBe('phone');
      expect(wrapper.find('[data-testid="order-phone-lookup"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="orders-export"]').exists()).toBe(false);
      expect(wrapper.findAll('button').some((b) => b.text().includes('Xuất dữ liệu'))).toBe(false);
      expect(createObjectURL).not.toHaveBeenCalled();
      // Back to text search: the export of the visible list is as before.
      await wrapper.get('[data-testid="orders-search-mode-text"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="orders-export"]').exists()).toBe(true);
    });

    it('exports every page matching the filters, not only the page on screen, with UTF-8 BOM, ICT timestamps and catalog service name', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-12T20:00:00Z')); // 2026-12-13 03:00 ICT

      signInStaff();
      vi.spyOn(dashboardApi, 'getOperational').mockResolvedValue({
        ordersByStatus: [],
        activeOrders: 0,
        matchingBookings: 0,
        pendingCancellations: 0,
      });
      vi.spyOn(catalogApi, 'getServices').mockResolvedValue({
        data: [{ id: SVC_WASHER, name: 'Sửa máy giặt', categoryId: 'c2', code: 'WM', isActive: true, estimatedMinutes: 60 }],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      });
      const board = vi.spyOn(ordersApi, 'getConsoleOrdersBoardPage').mockImplementation(async (p: number, size: number) => {
        // The screen reads 20 a page; the export reads 100 a request, two pages for 101 orders.
        if (size !== 100) return { items: [makeOrder('csv1', { code: 'FH-CSV-PAGE2', serviceName: 'Sửa máy giặt', grandTotal: 350000 })], total: 101, page: 2, pageSize: 20 };
        const items = p === 1
          ? Array.from({ length: 100 }, (_, i) => makeOrder(`exp${i}`, { code: `FH-EXP-${i}`, serviceName: 'Sửa máy giặt', grandTotal: 1000 }))
          : [makeOrder('exp-last', { code: 'FH-EXP-LAST', serviceName: 'Sửa máy giặt', grandTotal: 350000 })];
        return { items, total: 101, page: p, pageSize: 100 };
      });

      let capturedBlob: Blob | null = null;
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
        capturedBlob = obj as Blob;
        return 'blob:mock-csv';
      });
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const clickSpy = vi.fn();
      const origCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        const el = origCreateElement(tag);
        if (tag === 'a') {
          el.click = clickSpy;
        }
        return el;
      });

      const { wrapper } = await mountWithRouter(`/console/orders?serviceId=${SVC_WASHER}&page=2`);
      const exportBtn = wrapper.findAll('button').find((b) => b.text().includes('Xuất dữ liệu'))!;
      await exportBtn.trigger('click');
      await flushPromises();
      const exportCalls = board.mock.calls.filter(([, size]) => size === 100);
      expect(exportCalls.map(([p]) => p)).toEqual([1, 2]);
      // Same filters as the list on screen.
      expect(exportCalls[0][2]).toMatchObject({ serviceId: SVC_WASHER });

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-csv');
      expect(capturedBlob).not.toBeNull();

      const csvText = await capturedBlob!.text();
      expect(csvText.startsWith('\uFEFF')).toBe(true);
      expect(csvText).toContain('FH-EXP-0');
      expect(csvText).toContain('FH-EXP-LAST');
      expect(csvText).not.toContain('FH-CSV-PAGE2');
      expect(csvText).toContain('Số đơn: 101 đơn phù hợp');
      expect(csvText).toContain('"Tổng 101 đơn"');
      expect(csvText).toContain('Dịch vụ: Sửa máy giặt');
      expect(csvText).toContain('13/12/2026');
    });

    it("opens the order when the SM clicks anywhere on the row, but not from the row menu", async () => {
      signInStaff();
      vi.spyOn(dashboardApi, "getOperational").mockResolvedValue({ ordersByStatus: [], activeOrders: 0, matchingBookings: 0, pendingCancellations: 0 });
      vi.spyOn(catalogApi, "getServices").mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } });
      vi.spyOn(ordersApi, "getConsoleOrdersBoardPage").mockResolvedValue({ items: [makeOrder("row-1", { code: "FH-ROW-1" })], total: 1, page: 1, pageSize: 20 });
      const { wrapper, router } = await mountWithRouter();
      const row = wrapper.get("[data-testid=console-order-row]");
      await row.get("button[aria-label=\"Thao tác khác\"]").trigger("click");
      await flushPromises();
      expect(router.currentRoute.value.path).toBe("/console/orders");
      await row.findAll("td")[4].trigger("click");
      await flushPromises();
      expect(router.currentRoute.value.path).toBe("/console/orders/row-1");
    });
  });
});
