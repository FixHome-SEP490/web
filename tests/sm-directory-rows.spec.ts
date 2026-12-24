import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// L07: directory drawer rows show the service and Vietnamese statuses, never a
// stand-in code; a phone number or email typed in the search never reaches the address.
const { listTechnicians, getTechnician, getTechnicianSchedule, listCustomers, getCustomer } = vi.hoisted(() => ({
  listTechnicians: vi.fn(),
  getTechnician: vi.fn(),
  getTechnicianSchedule: vi.fn(),
  listCustomers: vi.fn(),
  getCustomer: vi.fn(),
}));

vi.mock('../src/api/sm-directory.api', () => ({
  smDirectoryApi: { listTechnicians, getTechnician, getTechnicianSchedule, listCustomers, getCustomer },
}));

import SmTechnicianDirectoryPage from '../src/pages/console/SmTechnicianDirectoryPage.vue';
import SmCustomerDirectoryPage from '../src/pages/console/SmCustomerDirectoryPage.vue';
import {
  bookingRowText,
  orderRowText,
  scheduleTimeZoneLabel,
  supportRowText,
  warrantyRowText,
} from '../src/pages/console/sm-directory-rows';
import { looksLikeContactSearch } from '../src/composables/useDirectorySearch';

const allSections = { orders: true, bookings: true, support: true, warranty: true, reputation: false, kyc: false };
const availability = {
  state: 'receiving' as const, receiving: true, until: null, nextStartAt: null, certainty: 'known' as const,
  isManualAvailable: true, workSuspendedUntil: null,
};

const techRow = {
  id: 'tech-1', code: 'KTV-0001', fullName: 'Thợ Mẫu', maskedPhone: '090••••000', maskedEmail: null,
  accountStatus: 'active' as const,
  profileStatus: { verificationStatus: 'verified', onboardingStatus: 'approved', reviewMode: null, reviewStage: null },
  identityStatus: 'verified' as const, availability, serviceAreas: [], categories: [],
  currentOrder: null, nextOfficeVisit: null, completedOrdersCount: 1, averageRating: null, ratingCount: 0,
  reliabilityScore: null, reputationPoints: 100, createdAt: '2026-01-02T03:04:05Z',
};

const techDetail = {
  ...techRow,
  yearsExperience: null, serviceRadiusKm: null, priorityBoostUntil: null, skills: [], schedules: [],
  upcomingTimeOff: [], officeVisits: [], orderCounts: null,
  recentOrders: [
    { id: 'o-1', code: 'FH-101', status: 'completed', serviceName: 'Vệ sinh máy lạnh', scheduledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: 'o-2', code: 'FH-102', status: 'accepted', serviceName: null, scheduledAt: null, createdAt: null },
  ],
  supportCases: [
    { id: 'case-1', code: null, status: 'in_review', type: 'quality', createdAt: '2026-12-02T00:00:00Z' },
    { id: 'case-2', code: null, status: 'weird_status', type: 'unknown_type', createdAt: null },
  ],
  warrantyClaims: [{ id: 'claim-1', code: null, status: 'accepted', scheduledAt: null, createdAt: '2026-12-03T00:00:00Z' }],
  reputationEvents: null,
  availableSections: allSections,
};

const schedule = {
  technicianId: 'tech-1', timeZone: 'Asia/Ho_Chi_Minh', fromDate: '2026-12-12', toDateExclusive: '2026-12-19',
  availability, weeklySchedules: [], timeOffs: [], officeVisits: [],
  scheduledOrders: [{ id: 'o-3', code: 'FH-103', status: 'en_route', serviceName: 'Sửa máy giặt', scheduledAt: '2026-12-13T02:00:00Z', createdAt: null }],
  warrantyVisits: [{ id: 'claim-2', code: null, status: 'in_progress', scheduledAt: '2026-12-14T02:00:00Z', createdAt: null }],
  availableSections: allSections,
};

