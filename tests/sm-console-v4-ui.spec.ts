import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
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
import { resetWorkSummaryForTests, useWorkSummary, workBadge } from '../src/composables/useWorkSummary';
import { clearPhoneLookupMemory } from '../src/composables/phoneLookupMemory';
import ConsoleHomePage from '../src/pages/console/ConsoleHomePage.vue';
import SmWorkPanel from '../src/components/console/SmWorkPanel.vue';
import SupportDeskPage from '../src/pages/console/SupportDeskPage.vue';
import SupportInboxPanel from '../src/components/support/SupportInboxPanel.vue';
import SupportQueuePage from '../src/pages/console/SupportQueuePage.vue';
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
  // Queued answers of one test never leak into the next.
  apiClientMock.get.mockReset();
  apiClientMock.post.mockReset();
  resetWorkSummaryForTests();
  clearPhoneLookupMemory();
});
// A panel left mounted keeps its timers (the reload 2,5 s after opening a case) and can read the API in the next test.
enableAutoUnmount(afterEach);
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

  it('badges: hidden at 0 or hidden counters; a failed counter is a neutral "!" never 0; 99+ above 99 with a spoken label', () => {
    expect(workBadge({ state: 'ok', count: 0 })).toBeNull();
    // V6: "could not read" differs from 0 and from work waiting.
    expect(workBadge({ state: 'unavailable' })).toEqual({ text: '!', label: 'Chưa tải được số', tone: 'unknown' });
    expect(workBadge({ state: 'hidden' })).toBeNull();
    expect(workBadge(null)).toBeNull();
    expect(workBadge({ state: 'ok', count: 7 })).toEqual({ text: '7', label: '7', tone: 'alert' });
    expect(workBadge({ state: 'ok', count: 120 })).toEqual({ text: '99+', label: 'hơn 99', tone: 'alert' });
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
        { kind: 'RETURN_REQUEST', refs: { technicianId: 't-1', episodeId: 'e-1', returnRequestId: 'r-1' }, label: 'Xin quay lại · KTV', reason: 'Xin hợp tác lại', dueAt: null, updatedAt: null },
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
    expect(links).toEqual(['/console/support/case-1', '/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED&ctech=t-1&cepisode=e-1&creq=r-1']);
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

describe('V4b · "Đến lượt bạn" (B1c)', () => {
  const summaryRow = (over: Record<string, unknown> = {}) => ({
    id: 'case-7', caseType: 'property_damage', status: 'open', reason: 'Vỡ gạch', assignedManagerId: null,
    createdAt: '2026-12-21T07:00:00.000Z', updatedAt: '2026-12-21T07:00:00.000Z', ...over,
  });
  async function mountQueue(url: string) {
    const router = makeRouter('/console/support', SupportQueuePage);
    await router.push(url);
    const wrapper = mount(SupportQueuePage, { props: { embedded: true }, global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }
  const listCall = () => apiClientMock.get.mock.calls.find(([url]) => url === '/support/cases');

  it('the counter and each row open the right place; rows say what opens; the last update can be read again', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope({
      counters: { unreadThreads: { state: 'ok', count: 0 }, actionableCases: { state: 'ok', count: 2 }, pendingProfileReviews: { state: 'ok', count: 1 }, pendingReturns: { state: 'hidden' } },
      items: [
        { kind: 'SUPPORT_CASE', refs: { caseId: 'case-1' }, label: 'Hỗ trợ · FH-1', reason: 'Đến hạn gọi lại', dueAt: null, updatedAt: null },
        { kind: 'PROFILE_REVIEW', refs: { technicianId: 'tech-9' }, label: 'Duyệt hồ sơ · KTV', reason: 'Hồ sơ chờ duyệt', dueAt: null, updatedAt: null },
      ],
      generatedAt: '2026-12-21T07:05:00.000Z',
    }));
    const router = makeRouter('/console', SmWorkPanel);
    await router.push('/console');
    const wrapper = mount(SmWorkPanel, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.get('[data-testid="sm-work-counter-actionableCases"]').attributes('href')).toBe('/console/support?tab=cases&scope=actionable');
    const open = wrapper.findAll('[data-testid="sm-work-item-open"]');
    expect(open.map((link) => link.text())).toEqual(['Mở hồ sơ', 'Duyệt']);
    expect(open[1]!.attributes('href')).toBe('/console/admin/profile-reviews?technicianId=tech-9');
    expect(wrapper.findAll('[data-testid="sm-work-item"]')[0]!.text()).toContain('Đến hạn gọi lại');
    expect(wrapper.get('[data-testid="sm-work-updated"]').text()).toContain('Lần cập nhật gần nhất');
  });

  it('asks the server with actionable=true and shows rows only when it echoes appliedScope', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope([summaryRow()], { page: 1, limit: 10, total: 1, totalPages: 1, appliedScope: 'actionable' }));
    const { wrapper } = await mountQueue('/console/support?tab=cases&scope=actionable');
    expect(listCall()?.[1]).toMatchObject({ params: expect.objectContaining({ actionable: true }) });
    expect(listCall()?.[1].params).not.toHaveProperty('assignedManagerId');
    expect(wrapper.get('[data-testid="support-scope-actionable"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-testid="support-actionable-unconfirmed"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Vỡ gạch');
  });

  it('an older server (no echo) shows no rows under the label and links to the full list; nothing filtered here', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope([summaryRow(), summaryRow({ id: 'case-8', reason: 'Ca của người khác' })], { page: 1, limit: 10, total: 2, totalPages: 1 }));
    const { wrapper, router } = await mountQueue('/console/support?tab=cases&scope=actionable');
    expect(wrapper.get('[data-testid="support-actionable-unconfirmed"]').text()).toContain('Chưa lọc được hồ sơ đến lượt bạn');
    expect(wrapper.text()).not.toContain('Vỡ gạch');
    expect(wrapper.text()).not.toContain('Ca của người khác');
    await wrapper.get('[data-testid="support-actionable-all"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.scope).toBeUndefined();
    expect(wrapper.text()).toContain('Ca của người khác');
  });

  it.each([400, 403])('a %s on the scoped list reads as "not filtered", not as an empty list', async (status) => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockRejectedValue(httpError(status));
    const { wrapper } = await mountQueue('/console/support?tab=cases&scope=actionable');
    expect(wrapper.find('[data-testid="support-actionable-unconfirmed"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Không có hồ sơ nào đến lượt bạn');
  });

  it('Admin and an SM without support:resolve neither see the choice nor send the parameter', async () => {
    signIn(UserRole.ADMIN, ['support:read_all'], 'admin-1');
    apiClientMock.get.mockResolvedValue(envelope([summaryRow()], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    let { wrapper } = await mountQueue('/console/support?tab=cases&scope=actionable');
    expect(wrapper.find('[data-testid="support-scope-actionable"]').exists()).toBe(false);
    expect(listCall()).toBeUndefined();
    expect(wrapper.find('[data-testid="support-actionable-unconfirmed"]').exists()).toBe(true);
    wrapper.unmount();
    apiClientMock.get.mockClear();
    signIn(UserRole.SERVICE_MANAGER, ['support:read_all'], 'sm-ro');
    ({ wrapper } = await mountQueue('/console/support?tab=cases'));
    expect(wrapper.find('[data-testid="support-scope-actionable"]').exists()).toBe(false);
    expect(listCall()?.[1].params).not.toHaveProperty('actionable');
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

  it('F07: Hội thoại counts unread channels and Hồ sơ counts cases whose turn it is, never the list total', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope({
      counters: { unreadThreads: { state: 'ok', count: 4 }, actionableCases: { state: 'ok', count: 2 }, pendingProfileReviews: { state: 'ok', count: 0 }, pendingReturns: { state: 'hidden' } },
      items: [], generatedAt: null,
    }));
    await useWorkSummary().refresh();
    const { wrapper } = await open('/console/support?tab=cases');
    expect(wrapper.get('[data-testid="support-tab-inbox"]').attributes('aria-label')).toBe('Hội thoại, 4 kênh chưa đọc');
    expect(wrapper.get('[data-testid="support-tab-cases"]').attributes('aria-label')).toBe('Hồ sơ, 2 ca đến lượt xử lý');
    expect(wrapper.find('[data-testid="support-counts-unavailable"]').exists()).toBe(false);
  });

  it('F07: a counter that could not be read says so instead of showing nothing', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.get.mockResolvedValue(envelope({
      counters: { unreadThreads: { state: 'unavailable' }, actionableCases: { state: 'ok', count: 0 }, pendingProfileReviews: { state: 'ok', count: 0 }, pendingReturns: { state: 'hidden' } },
      items: [], generatedAt: null,
    }));
    await useWorkSummary().refresh();
    const { wrapper } = await open('/console/support');
    expect(wrapper.get('[data-testid="support-tab-inbox"]').attributes('aria-label')).toBe('Hội thoại, chưa tải được số chưa đọc');
    expect(wrapper.get('[data-testid="support-counts-unavailable"]').text()).toContain('Chưa tải được');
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
  // The case's workbench (read-only advice), matching the case last read unless a test says otherwise.
  const adviceFor = (d: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    caseId: d.id, workflowVersion: d.workflowVersion, assignedManagerId: d.assignedManagerId ?? null,
    nextAction: d.status === 'open' && !d.assignedManagerId ? 'CLAIM' : d.status === 'in_review' && d.assignedManagerId === 'sm-1' ? 'REVIEW' : 'READ_ONLY',
    reason: 'Theo dõi', canEscalate: false, verifiedStop: false, stopState: 'NONE', evidenceCount: 0,
    rebook: { state: 'NOT_APPLICABLE' }, ...over,
  });
  let lastDetail: Record<string, unknown> = {};
  function routeGets(rows: unknown[], detailFor: () => unknown = () => caseDetail(), advice: (d: Record<string, unknown>) => unknown = (d) => adviceFor(d)) {
    apiClientMock.get.mockImplementation((url: string) => {
      if (url === '/support/cases/inbox') return Promise.resolve(envelope(rows, { page: 1, limit: 20, total: rows.length, totalPages: 1 }));
      if (url === '/support/cases/case-1') {
        try {
          lastDetail = detailFor() as Record<string, unknown>;
        } catch (failure) {
          return Promise.reject(failure);
        }
        return Promise.resolve(envelope(lastDetail));
      }
      if (url === '/support/cases/case-1/workbench') return Promise.resolve(envelope(advice(lastDetail)));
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
    // L09: the list plus the two card totals (limit 1); no case, thread or workbench is read.
    expect(apiClientMock.get).toHaveBeenCalledTimes(3);
    expect(apiClientMock.get.mock.calls.map(([url, config]) => [url, config.params])).toEqual([
      ['/support/cases/inbox', { page: 1, limit: 1, assignee: 'MINE' }],
      ['/support/cases/inbox', { page: 1, limit: 1, assignee: 'UNASSIGNED' }],
      ['/support/cases/inbox', { page: 1, limit: 20 }],
    ]);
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
    const claimed = caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 1 });
    routeGets([row(), row({ channel: 'technician' })], () => (apiClientMock.post.mock.calls.length ? claimed : caseDetail()));
    apiClientMock.post.mockResolvedValueOnce(envelope(claimed));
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
    // Now the owner: the next step says what to do and lands on that part of the existing case page.
    const next = wrapper.get('[data-testid="inbox-next-step"]');
    expect(next.text()).toBe('Ghi nhận kết quả');
    expect(next.attributes('href')).toContain('/console/support/case-1?queue=');
    expect(next.attributes('href')).toContain('#case-resolve');
  });

  it('V5: after the Admin answers, "Chốt" shows only when the server allows it; after a decline the button says "Nhắn khách"', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const owned = caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 3 });
    const cases: Array<[Record<string, unknown>, string, string | null]> = [
      [{ nextAction: 'ADMIN_RESPONDED', canCloseAfterAdmin: true }, 'Chốt và báo kết quả', '#case-resolve'],
      [{ nextAction: 'ADMIN_RESPONDED', canCloseAfterAdmin: false }, 'Xem kết quả', null],
    ];
    for (const [over, label, hash] of cases) {
      routeGets([row()], () => owned, (d) => adviceFor(d, over));
      const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
      const next = wrapper.get('[data-testid="inbox-next-step"]');
      expect(next.text()).toBe(label);
      if (hash) expect(next.attributes('href')).toContain(hash);
      else expect(next.attributes('href')).not.toContain('#');
      expect(wrapper.text()).not.toContain('Xem trả lời và chốt hồ sơ');
      wrapper.unmount();
    }
    routeGets([row()], () => owned, (d) => adviceFor(d, { nextAction: 'CONTACT_AFTER_DECLINE' }));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(wrapper.get('[data-testid="inbox-next-contact"]').text()).toBe('Nhắn khách');
    expect(wrapper.text()).not.toContain('Gọi lại cho khách');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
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

  it('N02-b: Chi tiết says whether a conclusion was only recorded or carried out, and nothing before a conclusion', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const cases: Array<[Record<string, unknown>, string | null]> = [
      [{}, null],
      [{ resolutionExecutionKind: 'NOT_RECORDED', needsManualAction: false, nextActor: null }, null],
      [{ status: 'resolved', resolutionCode: 'warning_issued', resolutionExecutionKind: 'DECISION_RECORDED', needsManualAction: false, nextActor: null }, 'Chỉ ghi nhận kết luận'],
      [{ status: 'resolved', resolutionCode: 'refund_to_wallet', resolutionExecutionKind: 'DOMAIN_ACTION_EXECUTED', needsManualAction: false, nextActor: null }, 'Đã thực hiện thao tác nghiệp vụ'],
      // An older server without the field: the result is never guessed from the code.
      [{ status: 'resolved', resolutionCode: 'refund_to_wallet' }, 'Chưa xác minh việc thực thi'],
    ];
    for (const [over, expected] of cases) {
      routeGets([row()], () => caseDetail(over));
      const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
      await wrapper.get('[data-testid="inbox-open-details"]').trigger('click');
      await flushPromises();
      const result = wrapper.find('[data-testid="inbox-details-execution"]');
      if (expected === null) {
        expect(result.exists()).toBe(false);
      } else {
        expect(result.text()).toBe(expected);
        expect(wrapper.get('[data-testid="inbox-details-case"]').text()).toContain('Kết quả');
      }
      wrapper.unmount();
    }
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

  // ---- V4b W1
  it('V4b: a 409 while the case is still unassigned re-reads it, then the button works again and sends only when pressed', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let reads = 0;
    routeGets([row()], () => caseDetail({ workflowVersion: ++reads === 1 ? 0 : 3, updatedAt: `2026-12-21T07:0${reads}:00.000Z` }));
    apiClientMock.post.mockRejectedValueOnce(httpError(409));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    await wrapper.get('[data-testid="inbox-claim"]').trigger('click');
    await wrapper.get('[data-testid="inbox-claim"]').trigger('click'); // double click while sending: one command
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(reads).toBe(2);
    expect(wrapper.get('[data-testid="inbox-conflict"]').text()).toBe('Hồ sơ vừa thay đổi. Kiểm tra trạng thái mới trước khi thao tác lại.');
    const button = wrapper.get('[data-testid="inbox-claim"]');
    expect(button.attributes('disabled')).toBeUndefined();
    apiClientMock.post.mockResolvedValueOnce(envelope(caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 4 })));
    await button.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(2);
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/case-1/review', { expectedVersion: 3 });
  });

  it('V4b: a 409 whose re-read fails keeps the claim locked behind "Thử tải lại", never sending again', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let reads = 0;
    routeGets([row()], () => {
      reads += 1;
      if (reads === 2) throw httpError(503);
      return caseDetail({ workflowVersion: reads === 1 ? 0 : 2 });
    });
    apiClientMock.post.mockRejectedValueOnce(httpError(409));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    await wrapper.get('[data-testid="inbox-claim"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="inbox-conflict"]').text()).toContain('Chưa tải lại được hồ sơ');
    expect(wrapper.get('[data-testid="inbox-claim"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="inbox-stale"]').text()).toContain('Dữ liệu có thể đã cũ');
    await wrapper.get('[data-testid="inbox-conflict-retry"]').trigger('click');
    await flushPromises();
    expect(reads).toBe(3);
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="inbox-claim"]').attributes('disabled')).toBeUndefined();
  });

  it('V4b: a late answer read for the previous account is dropped after a switch', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let release: (value: unknown) => void = () => {};
    apiClientMock.get.mockImplementation((url: string) => {
      if (url === '/support/cases/inbox') return Promise.resolve(envelope([row()], { page: 1, limit: 20, total: 1, totalPages: 1 }));
      if (url === '/support/cases/case-1') return new Promise((resolve) => { release = resolve; });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    signIn(UserRole.SERVICE_MANAGER, SM_PERMS, 'sm-9');
    release(envelope(caseDetail({ reason: 'Bí mật của phiên trước' })));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Bí mật của phiên trước');
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
    expect(wrapper.find('[data-stub="contact"]').exists()).toBe(false);
  });

  it.each([
    ['WAIT_CUSTOMER_DECISION', { status: 'in_review', assignedManagerId: 'sm-1' }, 'Đang chờ khách quyết định'],
    ['ADMIN_REVIEW', { status: 'in_review', assignedManagerId: 'sm-1' }, 'Đang chờ quản trị viên'],
    ['REVIEW', { status: 'in_review', assignedManagerId: 'sm-2' }, 'Quản lý khác đang phụ trách'],
  ])('V4b: %s shows the state, not a button', async (nextAction, over, text) => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row()], () => caseDetail({ workflowVersion: 2, ...over }), (d) => adviceFor(d, { nextAction }));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(wrapper.get('[data-testid="inbox-thread-states"]').text()).toContain(text);
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="inbox-next-step"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="inbox-next-contact"]').exists()).toBe(false);
    // A quiet link to look at the case is still there.
    expect(wrapper.get('[data-testid="inbox-case-file"]').text()).toBe('Hồ sơ hỗ trợ');
  });

  it('V4b: "Nhắn khách hàng" from the technician thread switches to the customer thread and asks for its composer', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row(), row({ channel: 'technician' })], () => caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 2 }),
      (d) => adviceFor(d, { nextAction: 'CONTACT_CUSTOMER' }));
    const FocusStub = defineComponent({
      name: 'SupportCaseContactPanel',
      props: { channel: String, focusComposer: Number },
      setup: (props) => () => h('div', { 'data-stub': 'contact', 'data-channel': props.channel, 'data-focus': String(props.focusComposer ?? 0) }),
    });
    const router = makeRouter('/console/support', SupportInboxPanel);
    await router.push('/console/support?tab=inbox&icase=case-1&ichannel=technician');
    const wrapper = mount(SupportInboxPanel, { global: { plugins: [router], stubs: { SupportCaseContactPanel: FocusStub } }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[data-stub="contact"]').attributes('data-focus')).toBe('0');
    await wrapper.get('[data-testid="inbox-next-contact"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.ichannel).toBe('customer');
    expect(wrapper.get('[data-stub="contact"]').attributes('data-channel')).toBe('customer');
    expect(wrapper.get('[data-stub="contact"]').attributes('data-focus')).toBe('1');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('V4b: advice that does not match the case is read again once, then waits for "Tải lại" with no button', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let reads = 0;
    routeGets([row()], () => { reads += 1; return caseDetail(); }, (d) => adviceFor(d, { workflowVersion: 9 }));
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(reads).toBe(2);
    expect(apiClientMock.get.mock.calls.filter(([url]) => url === '/support/cases/case-1/workbench')).toHaveLength(2);
    expect(wrapper.get('[data-testid="inbox-next-unavailable"]').text()).toContain('Chưa đối chiếu được');
    expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
  });

  it('V4b: focus reads the open case again; another SM taking it updates the thread header without remounting the chat', async () => {
    vi.useFakeTimers();
    try {
      signIn(UserRole.SERVICE_MANAGER);
      let taken = false;
      routeGets([row()], () => (taken ? caseDetail({ status: 'in_review', assignedManagerId: 'sm-2', workflowVersion: 1, updatedAt: '2026-12-21T08:00:00.000Z' }) : caseDetail()));
      const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
      await vi.advanceTimersByTimeAsync(3_000);
      const chat = wrapper.get('[data-stub="contact"]').element;
      expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(true);
      taken = true;
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(6_000);
      await flushPromises();
      expect(wrapper.find('[data-testid="inbox-claim"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="inbox-owner"]').text()).toBe('Quản lý khác phụ trách');
      expect(wrapper.get('[data-stub="contact"]').element).toBe(chat);
      expect(apiClientMock.post).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('V4b: without room in the content area, Chi tiết is a dialog sheet: focus moves in, Tab stays inside, Esc gives focus back', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row()]);
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    const opener = wrapper.get('[data-testid="inbox-open-details"]');
    await opener.trigger('click');
    await flushPromises();
    const panel = wrapper.get('[data-testid="inbox-details"]');
    expect(panel.attributes('data-mode')).toBe('sheet');
    expect(panel.attributes('role')).toBe('dialog');
    expect(panel.attributes('aria-modal')).toBe('true');
    expect(document.activeElement?.id).toBe('inbox-details-title');
    expect(wrapper.get('[data-testid="inbox-list"]').attributes('inert')).toBeDefined();
    const focusables = panel.findAll('a[href], button');
    (focusables.at(-1)!.element as HTMLElement).focus();
    await panel.trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(focusables[0]!.element);
    await panel.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[data-testid="inbox-details"]').exists()).toBe(false);
    expect(document.activeElement).toBe(opener.element);
  });

  it('F07: a cash case reads on its reconciliation page, while a step that opens a form goes to the case page', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const owned = caseDetail({ caseType: 'cash_mismatch', status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 1 });
    routeGets([row()], () => owned);
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    const next = wrapper.get('[data-testid="inbox-next-step"]');
    expect(next.text()).toBe('Ghi nhận kết quả');
    expect(next.attributes('href')).toContain('/console/support/case-1?queue=');
    expect(next.attributes('href')).not.toContain('/cash/');
    expect(next.attributes('href')).toContain('#case-resolve');
    await wrapper.get('[data-testid="inbox-open-details"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="inbox-details-case-link"]').attributes('href')).not.toContain('/cash/');
  });

  it('F07: a read-only cash case offers "Xem đối soát" on the reconciliation page', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const other = caseDetail({ caseType: 'cash_non_response', status: 'in_review', assignedManagerId: 'sm-2', workflowVersion: 1 });
    routeGets([row()], () => other);
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    const link = wrapper.get('[data-testid="inbox-open-case"]');
    expect(link.text()).toBe('Xem đối soát');
    expect(link.attributes('href')).toContain('/console/support/cash/case-1');
  });

  it('F07: rows of the previous filter cannot be opened while the new filter loads', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeGets([row()]);
    const { wrapper } = await mountInbox();
    let finish!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await wrapper.get('[data-testid="inbox-filter-unread"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="inbox-rows-outdated"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="inbox-row-case-1-customer"]').attributes('disabled')).toBeDefined();
    finish(envelope([row({ caseId: 'case-1', channel: 'technician' })], { page: 1, limit: 20, total: 1, totalPages: 1 }));
    await flushPromises();
    expect(wrapper.find('[data-testid="inbox-rows-outdated"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="inbox-row-case-1-technician"]').attributes('disabled')).toBeUndefined();
  });
});

