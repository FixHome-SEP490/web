import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// L07 web, on the Backend contract docs/V4-SM-CONSOLE-CONTRACT.md § L07 (a) context, (b) contact-lookup, (c) counts.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { contactLookupBody, smDirectoryApi } from '../src/api/sm-directory.api';
import { smMatchingApi } from '../src/api/sm-matching.api';
import {
  contactLookupErrorText,
  directoryContextLine,
  supportCodesText,
} from '../src/pages/console/sm-directory-rows';
import DirectoryContextLine from '../src/components/console/DirectoryContextLine.vue';
import SmTechnicianDirectoryPage from '../src/pages/console/SmTechnicianDirectoryPage.vue';
import ConsoleMatchingQueuePage from '../src/pages/console/ConsoleMatchingQueuePage.vue';

const scope = () => ({ accessToken: 'token-sm', signal: new AbortController().signal });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });
const availability = { state: 'receiving', receiving: true, until: null, nextStartAt: null, certainty: 'known', isManualAvailable: true, workSuspendedUntil: null };
const techRow = {
  id: 'tech-1', code: 'KTV-0001', fullName: 'Thợ Mẫu', maskedPhone: '090••••233', maskedEmail: null, accountStatus: 'active',
  profileStatus: { verificationStatus: 'verified', onboardingStatus: 'approved', reviewMode: null, reviewStage: null },
  identityStatus: 'verified', availability, serviceAreas: [], categories: [], currentOrder: null, nextOfficeVisit: null,
  completedOrdersCount: 1, averageRating: null, ratingCount: 0, reliabilityScore: null, reputationPoints: 100, createdAt: '2026-01-02T03:04:05Z',
};
const orderContext = {
  kind: 'order', orderMissing: false, bookingMissing: false,
  order: { id: 'order-1', code: 'FH-3012', status: 'cancelled', serviceName: 'Vệ sinh điều hòa', createdAt: '2026-12-01T00:00:00Z' },
  booking: { id: 'bk-1', status: 'closed', serviceName: 'Vệ sinh điều hòa', createdAt: null },
};

