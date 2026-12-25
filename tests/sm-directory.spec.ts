import './setup';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';
import apiClient, { AUTH_SESSION_INVALIDATED_EVENT } from '../src/api/client';

// Service Manager read-only directories (R3-32): masked rows, permitted
// sections only, bounded ICT schedule and no stale answer from another account.
const {
  listTechnicians,
  getTechnician,
  getTechnicianSchedule,
  listCustomers,
  getCustomer,
  technicianCounts,
  customerCounts,
} = vi.hoisted(() => ({
  listTechnicians: vi.fn(),
  getTechnician: vi.fn(),
  getTechnicianSchedule: vi.fn(),
  listCustomers: vi.fn(),
  getCustomer: vi.fn(),
  technicianCounts: vi.fn(),
  customerCounts: vi.fn(),
}));

vi.mock('../src/api/sm-directory.api', () => ({
  smDirectoryApi: { listTechnicians, getTechnician, getTechnicianSchedule, listCustomers, getCustomer, technicianCounts, customerCounts },
}));

const cooperationList = vi.hoisted(() => vi.fn());
const cooperationDetail = vi.hoisted(() => vi.fn());
vi.mock('../src/api/technician-cooperation.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/technician-cooperation.api')>()),
  technicianCooperationApi: { list: cooperationList, detail: cooperationDetail, decide: vi.fn() },
}));
import SmTechnicianDirectoryPage from '../src/pages/console/SmTechnicianDirectoryPage.vue';
import SmCustomerDirectoryPage from '../src/pages/console/SmCustomerDirectoryPage.vue';
import { consoleNavigation } from '../src/components/console/console-navigation';

const actualModule = await vi.importActual<typeof import('../src/api/sm-directory.api')>(
  '../src/api/sm-directory.api',
);

const availability = {
  state: 'receiving' as const,
  receiving: true,
  until: null,
  nextStartAt: null,
  certainty: 'known' as const,
  isManualAvailable: true,
  workSuspendedUntil: null,
};

const allSections = {
  orders: true,
  bookings: true,
  support: true,
  warranty: true,
  reputation: true,
  kyc: true,
};

const noSections = {
  orders: false,
  bookings: false,
  support: false,
  warranty: false,
  reputation: false,
  kyc: false,
};

const techRow = {
  id: 't1',
  code: 'KTV-001',
  fullName: 'Nguyễn Văn Thợ',
  maskedPhone: '090••••567',
  maskedEmail: 't***@fixhome.vn',
  accountStatus: 'active' as const,
  profileStatus: {
    verificationStatus: 'verified',
    onboardingStatus: 'approved',
    reviewMode: 'online' as const,
    reviewStage: 'approved',
  },
  identityStatus: 'verified' as const,
  availability,
  serviceAreas: [
    { provinceCode: '79', provinceName: 'TP. Hồ Chí Minh', districtCode: '760', districtName: 'Quận 1' },
  ],
  categories: [{ code: 'ac', name: 'Máy lạnh' }],
  currentOrder: { id: 'o9', code: 'FH-9', status: 'accepted', serviceName: 'Vệ sinh máy lạnh', scheduledAt: null, createdAt: null },
  nextOfficeVisit: null,
  completedOrdersCount: 12,
  averageRating: 4.7,
  ratingCount: 20,
  reliabilityScore: 95,
  reputationPoints: 100,
  createdAt: '2026-01-02T03:04:05Z',
};

const techDetail = {
  ...techRow,
  yearsExperience: 5,
  serviceRadiusKm: 10,
  priorityBoostUntil: null,
  skills: [
    {
      id: 's1',
      serviceId: 'sv1',
      serviceCode: 'AC',
      serviceName: 'Vệ sinh máy lạnh',
      categoryCode: 'ac',
      categoryName: 'Máy lạnh',
      level: 'expert',
      verificationStatus: 'verified',
      isActive: true,
    },
  ],
  schedules: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }],
  upcomingTimeOff: [
    {
      id: 'to1',
      startAt: '2026-12-15T00:00:00Z',
      endAt: '2026-12-16T00:00:00Z',
      reason: 'Bí mật nội bộ',
    },
  ],
  officeVisits: [
    {
      id: 'v1',
      status: 'attended' as const,
      scheduledAt: '2026-12-01T02:00:00Z',
      officeName: 'Trụ sở Quận 1',
      isCurrentAttempt: true,
    },
  ],
  orderCounts: { completed: 12 },
  recentOrders: [
    { id: 'o1', code: 'FH-1', status: 'completed', serviceName: null, scheduledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ],
  supportCases: [{ id: 'sp1', code: 'HT-1', status: 'open', type: null, createdAt: null }],
  warrantyClaims: [{ id: 'w1', code: 'BH-1', status: 'pending', scheduledAt: null, createdAt: null }],
  reputationEvents: [
    { kind: 'violation', delta: -10, pointsAfter: 90, reason: 'Huỷ đơn', createdAt: '2026-12-02T00:00:00Z' },
  ],
  availableSections: allSections,
};

