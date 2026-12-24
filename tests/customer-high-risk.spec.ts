import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// User-approved 24/12/2026: one label "⚠ Khách có rủi ro cao" on the technician's own pages, only when the
// server sends customerHighRisk === true. No count, no reason, and accepting is never blocked.
const { mockGet, push } = vi.hoisted(() => ({ mockGet: vi.fn(), push: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: mockGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'job-1' } }), useRouter: () => ({ push }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }) }));

import { bookingsApi } from '../src/api/bookings.api';
import { ordersApi } from '../src/api/orders.api';
import CustomerHighRiskBadge from '../src/components/technician/CustomerHighRiskBadge.vue';
import TechnicianInvitationsPage from '../src/pages/technician/TechnicianInvitationsPage.vue';
import TechnicianJobDetailPage from '../src/pages/technician/TechnicianJobDetailPage.vue';

const LABEL = '⚠ Khách có rủi ro cao.';
const BEFORE = 'Bạn cân nhắc trước khi nhận việc.';
const AFTER = 'Lưu ý khi làm việc với khách này.';
const badge = '[data-testid="customer-high-risk"]';

const preview = {
  id: 'booking-1', province: 'Synthetic Province', district: 'Synthetic District', serviceName: 'Synthetic repair',
  quantity: 1, urgency: 'normal', preferredStartAt: '2030-01-01T09:00:00.000Z', preferredEndAt: '2030-01-01T10:00:00.000Z',
  bookingMode: 'scheduled', slot: 'morning', description: '', media: [], pricingMode: 'inspection_required',
};
const invitation = (extra: Record<string, unknown> = {}) => ({
  id: 'invite-1', bookingId: 'booking-1', priorityOrder: 1, status: 'pending',
  invitedAt: '2030-01-01T08:00:00.000Z', expiresAt: '2030-01-01T08:30:00.000Z', booking: preview, ...extra,
});

const order = {
  id: 'job-1', code: 'FH-1', bookingId: 'booking-1', serviceName: 'Sửa quạt trần', status: 'ACCEPTED',
  customerName: 'Khach Hang 1', customerPhone: '0904000001', addressSummary: '101 Synthetic Street',
  scheduledAt: '2026-10-10T02:00:00Z', laborTotal: 0, partsTotal: 0, grandTotal: 0, paymentStatus: 'UNPAID',
  createdAt: '2026-10-10T01:00:00Z', pricingMode: 'inspection_required', timeline: [],
};
const jobStubs = {
  FhButton: { props: ['disabled', 'loading', 'variant'], template: '<button :disabled="disabled"><slot /></button>' },
  FhCard: { props: ['title'], template: '<section><slot /></section>' },
  FhStatusPill: { props: ['status'], template: '<span>{{ status }}</span>' },
  FhMoney: { props: ['amount'], template: '<span>{{ amount }} đ</span>' },
  FhCostBreakdown: { template: '<div />' },
  BookingMediaViewer: { template: '<div />' },
  TechnicianPartsSection: { template: '<div />' },
};

const serveInvitations = (items: unknown[]) => mockGet.mockImplementation(async (url: string) => (
  url === '/invitations/my' ? { data: { data: items } } : { data: { data: null } }
));
const serveOrder = (extra: Record<string, unknown>) => mockGet.mockImplementation(async (path: string) => {
  if (path === '/service-orders/job-1') return { data: { data: { ...order, ...extra } } };
  if (path === '/service-orders/job-1/cash-settlement') return { data: { data: null } };
  if (path === '/bookings/booking-1') return { data: { data: { id: 'booking-1', status: 'matched', media: [] } } };
  return { data: { data: [] } };
});
const text = (w: { text: () => string }) => w.text().replace(/\s+/g, ' ');

beforeEach(() => {
  mockGet.mockReset();
  push.mockReset();
});

