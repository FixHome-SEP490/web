import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

const mediaMock = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../src/api/media.api', () => ({
  mediaApi: mediaMock,
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
}));

import { supportCasesApi } from '../src/api/support-cases.api';
import OrderComplaintPanel from '../src/components/customer/OrderComplaintPanel.vue';
import { allowedComplaintTypes, isComplaintWindowOpen } from '../src/utils/order-complaint';

const mineRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'case-1',
  caseType: 'quality',
  status: 'open',
  bookingId: 'booking-1',
  serviceOrderId: 'order-1',
  reason: 'Vòi nước vẫn rò rỉ sau khi sửa',
  description: null,
  resolutionReason: null,
  evidenceRefs: null,
  isUrgent: false,
  respondBy: null,
  resolvedAt: null,
  createdAt: '2026-09-29T08:00:00.000Z',
  updatedAt: '2026-09-29T08:00:00.000Z',
  ...overrides,
});

const envelope = (data: unknown, meta?: unknown, statusCode = 200) => ({
  data: { success: true, statusCode, message: 'OK', data, ...(meta ? { meta } : {}) },
});
const listMeta = { page: 1, limit: 20, total: 1, totalPages: 1 };

describe('order complaint rules (client mirror of the Backend policy)', () => {
  it('offers types per order status and never offers warranty disputes', () => {
    expect(allowedComplaintTypes('UNDER_REPAIR')).toEqual(
      expect.arrayContaining(['pricing_dispute', 'property_damage', 'conduct']),
    );
    expect(allowedComplaintTypes('ACCEPTED')).not.toContain('property_damage');
    expect(allowedComplaintTypes('CANCELLED')).toEqual(['cancellation_review', 'other']);
    for (const status of ['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED']) {
      expect(allowedComplaintTypes(status)).not.toContain('warranty_dispute');
    }
    expect(allowedComplaintTypes('UNKNOWN')).toEqual([]);
  });

  it('closes complaints 7 days after completion', () => {
    const now = new Date('2026-09-30T00:00:00.000Z');
    expect(allowedComplaintTypes('COMPLETED', '2026-09-24T00:00:00.000Z', now).length).toBeGreaterThan(0);
    expect(allowedComplaintTypes('COMPLETED', '2026-09-22T00:00:00.000Z', now)).toEqual([]);
    expect(isComplaintWindowOpen('UNDER_REPAIR', null, now)).toBe(true);
  });
});

describe('supportCasesApi own-case calls', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a case and returns the actor-safe view', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(mineRow({ isUrgent: true }), undefined, 201));

    const created = await supportCasesApi.createCase({
      caseType: 'quality',
      reason: 'Vòi nước vẫn rò rỉ sau khi sửa',
      serviceOrderId: 'order-1',
      isUrgent: true,
    });

    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases', expect.objectContaining({ serviceOrderId: 'order-1' }));
    expect(created).toMatchObject({ id: 'case-1', isUrgent: true, status: 'open' });
    expect(created).not.toHaveProperty('assignedManagerId');
  });

  it('submits the explicit stop-or-replace action to the authorized order endpoint', async () => {
    apiClientMock.post.mockResolvedValueOnce(envelope(mineRow({
      caseType: 'mid_job_interruption', requestIntent: 'stop_or_replace', holdCompletion: true,
    })));

    const created = await supportCasesApi.requestStopOrReplace('order-1', 'Khách cần dừng để xem lại phương án sửa.');

    expect(apiClientMock.post).toHaveBeenCalledWith('/service-orders/order-1/stop-replace-request', {
      reason: 'Khách cần dừng để xem lại phương án sửa.',
    });
    expect(created).toMatchObject({ caseType: 'mid_job_interruption', requestIntent: 'stop_or_replace', holdCompletion: true });
  });

  it('lists and reads own cases through the mine routes and accepts the new case types', async () => {
    apiClientMock.get
      .mockResolvedValueOnce(envelope([mineRow({ caseType: 'property_damage' })], listMeta))
      .mockResolvedValueOnce(envelope(mineRow({ caseType: 'conduct' })));

    const list = await supportCasesApi.listMine({ serviceOrderId: 'order-1', limit: 20 });
    const one = await supportCasesApi.getMine('case-1');

    expect(apiClientMock.get).toHaveBeenNthCalledWith(1, '/support/cases/mine', {
      params: { serviceOrderId: 'order-1', limit: 20 },
    });
    expect(apiClientMock.get).toHaveBeenNthCalledWith(2, '/support/cases/mine/case-1');
    expect(list.data[0].caseType).toBe('property_damage');
    expect(one.caseType).toBe('conduct');
  });

  it('rejects an unsupported case type instead of rendering it', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([mineRow({ caseType: 'made_up' })], listMeta));
    await expect(supportCasesApi.listMine()).rejects.toThrow('unsupported support case type');
  });
});