const customerRow = {
  id: 'cus-1', code: 'KH-0001', fullName: 'Khách Mẫu', maskedPhone: '••••0000', maskedEmail: null,
  accountStatus: 'active' as const, bookingSuspendedUntil: null, identityStatus: 'none' as const,
  reputationPoints: 100, activeBookingsCount: 0, activeOrdersCount: 0, latestOrderAt: null, createdAt: '2026-02-03T04:05:06Z',
};

const customerDetail = {
  ...customerRow,
  identityReviewedAt: null,
  recentBookings: [
    { id: 'bk-1', code: null, status: 'matching', serviceName: 'Sửa tủ lạnh', scheduledAt: '2026-12-20T03:00:00Z', createdAt: null },
    { id: 'bk-2', code: null, status: 'closed', serviceName: null, scheduledAt: null, createdAt: null },
  ],
  recentOrders: [{ id: 'o-9', code: 'FH-109', status: 'completed', serviceName: 'Thay lõi lọc nước', scheduledAt: null, createdAt: '2026-12-10T00:00:00Z' }],
  supportCases: [{ id: 'case-9', code: null, status: 'resolved', type: 'pricing_dispute', createdAt: null }],
  warrantyClaims: [{ id: 'claim-9', code: null, status: 'resolved', scheduledAt: null, createdAt: null }],
  availableSections: allSections,
};

const RouterLinkStub = { props: ['to'], template: '<a :data-to="to"><slot /></a>' };
const pageOf = <T>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 20 });

function signIn() {
  useAuthStore().setAuth('token-sm', {
    id: 'sm-a', email: 'sm-a@fixhome.vn', fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active',
    permissions: ['user:read_all'],
  });
}

describe('L07 directory row text', () => {
  it('puts the service first and the code, status and date on the second line', () => {
    expect(orderRowText({ id: 'o', code: 'FH-1', status: 'completed', serviceName: 'Sửa máy giặt', createdAt: '2026-12-01T00:00:00Z' }))
      .toEqual({ title: 'Sửa máy giặt', meta: 'FH-1 · Đã hoàn thành · 01/12/2026' });
    // No service: the code is the main line and nothing else is added.
    expect(orderRowText({ id: 'o', code: 'FH-1', status: 'accepted', serviceName: null, createdAt: null }))
      .toEqual({ title: 'FH-1', meta: 'Đã nhận đơn' });
    expect(orderRowText({ id: 'o', code: null, status: 'accepted', serviceName: '  ' }).title).toBe('Đơn sửa chữa');
  });

  it('labels bookings, support cases and warranty claims in Vietnamese without a fake code', () => {
    expect(bookingRowText({ id: 'b', code: null, status: 'closed', serviceName: null })).toEqual({ title: 'Lịch đặt dịch vụ', meta: 'Hết lượt tìm kỹ thuật viên' });
    expect(supportRowText({ id: 's', code: null, status: 'in_review', type: 'quality', createdAt: '2026-12-02T00:00:00Z' }))
      .toEqual({ title: 'Chất lượng sửa chữa', meta: 'Đang rà soát · 02/12/2026' });
    expect(supportRowText({ id: 's', code: null, status: 'nope', type: 'nope' }))
      .toEqual({ title: 'Yêu cầu hỗ trợ', meta: 'Trạng thái chưa xác định' });
    expect(warrantyRowText({ id: 'w', code: null, status: 'accepted', createdAt: '2026-12-03T00:00:00Z' }))
      .toEqual({ title: 'Phiếu bảo hành', meta: 'Kỹ thuật viên đã nhận · Gửi 03/12/2026' });
    expect(warrantyRowText({ id: 'w', code: null, status: 'unknown' }).meta).toBe('Trạng thái chưa xác định');
    expect(scheduleTimeZoneLabel('Asia/Ho_Chi_Minh')).toBe('Giờ Việt Nam');
    expect(scheduleTimeZoneLabel('UTC')).toBeNull();
  });

  it('tells a phone number or email apart from a name or code', () => {
    for (const value of ['0901234567', '+84 901 234 567', '090.123', 'a@b.vn', ' khach@gmail.com ',
      'Nguyen 0901234567', 'sđt 090.123.4567', 'Lan (090) 123-4567', 'KTV-1A2B3C4D 0901234567']) {
      expect(looksLikeContactSearch(value)).toBe(true);
    }
    for (const value of ['', 'Lan', 'Nguyễn Văn A', 'KTV-1A2B3C4D', 'KH-00000001', 'kh-00000001', '09', 'Lan 0901', 'KH-00000001 Lan']) {
      expect(looksLikeContactSearch(value)).toBe(false);
    }
  });
});

