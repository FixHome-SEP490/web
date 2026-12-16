import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// The technician reports an order late (PO 31/10/2026); a visit is answered as a whole (16/12/2026).
const { decideDelay, getOrder } = vi.hoisted(() => ({ decideDelay: vi.fn(), getOrder: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { decideDelay, getOrder } }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
import CustomerDelayNoticeCard from '../src/components/customer/CustomerDelayNoticeCard.vue';
import type { ServiceOrderItem } from '../src/api/orders.api';
import { activeDelayNotice, isDelayUnanswered, visitDelayedOrder } from '../src/utils/customer-delay-notice';

enableAutoUnmount(afterEach);

const notice = { minutes: 60, noticedAt: '2030-01-01T01:00:00.000Z', decision: null, reasonCode: 'repair_longer', waitUntil: null };
const order = (extra: object = {}, noticeExtra: object = {}) => ({
  id: 'o1', bookingId: 'b1', status: 'ACCEPTED', technician: { id: 't1' }, delayNotice: { ...notice, ...noticeExtra }, ...extra,
}) as unknown as ServiceOrderItem;
const refresh = vi.fn();
const mountCard = (props: object = {}) => mount(CustomerDelayNoticeCard, {
  props: { order: order(), refresh, ...props }, global: { stubs: { Teleport: true, Transition: false } },
});
const confirm = (w: ReturnType<typeof mountCard>, label: string) =>
  w.get('[role="dialog"]').findAll('button').find(b => b.text() === label)!.trigger('click');

describe('customer delay notice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setActivePinia(createPinia());
    refresh.mockResolvedValue(undefined);
    decideDelay.mockResolvedValue(undefined);
  });

  it('stops asking once the technician arrived, left or started the repair', () => {
    expect(isDelayUnanswered(order())).toBe(true);
    expect(isDelayUnanswered(order({}, { decision: 'wait' }))).toBe(false);
    for (const extra of [{ arrivalVerified: true, status: 'EN_ROUTE' }, { technician: undefined }, { status: 'UNDER_REPAIR' }, { status: 'CANCELLED' }, { delayNotice: null }]) {
      expect(activeDelayNotice(order(extra))).toBeNull();
    }
  });

  it('asks a visit about its newest notice only, and never once the technician is there', () => {
    const waiting = order({ id: 'o1' }, { decision: 'wait' });
    const older = order({ id: 'o2' }, { noticedAt: '2030-01-01T00:30:00.000Z' });
    const silent = order({ id: 'o3', delayNotice: null });
    expect(visitDelayedOrder([silent, older, waiting])?.id).toBe('o1');
    expect(visitDelayedOrder([older, silent])?.id).toBe('o2');
    expect(visitDelayedOrder([older, order({ id: 'o4', status: 'EN_ROUTE', arrivalVerified: true, delayNotice: null })])).toBeNull();
  });

  it('sends "wait" without a dialog and shows the hour read back from the server', async () => {
    getOrder.mockResolvedValue(order({}, { decision: 'wait', waitUntil: '2099-01-01T08:30:00.000Z' }));
    const w = mountCard();
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await flushPromises();
    expect(decideDelay).toHaveBeenCalledExactlyOnceWith('o1', 'wait');
    expect(w.get('[data-testid="delay-waiting"]').text()).toContain('15:30');
    expect(w.find('[data-testid="delay-choice-wait"]').exists()).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('cancels only after a confirmation that names the whole visit, and offers no switch there', async () => {
    getOrder.mockResolvedValue(order({ status: 'CANCELLED' }, { decision: 'cancel' }));
    const w = mountCard({ inVisit: true });
    expect(w.find('[data-testid="delay-choice-switch"]').exists()).toBe(false);
    expect(w.find('[data-testid="delay-support"]').exists()).toBe(true);
    await w.get('[data-testid="delay-choice-cancel"]').trigger('click');
    expect(decideDelay).not.toHaveBeenCalled();
    expect(w.get('[role="dialog"]').text()).toContain('Tất cả thiết bị trong lượt bị hủy');
    await confirm(w, 'Hủy cả lượt');
    await flushPromises();
    expect(decideDelay).toHaveBeenCalledExactlyOnceWith('o1', 'cancel');
  });

  it('moves on to choosing a technician only when the server recorded the switch', async () => {
    getOrder.mockResolvedValue(order({ technician: undefined }, { decision: 'switch' }));
    const w = mountCard();
    await w.get('[data-testid="delay-choice-switch"]').trigger('click');
    await confirm(w, 'Chọn kỹ thuật viên khác');
    await flushPromises();
    expect(w.emitted('switched')).toHaveLength(1);
  });

  it('keeps an unknown result locked and checks it by reading, never by sending again', async () => {
    decideDelay.mockRejectedValue(new Error('network'));
    getOrder.mockRejectedValueOnce(new Error('network'));
    const w = mountCard();
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="delay-error"]').text()).toContain('Chưa xác nhận được kết quả');
    expect(w.get('[data-testid="delay-choice-cancel"]').attributes('disabled')).toBeDefined();
    getOrder.mockResolvedValue(order({}, { decision: 'wait' }));
    await w.get('[data-testid="delay-check"]').trigger('click');
    await flushPromises();
    expect(decideDelay).toHaveBeenCalledOnce();
    expect(w.find('[data-testid="delay-waiting"]').exists()).toBe(true);
  });

  it('keeps the message and the lock when the page reads the same order again', async () => {
    decideDelay.mockRejectedValue({ response: { status: 409, data: { error: { message: 'Lượt sửa không còn ở trạng thái chờ kỹ thuật viên tới.' } } } });
    getOrder.mockResolvedValue(order());
    const w = mountCard();
    refresh.mockImplementation(() => w.setProps({ order: order() }));
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="delay-error"]').text()).toContain('không còn ở trạng thái chờ');

    decideDelay.mockRejectedValue(new Error('network'));
    getOrder.mockRejectedValue(new Error('network'));
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await flushPromises();
    await w.setProps({ order: order() });
    expect(w.find('[data-testid="delay-check"]').exists()).toBe(true);
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await flushPromises();
    expect(decideDelay).toHaveBeenCalledTimes(2);
  });

  it('drops a late answer for an order no longer on screen', async () => {
    let finish!: () => void;
    decideDelay.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const w = mountCard();
    await w.get('[data-testid="delay-choice-wait"]').trigger('click');
    await w.setProps({ order: order({ id: 'o2' }) });
    finish();
    await flushPromises();
    expect(getOrder).not.toHaveBeenCalled();
    expect(w.find('[data-testid="delay-choice-wait"]').exists()).toBe(true);
  });

  it('says the agreed hour has passed and offers support', async () => {
    const w = mountCard({ order: order({}, { decision: 'wait', waitUntil: '2020-01-01T08:30:00.000Z' }) });
    expect(w.find('[data-testid="delay-overdue"]').exists()).toBe(true);
    await w.get('[data-testid="delay-support"]').trigger('click');
    expect(w.emitted('support')).toHaveLength(1);
  });
});
