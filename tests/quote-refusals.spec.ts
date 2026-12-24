import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// Part B ("Báo giá bị từ chối"), on the contract the coordinator sent 24/12; BE is still building it, so apiClient
// is mocked at the HTTP edge and the path lives in one constant.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/csv-export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/utils/csv-export')>()),
  downloadCsv,
}));
const adminDetail = vi.hoisted(() => vi.fn());
vi.mock('../src/api/admin-technicians.api', () => ({
  adminTechniciansApi: { search: vi.fn(), detail: adminDetail, clearJobBan: vi.fn() },
}));

import { mapQuoteRefusalPage, QUOTE_REFUSALS_PATH, quoteRefusalsApi } from '../src/api/quote-refusals.api';
import {
  drawerQuoteLine,
  inspectionFeesText,
  quoteRefusalCsvRow,
  refusalRateText,
  thresholdNote,
} from '../src/utils/quote-refusals';
import QuoteRefusalsReport from '../src/components/console/QuoteRefusalsReport.vue';
import SmTechnicianDirectoryPage from '../src/pages/console/SmTechnicianDirectoryPage.vue';
import AdminTechnicianDirectoryPage from '../src/pages/console/admin/AdminTechnicianDirectoryPage.vue';

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });

const reportBody = (overrides: Record<string, unknown> = {}) => ({
  data: {
    rows: [
      { technicianId: 't1', name: 'Trần B', quotations: 8, refused: 5, refusalRate: 0.625, inspectionFeesPaid: { count: 3, amountVnd: 150000 }, flagged: true },
      { technicianId: 't2', name: 'Phạm D', quotations: 12, refused: 2, refusalRate: 2 / 12, inspectionFeesPaid: { count: 0, amountVnd: 0 }, flagged: false },
    ],
    total: 2,
    thresholds: { rate: 0.5, minQuotations: 5 },
    days: 30,
    ...overrides,
  },
});

function answer(report: () => Promise<unknown>, extra: (url: string) => Promise<unknown> | null = () => null) {
  apiClientMock.get.mockImplementation((url: string) => {
    if (url === QUOTE_REFUSALS_PATH) return report();
    if (url === '/service-areas') return Promise.resolve({ data: { data: [
      { id: 'a1', provinceCode: '79', provinceName: 'TP. Hồ Chí Minh', districtName: 'Quận 1', isActive: true },
      { id: 'a2', provinceCode: '79', provinceName: 'TP. Hồ Chí Minh', districtName: 'Quận 3', isActive: true },
      { id: 'a3', provinceCode: '01', provinceName: 'Hà Nội', districtName: 'Ba Đình', isActive: true },
    ] } });
    return extra(url) ?? Promise.reject(httpError(404));
  });
}

