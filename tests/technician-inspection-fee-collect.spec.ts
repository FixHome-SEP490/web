import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

// The quoting technician collects the inspection fee of an order the customer cancelled by refusing the quote.
enableAutoUnmount(afterEach);
const { mockGet, mockPost } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPost: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: { get: mockGet, post: mockPost }, getHttpStatus: (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'old-order' } }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }) }));
import TechnicianJobDetailPage from '../src/pages/technician/TechnicianJobDetailPage.vue';

const historical = { id: 'old-order', code: 'SO-OLD', status: 'CANCELLED', historical: true, createdAt: '2030-01-01T00:00:00Z', completedAt: null, cancelledAt: '2030-01-01T02:00:00Z' };
const feeInvoice = { id: 'inv-fee', serviceOrderId: 'old-order', kind: 'INSPECTION', laborTotal: 50000, partsTotal: 0, grandTotal: 50000, paymentStatus: 'unpaid', items: [] };

function route(invoice: unknown, settlement: unknown = null) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/service-orders/old-order') return { data: { data: historical } };
    if (path === '/service-orders/old-order/invoice') {
      if (invoice instanceof Error || (invoice as { response?: unknown })?.response) throw invoice;
      return { data: { data: invoice } };
    }
    if (path === '/service-orders/old-order/cash-settlement') return { data: { data: settlement } };
    throw new Error('Unexpected endpoint ' + path);
  });
}
const mountPage = async () => {
  const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: { FhCard: true, FhStatusPill: true, FhCostBreakdown: true } } });
  await flushPromises();
  return wrapper;
};

