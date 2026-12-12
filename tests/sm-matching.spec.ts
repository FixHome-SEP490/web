import './setup';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';
import apiClient, { AUTH_SESSION_INVALIDATED_EVENT } from '../src/api/client';
import appRouter from '../src/router';
import { consoleNavigation } from '../src/components/console/console-navigation';

const { listQueue, getUnitDetail, getCandidateDiagnostics } = vi.hoisted(() => ({
  listQueue: vi.fn(),
  getUnitDetail: vi.fn(),
  getCandidateDiagnostics: vi.fn(),
}));

vi.mock('../src/api/sm-matching.api', async () => {
  const actual = await vi.importActual<typeof import('../src/api/sm-matching.api')>(
    '../src/api/sm-matching.api',
  );
  return {
    ...actual,
    smMatchingApi: { listQueue, getUnitDetail, getCandidateDiagnostics },
  };
});

import ConsoleMatchingQueuePage from '../src/pages/console/ConsoleMatchingQueuePage.vue';

const actualModule = await vi.importActual<typeof import('../src/api/sm-matching.api')>(
  '../src/api/sm-matching.api',
);

const CODE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

const standaloneRow = {
  unitId: 'b1',
  unitType: 'booking' as const,
  unitCode: 'BK-11223344',
  leadBookingId: 'b1',
  deviceCount: 1,
  serviceNames: ['Vệ sinh điều hòa'],
  bookingMode: 'scheduled' as const,
  slot: 'morning',
  preferredStartAt: '2026-12-12T01:00:00Z',
  preferredEndAt: '2026-12-12T05:00:00Z',
  createdAt: '2026-12-11T08:00:00Z',
  bookingStatus: 'matching' as const,
  effectiveStatus: null,
  isOverdueWindow: false,
  matchingState: 'pending_invite' as const,
  invitationSummary: {
    totalInvites: 2,
    declinedCount: 1,
    expiredCount: 0,
    cancelledCount: 0,
    pendingCount: 1,
    standbyCount: 0,
    hasExpiredPending: false,
    currentPriorityOrder: 2,
    currentExpiresAt: '2026-12-12T02:00:00Z',
  },
  customer: {
    id: 'c1',
    code: 'KH-00112233',
    fullName: 'Trần Thị Khách',
    maskedPhone: '090••••123',
  },
  area: {
    provinceName: 'TP. Hồ Chí Minh',
    districtName: 'Quận 1',
  },
  linkedOrder: null,
};

const visitGroupRow = {
  ...standaloneRow,
  unitId: 'vg1',
  unitType: 'visit_group' as const,
  unitCode: 'VG-AABBCCDD',
  leadBookingId: 'b-lead-1',
  deviceCount: 3,
  serviceNames: ['Vệ sinh điều hòa', 'Sửa máy giặt'],
  bookingMode: 'urgent' as const,
  bookingStatus: 'closed' as const,
  effectiveStatus: 'no_technician',
  isOverdueWindow: true,
  matchingState: 'exhausted' as const,
  invitationSummary: {
    totalInvites: 3,
    declinedCount: 2,
    expiredCount: 1,
    cancelledCount: 0,
    pendingCount: 0,
    standbyCount: 0,
    hasExpiredPending: false,
    currentPriorityOrder: null,
    currentExpiresAt: null,
  },
  linkedOrder: {
    id: 'ord-1',
    code: 'FH-20261212-0001',
    status: 'accepted',
  },
};

