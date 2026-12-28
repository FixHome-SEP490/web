import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';
import FhConfirmDialog from '../src/components/FhConfirmDialog.vue';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAuthStore().setAuth('test-token', {
    id: 'sm-1', fullName: 'Test Manager', email: 'manager@example.test', status: 'ACTIVE',
    role: UserRole.SERVICE_MANAGER, permissions: ['support:read_all', 'support:resolve'],
  });
});

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { supportCasesApi, type SupportCaseDetail, type SupportWorkbench } from '../src/api/support-cases.api';
import { supportChatApi } from '../src/api/support-chat.api';
import { RESOLUTION_CODES } from '../src/pages/console/support-cases.utils';
import SupportDetailPage from '../src/pages/console/SupportDetailPage.vue';
import SupportQueuePage from '../src/pages/console/SupportQueuePage.vue';
import { supportQueueHref } from '../src/pages/console/support-cases.utils';

const envelope = (data: unknown, meta?: unknown, statusCode = 200) => ({
  data: { success: true, statusCode, message: 'OK', data, ...(meta ? { meta } : {}) },
});

const baseCase = (overrides: Record<string, unknown> = {}) => ({
  id: 'case-1',
  caseType: 'property_damage',
  status: 'open',
  bookingId: 'booking-1',
  serviceOrderId: 'order-1',
  customerId: 'customer-1',
  technicianId: 'tech-1',
  createdByUserId: 'customer-1',
  assignedManagerId: null,
  reason: 'Thợ làm vỡ gạch ốp tường khi khoan',
  description: null,
  resolutionCode: null,
  resolutionReason: null,
  evidenceRefs: null,
  resolvedAt: null,
  isUrgent: true,
  respondBy: '2026-09-29T08:30:00.000Z',
  holdCompletion: false,
  liableParty: null,
  amount: null,
  workflowVersion: 1,
  createdAt: '2026-09-29T08:00:00.000Z',
  updatedAt: '2026-09-29T08:00:00.000Z',
  ...overrides,
});

describe('supportCasesApi manager additions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the urgency, hold and recorded liability fields', async () => {
    apiClientMock.get.mockResolvedValueOnce(
      envelope(baseCase({ holdCompletion: true, liableParty: 'technician', amount: 150000 })),
    );
    const detail = await supportCasesApi.getCase('case-1');
    expect(detail).toMatchObject({ isUrgent: true, holdCompletion: true, liableParty: 'technician', amount: 150000 });
  });

  it('takes a case, toggles the hold and sorts the queue by priority', async () => {
    apiClientMock.post.mockResolvedValue(envelope(baseCase({ status: 'in_review' })));
    await supportCasesApi.startReview('case-1');
    await supportCasesApi.setHold('case-1', true, 0);
    expect(apiClientMock.post).toHaveBeenNthCalledWith(1, '/support/cases/case-1/review');
    expect(apiClientMock.post).toHaveBeenNthCalledWith(2, '/support/cases/case-1/hold', { hold: true, expectedVersion: 0 });
    await expect(supportCasesApi.setHold('case-1', false, -1)).rejects.toThrow('Invalid support case workflow version.');
    expect(apiClientMock.post).toHaveBeenCalledTimes(2);

    apiClientMock.get.mockResolvedValueOnce(envelope([baseCase()], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await supportCasesApi.listCases({ sort: 'priority' });
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases', { params: { sort: 'priority' } });
  });

  it('sends the liable party and amount and refuses an invalid amount', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(baseCase({ status: 'resolved' })));
    await supportCasesApi.resolveCase('case-1', {
      finalStatus: 'resolved',
      resolutionCode: 'warning_issued',
      reason: 'Đã nhắc nhở kỹ thuật viên và ghi nhận.',
      liableParty: 'technician',
      amount: 100000,
    });
    expect(apiClientMock.post).toHaveBeenCalledWith(
      '/support/cases/case-1/resolve',
      expect.objectContaining({ liableParty: 'technician', amount: 100000 }),
    );

    await expect(
      supportCasesApi.resolveCase('case-1', {
        finalStatus: 'resolved',
        resolutionCode: 'warning_issued',
        reason: 'Đã nhắc nhở kỹ thuật viên và ghi nhận.',
        amount: -1,
      }),
    ).rejects.toThrow('Invalid support case resolve payload.');
  });
});

/** A case this manager already took; the server only allows a decision from here. */
const claimedCase = (overrides: Record<string, unknown> = {}) => baseCase({
  status: 'in_review', assignedManagerId: 'sm-1', ...overrides,
});

/** Mirrors the Backend `advice()` order so a page test never relies on a state the server cannot return. */
function serverAdvice(row: SupportCaseDetail): SupportWorkbench {
  const nextAction = ['resolved', 'rejected'].includes(row.status) ? 'CLOSED'
    : row.resolutionCode === 'escalate_admin' ? 'ADMIN_REVIEW'
    : row.caseType === 'technician_delay' ? 'CONTACT_CUSTOMER'
    : row.status === 'open' && !row.assignedManagerId ? 'CLAIM'
    : row.status !== 'in_review' || row.assignedManagerId !== 'sm-1' ? 'READ_ONLY'
    : row.requestIntent === 'stop_or_replace' || row.caseType === 'technician_replacement' ? 'CHECK_REPLACEMENT' : 'REVIEW';
  return {
    caseId: row.id, workflowVersion: row.workflowVersion ?? 0, assignedManagerId: row.assignedManagerId ?? null,
    ownerName: null, customerName: null, technicianName: null, serviceName: null, scheduledAt: null,
    etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE', verifiedStop: false, nextAction,
    reason: 'Theo máy chủ.', canEscalate: ['REVIEW', 'CHECK_REPLACEMENT'].includes(nextAction),
    rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
  };
}