const schedule = {
  technicianId: 't1',
  timeZone: 'Asia/Ho_Chi_Minh',
  fromDate: '2026-12-12',
  toDateExclusive: '2026-12-19',
  availability,
  weeklySchedules: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }],
  timeOffs: [
    { id: 'to2', startAt: '2026-12-14T00:00:00Z', endAt: '2026-12-14T12:00:00Z', reason: 'Lý do riêng tư' },
  ],
  officeVisits: [
    {
      id: 'v2',
      status: 'scheduled' as const,
      scheduledAt: '2026-12-13T02:00:00Z',
      officeName: 'Trụ sở Quận 1',
      isCurrentAttempt: true,
    },
  ],
  scheduledOrders: [
    { id: 'o2', code: 'FH-2', status: 'accepted', serviceName: null, scheduledAt: '2026-12-13T02:00:00Z', createdAt: null },
  ],
  warrantyVisits: [
    { id: 'w2', code: 'BH-2', status: 'scheduled', scheduledAt: '2026-12-14T02:00:00Z', createdAt: null },
  ],
  availableSections: { ...allSections, bookings: false },
};

const customerRow = {
  id: 'c1',
  code: 'KH-001',
  fullName: 'Trần Thị Khách',
  maskedPhone: '••••5678',
  maskedEmail: 'k***@gmail.com',
  accountStatus: 'active' as const,
  bookingSuspendedUntil: null,
  identityStatus: 'verified' as const,
  reputationPoints: 96,
  activeBookingsCount: 1,
  activeOrdersCount: 2,
  latestOrderAt: '2026-12-10T03:00:00Z',
  createdAt: '2026-02-03T04:05:06Z',
};

const customerDetail = {
  ...customerRow,
  identityReviewedAt: '2026-02-04T00:00:00Z',
  recentBookings: [{ id: 'b1', code: 'BK-1', status: 'matched', serviceName: null, scheduledAt: null, createdAt: null }],
  recentOrders: [
    { id: 'o-c1', code: 'FH-C1', status: 'completed', serviceName: null, scheduledAt: null, createdAt: '2026-12-10T00:00:00Z' },
  ],
  supportCases: [{ id: 'sp-c1', code: 'HT-C1', status: 'open', type: null, createdAt: null }],
  warrantyClaims: [{ id: 'w-c1', code: 'BH-C1', status: 'pending', scheduledAt: null, createdAt: null }],
  availableSections: { orders: true, bookings: false, support: true, warranty: false, reputation: true, kyc: false },
};

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="to"><slot /></a>',
};

function mountPage(page: Parameters<typeof mount>[0]) {
  return mount(page, { global: { stubs: { RouterLink: RouterLinkStub, Teleport: true } } });
}

