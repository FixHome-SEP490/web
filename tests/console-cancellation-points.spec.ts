import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';

// PO 09/10/2026: cancelling costs reputation points by itself, so the page no
// longer asks the manager to confirm or waive a violation. It shows what each
// cancellation cost and keeps the Priority Boost for the technician.
const { getCancellationsPage, reviewCancellation } = vi.hoisted(() => ({
  getCancellationsPage: vi.fn(),
  reviewCancellation: vi.fn(),
}));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getCancellationsPage, reviewCancellation } }));

import ConsoleCancellationsPage from '../src/pages/console/ConsoleCancellationsPage.vue';

const pageOf = <T>(rows: T[]) => ({ items: rows, total: rows.length, page: 1, pageSize: 20 });

const cancellation = (overrides: Record<string, unknown> = {}) => ({
  id: 'c1',
  serviceOrderId: 'order-1',
  actor: 'customer',
  actorUserId: 'user-1',
  reason: 'Đổi ý',
  stateAtCancel: 'accepted',
  strikeApplied: false,
  compensationStatus: 'pending_review',
  reviewedByUserId: null,
  createdAt: '2026-10-01T10:00:00Z',
  actorName: 'Khách Hàng 1',
  orderCode: 'FH-20261001-AAAA0001',
  reputationDelta: -10,
  ...overrides,
});

const mountPage = async (): Promise<VueWrapper> => {
  const wrapper = mount(ConsoleCancellationsPage, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
};

describe('Cancellations cost points by themselves (console)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('alert', vi.fn());
  });

  it('shows what each cancellation cost and offers no manual violation', async () => {
    getCancellationsPage.mockResolvedValue(pageOf([
      cancellation(),
      cancellation({ id: 'staff', actor: 'service_manager', actorName: 'Quản lý', reputationDelta: null }),
    ]));
    const wrapper = await mountPage();
    const labels = wrapper.findAll('[data-testid="cancellation-points"]').map((cell) => cell.text());
    expect(labels).toEqual(['Trừ 10 điểm uy tín', 'Không trừ điểm']);
    expect(wrapper.text()).not.toContain('Xác nhận vi phạm');
    expect(wrapper.text()).not.toContain('Miễn Strike');
    expect(wrapper.text()).not.toContain('Strike vi phạm');
  });

  it('offers Boost only for a customer who cancelled after the technician checked in (BRX-034)', async () => {
    getCancellationsPage.mockResolvedValue(pageOf([
      cancellation({ id: 'after-arrival', stateAtCancel: 'under_repair' }),
      cancellation({ id: 'before-arrival', stateAtCancel: 'en_route' }),
      cancellation({ id: 'tech', actor: 'technician', stateAtCancel: 'under_repair' }),
      cancellation({ id: 'staff', actor: 'service_manager', stateAtCancel: 'under_repair' }),
    ]));
    const wrapper = await mountPage();
    expect(wrapper.findAll('button').filter((b) => b.text() === 'Cấp Boost')).toHaveLength(1);
  });

  it('follows the server on Boost, including a manager cancellation at the customer request (PO 09/12/2026)', async () => {
    getCancellationsPage.mockResolvedValue(pageOf([
      cancellation({ id: 'for-customer', actor: 'service_manager', stateAtCancel: 'en_route', reason: 'Theo yêu cầu của khách: Khách gọi nhờ huỷ', boostEligible: true }),
      cancellation({ id: 'plain-staff', actor: 'service_manager', stateAtCancel: 'en_route', boostEligible: false }),
      cancellation({ id: 'server-says-no', stateAtCancel: 'under_repair', boostEligible: false }),
    ]));
    reviewCancellation.mockResolvedValue(cancellation({ id: 'for-customer', reviewedByUserId: 'sm-1', boostEligible: false }));
    const wrapper = await mountPage();
    const boosts = wrapper.findAll('button').filter((b) => b.text() === 'Cấp Boost');
    expect(boosts).toHaveLength(1);
    await boosts[0].trigger('click');
    await flushPromises();
    expect(reviewCancellation).toHaveBeenCalledWith('for-customer', { grantPriorityBoost: true });
    expect(wrapper.text()).toContain('Đã xử lý');
  });

  it('treats a missing amount as nothing deducted', async () => {
    getCancellationsPage.mockResolvedValue(pageOf([cancellation({ reputationDelta: undefined })]));
    const wrapper = await mountPage();
    expect(wrapper.get('[data-testid="cancellation-points"]').text()).toBe('Không trừ điểm');
  });

  it('still grants a Priority Boost after a verified arrival, sending only that decision', async () => {
    getCancellationsPage.mockResolvedValue(pageOf([cancellation({ stateAtCancel: 'under_repair' })]));
    reviewCancellation.mockResolvedValue(cancellation({ reviewedByUserId: 'sm-1' }));
    const wrapper = await mountPage();
    await wrapper.findAll('button').find((b) => b.text().includes('Cấp Boost'))!.trigger('click');
    await flushPromises();
    expect(reviewCancellation).toHaveBeenCalledWith('c1', { grantPriorityBoost: true });
    expect(wrapper.text()).toContain('Đã xử lý');
  });
});
