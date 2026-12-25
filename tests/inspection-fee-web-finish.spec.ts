import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';

// Inspection fee on web (backend 2b5c87f, feature OFF by default): the cancel preview line, the admin
// revenue label, and a visit refusal that never leaves the customer stuck without the server's details.
const { mockGet, orders, bookings } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  orders: { getOrder: vi.fn(), getAdditionalCosts: vi.fn(), getInvoice: vi.fn(), getEvidence: vi.fn(), rejectQuotation: vi.fn(), approveQuotation: vi.fn(), decideAdditionalCost: vi.fn() },
  bookings: { getBooking: vi.fn() },
}));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: mockGet },
}));
vi.mock('../src/api/orders.api', () => ({ ordersApi: orders }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: bookings }));
vi.mock('vue-sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { readCancelPreview } from '../src/api/cancel-preview.api';
import CancelPreviewSummary from '../src/components/common/CancelPreviewSummary.vue';
import { adminRevenueApi, INSPECTION_REVENUE_LABEL } from '../src/api/admin-revenue.api';
import AdminRevenuePage from '../src/pages/console/admin/AdminRevenuePage.vue';
import { useVisitOrderDetails } from '../src/composables/useVisitOrderDetails';
import { agreedInspectionFeeAmount } from '../src/utils/inspection-fee';

const TOKEN = 'a'.repeat(64);
const rawPreview = (overrides: Record<string, unknown> = {}) => ({
  scope: 'order', orderId: 'o1', visitGroupId: null, actorRole: 'customer', allowed: true, blockedReason: null, status: 'accepted',
  technicianHolds: true, ordersAffected: 1, orders: [{ orderId: 'o1', status: 'accepted', activeAssignmentId: null }],
  penalty: { penaltyKnown: true, applies: false, subject: 'customer', rule: 'NO_TECHNICIAN_YET', configuredPoints: 0, pointsBefore: 70, delta: 0, pointsAfter: 70, consequence: null },
  waivers: [], priorityBoostIfOnBehalf: null, snapshot: null, previewToken: TOKEN, computedAt: '2026-12-24T01:00:00Z',
  ...overrides,
});
const FEE = { label: 'Phí kiểm tra', agreedAmountVnd: 50000, policyVersion: 'IF1-50000', amountVnd: 0, appliesOnCancel: false, appliesWhen: 'QUOTATION_REFUSED_AFTER_CHECK_IN' };
const FEE_TEXT = 'Hủy lịch không mất phí kiểm tra. Phí 50.000 ₫ chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã kiểm tra.';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('cancel preview · inspection fee', () => {
  it('reads the agreed fee only when the booking froze it and a cancel does not charge it', () => {
    expect(readCancelPreview(rawPreview({ inspectionFee: FEE }))?.inspectionFee).toEqual({ agreedAmountVnd: 50000 });
    // Feature OFF or no terms: the key is absent, the preview keeps its shape.
    expect('inspectionFee' in readCancelPreview(rawPreview())!).toBe(false);
    for (const bad of [{ ...FEE, appliesOnCancel: true }, { ...FEE, agreedAmountVnd: 0 }, { ...FEE, agreedAmountVnd: '50000' }, null, 'x']) {
      expect('inspectionFee' in readCancelPreview(rawPreview({ inspectionFee: bad }))!).toBe(false);
    }
  });

  it('shows one small line to the customer, nothing to staff or technician, nothing without the fee', () => {
    const show = (raw: Record<string, unknown>, audience: 'customer' | 'technician' | 'staff') =>
      mount(CancelPreviewSummary, { props: { preview: readCancelPreview(raw), state: 'ready', audience } });
    expect(show(rawPreview({ inspectionFee: FEE }), 'customer').get('[data-testid="cancel-preview-inspection-fee"]').text()).toBe(FEE_TEXT);
    expect(show(rawPreview({ inspectionFee: FEE }), 'staff').find('[data-testid="cancel-preview-inspection-fee"]').exists()).toBe(false);
    expect(show(rawPreview({ inspectionFee: FEE }), 'technician').find('[data-testid="cancel-preview-inspection-fee"]').exists()).toBe(false);
    const off = show(rawPreview(), 'customer');
    expect(off.find('[data-testid="cancel-preview-inspection-fee"]').exists()).toBe(false);
    expect(off.text()).not.toContain('phí kiểm tra');
    // A refused cancel keeps only its reason.
    const blocked = show(rawPreview({ inspectionFee: FEE, allowed: false, blockedReason: 'CUSTOMER_UNDER_REPAIR' }), 'customer');
    expect(blocked.find('[data-testid="cancel-preview-inspection-fee"]').exists()).toBe(false);
  });
});

describe('admin revenue · inspection fee row', () => {
  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    orderId: id, code: `FH-${id}`, completedAt: '2026-12-23T03:00:00Z', serviceName: 'Vệ sinh máy lạnh', customerName: 'Khách', technicianName: 'Thợ',
    orderValue: 50000, laborTotal: 50000, partsTotal: 0, commission: 5000, partsOpsFee: 0, platformFee: 5000, technicianNet: 45000, paid: true, ...extra,
  });
  const envelope = (rows: unknown[]) => ({ data: { data: rows, meta: { page: 1, total: rows.length, totalPages: 1, from: '2026-12-01', to: '2026-12-24', summary: {}, trend: [] } } });

  it('keeps kind INSPECTION and nothing else', async () => {
    mockGet.mockResolvedValueOnce(envelope([row('a', { kind: 'INSPECTION' }), row('b'), row('c', { kind: 'REPAIR' })]));
    const { rows } = await adminRevenueApi.report({ from: '2026-12-01', to: '2026-12-24' });
    expect(rows.map((r) => r.kind)).toEqual(['INSPECTION', undefined, undefined]);
  });

  it('labels only the inspection row; repair rows look as before', async () => {
    mockGet.mockResolvedValue(envelope([row('a', { kind: 'INSPECTION' }), row('b')]));
    const w = mount(AdminRevenuePage, { global: { stubs: { RouterLink: RouterLinkStub, 'router-link': RouterLinkStub } } });
    await flushPromises();
    const labels = w.findAll('[data-testid="revenue-row-inspection"]');
    expect(labels).toHaveLength(1);
    expect(labels[0].text()).toBe(INSPECTION_REVENUE_LABEL);
    expect(INSPECTION_REVENUE_LABEL).toBe('Phí kiểm tra (đơn đã hủy)');
    expect(w.text()).toContain('FH-b');
    w.unmount();
  });
});