function signIn(id = 'sm-a', permissions = ['user:read_all', 'support:read_all', 'strike:read_all']) {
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const pageOf = <T>(items: T[], total = items.length) => ({ items, total, page: 1, pageSize: 20 });
const readOptions = () => ({ accessToken: 'staff-token', signal: new AbortController().signal });
const hrefsOf = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('a').map((link) => String(link.attributes('data-to') ?? ''));

describe('Service Manager directory API', () => {
  const getSpy = vi.spyOn(apiClient, 'get');

  beforeEach(() => {
    getSpy.mockReset();
  });

  it('caps page, page size and search, sends the filters and drops private fields', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: [
          {
            ...techRow,
            citizenIdNumber: '079200001234',
            fullAddress: '1 Lê Lợi, Quận 1',
            walletBalance: 500000,
            grandTotal: 999000,
          },
        ],
        meta: { page: 1, pageSize: 100, total: 1 },
      },
    } as never);

    const result = await actualModule.smDirectoryApi.listTechnicians({
      search: `  ${'x'.repeat(120)}  `,
      page: 0,
      pageSize: 1000,
      verificationStatus: 'verified',
      availability: 'receiving',
      serviceCode: 'AC',
      provinceCode: '79',
      sort: 'rating_desc',
    }, readOptions());

    const [url, config] = getSpy.mock.calls[0];
    expect(url).toBe('/service-manager/technicians');
    expect(config?.staffKycScoped).toBe(true);
    expect(config?.headers?.Authorization).toBe('Bearer staff-token');
    expect(config?.signal).toBeInstanceOf(AbortSignal);
    expect(config?.params).toMatchObject({
      page: 1,
      pageSize: 100,
      search: 'x'.repeat(100),
      verificationStatus: 'verified',
      availability: 'receiving',
      serviceCode: 'AC',
      provinceCode: '79',
      sort: 'rating_desc',
    });
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ fullName: 'Nguyễn Văn Thợ', maskedPhone: '090••••567' });
    for (const key of ['citizenIdNumber', 'fullAddress', 'walletBalance', 'grandTotal']) {
      expect(result.items[0]).not.toHaveProperty(key);
    }
  });

  it('unwraps technician detail and keeps only the whitelisted fields', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          ...techDetail,
          citizenIdNumber: '079200001234',
          grandTotal: 999000,
          recentOrders: [{ ...techDetail.recentOrders[0], grandTotal: 999000 }],
        },
      },
    } as never);

    const detail = await actualModule.smDirectoryApi.getTechnician('t1', readOptions());

    expect(getSpy.mock.calls[0][0]).toBe('/service-manager/technicians/t1');
    expect(detail.availableSections).toEqual(allSections);
    expect(detail.officeVisits[0].isCurrentAttempt).toBe(true);
    expect(detail.skills[0].isActive).toBe(true);
    expect(detail).not.toHaveProperty('citizenIdNumber');
    expect(detail).not.toHaveProperty('grandTotal');
    expect(detail.recentOrders?.[0]).not.toHaveProperty('grandTotal');
  });

  it('bounds the schedule days to 1..14 and refuses a non-ICT date', async () => {
    getSpy.mockResolvedValue({ data: { data: schedule } } as never);

    await actualModule.smDirectoryApi.getTechnicianSchedule('t1', { fromDate: '2026-12-12', days: 99 }, readOptions());
    expect(getSpy.mock.calls[0][1]?.params).toEqual({ fromDate: '2026-12-12', days: 14 });

    await actualModule.smDirectoryApi.getTechnicianSchedule('t1', { fromDate: '2026-12-12', days: 0 }, readOptions());
    expect(getSpy.mock.calls[1][1]?.params).toEqual({ fromDate: '2026-12-12', days: 1 });

    await expect(
      actualModule.smDirectoryApi.getTechnicianSchedule(
        't1',
        { fromDate: '12/12/2026', days: 7 },
        readOptions(),
      ),
    ).rejects.toThrow();
    expect(getSpy).toHaveBeenCalledTimes(2);

    const bounded = await actualModule.smDirectoryApi.getTechnicianSchedule('t1', {
      fromDate: '2026-12-12',
      days: 7,
    }, readOptions());
    expect(getSpy.mock.calls[2][1]?.params).toEqual({ fromDate: '2026-12-12', days: 7 });
    expect(bounded.timeOffs[0]).not.toHaveProperty('reason');
  });

  it('filters customers, reads the total and rejects an unknown account status', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        data: [
          {
            ...customerRow,
            citizenIdNumber: '079200001234',
            walletBalance: 100000,
            grandTotal: 500000,
          },
        ],
        meta: { total: '1', page: '2', limit: '20' },
      },
    } as never);

    const page = await actualModule.smDirectoryApi.listCustomers({
      search: '  khách  ',
      status: 'active',
      identityStatus: 'verified',
      sort: 'name_asc',
      page: 2,
    }, readOptions());

    expect(getSpy.mock.calls[0][0]).toBe('/service-manager/customers');
    expect(getSpy.mock.calls[0][1]?.params).toMatchObject({
      page: 2,
      pageSize: 20,
      search: 'khách',
      status: 'active',
      identityStatus: 'verified',
      sort: 'name_asc',
    });
    expect(page.items[0].maskedPhone).toBe('••••5678');
    for (const key of ['citizenIdNumber', 'walletBalance', 'grandTotal']) {
      expect(page.items[0]).not.toHaveProperty(key);
    }

    getSpy.mockResolvedValueOnce({
      data: { data: [{ ...customerRow, accountStatus: 'BANNED' }], meta: { total: 1 } },
    } as never);
    await expect(actualModule.smDirectoryApi.listCustomers({}, readOptions())).rejects.toThrow();
  });
});

describe('Service Manager directory request scope', () => {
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
    // Return apiClient.get to the real method; the API suite above spies on it.
    vi.restoreAllMocks();
    localStorage.clear();
    localStorage.setItem('access_token', 'sm-a-token');
    localStorage.setItem('refresh_token', 'sm-a-refresh');
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
  });

  it('rejects a current-session 401 locally without refresh or logout', async () => {
    const calls: string[] = [];
    apiClient.defaults.adapter = (async (config) => {
      calls.push(String(config.url));
      throw unauthorized(config);
    }) as AxiosAdapter;
    const invalidated = vi.fn();
    window.addEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);

    await expect(
      actualModule.smDirectoryApi.listTechnicians(
        {},
        { accessToken: 'sm-a-token', signal: new AbortController().signal },
      ),
    ).rejects.toBeTruthy();
    await flushPromises();

    expect(calls).toEqual(['/service-manager/technicians']);
    expect(localStorage.getItem('access_token')).toBe('sm-a-token');
    expect(localStorage.getItem('refresh_token')).toBe('sm-a-refresh');
    expect(invalidated).not.toHaveBeenCalled();
    window.removeEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);
  });

  it('pins the caller token so an old 401 cannot touch replacement credentials', async () => {
    localStorage.setItem('access_token', 'sm-b-token');
    localStorage.setItem('refresh_token', 'sm-b-refresh');
    const calls: string[] = [];
    const authorizations: string[] = [];
    let release: (() => void) | null = null;
    apiClient.defaults.adapter = ((config) => {
      calls.push(String(config.url));
      authorizations.push(String(config.headers?.Authorization ?? ''));
      return new Promise((_resolve, reject) => {
        release = () => reject(unauthorized(config));
      });
    }) as AxiosAdapter;
    const invalidated = vi.fn();
    window.addEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);

    const pending = actualModule.smDirectoryApi.getCustomer('c1', {
      accessToken: 'sm-a-token',
      signal: new AbortController().signal,
    });
    await flushPromises();
    expect(authorizations[0]).toBe('Bearer sm-a-token');

    release!();
    await expect(pending).rejects.toBeTruthy();
    await flushPromises();

    // Only the directory call ran: no /auth/refresh, no logout of the new account.
    expect(calls).toEqual(['/service-manager/customers/c1']);
    expect(localStorage.getItem('access_token')).toBe('sm-b-token');
    expect(localStorage.getItem('refresh_token')).toBe('sm-b-refresh');
    expect(invalidated).not.toHaveBeenCalled();
    window.removeEventListener(AUTH_SESSION_INVALIDATED_EVENT, invalidated);
  });
});