const groupDetail = {
  ...visitGroupRow,
  devices: [
    {
      bookingId: 'b-lead-1',
      sequence: 1,
      serviceId: 'svc-1',
      serviceName: 'Vệ sinh điều hòa',
      bookingStatus: 'closed' as const,
      linkedOrder: { id: 'ord-1', code: 'FH-20261212-0001', status: 'accepted' },
    },
    {
      bookingId: 'b-child-2',
      sequence: 2,
      serviceId: 'svc-2',
      serviceName: 'Sửa máy giặt',
      bookingStatus: 'closed' as const,
      linkedOrder: null,
    },
  ],
  exhaustionEvidence: {
    isVerifiedExhausted: true,
    reasonCode: 'EXHAUSTED_SHORTLIST' as const,
    evidenceFlags: ['exhaustion_notification', 'all_invitations_terminal', 'no_linked_order'],
  },
  invitations: [
    {
      id: 'inv-1',
      groupId: 'ig-1',
      priorityOrder: 1,
      status: 'declined' as const,
      invitedAt: '2026-12-11T09:00:00Z',
      respondedAt: '2026-12-11T09:05:00Z',
      expiresAt: '2026-12-11T09:15:00Z',
      isExpiredAtRead: false,
      technician: {
        id: 't1',
        code: 'KTV-00010001',
        fullName: 'Nguyễn Văn Thợ',
      },
    },
  ],
  linkedOrders: [{ id: 'ord-1', code: 'FH-20261212-0001', status: 'accepted' }],
  linkedSupportCases: [
    {
      id: 'sup-1',
      code: 'HT-0001',
      caseType: 'matching_exhausted',
      status: 'open',
      createdAt: '2026-12-11T10:00:00Z',
    },
  ],
};

const diagnosticsPayload = {
  emptyReason: null,
  skilledCount: null,
  locationEligibleCount: null,
  eligibleCount: null,
  topRejectionSummary: null,
  candidates: [
    {
      userId: 't2',
      code: 'KTV-00020002',
      fullName: 'Lê Kỹ Thuật',
      distanceBand: { minKm: 0, maxKm: 3 },
      ratingSummary: { averageRating: 4.8, ratingCount: 15 },
      reliabilityScore: 98,
      isAvailable: true,
    },
    {
      userId: 't3',
      code: 'KTV-00030003',
      fullName: 'Phạm Kỹ Thuật',
      distanceBand: { minKm: 10, maxKm: null },
      ratingSummary: { averageRating: null, ratingCount: null },
      reliabilityScore: null,
      isAvailable: null,
    },
  ],
};

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="to"><slot /></a>',
};

function signIn(
  id = 'sm-a',
  permissions: string[] = ['booking:read_all', 'order:read_related', 'support:read_all'],
) {
  const auth = useAuthStore();
  auth.setAuth(`token-${id}`, {
    id,
    email: `${id}@fixhome.vn`,
    fullName: 'Quản lý dịch vụ',
    role: UserRole.SERVICE_MANAGER,
    status: 'active',
    permissions,
  });
  return auth;
}

const pageOf = <T>(items: T[], total: number | null = items.length) => ({
  items,
  total,
  page: 1,
  pageSize: 20,
});

