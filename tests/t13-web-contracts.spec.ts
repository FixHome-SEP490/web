import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
const { get, post, hasRole, staff } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), hasRole: vi.fn(() => true), staff: { userRole: 'SERVICE_MANAGER', hasPermission: () => true } }));
vi.mock('../src/api/client', () => ({ default: { get, post }, getHttpStatus: (e: { response?: { status?: number } }) => e?.response?.status }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ hasRole, ...staff }) }));
import { ordersApi, historicalPill } from '../src/api/orders.api';
import { customerContinuationApi } from '../src/api/platform-continuation.api';


enableAutoUnmount(afterEach);
const id = (n: number) => `${n}0000000-0000-4000-8000-000000000001`;
beforeEach(() => { get.mockReset(); post.mockReset(); hasRole.mockReturnValue(true); });
it('keeps STOP truth in the restricted technician history allowlist', async () => {
  get.mockResolvedValue({ data: { data: { id: id(1), code: 'FH-1', status: 'under_repair', historical: true,
    workStopped: true, operationalDisposition: 'STOPPED', createdAt: '2026-10-01', customerPhone: 'private' } } });
  const job = await ordersApi.getTechnicianOrder(id(1));
  expect(job).toMatchObject({ workStopped: true, operationalDisposition: 'STOPPED' });
  expect(job).not.toHaveProperty('customerPhone');
  expect(historicalPill(job as Parameters<typeof historicalPill>[0]).label).toBe('Đã dừng công việc');
});
it('preserves T8 continuation fields and rejects conflicting stop flags', async () => {
  const receipt = { version: 1, incidentId: id(8), workStopped: true, assignmentReleased: true, operationalDisposition: 'STOPPED',
    serviceOutcome: 'VERIFIED_INTERRUPTION_RECORDED', serviceOrderStatus: 'under_repair', terminalTransitionApplied: false,
    oldObligations: { reviewRequired: true, quotePreserved: true, moneyPreserved: true, partsPreserved: true,
      physicalReturnAcceptance: 'MANUAL_SERVICE_MANAGER_ONLY', legacyPartReturnState: 'NOT_VERIFIED' },
    customerContinuation: { eligible: true, independentNewBookingAllowed: true, prefilledRebookAvailable: false,
      requiresNewSchedule: true, requiresPricingRevalidation: true, requiresCustomerConfirmation: true,
      source: { serviceOrderId: id(1), bookingId: id(2), incidentId: id(8), visitGroupId: null } } };
  get.mockResolvedValue({ data: { data: receipt } });
  await expect(customerContinuationApi.get(id(1), id(2), null)).resolves.toMatchObject({ workStopped: true, assignmentReleased: true, operationalDisposition: 'STOPPED' });
  get.mockResolvedValue({ data: { data: { ...receipt, assignmentReleased: false } } });
  await expect(customerContinuationApi.get(id(1), id(2), null)).rejects.toThrow();
});
it('reads T9 staff evidence as an allowlist without carrying provider/private fields', async () => {
  const { stoppedWorkFinanceApi } = await import('../src/api/stopped-work-finance.api');
  const customer = { version: 1, state: 'FINANCIAL_REVIEW_REQUIRED', customerPayableVnd: null,
    newCollectionAllowed: false, historicalQuoteOnly: true, reviewRequired: true, refundState: 'NOT_DETERMINED', message: 'Đang đối soát.' };
  get.mockResolvedValue({ data: { data: { customer, reasonCodes: ['INVOICES_PRESENT'],
    evidence: { invoices: [{ id: id(8), paymentStatus: 'unpaid', providerUrl: 'https://private.invalid', customerPhone: 'private' }] } } } });
  const result = await stoppedWorkFinanceApi.get(id(1));
  expect(get).toHaveBeenCalledWith(`/service-orders/${id(1)}/stopped-work-finance`);
  expect(result?.evidence.invoices).toEqual([{ id: id(8) }]);
  get.mockResolvedValue({ data: { data: { customer: { ...customer, customerPayableVnd: 0 }, reasonCodes: [], evidence: {} } } });
  await expect(stoppedWorkFinanceApi.get(id(1))).rejects.toThrow();
});
it('keeps the staff finance panel read-only for Admin and refuses Customer reads', async () => {
  const { default: Panel } = await import('../src/components/console/StoppedWorkFinancePanel.vue');
  staff.userRole = 'CUSTOMER';
  const denied = mount(Panel, { props: { orderId: id(1) } });
  expect(denied.find('button').exists()).toBe(false);
  expect(get).not.toHaveBeenCalled();
  staff.userRole = 'ADMIN';
  get.mockResolvedValue({ data: { data: null } });
  const admin = mount(Panel, { props: { orderId: id(1) } });
  await admin.get('button').trigger('click'); await flushPromises();
  expect(admin.text()).toContain('Chưa có thông tin');
  expect(post).not.toHaveBeenCalled();
});
