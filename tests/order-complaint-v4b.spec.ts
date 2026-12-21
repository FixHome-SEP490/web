import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { h } from 'vue';

// V4b W3: one case in full with its thread, the others behind "Xem tất cả yêu cầu (n)" (n from the server's
// meta.total), paged and merged by id. A pinned case that failed once is upserted by a later good read, and a list
// error keeps the cases already read with a "Tải lại" button instead of looking empty.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const socket = vi.hoisted(() => ({ handlers: [] as Array<Record<string, (...args: unknown[]) => void>> }));
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handler: Record<string, (...args: unknown[]) => void>) => {
      socket.handlers.push(handler);
      return () => { socket.handlers = socket.handlers.filter(item => item !== handler); };
    },
  },
}));

import OrderComplaintPanel from '../src/components/customer/OrderComplaintPanel.vue';

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, caseType: 'quality', status: 'resolved', bookingId: 'booking-1', serviceOrderId: 'order-1',
  reason: `Lý do ${id}`, description: null, resolutionReason: null, evidenceRefs: null,
  isUrgent: false, respondBy: null, resolvedAt: null,
  createdAt: '2026-12-21T08:00:00.000Z', updatedAt: '2026-12-21T08:00:00.000Z', ...overrides,
});
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const meta = (total: number, page = 1) => ({ page, limit: 20, total, totalPages: Math.ceil(total / 20) });
const settle = async () => { await new Promise(resolve => setTimeout(resolve, 200)); await flushPromises(); };
function caseUpdated(caseId: string) {
  for (const handler of socket.handlers) handler.onSupportCaseUpdated?.({ caseId, version: 2, at: '2026-12-21T08:01:00.000Z' });
}

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(OrderComplaintPanel, {
    props: { orderId: 'order-1', orderStatus: 'COMPLETED', readOnly: true, ...props },
    slots: { 'case-extra': ({ item }: { item: { id: string } }) => h('div', { 'data-testid': 'case-thread', 'data-case': item.id }) },
  });
}