describe('Service Manager directory navigation', () => {
  it('offers the two look-ups only with user:read_all and leaves the Admin menu unchanged', () => {
    const pathsOf = (role: string, permissions: string[]) =>
      consoleNavigation(role, permissions).flatMap((group) => group.items.map((item) => item.path));

    const smWithPermission = pathsOf('SERVICE_MANAGER', ['user:read_all']);
    expect(smWithPermission).toContain('/console/directory/technicians');
    expect(smWithPermission).toContain('/console/directory/customers');

    const smWithoutPermission = pathsOf('SERVICE_MANAGER', []);
    expect(smWithoutPermission).not.toContain('/console/directory/technicians');
    expect(smWithoutPermission).not.toContain('/console/directory/customers');

    const adminPaths = pathsOf('ADMIN', []);
    expect(adminPaths).toContain('/console/admin/technician-directory');
    expect(adminPaths).not.toContain('/console/directory/technicians');
    expect(adminPaths).not.toContain('/console/directory/customers');
  });
});

describe('Service Manager technician directory page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    getTechnician.mockResolvedValue(techDetail);
    getTechnicianSchedule.mockResolvedValue(schedule);
  });

  it('shows masked contact, wires search/filters/paging and separates empty from error', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow], 45));
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();

    const row = wrapper.get('[data-testid="technician-row-t1"]');
    expect(row.text()).toContain('090••••567');
    expect(row.text()).toContain('t***@fixhome.vn');
    expect(row.text()).toContain('Đang nhận việc');
    expect(wrapper.text()).not.toContain('079200001234');

    await wrapper.get('input[type="search"]').setValue('  thợ  ');
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'thợ', page: 1 });
    await wrapper.get('select[aria-label="Trạng thái xác minh"]').setValue('verified');
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ verificationStatus: 'verified', page: 1 });
    await wrapper.get('select[aria-label="Trạng thái nhận việc"]').setValue('receiving');
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ availability: 'receiving', page: 1 });

    await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2 });

    listTechnicians.mockResolvedValueOnce(pageOf([]));
    await wrapper.get('input[type="search"]').setValue('không có');
    await flushPromises();
    expect(wrapper.text()).toContain('Không tìm thấy thợ phù hợp.');
    expect(wrapper.find('[data-testid="console-load-error"]').exists()).toBe(false);

    listTechnicians.mockRejectedValueOnce({ response: { status: 500 } });
    await wrapper.get('input[type="search"]').setValue('lỗi');
    await flushPromises();
    expect(wrapper.find('[data-testid="console-load-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Không tìm thấy thợ phù hợp.');

    wrapper.unmount();
  });

  it('clears rows and the drawer when the server answers 403', async () => {
    listTechnicians.mockResolvedValueOnce(pageOf([techRow]));
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(true);

    listTechnicians.mockRejectedValueOnce({ response: { status: 403 } });
    await wrapper.get('input[type="search"]').setValue('bị chặn');
    await flushPromises();

    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="technician-denied"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('renders only permitted sections and links, and never a time-off reason', async () => {
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();

    const drawer = wrapper.get('[data-testid="technician-drawer"]');
    expect(drawer.text()).toContain('090••••567');
    expect(drawer.text()).not.toContain('Bí mật nội bộ');
    expect(drawer.text()).not.toContain('Lý do riêng tư');
    const hrefs = hrefsOf(wrapper);
    for (const href of [
      '/console/orders/o1',
      '/console/support/sp1',
      '/console/support?serviceOrderId=o9',
      '/console/warranty/w1',
      '/console/reputation',
      '/console/technicians',
      '/console/admin/profile-reviews',
      '/console/office-visits',
      '/console/orders/o2',
      '/console/warranty/w2',
    ]) {
      expect(hrefs).toContain(href);
    }
    expect(getTechnicianSchedule).toHaveBeenCalledWith(
      't1',
      { fromDate: expect.any(String), days: 7 },
      { accessToken: 'token-sm-a', signal: expect.any(AbortSignal) },
    );

    getTechnician.mockResolvedValueOnce({ ...techDetail, availableSections: noSections });
    getTechnicianSchedule.mockResolvedValueOnce({ ...schedule, availableSections: noSections });
    const legacy = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    await legacy.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();

    const legacyText = legacy.get('[data-testid="technician-drawer"]').text();
    const legacyHrefs = hrefsOf(legacy);
    for (const href of legacyHrefs.filter((href) => href !== '')) {
      expect(href.startsWith('/console/orders/')).toBe(false);
      expect(href.startsWith('/console/support')).toBe(false);
      expect(href.startsWith('/console/warranty/')).toBe(false);
      expect(href.startsWith('/console/technicians')).toBe(false);
      expect(href.startsWith('/console/admin/profile-reviews')).toBe(false);
      expect(href.startsWith('/console/office-visits')).toBe(false);
      expect(href.startsWith('/console/reputation')).toBe(false);
    }
    expect(legacyText).not.toContain('FH-1');
    expect(legacyText).not.toContain('HT-1');
    expect(legacyText).not.toContain('BH-1');
    expect(legacyText).not.toContain('Bí mật nội bộ');
    expect(legacyText).not.toContain('Lý do riêng tư');
    expect(legacyText).toContain('Bạn không có quyền xem đơn, bảo hành hay lịch hẹn');

    wrapper.unmount();
    legacy.unmount();
  });

  it('drops stale rows and refetches on returning focus, coalescing window and tab signals', async () => {
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(true);

    const fresh = deferred<ReturnType<typeof pageOf>>();
    listTechnicians.mockImplementationOnce(() => fresh.promise as never);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();

    // Two signals, one refresh, and no old row while the fresh answer is pending.
    expect(listTechnicians).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(false);

    fresh.resolve(pageOf([{ ...techRow, id: 't9', fullName: 'Nguyễn Văn Mới' }]));
    await flushPromises();
    expect(wrapper.text()).toContain('Nguyễn Văn Mới');
    expect(wrapper.text()).not.toContain('Nguyễn Văn Thợ');

    wrapper.unmount();
  });

  it('clears rows while the tab is hidden and reloads them when it returns', async () => {
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(true);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(false);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    listTechnicians.mockResolvedValueOnce(
      pageOf([{ ...techRow, id: 't3', fullName: 'Nguyễn Văn C' }]),
    );
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.text()).toContain('Nguyễn Văn C');

    wrapper.unmount();
  });

  it('clears rows, drawer and page when focus revalidation is refused', async () => {
    listTechnicians.mockResolvedValueOnce(pageOf([techRow], 45));
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(true);

    listTechnicians.mockRejectedValueOnce({ response: { status: 403 } });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();

    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="technician-denied"]').exists()).toBe(true);

    wrapper.unmount();
  });

  it('revalidates the open drawer on focus and hides a revoked section', async () => {
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();
    expect(hrefsOf(wrapper)).toContain('/console/orders/o1');

    getTechnician.mockResolvedValueOnce({ ...techDetail, availableSections: noSections });
    getTechnicianSchedule.mockResolvedValueOnce({ ...schedule, availableSections: noSections });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();

    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(true);
    const text = wrapper.get('[data-testid="technician-drawer"]').text();
    expect(text).not.toContain('FH-1');
    expect(text).not.toContain('HT-1');
    expect(text).not.toContain('BH-1');
    const hrefs = hrefsOf(wrapper);
    for (const prefix of ['/console/orders/', '/console/support', '/console/warranty/', '/console/technicians', '/console/office-visits', '/console/reputation']) {
      expect(hrefs.some((href) => href.startsWith(prefix))).toBe(false);
    }

    wrapper.unmount();
  });

  it('ignores a list answer that started before the focus revalidation', async () => {
    const stale = deferred<ReturnType<typeof pageOf>>();
    listTechnicians.mockImplementationOnce(() => stale.promise as never);
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();

    await wrapper.get('input[type="search"]').setValue('cũ');
    await flushPromises();

    listTechnicians.mockResolvedValueOnce(
      pageOf([{ ...techRow, id: 't-new', fullName: 'Nguyễn Văn Mới' }]),
    );
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(wrapper.text()).toContain('Nguyễn Văn Mới');

    stale.resolve(pageOf([{ ...techRow, id: 't-old', fullName: 'Nguyễn Văn Cũ' }]));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Nguyễn Văn Cũ');

    wrapper.unmount();
  });

  it('never renders a late list or detail answer from the previous account', async () => {
    const lateList = deferred<ReturnType<typeof pageOf>>();
    const lateDetail = deferred<typeof techDetail>();
    listTechnicians
      .mockImplementationOnce(() => lateList.promise as never)
      .mockResolvedValueOnce(
        pageOf([{ ...techRow, id: 't2', fullName: 'Nguyễn Văn B', maskedPhone: '091••••000' }]),
      );
    getTechnician.mockImplementationOnce(() => lateDetail.promise as never);

    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    signIn('sm-b', ['user:read_all']);
    await flushPromises();
    expect(wrapper.text()).toContain('Nguyễn Văn B');

    lateList.resolve(pageOf([{ ...techRow, id: 't1', fullName: 'Nguyễn Văn A' }]));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Nguyễn Văn A');

    await wrapper.get('[data-testid="technician-row-t2"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(true);

    signIn('sm-c', ['user:read_all']);
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Nguyễn Văn B');
    listTechnicians.mockResolvedValue(pageOf([]));
    await wrapper.get('input[type="search"]').setValue('không có');
    await flushPromises();
    lateDetail.resolve(techDetail);
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('090••••567');

    wrapper.unmount();
  });
});