describe('SupportDetailPage for a complaint', () => {
  const mounted: Array<{ unmount: () => void }> = [];
  beforeEach(() => {
    vi.resetAllMocks();
    document.body.replaceChildren();
    // The case chat has its own reads; by default the case has no thread, so the page's own GET sequence stays intact.
    vi.spyOn(supportChatApi, 'channels').mockRejectedValue({ response: { status: 404, data: {} } });
  });
  afterEach(() => {
    for (const w of mounted.splice(0)) w.unmount();
    document.body.replaceChildren();
  });

  let adviceSpy: { mockRestore: () => void } | null = null;
  afterEach(() => { adviceSpy?.mockRestore(); adviceSpy = null; });
  const mountPage = async (data = baseCase(), { advise = !apiClientMock.get.getMockImplementation(), hash = '' } = {}) => {
    if (advise) adviceSpy = vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async row => serverAdvice(row));
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/console/support/:id', component: SupportDetailPage },
        { path: '/console/support', component: { template: '<div />' } },
        { path: '/console/orders/:id', component: { template: '<div />' } },
      ],
    });
    apiClientMock.get.mockResolvedValueOnce(envelope(data));
    await router.push(`/console/support/case-1${hash}`);
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] }, attachTo: document.body });
    mounted.push(wrapper);
    await router.isReady();
    await flushPromises();
    return wrapper;
  };
  const button = (wrapper: Awaited<ReturnType<typeof mountPage>>, label: string) => {
    const inWrapper = wrapper.findAll('button').find((b) => b.text() === label);
    if (inWrapper) return inWrapper;
    const inBody = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
    return inBody ? new DOMWrapper(inBody) : undefined;
  };

  const workbench = (changes: Record<string, unknown> = {}) => ({
    caseId: 'case-1', workflowVersion: 4, assignedManagerId: 'sm-1', ownerName: 'Quản lý A',
    customerName: 'Khách Minh', technicianName: 'Kỹ thuật viên Bình', evidenceCount: 1,
    serviceName: 'Sửa máy lạnh', scheduledAt: '2026-12-15T03:00:00Z',
    etaSeconds: 540, etaUpdatedAt: '2026-12-15T02:51:00Z',
    verifiedStop: true, stopState: 'STOPPED', nextAction: 'ESCALATE', canEscalate: true,
    reason: 'Đã ghi nhận dừng sửa tại chỗ.',
    rebook: { state: 'NOT_APPLICABLE', bookingId: null, visitGroupId: null, status: null },
    ...changes,
  });
  const incident = (changes: Record<string, unknown> = {}) => baseCase({
    caseType: 'technician_replacement', reasonClass: 'technician_skill_gap', reasonCode: 'skill_gap', responsibility: 'inconclusive', status: 'in_review',
    assignedManagerId: 'sm-1', workflowVersion: 4, holdCompletion: true, evidenceRefs: ['evidence-1'],
    ...changes,
  });
  const allowRead = () => useAuthStore().user!.permissions!.push('booking:read_all', 'order:read_related', 'user:read_all');

  it('N02: the responsibility conclusion is confirmed in plain words, without a technical term', async () => {
    const pending = claimedCase({ caseType: 'quality', reasonClass: 'technician_skill_gap', reasonCode: 'skill_gap', responsibility: 'pending', workflowVersion: 2 });
    apiClientMock.post.mockResolvedValueOnce(envelope({ ...pending, responsibility: 'inconclusive', workflowVersion: 3 }));
    const wrapper = await mountPage(pending);
    await wrapper.get('[data-testid="responsibility-decision"]').setValue('inconclusive');
    await wrapper.get('[data-testid="responsibility-reason"]').setValue('Chưa đủ ảnh trước và sau khi sửa để kết luận.');
    await wrapper.get('[data-testid="responsibility-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/responsibility', expect.objectContaining({ decision: 'inconclusive', workflowVersion: 2 }));
    expect(wrapper.text()).toContain('Đã ghi nhận kết luận trách nhiệm.');
    expect(wrapper.text()).not.toContain('Backend');
  });

  it('shows verified scope, actor, evidence and only versioned escalation after a recorded stop', async () => {
    allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench()));
    const wrapper = await mountPage(incident());
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/case-1/workbench');
    for (const label of ['Khách Minh', 'Kỹ thuật viên Bình', 'Quản lý A', 'Sửa máy lạnh', 'Lịch sử xử lý']) {
      expect(wrapper.text()).toContain(label);
    }
    expect(wrapper.find('[data-testid="replacement-panel"]').exists()).toBe(false);
    // After a recorded stop only the versioned escalation is offered: no ordinary result form and its selects.
    expect(wrapper.find('#case-resolve').exists()).toBe(false);
    expect(wrapper.find('#case-resolve select').exists()).toBe(false);
    expect(wrapper.find('a[href="/console/orders/order-1"]').exists()).toBe(true);
    const form = wrapper.get('[data-testid="escalate-incident"]');
    const reason = 'Chuyển quản trị viên kiểm tra biên nhận.';
    await form.get('textarea').setValue(reason);
    await form.trigger('submit');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409 } });
    wrapper.getComponent(FhConfirmDialog).vm.$emit('confirm');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/resolve', {
      finalStatus: 'resolved', resolutionCode: 'escalate_admin', expectedVersion: 4, reason, commandId: expect.any(String),
    });
    expect(wrapper.text()).toContain('Tải lại hồ sơ');
    await form.trigger('submit');
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it.each([{ workflowVersion: 3 }, { caseId: 'case-2' }, { assignedManagerId: 'other' }, { verifiedStop: false }])(
    'fails closed for stale workbench %j while keeping the original request', async (changes) => {
      allowRead();
      apiClientMock.get.mockImplementation(async () => envelope(workbench(changes)));
      const wrapper = await mountPage(incident());
      expect(wrapper.text()).toContain('Thợ làm vỡ gạch');
      expect(wrapper.text()).not.toContain('Khách Minh');
      expect(wrapper.find('[data-testid="workbench-retry"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="escalate-incident"]').exists()).toBe(false);
      expect(apiClientMock.post).not.toHaveBeenCalled();
    },
  );

  it('conceals identities, controls and advisory ETA when no order permissions or another owner', async () => {
    apiClientMock.get.mockImplementation(async () => envelope(workbench({ assignedManagerId: 'sm-2', nextAction: 'READ_ONLY' })));
    const wrapper = await mountPage(incident({ assignedManagerId: 'sm-2' }));
    expect(wrapper.text()).not.toMatch(/Khách Minh|Kỹ thuật viên Bình|Quản lý A|9 phút/);
    expect(wrapper.text()).toContain('Chỉ xem');
    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.find('a[href="/console/orders/order-1"]').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('discards the previous case workbench after navigation', async () => {
    allowRead();
    let finish!: (data: unknown) => void;
    apiClientMock.get.mockImplementation(async path => {
      if (path === '/support/cases/case-1/workbench') return new Promise(resolve => { finish = resolve; });
      if (path === '/support/cases/case-2') return envelope(baseCase({ id: 'case-2', reason: 'Yêu cầu thứ hai' }));
      return envelope(null);
    });
    const wrapper = await mountPage(incident());
    await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/case-2');
    await flushPromises();
    finish(envelope(workbench()));
    await flushPromises();
    expect(wrapper.text()).toContain('Yêu cầu thứ hai');
    expect(wrapper.text()).not.toContain('Khách Minh');
  });

  it.each([
    ['CONFIRMED', 'booking-2', 'group-1', 'submitted', true, 'group-1'],
    ['CONFIRMED', 'booking-2', null, 'matching', true, 'booking-2'],
    ['CONFIRMED', 'booking-2', null, 'matched', true, null],
    ['CONFIRMED', 'booking-2', null, 'matching', false, null],
    ['CONFIRMED', 'booking-1', null, 'matching', true, null],
    ['AWAITING_CUSTOMER', null, null, null, true, null],
    ['UNAVAILABLE', null, null, null, true, null],
  ] as const)('routes to the verified rebooking only: %s %s %s %s access=%s', async (state, bookingId, visitGroupId, status, access, unit) => {
    if (access) allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench({
      nextAction: 'TRACK_REBOOK', canEscalate: false, rebook: { state, bookingId, visitGroupId, status },
    })));
    const wrapper = await mountPage(incident({ status: 'resolved', resolutionCode: 'interrupted_for_rebook' }));
    const link = wrapper.find('a[href^="/console/matching"]');
    expect(link.exists()).toBe(!!unit);
    if (unit) expect(link.attributes('href')).toBe('/console/matching?unitId=' + unit);
    if (state === 'AWAITING_CUSTOMER') expect(wrapper.text()).toContain('Chờ khách xác nhận');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it.each([
    ['matched', 'so-new', true, true], ['matched', 'order-1', true, false],
    ['matched', null, true, false], ['matched', 'so-new', false, false], ['cancelled', 'so-new', true, false],
  ] as const)('links only a new matched child order when the server gives an authorized target %s / %s / %s', async (status, id, permitted, show) => {
    if (permitted) allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench({
      nextAction: 'TRACK_REBOOK', canEscalate: false,
      rebook: { state: 'CONFIRMED', bookingId: 'new-bk', visitGroupId: 'new-group', status, targetServiceOrderId: id },
    })));
    const wrapper = await mountPage(incident({ status: 'resolved', resolutionCode: 'interrupted_for_rebook' }));
    expect(wrapper.find('[data-testid="rebook-new-order"]').exists()).toBe(show);
    if (show) expect(wrapper.get('[data-testid="rebook-new-order"]').attributes('href')).toBe('/console/orders/so-new');
    expect(wrapper.find('a[href^="/console/matching"]').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('shows arrival advice from the server, never a decision control on a system delay', async () => {
    allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench({
      nextAction: 'CONTACT_CUSTOMER', reason: 'Xác nhận lựa chọn của khách.', canEscalate: false,
      stopState: 'NONE', verifiedStop: false,
    })));
    const wrapper = await mountPage(baseCase({ caseType: 'technician_delay', assignedManagerId: 'sm-1',
      workflowVersion: 4, serviceOrder: {
        id: 'order-1', code: 'SO-1', status: 'en_route', paymentStatus: 'unpaid', laborTotal: 0, partsTotal: 0, grandTotal: 0,
      } }));
    expect(wrapper.text()).toContain('Xác nhận lựa chọn của khách.');
    expect(wrapper.text()).toContain('9 phút');
    expect(wrapper.find('form').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('keeps the assigned manager responsibility review independent of an administrative referral', async () => {
    allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench({
      nextAction: 'ADMIN_REVIEW', canEscalate: false, reason: 'Hồ sơ đang được quản trị viên xem xét.',
    })));
    const wrapper = await mountPage(incident({ responsibility: 'pending_sm_review', resolutionCode: 'escalate_admin',
      resolutionExecutionKind: 'ESCALATED_ADMIN', needsManualAction: true, nextActor: 'admin' }));
    expect(wrapper.find('[data-testid="responsibility-form"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Trách nhiệm kỹ thuật viên vẫn cần đánh giá riêng');
    expect(wrapper.find('[data-testid="escalate-incident"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="replacement-panel"]').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('distinguishes claiming a case from requesting an interruption decision', async () => {
    allowRead();
    apiClientMock.get.mockImplementation(async path => path.endsWith('/workbench') ? envelope(workbench({
      assignedManagerId: null, nextAction: 'CLAIM', canEscalate: false, stopState: 'NONE', verifiedStop: false,
      reason: 'Nhận xử lý để phụ trách hồ sơ.',
    })) : envelope(null));
    const wrapper = await mountPage(incident({ status: 'open', assignedManagerId: null }));
    expect(wrapper.text()).toContain('Nhận xử lý để phụ trách hồ sơ.');
    expect(wrapper.find('[data-testid="replacement-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="escalate-incident"]').exists()).toBe(false);
    expect(button(wrapper, 'Nhận phụ trách')).toBeDefined();
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it.each([
    ['customer-1', 'Khách hàng'], ['tech-1', 'Kỹ thuật viên'], [null, 'Hệ thống'], ['staff-9', 'Nhân viên vận hành'],
  ] as const)('shows who opened the case (%s) from ids already in the payload', async (createdByUserId, label) => {
    apiClientMock.get.mockImplementation(async () => envelope(null));
    const wrapper = await mountPage(baseCase({ createdByUserId }));
    expect(wrapper.get('[data-testid="case-opener"]').text()).toContain(label);
    expect(apiClientMock.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/users/u), expect.anything());
  });

  it('re-reads rebook progress until the technician accepts, then links the new service order', async () => {
    allowRead();
    const progress = (status: string, targetServiceOrderId: string | null) => envelope(workbench({
      nextAction: 'TRACK_REBOOK', canEscalate: false,
      rebook: { state: 'CONFIRMED', bookingId: 'new-bk', visitGroupId: null, status, targetServiceOrderId },
    }));
    apiClientMock.get.mockImplementation(async () => progress('matching', null));
    const wrapper = await mountPage(incident({ status: 'resolved', resolutionCode: 'interrupted_for_rebook' }));
    expect(wrapper.get('a[href^="/console/matching"]').attributes('href')).toBe('/console/matching?unitId=new-bk');
    expect(wrapper.find('[data-testid="rebook-new-order"]').exists()).toBe(false);

    // Technician accepts the invitation elsewhere; returning to the tab refreshes the read-only progress.
    apiClientMock.get.mockImplementation(async () => progress('matched', 'so-new'));
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(wrapper.get('[data-testid="rebook-new-order"]').attributes('href')).toBe('/console/orders/so-new');
    expect(wrapper.text()).toContain('Xem đơn sửa chữa mới');
    expect(wrapper.find('a[href^="/console/matching"]').exists()).toBe(false);

    // The explicit control re-reads too, and a failed read fails closed rather than keeping stale links.
    apiClientMock.get.mockRejectedValueOnce(new Error('offline'));
    await wrapper.get('[data-testid="rebook-refresh"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="rebook-new-order"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="workbench-retry"]').exists()).toBe(true);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('tells a new booking apart from an accepted service order and shows which order the case is about', async () => {
    allowRead();
    const rebook = (status: string, targetServiceOrderId: string | null) => envelope(workbench({
      nextAction: 'TRACK_REBOOK', canEscalate: false,
      rebook: { state: 'CONFIRMED', bookingId: 'new-bk', visitGroupId: null, status, targetServiceOrderId },
    }));
    const order = { id: 'order-1', code: 'SO-1', status: 'cancelled', paymentStatus: 'unpaid', laborTotal: 0, partsTotal: 0, grandTotal: 0 };
    apiClientMock.get.mockImplementation(async () => rebook('matching', null));
    const waiting = await mountPage(incident({ status: 'resolved', resolutionCode: 'interrupted_for_rebook', serviceOrder: order }));
    expect(waiting.get('[data-testid="workbench-order-code"]').text()).toContain('SO-1');
    expect(waiting.get('[data-testid="rebook-note"]').text()).toContain('Chưa có đơn sửa chữa mới');
    expect(waiting.find('[data-testid="rebook-new-order"]').exists()).toBe(false);
    apiClientMock.get.mockImplementation(async () => rebook('matched', 'so-new'));
    const accepted = await mountPage(incident({ status: 'resolved', resolutionCode: 'interrupted_for_rebook', serviceOrder: order }));
    expect(accepted.get('[data-testid="rebook-note"]').text()).toContain('đơn sửa chữa mới đã được tạo');
    expect(accepted.get('[data-testid="rebook-new-order"]').attributes('href')).toBe('/console/orders/so-new');
  });

  it('does not poll a case that is not tracking a rebook', async () => {
    allowRead();
    apiClientMock.get.mockImplementation(async () => envelope(workbench()));
    await mountPage(incident());
    const calls = apiClientMock.get.mock.calls.length;
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(apiClientMock.get.mock.calls.length).toBe(calls);
  });

  const delayCase = (decision: string | null) => baseCase({
    caseType: 'technician_delay', technicianDelay: {
      noticedAt: '2026-12-15T03:00:00.000Z', delayMinutes: 60, reasonCode: 'repair_longer', decision,
    },
  });

  it('refreshes the customer response exactly once on focus + visibility and allows a manual refresh', async () => {
    const wrapper = await mountPage(delayCase(null));
    expect(wrapper.get('[data-testid="technician-delay"]').text()).toContain('Chưa trả lời');
    let finish!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases/case-1');
    expect(wrapper.get('[data-testid="delay-refresh"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="technician-delay"]').exists()).toBe(false);
    finish(envelope(delayCase('wait')));
    await flushPromises();
    expect(wrapper.get('[data-testid="technician-delay"]').text()).toContain('Đồng ý chờ');
    apiClientMock.get.mockResolvedValueOnce(envelope(delayCase('switch')));
    await wrapper.get('[data-testid="delay-refresh"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="technician-delay"]').text()).toContain('Muốn đổi kỹ thuật viên');
    expect(wrapper.find('form').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('discards an older delay response when moving to another case with a draft', async () => {
    const wrapper = await mountPage(delayCase(null));
    let finish!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await wrapper.get('[data-testid="delay-refresh"]').trigger('click');
    apiClientMock.get.mockResolvedValueOnce(envelope(claimedCase({ id: 'case-2' })));
    await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/case-2');
    await flushPromises();
    await wrapper.get('textarea').setValue('Nội dung của yêu cầu thứ hai.');
    finish(envelope(delayCase('cancel')));
    await flushPromises();
    expect(wrapper.find('[data-testid="technician-delay"]').exists()).toBe(false);
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Nội dung của yêu cầu thứ hai.');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('clears stale delay decisions on a failed refresh, then recovers by explicit retry', async () => {
    const wrapper = await mountPage(delayCase('wait'));
    apiClientMock.get.mockRejectedValueOnce(new Error('private failure'));
    await wrapper.get('[data-testid="delay-refresh"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Đồng ý chờ');
    expect(wrapper.text()).not.toContain('private failure');
    apiClientMock.get.mockResolvedValueOnce(envelope(delayCase('cancel')));
    wrapper.getComponent({ name: 'ConsoleLoadError' }).vm.$emit('retry');
    await flushPromises();
    expect(wrapper.get('[data-testid="technician-delay"]').text()).toContain('Huỷ đơn');
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('keeps a version zero decision and closes writing after 409 until a manager reloads', async () => {
    const wrapper = await mountPage(claimedCase({ workflowVersion: 0 }));
    await wrapper.findAll('select')[1].setValue('warning_issued');
    await wrapper.get('textarea').setValue('Đã kiểm tra bằng chứng và ghi nhận kết quả.');
    await wrapper.get('form').trigger('submit');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409 } });
    wrapper.getComponent(FhConfirmDialog).vm.$emit('confirm');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/resolve',
      expect.objectContaining({ expectedVersion: 0 }));
    expect(wrapper.get('[role="alert"]').text()).toContain('Tải lại hồ sơ');
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    wrapper.getComponent(FhConfirmDialog).vm.$emit('confirm');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    apiClientMock.get.mockResolvedValueOnce(envelope(claimedCase({ workflowVersion: 1, assignedManagerId: 'sm-2' })));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('form').exists()).toBe(false);
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it('keeps system technician_delay read-only even for a manager with resolve permission', async () => {
    const wrapper = await mountPage(baseCase({ caseType: 'technician_delay' }));
    expect(wrapper.text()).toContain('Kỹ thuật viên đến trễ');
    expect(wrapper.text()).toContain('Chỉ xem');
    expect(button(wrapper, 'Tiếp nhận')).toBeUndefined();
    expect(wrapper.find('form').exists()).toBe(false);
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each(['property_damage', 'cash_mismatch', 'parts_dispute', 'technician_replacement'])(
    'lets Admin read %s without any manager operation or replacement preflight', async (caseType) => {
      const auth = useAuthStore();
      auth.user!.role = UserRole.ADMIN;
      const wrapper = await mountPage(baseCase({ caseType, evidenceRefs: ['https://example.test/evidence.jpg'],
        ...(caseType === 'technician_replacement' ? {
          reasonClass: 'technician_skill_gap', reasonCode: 'skill_gap', responsibility: 'pending', workflowVersion: 0,
        } : {}),
      }));
      try {
        expect(wrapper.text()).toContain('Thợ làm vỡ gạch');
        expect(wrapper.text()).toContain('Chỉ xem');
        expect(wrapper.find('a[href="https://example.test/evidence.jpg"]').exists()).toBe(true);
        expect(wrapper.findAll('form, textarea, input, select')).toHaveLength(0);
        for (const label of ['Nhận phụ trách', 'Giữ đơn không tự hoàn tất', 'Kiểm tra lại hoàn tất đơn', 'Xem đối soát tiền mặt']) {
          expect(button(wrapper, label)).toBeUndefined();
        }
        expect(wrapper.find('[data-testid="replacement-panel"]').exists()).toBe(false);
        expect(wrapper.findComponent(FhConfirmDialog).exists()).toBe(false);
        expect(apiClientMock.get.mock.calls.map(([path]) => path)).toEqual(['/support/cases/case-1']);
        expect(apiClientMock.post).not.toHaveBeenCalled();
        expect(wrapper.text()).not.toContain('Thiếu phiên bản quy trình');
      } finally { wrapper.unmount(); }
    },
  );

  it('blocks a pending resolution callback if the role changes to Admin', async () => {
    const wrapper = await mountPage(claimedCase());
    await wrapper.findAll('select')[1].setValue('warning_issued');
    await wrapper.get('textarea').setValue('Đã kiểm tra bằng chứng và ghi nhận kết quả.');
    await wrapper.get('form').trigger('submit');
    const dialog = wrapper.getComponent(FhConfirmDialog);
    useAuthStore().user!.role = UserRole.ADMIN;
    dialog.vm.$emit('confirm');
    await flushPromises();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.find('form').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['quote_reasonable', 'Báo giá hợp lý'], ['quote_unreasonable', 'Báo giá không hợp lý'], ['quote_revision_requested', 'Yêu cầu gửi báo giá mới'],
    ['guarantee_released', 'Trả khoản đảm bảo cho khách'], ['guarantee_retained', 'Giữ lại khoản đảm bảo'],
  ])('names the closed quote or guarantee decision %s', async (resolutionCode, label) => {
    const wrapper = await mountPage(claimedCase({ status: 'resolved', resolutionCode }));
    expect(wrapper.findAll('dd').map((cell) => cell.text())).toContain(label);
    expect(wrapper.text()).not.toContain('Kết quả khác');
    // The server refuses these codes in the general resolve, so its picker is built without them.
    expect(RESOLUTION_CODES).not.toContain(resolutionCode);
  });

  describe('D02 Admin response', () => {
    const escalated = (changes: Record<string, unknown> = {}) => baseCase({ status: 'in_review', assignedManagerId: 'sm-1', workflowVersion: 6,
      resolutionCode: 'escalate_admin', resolutionExecutionKind: 'ESCALATED_ADMIN', needsManualAction: true, nextActor: 'admin', ...changes });
    const asAdmin = (permissions = ['support:read_all', 'support:admin_respond']) => {
      useAuthStore().user!.role = UserRole.ADMIN;
      useAuthStore().user!.permissions = permissions;
    };
    const answer = async (wrapper: Awaited<ReturnType<typeof mountPage>>) => {
      await wrapper.get('[data-testid="admin-conclusion-SUPPORT_MANAGER_PLAN"]').setValue(true);
      await wrapper.get('[data-testid="admin-response-note"]').setValue('Đồng ý với hướng xử lý, chốt theo đề xuất của SM.');
      await wrapper.get('[data-testid="admin-response-form"]').trigger('submit');
      await flushPromises();
      const confirm = Array.from(document.body.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Trả kết quả' && b.closest('[role="dialog"]'));
      confirm!.click();
      await flushPromises();
    };

    it('an Admin with support:admin_respond answers, then the case is read again', async () => {
      asAdmin();
      const wrapper = await mountPage(escalated());
      expect(wrapper.text()).toContain('Đồng ý hướng xử lý của quản lý');
      apiClientMock.post.mockImplementationOnce(async (_url: string, body: { commandId: string }) => ({ data: { success: true, statusCode: 201, message: 'OK',
        data: { receipt: { commandId: body.commandId, kind: 'ADMIN_RESPONDED', caseId: 'case-1', outcome: 'RESPONDED', caseVersion: 7,
          at: '2026-12-18T10:00:00.000Z', responseId: 'r-1' } }, meta: { replayed: false } } }));
      const reads = apiClientMock.get.mock.calls.length;
      apiClientMock.get.mockResolvedValueOnce(envelope(escalated({ resolutionCode: 'admin_responded', workflowVersion: 7, nextActor: 'service_manager',
        resolutionExecutionKind: 'NOT_RECORDED' })));
      await answer(wrapper);
      const [url, body] = apiClientMock.post.mock.calls[0];
      expect(url).toBe('/support/cases/case-1/admin-response');
      expect(body).toMatchObject({ expectedVersion: 6, conclusion: 'SUPPORT_MANAGER_PLAN', note: 'Đồng ý với hướng xử lý, chốt theo đề xuất của SM.' });
      expect(apiClientMock.get.mock.calls.length).toBeGreaterThan(reads);
      expect(wrapper.find('[data-testid="admin-response-form"]').exists()).toBe(false);
      expect(wrapper.text()).toContain('Đã trả kết quả cho quản lý dịch vụ');
    });

    it('UAT 27/12: the Admin sees who the case is about, the manager in charge and why it was escalated, not a blank page', async () => {
      asAdmin();
      const wrapper = await mountPage(escalated({
        requester: { userId: 'customer-1', role: 'customer', fullName: 'Nguyễn Văn Khách', status: 'locked', emailMasked: 'k***@example.test', phoneMasked: '090••••567' },
        assignedManager: { id: 'sm-1', fullName: 'Quản lý Một' },
        escalation: { state: 'WAITING_ADMIN', escalatedAt: '2026-12-27T08:00:00.000Z', escalatedBy: { id: 'sm-1', fullName: 'Quản lý Một' },
          reason: 'Khách xin đổi email vì mất quyền truy cập email cũ.', evidenceRefs: ['ev-1', 'ev-2'], adminResponse: null },
      }));
      const box = wrapper.get('[data-testid="admin-escalation-context"]');
      expect(box.get('[data-testid="escalation-requester"]').text()).toBe('Nguyễn Văn Khách · Khách hàng');
      expect(box.text()).toContain('k***@example.test · 090••••567');
      expect(box.text()).toContain('Tài khoản đang bị khóa');
      expect(box.get('[data-testid="escalation-manager"]').text()).toBe('Quản lý Một');
      expect(box.get('[data-testid="escalation-reason"]').text()).toBe('Khách xin đổi email vì mất quyền truy cập email cũ.');
      expect(box.text()).toContain('Đang chờ quản trị viên');
      expect(box.text()).toContain('2 chứng cứ nội bộ');
      // The header no longer says "Quản lý khác" for the admin: it names the manager.
      expect(wrapper.text()).toContain('Người xử lý: Quản lý Một');
      await box.get('[data-testid="escalation-open-profile"]').trigger('click');
      await flushPromises();
      expect(wrapper.findComponent({ name: 'CustomerProfileDrawer' }).exists()).toBe(true);
      wrapper.unmount();
      // Without the person's details (no user:read_all) the line still says something.
      const bare = await mountPage(escalated({ requester: { userId: 'customer-1', role: 'customer', fullName: null, status: null, emailMasked: null, phoneMasked: null },
        escalation: { state: 'ANSWERED', escalatedAt: '2026-12-27T08:00:00.000Z', escalatedBy: null, reason: null, evidenceRefs: [],
          adminResponse: { conclusion: 'NEED_MORE_INFO', note: 'Cần ảnh giấy tờ để đối chiếu.', respondedAt: '2026-12-27T09:00:00.000Z', adminName: 'Admin' } } }));
      const plain = bare.get('[data-testid="admin-escalation-context"]');
      expect(plain.get('[data-testid="escalation-requester"]').text()).toBe('Chưa đủ quyền xem tên · Khách hàng');
      expect(plain.get('[data-testid="escalation-reason"]').text()).toBe('Quản lý không ghi lý do chuyển.');
      expect(plain.text()).toContain('Cần thêm thông tin: Cần ảnh giấy tờ để đối chiếu.');
      bare.unmount();
    });

    it('V3 A03 (S07): an Admin with the answer panel open is never labelled "Chỉ xem"; a plain Admin view still is', async () => {
      asAdmin();
      const answering = await mountPage(escalated());
      expect(answering.find('[data-testid="admin-response-form"]').exists()).toBe(true);
      expect(answering.get('[data-testid="admin-role-note"]').text()).toContain('Trả kết quả cho quản lý');
      expect(answering.text()).not.toContain('Chỉ xem');
      answering.unmount();
      const reading = await mountPage(escalated({ status: 'resolved' }));
      expect(reading.get('[data-testid="admin-role-note"]').text()).toContain('Chỉ xem');
      reading.unmount();
    });

    it('no form for a manager without support:admin_respond, nor when the case is not escalated', async () => {
      // The web's hasPermission grants every permission to the ADMIN role; the server checks the real grant (403).
      expect((await mountPage(escalated())).find('[data-testid="admin-response-form"]').exists()).toBe(false);
      asAdmin();
      expect((await mountPage(escalated({ resolutionCode: 'admin_responded' }))).find('[data-testid="admin-response-form"]').exists()).toBe(false);
      expect((await mountPage(escalated({ status: 'resolved' }))).find('[data-testid="admin-response-form"]').exists()).toBe(false);
    });

    it('403 from the server: says the account has no right to answer', async () => {
      asAdmin();
      const wrapper = await mountPage(escalated());
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 403, data: { error: { code: 'FORBIDDEN' } } } });
      await answer(wrapper);
      expect(wrapper.get('[data-testid="admin-response-error"]').text()).toContain('không có quyền');
    });

    it.each(['SUPPORT_CASE_VERSION_CHANGED', 'SUPPORT_ACTION_UNAVAILABLE'])('409 %s: notice and a fresh read, no second send', async code => {
      asAdmin();
      const wrapper = await mountPage(escalated());
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code } } } });
      apiClientMock.get.mockResolvedValueOnce(envelope(escalated({ resolutionCode: 'admin_responded', workflowVersion: 7 })));
      await answer(wrapper);
      expect(wrapper.get('[data-testid="case-conflict-notice"]').text()).toContain('Hồ sơ vừa được cập nhật');
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    });

    it('409 SUPPORT_COMMAND_REUSED asks to change the content', async () => {
      asAdmin();
      const wrapper = await mountPage(escalated());
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_COMMAND_REUSED' } } } });
      await answer(wrapper);
      expect(wrapper.get('[data-testid="admin-response-error"]').text()).toContain('Sửa nội dung');
    });

    it('the manager sees the answer and closes with the fitting command', async () => {
      adviceSpy = vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async row => ({ ...serverAdvice(row),
        nextAction: 'ADMIN_RESPONDED', canEscalate: true,
        adminResponse: { conclusion: 'REJECT_REQUEST', note: 'Không đủ căn cứ, từ chối yêu cầu.', respondedAt: '2026-12-18T10:00:00.000Z', adminName: 'Admin B' } }));
      const wrapper = await mountPage(claimedCase({ resolutionCode: 'admin_responded' }), { advise: false });
      const block = wrapper.get('[data-testid="admin-response"]');
      expect(block.text()).toContain('Admin đã trả kết quả: Từ chối yêu cầu');
      expect(block.text()).toContain('Không đủ căn cứ, từ chối yêu cầu.');
      expect(block.text()).toContain('Admin B');
      expect(wrapper.find('[data-testid="next-step-resolve"]').exists()).toBe(true);
    });
  });

  it('does not offer manager operations without support resolve permission', async () => {
    useAuthStore().user!.permissions = ['support:read_all'];
    const wrapper = await mountPage();
    try {
      expect(wrapper.text()).toContain('Thợ làm vỡ gạch');
      expect(wrapper.find('form').exists()).toBe(false);
      expect(button(wrapper, 'Nhận phụ trách')).toBeUndefined();
      expect(button(wrapper, 'Giữ đơn không tự hoàn tất')).toBeUndefined();
      expect(apiClientMock.post).not.toHaveBeenCalled();
    } finally { wrapper.unmount(); }
  });

  it('clears case data if the server denies an Admin detail read', async () => {
    useAuthStore().user!.role = UserRole.ADMIN;
    const wrapper = await mountPage();
    try {
      apiClientMock.get.mockRejectedValueOnce({ response: { status: 403, data: { message: 'Private server detail' } } });
      await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/forbidden-case');
      await flushPromises();
      expect(wrapper.text()).toContain('Chưa tải được');
      expect(wrapper.text()).not.toContain('Thợ làm vỡ gạch');
      expect(wrapper.text()).not.toContain('Private server detail');
      expect(wrapper.find('form').exists()).toBe(false);
    } finally { wrapper.unmount(); }
  });

  it('does not claim resolution success when the server rejects it', async () => {
    const wrapper = await mountPage(claimedCase());
    await wrapper.findAll('select')[1].setValue('warning_issued');
    await wrapper.get('textarea').setValue('Đã kiểm tra bằng chứng và ghi nhận kết quả.');
    await wrapper.get('form').trigger('submit');
    apiClientMock.post.mockRejectedValueOnce(new Error('Forbidden'));
    wrapper.getComponent(FhConfirmDialog).vm.$emit('confirm');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Đã lưu kết quả xử lý.');
    expect(wrapper.get('[role="alert"]').text()).toContain('Chưa lưu được');
    wrapper.unmount();
  });

  it('drops a pending resolution when navigating to another case', async () => {
    const wrapper = await mountPage(claimedCase());
    await wrapper.findAll('select')[1].setValue('warning_issued');
    await wrapper.get('textarea').setValue('Kết quả chỉ dành cho yêu cầu hỗ trợ đầu tiên.');
    await wrapper.get('form').trigger('submit');
    const dialog = wrapper.getComponent(FhConfirmDialog);
    apiClientMock.get.mockResolvedValueOnce(envelope(claimedCase({ id: 'case-2', reason: 'Yêu cầu hỗ trợ khác' })));
    await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/case-2');
    await flushPromises();
    dialog.vm.$emit('confirm');
    await flushPromises();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.getComponent(FhConfirmDialog).props('open')).toBe(false);
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  it('ignores a late detail response from a previously selected case', async () => {
    const wrapper = await mountPage();
    let resolveOld!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    const router = wrapper.getComponent(SupportDetailPage).vm.$router;
    await router.push('/console/support/case-2');
    await flushPromises();
    apiClientMock.get.mockResolvedValueOnce(envelope(baseCase({ id: 'case-3', reason: 'Nội dung hồ sơ hiện tại' })));
    await router.push('/console/support/case-3');
    await flushPromises();
    resolveOld(envelope(baseCase({ id: 'case-2', reason: 'Nội dung hồ sơ cũ' })));
    await flushPromises();
    expect(wrapper.text()).toContain('Nội dung hồ sơ hiện tại');
    expect(wrapper.text()).not.toContain('Nội dung hồ sơ cũ');
    wrapper.unmount();
  });

  it('does not apply a late claim result or success message to another case', async () => {
    const wrapper = await mountPage();
    let resolveClaim!: (value: unknown) => void;
    apiClientMock.post.mockImplementationOnce(() => new Promise(resolve => { resolveClaim = resolve; }));
    await button(wrapper, 'Nhận phụ trách')!.trigger('click');
    apiClientMock.get.mockResolvedValueOnce(envelope(baseCase({ id: 'case-2', reason: 'Hồ sơ đang xem' })));
    await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/case-2');
    await flushPromises();
    resolveClaim(envelope(baseCase({ status: 'in_review', reason: 'Hồ sơ đã rời đi' })));
    await flushPromises();
    try {
      expect(wrapper.text()).toContain('Hồ sơ đang xem');
      expect(wrapper.text()).not.toContain('Hồ sơ đã rời đi');
      expect(wrapper.text()).not.toContain('Bạn đã nhận xử lý yêu cầu này.');
    } finally { wrapper.unmount(); }
  });

  it('offers "Nhắn khách hàng" only when the case has a thread to open', async () => {
    const channels = vi.spyOn(supportChatApi, 'channels');
    vi.spyOn(supportChatApi, 'messages').mockResolvedValue({ data: [], nextBefore: null });
    // A technician delay case has no thread (404): no primary button, like ADMIN_REVIEW.
    channels.mockRejectedValue({ response: { status: 404, data: {} } });
    const hidden = await mountPage(claimedCase({ caseType: 'technician_delay' }));
    expect(hidden.find('[data-testid="next-step"]').exists()).toBe(true);
    expect(hidden.find('[data-testid="next-step-contact"]').exists()).toBe(false);
    expect(hidden.find('[data-testid="case-contact-panel"]').exists()).toBe(false);
    hidden.unmount();
    adviceSpy?.mockRestore();

    channels.mockResolvedValue([{ caseId: 'case-1', channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null,
      unreadCount: 0, lastMessage: null, lastReadAt: null, counterpartLastReadAt: null }]);
    adviceSpy = vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async row => ({ ...serverAdvice(row), nextAction: 'CONTACT_CUSTOMER' }));
    const shown = await mountPage(claimedCase(), { advise: false });
    expect(shown.find('[data-testid="next-step-contact"]').exists()).toBe(true);
    channels.mockRestore();
  });

  it('shows urgency, the overdue response time and the intervention tools', async () => {
    const wrapper = await mountPage();
    const text = wrapper.text();
    expect(text).toContain('Cần xử lý ngay');
    expect(text).toContain('Quá hạn phản hồi');
    expect(text).toContain('Nhận phụ trách');
    expect(text).not.toContain('Giữ đơn không tự hoàn tất');
    wrapper.unmount();
    const claimed = await mountPage(claimedCase());
    await claimed.get('button[aria-haspopup="menu"]').trigger('click');
    expect(document.body.textContent).toContain('Giữ đơn không tự hoàn tất');
    claimed.unmount();
  });

  it('C06: links the closed parent and its follow-ups by case code, keeping the queue', async () => {
    const parent = '11111111-1111-4111-8111-111111111111';
    const later = '33333333-3333-4333-8333-333333333333';
    const wrapper = await mountPage(baseCase({ parentCaseId: parent, followUpCaseIds: [later, 'not an id'] }));
    const links = wrapper.get('[data-testid="case-follow-up-links"]');
    expect(links.get('[data-testid="case-parent-link"]').text()).toBe('#11111111');
    expect(links.get('[data-testid="case-parent-link"]').attributes('href')).toBe(`/console/support/${parent}`);
    const follow = links.findAll('[data-testid="case-follow-up-link"]');
    expect(follow.map(link => link.text())).toEqual(['#33333333']);
  });

  it('C06: no links without a parent or follow-ups', async () => {
    const wrapper = await mountPage(baseCase());
    expect(wrapper.find('[data-testid="case-follow-up-links"]').exists()).toBe(false);
  });

  it('A05: a 409 turns writing off, reads the case again by itself and never sends the command again', async () => {
    const wrapper = await mountPage(claimedCase({ workflowVersion: 0 }));
    let finishRead: (value: unknown) => void = () => undefined;
    apiClientMock.get.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409 } });
    await button(wrapper, 'Giữ đơn không tự hoàn tất')!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/hold', { hold: true, expectedVersion: 0 });
    expect(wrapper.get('[data-testid="case-conflict-notice"]').text()).toBe('Hồ sơ vừa được cập nhật. Xem lại trước khi tiếp tục.');
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/cases/case-1');
    // While the fresh copy is on its way the case stays visible and the command stays locked.
    expect(wrapper.text()).toContain('Thợ làm vỡ gạch');
    expect(button(wrapper, 'Giữ đơn không tự hoàn tất')!.attributes('disabled')).toBeDefined();
    await button(wrapper, 'Giữ đơn không tự hoàn tất')!.trigger('click');
    finishRead(envelope(claimedCase({ holdCompletion: true, workflowVersion: 2 })));
    await flushPromises();
    expect(wrapper.text()).toContain('Đang giữ đơn');
    expect(wrapper.get('[data-testid="case-conflict-notice"]').exists()).toBe(true);
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it('locks the hold command on conflict and waits for a fresh read', async () => {
    const wrapper = await mountPage(claimedCase({ workflowVersion: 0 }));
    await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409 } });
    await button(wrapper, 'Giữ đơn không tự hoàn tất')!.trigger('click');
    await flushPromises();
    expect(button(wrapper, 'Giữ đơn không tự hoàn tất')!.attributes('disabled')).toBeDefined();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/hold', { hold: true, expectedVersion: 0 });
    await button(wrapper, 'Giữ đơn không tự hoàn tất')!.trigger('click');
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    apiClientMock.get.mockResolvedValueOnce(envelope(claimedCase({ holdCompletion: true, workflowVersion: 2 })));
    await wrapper.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Đang giữ đơn');
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it('takes the case and toggles the hold through the Backend', async () => {
    const wrapper = await mountPage();
    apiClientMock.post.mockResolvedValueOnce(envelope(baseCase({ status: 'in_review', assignedManagerId: 'sm-1' })));
    await button(wrapper, 'Nhận phụ trách')!.trigger('click');
    await flushPromises();
    // V4 B3: the claim carries the workflow version last read.
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/review', { expectedVersion: 1 });
    expect(wrapper.text()).toContain('Bạn đã nhận xử lý yêu cầu này');
    expect(button(wrapper, 'Nhận phụ trách')).toBeUndefined();

    await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    apiClientMock.post.mockResolvedValueOnce(envelope(claimedCase({ holdCompletion: true })));
    await button(wrapper, 'Giữ đơn không tự hoàn tất')!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/case-1/hold', { hold: true, expectedVersion: 1 });
    expect(document.body.textContent).toContain('Bỏ giữ hoàn tất đơn');
    expect(button(wrapper, 'Kiểm tra lại hoàn tất đơn')).toBeUndefined();
    wrapper.unmount();
  });

  it('offers no write while the workbench is missing, and a dropped read keeps the draft', async () => {
    const read = vi.spyOn(supportCasesApi, 'getWorkbench').mockRejectedValueOnce(new Error('offline'));
    const wrapper = await mountPage(claimedCase(), { advise: false });
    expect(wrapper.find('form').exists()).toBe(false);
    expect(button(wrapper, 'Giữ đơn không tự hoàn tất')).toBeUndefined();
    read.mockImplementation(async row => serverAdvice(row));
    await wrapper.get('[data-testid="workbench-retry"]').trigger('click');
    await flushPromises();
    await wrapper.get('textarea').setValue('Bản nháp đang nhập dở của quản lý.');
    expect(apiClientMock.get).toHaveBeenCalledTimes(1);
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Bản nháp đang nhập dở của quản lý.');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it('shows what the technician reported about a delay without treating it as a new order', async () => {
    const wrapper = await mountPage(baseCase({ caseType: 'technician_delay', technicianDelay: {
      reasonCode: 'repair_longer', delayMinutes: 60, noticedAt: '2026-12-15T03:00:00.000Z', decision: 'wait',
      currentOrderId: 'order-busy', currentOrderCode: 'FH-BUSY',
    } }));
    const delay = wrapper.get('[data-testid="technician-delay"]').text();
    for (const text of ['60 phút', 'Sửa lâu hơn dự kiến', 'Đồng ý chờ', 'Đơn kỹ thuật viên đang làm dở', 'FH-BUSY']) expect(delay).toContain(text);
    expect(wrapper.html()).not.toContain('/console/orders/order-busy');
  });

  it('asks the Backend to re-check completion after a release', async () => {
    const wrapper = await mountPage(claimedCase());
    await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    apiClientMock.post.mockResolvedValueOnce(envelope({ completed: false, status: 'under_repair' }));
    await button(wrapper, 'Kiểm tra lại hoàn tất đơn')!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/service-orders/order-1/retry-completion');
    expect(wrapper.text()).toContain('chưa đủ điều kiện hoàn tất');
    wrapper.unmount();
  });

  it('keeps the current case write locked when the previous case completion check settles', async () => {
    const wrapper = await mountPage(claimedCase());
    let finishOld!: (value: unknown) => void;
    let finishCurrent!: (value: unknown) => void;
    apiClientMock.post.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    await button(wrapper, 'Kiểm tra lại hoàn tất đơn')!.trigger('click');
    apiClientMock.get.mockResolvedValueOnce(envelope(claimedCase({ id: 'case-2', serviceOrderId: 'order-2' })));
    await wrapper.getComponent(SupportDetailPage).vm.$router.push('/console/support/case-2');
    await flushPromises();
    apiClientMock.post.mockImplementationOnce(() => new Promise(resolve => { finishCurrent = resolve; }));
    const hold = () => button(wrapper, 'Giữ đơn không tự hoàn tất')!;
    if (!hold()) await wrapper.get('button[aria-haspopup="menu"]').trigger('click');
    await hold().trigger('click');
    expect(apiClientMock.post).toHaveBeenCalledTimes(2);

    finishOld(envelope({ completed: true, status: 'completed' }));
    await flushPromises();
    expect(hold().attributes('disabled')).toBeDefined();
    expect(wrapper.text()).not.toContain('Đơn đã được hoàn tất.');
    finishCurrent(envelope(claimedCase({ id: 'case-2', serviceOrderId: 'order-2', holdCompletion: true })));
    await flushPromises();
  });

  it.each([
    ['quoteDispute', { quotationId: 'q1', quotationNo: 'BG-1', orderClosed: false, items: [], guarantee: null, allowedDecisions: ['REASONABLE', 'UNREASONABLE'] }],
    ['guaranteeReview', { guarantee: { id: 'g1', status: 'REVIEW_PENDING', amountVnd: 50000 }, allowedDecisions: ['RELEASE', 'RETAIN'] }],
  ])('PO 24/12: an open %s is the next step, not the form it locks', async (block, value) => {
    const wrapper = await mountPage(claimedCase({ [block]: value }));
    expect(wrapper.find('[data-testid="next-step-resolve"]').exists()).toBe(false);
    const next = wrapper.get('[data-testid="next-step-decision"]');
    expect(next.attributes('href')).toBe('#case-quote-dispute');
    expect(wrapper.find('#case-quote-dispute').exists()).toBe(true);
    // The reason the form is locked is read before the fields.
    const form = wrapper.get('#case-resolve form').element;
    expect(form.firstElementChild?.getAttribute('data-testid')).toBe('resolve-decision-hint');
  });

  it.each([[['REASONABLE'], 'case-quote-dispute'], [[], 'case-resolve']])('the inbox link to the result form lands on the part to act on (%j)', async (allowedDecisions, part) => {
    await mountPage(claimedCase({ quoteDispute: { quotationId: 'q1', quotationNo: 'BG-1', orderClosed: false, items: [], guarantee: null, allowedDecisions } }), { hash: '#case-resolve' });
    expect(document.activeElement?.id).toBe(part);
  });

  it('once concluded, the next step is the result again', async () => {
    const wrapper = await mountPage(claimedCase({ quoteDispute: { quotationId: 'q1', quotationNo: 'BG-1', orderClosed: false, items: [], guarantee: null, allowedDecisions: [] } }));
    expect(wrapper.find('[data-testid="next-step-decision"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="next-step-resolve"]').attributes('href')).toBe('#case-resolve');
  });

  it('D01: a safety pause blocks closing the case and points to the release first', async () => {
    adviceSpy = vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async row => ({ ...serverAdvice(row),
      safetyPause: { id: 'pause-1', pausedAt: '2026-12-18T10:00:00.000Z', reason: 'Kiểm tra an toàn điện', pausedByName: 'Quản lý A' },
      canSafetyPause: false, canReleaseSafetyPause: true }));
    const wrapper = await mountPage(claimedCase(), { advise: false });
    expect(wrapper.get('[data-testid="safety-pause-active"]').text()).toContain('Kiểm tra an toàn điện');
    expect(wrapper.get('[data-testid="resolve-safety-pause-hint"]').text()).toBe('Gỡ tạm dừng trước khi đóng ca.');
    await wrapper.get('#case-resolve form').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(Array.from(document.body.querySelectorAll('button')).some(b => b.textContent?.includes('Gửi kết quả'))).toBe(false);
  });

  it('resolves with a standard outcome, the liable party and the amount', async () => {
    const wrapper = await mountPage(claimedCase());
    const options = wrapper.findAll('select option').map((o) => o.text());
    expect(options).toContain('Cảnh cáo');
    expect(options).toContain('Ghi nhận hoàn tiền');

    const selects = wrapper.findAll('select');
    await selects[1].setValue('warning_issued');
    await selects[2].setValue('technician');
    await wrapper.get('input[type="number"]').setValue('150000');
    await wrapper.get('textarea').setValue('Đã nhắc nhở kỹ thuật viên và ghi nhận vào hồ sơ.');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    apiClientMock.post.mockResolvedValueOnce(envelope(baseCase({ status: 'resolved', resolutionCode: 'warning_issued' })));
    const confirm = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('Gửi kết quả'));
    expect(confirm).toBeDefined();
    confirm!.click();
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/resolve', {
      finalStatus: 'resolved',
      expectedVersion: 1,
      resolutionCode: 'warning_issued',
      reason: 'Đã nhắc nhở kỹ thuật viên và ghi nhận vào hồ sơ.',
      liableParty: 'technician',
      amount: 150000,
    });
    wrapper.unmount();
  });

  it('T12 records decisions separately and escalates with an exact versioned retry while preserving hold', async () => {
    const recorded = await mountPage(baseCase({ status: 'resolved', resolutionCode: 'refund_recorded',
      resolutionExecutionKind: 'DECISION_RECORDED', needsManualAction: true, nextActor: 'service_manager' }));
    expect(recorded.text()).toContain('Chỉ ghi nhận kết luận');
    expect(recorded.text()).toContain('chưa thực hiện thao tác nghiệp vụ');
    recorded.unmount();
    const wrapper = await mountPage(claimedCase({ workflowVersion: 4, holdCompletion: true,
      resolutionExecutionKind: 'NOT_RECORDED', needsManualAction: false, nextActor: null }));
    await wrapper.findAll('select')[1].setValue('escalate_admin');
    await wrapper.get('textarea').setValue('Cần quản trị viên xem xét chứng cứ.');
    await wrapper.get('form').trigger('submit'); await flushPromises();
    expect(document.body.textContent).toContain('vẫn đang rà soát');
    apiClientMock.post.mockRejectedValueOnce(new Error('network'));
    Array.from(document.body.querySelectorAll('button')).find(b => b.textContent?.includes('Gửi kết quả'))!.click();
    await flushPromises();
    const sent = apiClientMock.post.mock.calls.at(-1)![1];
    expect(sent).toEqual({ finalStatus: 'resolved', resolutionCode: 'escalate_admin', reason: 'Cần quản trị viên xem xét chứng cứ.',
      commandId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i), expectedVersion: 4 });
    await wrapper.get('form').trigger('submit'); await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(envelope(claimedCase({ workflowVersion: 5, holdCompletion: true,
      resolutionCode: 'escalate_admin', resolutionExecutionKind: 'ESCALATED_ADMIN', needsManualAction: true, nextActor: 'admin' })));
    Array.from(document.body.querySelectorAll('button')).find(b => b.textContent?.includes('Gửi kết quả'))!.click();
    await flushPromises();
    expect(apiClientMock.post.mock.calls.at(-1)![1]).toEqual(sent);
    expect(wrapper.text()).toContain('Đang rà soát');
    expect(wrapper.text()).toContain('Đang giữ đơn');
    expect(wrapper.text()).toContain('Quản trị viên xem xét');
    expect(wrapper.text()).not.toContain('Đã giải quyếtChuyển');
    wrapper.unmount();
  });

  it('settles a cash case with the exact code the backend acts on', async () => {
    const wrapper = await mountPage(claimedCase({ caseType: 'cash_mismatch', isUrgent: false, respondBy: null }));
    expect(wrapper.find('input[type="text"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Bên chịu trách nhiệm');
    const selects = wrapper.findAll('select');
    expect(selects[1].findAll('option').map((o) => o.text())).toContain('Xác nhận khách đã trả đủ tiền mặt theo hoá đơn');
    await selects[1].setValue('CASH_SETTLEMENT_CONFIRMED_BY_MANAGER');
    expect(wrapper.text()).toContain('phí nền tảng trừ vào ví kỹ thuật viên');
    await wrapper.get('textarea').setValue('Đã gọi khách, khách xác nhận trả đủ tiền mặt.');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    apiClientMock.post.mockResolvedValueOnce(envelope(baseCase({ caseType: 'cash_mismatch', status: 'resolved' })));
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('Gửi kết quả'))!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/resolve', {
      finalStatus: 'resolved',
      expectedVersion: 1,
      resolutionCode: 'CASH_SETTLEMENT_CONFIRMED_BY_MANAGER',
      reason: 'Đã gọi khách, khách xác nhận trả đủ tiền mặt.',
    });
    wrapper.unmount();
  });

  it('requires a fresh case read before another responsibility decision after 409', async () => {
    const typed = claimedCase({
      caseType: 'technician_replacement', reasonClass: 'technician_skill_gap', reasonCode: 'skill_gap',
      responsibility: 'pending', workflowVersion: 0,
    });
    const wrapper = await mountPage(typed);
    try {
      const form = () => wrapper.get('[data-testid="responsibility-form"]');
      const fill = async () => {
        await wrapper.get('[data-testid="responsibility-decision"]').setValue('technician_fault');
        await wrapper.get('[data-testid="responsibility-reason"]').setValue('Ảnh kiểm tra cho thấy thao tác sai quy trình.');
      };
      await fill();
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 409 } });
      await form().trigger('submit');
      await flushPromises();
      expect(wrapper.get('[data-testid="case-conflict-notice"]').text()).toContain('Hồ sơ vừa được cập nhật. Xem lại trước khi tiếp tục');
      await form().trigger('submit');
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);

      apiClientMock.get.mockResolvedValueOnce(envelope({ ...typed, workflowVersion: 1 }));
      await wrapper.get('[data-testid="responsibility-reload"]').trigger('click');
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);
      await fill();
      apiClientMock.post.mockResolvedValueOnce(envelope({ ...typed, workflowVersion: 2, responsibility: 'technician_fault' }));
      await form().trigger('submit');
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenCalledTimes(2);
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/case-1/responsibility', expect.objectContaining({ workflowVersion: 1 }));
    } finally { wrapper.unmount(); }
  });

  it('shows the typed technician report and posts a versioned manager responsibility decision', async () => {
    const typedCase = claimedCase({
      caseType: 'technician_replacement',
      reason: 'Thao tác khoan sai quy trình làm hỏng dây cấp nguồn.',
      reasonClass: 'technician_skill_gap',
      reasonCode: 'skill_gap',
      responsibility: 'pending',
      responsibilityCommandId: null,
      responsibilityActorId: null,
      responsibilityReason: null,
      responsibilityEvidenceRefs: null,
      responsibilityDecidedAt: null,
      workflowVersion: 0,
      evidenceRefs: ['media-1'],
    });
    const resolvedCase = baseCase({
      ...typedCase,
      status: 'resolved',
      responsibility: 'technician_fault',
      workflowVersion: 2,
    });
    apiClientMock.get.mockImplementation(async (path: string) => {
      if (path === '/support/cases/case-1/replacement-options') return envelope({
        caseId: 'case-1', caseStatus: 'in_review', caseVersion: 1, serviceOrderId: 'order-1', visitGroupId: null,
        requestIntent: null,
        flags: { approvedQuote: false, openQuote: false, invoice: false, payment: false, voucher: false, incompleteSiblings: false, assignmentChanged: false, conflictingCase: false },
        actions: {
          DIRECT_REASSIGN_SOLO: { allowed: false, reasons: ['ASSIGNMENT_CHANGED'] },
          CLOSE_FOR_REBOOK: { allowed: true, reasons: [] },
          REJECT_REQUEST: { allowed: true, reasons: [] },
        },
      });
      if (path === '/support/cases/case-1') return envelope(resolvedCase);
      return envelope([]);
    });
    const wrapper = await mountPage(typedCase, { advise: true });

    expect(wrapper.text()).toContain('Đánh giá trách nhiệm');
    expect(wrapper.text()).toContain('Lỗi thuộc kỹ năng hoặc thao tác kỹ thuật');
    expect(wrapper.text()).toContain('Thiếu kỹ năng hoặc thao tác chưa đúng');
    expect(wrapper.text()).toContain('Báo cáo không tự trừ điểm kỹ thuật viên.');
    await wrapper.get('[data-testid="responsibility-decision"]').setValue('technician_fault');
    await wrapper.get('[data-testid="responsibility-reason"]').setValue('Ảnh kiểm tra cho thấy thao tác sai quy trình.');

    apiClientMock.post.mockResolvedValueOnce(envelope(claimedCase({
      caseType: 'technician_replacement',
      reason: 'Thao tác khoan sai quy trình làm hỏng dây cấp nguồn.',
      reasonClass: 'technician_skill_gap',
      reasonCode: 'skill_gap',
      responsibility: 'technician_fault',
      responsibilityReason: 'Ảnh kiểm tra cho thấy thao tác sai quy trình.',
      workflowVersion: 1,
    })));
    await wrapper.get('[data-testid="responsibility-form"]').trigger('submit');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases/case-1/responsibility', {
      commandId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      workflowVersion: 0,
      decision: 'technician_fault',
      reason: 'Ảnh kiểm tra cho thấy thao tác sai quy trình.',
    });
    expect(wrapper.text()).toContain('Lỗi thuộc trách nhiệm kỹ thuật viên');
    const replacement = wrapper.get('[data-testid="replacement-panel"]');
    expect(replacement.text()).toContain('Đây là xử lý vận hành của đơn, tách biệt với kết luận trách nhiệm');
    await replacement.get('[data-testid="replacement-reason"]').setValue('Khách đã xác nhận muốn chọn lịch mới.');
    await replacement.get('[data-testid="replacement-action-CLOSE_FOR_REBOOK"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="replacement-confirm-dialog"]').text()).toContain('khách cần chọn lịch và xác nhận giá mới');
    apiClientMock.post.mockResolvedValueOnce(envelope({
      case: {
        id: 'case-1', status: 'resolved', workflowVersion: 2, requestIntent: null,
        resolutionCode: 'interrupted_for_rebook', resolutionReason: 'Khách đã xác nhận muốn chọn lịch mới.',
        serviceOrderId: 'order-1', holdCompletion: false,
      },
      order: { id: 'order-1', status: 'CANCELLED' },
      nextAction: 'interruption_rebook',
    }));
    await wrapper.get('[data-testid="replacement-confirm"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/support/cases/case-1/resolve-interruption', expect.objectContaining({
      action: 'CLOSE_FOR_REBOOK',
      expectedCaseVersion: 1,
      reason: 'Khách đã xác nhận muốn chọn lịch mới.',
    }));
    expect(wrapper.text()).toContain('Khách cần xác nhận lịch và giá mới');
    wrapper.unmount();
  });

  it('keeps device-too-old in the non-technician exception responsibility path', async () => {
    const wrapper = await mountPage(baseCase({
      caseType: 'technician_replacement',
      reason: 'Thiết bị đã quá cũ để sửa tại nhà.',
      reasonClass: 'non_technician_exception',
      reasonCode: 'device_too_old',
      responsibility: 'pending',
      workflowVersion: 0,
    }));
    expect(wrapper.text()).toContain('Ngoại lệ thiết bị hoặc khách hàng');
    expect(wrapper.text()).toContain('Thiết bị đã quá cũ');
    expect(wrapper.text()).toContain('Chưa có quyết định về điểm uy tín.');
    wrapper.unmount();
  });

  it('does not offer settling the cash when the cash case is rejected', async () => {
    const wrapper = await mountPage(claimedCase({ caseType: 'cash_non_response', isUrgent: false, respondBy: null }));
    const selects = wrapper.findAll('select');
    await selects[1].setValue('CASH_SETTLEMENT_CONFIRMED_BY_MANAGER');
    await selects[0].setValue('rejected');
    await flushPromises();
    const codes = wrapper.findAll('select')[1].findAll('option').map((o) => o.attributes('value'));
    expect(codes).not.toContain('CASH_SETTLEMENT_CONFIRMED_BY_MANAGER');
    expect((wrapper.findAll('select')[1].element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('never offers a wallet refund in the resolve form (PO 24/12/2026: proposal, then Admin)', async () => {
    for (const caseType of ['quality', 'parts_dispute', 'warranty_dispute']) {
      if (caseType === 'warranty_dispute') {
        apiClientMock.get.mockImplementation(async (url: string) => {
          if (url === '/support/cases/case-1/refund-proposals') return envelope([]);
          throw new Error(`unexpected GET ${url}`);
        });
      }
      const wrapper = await mountPage(claimedCase({ caseType }), { advise: true });
      const codes = wrapper.findAll('select')[1].findAll('option').map((o) => o.attributes('value'));
      expect(codes).toContain('no_action');
      expect(codes).not.toContain('refund_to_wallet');
      expect(wrapper.find('[data-testid="funded-gross-refund-field"]').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('uses only resolve-interruption for customer stop_or_replace cases instead of showing the conflicting /resolve form', async () => {
    const stopCase = claimedCase({
      caseType: 'mid_job_interruption',
      requestIntent: 'stop_or_replace',
      holdCompletion: true,
      workflowVersion: 0,
    });
    const resolvedCase = baseCase({
      ...stopCase,
      status: 'resolved',
      resolutionCode: 'interrupted_for_rebook',
      resolutionReason: 'Đã đóng đơn để khách đặt lịch mới.',
      holdCompletion: false,
      workflowVersion: 1,
    });
    apiClientMock.get.mockImplementation(async (path: string) => {
      if (path === '/support/cases/case-1/replacement-options') {
        return envelope({
          caseId: 'case-1',
          caseStatus: 'in_review',
          caseVersion: 0,
          serviceOrderId: 'order-1',
          visitGroupId: null,
          requestIntent: 'stop_or_replace',
          flags: { approvedQuote: true, openQuote: false, invoice: false, payment: false, voucher: false, incompleteSiblings: false, assignmentChanged: false, conflictingCase: false },
          actions: {
            DIRECT_REASSIGN_SOLO: { allowed: false, reasons: ['APPROVED_QUOTE'] },
            CLOSE_FOR_REBOOK: { allowed: true, reasons: [] },
            REJECT_REQUEST: { allowed: true, reasons: [] },
          },
        });
      }
      return envelope(resolvedCase);
    });

    const wrapper = await mountPage(stopCase, { advise: true });
    const replacement = wrapper.get('[data-testid="replacement-panel"]');
    expect(wrapper.text()).not.toContain('Kiểm tra và xác nhận');
    expect(wrapper.text()).not.toContain('Ghi nhận kết quả');

    await replacement.get('[data-testid="replacement-reason"]').setValue('Đã đóng đơn để khách đặt lịch mới.');
    await replacement.get('[data-testid="replacement-action-CLOSE_FOR_REBOOK"]').trigger('click');
    await flushPromises();

    apiClientMock.post.mockResolvedValueOnce(envelope({
      case: {
        id: 'case-1',
        status: 'resolved',
        workflowVersion: 1,
        requestIntent: 'stop_or_replace',
        resolutionCode: 'interrupted_for_rebook',
        resolutionReason: 'Đã đóng đơn để khách đặt lịch mới.',
        serviceOrderId: 'order-1',
        holdCompletion: false,
      },
      order: { id: 'order-1', status: 'CANCELLED' },
      nextAction: 'interruption_rebook',
    }));
    await wrapper.get('[data-testid="replacement-confirm"]').trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(apiClientMock.post).toHaveBeenCalledWith(
      '/support/cases/case-1/resolve-interruption',
      expect.objectContaining({
        action: 'CLOSE_FOR_REBOOK',
        expectedCaseVersion: 0,
        reason: 'Đã đóng đơn để khách đặt lịch mới.',
      }),
    );
    expect(wrapper.text()).toContain('Kết thúc đơn để khách đặt lại');
    wrapper.unmount();
  });
});

describe('SupportQueuePage', () => {
  // The Hồ sơ cards read /support/cases/counts beside the list; these checks are about the list reads only.
  function listGet() {
    const list = vi.fn();
    for (const call of apiClientMock.get.mock.calls) if (call[0] !== '/support/cases/counts') list(...call);
    return list;
  }

  it('V3 A03 (S03): refreshes while visible, shows a first unread before a claim, keeps rows on a failed refresh', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
      const meta = { page: 2, limit: 10, total: 12, totalPages: 2 };
      apiClientMock.get.mockResolvedValue(envelope([baseCase({ assignedManagerId: null })], meta));
      await router.push('/console/support?status=open&page=2');
      const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
      await flushPromises();
      expect(listGet()).toHaveBeenCalledTimes(1);
      expect(wrapper.text()).not.toContain('Có tin mới');

      // A customer's first message, before anyone claims: no event reaches this manager, the periodic read finds it.
      apiClientMock.get.mockResolvedValue(envelope([baseCase({ assignedManagerId: null, unreadMessageCount: 1 })], meta));
      await vi.advanceTimersByTimeAsync(30_000 + 200);
      await flushPromises();
      expect(listGet()).toHaveBeenCalledTimes(2);
      expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: { page: 2, limit: 10, status: 'open', sort: 'priority' } });
      expect(wrapper.text()).toContain('Có tin mới · Chưa có người nhận');
      expect(router.currentRoute.value.query).toEqual({ status: 'open', page: '2' });

      // Several signals at once are throttled into one read; a failed refresh keeps the rows with a notice.
      apiClientMock.get.mockRejectedValue(new Error('offline'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(listGet()).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5_000);
      await flushPromises();
      expect(listGet()).toHaveBeenCalledTimes(3);
      expect(wrapper.get('[data-testid="support-queue-refresh-error"]').text()).toContain('Đang hiển thị kết quả lần tải trước');
      expect(wrapper.text()).toContain('Có tin mới · Chưa có người nhận');
      // Nothing is marked read from the queue.
      expect(apiClientMock.post).not.toHaveBeenCalled();
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('A03: reads filters and page from the address, shows a copyable case code and carries the filters to the case', async () => {
    const caseId = '1a2b3c4d-0000-4000-8000-000000000001';
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support', component: SupportQueuePage },
      { path: '/console/support/:id', component: { template: '<div />' } },
      { path: '/console/orders/:id', component: { template: '<div />' } },
    ] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase({ id: caseId })], { page: 2, limit: 10, total: 11, totalPages: 2 }));
    await router.push('/console/support?scope=overdue&status=open&q=g%E1%BA%A1ch&page=2&evil=https://x.test');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(listGet()).toHaveBeenCalledTimes(1);
    expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: {
      page: 2, limit: 10, status: 'open', overdue: true, search: 'gạch', sort: 'priority',
    } });
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('gạch');
    expect(wrapper.get('[data-testid="support-case-code"]').text()).toContain('#1A2B3C4D');
    expect(wrapper.get('[data-testid="support-case-code-copy"]').attributes('aria-label')).toContain('#1A2B3C4D');
    expect(wrapper.find('input').attributes('placeholder')).toContain('Mã yêu cầu');
    // Older servers send no serviceOrderCode: the row still links the order.
    expect(wrapper.get('[data-testid="support-row-order"]').text()).toBe('Xem đơn');

    await wrapper.get('[data-testid="support-open-case"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(`/console/support/${caseId}`);
    const queue = String(router.currentRoute.value.query.queue);
    expect(supportQueueHref(queue)).toBe('/console/support?scope=overdue&status=open&q=g%E1%BA%A1ch&page=2');
    wrapper.unmount();
  });

  it('A03: a case or order code goes to the server code filter and the row shows the real order code', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase({ serviceOrderCode: 'FH2612180001' })], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await router.push('/console/support');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.get('[data-testid="support-row-order"]').text()).toBe('FH2612180001');
    for (const [typed, params] of [
      ['#1A2B3C4D', { code: '#1A2B3C4D' }],
      ['FH2612180001', { code: 'FH2612180001' }],
      ['1a2b3c4d-0000-4000-8000-000000000001', { code: '1a2b3c4d-0000-4000-8000-000000000001' }],
      ['vỡ gạch', { search: 'vỡ gạch' }],
    ] as const) {
      await wrapper.get('input').setValue(typed);
      await wrapper.get('form[role="search"]').trigger('submit');
      await flushPromises();
      expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: { page: 1, limit: 10, sort: 'priority', ...params } });
    }
    wrapper.unmount();
  });

  it('A03: a filter picked on screen goes back to page 1, and the way back never leaves the queue path', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase()], { page: 3, limit: 10, total: 30, totalPages: 3 }));
    await router.push('/console/support?page=3');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    apiClientMock.get.mockClear();
    await wrapper.findAll('select')[1].setValue('in_review');
    await flushPromises();
    expect(listGet()).toHaveBeenCalledTimes(1);
    expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: { page: 1, limit: 10, status: 'in_review', sort: 'priority' } });
    expect(router.currentRoute.value.query).toEqual({ status: 'in_review' });
    expect(supportQueueHref('//evil.test/?scope=mine')).toBe('/console/support');
    expect(supportQueueHref('scope=nope&status=open&page=-2&caseType=x')).toBe('/console/support?status=open');
    expect(supportQueueHref(undefined)).toBe('/console/support');
    wrapper.unmount();
  });

  it('queries mine, unassigned and overdue on the server, not just this page', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    apiClientMock.get.mockResolvedValue(envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 }));
    await router.push('/console/support?stopOrReplace=1');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
    await flushPromises();
    for (const [scope, params] of [['mine', { assignedManagerId: 'sm-1' }], ['unassigned', { unassigned: true }], ['overdue', { overdue: true }]] as const) {
      await wrapper.get('[data-testid="support-scope-' + scope + '"]').trigger('click');
      await flushPromises();
      expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: {
        page: 1, limit: 10, stopOrReplace: true, sort: 'priority', ...params,
      } });
    }
    wrapper.unmount();
  });

  it('reloads exactly once, with list and total, when only the search text is cleared on page 1', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    const forSearch = (rows: unknown[]) => envelope(rows, { page: 1, limit: 10, total: rows.length, totalPages: 1 });
    apiClientMock.get.mockImplementation(async (_path: string, config: { params: { search?: string } }) =>
      config.params.search ? forSearch([baseCase({ id: 'case-found', reason: 'Kết quả tìm kiếm' })])
        : forSearch([baseCase({ id: 'case-a', reason: 'Yêu cầu A' }), baseCase({ id: 'case-b', reason: 'Yêu cầu B' })]));
    await router.push('/console/support');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
    await flushPromises();
    await wrapper.get('input[type="search"], input').setValue('cửa');
    await wrapper.get('form[role="search"]').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Kết quả tìm kiếm');

    apiClientMock.get.mockClear();
    const reset = wrapper.findAll('button').find(b => b.text().includes('Xoá lọc'));
    expect(reset).toBeDefined();
    await reset!.trigger('click');
    await flushPromises();
    expect(listGet()).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('Yêu cầu A');
    expect(wrapper.text()).not.toContain('Kết quả tìm kiếm');
    wrapper.unmount();
  });

  it('coalesces a reset that changes several filters and the page into one read', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase()], { page: 2, limit: 10, total: 25, totalPages: 3 }));
    await router.push('/console/support?scope=overdue&status=open');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
    await flushPromises();
    apiClientMock.get.mockClear();
    await wrapper.findAll('button').find(b => b.text().includes('Xoá lọc'))!.trigger('click');
    await flushPromises();
    expect(listGet()).toHaveBeenCalledTimes(1);
    expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: { page: 1, limit: 10, sort: 'priority' } });
    wrapper.unmount();
  });

  it('keeps the order link reachable below xl and hides the "mine" scope from a read-only admin', async () => {
    useAuthStore().setAuth('test-token', { id: 'admin-1', fullName: 'Fixture', email: 'admin@example.test', status: 'ACTIVE', role: UserRole.ADMIN, permissions: ['support:read_all'] });
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support', component: SupportQueuePage },
      { path: '/console/orders/:id', component: { template: '<div />' } },
    ] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase()], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await router.push('/console/support?scope=mine');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find('[data-testid="support-scope-mine"]').exists()).toBe(false);
    expect(listGet()).toHaveBeenLastCalledWith('/support/cases', { params: expect.not.objectContaining({ assignedManagerId: expect.anything() }) });
    const compact = wrapper.get('[data-testid="support-row-order-compact"]');
    expect(compact.attributes('href')).toBe('/console/orders/order-1');
    expect(compact.classes()).toContain('xl:hidden');
    wrapper.unmount();
  });

  it.each(['ADMIN', 'SERVICE_MANAGER'])('%s can filter delay cases for one order and keeps that scope on reload', async role => {
    useAuthStore().setAuth('test-token', { id: 'staff', fullName: 'Fixture', email: 'staff@example.test', status: 'ACTIVE', role: role as UserRole, permissions: ['support:read_all'] });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    apiClientMock.get.mockResolvedValue(envelope([baseCase({ caseType: 'technician_delay' })], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await router.push('/console/support?caseType=technician_delay&serviceOrderId=order-1');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(listGet()).toHaveBeenCalledWith('/support/cases', { params: expect.objectContaining({ caseType: 'technician_delay', serviceOrderId: 'order-1' }) });
    expect(wrapper.text()).toContain('Kỹ thuật viên đến trễ');
    expect(wrapper.find('a[href="/console/orders/order-1"]').exists()).toBe(true);
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [401, 'đăng nhập lại'],
    [403, 'quyền xem tất cả'],
    [500, 'Chưa tải được danh sách hỗ trợ'],
  ])('shows actionable HTTP %s errors, never an empty list, and retries', async (status, message) => {
    apiClientMock.get.mockRejectedValueOnce({ response: { status, data: { message: 'SQL secret stack' } } });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    await router.push('/console/support');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(message);
    // No HTTP status on screen (PO 22/11/2026).
    expect(wrapper.get('[role="alert"]').text()).not.toContain(`HTTP ${status}`);
    expect(wrapper.text()).not.toContain('SQL secret stack');
    expect(wrapper.text()).not.toContain('Không có yêu cầu nào phù hợp');
    apiClientMock.get.mockResolvedValueOnce(envelope([baseCase()], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await wrapper.get('[data-testid="console-load-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="support-open-case"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('distinguishes invalid response contracts without exposing parser details', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([{ broken: 'private payload' }], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
    await router.push('/console/support');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('không đúng định dạng');
    expect(wrapper.text()).not.toContain('private payload');
    expect(wrapper.text()).not.toContain('Không có yêu cầu nào phù hợp');
    wrapper.unmount();
  });

  it('opens a cash case in the Admin read-only detail instead of the SM cash page', async () => {
    useAuthStore().user!.role = UserRole.ADMIN;
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support', component: SupportQueuePage },
      { path: '/console/support/:id', component: { template: '<div />' } },
      { path: '/console/support/cash/:id', component: { template: '<div />' } },
      { path: '/console/orders/:id', component: { template: '<div />' } },
    ] });
    apiClientMock.get.mockResolvedValueOnce(envelope([baseCase({ caseType: 'cash_mismatch' })], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await router.push('/console/support');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.text()).toContain('Chỉ xem');
    await wrapper.get('[data-testid="support-open-case"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/console/support/case-1');
    wrapper.unmount();
  });

  it('asks for the priority order and flags urgent, overdue and held cases', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/console/support', component: SupportQueuePage }],
    });
    apiClientMock.get.mockResolvedValueOnce(
      envelope(
        [baseCase({ holdCompletion: true }), baseCase({ id: 'case-2', isUrgent: false, respondBy: null })],
        { page: 1, limit: 10, total: 2, totalPages: 1 },
      ),
    );
    await router.push('/console/support');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();

    expect(listGet()).toHaveBeenCalledWith('/support/cases', {
      params: expect.objectContaining({ sort: 'priority' }),
    });
    const text = wrapper.text();
    expect(text).toContain('Cần xử lý ngay');
    expect(text).toContain('Quá hạn phản hồi');
    // FINAL 19/12 §03: the hold reads "Tạm giữ bước hoàn tất", never that the work or the money stopped.
    expect(text).toContain('Tạm giữ bước hoàn tất');
    expect(text).not.toContain('Đang giữ đơn');
    expect(text).toContain('Hư hại hoặc mất tài sản');
  });

  it('opens already filtered from a link and offers the "Cần thay đổi thợ" type', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/console/support', component: SupportQueuePage }],
    });
    apiClientMock.get.mockResolvedValue(envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 }));
    await router.push('/console/support?caseType=technician_replacement&status=open');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    expect(listGet()).toHaveBeenCalledWith('/support/cases', {
      params: expect.objectContaining({ caseType: 'technician_replacement', status: 'open' }),
    });
    expect(wrapper.text()).toContain('Cần thay đổi thợ (ngoài kỹ năng)');
  });

  it('opens already filtered for stopOrReplace and labels customer stop/replace distinctly', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/console/support', component: SupportQueuePage },
        { path: '/console/support/:id', component: SupportDetailPage },
      ],
    });
    apiClientMock.get.mockResolvedValueOnce(envelope([
      baseCase({ id: 'case-stop', caseType: 'mid_job_interruption', requestIntent: 'stop_or_replace', holdCompletion: true }),
    ], { page: 1, limit: 10, total: 1, totalPages: 1 }));
    await router.push('/console/support?stopOrReplace=1&status=open');
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    expect(listGet()).toHaveBeenCalledWith('/support/cases', {
      params: expect.objectContaining({ stopOrReplace: true, status: 'open' }),
    });
    expect(wrapper.text()).toContain('Khách yêu cầu dừng sửa / Đổi thợ');
    wrapper.unmount();
  });

  it('ignores an unknown filter in the link', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/console/support', component: SupportQueuePage }],
    });
    apiClientMock.get.mockResolvedValue(envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 }));
    await router.push('/console/support?caseType=drop_table&status=x');
    mount({ template: '<router-view />' }, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    const params = apiClientMock.get.mock.calls.at(-1)?.[1]?.params ?? {};
    expect(params.caseType).toBeUndefined();
    expect(params.status).toBeUndefined();
  });
});
