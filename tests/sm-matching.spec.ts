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

const { listQueue, getUnitDetail, getCandidateDiagnostics, sendInvitation } = vi.hoisted(() => ({
  listQueue: vi.fn(),
  getUnitDetail: vi.fn(),
  getCandidateDiagnostics: vi.fn(),
  sendInvitation: vi.fn(),
}));

vi.mock('../src/api/sm-matching.api', async () => {
  const actual = await vi.importActual<typeof import('../src/api/sm-matching.api')>(
    '../src/api/sm-matching.api',
  );
  return {
    ...actual,
    smMatchingApi: { listQueue, getUnitDetail, getCandidateDiagnostics, sendInvitation },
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
      manualAcceptOnly: false,
      source: 'customer_auto' as const,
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
  dispatchCapability: { allowed: true, reasonCode: null },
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
  permissions: string[] = ['booking:read_all', 'order:read_related', 'support:read_all', 'assignment:override'],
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
  const postSpy = vi.spyOn(apiClient, 'post');

  beforeEach(() => {
    getSpy.mockReset();
    postSpy.mockReset();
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

  it('maps additive R4.42 capability and invitation source without rejecting unknown reason codes', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          ...groupDetail,
          dispatchCapability: { allowed: false, reasonCode: 'FUTURE_SERVER_REASON' },
          invitations: [
            { ...groupDetail.invitations[0], manualAcceptOnly: true, source: null },
            { ...groupDetail.invitations[0], id: 'inv-2', manualAcceptOnly: null, source: 'customer_auto' },
            { ...groupDetail.invitations[0], id: 'inv-3', manualAcceptOnly: null, source: 'legacy_unknown' },
            { ...groupDetail.invitations[0], id: 'inv-4', manualAcceptOnly: null, source: null },
          ],
        },
      },
    } as never);

    const detail = await actualModule.smMatchingApi.getUnitDetail('vg1', readOptions());
    expect(detail.dispatchCapability).toEqual({ allowed: false, reasonCode: 'FUTURE_SERVER_REASON' });
    expect(detail.invitations.map((invitation) => invitation.source)).toEqual([
      'staff_manual',
      'customer_auto',
      null,
      null,
    ]);
    expect(detail.invitations[0].manualAcceptOnly).toBe(true);
    expect(detail.invitations[1].manualAcceptOnly).toBeNull();
  });

  it('tolerates a missing capability and fails closed on a non-boolean allowed value', async () => {
    getSpy.mockResolvedValueOnce({
      data: { data: { ...groupDetail, dispatchCapability: null } },
    } as never);
    const missing = await actualModule.smMatchingApi.getUnitDetail('vg1', readOptions());
    expect(missing.dispatchCapability).toBeNull();

    getSpy.mockResolvedValueOnce({
      data: { data: { ...groupDetail, dispatchCapability: { allowed: 'yes', reasonCode: '' } } },
    } as never);
    const malformed = await actualModule.smMatchingApi.getUnitDetail('vg1', readOptions());
    expect(malformed.dispatchCapability).toEqual({ allowed: false, reasonCode: null });
  });

  it('sends a whitelisted manual invitation with scoped token/signal and returns only safe fields', async () => {
    postSpy.mockResolvedValueOnce({
      data: {
        data: {
          invitationId: 'inv-manual-1',
          groupId: 'ig-manual-1',
          unitId: 'vg1',
          status: 'pending',
          expiresAt: '2026-12-12T02:00:00Z',
          technicianId: 't2',
          reason: 'private reason must be dropped',
          customerPhone: '0909123456',
        },
      },
    } as never);

    const sent = await actualModule.smMatchingApi.sendInvitation(
      ' vg1 ',
      {
        technicianId: ' t2 ',
        reason: '  Kỹ thuật viên phù hợp khu vực và tay nghề  ',
        requestId: ' 11111111-1111-4111-8111-111111111111 ',
      },
      readOptions(),
    );

    const [url, body, config] = postSpy.mock.calls[0];
    expect(url).toBe('/service-manager/matching/units/vg1/invitations');
    expect(body).toEqual({
      technicianId: 't2',
      reason: 'Kỹ thuật viên phù hợp khu vực và tay nghề',
      requestId: '11111111-1111-4111-8111-111111111111',
    });
    expect(config?.staffKycScoped).toBe(true);
    expect(config?.headers?.Authorization).toBe('Bearer staff-token');
    expect(config?.signal).toBeInstanceOf(AbortSignal);
    expect(sent).toEqual({
      invitationId: 'inv-manual-1',
      groupId: 'ig-manual-1',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: '2026-12-12T02:00:00Z',
      technicianId: 't2',
    });
    expect(sent).not.toHaveProperty('reason');
    expect(sent).not.toHaveProperty('customerPhone');
  });

  it('rejects an invalid reason and a sent invitation missing required fields', async () => {
    await expect(
      actualModule.smMatchingApi.sendInvitation(
        'vg1',
        { technicianId: 't2', reason: ' ngắn ', requestId: 'req-1' },
        readOptions(),
      ),
    ).rejects.toThrow();
    expect(postSpy).not.toHaveBeenCalled();

    postSpy.mockResolvedValueOnce({
      data: { data: { invitationId: 'inv-1', unitId: 'vg1', status: 'pending' } },
    } as never);
    await expect(
      actualModule.smMatchingApi.sendInvitation(
        'vg1',
        { technicianId: 't2', reason: 'Lý do hợp lệ cho lời mời', requestId: 'req-1' },
        readOptions(),
      ),
    ).rejects.toThrow();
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

  it('rejects a scoped POST 401 without refreshing or retrying the write', async () => {
    const calls: string[] = [];
    const authorizations: string[] = [];
    apiClient.defaults.adapter = (async (config) => {
      calls.push(`${String(config.method ?? 'get').toUpperCase()} ${String(config.url)}`);
      authorizations.push(String(config.headers?.Authorization ?? ''));
      throw unauthorized(config);
    }) as AxiosAdapter;
    const invalidated = vi.fn();
    window.addEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);

    await expect(
      actualModule.smMatchingApi.sendInvitation(
        'vg1',
        { technicianId: 't2', reason: 'Lý do hợp lệ cho lời mời', requestId: 'req-1' },
        { accessToken: 'sm-a-token', signal: new AbortController().signal },
      ),
    ).rejects.toBeTruthy();
    await flushPromises();

    expect(calls).toEqual(['POST /service-manager/matching/units/vg1/invitations']);
    expect(authorizations).toEqual(['Bearer sm-a-token']);
    expect(localStorage.getItem('access_token')).toBe('sm-a-token');
    expect(localStorage.getItem('refresh_token')).toBe('sm-a-refresh');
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
    sendInvitation.mockResolvedValue({
      invitationId: 'inv-manual-1',
      groupId: 'ig-manual-1',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: '2099-12-12T02:00:00Z',
      technicianId: 't2',
    });
  });

  afterEach(() => {
    mounted.splice(0).forEach((w) => w.unmount());
  });

  it('opens a linked confirmed unit outside the current page without auto-inviting', async () => {
    listQueue.mockResolvedValueOnce(pageOf([standaloneRow]));
    const { wrapper, router } = await mountPage('/console/matching?unitId=vg1');
    await flushPromises();
    expect(getUnitDetail).toHaveBeenCalledWith('vg1', expect.anything());
    expect(wrapper.find('[data-testid="matching-readonly-notice"]').exists()).toBe(true);
    expect(getCandidateDiagnostics).toHaveBeenCalledWith('vg1', expect.anything());
    expect(sendInvitation).not.toHaveBeenCalled();
    await wrapper.get('button[aria-label="Đóng"]').trigger('click');
    await flushPromises();
    expect(router!.currentRoute.value.query.unitId).toBeUndefined();
  });

  it('rejects a mismatched target and ignores a superseded deep link', async () => {
    const first = deferred<typeof groupDetail>();
    getUnitDetail.mockImplementationOnce(() => first.promise);
    const { wrapper, router } = await mountPage('/console/matching?unitId=vg1');
    await flushPromises();
    await router!.push('/console/matching?unitId=second');
    await flushPromises();
    first.resolve(groupDetail);
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-readonly-notice"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-target-error"]').exists()).toBe(true);
    expect(getCandidateDiagnostics).not.toHaveBeenCalled();
    expect(sendInvitation).not.toHaveBeenCalled();
  });

  it('preserves an off-page link across focus without letting a stale refresh displace a newer link', async () => {
    const { wrapper, router } = await mountPage('/console/matching?unitId=vg1');
    await flushPromises();
    const oldPage = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => oldPage.promise);
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    const other = deferred<typeof groupDetail>();
    getUnitDetail.mockImplementationOnce(() => other.promise);
    await router!.push('/console/matching?unitId=second');
    await flushPromises();
    oldPage.resolve(pageOf([visitGroupRow]));
    await flushPromises();
    other.resolve({ ...groupDetail, unitId: 'second', unitCode: 'NEW-SECOND' });
    await flushPromises();
    expect(wrapper.get('[data-testid="matching-drawer"]').text()).toContain('NEW-SECOND');
    expect(getUnitDetail.mock.calls.map(call => call[0])).toEqual(['vg1', 'second']);
    expect(sendInvitation).not.toHaveBeenCalled();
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

  it('opens read-only unit detail, candidate diagnostics and gated invite control without manual assignment', async () => {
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
    expect(drawer.get('[data-testid="matching-readonly-notice"]').text()).toContain('Dữ liệu chỉ đọc');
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
    expect(drawer.text()).not.toContain('Tự động gán');

    expect(drawer.find('[data-testid="matching-invite-t2"]').exists()).toBe(true);
    expect(drawer.find('[data-testid="matching-dispatch-reason"]').exists()).toBe(false);

    const hrefs = hrefsOf(wrapper);
    expect(hrefs).toContain('/console/orders/ord-1');
    expect(hrefs).toContain('/console/support/sup-1');
  });

  async function openGroupDetail(wrapper: ReturnType<typeof mount>) {
    await wrapper.get('[data-testid="matching-row-vg1"] button').trigger('click');
    await flushPromises();
  }

  it('gates the manual invite control on assignment:override and hides it without permission', async () => {
    signIn('sm-no-override', ['booking:read_all', 'order:read_related', 'support:read_all']);
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    expect(wrapper.find('[data-testid="matching-invite-t2"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-dispatch-reason"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="matching-diagnostics"]').text()).not.toContain('Phân công');
  });

  it.each([
    ['EXISTING_SERVICE_ORDER', 'Đơn vị đã có đơn sửa chữa nên không thể mời thêm kỹ thuật viên.'],
    ['FUTURE_SERVER_REASON', 'Hiện chưa thể gửi lời mời thủ công cho đơn vị này.'],
  ])('shows a truthful reason and no invite control when capability is blocked (%s)', async (reasonCode, expected) => {
    getUnitDetail.mockResolvedValueOnce({
      ...groupDetail,
      dispatchCapability: { allowed: false, reasonCode },
    });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    const reason = wrapper.get('[data-testid="matching-dispatch-reason"]');
    expect(reason.text()).toContain(expected);
    expect(reason.text()).not.toContain(reasonCode);
    expect(wrapper.find('[data-testid="matching-invite-t2"]').exists()).toBe(false);
  });

  it('fails closed without a banner when the server sends no dispatch capability', async () => {
    getUnitDetail.mockResolvedValueOnce({ ...groupDetail, dispatchCapability: null });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    expect(wrapper.find('[data-testid="matching-dispatch-reason"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-invite-t2"]').exists()).toBe(false);
  });

  it('labels manual vs automatic invitations with truthful pending and accepted outcomes', async () => {
    getUnitDetail.mockResolvedValueOnce({
      ...groupDetail,
      invitations: [
        {
          ...groupDetail.invitations[0],
          id: 'inv-manual-pending',
          status: 'pending' as const,
          manualAcceptOnly: true,
          source: 'staff_manual' as const,
          technician: { id: 't2', code: 'KTV-00020002', fullName: 'Lê Kỹ Thuật' },
          expiresAt: '2026-12-12T02:00:00Z',
        },
        {
          ...groupDetail.invitations[0],
          id: 'inv-manual-closed',
          status: 'declined' as const,
          manualAcceptOnly: true,
          source: 'staff_manual' as const,
        },
        {
          ...groupDetail.invitations[0],
          id: 'inv-manual-accepted',
          status: 'accepted' as const,
          manualAcceptOnly: true,
          source: 'staff_manual' as const,
        },
        {
          ...groupDetail.invitations[0],
          id: 'inv-unknown',
          status: 'expired' as const,
          manualAcceptOnly: null,
          source: null,
        },
        {
          ...groupDetail.invitations[0],
          id: 'inv-auto-pending',
          status: 'pending' as const,
          manualAcceptOnly: false,
          source: 'customer_auto' as const,
        },
      ],
    });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    const text = wrapper.get('[data-testid="matching-drawer"]').text();
    expect(text).toContain('SM mời thủ công');
    expect(text).toContain('Tự động');
    expect(text).toContain('Chưa xác định nguồn');
    expect(text).toContain('Đang chờ kỹ thuật viên phản hồi lời mời này.');
    // A declined or old invitation cannot establish whether a different invitation led to an order.
    expect(text).not.toContain('chưa tạo đơn sửa chữa');
    expect(text).not.toContain('Chưa tạo đơn sửa chữa');
    expect(text).toContain('Lời mời này không còn chờ phản hồi.');
    expect(text).toContain('Kỹ thuật viên đã nhận việc. Xem đơn sửa chữa liên quan bên dưới.');
    expect(text).toContain('Hạn:');
  });

  it('does not promise an order on an accepted invitation with no linked order returned', async () => {
    getUnitDetail.mockResolvedValueOnce({
      ...groupDetail, linkedOrders: [],
      invitations: [
        { ...groupDetail.invitations[0], status: 'accepted' as const, source: 'staff_manual', manualAcceptOnly: true },
        { ...groupDetail.invitations[0], id: 'inv-late', status: 'pending' as const, isExpiredAtRead: true, source: 'staff_manual', manualAcceptOnly: true },
      ],
    });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);
    const text = wrapper.get('[data-testid="matching-drawer"]').text();
    expect(text).toContain('Kỹ thuật viên đã nhận việc · đang cập nhật đơn sửa chữa.');
    expect(text).toContain('Lời mời này đã hết hạn.');
    expect(text).not.toContain('đơn sửa chữa đã được tạo');
    expect(text).not.toContain('Xem đơn sửa chữa liên quan');
  });

  it('validates the invitation reason in Vietnamese and never posts an invalid intent', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await flushPromises();
    const dialog = wrapper.get('[data-testid="matching-invite-dialog"]');
    expect(dialog.text()).toContain('VG-AABBCCDD');
    expect(dialog.text()).toContain('Lê Kỹ Thuật');
    expect(dialog.text()).toContain('KTV-00020002');
    expect(dialog.text()).toContain(
      'Đây là lời mời, không ép gán đơn. Đơn dịch vụ chỉ được tạo khi kỹ thuật viên bấm Nhận việc.',
    );

    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    expect(wrapper.get('[data-testid="matching-invite-error"]').text()).toContain('Vui lòng nhập lý do mời');

    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('  lỗi  ');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    expect(wrapper.get('[data-testid="matching-invite-error"]').text()).toContain('ít nhất 5 ký tự');

    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('a'.repeat(501));
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    expect(wrapper.get('[data-testid="matching-invite-error"]').text()).toContain('không được vượt quá 500 ký tự');
    expect(sendInvitation).not.toHaveBeenCalled();
  });

  it('sends once while submitting, closes the dialog and reports a pending invitation truthfully', async () => {
    const pending = deferred<{
      invitationId: string;
      groupId: string | null;
      unitId: string;
      status: 'pending';
      expiresAt: string | null;
      technicianId: string;
    }>();
    sendInvitation.mockImplementationOnce(() => pending.promise);
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    expect(sendInvitation).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="matching-invite-confirm"]').attributes('disabled')).toBeDefined();
    const [unitId, body, options] = sendInvitation.mock.calls[0];
    expect(unitId).toBe('vg1');
    expect(body).toEqual({
      technicianId: 't2',
      reason: 'Kỹ thuật viên phù hợp khu vực và tay nghề',
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
    expect(options).toEqual({
      accessToken: 'token-sm-a',
      signal: expect.any(AbortSignal),
    });

    pending.resolve({
      invitationId: 'inv-manual-1',
      groupId: 'ig-manual-1',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: '2099-12-12T02:00:00Z',
      technicianId: 't2',
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
    const notice = wrapper.get('[data-testid="matching-invite-notice"]').text();
    expect(notice).toContain('Đã gửi lời mời tới Lê Kỹ Thuật');
    expect(notice).toContain('bấm Nhận việc');
    expect(notice).not.toContain('đơn sửa chữa đã được tạo');
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(2);
  });

  it('keeps the requestId for the same intent after a network error and rotates it when the reason changes', async () => {
    sendInvitation.mockRejectedValueOnce({ response: { status: 502 } });
    sendInvitation.mockRejectedValueOnce({ response: { status: 502 } });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    const reasonInput = wrapper.get('[data-testid="matching-invite-reason"]');
    await reasonInput.setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-invite-error"]').exists()).toBe(true);

    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    await reasonInput.setValue('Kỹ thuật viên phù hợp khu vực, tay nghề và lịch trống');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    expect(sendInvitation).toHaveBeenCalledTimes(3);
    const firstId = sendInvitation.mock.calls[0][1].requestId;
    expect(sendInvitation.mock.calls[1][1].requestId).toBe(firstId);
    expect(sendInvitation.mock.calls[2][1].requestId).not.toBe(firstId);
  });

  it('does not claim an order from an accepted invitation alone', async () => {
    sendInvitation.mockResolvedValueOnce({
      invitationId: 'inv-manual-2',
      groupId: 'ig-manual-2',
      unitId: 'vg1',
      status: 'accepted',
      expiresAt: null,
      technicianId: 't2',
    });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="matching-invite-notice"]').text()).toContain(
      'Kỹ thuật viên Lê Kỹ Thuật đã nhận việc. Đang cập nhật đơn sửa chữa.',
    );
  });

  async function submitGroupInvite() {
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  it.each([
    ['declined', 'Đã từ chối'],
    ['expired', 'Đã hết hạn'],
    ['cancelled', 'Đã hủy'],
    ['standby', 'Dự bị'],
  ])('reports the returned %s status instead of claiming a new invitation was sent', async (status, label) => {
    sendInvitation.mockResolvedValueOnce({
      invitationId: 'inv-manual-1', groupId: null, unitId: 'vg1', status, expiresAt: null, technicianId: 't2',
    });
    const wrapper = await submitGroupInvite();
    const notice = wrapper.get('[data-testid="matching-invite-notice"]').text();
    expect(notice).toContain(label);
    expect(notice).not.toContain('Đã gửi');
    expect(notice).not.toContain('đã được tạo');
  });

  it('reports an elapsed pending replay as expired instead of claiming a new invitation was sent', async () => {
    sendInvitation.mockResolvedValueOnce({
      invitationId: 'inv-manual-replay',
      groupId: 'ig-manual-1',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: '2000-01-01T00:00:00Z',
      technicianId: 't2',
    });
    const wrapper = await submitGroupInvite();
    const notice = wrapper.get('[data-testid="matching-invite-notice"]').text();
    expect(notice).toContain('Đã hết hạn');
    expect(notice).not.toContain('Đã gửi');
    expect(notice).not.toContain('đã được tạo');
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(2);
  });

  it('keeps the live pending notice when the replay deadline is still in the future', async () => {
    sendInvitation.mockResolvedValueOnce({
      invitationId: 'inv-manual-live',
      groupId: 'ig-manual-1',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: '2099-01-01T00:00:00Z',
      technicianId: 't2',
    });
    const wrapper = await submitGroupInvite();
    const notice = wrapper.get('[data-testid="matching-invite-notice"]').text();
    expect(notice).toContain('Đã gửi lời mời tới Lê Kỹ Thuật');
    expect(notice).not.toContain('Đã hết hạn');
  });

  describe('invitation draft across a tab switch', () => {
    const setVisibility = (value: 'hidden' | 'visible') =>
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    const leaveTab = async () => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      await flushPromises();
    };
    const returnToTab = async () => {
      setVisibility('visible');
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      await flushPromises();
    };
    const composeInvite = async (wrapper: ReturnType<typeof mount>) => {
      await openGroupDetail(wrapper);
      await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
      await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên gần khách và rảnh lịch');
    };
    afterEach(() => setVisibility('visible'));

    it('keeps the chosen technician and reason, re-reads the server and never resends on its own', async () => {
      const { wrapper } = await mountPage();
      await flushPromises();
      await composeInvite(wrapper);
      const detailReads = getUnitDetail.mock.calls.length;

      await leaveTab();
      expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
      await returnToTab();

      expect(getUnitDetail.mock.calls.length).toBe(detailReads + 1);
      const reason = wrapper.get('[data-testid="matching-invite-reason"]').element as HTMLTextAreaElement;
      expect(reason.value).toBe('Kỹ thuật viên gần khách và rảnh lịch');
      expect(wrapper.get('[data-testid="matching-invite-dialog"]').text()).toContain('Lê Kỹ Thuật');
      expect(sendInvitation).not.toHaveBeenCalled();
    });

    it('after an unconfirmed send, reopens with a warning and a manual retry reuses the same requestId', async () => {
      const pending = deferred<never>();
      sendInvitation.mockImplementationOnce(() => pending.promise);
      const { wrapper } = await mountPage();
      await flushPromises();
      await composeInvite(wrapper);
      await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
      await flushPromises();
      const firstRequestId = sendInvitation.mock.calls[0][1].requestId;

      await leaveTab();
      await returnToTab();
      expect(sendInvitation).toHaveBeenCalledTimes(1);
      expect(wrapper.get('[data-testid="matching-invite-error"]').text()).toContain('Chưa xác nhận được lời mời');
      expect(wrapper.get('[data-testid="matching-invite-confirm"]').attributes('disabled')).toBeUndefined();

      sendInvitation.mockResolvedValueOnce({
        invitationId: 'inv-1', groupId: null, unitId: 'vg1', status: 'pending',
        expiresAt: '2099-12-12T02:00:00Z', technicianId: 't2',
      });
      await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
      await flushPromises();
      expect(sendInvitation).toHaveBeenCalledTimes(2);
      expect(sendInvitation.mock.calls[1][1].requestId).toBe(firstRequestId);
    });

    it('does not reopen the draft when the server no longer allows inviting, or on another unit', async () => {
      const { wrapper } = await mountPage();
      await flushPromises();
      await composeInvite(wrapper);
      await leaveTab();
      getUnitDetail.mockResolvedValueOnce({
        ...groupDetail, dispatchCapability: { allowed: false, reasonCode: 'EXISTING_SERVICE_ORDER' },
      });
      await returnToTab();
      expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="matching-invite-notice"]').text()).toContain('Bản nháp lời mời đã được bỏ');
      expect(sendInvitation).not.toHaveBeenCalled();
    });

    it('never carries the draft to a different unit', async () => {
      const { wrapper } = await mountPage();
      await flushPromises();
      await composeInvite(wrapper);
      await leaveTab();
      listQueue.mockResolvedValueOnce(pageOf([standaloneRow]));
      await returnToTab();
      expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);

      await wrapper.get('[data-testid="matching-row-b1"] button').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
      expect(sendInvitation).not.toHaveBeenCalled();
    });
  });

  it.each(['close', 'principal', 'hide', 'unmount', 'supersede', 'switch', 'denied'])(
    'does not reopen stale detail after a late invitation refresh (%s)',
    async (action) => {
      const late = deferred<ReturnType<typeof pageOf>>();
      listQueue.mockResolvedValueOnce(pageOf([visitGroupRow])).mockImplementationOnce(() => late.promise);
      if (action === 'denied') sendInvitation.mockRejectedValueOnce({ response: { status: 409 } });
      const wrapper = await submitGroupInvite();
      expect(listQueue).toHaveBeenCalledTimes(2);
      if (action === 'close') await wrapper.get('[data-testid="matching-drawer"]').trigger('click');
      if (action === 'principal') signIn('sm-new');
      if (action === 'hide') {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      }
      if (action === 'unmount') mounted.pop()!.unmount();
      if (action === 'supersede' || action === 'switch') {
        await wrapper.get('select[aria-label="Sắp xếp"]').setValue('created_desc');
        await flushPromises();
        expect(listQueue).toHaveBeenCalledTimes(3);
        if (action === 'switch') await wrapper.get('[data-testid="matching-row-b1"] button').trigger('click');
      }
      await flushPromises();
      if (action === 'denied') late.reject({ response: { status: 403 } });
      else late.resolve(pageOf([visitGroupRow]));
      await flushPromises();

      expect(sendInvitation).toHaveBeenCalledTimes(1);
      expect(getUnitDetail).toHaveBeenCalledTimes(action === 'switch' ? 2 : 1);
      expect(getCandidateDiagnostics).toHaveBeenCalledTimes(action === 'switch' ? 2 : 1);
      if (action === 'switch') expect(wrapper.get('#sm-matching-unit-title').text()).toBe('BK-11223344');
      if (action === 'denied') expect(wrapper.find('[data-testid="matching-denied"]').exists()).toBe(true);
      if (!['switch', 'supersede', 'unmount'].includes(action)) {
        expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);
      }
    },
  );

  it('warns about competing automatic invitations inside the confirmation dialog', async () => {
    getUnitDetail.mockResolvedValueOnce({
      ...groupDetail,
      invitationSummary: { ...groupDetail.invitationSummary, pendingCount: 1 },
    });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="matching-invite-competing-warning"]').text()).toContain(
      'Các lời mời tự động đang chờ hiện tại sẽ bị hủy và thay thế bằng lời mời của SM.',
    );
  });

  it('shows a concise 409 message and refreshes queue, detail and diagnostics immediately', async () => {
    sendInvitation.mockRejectedValueOnce({ response: { status: 409 } });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="matching-invite-error"]').text()).toContain(
      'Trạng thái đơn vị vừa thay đổi. Kiểm tra dữ liệu mới trước khi gửi lại.',
    );
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(2);
    expect(sendInvitation).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="matching-invite-confirm"]').attributes('disabled')).toBeUndefined();
  });

  it.each(['list', 'detail', 'diagnostics', 'candidate removed'])(
    'blocks stale confirmation when the 409 refresh misses %s',
    async (missing) => {
      const { wrapper } = await mountPage();
      await flushPromises();
      await openGroupDetail(wrapper);
      const failure = new Error('offline');
      if (missing === 'list') listQueue.mockRejectedValueOnce(failure);
      if (missing === 'detail') getUnitDetail.mockRejectedValueOnce(failure);
      if (missing === 'diagnostics') getCandidateDiagnostics.mockRejectedValueOnce(failure);
      if (missing === 'candidate removed') {
        getCandidateDiagnostics.mockResolvedValueOnce({ ...diagnosticsPayload, candidates: [] });
      }
      sendInvitation.mockRejectedValueOnce({ response: { status: 409 } });
      await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
      await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
      const confirm = () => wrapper.get('[data-testid="matching-invite-confirm"]');
      await confirm().trigger('click');
      await flushPromises();
      expect(confirm().attributes('disabled')).toBeDefined();
      await confirm().trigger('click');
      expect(sendInvitation).toHaveBeenCalledTimes(1);
    },
  );

  it('closes the dialog and hides write data on a 403 without replaying the invitation', async () => {
    sendInvitation.mockRejectedValueOnce({ response: { status: 403 } });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    expect(sendInvitation).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-denied"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="matching-invite-notice"]').exists()).toBe(false);
  });

  it('aborts and ignores a late invitation answer after the unit changes', async () => {
    const pending = deferred<{
      invitationId: string;
      groupId: string | null;
      unitId: string;
      status: 'pending';
      expiresAt: string | null;
      technicianId: string;
    }>();
    sendInvitation.mockImplementationOnce(() => pending.promise);
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);

    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();

    const signal = sendInvitation.mock.calls[0][2].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await wrapper.get('[data-testid="matching-row-b1"] button').trigger('click');
    await flushPromises();
    expect(signal.aborted).toBe(true);

    pending.resolve({
      invitationId: 'inv-manual-3',
      groupId: 'ig-manual-3',
      unitId: 'vg1',
      status: 'pending',
      expiresAt: null,
      technicianId: 't2',
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-invite-notice"]').exists()).toBe(false);
  });

  it('F08: an invitation left on the way is checked on return with the same requestId, never sent again by itself', async () => {
    const pending = deferred<never>();
    sendInvitation.mockImplementationOnce(() => pending.promise);
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    const firstId = sendInvitation.mock.calls[0][1].requestId;

    // The SM moves to another unit while the answer is on the way, then comes back.
    await wrapper.get('[data-testid="matching-row-b1"] button').trigger('click');
    await flushPromises();
    await openGroupDetail(wrapper);
    expect(sendInvitation).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="matching-invite-checking"]').text()).toContain('Lê Kỹ Thuật');

    // A new invitation to the same technician is not opened while the first is unconfirmed.
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    expect(wrapper.find('[data-testid="matching-invite-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="matching-invite-notice"]').text()).toContain('Kiểm tra lại');

    sendInvitation.mockResolvedValueOnce({ invitationId: 'inv-manual-1', groupId: 'ig-1', unitId: 'vg1', status: 'pending', expiresAt: '2099-12-12T02:00:00Z', technicianId: 't2' });
    await wrapper.get('[data-testid="matching-invite-recheck"]').trigger('click');
    await flushPromises();
    expect(sendInvitation).toHaveBeenCalledTimes(2);
    expect(sendInvitation.mock.calls[1][1]).toMatchObject({ technicianId: 't2', requestId: firstId });
    expect(wrapper.find('[data-testid="matching-invite-checking"]').exists()).toBe(false);
  });

  it('F08: an unknown result settles from the history read when the invitation is already there', async () => {
    sendInvitation.mockRejectedValueOnce({ response: { status: 503 } });
    const { wrapper } = await mountPage();
    await flushPromises();
    await openGroupDetail(wrapper);
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên phù hợp khu vực và tay nghề');
    getUnitDetail.mockResolvedValue({
      ...groupDetail,
      invitations: [...groupDetail.invitations, { ...groupDetail.invitations[0], id: 'inv-recorded', source: 'staff_manual', status: 'pending', technician: { id: 't2', fullName: 'Lê Kỹ Thuật' } }],
    });
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    expect(sendInvitation).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="matching-invite-checking"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="matching-invite-notice"]').text()).toContain('đã được ghi nhận');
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