describe('Service Manager customer directory page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn('sm-a', ['user:read_all', 'support:read_all', 'strike:read_all', 'technician:verify']);
    listCustomers.mockResolvedValue(pageOf([customerRow]));
    getCustomer.mockResolvedValue(customerDetail);
  });

  it('shows masked customers and hides legacy data when its section is not permitted', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();

    const row = wrapper.get('[data-testid="customer-row-c1"]');
    expect(row.text()).toContain('••••5678');
    expect(row.text()).toContain('k***@gmail.com');
    expect(row.text()).not.toContain('079200001234');

    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();
    const drawer = wrapper.get('[data-testid="customer-drawer"]');
    const hrefs = hrefsOf(wrapper);

    expect(drawer.text()).toContain('••••5678');
    expect(hrefs).toContain('/console/orders/o-c1');
    expect(hrefs).toContain('/console/support/sp-c1');
    expect(hrefs).toContain('/console/support?serviceOrderId=o-c1');
    expect(hrefs).toContain('/console/reputation');
    expect(hrefs).not.toContain('/console/technicians?tab=customers');
    expect(hrefs.some((href) => href.startsWith('/console/warranty/'))).toBe(false);
    // The payload still carries a legacy booking and warranty claim; neither section may show.
    expect(drawer.text()).not.toContain('BK-1');
    expect(drawer.text()).not.toContain('BH-C1');

    wrapper.unmount();
  });

  it('wires customer search and filters, and clears the list on 403', async () => {
    listCustomers.mockResolvedValue(pageOf([customerRow], 21));
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();

    await wrapper.get('input[type="search"]').setValue('  khách  ');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'khách', page: 1 });
    await wrapper.get('select[aria-label="Trạng thái tài khoản"]').setValue('active');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'active', page: 1 });
    await wrapper.get('select[aria-label="Trạng thái danh tính"]').setValue('verified');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ identityStatus: 'verified', page: 1 });

    listCustomers
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockRejectedValueOnce({ response: { status: 403 } });
    await wrapper.get('input[type="search"]').setValue('bị chặn');
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(true);

    wrapper.unmount();
  });

  it('revalidates the open customer drawer on focus and hides revoked sections', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();
    expect(hrefsOf(wrapper)).toContain('/console/orders/o-c1');

    getCustomer.mockResolvedValueOnce({ ...customerDetail, availableSections: noSections });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();

    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(true);
    const text = wrapper.get('[data-testid="customer-drawer"]').text();
    expect(text).not.toContain('FH-C1');
    expect(text).not.toContain('HT-C1');
    const hrefs = hrefsOf(wrapper);
    for (const prefix of ['/console/orders/', '/console/support', '/console/warranty/']) {
      expect(hrefs.some((href) => href.startsWith(prefix))).toBe(false);
    }

    wrapper.unmount();
  });

  it('clears the customer list and drawer when focus revalidation is denied', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(true);

    listCustomers.mockRejectedValueOnce({ response: { status: 403 } });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();

    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(true);

    wrapper.unmount();
  });

  it('hides and never sends the identity filter without technician:verify', async () => {
    signIn('sm-a', ['user:read_all']);
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();

    expect(wrapper.find('select[aria-label="Trạng thái danh tính"]').exists()).toBe(false);
    const query = listCustomers.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(query).not.toHaveProperty('identityStatus');
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(true);

    wrapper.unmount();
  });

  it('drops a refused identity filter, clears stale rows and retries once unfiltered', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(true);

    await wrapper.get('input[type="search"]').setValue('khách');
    await flushPromises();
    getCustomer.mockResolvedValueOnce({
      ...customerDetail,
      availableSections: { ...customerDetail.availableSections, kyc: true },
    });
    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();
    expect(hrefsOf(wrapper)).toContain('/console/technicians?tab=customers');

    const retry = deferred<ReturnType<typeof pageOf>>();
    listCustomers
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockImplementationOnce(() => retry.promise as never);

    await wrapper.get('select[aria-label="Trạng thái danh tính"]').setValue('verified');
    await flushPromises();

    // The refused filter is gone, its stale row is gone, and the base filter stays.
    expect(wrapper.find('select[aria-label="Trạng thái danh tính"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(false);
    const refused = listCustomers.mock.calls.at(-2)?.[0] as Record<string, unknown>;
    const fallback = listCustomers.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(refused).toMatchObject({ identityStatus: 'verified', search: 'khách' });
    expect(fallback).not.toHaveProperty('identityStatus');
    expect(fallback).toMatchObject({ page: 1, search: 'khách' });
    expect(listCustomers.mock.calls.at(-1)?.[1]).toMatchObject({ accessToken: 'token-sm-a' });

    retry.resolve(pageOf([{ ...customerRow, id: 'c2', fullName: 'Khách Mới' }]));
    await flushPromises();
    expect(wrapper.text()).toContain('Khách Mới');
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('denies access when the unfiltered retry is also refused', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();

    listCustomers
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockRejectedValueOnce({ response: { status: 403 } });
    await wrapper.get('select[aria-label="Trạng thái danh tính"]').setValue('verified');
    await flushPromises();

    expect(listCustomers).toHaveBeenCalledTimes(3);
    const fallback = listCustomers.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(fallback).not.toHaveProperty('identityStatus');
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('does not retry an identity-filter 401 and keeps the session token', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();

    listCustomers.mockRejectedValueOnce({ response: { status: 401 } });
    await wrapper.get('select[aria-label="Trạng thái danh tính"]').setValue('verified');
    await flushPromises();

    expect(listCustomers).toHaveBeenCalledTimes(2);
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ identityStatus: 'verified' });
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(true);
    expect(useAuthStore().token).toBe('token-sm-a');

    wrapper.unmount();
  });

  it('does not retry a refused identity filter after the principal changed', async () => {
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(true);

    const late = deferred<ReturnType<typeof pageOf>>();
    listCustomers.mockImplementationOnce(() => late.promise as never);
    await wrapper.get('select[aria-label="Trạng thái danh tính"]').setValue('verified');
    await flushPromises();

    signIn('sm-b', ['user:read_all', 'technician:verify']);
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(false);

    late.reject({ response: { status: 403 } });
    await flushPromises();

    // Mount, pending identity call, principal reload: the old 403 did not trigger a retry.
    expect(listCustomers).toHaveBeenCalledTimes(3);
    expect(wrapper.find('[data-testid="customer-denied"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-row-c1"]').exists()).toBe(true);
    expect(wrapper.find('select[aria-label="Trạng thái danh tính"]').exists()).toBe(true);

    wrapper.unmount();
  });
});

