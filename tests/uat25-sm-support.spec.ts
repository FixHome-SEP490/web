import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { defineComponent, h, nextTick } from 'vue';

// UAT 25/12: FH-02 (new cases in the inbox), FH-05 (profiles by exact id), FH-11 (two sides, next step).
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import SupportInboxPanel from '../src/components/support/SupportInboxPanel.vue';
import SmCustomerDirectoryPage from '../src/pages/console/SmCustomerDirectoryPage.vue';
import SmTechnicianDirectoryPage from '../src/pages/console/SmTechnicianDirectoryPage.vue';
import { smDirectoryApi } from '../src/api/sm-directory.api';
import { smConsoleApi } from '../src/api/sm-console.api';
import { resetWorkSummaryForTests } from '../src/composables/useWorkSummary';
import { normalizeSupportQueueQuery, supportCaseTitle } from '../src/pages/console/support-cases.utils';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });
const id = (value: string) => `[data-testid="${value}"]`;
const PERMS = ['support:read_all', 'support:resolve', 'user:read_all', 'order:read_related'];
function signIn(user = 'sm-1', permissions = PERMS) {
  useAuthStore().setAuth(`token-${user}`, { id: user, email: `${user}@example.test`, fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active', permissions });
}
const sections = { bookings: true, orders: true, support: true, warranty: true, kyc: false, reputation: true };
const customer = (over: Record<string, unknown> = {}) => ({
  id: 'customer-1', code: 'KH-0001', fullName: 'Nguyễn An', maskedPhone: '09****123', maskedEmail: null, accountStatus: 'active',
  bookingSuspendedUntil: null, identityStatus: 'none', reputationPoints: 100, activeBookingsCount: 0, activeOrdersCount: 0, latestOrderAt: null,
  createdAt: '2026-02-03T04:05:06Z', identityReviewedAt: null, recentBookings: [], recentOrders: [], supportCases: [], warrantyClaims: [],
  availableSections: sections, ...over,
});
const availability = { state: 'receiving', certainty: 'confirmed', isAvailable: true, workSuspendedUntil: null, newJobBannedUntil: null };
const technician = (over: Record<string, unknown> = {}) => ({
  id: 'tech-1', code: 'KTV-0001', fullName: 'Thợ Minh', maskedPhone: '08****999', maskedEmail: null, accountStatus: 'active',
  profileStatus: { verificationStatus: 'verified', onboardingStatus: 'approved', reviewMode: null, reviewStage: null }, identityStatus: 'verified',
  availability, serviceAreas: [], categories: [], currentOrder: null, nextOfficeVisit: null, completedOrdersCount: 1, averageRating: null, ratingCount: 0,
  reliabilityScore: null, reputationPoints: 100, createdAt: '2026-01-02T03:04:05Z', yearsExperience: null, serviceRadiusKm: null, priorityBoostUntil: null,
  skills: [], schedules: [], upcomingTimeOff: [], officeVisits: [], orderCounts: null, recentOrders: [], supportCases: [], warrantyClaims: [],
  reputationEvents: null, availableSections: sections, ...over,
});
function makeRouter(path: string, component: unknown) {
  return createRouter({ history: createMemoryHistory(), routes: [{ path, component: component as never }, { path: '/:rest(.*)*', component: { render: () => null } }] });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.restoreAllMocks();
  apiClientMock.get.mockReset();
  apiClientMock.post.mockReset();
  resetWorkSummaryForTests();
  signIn();
});
enableAutoUnmount(afterEach);
afterEach(() => { document.body.innerHTML = ''; });

const newRow = (over: Record<string, unknown> = {}) => ({
  caseId: 'case-1', channel: 'customer', caseStatus: 'open', assignment: null,
  context: { serviceOrderId: 'order-1', orderCode: 'FH-3012', bookingId: null, orderStatus: 'quoted' },
  counterpart: { displayName: 'Nguyễn An' }, lastMessage: null, unreadCount: 0, openedAt: '2026-12-25T02:00:00.000Z', isNew: true,
  subject: { scope: 'ORDER', category: null, caseType: 'quote_dispute' }, ...over,
});
const caseDetail = (over: Record<string, unknown> = {}) => ({
  id: 'case-1', caseType: 'quote_dispute', status: 'open', reason: 'Giá linh kiện quá cao', serviceOrderId: 'order-1', serviceOrderCode: 'FH-3012', bookingId: null,
  customerId: 'customer-1', technicianId: 'tech-1', createdByUserId: 'customer-1', assignedManagerId: null, workflowVersion: 0, scope: 'ORDER', category: null,
  evidenceRefs: ['11111111-1111-4111-8111-111111111111'],
  quoteDispute: { quotationId: 'q1', quotationNo: 'BG-1', orderClosed: false, guarantee: null, allowedDecisions: ['REASONABLE', 'UNREASONABLE'], customerReason: 'Đắt hơn nơi khác',
    items: [{ id: 'i1', name: 'Tụ điện', type: 'part', quantity: 1, unitPrice: 300000, amount: 300000, reported: true }], grandTotal: 300000 },
  createdAt: '2026-12-25T02:00:00.000Z', updatedAt: '2026-12-25T02:00:00.000Z', ...over,
});

describe('inbox', () => {
  let rows: unknown[];
  let detail: Record<string, unknown>;
  let people: Record<string, unknown>;
  const ContactStub = defineComponent({ props: { caseId: String, channel: String }, setup: (props) => () => h('div', { 'data-stub': 'contact', 'data-channel': props.channel }) });
  async function mountInbox(url = '/console/support?tab=inbox') {
    const router = makeRouter('/console/support', SupportInboxPanel);
    await router.push(url);
    const wrapper = mount(SupportInboxPanel, { global: { plugins: [router], stubs: { SupportCaseContactPanel: ContactStub, Teleport: true } }, attachTo: document.body });
    await flushPromises();
    return { wrapper, router };
  }
  beforeEach(() => {
    rows = [newRow()];
    detail = caseDetail();
    people = { '/service-manager/customers/customer-1': customer(), '/service-manager/technicians/tech-1': technician() };
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/cases/inbox') return envelope(rows, { page: 1, limit: 20, total: rows.length, totalPages: 1 });
      if (url === '/support/cases/case-1') return envelope(detail);
      if (url === '/support/cases/case-1/workbench') return envelope({
        caseId: 'case-1', workflowVersion: detail.workflowVersion, assignedManagerId: detail.assignedManagerId, ownerName: null, reason: 'x', canEscalate: false,
        nextAction: !detail.assignedManagerId ? 'CLAIM' : detail.assignedManagerId === 'sm-1' ? 'REVIEW' : 'READ_ONLY',
        verifiedStop: false, stopState: 'NONE', evidenceCount: 0, rebook: { state: 'NOT_APPLICABLE' },
      });
      if (url in people) return envelope(people[url]);
      throw httpError(404);
    });
  });

  it('FH-02: a case nobody has written on is a row with its label, subject, time, side, status and owner', async () => {
    const { wrapper } = await mountInbox();
    const row = wrapper.get(id('inbox-row-case-1-customer'));
    expect(row.get(id('inbox-row-new')).text()).toBe('Yêu cầu mới');
    expect(row.get(id('inbox-row-about')).text()).toBe('Tranh chấp báo giá');
    expect(row.get('time').attributes('datetime')).toBe('2026-12-25T02:00:00.000Z');
    expect(row.get(id('inbox-row-state')).text()).toBe('Khách → FixHome · Mở · Chưa có người nhận');
    expect(row.text()).not.toMatch(/quote_dispute|ORDER|open\b/);
  });

  it('FH-02: opening it shows the quotation, both the reason and the evidence, the order and who handles it; nothing is claimed or concluded', async () => {
    const { wrapper } = await mountInbox();
    await wrapper.get(id('inbox-row-case-1-customer')).trigger('click');
    await flushPromises();
    const brief = wrapper.get(id('inbox-brief'));
    for (const words of ['Tranh chấp báo giá', 'Giá linh kiện quá cao', 'BG-1', 'Tụ điện', 'Bị báo cáo', 'Đắt hơn nơi khác', 'Chưa có người nhận']) expect(brief.text()).toContain(words);
    expect(brief.get('a[href="/console/orders/order-1"]').text()).toBe('FH-3012');
    expect(brief.findAll(id('support-evidence-item'))).toHaveLength(1);
    expect(brief.find(id('quote-dispute-form')).exists()).toBe(false);
    expect(wrapper.get(id('inbox-claim')).text()).toBe('Nhận phụ trách');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('FH-02: once somebody has written, the content moves to "Chi tiết"', async () => {
    rows = [newRow({ isNew: false, lastMessage: { id: 'm1', preview: 'Chào anh', createdAt: '2026-12-25T03:00:00.000Z', senderRole: 'manager' } })];
    const { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    expect(wrapper.find(id('inbox-brief')).exists()).toBe(false);
    await wrapper.get(id('inbox-open-details')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('inbox-details')).text()).toContain('Giá linh kiện quá cao');
    expect(wrapper.get(id('inbox-details')).text()).toContain('Tụ điện');
  });

  it('FH-02: an older server row without the new fields still reads, without a made-up label', async () => {
    rows = [newRow({ openedAt: undefined, isNew: undefined, subject: undefined })];
    const page = await smConsoleApi.inbox();
    expect(page.data[0]).toMatchObject({ openedAt: null, isNew: false, lastMessage: null });
    const { wrapper } = await mountInbox();
    expect(wrapper.find(id('inbox-row-new')).exists()).toBe(false);
    expect(wrapper.get(id('inbox-row-about')).text()).toBe('Yêu cầu hỗ trợ');
  });

  it('FH-11: each side has its own filter, sent to the server, kept in the address and on the way back', async () => {
    const { wrapper, router } = await mountInbox();
    await wrapper.get(id('inbox-side-technician')).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.iside).toBe('technician');
    expect(apiClientMock.get.mock.calls.filter(([url]) => url === '/support/cases/inbox').at(-1)![1].params).toMatchObject({ channel: 'TECHNICIAN', page: 1 });
    expect(normalizeSupportQueueQuery({ tab: 'inbox', iside: 'technician' })).toEqual({ tab: 'inbox', iside: 'technician' });
    expect(normalizeSupportQueueQuery({ iside: 'x' })).toEqual({});
    await wrapper.get(id('inbox-side-technician')).trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.iside).toBeUndefined();
  });

  it('FH-11: the manager in charge of a disputed quotation is sent to the conclusion; another manager is named', async () => {
    detail = caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 1 });
    let { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    const step = wrapper.get(id('inbox-next-step'));
    expect(step.text()).toBe('Kết luận báo giá');
    expect(step.attributes('href')).toContain('#case-quote-dispute');
    wrapper.unmount();
    detail = caseDetail({ status: 'in_review', assignedManagerId: 'sm-2', workflowVersion: 1 });
    rows = [newRow({ isNew: false, caseStatus: 'in_review', assignment: { isMine: false, displayName: 'Trần Bình' } })];
    ({ wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer'));
    expect(wrapper.get(id('inbox-owner')).text()).toBe('Trần Bình phụ trách');
    expect(wrapper.get(id('inbox-row-state')).text()).toContain('Trần Bình phụ trách');
  });

  it('FH-05: the case and the person have their own buttons; the profile opens over the thread and closes with the account', async () => {
    const { wrapper, router } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=technician');
    expect(wrapper.get(id('inbox-case-file')).text()).toBe('Hồ sơ hỗ trợ');
    expect(wrapper.get(id('inbox-case-file')).attributes('href')).toMatch(/^\/console\/support\/case-1\?/);
    expect(wrapper.get(id('inbox-person-file')).text()).toBe('Hồ sơ thợ');
    await wrapper.get(id('inbox-person-file')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('technician-drawer')).text()).toContain('Thợ Minh');
    expect(wrapper.get('[data-stub="contact"]').attributes('data-channel')).toBe('technician');
    expect(router.currentRoute.value.query).toMatchObject({ icase: 'case-1', ichannel: 'technician' });
    signIn('sm-9');
    await nextTick();
    expect(wrapper.find(id('technician-drawer')).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Thợ Minh');
  });

  it('27/12: "Soạn đơn hộ khách" sits next to the customer chat, with the reason until the manager is in charge, then opens the form', async () => {
    const reload = vi.fn();
    const SlotStub = defineComponent({
      props: { channel: String, canManageDraft: Boolean }, emits: ['draft-manage'],
      setup: (props, { slots, expose, emit }) => {
        expose({ reloadThread: reload });
        return () => h('div', { 'data-stub': 'contact', 'data-manage': String(props.canManageDraft) }, [
          props.channel === 'customer' ? slots['customer-tools']?.() : null, h('button', { 'data-stub': 'card', onClick: () => emit('draft-manage') })]);
      },
    });
    const open = async () => {
      const router = makeRouter('/console/support', SupportInboxPanel);
      await router.push('/console/support?tab=inbox&icase=case-1&ichannel=customer');
      const wrapper = mount(SupportInboxPanel, { global: { plugins: [router], stubs: { SupportCaseContactPanel: SlotStub } }, attachTo: document.body });
      await flushPromises();
      return wrapper;
    };
    signIn('sm-1', [...PERMS, 'booking:read_all', 'booking:draft_assist']);
    let wrapper = await open();
    expect(wrapper.get(id('draft-assist-open')).attributes('disabled')).toBeDefined();
    expect(wrapper.get(id('draft-assist-reason')).text()).toContain('Nhận phụ trách');
    // The claim button is the one already in the header of the conversation.
    expect(wrapper.find(id('inbox-claim')).exists()).toBe(true);
    expect(wrapper.find(id('draft-assist-claim')).exists()).toBe(false);
    wrapper.unmount();

    // In charge, on a case about an order and not a booking request.
    detail = caseDetail({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 1 });
    people['/assisted-booking-drafts/context'] = { caseId: 'case-1', addresses: [], pendingVisitQuotaOk: true, customerSuspended: false };
    people['/assisted-booking-drafts'] = [];
    people['/services'] = [];
    wrapper = await open();
    expect(wrapper.get('[data-stub="contact"]').attributes('data-manage')).toBe('true');
    const drawer = () => document.querySelector<HTMLElement>(id('assisted-draft-drawer'));
    expect(drawer()).toBeNull();
    await wrapper.get(id('draft-assist-open')).trigger('click');
    await flushPromises();
    const opened = drawer()!;
    expect(opened.textContent).toContain('Nguyễn An');
    expect(opened.querySelector(id('assisted-draft-form'))).not.toBeNull();
    wrapper.getComponent({ name: 'AssistedDraftDrawer' }).vm.$emit('changed');
    expect(reload).toHaveBeenCalledTimes(1);
    opened.querySelector<HTMLElement>(id('assisted-draft-drawer-close'))!.click();
    await flushPromises();
    expect(opened.style.display).toBe('none');
    // The card in the chat opens the same form.
    await wrapper.get('[data-stub="card"]').trigger('click');
    await flushPromises();
    // The very same one: what was typed is still there.
    expect(drawer()).toBe(opened);
    expect(opened.style.display).not.toBe('none');
  });

  it('FH-05: a profile that cannot be read says why and offers a retry; an account without the grant sends no read', async () => {
    delete people['/service-manager/customers/customer-1'];
    let { wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer');
    await wrapper.get(id('inbox-person-file')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('profile-load-error')).text()).toContain('Không tìm thấy hồ sơ này');
    people['/service-manager/customers/customer-1'] = customer();
    await wrapper.get(`${id('profile-load-error')} button`).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('customer-drawer')).text()).toContain('Nguyễn An');
    wrapper.unmount();

    signIn('sm-2', ['support:read_all', 'support:resolve']);
    apiClientMock.get.mockClear();
    ({ wrapper } = await mountInbox('/console/support?tab=inbox&icase=case-1&ichannel=customer'));
    await wrapper.get(id('inbox-person-file')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('profile-load-error')).text()).toContain('user:read_all');
    expect(apiClientMock.get.mock.calls.some(([url]) => String(url).startsWith('/service-manager/'))).toBe(false);
  });
});

