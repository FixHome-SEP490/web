import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';

const mocks = vi.hoisted(() => ({
  getConsoleOrderContext: vi.fn(),
  listCases: vi.fn(),
  getAdditionalCosts: vi.fn(),
  getEvidence: vi.fn(),
  getArrivalProof: vi.fn(),
  authStore: { userRole: 'ADMIN' as string, token: 'staff-token-a' as string, user: { id: 'staff-a' }, permissions: ['order:read_related', 'invoice:read_related', 'support:read_all'], hasPermission: () => true },
  route: { params: { id: 'order-1' } },
}));

vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: vi.fn().mockRejectedValue(new Error('No live requests in console tests')) },
}));
vi.mock('../src/api/console-order-context.api', () => ({
  consoleOrderContextApi: { getConsoleOrderContext: mocks.getConsoleOrderContext },
}));
vi.mock('../src/api/support-cases.api', () => ({
  supportCasesApi: { listCases: mocks.listCases },
}));
vi.mock('../src/api/orders.api', () => ({
  ordersApi: { getAdditionalCosts: mocks.getAdditionalCosts, cancelOrder: vi.fn(), getEvidence: mocks.getEvidence, getArrivalProof: mocks.getArrivalProof },
}));
vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: { getBooking: vi.fn() },
  isFullBookingWithMedia: () => false,
}));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => mocks.authStore }));
vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: vi.fn() }),
}));

import ConsoleOrderDetailPage from '../src/pages/console/ConsoleOrderDetailPage.vue';

const order = (timeline: Array<{ status: string; title: string; timestamp: string; actor: string }> = []) => ({
  id: 'order-1',
  code: 'SO-1',
  bookingId: '',
  status: 'COMPLETED',
  scheduledAt: null,
  laborTotal: 0,
  partsTotal: 0,
  grandTotal: 0,
  paymentStatus: 'PAID',
  createdAt: null,
  updatedAt: null,
  timeline,
});