describe('customer high-risk label: reading the field', () => {
  it('keeps the flag on an invitation only when the server sends true', async () => {
    serveInvitations([
      invitation({ id: 'a', customerHighRisk: true }),
      invitation({ id: 'b', customerHighRisk: false }),
      invitation({ id: 'c', customerHighRisk: 'true' }),
      invitation({ id: 'd' }),
      invitation({ id: 'e', customerHighRisk: false, booking: { ...preview, customerHighRisk: true } }),
      invitation({ id: 'f', booking: { ...preview, customerHighRisk: 'true' } }),
    ]);
    const result = await bookingsApi.getMyInvitations();
    // The booking copy counts too, as on mobile; only an explicit true.
    expect(result.map((i) => i.customerHighRisk)).toEqual([true, undefined, undefined, undefined, true, undefined]);
    expect([1, 2, 3, 5].every((n) => !('customerHighRisk' in result[n]))).toBe(true);
    expect(result[4].booking).not.toHaveProperty('customerHighRisk');
  });

  it.each([
    [true, true],
    [false, false],
    ['true', false],
    [1, false],
    [undefined, false],
  ])('keeps the flag on the technician order only for true (sent %s)', async (sent, kept) => {
    serveOrder(sent === undefined ? {} : { customerHighRisk: sent });
    const job = await ordersApi.getTechnicianOrder('job-1');
    expect(job.customerHighRisk === true).toBe(kept);
    if (!kept) expect('customerHighRisk' in job).toBe(false);
  });

  it('never carries the flag onto an order the technician no longer holds', async () => {
    mockGet.mockResolvedValue({ data: { data: { id: 'job-1', code: 'FH-1', status: 'COMPLETED', createdAt: '2026-10-10T01:00:00Z', historical: true, customerHighRisk: true } } });
    const job = await ordersApi.getTechnicianOrder('job-1');
    expect('customerHighRisk' in job).toBe(false);
  });
});

describe('customer high-risk label: the badge', () => {
  it('says one thing before accepting and another after, with no count or reason', () => {
    const before = mount(CustomerHighRiskBadge, { props: { stage: 'invite' } });
    expect(text(before)).toBe(`${LABEL} ${BEFORE}`);
    expect(before.get(badge).classes()).toEqual(expect.arrayContaining(['bg-warning-50', 'border-warning-200', 'text-warning-800']));
    expect(before.get(badge).attributes('role')).toBe('note');
    const after = mount(CustomerHighRiskBadge, { props: { stage: 'assigned' } });
    expect(text(after)).toBe(`${LABEL} ${AFTER}`);
    expect(after.text()).not.toMatch(/\d/);
  });
});

describe('customer high-risk label: invitations page', () => {
  it('shows the label on the card and in the detail, and accepting still works', async () => {
    serveInvitations([invitation({ customerHighRisk: true })]);
    const wrapper = mount(TechnicianInvitationsPage, { global: { stubs: { FhCountdown: true } }, attachTo: document.body });
    await flushPromises();
    const card = wrapper.get('[data-testid="invitation-invite-1"]');
    expect(text(card.get(badge))).toBe(`${LABEL} ${BEFORE}`);
    const accept = card.findAll('button').find((b) => b.text().includes('Chấp nhận đơn này'))!;
    expect(accept.attributes('disabled')).toBeUndefined();

    await card.get('button.w-full').trigger('click');
    await flushPromises();
    const dialog = wrapper.get('[role="dialog"]');
    expect(text(dialog.get(badge))).toBe(`${LABEL} ${BEFORE}`);
    const dialogAccept = dialog.findAll('button').find((b) => b.text().includes('Chấp nhận đơn này'))!;
    expect(dialogAccept.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it.each([[false], [undefined]])('shows no label when the field is %s', async (flag) => {
    serveInvitations([invitation(flag === undefined ? {} : { customerHighRisk: flag })]);
    const wrapper = mount(TechnicianInvitationsPage, { global: { stubs: { FhCountdown: true } }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-testid="invitation-invite-1"]').exists()).toBe(true);
    expect(wrapper.find(badge).exists()).toBe(false);
    await wrapper.get('button.w-full').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.find(badge).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('rủi ro');
    wrapper.unmount();
  });
});

describe('customer high-risk label: technician job detail', () => {
  it('shows the after-accepting label in the page header', async () => {
    serveOrder({ customerHighRisk: true });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: jobStubs }, attachTo: document.body });
    await flushPromises();
    const header = wrapper.get('h1').element.closest('.min-w-0.flex-1') as HTMLElement;
    expect(header.querySelector(badge)?.textContent?.replace(/\s+/g, ' ').trim()).toBe(`${LABEL} ${AFTER}`);
    expect(wrapper.findAll(badge)).toHaveLength(1);
    wrapper.unmount();
  });

  it.each([[false], ['true'], [undefined]])('shows no label when the field is %s', async (flag) => {
    serveOrder(flag === undefined ? {} : { customerHighRisk: flag });
    const wrapper = mount(TechnicianJobDetailPage, { global: { stubs: jobStubs }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('Sửa quạt trần');
    expect(wrapper.find(badge).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('rủi ro');
    wrapper.unmount();
  });
});