describe('OrderComplaintPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
  });

  const mountPanel = async (props: Record<string, unknown> = {}) => {
    const wrapper = mount(OrderComplaintPanel, {
      props: { orderId: 'order-1', orderStatus: 'UNDER_REPAIR', ...props },
      attachTo: document.body,
    });
    await flushPromises();
    return wrapper;
  };

  const NEW_CASE = '9f8e7d6c-0000-4000-8000-000000000042';
  const twentyOthers = Array.from({ length: 20 }, (_, i) => mineRow({ id: `case-old-${i}`, reason: `Yêu cầu cũ ${i}` }));
  const sendComplaint = async (wrapper: Awaited<ReturnType<typeof mountPanel>>) => {
    await wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.trigger('click');
    await wrapper.get('#complaint-reason').setValue('Vòi nước vẫn rò rỉ sau khi sửa xong');
    await wrapper.findAll('button').filter((b) => b.text().includes('Gửi khiếu nại')).at(-1)!.trigger('click');
    await flushPromises();
  };

  it('A04: keeps the receipt code and reads that exact case when it is past the first 20 rows', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === `/support/cases/mine/${NEW_CASE}`) return envelope(mineRow({ id: NEW_CASE, reason: 'Ca vừa gửi' }));
      return envelope(twentyOthers, { page: 1, limit: 20, total: 21, totalPages: 2 });
    });
    apiClientMock.post.mockResolvedValueOnce(envelope(mineRow({ id: NEW_CASE }), undefined, 201));
    const wrapper = await mountPanel();
    await sendComplaint(wrapper);

    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="support-receipt"]').text()).toContain('Đã gửi yêu cầu');
    expect(wrapper.get('[data-testid="support-receipt"]').text()).toContain('#9F8E7D6C');
    const first = wrapper.findAll('[data-testid="support-case-item"]')[0];
    expect(first.attributes('data-pinned')).toBe('true');
    expect(first.text()).toContain('Ca vừa gửi');
    wrapper.unmount();
  });

  it('A04: a receipt whose read fails offers "Thử tải yêu cầu #… lại" and blocks a second send', async () => {
    let detailFails = true;
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === `/support/cases/mine/${NEW_CASE}`) {
        if (detailFails) throw { response: { status: 503 } };
        return envelope(mineRow({ id: NEW_CASE, reason: 'Ca vừa gửi' }));
      }
      return envelope(twentyOthers, { page: 1, limit: 20, total: 21, totalPages: 2 });
    });
    apiClientMock.post.mockResolvedValueOnce(envelope(mineRow({ id: NEW_CASE }), undefined, 201));
    const wrapper = await mountPanel();
    await sendComplaint(wrapper);

    const retry = wrapper.get('[data-testid="support-receipt-retry"]');
    expect(retry.text()).toContain('Thử tải yêu cầu #9F8E7D6C lại');
    expect(wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.attributes('disabled')).toBeDefined();

    detailFails = false;
    await retry.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="support-receipt-retry"]').exists()).toBe(false);
    expect(wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.attributes('disabled')).toBeUndefined();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('A04: a linked case is read by id; one this account cannot read shows a neutral note only', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/cases/mine/case-linked') return envelope(mineRow({ id: 'case-linked', reason: 'Ca từ thông báo' }));
      if (url === '/support/cases/mine/case-hidden') throw { response: { status: 404 } };
      return envelope(twentyOthers, { page: 1, limit: 20, total: 21, totalPages: 2 });
    });
    const linked = await mountPanel({ focusCaseId: 'case-linked' });
    expect(linked.findAll('[data-testid="support-case-item"]')[0].text()).toContain('Ca từ thông báo');
    linked.unmount();

    const hidden = await mountPanel({ focusCaseId: 'case-hidden' });
    expect(hidden.get('[data-testid="support-focus-unavailable"]').text()).toContain('Không mở được yêu cầu');
    expect(hidden.find('[data-testid="support-receipt-retry"]').exists()).toBe(false);
    // V4b W3: one case in full, the other 19 behind "Xem tất cả yêu cầu (n)" with the server's total.
    expect(hidden.findAll('[data-testid="support-case-item"]')).toHaveLength(1);
    expect(hidden.get('[data-testid="support-case-show-all"]').text()).toBe('Xem tất cả yêu cầu (21)');
    await hidden.get('[data-testid="support-case-show-all"]').trigger('click');
    expect(hidden.findAll('[data-testid="support-case-item"]')).toHaveLength(20);
    hidden.unmount();
  });

  it('A05: after switching orders, the old reply is dropped and its end does not stop the new spinner', async () => {
    const pending: Record<string, (value: unknown) => void> = {};
    apiClientMock.get.mockImplementation((_url: string, config: { params: { serviceOrderId: string } }) =>
      new Promise(resolve => { pending[config.params.serviceOrderId] = resolve; }));
    const wrapper = mount(OrderComplaintPanel, { props: { orderId: 'order-A', orderStatus: 'UNDER_REPAIR' } });
    await flushPromises();
    await wrapper.setProps({ orderId: 'order-B' });
    await flushPromises();
    pending['order-A'](envelope([mineRow({ id: 'case-A', reason: 'Yêu cầu của đơn A' })], listMeta));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Yêu cầu của đơn A');
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true);
    pending['order-B'](envelope([mineRow({ id: 'case-B', serviceOrderId: 'order-B', reason: 'Yêu cầu của đơn B' })], listMeta));
    await flushPromises();
    expect(wrapper.text()).toContain('Yêu cầu của đơn B');
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('A06: read-only (technician history) lists past cases and never opens the form', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([mineRow()], listMeta));
    const wrapper = await mountPanel({ role: 'technician', inline: true, readOnly: true, orderStatus: 'CANCELLED' });
    expect(wrapper.text()).toContain('Vòi nước vẫn rò rỉ');
    (wrapper.vm as unknown as { openForm: () => void }).openForm();
    await flushPromises();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('L03: a cancelled order lists the technician\'s appeal of the cancellation, labelled "Khiếu nại sau hủy"', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([
      mineRow({ id: 'case-appeal', caseType: 'cancellation_review', scope: 'HISTORICAL_APPEAL', reason: 'Tôi đã đến đúng giờ nhưng đơn bị hủy' }),
      mineRow({ id: 'case-order', scope: 'ORDER' }),
    ], { ...listMeta, total: 2 }));
    const wrapper = await mountPanel({ role: 'technician', inline: true, readOnly: true, orderStatus: 'CANCELLED' });
    const featured = wrapper.get('[data-featured-case="case-appeal"]');
    expect(featured.get('[data-testid="support-case-appeal"]').text()).toBe('Khiếu nại sau hủy');
    expect(featured.text()).not.toContain('Tranh chấp về việc hủy đơn');
    await wrapper.get('[data-testid="support-case-show-all"]').trigger('click');
    const compact = wrapper.findAll('[data-compact="true"]');
    expect(compact).toHaveLength(1);
    expect(compact[0].find('[data-testid="support-case-appeal"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists existing complaints with the resolution outcome once decided', async () => {
    apiClientMock.get.mockResolvedValueOnce(
      envelope(
        [
          mineRow({ status: 'resolved', resolutionReason: 'Đã yêu cầu kỹ thuật viên sửa lại miễn phí.' }),
        ],
        listMeta,
      ),
    );
    const wrapper = await mountPanel({ orderStatus: 'COMPLETED', completedAt: new Date().toISOString() });

    expect(wrapper.text()).toContain('Chất lượng sửa chữa chưa đạt');
    expect(wrapper.text()).toContain('Đã giải quyết');
    expect(wrapper.text()).toContain('Đã yêu cầu kỹ thuật viên sửa lại miễn phí.');
    wrapper.unmount();
  });

  it('inline (technician job page): hidden until a report exists, the page opens the form', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([], { ...listMeta, total: 0, totalPages: 0 }));
    const wrapper = await mountPanel({ role: 'technician', inline: true });

    expect(wrapper.text()).toBe('');
    (wrapper.vm as unknown as { openForm: () => void }).openForm();
    await flushPromises();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.find('#complaint-type').exists()).toBe(true);
    wrapper.unmount();

    apiClientMock.get.mockResolvedValueOnce(envelope([mineRow({ caseType: 'conduct' })], listMeta));
    const withCase = await mountPanel({ role: 'technician', inline: true });
    expect(withCase.text()).toContain('Báo cáo đã gửi');
    expect(withCase.text()).toContain('Thái độ hoặc hành vi của khách hàng');
    // No second "Báo cáo vấn đề" button: the job page menu already has it.
    expect(withCase.findAll('button').some((b) => b.text().includes('Báo cáo vấn đề'))).toBe(false);
    withCase.unmount();
  });

  it('titles the card "Hỗ trợ đơn này" and says who each case waits for, without an open case\'s reasoning', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([
      mineRow({ id: 'case-1', status: 'in_review', resolutionReason: 'Ghi chú nội bộ', waitingOn: 'fixhome', nextStep: 'BEING_HANDLED' }),
      mineRow({ id: 'case-2', status: 'open' }),
    ], listMeta));
    const wrapper = await mountPanel();
    expect(wrapper.text()).toContain('Hỗ trợ đơn này');
    await wrapper.get('[data-testid="support-case-show-all"]').trigger('click');
    const progress = wrapper.findAll('[data-testid="support-case-progress"]').map((p) => p.text());
    expect(progress).toEqual(['FixHome đang xử lý', 'Đang chờ FixHome tiếp nhận']);
    expect(wrapper.text()).not.toContain('Ghi chú nội bộ');
    wrapper.unmount();
  });

  it('shows the page\'s rebook action only on a case waiting for the customer\'s new booking', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([
      mineRow({ status: 'resolved', resolutionReason: 'Đóng đơn để đặt lịch mới.', waitingOn: 'customer', nextStep: 'CONFIRM_REBOOK' }),
    ], listMeta));
    const wrapper = mount(OrderComplaintPanel, {
      props: { orderId: 'order-1', orderStatus: 'CANCELLED' },
      slots: { rebook: '<button type="button">Đặt lịch mới</button>' },
      attachTo: document.body,
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="support-case-rebook"]').text()).toContain('Đặt lịch mới');
    expect(wrapper.text()).toContain('Đang chờ bạn chọn lịch hẹn mới');
    expect(wrapper.text()).toContain('Đóng đơn để đặt lịch mới.');
    wrapper.unmount();
  });

  it('blocks an empty description and does not call the API', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([], { ...listMeta, total: 0, totalPages: 0 }));
    const wrapper = await mountPanel();

    await wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.trigger('click');
    await wrapper.get('#complaint-reason').setValue('   ');
    const submit = wrapper.findAll('button').filter((b) => b.text().includes('Gửi khiếu nại')).at(-1)!;
    await submit.trigger('click');

    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Vui lòng mô tả vấn đề');
    wrapper.unmount();
  });

  it('submits once with the chosen type, the description and the urgent flag, then reloads', async () => {
    apiClientMock.get
      .mockResolvedValueOnce(envelope([], { ...listMeta, total: 0, totalPages: 0 }))
      .mockResolvedValueOnce(envelope([mineRow({ isUrgent: true })], listMeta));
    apiClientMock.post.mockResolvedValueOnce(envelope(mineRow({ isUrgent: true }), undefined, 201));
    const wrapper = await mountPanel();

    await wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.trigger('click');
    await wrapper.get('#complaint-type').setValue('property_damage');
    await wrapper.get('#complaint-reason').setValue('Thợ làm vỡ gạch ốp tường trong lúc khoan');
    await wrapper.get('input[type="checkbox"]').setValue(true);
    const submit = wrapper.findAll('button').filter((b) => b.text().includes('Gửi khiếu nại')).at(-1)!;
    await submit.trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(apiClientMock.post).toHaveBeenCalledWith('/support/cases', {
      caseType: 'property_damage',
      reason: 'Thợ làm vỡ gạch ốp tường trong lúc khoan',
      serviceOrderId: 'order-1',
      isUrgent: true,
    });
    expect(wrapper.text()).toContain('Đã gửi khiếu nại');
    expect(wrapper.find('#complaint-reason').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the Backend rejection and keeps the form open', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([], { ...listMeta, total: 0, totalPages: 0 }));
    apiClientMock.post.mockRejectedValueOnce({
      response: { data: { message: 'Bạn đang có quá nhiều khiếu nại chưa xử lý cho đơn này.' } },
    });
    const wrapper = await mountPanel();

    await wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!.trigger('click');
    await wrapper.get('#complaint-reason').setValue('Kỹ thuật viên đòi thêm tiền ngoài báo giá');
    const submit = wrapper.findAll('button').filter((b) => b.text().includes('Gửi khiếu nại')).at(-1)!;
    await submit.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('quá nhiều khiếu nại');
    expect(wrapper.find('#complaint-reason').exists()).toBe(true);
    wrapper.unmount();
  });

  it('disables the button once the completion window has closed', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([], { ...listMeta, total: 0, totalPages: 0 }));
    const wrapper = await mountPanel({
      orderStatus: 'COMPLETED',
      completedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    });

    const button = wrapper.findAll('button').find((b) => b.text() === 'Gửi khiếu nại')!;
    expect(button.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('không còn nhận khiếu nại');
    wrapper.unmount();
  });
});