// V3 A02 (S01/S02): each order row opens and filters by its own ID, a link never creates a case, and the filters
// live in the address so going back keeps them.
describe('V3 A02 directory entry points', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn('sm-a', ['user:read_all', 'support:read_all', 'strike:read_all']);
  });

  it('gives every customer order its own "Xem yêu cầu liên quan" link, never only the latest one', async () => {
    listCustomers.mockResolvedValue(pageOf([customerRow]));
    getCustomer.mockResolvedValue({ ...customerDetail, recentOrders: [
      { ...customerDetail.recentOrders[0], id: 'o-new', code: 'FH-NEW' },
      { ...customerDetail.recentOrders[0], id: 'o-old', code: 'FH-OLD' },
    ] });
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="customer-row-c1"] button').trigger('click');
    await flushPromises();

    const rows = wrapper.findAll('[data-testid="directory-order-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[1].get('[data-testid="directory-order-support"]').attributes('data-to')).toBe('/console/support?serviceOrderId=o-old');
    expect(rows[1].get('[data-testid="directory-order-support"]').text()).toBe('Xem yêu cầu liên quan');
    expect(rows[1].findAll('a')[0].attributes('data-to')).toBe('/console/orders/o-old');
    expect(wrapper.text()).not.toContain('Yêu cầu hỗ trợ cho đơn này');
    wrapper.unmount();
  });

  it('links each technician order on its own and keeps the current order link only when it is not listed', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    getTechnicianSchedule.mockResolvedValue(undefined as never);
    getTechnician.mockResolvedValue({ ...techDetail, recentOrders: [
      { ...techDetail.recentOrders[0], id: 'o9', code: 'FH-9' },
      { ...techDetail.recentOrders[0], id: 'o1', code: 'FH-1' },
    ] });
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();

    const targets = wrapper.findAll('[data-testid="directory-order-support"]').map(link => link.attributes('data-to'));
    expect(targets).toEqual(['/console/support?serviceOrderId=o9', '/console/support?serviceOrderId=o1']);
    expect(wrapper.find('[data-testid="directory-current-order-support"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Yêu cầu hỗ trợ cho đơn đang làm');
    wrapper.unmount();
  });

  it('reads the search, status and page from the address and writes a change back', async () => {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/directory/customers', component: SmCustomerDirectoryPage },
      { path: '/console/orders/:id', component: { template: '<div />' } },
    ] });
    await router.push('/console/directory/customers?q=Lan&status=active&page=3');
    await router.isReady();
    listCustomers.mockResolvedValue(pageOf([customerRow], 60));
    const wrapper = mount(SmCustomerDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    expect(listCustomers).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Lan', status: 'active', page: 3 }), expect.anything());

    await wrapper.get('select[aria-label="Trạng thái tài khoản"]').setValue('locked');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ q: 'Lan', status: 'locked' });
    expect(router.currentRoute.value.query.page).toBeUndefined();
    wrapper.unmount();
  });
});