describe('L07 directory drawers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
  });

  it('technician drawer: service rows, Vietnamese statuses, no stand-in code and a warranty "Xem tất cả" link', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    getTechnician.mockResolvedValue(techDetail);
    getTechnicianSchedule.mockResolvedValue(schedule);
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { stubs: { RouterLink: RouterLinkStub, Teleport: true } } });
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-tech-1"] button').trigger('click');
    await flushPromises();

    const orders = wrapper.findAll('[data-testid="directory-order-row"]').map(row => row.text());
    expect(orders[0]).toContain('Vệ sinh máy lạnh');
    expect(orders[0]).toContain('FH-101 · Đã hoàn thành · 01/12/2026');
    expect(orders[1]).toContain('FH-102');
    expect(orders[1]).not.toContain('FH-102 ·');

    const support = wrapper.findAll('[data-testid="directory-support-row"]').map(row => row.text());
    expect(support[0]).toContain('Chất lượng sửa chữa');
    expect(support[0]).toContain('Đang rà soát');
    expect(support[1]).toContain('Yêu cầu hỗ trợ');
    expect(support[1]).toContain('Trạng thái chưa xác định');
    expect(wrapper.get('[data-testid="directory-support-row"] a').attributes('data-to')).toBe('/console/support/case-1');

    expect(wrapper.get('[data-testid="directory-warranty-row"]').text()).toContain('Phiếu bảo hành');
    expect(wrapper.get('[data-testid="directory-warranty-row"]').text()).toContain('Kỹ thuật viên đã nhận');
    expect(wrapper.get('[data-testid="directory-warranty-all"]').attributes('data-to')).toBe('/console/warranty?technicianId=tech-1');

    expect(wrapper.get('[data-testid="schedule-order-row"]').text()).toContain('Sửa máy giặt');
    expect(wrapper.get('[data-testid="schedule-order-row"]').text()).toContain('Đang di chuyển');
    expect(wrapper.get('[data-testid="schedule-warranty-row"]').text()).toContain('Hẹn');
    const drawer = wrapper.get('[data-testid="technician-drawer"]').text();
    expect(drawer).toContain('Giờ Việt Nam');
    for (const raw of ['chưa có mã', 'Asia/Ho_Chi_Minh', 'in_review', 'weird_status', 'in_progress', 'en_route']) {
      expect(drawer).not.toContain(raw);
    }
    wrapper.unmount();
  });

  it('technician drawer hides "Xem tất cả" when the technician has no warranty claim', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    getTechnician.mockResolvedValue({ ...techDetail, warrantyClaims: [] });
    getTechnicianSchedule.mockResolvedValue(schedule);
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { stubs: { RouterLink: RouterLinkStub, Teleport: true } } });
    await flushPromises();
    await wrapper.get('[data-testid="technician-row-tech-1"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="directory-warranty-all"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Chưa có phiếu bảo hành.');
    wrapper.unmount();
  });

  it('customer drawer: bookings, orders, support and warranty rows in plain words', async () => {
    listCustomers.mockResolvedValue(pageOf([customerRow]));
    getCustomer.mockResolvedValue(customerDetail);
    const wrapper = mount(SmCustomerDirectoryPage, { global: { stubs: { RouterLink: RouterLinkStub, Teleport: true } } });
    await flushPromises();
    await wrapper.get('[data-testid="customer-row-cus-1"] button').trigger('click');
    await flushPromises();

    const bookings = wrapper.findAll('[data-testid="directory-booking-row"]').map(row => row.text());
    expect(bookings[0]).toContain('Sửa tủ lạnh');
    expect(bookings[0]).toContain('Đang tìm kỹ thuật viên');
    expect(bookings[1]).toContain('Lịch đặt dịch vụ');
    expect(wrapper.get('[data-testid="directory-order-row"]').text()).toContain('Thay lõi lọc nước');
    expect(wrapper.get('[data-testid="directory-order-row"]').text()).toContain('FH-109 · Đã hoàn thành');
    expect(wrapper.get('[data-testid="directory-support-row"]').text()).toContain('Tranh chấp chi phí');
    expect(wrapper.get('[data-testid="directory-support-row"]').text()).toContain('Đã giải quyết');
    expect(wrapper.get('[data-testid="directory-warranty-row"]').text()).toContain('Đã hoàn tất bảo hành');
    expect(wrapper.text()).not.toContain('chưa có mã');
    expect(wrapper.text()).not.toContain('resolved');
    wrapper.unmount();
  });
});