const readOptions = () => ({ accessToken: 'staff-token', signal: new AbortController().signal });
const hrefsOf = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('a').map((link) => String(link.attributes('data-to') ?? ''));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Service Manager matching API contract', () => {
  const getSpy = vi.spyOn(apiClient, 'get');

  beforeEach(() => {
    getSpy.mockReset();
  });

  it('bounds query params, sends scoped config, preserves null totals and drops PII/free-form fields', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: [
          {
            ...visitGroupRow,
            description: 'Sửa gấp máy lạnh phòng ngủ khách hàng',
            customerNote: 'Gọi 0909123456 trước khi đến',
            addressTextSnapshot: '123 Nguyễn Huệ, Quận 1',
            latitudeSnapshot: 10.77,
            longitudeSnapshot: 106.7,
            customer: {
              ...visitGroupRow.customer,
              phone: '0909123456',
              email: 'khach@example.com',
              citizenIdNumber: '079200001234',
            },
          },
        ],
        meta: { page: 1, pageSize: 100, total: null },
      },
    } as never);

    const result = await actualModule.smMatchingApi.listQueue(
      {
        bucket: 'all',
        status: 'closed',
        bookingMode: 'urgent',
        unitType: 'visit_group',
        overdue: true,
        search: `  ${'s'.repeat(130)}  `,
        sort: 'appointment_asc',
        page: 0,
        pageSize: 999,
      },
      readOptions(),
    );

    const [url, config] = getSpy.mock.calls[0];
    expect(url).toBe('/service-manager/matching/queue');
    expect(config?.staffKycScoped).toBe(true);
    expect(config?.headers?.Authorization).toBe('Bearer staff-token');
    expect(config?.signal).toBeInstanceOf(AbortSignal);
    expect(config?.params).toEqual({
      bucket: 'all',
      status: 'closed',
      bookingMode: 'urgent',
      unitType: 'visit_group',
      overdue: true,
      search: 's'.repeat(100),
      sort: 'appointment_asc',
      page: 1,
      pageSize: 100,
    });
    expect(result.total).toBeNull();
    expect(result.items).toHaveLength(1);
    for (const forbidden of ['description', 'customerNote', 'addressTextSnapshot', 'latitudeSnapshot', 'longitudeSnapshot']) {
      expect(result.items[0]).not.toHaveProperty(forbidden);
    }
    for (const forbiddenCustomerKey of ['phone', 'email', 'citizenIdNumber']) {
      expect(result.items[0].customer).not.toHaveProperty(forbiddenCustomerKey);
    }
  });

  it('drops deviceLabel, description and unpermitted links from unit detail', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          ...groupDetail,
          description: 'Mô tả tự do phải bị bỏ',
          customerNote: 'Ghi chú riêng tư',
          addressTextSnapshot: 'Số 1 Lê Lợi',
          availableSections: { orders: false, support: false },
          devices: [
            {
              ...groupDetail.devices[0],
              deviceLabel: 'Máy lạnh phòng ngủ bé',
            },
          ],
        },
      },
    } as never);

    const detail = await actualModule.smMatchingApi.getUnitDetail('vg1', readOptions());
    expect(getSpy.mock.calls[0][0]).toBe('/service-manager/matching/units/vg1');
    expect(detail).not.toHaveProperty('description');
    expect(detail).not.toHaveProperty('customerNote');
    expect(detail).not.toHaveProperty('addressTextSnapshot');
    expect(detail.devices[0]).not.toHaveProperty('deviceLabel');
    expect(detail.devices[0].linkedOrder).toBeNull();
    expect(detail.linkedOrder).toBeNull();
    expect(detail.linkedOrders).toBeNull();
    expect(detail.linkedSupportCases).toBeNull();
  });

  it('parses coarse distanceBand and keeps unavailable diagnostics counts as null (no invented zero)', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          ...diagnosticsPayload,
          candidates: [
            {
              ...diagnosticsPayload.candidates[0],
              distanceKm: 1.42,
              latitude: 10.77,
              longitude: 106.7,
              phone: '0909888777',
            },
          ],
        },
      },
    } as never);

    const diag = await actualModule.smMatchingApi.getCandidateDiagnostics('vg1', readOptions());
    expect(getSpy.mock.calls[0][0]).toBe('/service-manager/matching/units/vg1/candidate-diagnostics');
    expect(diag.skilledCount).toBeNull();
    expect(diag.locationEligibleCount).toBeNull();
    expect(diag.eligibleCount).toBeNull();
    expect(diag.topRejectionSummary).toBeNull();
    expect(diag.candidates[0].distanceBand).toEqual({ minKm: 0, maxKm: 3 });
    for (const forbidden of ['distanceKm', 'latitude', 'longitude', 'phone']) {
      expect(diag.candidates[0]).not.toHaveProperty(forbidden);
    }

    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          ...diagnosticsPayload,
          candidates: [{ ...diagnosticsPayload.candidates[0], distanceBand: { minKm: 5, maxKm: 3 } }],
        },
      },
    } as never);
    await expect(actualModule.smMatchingApi.getCandidateDiagnostics('vg1', readOptions())).rejects.toThrow();
  });
});

