import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// V3 A03 (S08): a case opened while the party stands on the order (or booking) page shows up after a valid
// invalidation; it is read with the party's own permission and kept only when it belongs to that page.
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

const mineRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'case-1', caseType: 'quality', status: 'open', bookingId: 'booking-1', serviceOrderId: 'order-1',
  reason: 'Vòi nước vẫn rò rỉ sau khi sửa', description: null, resolutionReason: null, evidenceRefs: null,
  isUrgent: false, respondBy: null, resolvedAt: null,
  createdAt: '2026-12-21T08:00:00.000Z', updatedAt: '2026-12-21T08:00:00.000Z', ...overrides,
});
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const emptyList = envelope([], { page: 1, limit: 20, total: 0, totalPages: 0 });

function caseUpdated(caseId: string) {
  for (const handler of socket.handlers) handler.onSupportCaseUpdated?.({ caseId, version: 1, at: '2026-12-21T08:01:00.000Z' });
}
const settle = async () => { await new Promise(resolve => setTimeout(resolve, 200)); await flushPromises(); };

describe('OrderComplaintPanel V3 A03 (S08) new case on an open page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    socket.handlers = [];
    setActivePinia(createPinia());
  });

  it('adds a case just opened on this order, and ignores one on another order or not readable', async () => {
    const byId: Record<string, () => Promise<unknown>> = {
      'case-new': async () => envelope(mineRow({ id: 'case-new', reason: 'Hồ sơ vừa mở cho đơn này' })),
      'case-other': async () => envelope(mineRow({ id: 'case-other', serviceOrderId: 'order-2', reason: 'Hồ sơ của đơn khác' })),
      'case-hidden': async () => { throw { response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } }; },
    };
    apiClientMock.get.mockImplementation((url: string) => {
      const id = url.match(/^\/support\/cases\/mine\/([^/]+)$/)?.[1];
      return id ? byId[id]() : Promise.resolve(emptyList);
    });
    const wrapper = mount(OrderComplaintPanel, { props: { orderId: 'order-1', orderStatus: 'UNDER_REPAIR' } });
    await flushPromises();
    expect(wrapper.text()).not.toContain('Hồ sơ vừa mở');

    caseUpdated('case-other');
    caseUpdated('case-hidden');
    await settle();
    expect(wrapper.text()).not.toContain('Hồ sơ của đơn khác');
    expect(wrapper.text()).not.toContain('Chưa cập nhật được tiến độ');

    caseUpdated('case-new');
    await settle();
    expect(wrapper.text()).toContain('Hồ sơ vừa mở cho đơn này');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('adds a booking-only case on the booking page', async () => {
    apiClientMock.get.mockImplementation((url: string) => url === '/support/cases/mine/case-b'
      ? Promise.resolve(envelope(mineRow({ id: 'case-b', serviceOrderId: null, caseType: 'matching_exhausted', reason: 'Chưa tìm được thợ cho lịch này' })))
      : Promise.resolve(emptyList));
    const wrapper = mount(OrderComplaintPanel, { props: { bookingId: 'booking-1', orderStatus: '', readOnly: true } });
    await flushPromises();
    caseUpdated('case-b');
    await settle();
    expect(wrapper.text()).toContain('Chưa tìm được thợ cho lịch này');
    wrapper.unmount();
  });

  it('drops the answer for the previous order after the page switches order', async () => {
    let release: (value: unknown) => void = () => undefined;
    apiClientMock.get.mockImplementation((url: string) => url === '/support/cases/mine/case-late'
      ? new Promise(resolve => { release = resolve; })
      : Promise.resolve(emptyList));
    const wrapper = mount(OrderComplaintPanel, { props: { orderId: 'order-1', orderStatus: 'UNDER_REPAIR' } });
    await flushPromises();
    caseUpdated('case-late');
    await settle();
    await wrapper.setProps({ orderId: 'order-2' });
    await flushPromises();
    release(envelope(mineRow({ id: 'case-late', serviceOrderId: 'order-1', reason: 'Hồ sơ của đơn trước' })));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Hồ sơ của đơn trước');
    wrapper.unmount();
  });

  it('V3 bookingId filter: lists the booking own cases and still checks each row before showing it', async () => {
    apiClientMock.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/support/cases/mine') {
        expect(config?.params).toEqual({ bookingId: 'booking-1', limit: 20 });
        return Promise.resolve(envelope([
          mineRow({ id: 'case-b1', serviceOrderId: null, caseType: 'matching_exhausted', reason: 'Ca của lịch này' }),
          mineRow({ id: 'case-b2', bookingId: 'booking-2', serviceOrderId: null, caseType: 'matching_exhausted', reason: 'Ca của lịch khác' }),
        ], { page: 1, limit: 20, total: 2, totalPages: 1 }));
      }
      return Promise.resolve(emptyList);
    });
    const wrapper = mount(OrderComplaintPanel, { props: { bookingId: 'booking-1', orderStatus: '', readOnly: true, hideEmpty: true } });
    await flushPromises();
    expect(wrapper.text()).toContain('Hỗ trợ lịch hẹn này');
    expect(wrapper.text()).toContain('Ca của lịch này');
    expect(wrapper.text()).not.toContain('Ca của lịch khác');
    wrapper.unmount();
  });

  it('V3 bookingId filter on an older server (400): no error and no card, as before', async () => {
    apiClientMock.get.mockRejectedValue({ response: { status: 400, data: { error: { code: 'VALIDATION_ERROR' } } } });
    const wrapper = mount(OrderComplaintPanel, { props: { bookingId: 'booking-1', orderStatus: '', readOnly: true, hideEmpty: true } });
    await flushPromises();
    expect(wrapper.html()).not.toContain('Hỗ trợ lịch hẹn này');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