const mountPage = () => mount(ConsoleOrderDetailPage, {
  global: {
    stubs: {
      FhCard: { template: '<section><slot /></section>' },
      FhSkeleton: true,
      FhStatusPill: { props: ['status', 'label'], template: '<span :data-status="status">{{ label }}</span>' },
      FhMoney: true,
      BookingMediaViewer: true,
      ConsolePageHeader: { template: '<header><slot name="badges" /><slot name="actions" /></header>' },
      ConsoleLoadError: true,
      ConsoleMoreMenu: { template: '<div><slot /></div>' },
      ConsoleMenuItem: { template: '<button><slot /></button>' },
      'router-link': { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
    },
  },
});

describe('Service Manager console order timeline', () => {
  it.each(['ADMIN', 'SERVICE_MANAGER'])('%s can reach order-scoped cases and the authorized finance read panel', async role => {
    mocks.authStore.userRole = role;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-testid="order-support-link"]').attributes('data-to')).toBe(JSON.stringify({ path: '/console/support', query: { serviceOrderId: 'order-1' } }));
    expect(wrapper.find('[data-testid="staff-stopped-work-finance"]').exists()).toBe(true);
    wrapper.unmount();
  });
  beforeEach(() => {
    mocks.authStore = reactive({ userRole: 'ADMIN', token: 'staff-token-a', user: { id: 'staff-a' }, permissions: ['order:read_related', 'invoice:read_related', 'support:read_all'], hasPermission: () => true });
    mocks.route = reactive({ params: { id: 'order-1' } });
    mocks.getEvidence.mockReset().mockResolvedValue([]);
    mocks.getArrivalProof.mockReset().mockResolvedValue({ checkIn: null, face: null });
    mocks.getConsoleOrderContext.mockReset();
    mocks.getConsoleOrderContext.mockResolvedValue(order());
    mocks.listCases.mockReset();
    mocks.listCases.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    mocks.getAdditionalCosts.mockReset();
    mocks.getAdditionalCosts.mockResolvedValue([]);
  });

  it('keeps the order visible but distinguishes a failed support read from an empty list', async () => {
    mocks.authStore.userRole = 'SERVICE_MANAGER';
    mocks.listCases.mockRejectedValueOnce(new Error('private failure'));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-testid="order-support-load-error"]').text()).toContain('Chưa tải được');
    expect(wrapper.text()).not.toContain('private failure');
    expect(wrapper.get('[data-testid="order-support-link"]').attributes('data-to')).toContain('order-1');
    expect(wrapper.find('[data-testid="order-support-cases-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="order-support-empty"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says the order has no case only after the read succeeded, and points a manager to opening one', async () => {
    mocks.authStore.userRole = 'SERVICE_MANAGER';
    const wrapper = mountPage();
    await flushPromises();
    const empty = wrapper.get('[data-testid="order-support-empty"]');
    expect(empty.text()).toContain('Đơn này chưa có hồ sơ hỗ trợ');
    // B1: a manager with support:resolve opens the case from the order.
    expect(empty.text()).toContain('Bấm Ghi nhận cuộc gọi');
    expect(wrapper.find('[data-testid="order-support-create"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="order-support-load-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reports a partial support preview instead of presenting it as a complete count', async () => {
    mocks.listCases.mockResolvedValueOnce({
      data: [{ id: 'case-1', caseType: 'property_damage', status: 'open' }],
      meta: { page: 1, limit: 1, total: 21, totalPages: 21 },
    });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-testid="order-support-preview"]').text()).toContain('1/21');
    expect(wrapper.find('[data-testid="order-support-open-count"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each(['ADMIN', 'SERVICE_MANAGER'])('%s sees localized primary statuses and preserves entry order, actor, and time', async (role) => {
    mocks.authStore.userRole = role;
    mocks.getConsoleOrderContext.mockResolvedValue(order([
      { status: 'IN_PROGRESS', title: 'Technician started work', timestamp: '2026-10-29T02:00:00.000Z', actor: 'technician' },
      { status: 'FAILED', title: 'Internal payment verification failed', timestamp: '2026-10-29T02:30:00.000Z', actor: 'system' },
      { status: 'COMPLETED', title: 'Work completed by the technician and payment verified', timestamp: '2026-10-29T03:00:00.000Z', actor: 'technician' },
    ]));

    const wrapper = mountPage();
    await flushPromises();

    const steps = wrapper.findAll('ol li');
    expect(steps).toHaveLength(3);
    expect(steps.map((step) => step.find('.min-w-0 span').text())).toEqual([
      'Đang sửa chữa',
      'Cập nhật trạng thái',
      'Đã hoàn thành',
    ]);
    expect(steps.map((step) => step.text()).join(' ')).not.toContain('Work completed by the technician');
    const reasonDetails = wrapper.findAll('details');
    expect(reasonDetails).toHaveLength(3);
    expect(reasonDetails.every((detail) => detail.attributes('open') === undefined)).toBe(true);
    expect(steps[0].text()).not.toContain('Technician started work');
    await reasonDetails[0].find('summary').trigger('click');
    expect(reasonDetails[0].attributes('open')).toBeDefined();
    expect(reasonDetails[0].text()).toContain('Technician started work');
    expect(steps[0].text()).toContain('Kỹ thuật viên');
    expect(steps[0].text()).toContain('09:00');
    expect(steps[1].text()).toContain('Hệ thống');
    expect(steps[1].text()).toContain('09:30');
    expect(steps[2].text()).toContain('10:00');
    wrapper.unmount();
  });

  it.each(['ADMIN', 'SERVICE_MANAGER'])('%s can explicitly expand original reasons while default view keeps only safe Vietnamese notes', async (role) => {
    mocks.authStore.userRole = role;
    mocks.getConsoleOrderContext.mockResolvedValue(order([
      { status: 'COMPLETED', title: 'Khách đã xác nhận thiết bị hoạt động bình thường.', timestamp: '2026-10-29T03:00:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: 'Địa chỉ nhà riêng: 12 Trần Hưng Đạo.', timestamp: '2026-10-29T03:10:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: 'Đã đổi số điện thoại của khách.', timestamp: '2026-10-29T03:20:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: 'Khách liên hệ 091 234 5678 để xác nhận.', timestamp: '2026-10-29T03:30:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: 'Khách tên Nguyễn Văn An đã xác nhận.', timestamp: '2026-10-29T03:40:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: 'Contact nguyenvana@example.com at 12 Nguyen Trai street', timestamp: '2026-10-29T03:50:00.000Z', actor: 'customer' },
      { status: 'COMPLETED', title: `Lý do dài ${'nội dung '.repeat(30)}`, timestamp: '2026-10-29T04:00:00.000Z', actor: 'customer' },
    ]));

    const wrapper = mountPage();
    await flushPromises();

    const steps = wrapper.findAll('ol li');
    expect(steps[0].text()).toContain('Đã hoàn thành');
    expect(steps[0].text()).toContain('Khách đã xác nhận thiết bị hoạt động bình thường.');
    expect(steps).toHaveLength(7);
    for (const step of steps.slice(1)) {
      expect(step.text()).toContain('Đã hoàn thành');
      expect(step.find('p').exists()).toBe(false);
    }
    expect(wrapper.text()).toContain('Xem lý do gốc');
    const reasonDetails = wrapper.findAll('details');
    expect(reasonDetails).toHaveLength(7);
    expect(reasonDetails.every((detail) => detail.attributes('open') === undefined)).toBe(true);
    for (const step of steps) {
      expect(step.text()).not.toMatch(/Trần Hưng Đạo|điện thoại của khách|091 234 5678|Nguyễn Văn An|nguyenvana@example\.com|Lý do dài/u);
    }
    for (let index = 1; index < reasonDetails.length; index += 1) {
      await reasonDetails[index].find('summary').trigger('click');
      expect(reasonDetails[index].attributes('open')).toBeDefined();
      expect(reasonDetails[index].text()).toContain([
        '', 'Địa chỉ nhà riêng: 12 Trần Hưng Đạo.', 'Đã đổi số điện thoại của khách.',
        'Khách liên hệ 091 234 5678 để xác nhận.', 'Khách tên Nguyễn Văn An đã xác nhận.',
        'Contact nguyenvana@example.com at 12 Nguyen Trai street', 'Lý do dài',
      ][index]);
    }
    wrapper.unmount();
  });


  it.each([
    // Unknown state: no chip at all rather than a vague "no information" one (SM UX 30/12).
    [undefined, null, false],
    ['unrecognized', null, false],
    ['PENDING', 'Chờ xác minh', false],
    ['REJECTED', 'Chưa xác minh', false],
    ['APPROVED', 'Đã xác minh', true],
    ['verified', 'Đã xác minh', true],
  ])('shows the actual verification state for %s and never fabricates order text', async (verificationStatus, label, verified) => {
    mocks.getConsoleOrderContext.mockResolvedValueOnce({
      ...order(), serviceName: 'Sửa máy giặt',
      technician: { id: 'tech-1', fullName: 'Thợ kiểm thử', phoneNumber: '', verificationStatus },
    });
    const wrapper = mountPage();
    await flushPromises();
    if (label === null) {
      expect(wrapper.find('[data-testid="technician-verification"]').exists()).toBe(false);
    } else {
      const badge = wrapper.get('[data-testid="technician-verification"]');
      expect(badge.text()).toBe(label);
      expect(badge.find('svg').exists()).toBe(verified);
    }
    expect(wrapper.text()).not.toMatch(/Máy lạnh không làm lạnh|theo phạm vi Booking|Khách mong muốn kỹ thuật viên/u);
    expect(wrapper.text()).toContain('Chưa có ghi chú');
    wrapper.unmount();
  });

  it('shows real descriptions, handles missing GPS separately from errors and retries only the failed read', async () => {
    mocks.getConsoleOrderContext.mockResolvedValueOnce({
      ...order(), bookingDescription: 'Máy giặt rung', scopeDescription: 'Kiểm tra chân máy', customerNote: 'Gọi trước 15 phút',
    });
    mocks.getArrivalProof.mockRejectedValueOnce(new Error('offline'));
    mocks.getEvidence.mockResolvedValueOnce([{ id: 'photo-1', type: 'before', mediaUrl: 'data:,' }]);
    const wrapper = mountPage();
    await flushPromises();
    for (const text of ['Máy giặt rung', 'Kiểm tra chân máy', 'Gọi trước 15 phút', '1 ảnh', 'Chưa tải được dữ liệu check-in']) {
      expect(wrapper.text()).toContain(text);
    }
    expect(wrapper.text()).not.toContain('Chưa check-in');
    await wrapper.get('[data-testid="retry-arrival-proof"]').trigger('click');
    await flushPromises();
    expect(mocks.getEvidence).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('Chưa check-in');
    wrapper.unmount();
  });

  it('does not report zero photos after an evidence failure and preserves the GPS result on retry', async () => {
    mocks.getEvidence.mockRejectedValueOnce(new Error('offline'));
    mocks.getArrivalProof.mockResolvedValueOnce({
      checkIn: { result: 'valid', checkedInAt: '2026-12-14T03:00:00Z', accuracyMeters: 5, distanceMeters: 7 }, face: null,
    });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Hợp lệ');
    expect(wrapper.text()).toContain('Chưa tải được ảnh hiện trường');
    expect(wrapper.text()).not.toContain('Chưa có ảnh.');
    await wrapper.get('[data-testid="retry-order-evidence"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Chưa có ảnh.');
    expect(mocks.getArrivalProof).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('does not assume no check-in while loading, or reuse a delayed response from another order', async () => {
    let complete!: (proof: unknown) => void;
    mocks.getArrivalProof.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('Đang tải dữ liệu check-in');
    expect(wrapper.text()).not.toContain('Chưa check-in');
    mocks.getConsoleOrderContext.mockResolvedValueOnce({ ...order(), id: 'order-2', code: 'SO-2' });
    mocks.route.params.id = 'order-2';
    await nextTick();
    await flushPromises();
    complete({ checkIn: { result: 'valid', checkedInAt: '2026-12-14T03:00:00Z', accuracyMeters: 5, distanceMeters: 7 }, face: null });
    await flushPromises();
    expect(wrapper.text()).toContain('SO-2');
    expect(wrapper.text()).toContain('Chưa check-in');
    expect(wrapper.text()).not.toContain('7 m / 5 m');
    wrapper.unmount();
  });

  it('keeps the loading state while order history is unresolved', () => {
    mocks.getConsoleOrderContext.mockReturnValue(new Promise(() => {}));

    const wrapper = mountPage();

    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Chưa có lịch sử trạng thái.');
    wrapper.unmount();
  });

  it('pins the primary detail GET to a staff session and aborts it on a same-role principal switch', async () => {
    let resolveFirst!: (value: ReturnType<typeof order>) => void;
    mocks.getConsoleOrderContext
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(order());
    const wrapper = mountPage();
    expect(mocks.getConsoleOrderContext).toHaveBeenCalledTimes(1);
    const firstScope = mocks.getConsoleOrderContext.mock.calls[0]?.[1] as { accessToken: string; signal: AbortSignal };
    expect(firstScope.accessToken).toBe('staff-token-a');

    mocks.authStore.token = 'staff-token-b';
    mocks.authStore.user.id = 'staff-b';
    await nextTick();
    await flushPromises();

    expect(mocks.getConsoleOrderContext).toHaveBeenCalledTimes(2);
    expect(firstScope.signal.aborted).toBe(true);
    expect(mocks.getConsoleOrderContext.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ accessToken: 'staff-token-b', signal: expect.any(AbortSignal) }));
    resolveFirst(order());
    await flushPromises();
    expect(wrapper.text()).toContain('SO-1');
    wrapper.unmount();
  });

  it('keeps the empty-history message when Backend returns no timeline entries', async () => {
    mocks.getConsoleOrderContext.mockResolvedValue(order([]));

    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.text()).toContain('Chưa có lịch sử trạng thái.');
    expect(wrapper.findAll('ol li')).toHaveLength(0);
    wrapper.unmount();
  });

  it.each(['ADMIN', 'SERVICE_MANAGER'])('%s sees order support cases, stop/replace requests, and additional costs directly on the order page', async (role) => {
    mocks.authStore.userRole = role;
    mocks.listCases.mockResolvedValueOnce({
      data: [{
        id: 'case-stop-1',
        caseType: 'mid_job_interruption',
        requestIntent: 'stop_or_replace',
        // V4 W3: "Khách yêu cầu" only for a case the customer opened in the app.
        customerId: 'customer-1',
        createdByUserId: 'customer-1',
        status: 'open',
        reason: 'Khách yêu cầu đổi kỹ thuật viên khác',
        isUrgent: true,
        holdCompletion: true,
        createdAt: '2026-11-24T10:00:00.000Z',
        updatedAt: '2026-11-24T10:00:00.000Z',
      }],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
    mocks.getAdditionalCosts.mockResolvedValueOnce([{
      id: 'cost-1',
      serviceOrderId: 'order-1',
      technicianId: 'tech-1',
      status: 'PENDING_APPROVAL',
      reason: 'Thay tụ điện máy lạnh bị phồng',
      totalLaborDelta: 50000,
      totalPartsDelta: 120000,
      expiresAt: '2026-11-24T12:00:00.000Z',
      items: [{
        id: 'item-1',
        type: 'PARTS_EQUIPMENT',
        description: 'Tụ điện 35uF',
        quantity: 1,
        unitPrice: 120000,
        lineTotal: 120000,
      }],
    }]);

    const wrapper = mountPage();
    await flushPromises();

    const supportPanel = wrapper.get('[data-testid="order-support-cases-panel"]');
    expect(supportPanel.text()).toContain('Khách yêu cầu dừng sửa / Đổi thợ');
    expect(supportPanel.text()).toContain('Khách yêu cầu đổi kỹ thuật viên khác');
    expect(supportPanel.text()).toContain(role === 'SERVICE_MANAGER' ? 'Mở hồ sơ' : 'Xem hồ sơ');

    const additionalPanel = wrapper.get('[data-testid="order-additional-costs-panel"]');
    expect(additionalPanel.text()).toContain('Thay tụ điện máy lạnh bị phồng');
    expect(additionalPanel.text()).toContain('Chờ khách duyệt');
    expect(additionalPanel.text()).toContain('Tụ điện 35uF');
    wrapper.unmount();
  });
});