describe('L09 · inbox cards', () => {
  const inboxRow = { caseId: 'case-1', channel: 'customer', caseStatus: 'open', assignment: null,
    context: { serviceOrderId: null, orderCode: 'FH-1', bookingId: null, orderStatus: null },
    counterpart: { displayName: 'An', role: 'customer' }, lastMessage: null, unreadCount: 0 };
  const totals: Record<string, number> = { MINE: 9, UNASSIGNED: 3 };
  function routeCards(options: { failCounts?: boolean; unread?: unknown } = {}) {
    apiClientMock.get.mockImplementation((url: string, config: { params?: Record<string, unknown> } = {}) => {
      if (url === '/support/cases/work-summary') {
        return Promise.resolve(envelope({ counters: { unreadThreads: options.unread ?? { state: 'ok', count: 4 } }, items: [], generatedAt: null }));
      }
      if (url === '/support/cases/inbox') {
        const params = config.params ?? {};
        if (params.limit === 1) {
          if (options.failCounts) return Promise.reject(httpError(503));
          return Promise.resolve(envelope([inboxRow], { page: 1, limit: 1, total: totals[String(params.assignee)], totalPages: 9 }));
        }
        return Promise.resolve(envelope([inboxRow], { page: 1, limit: 20, total: 1, totalPages: 1 }));
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    });
  }
  async function mountCards(url = '/console/support?tab=inbox', withSummary = true) {
    if (withSummary) await useWorkSummary().refresh();
    const router = makeRouter('/console/support', SupportInboxPanel);
    await router.push(url);
    const wrapper = mount(SupportInboxPanel, { global: { plugins: [router] }, attachTo: document.body });
    await flushPromises();
    return { wrapper, router };
  }
  const card = (wrapper: Awaited<ReturnType<typeof mountCards>>['wrapper'], key: string) => wrapper.get(`[data-testid="inbox-quick-${key}"]`);

  it('shows the three server numbers on real buttons, unread from the work summary without another read', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards();
    const { wrapper } = await mountCards();
    expect(wrapper.findAll('[data-testid^="inbox-quick-"]').map((el) => el.attributes('data-testid'))).toEqual(['inbox-quick-unread', 'inbox-quick-mine', 'inbox-quick-unassigned']);
    expect(card(wrapper, 'unread').element.tagName).toBe('BUTTON');
    expect(card(wrapper, 'unread').text()).toContain('Chưa đọc');
    expect(card(wrapper, 'unread').text()).toContain('4');
    expect(card(wrapper, 'mine').text()).toContain('Của tôi');
    expect(card(wrapper, 'mine').text()).toContain('9');
    expect(card(wrapper, 'unassigned').text()).toContain('Chưa nhận');
    expect(card(wrapper, 'unassigned').text()).toContain('3');
    expect(wrapper.text()).not.toContain('Khách 20');
    const unreadReads = apiClientMock.get.mock.calls.filter(([url, config]) => url === '/support/cases/inbox' && config?.params?.unreadOnly);
    expect(unreadReads).toHaveLength(0);
    expect(card(wrapper, 'mine').attributes('aria-pressed')).toBe('false');
  });

  it('each card opens its filter from page 1 and is pressed; pressing it again shows every conversation', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards();
    const { wrapper, router } = await mountCards('/console/support?tab=inbox&iq=FH-1&ipage=2');
    const countReads = () => apiClientMock.get.mock.calls.filter(([, config]) => config?.params?.limit === 1).length;
    const before = countReads();

    await card(wrapper, 'unread').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ iunread: '1' });
    expect(router.currentRoute.value.query.iq).toBeUndefined();
    expect(router.currentRoute.value.query.ipage).toBeUndefined();
    expect(card(wrapper, 'unread').attributes('aria-pressed')).toBe('true');
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases/inbox', expect.objectContaining({ params: { page: 1, limit: 20, unreadOnly: 'true' } }));

    await card(wrapper, 'mine').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.iassignee).toBe('MINE');
    expect(router.currentRoute.value.query.iunread).toBeUndefined();
    expect(card(wrapper, 'mine').attributes('aria-pressed')).toBe('true');
    expect(card(wrapper, 'unread').attributes('aria-pressed')).toBe('false');
    expect((wrapper.get('[data-testid="inbox-filter-assignee"]').element as HTMLSelectElement).value).toBe('MINE');

    await card(wrapper, 'unassigned').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.iassignee).toBe('UNASSIGNED');
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases/inbox', expect.objectContaining({ params: { page: 1, limit: 20, assignee: 'UNASSIGNED' } }));

    await card(wrapper, 'unassigned').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.iassignee).toBeUndefined();
    expect(card(wrapper, 'unassigned').attributes('aria-pressed')).toBe('false');
    // Changing the filter does not read the card totals again.
    expect(countReads()).toBe(before);
  });

  it('a card is not pressed while a search narrows the list', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards();
    const { wrapper } = await mountCards('/console/support?tab=inbox&iassignee=MINE&iq=An');
    expect(card(wrapper, 'mine').attributes('aria-pressed')).toBe('false');
  });

  it('never shows a made-up 0: loading is a placeholder and a failed read says "Chưa tải được"', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards({ failCounts: true, unread: { state: 'unavailable' } });
    let { wrapper } = await mountCards();
    for (const key of ['unread', 'mine', 'unassigned']) {
      expect(card(wrapper, key).text()).toContain('Chưa tải được');
      expect(card(wrapper, key).text()).not.toMatch(/\b0\b/);
    }
    wrapper.unmount();
    resetWorkSummaryForTests();
    routeCards();
    ({ wrapper } = await mountCards('/console/support?tab=inbox', false));
    // The work summary has not been read yet: a placeholder, not 0.
    expect(card(wrapper, 'unread').find('.animate-pulse').exists()).toBe(true);
    expect(card(wrapper, 'unread').text()).not.toMatch(/\d/);
  });

  it('on a narrow screen the cards step aside while a thread is open', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards();
    const { wrapper } = await mountCards('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(wrapper.get('[data-testid="inbox-quick"]').classes()).toEqual(expect.arrayContaining(['hidden', 'lg:grid']));
  });

  it('hides "Chưa đọc" when the server hides that counter', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    routeCards({ unread: { state: 'hidden' } });
    const { wrapper } = await mountCards();
    expect(wrapper.find('[data-testid="inbox-quick-unread"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid^="inbox-quick-"]')).toHaveLength(2);
  });
});