function signIn(permissions: string[]) {
  useAuthStore().setAuth('token-sm', {
    id: 'sm-a', email: 'sm-a@fixhome.vn', fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active', permissions,
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  apiClientMock.get.mockReset();
  apiClientMock.post.mockReset();
});

describe('L07(a) · what a case or claim belongs to', () => {
  it('reads context, reason and conclusion codes; restricted carries nothing about the parent', async () => {
    apiClientMock.get.mockResolvedValue({ data: { data: {
      ...techRow, yearsExperience: null, serviceRadiusKm: null, skills: [], schedules: [], upcomingTimeOff: [], officeVisits: [], orderCounts: null,
      availableSections: { orders: true, support: true, warranty: true },
      supportCases: [
        { id: 'c-1', code: null, status: 'open', type: 'quality', reasonCode: 'skill_gap', resolutionCode: 'warning_issued', context: orderContext },
        { id: 'c-2', code: null, status: 'open', type: 'quality', context: { kind: 'restricted', order: { id: 'leak', code: 'FH-9' }, booking: null } },
        { id: 'c-3', code: null, status: 'open', type: 'quality', context: { kind: 'something_new' } },
      ],
      warrantyClaims: [{ id: 'w-1', code: null, status: 'accepted', context: { ...orderContext, orderMissing: true, order: null } }],
    } } });
    const detail = await smDirectoryApi.getTechnician('tech-1', scope());
    const [withOrder, restricted, unknown] = detail.supportCases!;
    expect(withOrder.context).toMatchObject({ kind: 'order', order: { id: 'order-1', code: 'FH-3012', serviceName: 'Vệ sinh điều hòa' } });
    expect(withOrder.reasonCode).toBe('skill_gap');
    expect(restricted.context).toEqual({ kind: 'restricted', order: null, booking: null, orderMissing: false, bookingMissing: false });
    expect(unknown.context?.kind).toBe('restricted');
    expect(detail.warrantyClaims![0].context).toMatchObject({ kind: 'order', order: null, orderMissing: true });

    expect(directoryContextLine(withOrder.context)).toEqual({ text: 'FH-3012 · Vệ sinh điều hòa', orderId: 'order-1' });
    expect(directoryContextLine(restricted.context)).toBeNull();
    expect(directoryContextLine(null)).toBeNull();
    expect(directoryContextLine({ kind: 'general', order: null, booking: null, orderMissing: false, bookingMissing: false })).toEqual({ text: 'Hỗ trợ chung', orderId: null });
    expect(directoryContextLine({ kind: 'booking', order: null, booking: { id: 'b', status: 'closed', serviceName: 'Sửa máy giặt' }, orderMissing: false, bookingMissing: false }))
      .toEqual({ text: 'Lịch đặt · Sửa máy giặt', orderId: null });
    expect(directoryContextLine(detail.warrantyClaims![0].context)).toEqual({ text: 'Đơn sửa chữa không còn dữ liệu', orderId: null });
    expect(supportCodesText(withOrder)).toBe('Lý do: Thiếu kỹ năng hoặc thao tác chưa đúng · Kết luận: Cảnh cáo');
    expect(supportCodesText({ id: 'x', code: null, status: 'open', reasonCode: 'raw_code', resolutionCode: null })).toBe('');
    expect(supportCodesText({ id: 'x', code: null, status: 'resolved', reasonCode: null, resolutionCode: 'quote_unreasonable' })).toBe('Kết luận: Báo giá không hợp lý');
    expect(supportCodesText({ id: 'x', code: null, status: 'resolved', reasonCode: null, resolutionCode: 'guarantee_retained' })).toBe('Kết luận: Giữ lại khoản đảm bảo');
  });

  it('links the order only when the viewer may open orders, and shows nothing for restricted', () => {
    const RouterLinkStub = { props: ['to'], template: '<a :data-to="to"><slot /></a>' };
    const context = { kind: 'order' as const, order: { id: 'order-1', code: 'FH-3012', status: null, serviceName: 'Vệ sinh' }, booking: null, orderMissing: false, bookingMissing: false };
    const allowed = mount(DirectoryContextLine, { props: { context, canOpenOrder: true }, global: { stubs: { RouterLink: RouterLinkStub } } });
    expect(allowed.get('[data-testid="directory-context-order"]').attributes('data-to')).toBe('/console/orders/order-1');
    const denied = mount(DirectoryContextLine, { props: { context, canOpenOrder: false }, global: { stubs: { RouterLink: RouterLinkStub } } });
    expect(denied.find('[data-testid="directory-context-order"]').exists()).toBe(false);
    expect(denied.text()).toBe('FH-3012 · Vệ sinh');
    const restricted = mount(DirectoryContextLine, { props: { context: { ...context, kind: 'restricted' as const }, canOpenOrder: true } });
    expect(restricted.html()).not.toContain('FH-3012');
    expect(restricted.find('[data-testid="directory-context"]').exists()).toBe(false);
  });
});

describe('L07(b) · exact phone or email look-up', () => {
  it('posts exactly one of phone or email with page and a page size of at most 50, and reads meta.match', async () => {
    expect(contactLookupBody(' khach@Gmail.com ')).toEqual({ email: 'khach@Gmail.com' });
    expect(contactLookupBody('+84 90 111 2233')).toEqual({ phone: '+84 90 111 2233' });
    apiClientMock.post.mockResolvedValue({ data: { success: true, data: [techRow], meta: { page: 1, pageSize: 50, total: 1, totalPages: 1, match: 'phone' } } });
    const result = await smDirectoryApi.contactLookupTechnicians({ phone: '0901112233' }, { page: 1, pageSize: 200 }, scope());
    const [url, body, config] = apiClientMock.post.mock.calls[0];
    expect(url).toBe('/service-manager/technicians/contact-lookup');
    expect(body).toEqual({ phone: '0901112233', page: 1, pageSize: 50 });
    expect(config.params).toBeUndefined();
    expect(result.items[0].maskedPhone).toBe('090••••233');
    expect(result.match).toBe('phone');

    apiClientMock.post.mockResolvedValue({ data: { success: true, data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0, match: 'email' } } });
    await smDirectoryApi.contactLookupCustomers({ email: 'a@b.vn' }, {}, scope());
    expect(apiClientMock.post.mock.calls[1].slice(0, 2)).toEqual(['/service-manager/customers/contact-lookup', { email: 'a@b.vn', page: 1, pageSize: 20 }]);
  });

  it('says each refusal in its own words', () => {
    const texts = [400, 403, 429, 503].map((status) => contactLookupErrorText(status));
    expect(new Set(texts).size).toBe(4);
    expect(texts[2]).toContain('30 lần trong 10 phút');
    expect(texts[3]).toContain('nhật ký');
  });

  it('the technician page shows the rate-limit sentence, keeps the number out of the address and never falls back to ?search=', async () => {
    signIn(['user:read_all']);
    apiClientMock.get.mockResolvedValue({ data: { success: true, data: [techRow], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } } });
    apiClientMock.post.mockRejectedValue(httpError(429));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/directory/technicians', component: SmTechnicianDirectoryPage }] });
    await router.push('/console/directory/technicians');
    const wrapper = mount(SmTechnicianDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('0901112233');
    await flushPromises();
    expect(wrapper.text()).toContain('quá 30 lần trong 10 phút');
    expect(router.currentRoute.value.fullPath).not.toContain('0901112233');
    expect(apiClientMock.get.mock.calls.some(([, config]) => JSON.stringify(config?.params ?? {}).includes('0901112233'))).toBe(false);
    wrapper.unmount();
  });
});