describe('L07 directory search and the address bar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
  });

  async function mountWithRouter(path: string) {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/directory/customers', component: SmCustomerDirectoryPage },
      { path: '/console/directory/technicians', component: SmTechnicianDirectoryPage },
    ] });
    await router.push(path);
    await router.isReady();
    return router;
  }

  it('searches a phone number or email without writing it to ?q=, and keeps a name in ?q=', async () => {
    listCustomers.mockResolvedValue(pageOf([customerRow]));
    const router = await mountWithRouter('/console/directory/customers');
    const wrapper = mount(SmCustomerDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();

    await wrapper.get('input[type="search"]').setValue('0901234567');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ search: '0901234567' });
    expect(router.currentRoute.value.query.q).toBeUndefined();

    await wrapper.get('input[type="search"]').setValue('khach@gmail.com');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'khach@gmail.com' });
    expect(router.currentRoute.value.query.q).toBeUndefined();

    await wrapper.get('input[type="search"]').setValue('Lan');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'Lan' });
    expect(router.currentRoute.value.query.q).toBe('Lan');

    // From a name back to a number: the name leaves the address too.
    await wrapper.get('input[type="search"]').setValue('0901234567');
    await flushPromises();
    expect(router.currentRoute.value.query.q).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps a name typed next to a phone number out of ?q=', async () => {
    listCustomers.mockResolvedValue(pageOf([customerRow]));
    const router = await mountWithRouter('/console/directory/customers');
    const wrapper = mount(SmCustomerDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('Nguyen 0901234567');
    await flushPromises();
    expect(listCustomers.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'Nguyen 0901234567' });
    expect(router.currentRoute.value.query.q).toBeUndefined();
    wrapper.unmount();
  });

  it('follows the address when it brings a name back after a phone search (Back or a link)', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    const router = await mountWithRouter('/console/directory/technicians');
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('0901234567');
    await flushPromises();
    expect(router.currentRoute.value.query.q).toBeUndefined();

    await router.push('/console/directory/technicians?q=An');
    await flushPromises();
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('An');
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'An' });
    wrapper.unmount();
  });

  it('ignores and drops a phone number already present in an old ?q= link', async () => {
    listTechnicians.mockResolvedValue(pageOf([techRow]));
    const router = await mountWithRouter('/console/directory/technicians?q=0901234567');
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0].search).toBeUndefined();
    expect(router.currentRoute.value.query.q).toBeUndefined();
    await wrapper.get('input[type="search"]').setValue('+84901234567');
    await flushPromises();
    expect(listTechnicians.mock.calls.at(-1)?.[0]).toMatchObject({ search: '+84901234567' });
    expect(router.currentRoute.value.query.q).toBeUndefined();
    wrapper.unmount();
  });
});
