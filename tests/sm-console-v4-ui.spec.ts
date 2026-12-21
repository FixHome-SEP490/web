import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { defineComponent, h } from 'vue';

// V4 SM Console web (package SM-V4-2112 files 03/04/07 + Backend docs/V4-SM-CONSOLE-CONTRACT.md).
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { consoleNavigation } from '../src/components/console/console-navigation';
import { resetWorkSummaryForTests, workBadge } from '../src/composables/useWorkSummary';
import { clearPhoneLookupMemory } from '../src/composables/phoneLookupMemory';
import ConsoleHomePage from '../src/pages/console/ConsoleHomePage.vue';
import SmWorkPanel from '../src/components/console/SmWorkPanel.vue';
import SupportDeskPage from '../src/pages/console/SupportDeskPage.vue';
import SupportInboxPanel from '../src/components/support/SupportInboxPanel.vue';
import OrderPhoneLookup from '../src/components/console/OrderPhoneLookup.vue';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });
const SM_PERMS = ['support:read_all', 'support:resolve', 'user:read_all', 'order:read_related', 'booking:read_all', 'strike:read_all', 'technician_cooperation:read'];

function signIn(role: UserRole, permissions: string[] = SM_PERMS, id = 'sm-1') {
  useAuthStore().setAuth(`token-${id}`, { id, email: `${id}@example.test`, fullName: 'Nhân viên', role, status: 'active', permissions });
}
const Stub = (name: string) => defineComponent({ name, props: { embedded: Boolean }, setup: (props) => () => h('div', { 'data-stub': name, 'data-embedded': String(props.embedded) }) });
function makeRouter(path: string, component: unknown) {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path, component: component as never },
      { path: '/:rest(.*)*', component: { render: () => null } },
    ],
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  resetWorkSummaryForTests();
  clearPhoneLookupMemory();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('W1 · menu 16/16', () => {
  const paths = (role: string, permissions?: string[]) => consoleNavigation(role, permissions).flatMap((group) => group.items.map((item) => item.path));

  it('lists the 16 SM pages once: Trang chủ alone, then five groups, no "Khác"', () => {
    const groups = consoleNavigation('SERVICE_MANAGER');
    expect(groups.map((group) => group.group)).toEqual(['', '', 'Đơn hàng & điều phối', 'Hồ sơ & kỹ thuật viên', 'Khách hàng & hậu mãi', 'Tài chính']);
    expect(groups.some((group) => group.group.trim() === 'Khác')).toBe(false);
    expect(paths('SERVICE_MANAGER')).toEqual([
      '/console',
      '/console/support',
      '/console/orders', '/console/matching', '/console/checkin-faces', '/console/service-areas',
      '/console/admin/profile-reviews', '/console/technicians', '/console/admin/skill-verifications', '/console/office-visits', '/console/directory/technicians',
      '/console/directory/customers', '/console/warranty', '/console/cancellations', '/console/reputation',
      '/console/wallets',
    ]);
    expect(groups[0].items[0].label).toBe('Trang chủ');
    expect(groups[1].items[0].label).toBe('Hỗ trợ');
  });

  it('still hides a page whose permission the account lacks, and leaves Admin unchanged', () => {
    expect(paths('SERVICE_MANAGER', ['order:read_related'])).not.toContain('/console/support');
    expect(paths('SERVICE_MANAGER', ['order:read_related'])).not.toContain('/console/directory/technicians');
    const admin = paths('ADMIN');
    expect(admin[0]).toBe('/console');
    expect(admin).toEqual(expect.arrayContaining(['/console/admin/config', '/console/admin/users', '/console/support', '/console/wallets']));
    expect(consoleNavigation('ADMIN')[0].group).toBe('Vận hành');
  });

  it('badges: hidden at 0, failed or hidden counters; 99+ above 99 with a spoken label', () => {
    expect(workBadge({ state: 'ok', count: 0 })).toBeNull();
    expect(workBadge({ state: 'unavailable' })).toBeNull();
    expect(workBadge({ state: 'hidden' })).toBeNull();
    expect(workBadge(null)).toBeNull();
    expect(workBadge({ state: 'ok', count: 7 })).toEqual({ text: '7', label: '7' });
    expect(workBadge({ state: 'ok', count: 120 })).toEqual({ text: '99+', label: 'hơn 99' });
  });
});