describe('visit refusal · inspection fee acknowledgement', () => {
  const order = { id: 'o1', bookingId: 'b1', visitGroupId: 'v1', status: 'EN_ROUTE', quotation: { id: 'q1', status: 'SENT' } };
  const ack = (details?: Record<string, unknown>) => ({
    response: { status: 422, data: { error: { code: 'INSPECTION_FEE_ACK_REQUIRED', message: 'x', ...(details ? { details } : {}) } } },
  });

  async function ready() {
    orders.getOrder.mockResolvedValue(order);
    orders.getEvidence.mockResolvedValue([]);
    const visit = useVisitOrderDetails(() => 'v1', async () => undefined);
    const version = visit.invalidate();
    const bundle = await visit.read('o1', 'b1', version);
    visit.publish({ o1: bundle! }, version);
    // Opening the dialog reads this device's booking first (mobile parity); here it froze no fee.
    bookings.getBooking.mockResolvedValueOnce({ id: 'b1' });
    await visit.decide('o1', 'REJECT');
    expect(bookings.getBooking).toHaveBeenCalledTimes(1);
    expect(visit.rejectPrompt.value).toEqual({ orderId: 'o1', amountVnd: null, acknowledged: false });
    return visit;
  }

  it('shows the acknowledgement at once when the booking froze the fee (as on mobile)', async () => {
    orders.getOrder.mockResolvedValue(order);
    orders.getEvidence.mockResolvedValue([]);
    const visit = useVisitOrderDetails(() => 'v1', async () => undefined);
    const version = visit.invalidate();
    visit.publish({ o1: (await visit.read('o1', 'b1', version))! }, version);
    bookings.getBooking.mockResolvedValueOnce({ id: 'b1', inspectionFeeTerms: { enabled: true, amountVnd: 60000, policyVersion: 'IF1-60000', acceptedAt: '2026-12-24T01:00:00Z' } });
    await visit.decide('o1', 'REJECT');
    expect(bookings.getBooking).toHaveBeenCalledWith('b1');
    expect(visit.rejectPrompt.value).toEqual({ orderId: 'o1', amountVnd: 60000, acknowledged: false });
    await visit.confirmReject();
    expect(orders.rejectQuotation).not.toHaveBeenCalled();
    visit.rejectPrompt.value = { ...visit.rejectPrompt.value!, acknowledged: true };
    orders.rejectQuotation.mockResolvedValueOnce({});
    await visit.confirmReject();
    expect(orders.rejectQuotation).toHaveBeenCalledWith('q1', 'Khách từ chối báo giá', { inspectionFeeAcknowledged: true });
  });

  it('a dialog closed before the booking read answers is not reopened by it', async () => {
    orders.getOrder.mockResolvedValue(order);
    orders.getEvidence.mockResolvedValue([]);
    const visit = useVisitOrderDetails(() => 'v1', async () => undefined);
    const version = visit.invalidate();
    visit.publish({ o1: (await visit.read('o1', 'b1', version))! }, version);
    let answer!: (value: unknown) => void;
    bookings.getBooking.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const opening = visit.decide('o1', 'REJECT');
    expect(visit.rejectPrompt.value).toEqual({ orderId: 'o1', amountVnd: null, acknowledged: false });
    visit.cancelReject();
    answer({ id: 'b1', inspectionFeeTerms: { enabled: true, amountVnd: 60000, policyVersion: 'IF1-60000', acceptedAt: '2026-12-24T01:00:00Z' } });
    await opening;
    expect(visit.rejectPrompt.value).toBeNull();
  });

  it('uses the amount the 422 carries', async () => {
    const visit = await ready();
    orders.rejectQuotation.mockRejectedValueOnce(ack({ amountVnd: 50000, policyVersion: 'IF1-50000' }));
    await visit.confirmReject();
    expect(visit.rejectPrompt.value).toEqual({ orderId: 'o1', amountVnd: 50000, acknowledged: false });
    expect(bookings.getBooking).toHaveBeenCalledTimes(1);
  });

  it('falls back to the fee the booking froze when the 422 has no details', async () => {
    const visit = await ready();
    orders.rejectQuotation.mockRejectedValueOnce(ack());
    bookings.getBooking.mockResolvedValueOnce({ id: 'b1', inspectionFeeTerms: { enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000', acceptedAt: '2026-12-24T01:00:00Z' } });
    await visit.confirmReject();
    expect(bookings.getBooking).toHaveBeenCalledWith('b1');
    expect(visit.rejectPrompt.value).toEqual({ orderId: 'o1', amountVnd: 70000, acknowledged: false });
    expect(visit.feedback.value).toBeNull();

    visit.rejectPrompt.value = { ...visit.rejectPrompt.value!, acknowledged: true };
    orders.rejectQuotation.mockResolvedValueOnce({});
    await visit.confirmReject();
    expect(orders.rejectQuotation).toHaveBeenLastCalledWith('q1', 'Khách từ chối báo giá', { inspectionFeeAcknowledged: true });
    expect(visit.rejectPrompt.value).toBeNull();
  });

  it('with no amount anywhere, closes the dialog with an error instead of hanging', async () => {
    const visit = await ready();
    orders.rejectQuotation.mockRejectedValueOnce(ack());
    bookings.getBooking.mockRejectedValueOnce(new Error('offline'));
    await visit.confirmReject();
    expect(visit.rejectPrompt.value).toBeNull();
    expect(visit.feedback.value).toMatchObject({ orderId: 'o1', error: true });
  });

  it('feature OFF: a plain refusal sends no acknowledgement and reads the booking only on opening', async () => {
    const visit = await ready();
    orders.rejectQuotation.mockResolvedValueOnce({});
    await visit.confirmReject();
    expect(orders.rejectQuotation).toHaveBeenCalledWith('q1', 'Khách từ chối báo giá', {});
    expect(bookings.getBooking).toHaveBeenCalledTimes(1);
  });
});

describe('agreedInspectionFeeAmount', () => {
  it('reads only enabled terms with a positive whole amount', () => {
    expect(agreedInspectionFeeAmount({ enabled: true, amountVnd: 50000 })).toBe(50000);
    for (const bad of [null, undefined, {}, { enabled: false, amountVnd: 50000 }, { enabled: true, amountVnd: 0 }, { enabled: true, amountVnd: 1.5 }, { enabled: true, amountVnd: '50000' }]) {
      expect(agreedInspectionFeeAmount(bad)).toBeNull();
    }
  });
});
