import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import OrderReturnDialog from '../src/components/console/OrderReturnDialog.vue';
import type { PartReturnLineItem } from '../src/utils/order-part-returns';

const getReturnRequests = vi.hoisted(() => vi.fn());
vi.mock('../src/api/part-requests.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/part-requests.api')>()),
  partRequestsApi: { getReturnRequests },
}));

const item = (patch: Partial<PartReturnLineItem>) => ({
  partRequestItemId: 'item-1', maxAcceptQty: 0, pendingRequestQty: 0, outstandingQty: 2, raw: { orderId: 'order-1' }, ...patch,
}) as PartReturnLineItem;
const stubs = {
  PartReturnReviewModal: { props: ['isOpen', 'requestRow'], template: '<div data-testid="review" :data-request="requestRow?.id" :data-open="isOpen" />' },
  PartReturnProcessModal: { props: ['isOpen', 'item'], template: '<div data-testid="process" />' },
};

describe('OrderReturnDialog', () => {
  it('reviews the oldest waiting request of a line that has one', async () => {
    getReturnRequests.mockResolvedValue({ data: [
      { id: 'late', partRequestItemId: 'item-1', createdAt: '2026-12-06T10:00:00Z' },
      { id: 'other-line', partRequestItemId: 'item-2', createdAt: '2026-12-06T08:00:00Z' },
      { id: 'early', partRequestItemId: 'item-1', createdAt: '2026-12-06T09:00:00Z' },
    ] });
    const wrapper = mount(OrderReturnDialog, { props: { isOpen: true, item: item({ pendingRequestQty: 3 }) }, global: { stubs } });
    await flushPromises();
    expect(getReturnRequests).toHaveBeenCalledWith({ status: 'PENDING', orderId: 'order-1', pageSize: 100 });
    expect(wrapper.get('[data-testid="review"]').attributes('data-request')).toBe('early');
    expect(wrapper.find('[data-testid="process"]').exists()).toBe(false);
  });

  it('keeps the ledger receive form for a line without a waiting request', async () => {
    getReturnRequests.mockClear();
    const wrapper = mount(OrderReturnDialog, { props: { isOpen: true, item: item({ maxAcceptQty: 1 }) }, global: { stubs } });
    await flushPromises();
    expect(getReturnRequests).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="process"]').exists()).toBe(true);
  });

  it('says so when the waiting request cannot be found', async () => {
    getReturnRequests.mockResolvedValue({ data: [] });
    const wrapper = mount(OrderReturnDialog, { props: { isOpen: true, item: item({ pendingRequestQty: 1 }) }, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Không thấy yêu cầu đang chờ');
  });
});