// V3 C05: the "Nghỉ & quay lại" tab sits beside the directory list, only for an account that may read it.
describe('V3 C05 directory cooperation tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    cooperationList.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('hides the tab without technician_cooperation:read and keeps the directory as it was', async () => {
    signIn('sm-a', ['user:read_all']);
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    expect(wrapper.find('[data-testid="directory-tab-cooperation"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(true);
    expect(cooperationList).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens the tab from the address and keeps its own filters there', async () => {
    signIn('sm-a', ['user:read_all', 'technician_cooperation:read']);
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/directory/technicians', component: SmTechnicianDirectoryPage }] });
    await router.push('/console/directory/technicians?tab=cooperation&creturn=REQUESTED&cpage=2');
    await router.isReady();
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    expect(wrapper.find('[data-testid="cooperation-tab"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(false);
    expect(cooperationList).toHaveBeenCalledWith(expect.objectContaining({ returnStatus: 'REQUESTED', page: 2 }), expect.anything());
    await wrapper.get('[data-testid="directory-tab-list"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-row-t1"]').exists()).toBe(true);
    wrapper.unmount();
  });
  // V5: the "Xin quay lại" row on Trang chủ names the technician, the exit and the request.
  const linkedDetail = (requestId: string) => ({
    technicianId: 't9', fullName: 'Trần Bình', state: 'EXITED', version: 4, currentEpisodeId: 'e-1', currentObligations: null,
    episodes: [{
      episodeId: 'e-1', receiptNo: 'R-1', confirmedAt: '2026-12-01T00:00:00.000Z', reasonCode: 'PERSONAL', reasonText: null, policyVersion: 'v1',
      obligationsAtConfirm: null, obligationsClearedAt: null, endedAt: null, reserve: null,
      returnRequests: [{ id: requestId, episodeId: 'e-1', status: 'REQUESTED', reason: 'Muốn làm lại', publicNote: null, internalNote: null,
        decidedBy: null, createdAt: '2026-12-20T00:00:00.000Z', decidedAt: null, version: 1 }],
    }],
  });
  async function mountLinked(url: string) {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/directory/technicians', component: SmTechnicianDirectoryPage }] });
    await router.push(url);
    await router.isReady();
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    return { wrapper, router };
  }

  it('V5: a link with ctech opens that technician even off this page; a request that moved on is said, never decided blindly', async () => {
    signIn('sm-a', ['user:read_all', 'technician_cooperation:read']);
    cooperationDetail.mockResolvedValue(linkedDetail('r-1'));
    let { wrapper, router } = await mountLinked('/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED&ctech=t9&cepisode=e-1&creq=r-1');
    expect(cooperationDetail).toHaveBeenCalledWith('t9', expect.anything());
    expect(wrapper.find('[data-testid="cooperation-drawer"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="cooperation-drawer"]').text()).toContain('Trần Bình');
    expect(wrapper.find('[data-testid="cooperation-notice"]').exists()).toBe(false);
    wrapper.unmount();

    cooperationDetail.mockResolvedValue(linkedDetail('r-2'));
    ({ wrapper, router } = await mountLinked('/console/directory/technicians?tab=cooperation&ctech=t9&cepisode=e-1&creq=r-1'));
    expect(wrapper.get('[data-testid="cooperation-notice"]').text()).toContain('Yêu cầu trong liên kết đã thay đổi');
    expect(router.currentRoute.value.query).toMatchObject({ ctech: 't9', creq: 'r-1' });
    wrapper.unmount();
  });
});