describe('W3 · phone lookup', () => {
  async function mountLookup(filter: Record<string, unknown> = { status: 'en_route' }) {
    const router = makeRouter('/console/orders', OrderPhoneLookup);
    await router.push('/console/orders?smode=phone');
    const wrapper = mount(OrderPhoneLookup, { props: { filter }, global: { plugins: [router] } });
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

  const lookupRow = (id: string, code: string) => ({ id, code, customerName: 'Khách', currentTechnicianName: null, status: 'en_route', scheduledAt: null, matchedRoles: ['CUSTOMER'], maskedPhone: '090•••0000' });

  it('V4b: editing the number or role sends nothing, hides results that no longer match, and paging uses what was sent', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockResolvedValue(envelope([lookupRow('order-a', 'FH-A')], { total: 45, page: 1, pageSize: 20 }));
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0909999999');
    await wrapper.get('[data-testid="phone-match-CURRENT_TECHNICIAN"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="phone-lookup-pending"]').text()).toContain('Bấm Tìm để áp dụng');
    expect(wrapper.find('[data-testid="phone-lookup-row"]').exists()).toBe(false);
    // Back to what was sent: the results for it show again, and paging asks for that number and role.
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901 112 233');
    await wrapper.get('[data-testid="phone-match-BOTH"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="phone-lookup-row"]').exists()).toBe(true);
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0909999999');
    await wrapper.setProps({ filter: { status: 'completed' } });
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/service-orders/board/phone-lookup',
      expect.objectContaining({ phone: '0901112233', match: 'BOTH', page: 1, status: 'completed' }), expect.anything());
  });

  it('V4b: an answer that arrives after a newer lookup is dropped, and Back restores the query that was sent', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let releaseA: (value: unknown) => void = () => {};
    apiClientMock.post
      .mockImplementationOnce(() => new Promise((resolve) => { releaseA = resolve; }))
      .mockResolvedValueOnce(envelope([lookupRow('order-b', 'FH-B')], { total: 1, page: 1, pageSize: 20 }));
    let { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901111111');
    await wrapper.get('form').trigger('submit');
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0902222222');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    releaseA(envelope([lookupRow('order-a', 'FH-A')], { total: 1, page: 1, pageSize: 20 }));
    await flushPromises();
    expect(wrapper.get('[data-testid="phone-lookup-row"]').text()).toContain('FH-B');
    expect(wrapper.text()).not.toContain('FH-A');
    // The field changes after the lookup; leaving and coming back restores the number that was sent.
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0903333333');
    wrapper.unmount();
    apiClientMock.post.mockResolvedValueOnce(envelope([lookupRow('order-b', 'FH-B')], { total: 1, page: 1, pageSize: 20 }));
    ({ wrapper } = await mountLookup());
    expect((wrapper.get('[data-testid="phone-lookup-input"]').element as HTMLInputElement).value).toBe('0902222222');
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/service-orders/board/phone-lookup', expect.objectContaining({ phone: '0902222222' }), expect.anything());
    expect(wrapper.get('[data-testid="phone-lookup-row"]').text()).toContain('FH-B');
  });

  it('V5: while another page or filter loads, the rows on screen cannot be opened; a late answer for them is dropped', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    const pending: Array<(value: unknown) => void> = [];
    apiClientMock.post.mockResolvedValueOnce(envelope([lookupRow('order-a', 'FH-A')], { total: 45, page: 1, pageSize: 20 }));
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.findAll('[data-testid="phone-lookup-open"]')).toHaveLength(1);
    apiClientMock.post.mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
    // Page 2 is loading: page 1's rows stay visible but dimmed and inert, without "Mở đơn" or paging.
    await wrapper.findComponent({ name: 'ConsolePagination' }).vm.$emit('update:page', 2);
    await flushPromises();
    expect(wrapper.find('[data-testid="phone-lookup-refreshing"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="phone-lookup-open"]').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'ConsolePagination' }).exists()).toBe(false);
    // The filters change before page 2 answers: page 2's answer is for an old key and never shows.
    await wrapper.setProps({ filter: { status: 'completed' } });
    await flushPromises();
    pending[0](envelope([lookupRow('order-p2', 'FH-P2')], { total: 45, page: 2, pageSize: 20 }));
    await flushPromises();
    expect(wrapper.text()).not.toContain('FH-P2');
    expect(wrapper.find('[data-testid="phone-lookup-open"]').exists()).toBe(false);
    pending[1](envelope([lookupRow('order-c', 'FH-C')], { total: 1, page: 1, pageSize: 20 }));
    await flushPromises();
    expect(wrapper.find('[data-testid="phone-lookup-refreshing"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="phone-lookup-open"]').attributes('href')).toBe('/console/orders/order-c');
    wrapper.unmount();
  });

  it('V5: Back restores the page only under the filters it was read with', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockResolvedValue(envelope([lookupRow('order-a', 'FH-A')], { total: 45, page: 1, pageSize: 20 }));
    let { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await wrapper.findComponent({ name: 'ConsolePagination' }).vm.$emit('update:page', 2);
    await flushPromises();
    wrapper.unmount();
    ({ wrapper } = await mountLookup());
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/service-orders/board/phone-lookup', expect.objectContaining({ page: 2, status: 'en_route' }), expect.anything());
    wrapper.unmount();
    ({ wrapper } = await mountLookup({ status: 'completed' }));
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/service-orders/board/phone-lookup', expect.objectContaining({ page: 1, status: 'completed' }), expect.anything());
    wrapper.unmount();
  });

  it('V4b: another account starts empty and never sees the previous number', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    apiClientMock.post.mockResolvedValue(envelope([lookupRow('order-a', 'FH-A')], { total: 1, page: 1, pageSize: 20 }));
    let { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    wrapper.unmount();
    signIn(UserRole.SERVICE_MANAGER, SM_PERMS, 'sm-2');
    apiClientMock.post.mockClear();
    ({ wrapper } = await mountLookup());
    expect((wrapper.get('[data-testid="phone-lookup-input"]').element as HTMLInputElement).value).toBe('');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('V6: searching, no order and a failure read as three different states', async () => {
    signIn(UserRole.SERVICE_MANAGER);
    let release: (value: unknown) => void = () => {};
    apiClientMock.post.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const { wrapper } = await mountLookup();
    await wrapper.get('[data-testid="phone-lookup-input"]').setValue('0901112233');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-testid="phone-lookup-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="phone-lookup-empty"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="phone-lookup-error"]').exists()).toBe(false);
    release(envelope([], { total: 0, page: 1, pageSize: 20 }));
    await flushPromises();
    expect(wrapper.find('[data-testid="phone-lookup-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="phone-lookup-empty"]').exists()).toBe(true);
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