describe('FH-05: a link opens the exact person whatever the list shows', () => {
  it.each([
    ['customer', SmCustomerDirectoryPage, 'Nguyễn An'],
    ['technician', SmTechnicianDirectoryPage, 'Thợ Minh'],
  ] as const)('%s not in the current page or filter', async (kind, page, name) => {
    const empty = { items: [], total: 0, page: 1, pageSize: 20 };
    vi.spyOn(smDirectoryApi, 'listCustomers').mockResolvedValue(empty as never);
    vi.spyOn(smDirectoryApi, 'listTechnicians').mockResolvedValue(empty as never);
    const readCustomer = vi.spyOn(smDirectoryApi, 'getCustomer').mockResolvedValue(customer() as never);
    const readTechnician = vi.spyOn(smDirectoryApi, 'getTechnician').mockResolvedValue(technician() as never);
    vi.spyOn(smDirectoryApi, 'getTechnicianSchedule').mockRejectedValue(httpError(503));
    apiClientMock.get.mockRejectedValue(httpError(503));
    const person = kind === 'customer' ? 'customer-1' : 'tech-1';
    const router = makeRouter('/p', page);
    await router.push(`/p?q=khong-co&${kind}=${person}`);
    const wrapper = mount(page as never, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    expect((kind === 'customer' ? readCustomer : readTechnician).mock.calls[0][0]).toBe(person);
    expect(wrapper.get(id(`${kind}-drawer`)).text()).toContain(name);
    // The id leaves the address, so closing does not open it again.
    expect(router.currentRoute.value.query[kind]).toBeUndefined();
    await wrapper.get(`${id(`${kind}-drawer`)} button[aria-label="Đóng"]`).trigger('click');
    await flushPromises();
    expect(wrapper.find(id(`${kind}-drawer`)).exists()).toBe(false);
  });
});

it('FH-04: a general case is named by its topic', () => {
  const title = (over: Record<string, unknown>) => supportCaseTitle({ caseType: 'other', ...over } as never);
  expect(title({ scope: 'GENERAL', category: 'booking_help' })).toBe('Đặt dịch vụ');
  expect(title({ scope: 'GENERAL', category: 'other' })).toBe('Hỗ trợ chung');
  expect(title({ scope: 'HISTORICAL_APPEAL', category: null, caseType: 'cancellation_review' })).toBe('Khiếu nại sau hủy');
  expect(title({ caseType: 'quote_dispute' })).toBe('Tranh chấp báo giá');
});