describe('technician inspection fee collection', () => {
  beforeEach(() => { mockGet.mockReset(); mockPost.mockReset(); });

  it('declares the cash of an unpaid INSPECTION invoice once with the server total', async () => {
    route(feeInvoice);
    let finish!: () => void;
    mockPost.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ data: { data: {} } }); }));
    const w = await mountPage();
    const card = w.get('[data-testid="inspection-fee-collect"]');
    expect(card.text()).toContain('Thu phí kiểm tra');
    expect(card.text()).toContain('Khách từ chối báo giá.');
    const button = w.get('[data-testid="inspection-fee-declare"]');
    expect(button.text()).toContain('Tôi đã nhận tiền mặt 50.000 ₫');
    await button.trigger('click');
    await button.trigger('click');
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith('/service-orders/old-order/cash-settlement/declare', { declaredAmount: 50000 });
    finish();
    await flushPromises();
    expect(w.get('[data-testid="inspection-fee-declared"]').text()).toBe('Đã báo nhận tiền mặt, chờ khách xác nhận');
    expect(w.get('[data-testid="inspection-fee-declare"]').attributes('disabled')).toBeDefined();
  });

  it('shows the declared state when a cash declaration is already waiting', async () => {
    route(feeInvoice, { status: 'pending_confirmation', declaredAmount: 50000 });
    const w = await mountPage();
    expect(w.find('[data-testid="inspection-fee-declared"]').exists()).toBe(true);
    expect(w.get('[data-testid="inspection-fee-declare"]').attributes('disabled')).toBeDefined();
  });

  it.each([
    ['a 403', { response: { status: 403 } }],
    ['a paid fee', { ...feeInvoice, paymentStatus: 'paid' }],
    ['a REPAIR invoice', { ...feeInvoice, kind: 'REPAIR' }],
  ])('shows nothing for %s', async (_label, invoice) => {
    route(invoice);
    const w = await mountPage();
    expect(w.find('[data-testid="inspection-fee-collect"]').exists()).toBe(false);
    expect(w.find('[data-testid="inspection-fee-collect-read-error"]').exists()).toBe(false);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('offers a retry when the invoice could not be read', async () => {
    route(new Error('network'));
    const w = await mountPage();
    expect(w.find('[data-testid="inspection-fee-collect-read-error"]').exists()).toBe(true);
    route(feeInvoice);
    await w.get('[data-testid="inspection-fee-collect-read-error"] button').trigger('click');
    await flushPromises();
    expect(w.find('[data-testid="inspection-fee-collect"]').exists()).toBe(true);
  });

  it('offers no cash declaration when cash-first is on: the customer pays the FixHome invoice', async () => {
    route(feeInvoice);
    const single = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => path === '/finance/cash-intents/SOLO/old-order'
      ? { data: { success: true, data: null, meta: { cashFirstEnabled: true } } }
      : single(path));
    const w = await mountPage();
    const card = w.get('[data-testid="inspection-fee-collect"]');
    expect(card.text()).toContain('Khách thanh toán qua hóa đơn FixHome.');
    expect(w.find('[data-testid="inspection-fee-declare"]').exists()).toBe(false);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('collects a visit fee through the visit named by the history summary, never as a single order', async () => {
    const groupId = '22222222-2222-4222-8222-222222222222';
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/old-order') return { data: { data: { ...historical, inspectionVisitGroupId: groupId } } };
      if (path === `/visit-groups/${groupId}/checkout`) {
        return { data: { data: { visitGroupId: groupId, devices: [], total: 50000, waiting: 0, ready: true, paid: false, pendingCash: null,
          inspectionFee: { status: 'due', amountVnd: 50000, serviceOrderId: 'old-order', invoiceId: null } } } };
      }
      if (path === `/finance/cash-intents/VISIT_GROUP/${groupId}`) return { data: { success: true, data: null, meta: { cashFirstEnabled: false } } };
      throw new Error('Unexpected endpoint ' + path);
    });
    mockPost.mockResolvedValue({ data: { data: {} } });
    const w = await mountPage();
    expect(mockGet.mock.calls.map(([path]) => path)).not.toContain('/service-orders/old-order/invoice');
    await w.get('[data-testid="inspection-fee-declare"]').trigger('click');
    await flushPromises();
    expect(mockPost).toHaveBeenCalledWith(`/visit-groups/${groupId}/checkout/cash/declare`, { declaredAmount: 50000 });
  });

  describe('a visit fee, as on mobile', () => {
    const groupId = '22222222-2222-4222-8222-222222222222';
    const checkout = { visitGroupId: groupId, devices: [], total: 50000, waiting: 0, ready: true, paid: false, pendingCash: null,
      inspectionFee: { status: 'due', amountVnd: 50000, serviceOrderId: 'old-order', invoiceId: null } };
    const visitRoute = (cashFirst: boolean | 'unreadable') => mockGet.mockImplementation(async (path: string) => {
      if (path === '/service-orders/old-order') return { data: { data: { ...historical, inspectionVisitGroupId: groupId } } };
      if (path === `/visit-groups/${groupId}/checkout`) return { data: { data: checkout } };
      if (path === `/finance/cash-intents/VISIT_GROUP/${groupId}`) {
        if (cashFirst === 'unreadable') throw { response: { status: 403 } };
        return { data: { success: true, data: null, meta: { cashFirstEnabled: cashFirst } } };
      }
      throw new Error('Unexpected endpoint ' + path);
    });

    it('cash-first on: the invoice sentence plus "no cash for this visit", and no declare button', async () => {
      visitRoute(true);
      const w = await mountPage();
      expect(w.get('[data-testid="inspection-fee-cash-first"]').text()).toBe('Khách thanh toán qua hóa đơn FixHome.');
      expect(w.get('[data-testid="inspection-fee-cash-first-visit"]').text()).toBe('Không nhận tiền mặt cho phí kiểm tra của lượt này.');
      expect(w.find('[data-testid="inspection-fee-declare"]').exists()).toBe(false);
    });

    it('a 409 on the visit cash with the fee still due switches to the invoice sentence, not an error', async () => {
      visitRoute('unreadable');
      mockPost.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'CASH_NOT_ALLOWED', message: 'x' } } } });
      const w = await mountPage();
      await w.get('[data-testid="inspection-fee-declare"]').trigger('click');
      await flushPromises();
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(w.get('[data-testid="inspection-fee-cash-first"]').text()).toBe('Khách thanh toán qua hóa đơn FixHome.');
      expect(w.find('[data-testid="inspection-fee-cash-first-visit"]').exists()).toBe(true);
      expect(w.find('[data-testid="inspection-fee-collect-error"]').exists()).toBe(false);
      expect(w.find('[data-testid="inspection-fee-declare"]').exists()).toBe(false);
    });

    it('a single order with cash-first on shows no visit line', async () => {
      route(feeInvoice);
      const single = mockGet.getMockImplementation()!;
      mockGet.mockImplementation(async (path: string) => path === '/finance/cash-intents/SOLO/old-order'
        ? { data: { success: true, data: null, meta: { cashFirstEnabled: true } } }
        : single(path));
      const w = await mountPage();
      expect(w.find('[data-testid="inspection-fee-cash-first"]').exists()).toBe(true);
      expect(w.find('[data-testid="inspection-fee-cash-first-visit"]').exists()).toBe(false);
    });
  });
});