function signIn(permissions: string[], role: UserRole = UserRole.SERVICE_MANAGER) {
  useAuthStore().setAuth('token-sm', {
    id: 'sm-a', email: 'sm-a@fixhome.vn', fullName: 'Quản lý', role, status: 'active', permissions,
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  apiClientMock.get.mockReset();
  downloadCsv.mockReset();
  adminDetail.mockReset();
});

describe('quote refusal API and words', () => {
  it('sends only the filters that are set, on the agreed path', async () => {
    apiClientMock.get.mockResolvedValue({ data: reportBody() });
    await quoteRefusalsApi.list({ days: 90, page: 2, limit: 20, flaggedOnly: true, provinceCode: ' 79 ', search: '  Trần ' });
    expect(apiClientMock.get.mock.calls[0][0]).toBe('/service-manager/reports/quote-refusals');
    expect(apiClientMock.get.mock.calls[0][1].params).toEqual({ days: 90, page: 2, limit: 20, flaggedOnly: true, provinceCode: '79', search: 'Trần' });
    apiClientMock.get.mockClear();
    await quoteRefusalsApi.list({ days: 30, page: 1, limit: 20, flaggedOnly: false });
    expect(apiClientMock.get.mock.calls[0][1].params).toEqual({ days: 30, page: 1, limit: 20 });
  });

  it('keeps a bad number unknown and drops a row without a technician', () => {
    const page = mapQuoteRefusalPage(reportBody({ rows: [
      { technicianId: 't9', name: 'X', quotations: -1, refused: 'a', refusalRate: 1.4, inspectionFeesPaid: { count: 1 }, flagged: 'yes' },
      { name: 'no id' },
    ], thresholds: { rate: 2 } }), 30);
    expect(page.rows).toEqual([{ technicianId: 't9', name: 'X', quotations: null, refused: null, refusalRate: null, inspectionFeesPaid: null, flagged: false }]);
    expect(page.thresholds).toBeNull();
    expect(() => mapQuoteRefusalPage({ data: {} }, 30)).toThrow();
  });

  it('says rates, fees, the threshold and the drawer line in words', () => {
    const [flagged, quiet] = mapQuoteRefusalPage(reportBody(), 30).rows;
    expect(refusalRateText(flagged!.refusalRate)).toBe('63%');
    expect(refusalRateText(null)).toBe('—');
    expect(inspectionFeesText(flagged!.inspectionFeesPaid)).toBe('3 · 150.000 ₫');
    expect(inspectionFeesText(quiet!.inspectionFeesPaid)).toBe('0');
    expect(inspectionFeesText(null)).toBe('—');
    expect(thresholdNote({ rate: 0.5, minQuotations: 5 })).toBe('⚑ = tỷ lệ ≥ 50% và ≥ 5 báo giá. Chỉ là báo cáo, không tự chặn.');
    expect(drawerQuoteLine(flagged!, 30)).toBe('Báo giá 30 ngày: 8 · bị từ chối 5 (63%)');
    expect(quoteRefusalCsvRow({ ...quiet!, quotations: null })).toEqual(['t2', 'Phạm D', null, 2, 17, 0, 0, false]);
  });
});

describe('"Báo giá bị từ chối" report', () => {
  async function mountReport(canExport: boolean) {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/r', component: { template: '<div />' } }] });
    await router.push('/r');
    const wrapper = mount(QuoteRefusalsReport, { props: { canExport }, global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }

  it('shows the rows in server order with ⚑, rate, fees and the server thresholds; 30 days by default', async () => {
    answer(() => Promise.resolve({ data: reportBody({ thresholds: { rate: 0.6, minQuotations: 4 } }) }));
    const { wrapper } = await mountReport(false);
    expect(apiClientMock.get.mock.calls.find(([url]) => url === QUOTE_REFUSALS_PATH)?.[1].params.days).toBe(30);
    const first = wrapper.get('[data-testid="quote-refusal-row-t1"]').text();
    expect(first).toContain('⚑');
    expect(first).toContain('63%');
    expect(first).toContain('3 · 150.000 ₫');
    expect(wrapper.get('[data-testid="quote-refusal-row-t2"]').text()).not.toContain('⚑');
    expect(wrapper.get('[data-testid="quote-refusals-threshold"]').text()).toBe('⚑ = tỷ lệ ≥ 60% và ≥ 4 báo giá. Chỉ là báo cáo, không tự chặn.');
    expect(wrapper.find('[data-testid="quote-refusals-export"]').exists()).toBe(false);
    const provinces = wrapper.get('[data-testid="quote-refusals-province"]').findAll('option').map((o) => o.text());
    expect(provinces).toEqual(['Tất cả tỉnh/thành', 'Hà Nội', 'TP. Hồ Chí Minh']);
    wrapper.unmount();
  });

  it('a failed read says "Chưa tải được" with a retry, never 0', async () => {
    let fail = true;
    answer(() => (fail ? Promise.reject(httpError(503)) : Promise.resolve({ data: reportBody() })));
    const { wrapper } = await mountReport(false);
    const error = wrapper.get('[data-testid="quote-refusals-error"]');
    expect(error.text()).toContain('Chưa tải được');
    expect(wrapper.find('[data-testid="quote-refusal-row-t1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-refusals-threshold"]').exists()).toBe(false);
    fail = false;
    await error.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="quote-refusal-row-t1"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('filters by days and "Chỉ thợ vượt ngưỡng", kept in the address', async () => {
    answer(() => Promise.resolve({ data: reportBody() }));
    const { wrapper, router } = await mountReport(false);
    await wrapper.get('[data-testid="quote-refusals-days"]').setValue('7');
    await flushPromises();
    await wrapper.get('[data-testid="quote-refusals-flagged"]').setValue(true);
    await flushPromises();
    await wrapper.get('[data-testid="quote-refusals-province"]').setValue('79');
    await flushPromises();
    const last = apiClientMock.get.mock.calls.filter(([url]) => url === QUOTE_REFUSALS_PATH).at(-1)!;
    expect(last[1].params).toMatchObject({ days: 7, flaggedOnly: true, provinceCode: '79', page: 1 });
    expect(last[1].params.areaId).toBeUndefined();
    expect(router.currentRoute.value.query).toMatchObject({ rDays: '7', rFlagged: '1', rProvince: '79' });
    wrapper.unmount();
  });

  it('Admin exports every page as CSV', async () => {
    answer(() => Promise.resolve({ data: reportBody() }));
    const { wrapper } = await mountReport(true);
    await wrapper.get('[data-testid="quote-refusals-export"]').trigger('click');
    await flushPromises();
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [name, rows] = downloadCsv.mock.calls[0];
    expect(name).toMatch(/^bao-gia-bi-tu-choi-30-ngay-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(['t1', 'Trần B', 8, 5, 63, 3, 150000, true]);
    wrapper.unmount();
  });

  it('emits the row and the days the server answered for', async () => {
    answer(() => Promise.resolve({ data: reportBody({ days: 90 }) }));
    const { wrapper } = await mountReport(false);
    await wrapper.get('[data-testid="quote-refusal-row-t1"] [data-testid="quote-refusal-open"]').trigger('click');
    const [row, days] = wrapper.emitted('open')![0] as [{ technicianId: string }, number];
    expect(row.technicianId).toBe('t1');
    expect(days).toBe(90);
    wrapper.unmount();
  });
});

const availability = { state: 'receiving', receiving: true, until: null, nextStartAt: null, certainty: 'known', isManualAvailable: true, workSuspendedUntil: null };
const techDetailRaw = {
  id: 't1', code: 'KTV-0001', fullName: 'Trần B', maskedPhone: '090••••233', maskedEmail: null, accountStatus: 'active',
  profileStatus: { verificationStatus: 'verified', onboardingStatus: 'approved', reviewMode: null, reviewStage: null },
  identityStatus: 'verified', availability, serviceAreas: [], categories: [], currentOrder: null, nextOfficeVisit: null,
  completedOrdersCount: 1, averageRating: null, ratingCount: 0, reliabilityScore: null, reputationPoints: 100, createdAt: '2026-01-02T03:04:05Z',
  yearsExperience: null, serviceRadiusKm: null, skills: [], schedules: [], upcomingTimeOff: [], officeVisits: [], orderCounts: null,
  availableSections: { orders: false, support: false, warranty: false, reputation: false, kyc: false },
};

describe('technician directory tabs', () => {
  async function mountSm(permissions: string[], role?: UserRole, path = '/console/directory/technicians?tab=refusals', stats: unknown = null) {
    signIn(permissions, role);
    answer(() => Promise.resolve({ data: reportBody() }), (url) => {
      if (url === '/service-manager/technicians') return Promise.resolve({ data: { data: [techDetailRaw], meta: { total: 1 } } });
      if (url === '/service-manager/technicians/t1') return Promise.resolve({ data: { data: { ...techDetailRaw, quoteStats30d: stats } } });
      return null;
    });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/directory/technicians', component: SmTechnicianDirectoryPage }] });
    await router.push(path);
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    return wrapper;
  }

  it('SM: no tab and no report read without quote_report:read', async () => {
    const wrapper = await mountSm(['user:read_all']);
    expect(wrapper.find('[data-testid="directory-tab-refusals"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-refusals"]').exists()).toBe(false);
    expect(apiClientMock.get.mock.calls.some(([url]) => url === QUOTE_REFUSALS_PATH)).toBe(false);
    wrapper.unmount();
  });

  it('SM: the tab opens the existing drawer with the report line; no CSV for SM', async () => {
    const wrapper = await mountSm(['user:read_all', 'quote_report:read']);
    expect(wrapper.find('[data-testid="directory-tab-refusals"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="quote-refusals-export"]').exists()).toBe(false);
    await wrapper.get('[data-testid="quote-refusal-row-t1"] [data-testid="quote-refusal-open"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-drawer"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="technician-drawer-quote-line"]').text()).toBe('Báo giá 30 ngày: 8 · bị từ chối 5 (63%)');
    expect(apiClientMock.get.mock.calls.filter(([url]) => url === '/service-manager/technicians/t1')).toHaveLength(1);
    wrapper.unmount();
  });

  it('SM list drawer: the 30-day line comes from quoteStats30d, hidden when null', async () => {
    const shown = await mountSm(['user:read_all', 'quote_report:read'], undefined, '/console/directory/technicians', { quotations: 6, refused: 3, refusalRate: 0.5 });
    await shown.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();
    expect(shown.get('[data-testid="technician-drawer-quote-line"]').text()).toBe('Báo giá 30 ngày: 6 · bị từ chối 3 (50%)');
    shown.unmount();

    setActivePinia(createPinia());
    const hidden = await mountSm(['user:read_all', 'quote_report:read'], undefined, '/console/directory/technicians', null);
    await hidden.get('[data-testid="technician-row-t1"] button').trigger('click');
    await flushPromises();
    expect(hidden.find('[data-testid="technician-drawer"]').exists()).toBe(true);
    expect(hidden.find('[data-testid="technician-drawer-quote-line"]').exists()).toBe(false);
    hidden.unmount();
  });

  it('Admin on the SM page gets the CSV button', async () => {
    const wrapper = await mountSm(['user:read_all'], UserRole.ADMIN);
    expect(wrapper.find('[data-testid="quote-refusals-export"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('Admin directory: the tab opens the profile on the right with the report line', async () => {
    answer(() => Promise.resolve({ data: reportBody() }));
    adminDetail.mockResolvedValue({
      user: { id: 't1', fullName: 'Trần B', email: 'b@fixhome.vn', phoneNumber: null, citizenIdNumber: null, dateOfBirth: null, status: 'active', reputationPoints: 90, createdAt: '2026-09-01T00:00:00Z' },
      profile: null, skills: [], serviceAreas: [], schedule: [], upcomingTimeOff: [], walletBalance: null, orderCounts: {}, recentOrders: [], verification: null, reputationEvents: [],
    });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/admin/technician-directory', component: AdminTechnicianDirectoryPage }] });
    await router.push('/console/admin/technician-directory?tab=refusals');
    const wrapper = mount(AdminTechnicianDirectoryPage, { global: { plugins: [router], stubs: { RouterLink: true } } });
    await flushPromises();
    expect(wrapper.find('[data-testid="tech-search"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quote-refusals-export"]').exists()).toBe(true);
    await wrapper.get('[data-testid="quote-refusal-row-t1"] [data-testid="quote-refusal-open"]').trigger('click');
    await flushPromises();
    expect(adminDetail).toHaveBeenCalledWith('t1');
    expect(wrapper.get('[data-testid="admin-detail-quote-line"]').text()).toBe('Báo giá 30 ngày: 8 · bị từ chối 5 (63%)');
    wrapper.unmount();
  });
});