describe('OrderComplaintPanel V4b one case at a time', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    socket.handlers = [];
    setActivePinia(createPinia());
  });

  it('shows one case in full with the only thread; the rest behind "Xem tất cả yêu cầu (n)"', async () => {
    apiClientMock.get.mockResolvedValue(envelope([
      row('case-old-1'), row('case-wait', { status: 'open', waitingOn: 'customer', nextStep: 'CONFIRM_REBOOK' }), row('case-old-2'),
    ], meta(3)));
    const wrapper = mountPanel();
    await flushPromises();
    // The case waiting for the customer comes first, alone with its thread.
    expect(wrapper.findAll('[data-testid="case-thread"]').map(t => t.attributes('data-case'))).toEqual(['case-wait']);
    expect(wrapper.findAll('[data-testid="support-case-item"]')).toHaveLength(1);
    const toggle = wrapper.get('[data-testid="support-case-show-all"]');
    expect(toggle.text()).toBe('Xem tất cả yêu cầu (3)');
    expect(toggle.attributes('aria-expanded')).toBe('false');

    await toggle.trigger('click');
    const compact = wrapper.findAll('[data-compact="true"]');
    expect(compact).toHaveLength(2);
    // Picking another case moves the single thread to it; still one composer on the card.
    await compact[1].get('[data-testid="support-case-select"]').trigger('click');
    expect(wrapper.findAll('[data-testid="case-thread"]').map(t => t.attributes('data-case'))).toEqual(['case-old-2']);
    wrapper.unmount();
  });

  it('has no "Xem tất cả" with a single case', async () => {
    apiClientMock.get.mockResolvedValue(envelope([row('case-1')], meta(1)));
    const wrapper = mountPanel();
    await flushPromises();
    expect(wrapper.find('[data-testid="support-case-show-all"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('pages with "Xem thêm" and merges by id, never doubling a case already on the card', async () => {
    const first = Array.from({ length: 20 }, (_, i) => row(`case-${i + 1}`));
    apiClientMock.get.mockImplementation(async (_url: string, config?: { params?: Record<string, unknown> }) => {
      if (config?.params?.page === 2) return envelope([row('case-20'), row('case-21'), row('case-other', { serviceOrderId: 'order-9' })], meta(22, 2));
      return envelope(first, meta(22));
    });
    const wrapper = mountPanel();
    await flushPromises();
    expect(apiClientMock.get.mock.calls[0][1]).toEqual({ params: { serviceOrderId: 'order-1', limit: 20 } });
    await wrapper.get('[data-testid="support-case-show-all"]').trigger('click');
    expect(wrapper.get('[data-testid="support-case-show-all"]').text()).toBe('Thu gọn danh sách yêu cầu');
    await wrapper.get('[data-testid="support-case-more"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get.mock.calls.at(-1)![1]).toEqual({ params: { serviceOrderId: 'order-1', limit: 20, page: 2 } });
    const ids = wrapper.findAll('[data-testid="support-case-item"]').map(item => item.text());
    expect(ids).toHaveLength(21);
    expect(wrapper.text()).not.toContain('case-other');
    expect(wrapper.find('[data-testid="support-case-more"]').exists()).toBe(false); // page 2 of 2 read: nothing more to ask
    wrapper.unmount();
  });

  it('upserts a pinned case whose first read failed when a later read succeeds, and clears only its error', async () => {
    let pinnedFails = true;
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/cases/mine/case-pin') {
        if (pinnedFails) throw { response: { status: 503 } };
        return envelope(row('case-pin', { status: 'open', reason: 'Ca từ thông báo' }));
      }
      return envelope([row('case-a')], meta(1));
    });
    const wrapper = mountPanel({ focusCaseId: 'case-pin' });
    await flushPromises();
    expect(wrapper.find('[data-testid="support-receipt-retry"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Lý do case-a');

    pinnedFails = false;
    caseUpdated('case-pin');
    await settle();
    expect(wrapper.find('[data-testid="support-receipt-retry"]').exists()).toBe(false);
    const featured = wrapper.get('[data-featured-case]');
    expect(featured.attributes('data-featured-case')).toBe('case-pin');
    expect(featured.text()).toContain('Ca từ thông báo');
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a failed pinned refresh does not turn into a list error', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/cases/mine/case-pin') throw { response: { status: 503 } };
      return envelope([row('case-a')], meta(1));
    });
    const wrapper = mountPanel({ focusCaseId: 'case-pin' });
    await flushPromises();
    caseUpdated('case-pin');
    await settle();
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="support-receipt-retry"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Lý do case-a');
    wrapper.unmount();
  });

  it('a list error offers "Tải lại" and is not shown as an empty list', async () => {
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 503 } });
    const wrapper = mountPanel({ readOnly: false, orderStatus: 'UNDER_REPAIR' });
    await flushPromises();
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Bạn chưa gửi khiếu nại nào');

    apiClientMock.get.mockResolvedValue(envelope([row('case-a')], meta(1)));
    await wrapper.get('[data-testid="support-list-reload"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Lý do case-a');
    wrapper.unmount();
  });

  it('a refresh error keeps the cases already read on screen, with "Tải lại"', async () => {
    let fail = false;
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/cases/mine/case-a' && fail) throw { response: { status: 503 } };
      return envelope([row('case-a', { status: 'open' })], meta(1));
    });
    const wrapper = mountPanel();
    await flushPromises();
    fail = true;
    caseUpdated('case-a');
    await settle();
    expect(wrapper.find('[data-testid="support-list-error"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Lý do case-a');
    wrapper.unmount();
  });

  it('tells the page when its featured case shows the rebook action, and not after a list error', async () => {
    apiClientMock.get.mockResolvedValue(envelope([row('case-r', { status: 'resolved', waitingOn: 'customer', nextStep: 'CONFIRM_REBOOK' })], meta(1)));
    const wrapper = mount(OrderComplaintPanel, {
      props: { orderId: 'order-1', orderStatus: 'CANCELLED' },
      slots: { rebook: () => h('button', { 'data-testid': 'rebook' }, 'Đặt lịch mới') },
    });
    await flushPromises();
    expect(wrapper.findAll('[data-testid="rebook"]')).toHaveLength(1);
    expect(wrapper.emitted('case-rebook')!.at(-1)).toEqual([true]);
    apiClientMock.get.mockRejectedValue({ response: { status: 503 } });
    await (wrapper.vm as unknown as { reload: () => Promise<void> }).reload();
    await flushPromises();
    expect(wrapper.emitted('case-rebook')!.at(-1)).toEqual([false]);
    wrapper.unmount();
  });
});