describe('Service Manager matching request scope (401 no replay)', () => {
  const originalAdapter = apiClient.defaults.adapter;
  const unauthorized = (config: InternalAxiosRequestConfig) =>
    new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
      status: 401,
      statusText: 'Unauthorized',
      headers: {},
      config,
      data: { message: 'Unauthorized' },
    });

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    localStorage.setItem('access_token', 'sm-a-token');
    localStorage.setItem('refresh_token', 'sm-a-refresh');
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
  });

  it('rejects scoped 401 locally without refresh or invalidating the replacement session', async () => {
    localStorage.setItem('access_token', 'sm-b-token');
    localStorage.setItem('refresh_token', 'sm-b-refresh');
    const calls: string[] = [];
    const authorizations: string[] = [];
    apiClient.defaults.adapter = (async (config) => {
      calls.push(String(config.url));
      authorizations.push(String(config.headers?.Authorization ?? ''));
      throw unauthorized(config);
    }) as AxiosAdapter;
    const invalidated = vi.fn();
    window.addEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);

    await expect(
      actualModule.smMatchingApi.listQueue(
        { bucket: 'waiting' },
        { accessToken: 'sm-a-token', signal: new AbortController().signal },
      ),
    ).rejects.toBeTruthy();
    await flushPromises();

    expect(calls).toEqual(['/service-manager/matching/queue']);
    expect(authorizations).toEqual(['Bearer sm-a-token']);
    expect(localStorage.getItem('access_token')).toBe('sm-b-token');
    expect(localStorage.getItem('refresh_token')).toBe('sm-b-refresh');
    expect(invalidated).not.toHaveBeenCalled();
    window.removeEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);
  });
});

describe('Matching queue navigation & route guards', () => {
  it('shows matching queue only to SM with booking:read_all and keeps Admin nav unchanged', () => {
    const pathsOf = (role: string, permissions?: string[]) =>
      consoleNavigation(role, permissions).flatMap((group) => group.items.map((item) => item.path));

    expect(pathsOf('SERVICE_MANAGER', ['booking:read_all'])).toContain('/console/matching');
    expect(pathsOf('SERVICE_MANAGER', ['user:read_all'])).not.toContain('/console/matching');

    const adminPaths = pathsOf('ADMIN');
    expect(adminPaths).not.toContain('/console/matching');
    expect(adminPaths).toContain('/console/orders');

    const matchingRoute = appRouter.resolve('/console/matching').matched.at(-1);
    expect(matchingRoute?.meta.roles).toEqual(['SERVICE_MANAGER', 'ADMIN']);
    expect(matchingRoute?.meta.permission).toBe('booking:read_all');
  });
});