describe('W1 · landing', () => {
  const stubs = { SmWorkPanel: Stub('SmWorkPanel'), ConsoleDashboard: Stub('ConsoleDashboard') };

  it('SM lands on "Việc cần làm"; "Tổng quan số liệu" is the previous dashboard, embedded', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const router = makeRouter('/console', ConsoleHomePage);
    await router.push('/console');
    const wrapper = mount(ConsoleHomePage, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(wrapper.find('[data-stub="SmWorkPanel"]').exists()).toBe(true);
    await wrapper.get('[data-testid="home-tab-overview"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.tab).toBe('overview');
    expect(wrapper.get('[data-stub="ConsoleDashboard"]').attributes('data-embedded')).toBe('true');
  });

  it('Admin keeps the overview dashboard without SM tabs', async () => {
    signIn(UserRole.ADMIN, ['support:read_all'], 'admin-1');
    const router = makeRouter('/console', ConsoleHomePage);
    await router.push('/console?tab=work');
    const wrapper = mount(ConsoleHomePage, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="home-tab-work"]').exists()).toBe(false);
    expect(wrapper.get('[data-stub="ConsoleDashboard"]').attributes('data-embedded')).toBe('false');
  });

  it('work panel: each counter on its own, "Chưa tải được" instead of 0, hidden groups left out, rows open the right place', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope({
      counters: {
        unreadThreads: { state: 'ok', count: 3 },
        actionableCases: { state: 'unavailable' },
        pendingProfileReviews: { state: 'ok', count: 0 },
        pendingReturns: { state: 'hidden' },
      },
      items: [
        { kind: 'SUPPORT_CASE', refs: { caseId: 'case-1' }, label: 'Hỗ trợ · FH-3012', reason: 'Chưa có người phụ trách', dueAt: '2020-01-01T00:00:00.000Z', updatedAt: null },
        { kind: 'RETURN_REQUEST', refs: { technicianId: 't-1', returnRequestId: 'r-1' }, label: 'Xin quay lại · KTV', reason: 'Xin hợp tác lại', dueAt: null, updatedAt: null },
      ],
      generatedAt: null,
    }));
    const router = makeRouter('/console', SmWorkPanel);
    await router.push('/console');
    const wrapper = mount(SmWorkPanel, { global: { plugins: [router] } });
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/work-summary', expect.anything());
    expect(wrapper.get('[data-testid="sm-work-counter-unreadThreads"]').text()).toContain('3');
    expect(wrapper.get('[data-testid="sm-work-counter-unavailable-actionableCases"]').text()).toBe('Chưa tải được');
    expect(wrapper.get('[data-testid="sm-work-counter-actionableCases"]').text()).not.toMatch(/\b0\b/);
    expect(wrapper.find('[data-testid="sm-work-counter-pendingReturns"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sm-work-counter-unreadThreads"]').attributes('href')).toBe('/console/support?tab=inbox&iunread=1');
    const links = wrapper.findAll('[data-testid="sm-work-item-open"]').map((link) => link.attributes('href'));
    expect(links).toEqual(['/console/support/case-1', '/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED']);
    expect(wrapper.find('[data-testid="sm-work-overdue"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sm-work-find-order"]').exists()).toBe(true);
    // Reading the summary never writes anything.
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('work panel: a failed read says so with a retry, never zeros', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockRejectedValue(httpError(503));
    const router = makeRouter('/console', SmWorkPanel);
    await router.push('/console');
    const wrapper = mount(SmWorkPanel, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.get('[data-testid="sm-work-error"]').text()).toContain('Chưa tải được dữ liệu');
    expect(wrapper.get('[data-testid="sm-work-counter-unavailable-unreadThreads"]').exists()).toBe(true);
  });
});

describe('W2 · support page tabs', () => {
  const stubs = { SupportInboxPanel: Stub('SupportInboxPanel'), SupportQueuePage: Stub('SupportQueuePage') };
  async function open(url: string) {
    const router = makeRouter('/console/support', SupportDeskPage);
    await router.push(url);
    const wrapper = mount(SupportDeskPage, { global: { plugins: [router], stubs } });
    await flushPromises();
    return { wrapper, router };
  }

  it('the menu link opens Hội thoại for an SM', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const { wrapper } = await open('/console/support');
    expect(wrapper.find('[data-stub="SupportInboxPanel"]').exists()).toBe(true);
  });

  it.each([
    '/console/support?serviceOrderId=order-1',
    '/console/support?scope=mine&status=open',
    '/console/support?page=2',
    '/console/support?tab=cases',
  ])('an older queue link (%s) opens Hồ sơ', async (url) => {
    signIn(UserRole.SERVICE_MANAGER);
    const { wrapper } = await open(url);
    expect(wrapper.get('[data-stub="SupportQueuePage"]').attributes('data-embedded')).toBe('true');
  });

  it('switching tab writes it to the address and keeps the case filters', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const { wrapper, router } = await open('/console/support?status=open');
    await wrapper.get('[data-testid="support-tab-inbox"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ tab: 'inbox', status: 'open' });
    expect(wrapper.find('[data-stub="SupportInboxPanel"]').exists()).toBe(true);
  });

  it('Admin keeps the case queue as before, without the inbox', async () => {
    signIn(UserRole.ADMIN, ['support:read_all'], 'admin-1');
    const { wrapper } = await open('/console/support?tab=inbox');
    expect(wrapper.find('[data-stub="SupportInboxPanel"]').exists()).toBe(false);
    expect(wrapper.get('[data-stub="SupportQueuePage"]').attributes('data-embedded')).toBe('false');
  });
});