describe('L07(c) · matching queue counts', () => {
  const countsBody = { asOf: '2026-12-24T02:00:00.000Z', unit: 'dispatch_unit', counts: { waiting: 7, active_matching: 3, exhausted: 1, closed_other: 2, overdue: 1, high_risk: 2, all: 25 } };

  it('sends the queue filters without bucket, sort or paging, and keeps a bad number unknown', async () => {
    apiClientMock.get.mockResolvedValue({ data: { success: true, data: { ...countsBody, counts: { ...countsBody.counts, overdue: -1, all: 'x' } } } });
    const result = await smMatchingApi.queueCounts({ search: ' FH ', bookingMode: 'urgent', overdue: true }, scope());
    const [url, config] = apiClientMock.get.mock.calls[0];
    expect(url).toBe('/service-manager/matching/queue/counts');
    expect(config.params).toEqual({ search: 'FH', bookingMode: 'urgent', overdue: true });
    expect(result.counts).toEqual({ waiting: 7, active_matching: 3, exhausted: 1, closed_other: 2, overdue: null, high_risk: 2, all: null });
  });

  async function mountQueue(countsAnswer: () => Promise<unknown>) {
    signIn(['booking:read_all']);
    apiClientMock.get.mockImplementation((url: string) => {
      if (url === '/service-manager/matching/queue/counts') return countsAnswer();
      return Promise.resolve({ data: { success: true, data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } } });
    });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/matching', component: ConsoleMatchingQueuePage }] });
    await router.push('/console/matching?bookingMode=urgent');
    const wrapper = mount(ConsoleMatchingQueuePage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    return wrapper;
  }

  it('shows each bucket count next to its name, read with the same filters as the list', async () => {
    const wrapper = await mountQueue(() => Promise.resolve({ data: { success: true, data: countsBody } }));
    const options = wrapper.get('[data-testid="matching-bucket"]').findAll('option').map((option) => option.text());
    expect(options).toEqual(['Đang chờ ghép (7)', 'Đang gửi lời mời (3)', 'Hết danh sách gợi ý (1)', 'Đã đóng (lý do khác) (2)', 'Quá hạn cửa sổ hẹn (1)', 'Khách rủi ro cao (2)', 'Tất cả đơn vị (25)']);
    const countsCall = apiClientMock.get.mock.calls.find(([url]) => url === '/service-manager/matching/queue/counts');
    expect(countsCall?.[1].params).toEqual({ bookingMode: 'urgent' });
    expect(wrapper.find('[data-testid="matching-counts-failed"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a failed read (503) says "Chưa tải được", never 0', async () => {
    const wrapper = await mountQueue(() => Promise.reject(httpError(503)));
    expect(wrapper.get('[data-testid="matching-counts-failed"]').text()).toBe('Chưa tải được số theo nhóm');
    const options = wrapper.get('[data-testid="matching-bucket"]').findAll('option').map((option) => option.text());
    expect(options[0]).toBe('Đang chờ ghép');
    expect(options.join(' ')).not.toMatch(/\(\d+\)/);
    wrapper.unmount();
  });
});
