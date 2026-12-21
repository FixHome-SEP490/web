import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, onMounted } from 'vue';

// V4b W3: a cancelled order shows one rebook action. When the support card shows it on the case that waits for the
// new booking, the header does not repeat it; without such a case the header keeps the order-level fallback.
const { getOrder } = vi.hoisted(() => ({ getOrder: vi.fn() }));
vi.mock('../src/api/orders.api', () => ({
  ordersApi: new Proxy({ getOrder, getInvoice: vi.fn().mockRejectedValue(new Error('none')) } as Record<string, unknown>, {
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

/** Stands in for the support card: reports whether its case shows the rebook slot, and renders it when so. */
function panelStub(caseRebook: boolean) {
  return defineComponent({
    emits: ['case-rebook'],
    setup(_props, { emit, slots }) {
      onMounted(() => emit('case-rebook', caseRebook));
      return () => h('div', { 'data-testid': 'panel' }, caseRebook ? slots.rebook?.() : []);
    },
  });
}

async function mountPage(caseRebook: boolean) {
  getOrder.mockResolvedValue({ id: 'o1', code: 'FH-1', status: 'CANCELLED', paymentStatus: 'UNPAID', grandTotal: 0, bookingId: 'b1' });
  const w = mount(CustomerOrderDetailPage, { global: { stubs: {
    RouterLink: true, 'router-link': true, CustomerStopReplaceRequest: true, WarrantyClaimCard: true, WarrantyClaimModal: true,
    RebookDialog: true, ChatThread: true, PartySupportChat: true,
    CustomerCancelledRebookAction: { template: '<button data-testid="cancelled-rebook-action">Đặt lịch mới</button>' },
    OrderComplaintPanel: panelStub(caseRebook),
  } } });
  await flushPromises();
  return w;
}

describe('Customer cancelled order: one rebook action', () => {
  beforeEach(() => { vi.clearAllMocks(); setActivePinia(createPinia()); });

  it('shows it only on the case when the case carries it', async () => {
    const w = await mountPage(true);
    expect(w.findAll('[data-testid="cancelled-rebook-action"]')).toHaveLength(1);
    expect(w.get('[data-testid="panel"]').find('[data-testid="cancelled-rebook-action"]').exists()).toBe(true);
  });

  it('keeps the order-level fallback when no case carries it', async () => {
    const w = await mountPage(false);
    expect(w.findAll('[data-testid="cancelled-rebook-action"]')).toHaveLength(1);
    expect(w.get('[data-testid="panel"]').find('[data-testid="cancelled-rebook-action"]').exists()).toBe(false);
  });
});