describe('C06 follow-up on a closed case', () => {
  const CLOSED = '11111111-1111-4111-8111-111111111111';
  const NEW = '22222222-2222-4222-8222-222222222222';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const closed = (over: Record<string, unknown> = {}) => mineRow({ id: CLOSED, status: 'resolved', resolutionReason: 'Đã xử lý xong', canFollowUp: true, ...over });
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
  });
  const mountPanel = async (rows: unknown[], props: Record<string, unknown> = {}) => {
    apiClientMock.get.mockResolvedValue(envelope(rows, listMeta));
    const wrapper = mount(OrderComplaintPanel, { props: { orderId: 'order-1', orderStatus: 'UNDER_REPAIR', ...props }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  };
  const fill = async (wrapper: Awaited<ReturnType<typeof mountPanel>>) => {
    await wrapper.get('[data-testid="support-follow-up-open"]').trigger('click');
    await wrapper.get('[data-testid="support-follow-up-reason"]').setValue('Vòi nước lại rò rỉ sau một tuần');
    await wrapper.get('[data-testid="support-follow-up-form"]').trigger('submit');
    await flushPromises();
  };

  it('uses the closed case capability independently of the order read-only mode', async () => {
    expect((await mountPanel([closed({ canFollowUp: false })])).find('[data-testid="support-follow-up-open"]').exists()).toBe(false);
    expect((await mountPanel([closed({ status: 'in_review', canFollowUp: true })])).find('[data-testid="support-follow-up-open"]').exists()).toBe(false);
    expect((await mountPanel([closed()], { readOnly: true })).find('[data-testid="support-follow-up-open"]').exists()).toBe(true);
    expect((await mountPanel([closed()])).find('[data-testid="support-follow-up-open"]').exists()).toBe(true);
  });

  it('sends the follow-up and pins the new case with its parent link', async () => {
    const wrapper = await mountPanel([closed()]);
    apiClientMock.post.mockResolvedValueOnce(envelope({ ...mineRow({ id: NEW, parentCaseId: CLOSED }), reused: false }, { replayed: false }, 201));
    apiClientMock.get.mockResolvedValue(envelope([mineRow({ id: NEW, parentCaseId: CLOSED }), closed({ canFollowUp: false })], listMeta));
    await fill(wrapper);
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/support/cases/mine/${CLOSED}/follow-up`);
    expect(body).toMatchObject({ caseType: expect.any(String), reason: 'Vòi nước lại rò rỉ sau một tuần' });
    expect(body.commandId).toMatch(UUID);
    expect(wrapper.text()).toContain('Đã gửi yêu cầu tiếp nối #22222222');
    expect(wrapper.get('[data-pinned="true"]').text()).toContain('Tiếp nối yêu cầu #11111111');
    wrapper.unmount();
  });

  it('reused: says the existing request is open instead of a new one', async () => {
    const wrapper = await mountPanel([closed()]);
    apiClientMock.post.mockResolvedValueOnce(envelope({ ...mineRow({ id: NEW, parentCaseId: CLOSED }), reused: true }, { replayed: false }, 201));
    await fill(wrapper);
    expect(wrapper.text()).toContain('Đã có yêu cầu #22222222 đang mở');
    expect(wrapper.text()).not.toContain('Đã gửi yêu cầu tiếp nối');
    wrapper.unmount();
  });

  it('400 shows the server reason; 409 unavailable reads the list again', async () => {
    const wrapper = await mountPanel([closed()]);
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 400, data: { error: { code: 'VALIDATION_FAILED', message: 'Kỹ thuật viên chưa check-in hợp lệ.' } } } });
    await fill(wrapper);
    expect(wrapper.get('[data-testid="support-follow-up-error"]').text()).toContain('Kỹ thuật viên chưa check-in hợp lệ.');
    const reads = apiClientMock.get.mock.calls.length;
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } } } });
    await wrapper.get('[data-testid="support-follow-up-reason"]').setValue('Vòi nước lại rò rỉ sau hai tuần');
    await wrapper.get('[data-testid="support-follow-up-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.get.mock.calls.length).toBeGreaterThan(reads);
    wrapper.unmount();
  });
});
