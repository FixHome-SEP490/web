import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';

// L02 (preview branch): cancelling the whole visit shows the server preview and sends its token;
// a stale confirm shows the new preview and keeps the dialog open.
enableAutoUnmount(afterEach);
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'synthetic-customer' } }) }));
const route = reactive({ params: { id: 'v1' } });
const { visits, orders, cashIntents, previewVisit } = vi.hoisted(() => ({
  visits: { get: vi.fn(), checkout: vi.fn(), cancel: vi.fn() },
  orders: { getOrder: vi.fn(), getInvoice: vi.fn(), getEvidence: vi.fn(), getAdditionalCosts: vi.fn() },
  cashIntents: { get: vi.fn(), create: vi.fn(), cancel: vi.fn() },
  previewVisit: vi.fn(),
}));
vi.mock('../src/api/visit-groups.api', () => ({ VISIT_DEVICE_LIMIT: 5, visitGroupsApi: visits }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: orders }));
vi.mock('../src/api/cash-intents.api', () => ({ cashIntentsApi: cashIntents }));
vi.mock('../src/api/cancel-preview.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/cancel-preview.api')>()),
  cancelPreviewApi: { order: vi.fn(), visit: previewVisit },
}));
vi.mock('../src/api/customer-wallet.api', () => ({ customerWalletApi: { summary: async () => ({ balance: 0 }) } }));
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: { subscribe: () => () => undefined } }));
vi.mock('../src/services/live-updates', () => ({
  LIVE_DEBOUNCE_MS: 150, onBookingChange: () => () => undefined, onOrderChange: () => () => undefined, onResync: () => () => undefined,
}));
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }));
import Page from '../src/pages/customer/CustomerVisitPage.vue';
import { readCancelPreview } from '../src/api/cancel-preview.api';

const group = () => ({ id: 'v1', status: 'accepted', leadBookingId: 'b1', items: [1, 2].map((n) => ({
  id: `item${n}`, sequence: n, serviceId: 's', deviceLabel: `Thiết bị ${n}`,
  booking: { id: `b${n}`, status: 'MATCHED', serviceName: `Dịch vụ máy ${n}`, description: '', media: [] },
})) });
const checkout = () => ({ visitGroupId: 'v1', total: 0, waiting: 2, ready: false, paid: false, pendingCash: null,
  devices: [1, 2].map((n) => ({ sequence: n, bookingId: `b${n}`, serviceOrderId: `o${n}`, invoiceId: null, deviceLabel: null,
    serviceName: `Dịch vụ máy ${n}`, orderCode: `TEST-${n}`, state: 'open', amount: 0, paid: false })),
});
const preview = (token: string, points: number) => readCancelPreview({
  scope: 'visit_group', allowed: true, blockedReason: null, technicianHolds: true, ordersAffected: 2, orders: [],
  penalty: { penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: points, pointsBefore: 80, delta: -points, pointsAfter: 80 - points, consequence: { kind: 'none' } },
  waivers: [{ code: 'DELAY_NOTICE_CANCEL', available: false, orderId: null }], priorityBoostIfOnBehalf: null, snapshot: null, previewToken: token.repeat(64),
})!;

describe('Customer cancels the whole visit with the server preview (L02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cashIntents.get.mockResolvedValue({ cashFirstEnabled: false, intent: null });
    visits.get.mockResolvedValue(group());
    visits.checkout.mockImplementation(async () => checkout());
    orders.getOrder.mockImplementation(async (id: string) => ({ id, bookingId: id.replace('o', 'b'), visitGroupId: 'v1', status: 'ACCEPTED' }));
    orders.getInvoice.mockResolvedValue(null);
    orders.getEvidence.mockResolvedValue([]);
    orders.getAdditionalCosts.mockResolvedValue([]);
  });

  const open = async () => {
    const w = mount(Page, { global: { stubs: { 'router-link': true, CustomerStopReplaceRequest: true, CustomerContinuationPanel: true, CustomerCancelledRebookAction: true, FhBackLink: true,
      VisitOrderDetails: true, FailedRepairIncident: true, VoucherCheckoutChooser: true, BookingMediaViewer: true } } });
    await flushPromises();
    await w.get('[data-testid="visit-cancel"]').trigger('click');
    await flushPromises();
    return w;
  };

  it('shows the points of one cancellation for the visit and sends the token', async () => {
    previewVisit.mockResolvedValue(preview('a', 10));
    visits.cancel.mockResolvedValue(group());
    const w = await open();
    expect(previewVisit).toHaveBeenCalledWith('v1');
    expect(w.get('[data-testid="cancel-preview-points"]').text()).toBe('Trừ 10 điểm uy tín: 80 → 70.');
    expect(w.text()).toContain('Huỷ 2 thiết bị trong lượt.');
    expect(w.text()).not.toContain('theo quy định của FixHome');
    await w.get('[data-testid="visit-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(visits.cancel).toHaveBeenCalledWith('v1', 'Khách huỷ lượt sửa', 'a'.repeat(64));
  });

  it('asks again after CANCEL_PREVIEW_STALE with the new preview', async () => {
    previewVisit.mockResolvedValueOnce(preview('a', 10)).mockResolvedValueOnce(preview('b', 15));
    visits.cancel.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } }).mockResolvedValue(group());
    const w = await open();
    await w.get('[data-testid="visit-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-testid="cancel-preview-stale"]').exists()).toBe(true);
    expect(w.get('[data-testid="cancel-preview-points"]').text()).toBe('Trừ 15 điểm uy tín: 80 → 65.');
    await w.get('[data-testid="visit-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(visits.cancel).toHaveBeenLastCalledWith('v1', 'Khách huỷ lượt sửa', 'b'.repeat(64));
  });

  it('keeps the old warning and sends no token for a refusal it does not know', async () => {
    previewVisit.mockResolvedValue(readCancelPreview({ ...preview('c', 10), allowed: false, blockedReason: 'SOMETHING_NEW' }));
    visits.cancel.mockResolvedValue(group());
    const w = await open();
    expect(w.get('[data-testid="cancel-preview-blocked"]').text()).toBe('Hiện chưa huỷ được đơn này.');
    expect(w.text()).toContain('theo quy định của FixHome');
    await w.get('[data-testid="visit-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(visits.cancel).toHaveBeenCalledWith('v1', 'Khách huỷ lượt sửa', undefined);
  });

  it('keeps the old warning and sends no token when the preview fails', async () => {
    previewVisit.mockRejectedValue(new Error('offline'));
    visits.cancel.mockResolvedValue(group());
    const w = await open();
    expect(w.text()).toContain('theo quy định của FixHome');
    await w.get('[data-testid="visit-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(visits.cancel).toHaveBeenCalledWith('v1', 'Khách huỷ lượt sửa', undefined);
  });
});