describe('ConsoleMatchingQueuePage behavior', () => {
  const mounted: Array<{ unmount: () => void }> = [];

  async function mountPage(initialRoute?: string) {
    if (initialRoute) {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          {
            path: '/console/matching',
            name: 'console-matching',
            component: ConsoleMatchingQueuePage,
          },
        ],
      });
      await router.push(initialRoute);
      await router.isReady();
      const wrapper = mount(ConsoleMatchingQueuePage, {
        global: {
          plugins: [router],
          stubs: { RouterLink: RouterLinkStub, Teleport: true },
        },
      });
      mounted.push(wrapper);
      return { wrapper, router };
    }
    const wrapper = mount(ConsoleMatchingQueuePage, {
      global: { stubs: { RouterLink: RouterLinkStub, Teleport: true } },
    });
    mounted.push(wrapper);
    return { wrapper, router: null };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
    listQueue.mockResolvedValue(pageOf([standaloneRow, visitGroupRow], 45));
    getUnitDetail.mockResolvedValue(groupDetail);
    getCandidateDiagnostics.mockResolvedValue(diagnosticsPayload);
  });

  afterEach(() => {
    mounted.splice(0).forEach((w) => w.unmount());
  });

  it('defaults to bucket=waiting, syncs URL filters/search/sort/page and displays one row per VisitGroup', async () => {
    const { wrapper, router } = await mountPage('/console/matching?bucket=waiting');
    await flushPromises();

    expect(listQueue).toHaveBeenCalledWith(
      expect.objectContaining({ bucket: 'waiting', sort: 'attention', page: 1, pageSize: 20 }),
      expect.objectContaining({ accessToken: 'token-sm-a', signal: expect.any(AbortSignal) }),
    );
    expect(wrapper.get('[data-testid="matching-unit-scope-note"]').text()).toContain('nhóm nhiều thiết bị');
    expect(wrapper.get('[data-testid="matching-row-vg1"]').text()).toContain('VG-AABBCCDD');
    expect(wrapper.get('[data-testid="matching-row-vg1"]').text()).toContain('Nhóm 3 thiết bị');
    expect(wrapper.get('[data-testid="matching-row-b1"]').text()).toContain('BK-11223344');

    await wrapper.get('select[aria-label="Nhóm trạng thái"]').setValue('exhausted');
    await flushPromises();
    expect(listQueue.mock.calls.at(-1)?.[0]).toMatchObject({ bucket: 'exhausted', page: 1 });
    expect(router!.currentRoute.value.query.bucket).toBe('exhausted');

    await wrapper.get('select[aria-label="Sắp xếp"]').setValue('created_desc');
    await flushPromises();
    expect(listQueue.mock.calls.at(-1)?.[0]).toMatchObject({ sort: 'created_desc', page: 1 });
    expect(router!.currentRoute.value.query.sort).toBe('created_desc');

    await wrapper.get('input[type="search"]').setValue('VG-AABBCCDD');
    await flushPromises();
    expect(listQueue.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'VG-AABBCCDD', page: 1 });
    expect(router!.currentRoute.value.query.search).toBe('VG-AABBCCDD');

    await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(listQueue.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2 });
    expect(router!.currentRoute.value.query.page).toBe('2');
  });

  it('hydrates filters, search, sort and page from initial URL query', async () => {
    await mountPage('/console/matching?bucket=exhausted&sort=created_desc&page=2&search=khach&overdue=true');
    await flushPromises();

    expect(listQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: 'exhausted',
        sort: 'created_desc',
        page: 2,
        search: 'khach',
        overdue: true,
      }),
      expect.any(Object),
    );
  });

  it('opens read-only unit detail and candidate diagnostics without mutation controls or raw codes', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();

    await wrapper.get('[data-testid="matching-row-vg1"] button').trigger('click');
    await flushPromises();

    expect(getUnitDetail).toHaveBeenCalledWith(
      'vg1',
      expect.objectContaining({ accessToken: 'token-sm-a', signal: expect.any(AbortSignal) }),
    );
    expect(getCandidateDiagnostics).toHaveBeenCalledWith(
      'vg1',
      expect.objectContaining({ accessToken: 'token-sm-a', signal: expect.any(AbortSignal) }),
    );

    const drawer = wrapper.get('[data-testid="matching-drawer"]');
    expect(drawer.get('[data-testid="matching-readonly-notice"]').text()).toContain('Chế độ chỉ đọc');
    expect(drawer.text()).toContain('Đã xác nhận hết danh sách gợi ý');
    expect(drawer.text()).toContain('Có thông báo hết danh sách gợi ý');
    expect(drawer.text()).toContain('Mọi lời mời đều ở trạng thái kết thúc');
    expect(drawer.text()).toContain('Chưa ghi nhận đơn sửa chữa');
    expect(drawer.text()).toContain('Dưới 3 km');
    expect(drawer.text()).toContain('Từ 10 km trở lên');
    expect(drawer.text()).toContain('Không khả dụng');
    expect(drawer.text()).not.toMatch(CODE);
    expect(drawer.text()).not.toContain('Phân công');
    expect(drawer.text()).not.toContain('Gán kỹ thuật viên');

    const hrefs = hrefsOf(wrapper);
    expect(hrefs).toContain('/console/orders/ord-1');
    expect(hrefs).toContain('/console/support/sup-1');
  });

  it('withholds order and support links when permissions are missing', async () => {
    signIn('sm-no-links', ['booking:read_all']);
    const { wrapper } = await mountPage();
    await flushPromises();

    expect(hrefsOf(wrapper)).not.toContain('/console/orders/ord-1');
    await wrapper.get('[data-testid="matching-row-vg1"] button').trigger('click');
    await flushPromises();

    const hrefs = hrefsOf(wrapper);
    expect(hrefs.some((href) => href.startsWith('/console/orders/'))).toBe(false);
    expect(hrefs.some((href) => href.startsWith('/console/support/'))).toBe(false);
  });

  it.each([
    [null, 'Chưa có bằng chứng phân loại từ máy chủ.'],
    [{
      isVerifiedExhausted: false,
      reasonCode: 'UNKNOWN_CLOSED',
      evidenceFlags: [],
    } as const, 'Chưa đủ căn cứ xác nhận hết danh sách gợi ý'],
  ] as const)('handles unknown CLOSED evidence %j', async (exhaustionEvidence, expectedLabel) => {
    const unknownRow = {
      ...standaloneRow,
      unitId: 'b-unk',
      unitCode: 'BK-99990000',
      bookingStatus: 'closed' as const,
      matchingState: 'closed_unknown' as const,
    };
    listQueue.mockResolvedValueOnce(pageOf([unknownRow]));
    getUnitDetail.mockResolvedValueOnce({
      ...groupDetail,
      ...unknownRow,
      devices: [],
      exhaustionEvidence: exhaustionEvidence === null
        ? null
        : { ...exhaustionEvidence, evidenceFlags: [...exhaustionEvidence.evidenceFlags] },
      invitations: [],
      linkedOrders: null,
      linkedSupportCases: null,
    });

    const { wrapper } = await mountPage();
    await flushPromises();

    expect(wrapper.get('[data-testid="matching-row-b-unk"]').text()).toContain('Đã đóng (chưa rõ nguyên nhân)');
    await wrapper.get('[data-testid="matching-row-b-unk"] button').trigger('click');
    await flushPromises();

    const evidence = wrapper.get('[data-testid="matching-exhaustion-evidence"]');
    expect(evidence.text()).toContain(expectedLabel);
    expect(evidence.text()).not.toContain('Đã xác nhận hết danh sách gợi ý');
  });

  it('clears rows and drawer on 403 revocation without retry loop and drops stale data on principal change and tab hide', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="matching-row-vg1"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(true);

    // Tab hide immediately clears rows and drawer
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-row-vg1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);

    // Return + focus coalesces and revalidates; 403 triggers denied with zero replay
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    listQueue.mockRejectedValueOnce({ response: { status: 403 } });
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="matching-denied"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="matching-row-vg1"]').exists()).toBe(false);

    // Principal change drops denied/old state and ignores late answer from previous account
    const lateOld = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => lateOld.promise as never);
    signIn('sm-new', ['booking:read_all']);
    await flushPromises();
    expect(listQueue).toHaveBeenCalledTimes(3);

    listQueue.mockResolvedValueOnce(pageOf([{ ...standaloneRow, unitId: 'b-new', unitCode: 'BK-NEW00001' }]));
    signIn('sm-final', ['booking:read_all']);
    await flushPromises();
    expect(wrapper.text()).toContain('BK-NEW00001');

    lateOld.resolve(pageOf([{ ...standaloneRow, unitId: 'b-old', unitCode: 'BK-OLD99999' }]));
    await flushPromises();
    expect(wrapper.text()).not.toContain('BK-OLD99999');
  });
});
