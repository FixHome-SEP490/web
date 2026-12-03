import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// Bug #335: 3-step completion flow: Technician requests completion -> Customer confirms acceptance -> Payment.
const { getOrder, getInvoice, confirmCompletion } = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getInvoice: vi.fn(),
  confirmCompletion: vi.fn(),
}));
vi.mock('../src/api/orders.api', () => ({
  ordersApi: new Proxy({ getOrder, getInvoice, confirmCompletion } as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? vi.fn().mockRejectedValue(new Error('not needed')),
  }),
}));
vi.mock('../src/api/part-requests.api', () => ({ partRequestsApi: { getByOrderId: vi.fn().mockResolvedValue([]) } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking: vi.fn().mockRejectedValue(new Error('x')) } }));
vi.mock('../src/api/reviews.api', () => ({ reviewsApi: { getByOrder: vi.fn().mockResolvedValue(null) } }));
vi.mock('../src/api/cash-intents.api', () => ({ cashIntentsApi: { get: vi.fn().mockResolvedValue({ cashFirstEnabled: false, intent: null }), create: vi.fn(), cancel: vi.fn() } }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'o1' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  RouterLink: { template: '<a><slot /></a>' },
}));
import CustomerOrderDetailPage from '../src/pages/customer/CustomerOrderDetailPage.vue';

const order = (extra: Record<string, unknown> = {}) => ({
  id: 'o1', code: 'FH-1', status: 'UNDER_REPAIR', paymentStatus: 'UNPAID', grandTotal: 400000,
  completionRequestedAt: '2026-10-09T10:00:00Z', customerConfirmed: false, bookingId: null, ...extra,
});
const mountPage = async () => {
  const w = mount(CustomerOrderDetailPage, { global: { stubs: { RouterLink: true, 'router-link': true, CustomerStopReplaceRequest: true, CustomerCancelledRebookAction: { template: '<button data-testid="cancelled-rebook-action">Đặt lại</button>' }, OrderComplaintPanel: true, WarrantyClaimCard: true, WarrantyClaimModal: true, RebookDialog: true, ChatThread: true } } });
  await flushPromises();
  return w;
};

describe('Customer order after the technician completed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    getInvoice.mockResolvedValue({ id: 'inv-1', grandTotal: 400000 });
  });

  it('TC335-02: asks for acceptance first and hides payment before customer confirmation even when invoice exists', async () => {
    getOrder.mockResolvedValue(order({ customerConfirmed: false }));
    const w = await mountPage();
    expect(w.find('[data-testid="confirm-completion-card"]').exists()).toBe(true);
    expect(w.find('[data-testid="confirm-completion-btn"]').text()).toContain('Xác nhận nghiệm thu');
    expect(w.find('[data-testid="pay-after-completion"]').exists()).toBe(false);
    expect(w.text()).not.toContain('mời bạn thanh toán');
  });

  it('TC335-03 / TC335-04 / TC335-10: confirms acceptance via backend and shows payment only after confirmation', async () => {
    confirmCompletion.mockResolvedValue({ confirmation: { id: 'c1' }, order: order({ customerConfirmed: true }) });
    getOrder.mockResolvedValueOnce(order({ customerConfirmed: false }));
    const w = await mountPage();
    expect(w.find('[data-testid="confirm-completion-card"]').exists()).toBe(true);
    expect(w.find('[data-testid="pay-after-completion"]').exists()).toBe(false);

    getOrder.mockResolvedValue(order({ customerConfirmed: true, paymentStatus: 'UNPAID' }));
    await w.get('[data-testid="confirm-completion-btn"]').trigger('click');
    await flushPromises();

    expect(confirmCompletion).toHaveBeenCalledWith('o1');
    expect(w.find('[data-testid="confirm-completion-card"]').exists()).toBe(false);
    expect(w.find('[data-testid="pay-after-completion"]').exists()).toBe(true);
    expect(w.text()).toContain('Kỹ thuật viên đã hoàn thành, mời bạn thanh toán');
  });

  it('TC335-07: does not ask to pay before technician requests completion or once already paid', async () => {
    getOrder.mockResolvedValue(order({ completionRequestedAt: null, customerConfirmed: false }));
    const beforeCompletion = await mountPage();
    expect(beforeCompletion.find('[data-testid="confirm-completion-card"]').exists()).toBe(false);
    expect(beforeCompletion.find('[data-testid="pay-after-completion"]').exists()).toBe(false);

    getOrder.mockResolvedValue(order({ customerConfirmed: true, paymentStatus: 'PAID' }));
    const paid = await mountPage();
    expect(paid.find('[data-testid="confirm-completion-card"]').exists()).toBe(false);
    expect(paid.find('[data-testid="pay-after-completion"]').exists()).toBe(false);
  });

  it('uses one classified cancelled action and never renders the completed-order legacy CTA', async () => {
    getOrder.mockResolvedValue(order({ status: 'CANCELLED', bookingId: 'b1' }));
    const w = await mountPage();
    expect(w.findAll('[data-testid="cancelled-rebook-action"]')).toHaveLength(1);
    expect(w.find('[data-testid="order-rebook"]').exists()).toBe(false);
    expect(w.findAll('button').filter(button => button.text().includes('Đặt lại thợ'))).toHaveLength(0);
  });
});
