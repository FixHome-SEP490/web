import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// L02 (preview branch): the customer's cancel shows the server preview (points before/after, consequence),
// sends its token, and on CANCEL_PREVIEW_STALE asks again with the new preview. A failed preview keeps the old text.
const { getOrder, getBooking, cancelOrder, previewOrder } = vi.hoisted(() => ({
  getOrder: vi.fn(), getBooking: vi.fn(), cancelOrder: vi.fn(), previewOrder: vi.fn(),
}));
vi.mock('../src/api/orders.api', () => ({
  ordersApi: new Proxy({ getOrder, cancelOrder } as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? vi.fn().mockRejectedValue(new Error('not needed')),
  }),
}));
vi.mock('../src/api/cancel-preview.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/cancel-preview.api')>()),
  cancelPreviewApi: { order: previewOrder, visit: vi.fn() },
}));
vi.mock('../src/api/part-requests.api', () => ({ partRequestsApi: { getByOrderId: vi.fn().mockResolvedValue([]) } }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking } }));
vi.mock('../src/api/reviews.api', () => ({ reviewsApi: { getByOrder: vi.fn().mockResolvedValue(null) } }));
vi.mock('../src/api/cash-intents.api', () => ({ cashIntentsApi: { get: vi.fn().mockResolvedValue({ cashFirstEnabled: false, intent: null }), create: vi.fn(), cancel: vi.fn() } }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'o1' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  RouterLink: { template: '<a><slot /></a>' },
}));
import CustomerOrderDetailPage from '../src/pages/customer/CustomerOrderDetailPage.vue';
import { readCancelPreview } from '../src/api/cancel-preview.api';

const preview = (token: string, extra: Record<string, unknown> = {}) => readCancelPreview({
  scope: 'order', allowed: true, blockedReason: null, technicianHolds: true, ordersAffected: 1, orders: [],
  penalty: {
    penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: 12,
    pointsBefore: 70, delta: -12, pointsAfter: 58, consequence: { kind: 'suspend', hours: 24, label: '24 giờ', target: 'booking' },
  },
  waivers: [], priorityBoostIfOnBehalf: null, snapshot: null, previewToken: token.repeat(64), ...extra,
})!;
const mountAndOpen = async () => {
  const w = mount(CustomerOrderDetailPage, {
    attachTo: document.body,
    global: { stubs: { RouterLink: true, 'router-link': true, CustomerStopReplaceRequest: true, CustomerCancelledRebookAction: true, OrderComplaintPanel: true, WarrantyClaimCard: true, WarrantyClaimModal: true, RebookDialog: true, ChatThread: true } },
  });
  await flushPromises();
  await w.get('[data-testid="order-more"]').trigger('click');
  await w.get('[data-testid="order-cancel"]').trigger('click');
  await flushPromises();
  return w;
};
const dialogText = () => document.body.querySelector('[role="dialog"]')?.textContent ?? '';
const confirmButton = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.includes('Huỷ đơn sửa chữa'))!;

describe('Customer cancel with the server preview (L02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    setActivePinia(createPinia());
    getOrder.mockResolvedValue({ id: 'o1', code: 'FH-1', status: 'ACCEPTED', paymentStatus: 'UNPAID', grandTotal: 199000, bookingId: 'b1', technician: { id: 't1', fullName: 'Thợ A' } });
    getBooking.mockResolvedValue({ id: 'b1', invitations: [] });
  });

  it('shows the points and consequence from the server and sends the token', async () => {
    previewOrder.mockResolvedValue(preview('a'));
    cancelOrder.mockResolvedValue({});
    const w = await mountAndOpen();
    expect(previewOrder).toHaveBeenCalledWith('o1');
    expect(dialogText()).toContain('Trừ 12 điểm uy tín: 70 → 58.');
    expect(dialogText()).toContain('Tài khoản sẽ tạm khoá đặt lịch 24 giờ.');
    expect(dialogText()).not.toContain('có thể bị trừ điểm');
    confirmButton().click();
    await flushPromises();
    expect(cancelOrder).toHaveBeenCalledWith('o1', 'Khách hàng huỷ đơn', { previewToken: 'a'.repeat(64) });
    w.unmount();
  });

  it('asks again with the new preview after CANCEL_PREVIEW_STALE', async () => {
    previewOrder.mockResolvedValueOnce(preview('a')).mockResolvedValueOnce(preview('b', {
      penalty: { penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: 20, pointsBefore: 70, delta: -20, pointsAfter: 50, consequence: { kind: 'none' } },
    }));
    cancelOrder.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } }).mockResolvedValue({});
    const w = await mountAndOpen();
    confirmButton().click();
    await flushPromises();
    expect(dialogText()).toContain('Thông tin vừa thay đổi');
    expect(dialogText()).toContain('Trừ 20 điểm uy tín: 70 → 50.');
    confirmButton().click();
    await flushPromises();
    expect(cancelOrder).toHaveBeenLastCalledWith('o1', 'Khách hàng huỷ đơn', { previewToken: 'b'.repeat(64) });
    w.unmount();
  });

  it('says the change could not be reloaded when the preview fails after CANCEL_PREVIEW_STALE', async () => {
    previewOrder.mockResolvedValueOnce(preview('a')).mockRejectedValueOnce(new Error('offline'));
    cancelOrder.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } });
    const w = await mountAndOpen();
    confirmButton().click();
    await flushPromises();
    expect(document.body.querySelector('[data-testid="cancel-preview-stale"]')?.textContent?.trim())
      .toBe('Thông tin vừa thay đổi, chưa tải lại được. Vui lòng thử lại.');
    expect(dialogText()).toContain('có thể bị trừ điểm uy tín');
    expect(cancelOrder).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it('keeps the points warning and sends no token for a refusal it does not know', async () => {
    previewOrder.mockResolvedValue(preview('c', { allowed: false, blockedReason: 'SOMETHING_NEW' }));
    cancelOrder.mockResolvedValue({});
    const w = await mountAndOpen();
    expect(dialogText()).toContain('Hiện chưa huỷ được đơn này.');
    expect(dialogText()).toContain('có thể bị trừ điểm uy tín');
    confirmButton().click();
    await flushPromises();
    expect(cancelOrder).toHaveBeenCalledWith('o1', 'Khách hàng huỷ đơn', undefined);
    w.unmount();
  });

  it('keeps the old text and cancels without a token when the preview fails', async () => {
    previewOrder.mockRejectedValue(new Error('offline'));
    cancelOrder.mockResolvedValue({});
    const w = await mountAndOpen();
    expect(dialogText()).toContain('có thể bị trừ điểm uy tín');
    confirmButton().click();
    await flushPromises();
    expect(cancelOrder).toHaveBeenCalledWith('o1', 'Khách hàng huỷ đơn', undefined);
    w.unmount();
  });
});