describe('W2/W3 · inbox thread', () => {
  const ContactStub = defineComponent({
    name: 'SupportCaseContactPanel',
    props: { caseId: String, channel: String, canClaim: Boolean, caseVersion: String },
    setup: (props) => () => h('div', { 'data-stub': 'contact', 'data-case': props.caseId, 'data-channel': props.channel, 'data-can-claim': String(props.canClaim) }),
  });
  const row = (over: Record<string, unknown> = {}) => ({
    caseId: 'case-1', channel: 'customer', caseStatus: 'open', assignment: null,
    context: { serviceOrderId: 'order-1', orderCode: 'FH-3012', bookingId: 'booking-1', orderStatus: 'en_route' },
    counterpart: { displayName: 'Nguyễn An', role: 'customer' },
    lastMessage: { id: 'm-1', preview: 'Tôi cần đổi kỹ thuật viên', createdAt: '2026-12-21T07:02:00.000Z', senderRole: 'customer' },
    unreadCount: 2, ...over,
  });
  const caseDetail = (over: Record<string, unknown> = {}) => ({
    id: 'case-1', caseType: 'property_damage', status: 'open', reason: 'Thợ làm vỡ gạch', serviceOrderId: 'order-1', bookingId: 'booking-1',
    customerId: 'customer-1', createdByUserId: 'customer-1', assignedManagerId: null, workflowVersion: 0,
    createdAt: '2026-12-21T07:00:00.000Z', updatedAt: '2026-12-21T07:00:00.000Z', ...over,
  });
  function routeGets(rows: unknown[], detailFor: () => unknown = () => caseDetail()) {
    apiClientMock.get.mockImplementation((url: string) => {
      if (url === '/support/cases/inbox') return Promise.resolve(envelope(rows, { page: 1, limit: 20, total: rows.length, totalPages: 1 }));
      if (url === '/support/cases/case-1') return Promise.resolve(envelope(detailFor()));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
  }
  async function mountInbox(url = '/console/support?tab=inbox') {
    const router = makeRouter('/console/support', SupportInboxPanel);
    await router.push(url);
    const wrapper = mount(SupportInboxPanel, { global: { plugins: [router], stubs: { SupportCaseContactPanel: ContactStub } }, attachTo: document.body });
    await flushPromises();
    return { wrapper, router };
  }

  it('lists one row per case and channel, reading the list marks nothing and opens nothing', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row(), row({ channel: 'technician', counterpart: { displayName: 'KTV Minh' }, unreadCount: 0 })]);
    const { wrapper } = await mountInbox();
    expect(wrapper.find('[data-testid="inbox-row-case-1-customer"]').text()).toContain('Nguyễn An');
    expect(wrapper.find('[data-testid="inbox-row-case-1-technician"]').text()).toContain('KTV Minh');
    expect(wrapper.findAll('[data-testid="inbox-row-unread"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="inbox-pick"]').text()).toContain('Chọn một hội thoại');
    expect(apiClientMock.get).toHaveBeenCalledTimes(1);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('empty list and empty filter read differently; a failure is not an empty list', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([]);
    let { wrapper } = await mountInbox();
    expect(wrapper.get('[data-testid="inbox-empty"]').text()).toBe('Chưa có hội thoại nào.');
    wrapper.unmount();
    ({ wrapper } = await mountInbox('/console/support?tab=inbox&iunread=1'));
    expect(wrapper.get('[data-testid="inbox-empty"]').text()).toBe('Không tìm thấy trong bộ lọc này.');
    wrapper.unmount();
    apiClientMock.get.mockRejectedValue(httpError(503));
    ({ wrapper } = await mountInbox());
    expect(wrapper.find('[data-testid="inbox-empty"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Chưa tải được dữ liệu');
  });

  it('opens the thread of the chosen channel with one claim action, sends the version and keeps the address', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row(), row({ channel: 'technician' })]);
    apiClientMock.post.mockResolvedValueOnce(envelope(caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 1 })));
    const { wrapper, router } = await mountInbox();
    await wrapper.get('[data-testid="inbox-row-case-1-technician"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ icase: 'case-1', ichannel: 'technician' });
    const contact = wrapper.get('[data-stub="contact"]');
    expect(contact.attributes('data-channel')).toBe('technician');
    // The claim lives in the header only: the chat never shows a second one.
    expect(contact.attributes('data-can-claim')).toBe('false');
    expect(wrapper.findAll('[data-testid="inbox-claim"]')).toHaveLength(1);
    await wrapper.get('[data-testid="inbox-claim"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/review', { expectedVersion: 0 });
    expect(wrapper.get('[data-testid="inbox-notice"]').text()).toContain('Bạn đã nhận phụ trách');
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="inbox-open-case"]').attributes('href')).toContain('/console/support/case-1?queue=');
  });

  it('a 409 on claim reads the case again, explains, and never claims a second time by itself', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let reads = 0;
    routeGets([row()], () => (++reads === 1 ? caseDetail() : caseDetail({ status: 'in_review', assignedManagerId: 'sm-2', workflowVersion: 1 })));
    apiClientMock.post.mockRejectedValueOnce(httpError(409));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    await wrapper.get('[data-testid="inbox-claim"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="inbox-conflict"]').text()).toBe('Hồ sơ vừa thay đổi. Kiểm tra trạng thái mới trước khi thao tác lại.');
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(reads).toBe(2);
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="inbox-owner"]').text()).toBe('Quản lý khác phụ trách');
    // The thread (and anything typed in it) stays mounted.
    expect(wrapper.find('[data-stub="contact"]').exists()).toBe(true);
  });

  it('Chi tiết opens one panel with the order, the case and the person; Esc closes it', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row()]);
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    await wrapper.get('[data-testid="inbox-open-details"]').trigger('click');
    await flushPromises();
    const panel = wrapper.get('[data-testid="inbox-details"]');
    expect(panel.get('[data-testid="inbox-details-order-link"]').attributes('href')).toBe('/console/orders/order-1');
    expect(panel.get('[data-testid="inbox-details-case"]').text()).toContain('Mở hồ sơ đầy đủ');
    expect(panel.get('[data-testid="inbox-details-person"]').text()).toContain('Nguyễn An');
    expect(wrapper.findAll('[data-testid="inbox-details"]')).toHaveLength(1);
    await panel.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[data-testid="inbox-details"]').exists()).toBe(false);
  });

  it('a case the SM can no longer open leaves nothing of it on screen', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockImplementation((url: string) => (url === '/support/cases/inbox'
      ? Promise.resolve(envelope([row()], { page: 1, limit: 20, total: 1, totalPages: 1 }))
      : Promise.reject(httpError(403))));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(wrapper.get('[data-testid="inbox-detail-error"]').text()).toBe('Không mở được hồ sơ này.');
    expect(wrapper.find('[data-stub="contact"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
  });
});