// FH-10: count cards from the counts routes.
describe('directory count cards', () => {
  const refuse = (status: number) => new AxiosError('x', undefined, undefined, undefined, { status, data: {}, statusText: '', headers: {}, config: {} } as never);
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    listCustomers.mockResolvedValue(pageOf([customerRow]));
  });

  it('the API sends only the search and reads a missing number as unknown, never 0', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { data: { availability: { all: 51, receiving: 0 }, verificationStatus: { pending: 4 } }, meta: {} } } as never);
    const result = await actualModule.smDirectoryApi.technicianCounts(' An ', readOptions());
    expect(getSpy.mock.calls[0]![0]).toBe('/service-manager/technicians/counts');
    expect(getSpy.mock.calls[0]![1]?.params).toEqual({ search: 'An' });
    expect(result.availability).toMatchObject({ all: 51, receiving: 0, paused: null });
    expect(result.verificationStatus.pending).toBe(4);
    getSpy.mockRestore();
  });

  it('one read fills the technician cards; pressing one filters the list', async () => {
    technicianCounts.mockResolvedValue({ availability: { all: 51, receiving: 30, paused: 9, off_hours: 5, time_off: 7, no_schedule: 0 }, verificationStatus: { all: 51, pending: 4, verified: 47, rejected: 0 } });
    const wrapper = mountPage(SmTechnicianDirectoryPage);
    await flushPromises();
    expect(technicianCounts).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="count-card-all"]').text()).toContain('51');
    expect(wrapper.get('[data-testid="count-card-pending"]').text()).toContain('4');
    await wrapper.get('[data-testid="count-card-paused"]').trigger('click');
    await flushPromises();
    expect(listTechnicians).toHaveBeenLastCalledWith(expect.objectContaining({ availability: 'paused' }), expect.anything());
    expect(technicianCounts).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it.each([404, 400])('a server without the route (%s) hides the cards, the list stays', async (status) => {
    technicianCounts.mockRejectedValue(refuse(status));
    customerCounts.mockRejectedValue(refuse(status));
    for (const page of [SmTechnicianDirectoryPage, SmCustomerDirectoryPage]) {
      const wrapper = mountPage(page);
      await flushPromises();
      expect(wrapper.find('[data-testid^="count-card"]').exists()).toBe(false);
      expect(wrapper.find('table').exists()).toBe(true);
      wrapper.unmount();
    }
  });

  it('another failure keeps the cards with a dash and a retry', async () => {
    customerCounts.mockRejectedValue(refuse(500));
    const wrapper = mountPage(SmCustomerDirectoryPage);
    await flushPromises();
    expect(wrapper.get('[data-testid="count-card-all"]').text()).toContain('—');
    expect(wrapper.find('[data-testid="count-cards-failed"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