describe('W3 · phone lookup', () => {
  async function mountLookup() {
    const router = makeRouter('/console/orders', OrderPhoneLookup);
    await router.push('/console/orders?smode=phone');
    const wrapper = mount(OrderPhoneLookup, { props: { filter: { status: 'en_route' } }, global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }

  it('never sends a partial number', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="phone-lookup-invalid"]').text()).toContain('Nhập đủ một số điện thoại');
  });

  it('looks up the whole number in the body; the address never holds it', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockResolvedValueOnce(envelope([
      { id: 'order-1', code: 'FH-3012', customerName: 'Khách A', currentTechnicianName: 'KTV Minh', status: 'en_route', scheduledAt: null, matchedRoles: ['CURRENT_TECHNICIAN'], maskedPhone: '090•••2233' },
    ], { total: 1, page: 1, pageSize: 20 }));
    const { wrapper, router } = await mountLookup();
    await wrapper.get('[data-testid="phone-match-CURRENT_TECHNICIAN"]').trigger('click');
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('+84 90 111 2233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/service-orders/board/phone-lookup', {
      phone: '0901112233', match: 'CURRENT_TECHNICIAN', page: 1, pageSize: 20, status: 'en_route',
    }, expect.anything());
    expect(router.currentRoute.value.fullPath).not.toMatch(/0901|2233|phone=/);
    expect(wrapper.get('[data-testid="phone-lookup-row"]').text()).toContain('Thợ hiện tại');
    expect(wrapper.get('[data-testid="phone-lookup-open"]').attributes('href')).toBe('/console/orders/order-1');
  });

  it.each([
    [400, 'phone-lookup-invalid'],
    [403, 'phone-lookup-forbidden'],
    [503, 'phone-lookup-error'],
  ])('a %s reads differently from "no order"', async (status, testId) => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockRejectedValueOnce(httpError(status));
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find(`[data-testid="${testId}"]`).exists()).toBe(true);
    expect(wrapper.find('[data-testid="phone-lookup-empty"]').exists()).toBe(false);
  });

  it('no order is its own state', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockResolvedValueOnce(envelope([], { total: 0, page: 1, pageSize: 20 }));
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="phone-lookup-empty"]').text()).toContain('Không có đơn nào khớp số này');
  });
});
