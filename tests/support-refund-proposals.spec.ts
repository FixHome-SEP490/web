import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import {
  isLivePendingRefund,
  refundCommandFailure,
  refundProposalsApi,
  RefundProposalContractError,
} from '../src/api/refund-proposals.api';
import { supportCasesApi, type SupportCaseDetail, type SupportWorkbench } from '../src/api/support-cases.api';
import { supportChatApi } from '../src/api/support-chat.api';
import RefundProposalPanel from '../src/components/console/RefundProposalPanel.vue';
import RefundApprovalQueue from '../src/components/console/RefundApprovalQueue.vue';
import SupportDetailPage from '../src/pages/console/SupportDetailPage.vue';
import SupportQueuePage from '../src/pages/console/SupportQueuePage.vue';

const CASE = '11111111-1111-4111-8111-111111111111';
const PID = '33333333-3333-4333-8333-333333333333';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FUTURE = '2099-12-26T08:30:00.000Z';
const LIST_URL = `/support/cases/${CASE}/refund-proposals`;

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const httpError = (status: number, code?: string) => ({ response: { status, data: code ? { error: { code, message: 'x' } } : {} } });
const proposal = (over: Record<string, unknown> = {}) => ({
  id: PID, caseId: CASE, status: 'PENDING', amountVnd: 150000, grossRefundVnd: null, funded: false, liableParty: 'platform',
  reason: 'Bảo hành không khắc phục được', invoiceGrandTotalVnd: 400000, refundedBeforeVnd: 0, remainingRefundableVnd: 400000,
  proposedBy: 'sm-a', proposedAt: '2026-12-23T03:20:00.000Z', expiresAt: FUTURE, decidedBy: null, decidedAt: null,
  decisionNote: null, failureCode: null, customerWalletTransactionId: null,
  capabilities: { canWithdraw: false, canApprove: false, canReject: false }, ...over,
});
const receipt = (body: { commandId: string }, kind: string, status = 'PENDING') => envelope(
  { receipt: { kind, commandId: body.commandId, proposalId: PID, caseId: CASE, status, amountVnd: 150000, grossRefundVnd: null,
    customerWalletTransactionId: null, caseWorkflowVersion: 5, at: '2026-12-23T03:20:00.000Z' } }, { replayed: false });
const CONTEXT_URL = `${LIST_URL}/context`;
/** BE 4f747c7: the propose form's invoice figures. */
const refundContext = (over: Record<string, unknown> = {}) => ({
  caseId: CASE, invoiceId: 'inv-1', invoicePaid: true, hasVoucher: false, invoiceGrandTotalVnd: 400000, refundedBeforeVnd: 100000,
  pendingProposedVnd: 0, remainingRefundableVnd: 300000, grossRefund: null, ...over,
});
const caseRow = (over: Record<string, unknown> = {}) => ({
  id: CASE, caseType: 'warranty_dispute', status: 'in_review', serviceOrderId: 'order-1', customerId: 'customer-1',
  assignedManagerId: 'sm-a', workflowVersion: 4, invoice: { id: 'inv-1', laborTotal: 300000, partsTotal: 100000, grandTotal: 400000,
    paymentStatus: 'paid', issuedAt: '2026-12-20T03:00:00.000Z' }, ...over,
}) as unknown as SupportCaseDetail;

describe('refundProposalsApi (D3)', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reads rows strictly: a missing field is null, a raw capability only counts when true, a bad row is refused', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([{ id: PID, caseId: CASE, status: 'EXECUTED', amountVnd: '150000',
      liableParty: 'someone', capabilities: { canApprove: 'yes' } }]));
    const [row] = await refundProposalsApi.listForCase(CASE);
    expect(row).toMatchObject({ status: 'EXECUTED', amountVnd: null, liableParty: null, reason: null, expiresAt: null,
      capabilities: { canWithdraw: false, canApprove: false, canReject: false } });
    apiClientMock.get.mockResolvedValueOnce(envelope([{ id: PID, caseId: CASE, status: 'DONE' }]));
    await expect(refundProposalsApi.listForCase(CASE)).rejects.toBeInstanceOf(RefundProposalContractError);
  });

  it('queue caps the page size at 50 and keeps total only when the server sent it', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([proposal()], { page: 1, limit: 50, total: 3, totalPages: 1 }));
    expect((await refundProposalsApi.queue({ page: 1, limit: 200 })).total).toBe(3);
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/support/refund-proposals', { params: { page: 1, limit: 50 } });
    apiClientMock.get.mockResolvedValueOnce(envelope([]));
    expect((await refundProposalsApi.queue()).total).toBeNull();
  });

  it('sends the contract fields and refuses a non UUID v4 commandId before any request', async () => {
    apiClientMock.post.mockImplementation((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_PROPOSED')));
    const commandId = crypto.randomUUID();
    await refundProposalsApi.propose(CASE, { commandId, expectedVersion: 4, amount: 0, grossRefundVnd: 200000, liableParty: 'platform',
      reason: '  Bảo hành không khắc phục được  ' });
    expect(apiClientMock.post).toHaveBeenCalledWith(LIST_URL, { commandId, expectedVersion: 4, amount: 0, grossRefundVnd: 200000,
      liableParty: 'platform', reason: 'Bảo hành không khắc phục được', evidenceRefs: [] });
    await expect(refundProposalsApi.approve(CASE, PID, 'not-a-uuid')).rejects.toBeInstanceOf(RefundProposalContractError);
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
  });

  it('classifies failures by code and status, and a pending row past its deadline is not live', () => {
    expect(refundCommandFailure(httpError(409, 'REFUND_PROPOSAL_STALE'))).toBe('stale');
    expect(refundCommandFailure(httpError(409, 'REFUND_EXECUTION_FAILED'))).toBe('execution_failed');
    expect(refundCommandFailure(httpError(503))).toBe('busy');
    expect(refundCommandFailure(httpError(403, 'RBAC_FORBIDDEN'))).toBe('forbidden');
    expect(refundCommandFailure(httpError(409))).toBe('conflict');
    expect(refundCommandFailure(new Error('offline'))).toBe('retryable');
    expect(isLivePendingRefund({ status: 'PENDING', expiresAt: '2000-01-01T00:00:00.000Z' })).toBe(false);
    expect(isLivePendingRefund({ status: 'PENDING', expiresAt: FUTURE })).toBe(true);
  });
});

describe('RefundProposalPanel (D3, block A)', () => {
  beforeEach(() => vi.resetAllMocks());
  const mountPanel = (props: Record<string, unknown> = {}) => mount(RefundProposalPanel, {
    props: { supportCase: caseRow(), currentUserId: 'sm-a', canPropose: false, ...props },
    attachTo: document.body,
  });

  it('owner proposes with expectedVersion and a UUID; a 503 keeps the same commandId for "Gửi lại"; then reads again', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext() : []));
    const wrapper = mountPanel({ canPropose: true });
    await flushPromises();
    // BE 4f747c7: the figures show before any proposal, from the context read.
    expect(wrapper.get('[data-testid="refund-summary"]').text()).toMatch(/Hoá đơn 400\.000 ₫ · Đã hoàn 100\.000 ₫ ·\s+Còn hoàn được 300\.000 ₫/);
    await wrapper.get('[data-testid="refund-propose-open"]').trigger('click');
    // No voucher: no gross field, and the amount is capped by what is still refundable.
    expect(wrapper.find('[data-testid="refund-gross"]').exists()).toBe(false);
    await wrapper.get('[data-testid="refund-amount"]').setValue('350000');
    await wrapper.get('[data-testid="refund-reason"]').setValue('Bảo hành không khắc phục được');
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="refund-error"]').text()).toBe('Số tiền không vượt 300.000 ₫.');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="refund-amount"]').setValue('150000');
    await wrapper.get('[data-testid="refund-reason"]').setValue('Bảo hành không khắc phục được');
    apiClientMock.post.mockRejectedValueOnce(httpError(503));
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Hệ thống bận, bấm Gửi lại.');
    expect(wrapper.get('[data-testid="refund-propose"]').text()).toBe('Gửi lại');
    const first = apiClientMock.post.mock.calls[0];
    expect(first[0]).toBe(LIST_URL);
    expect(first[1]).toMatchObject({ expectedVersion: 4, amount: 150000, liableParty: 'platform' });
    expect(first[1]).not.toHaveProperty('grossRefundVnd');
    expect(first[1].commandId).toMatch(UUID);

    apiClientMock.post.mockImplementationOnce((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_PROPOSED')));
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext({ pendingProposedVnd: 150000, remainingRefundableVnd: 150000 })
      : [proposal({ proposedBy: 'sm-a', capabilities: { canWithdraw: true, canApprove: false, canReject: false } })]));
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[1][1].commandId).toBe(first[1].commandId);
    expect(wrapper.emitted('refresh')?.at(-1)?.[0]).toContain('Đã gửi đề xuất hoàn tiền');
    // Read again after the answer: the list and (BE 4f747c7) the form's invoice figures.
    expect(apiClientMock.get.mock.calls.slice(-2).map((call) => call[0]).sort()).toEqual([LIST_URL, CONTEXT_URL].sort());
    // The proposer only withdraws: no approve or reject on their own proposal, and the party is in Vietnamese.
    expect(wrapper.find('[data-testid="refund-withdraw"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="refund-approve"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="refund-reject-open"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="refund-live"]').text()).toContain('Bên chịu: Nền tảng');
    expect(wrapper.text()).not.toContain('platform');
    expect(wrapper.emitted('state')?.at(-1)?.[0]).toEqual({ known: true, live: true, any: true });
    wrapper.unmount();
  });

  it('an approver sees approve from the case list capabilities and the proposer by name; execution failure reads the FAILED row again', async () => {
    // Behaviour changed (BE 4f747c7): the case list computes canApprove/canReject, so the queue is never read here.
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === LIST_URL) return envelope([proposal({ proposedByName: 'Quản lý A', capabilities: { canWithdraw: false, canApprove: true, canReject: true } })]);
      if (url === CONTEXT_URL) return envelope(refundContext());
      throw new Error(url);
    });
    const wrapper = mountPanel({ currentUserId: 'admin-1', canDecide: true });
    await flushPromises();
    expect(apiClientMock.get).not.toHaveBeenCalledWith('/support/refund-proposals', expect.anything());
    expect(wrapper.get('[data-testid="refund-live"]').text()).toContain('Đề xuất: Quản lý A');
    expect(wrapper.get('[data-testid="refund-live"]').text()).not.toContain('Quản lý khác');
    expect(wrapper.find('[data-testid="refund-withdraw"]').exists()).toBe(false);
    await wrapper.get('[data-testid="refund-approve"]').trigger('click');
    await flushPromises();
    const dialog = document.body.querySelector('[role="dialog"], [role="alertdialog"]');
    expect(dialog?.textContent).toContain('Hoàn 150.000 ₫ vào ví khách và đóng hồ sơ?');

    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'REFUND_EXECUTION_FAILED'));
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === LIST_URL) return envelope([proposal({ status: 'FAILED', failureCode: 'REFUND_EXCEEDS_PAID', decidedBy: 'sm-b', decidedByName: 'Quản lý B', decidedAt: '2026-12-23T04:00:00.000Z' })]);
      return envelope(refundContext());
    });
    const confirm = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Duyệt và hoàn tiền'
      && b.closest('[role="dialog"], [role="alertdialog"]'));
    confirm!.click();
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`${LIST_URL}/${PID}/approve`);
    expect(wrapper.get('[data-testid="refund-error"]').text()).toContain('Không hoàn được: mã REFUND_EXCEEDS_PAID');
    expect(wrapper.get('[data-testid="refund-history-row"]').attributes('data-status')).toBe('FAILED');
    expect(wrapper.get('[data-testid="refund-history-row"]').text()).toContain('Thất bại');
    expect(wrapper.get('[data-testid="refund-decided-by"]').text()).toBe('Người quyết định: Quản lý B');
    expect(wrapper.find('[data-testid="refund-approve"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a 403 reads again and hides the buttons; a stale proposal says to withdraw and propose again', async () => {
    let approver = true;
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return envelope(refundContext());
      // The case list recomputes the capabilities from a fresh permission read.
      return envelope([proposal({ capabilities: { canWithdraw: false, canApprove: approver, canReject: approver } })]);
    });
    const wrapper = mountPanel({ currentUserId: 'admin-1', canDecide: true });
    await flushPromises();
    await wrapper.get('[data-testid="refund-reject-open"]').trigger('click');
    await wrapper.get('[data-testid="refund-reject-note"]').setValue('Ngắn');
    await wrapper.get('[data-testid="refund-reject-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="refund-error"]').text()).toContain('10 đến 500 ký tự');
    expect(apiClientMock.post).not.toHaveBeenCalled();

    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'REFUND_PROPOSAL_STALE'));
    await wrapper.get('[data-testid="refund-reject-note"]').setValue('Thiếu ảnh hiện trạng sau bảo hành.');
    await wrapper.get('[data-testid="refund-reject-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="refund-error"]').text()).toBe('Hồ sơ hoặc hoá đơn đã đổi sau khi đề xuất. Hãy rút và đề xuất lại.');

    approver = false;
    apiClientMock.post.mockRejectedValueOnce(httpError(403, 'RBAC_FORBIDDEN'));
    await wrapper.get('[data-testid="refund-approve"]').trigger('click');
    const confirm = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Duyệt và hoàn tiền'
      && b.closest('[role="dialog"], [role="alertdialog"]'));
    confirm!.click();
    await flushPromises();
    expect(wrapper.get('[data-testid="refund-error"]').text()).toContain('không còn quyền');
    expect(wrapper.find('[data-testid="refund-approve"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="refund-reject-open"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is not shown when the list answers 403 or for another case type', async () => {
    apiClientMock.get.mockRejectedValue(httpError(403));
    const forbidden = mountPanel();
    await flushPromises();
    expect(forbidden.find('[data-testid="refund-proposal-panel"]').exists()).toBe(false);
    forbidden.unmount();
    // The list and the context are read together for an eligible case; another case type reads nothing.
    const before = apiClientMock.get.mock.calls.length;
    const other = mountPanel({ supportCase: caseRow({ caseType: 'quality' }) });
    await flushPromises();
    expect(other.find('[data-testid="refund-proposal-panel"]').exists()).toBe(false);
    expect(apiClientMock.get).toHaveBeenCalledTimes(before);
    other.unmount();
  });

  it('a voucher invoice requires the gross amount within its limit and allows 0 for the customer', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL
      ? refundContext({ hasVoucher: true, remainingRefundableVnd: null, grossRefund: { originalGrossVnd: 400000, refundedGrossVnd: 100000, maxGrossRefundVnd: 300000 } })
      : []));
    const wrapper = mountPanel({ canPropose: true });
    await flushPromises();
    expect(wrapper.get('[data-testid="refund-summary"]').text()).toContain('Còn hoàn được (trước voucher) 300.000 ₫');
    await wrapper.get('[data-testid="refund-propose-open"]').trigger('click');
    await wrapper.get('[data-testid="refund-amount"]').setValue('0');
    await wrapper.get('[data-testid="refund-reason"]').setValue('Bảo hành không khắc phục được');
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="refund-error"]').text()).toBe('Hoá đơn có voucher: nhập tổng hoàn (trước voucher).');
    await wrapper.get('[data-testid="refund-gross"]').setValue('350000');
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    expect(wrapper.get('[data-testid="refund-error"]').text()).toBe('Tổng hoàn (trước voucher) không vượt 300.000 ₫.');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    apiClientMock.post.mockImplementationOnce((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_PROPOSED')));
    await wrapper.get('[data-testid="refund-gross"]').setValue('200000');
    await wrapper.get('[data-testid="refund-propose-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ amount: 0, grossRefundVnd: 200000 });
    wrapper.unmount();
  });

  it('an unpaid invoice locks the form with the reason; a failed context read offers a retry', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext({ invoicePaid: false }) : []));
    let wrapper = mountPanel({ canPropose: true });
    await flushPromises();
    expect(wrapper.get('[data-testid="refund-form-block"]').text()).toContain('Hoá đơn chưa thanh toán');
    expect(wrapper.get('[data-testid="refund-propose-open"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();

    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) throw httpError(500);
      return envelope([]);
    });
    wrapper = mountPanel({ canPropose: true });
    await flushPromises();
    expect(wrapper.get('[data-testid="refund-form-block"]').text()).toContain('Chưa đọc được hoá đơn');
    expect(wrapper.get('[data-testid="refund-propose-open"]').attributes('disabled')).toBeDefined();
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext() : []));
    await wrapper.get('[data-testid="refund-context-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="refund-form-block"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="refund-propose-open"]').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  const approveFromDialog = async (wrapper: ReturnType<typeof mountPanel>) => {
    await wrapper.get('[data-testid="refund-approve"]').trigger('click');
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Duyệt và hoàn tiền'
      && b.closest('[role="dialog"], [role="alertdialog"]'))!.click();
    await flushPromises();
  };

  it('PO 24/12: without canDecide nobody approves or rejects, whatever the list returns; withdraw stays', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext()
      : [proposal({ capabilities: { canWithdraw: true, canApprove: true, canReject: true } })]));
    const wrapper = mountPanel({ currentUserId: 'sm-b' });
    await flushPromises();
    expect(wrapper.find('[data-testid="refund-approve"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="refund-reject-open"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="refund-withdraw"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="refund-live"]').text()).toContain('Admin sẽ duyệt');
    wrapper.unmount();
  });

  it('says the money went back only when the receipt is EXECUTED', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext()
      : [proposal({ capabilities: { canWithdraw: false, canApprove: true, canReject: true } })]));
    const wrapper = mountPanel({ currentUserId: 'admin-1', canDecide: true });
    await flushPromises();
    apiClientMock.post.mockImplementationOnce((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_EXECUTED', 'PENDING')));
    await approveFromDialog(wrapper);
    expect(wrapper.get('[data-testid="refund-notice"]').text()).toContain('chưa xác nhận đã hoàn tiền');
    expect(wrapper.text()).not.toContain('Đã hoàn tiền vào ví khách');
    apiClientMock.post.mockImplementationOnce((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_EXECUTED', 'EXECUTED')));
    await approveFromDialog(wrapper);
    expect(wrapper.get('[data-testid="refund-notice"]').text()).toBe('Đã hoàn tiền vào ví khách và đóng hồ sơ.');
    wrapper.unmount();
  });

  it('a lost approve answer keeps the same commandId for "Gửi lại" and never claims a refund', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => envelope(url === CONTEXT_URL ? refundContext()
      : [proposal({ capabilities: { canWithdraw: false, canApprove: true, canReject: true } })]));
    const wrapper = mountPanel({ currentUserId: 'admin-1', canDecide: true });
    await flushPromises();
    apiClientMock.post.mockRejectedValueOnce(new Error('offline'));
    await approveFromDialog(wrapper);
    expect(wrapper.find('[data-testid="refund-notice"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="refund-approve"]').text()).toBe('Gửi lại');
    apiClientMock.post.mockImplementationOnce((_u: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REFUND_EXECUTED', 'EXECUTED')));
    await wrapper.get('[data-testid="refund-approve"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[1][1].commandId).toBe(apiClientMock.post.mock.calls[0][1].commandId);
    wrapper.unmount();
  });
});

const signIn = (permissions: string[], id = 'sm-b', role = UserRole.SERVICE_MANAGER) => useAuthStore().setAuth('test-token', {
  id, fullName: 'Quản lý', email: 'sm@example.test', status: 'ACTIVE', role, permissions,
});
const signInAdmin = () => signIn(['support:read_all', 'refund:approve'], 'admin-1', UserRole.ADMIN);

describe('Approver queue (D3, tab B)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
  });
  const router = () => createRouter({ history: createMemoryHistory(), routes: [
    { path: '/console/support', component: SupportQueuePage },
    { path: '/console/support/:id', component: { template: '<div />' } },
  ] });

  it('the tab shows for an Admin (PO 24/12/2026), its badge only from meta.total, and a row opens the case at #case-refund', async () => {
    signInAdmin();
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/refund-proposals') return envelope([proposal({ proposedByName: 'Quản lý A', amountVnd: 0, grossRefundVnd: 200000 })], { page: 1, limit: 20, total: 3, totalPages: 1 });
      return envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 });
    });
    const r = router();
    await r.push('/console/support?view=refunds');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [r] } });
    await flushPromises();
    expect(wrapper.get('[data-testid="support-view-refunds"]').text()).toContain('3');
    expect(wrapper.find('[role="search"]').exists()).toBe(false);
    const row = wrapper.get('[data-testid="refund-queue-row"]');
    expect(row.text()).toContain('Nền tảng');
    expect(row.text()).not.toContain('platform');
    // A voucher invoice: 0 ₫ to the customer never stands alone.
    expect(row.text()).toMatch(/Tổng hoàn trước voucher 200\.000/);
    // BE 4f747c7: the proposer's name, in place of "Quản lý khác".
    expect(row.text()).toContain('Quản lý A');
    expect(row.text()).not.toContain('Quản lý khác');
    await row.trigger('click');
    await flushPromises();
    expect(r.currentRoute.value.fullPath).toBe(`/console/support/${CASE}#case-refund`);
    wrapper.unmount();
  });

  it('no badge without a server total, the empty sentence, and no tab for a service manager even with an old refund:approve', async () => {
    signInAdmin();
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/support/refund-proposals') return envelope([]);
      return envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 });
    });
    const r = router();
    await r.push('/console/support?view=refunds');
    const wrapper = mount(SupportQueuePage, { global: { plugins: [r] } });
    await flushPromises();
    expect(wrapper.get('[data-testid="support-view-refunds"]').text()).toBe('Chờ duyệt hoàn tiền');
    expect(wrapper.get('[data-testid="refund-approval-queue"]').text()).toContain('Không có đề xuất nào chờ duyệt.');
    wrapper.unmount();

    signIn(['support:read_all', 'support:resolve', 'refund:approve']);
    vi.resetAllMocks();
    apiClientMock.get.mockResolvedValue(envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 }));
    const plain = mount(SupportQueuePage, { global: { plugins: [r] } });
    await flushPromises();
    expect(plain.find('[data-testid="support-view-refunds"]').exists()).toBe(false);
    expect(apiClientMock.get.mock.calls.some(([url]) => url === '/support/refund-proposals')).toBe(false);
    plain.unmount();
  });

  it('a failed read shows the load error with a retry', async () => {
    signInAdmin();
    apiClientMock.get.mockRejectedValue(new Error('offline'));
    const r = router();
    await r.push('/console/support');
    const wrapper = mount(RefundApprovalQueue, { global: { plugins: [r] } });
    await flushPromises();
    expect(wrapper.find('[data-testid="console-load-error"]').exists()).toBe(true);
    expect(wrapper.emitted('total')?.at(-1)).toEqual([null]);
    wrapper.unmount();
  });
});

describe('SupportDetailPage with refund proposals (D3, resolve)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    document.body.replaceChildren();
    vi.spyOn(supportChatApi, 'channels').mockRejectedValue({ response: { status: 404, data: {} } });
  });

  const advice = (row: SupportCaseDetail): SupportWorkbench => ({
    caseId: row.id, workflowVersion: row.workflowVersion ?? 0, assignedManagerId: row.assignedManagerId ?? null,
    ownerName: null, customerName: null, technicianName: null, serviceName: null, scheduledAt: null,
    etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE', verifiedStop: false, nextAction: 'REVIEW',
    reason: 'Theo máy chủ.', canEscalate: true,
    rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
  } as SupportWorkbench);

  const mountPage = async (rows: unknown[], login = () => signIn(['support:read_all', 'support:resolve', 'refund:propose'], 'sm-a')) => {
    login();
    vi.spyOn(supportCasesApi, 'getWorkbench').mockImplementation(async (row) => advice(row));
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === `/support/cases/${CASE}`) {
        return envelope({ ...caseRow(), invoice: undefined, bookingId: 'b-1', technicianId: 't-1', reason: 'Bảo hành không đạt',
          description: null, resolutionCode: null, resolutionReason: null, evidenceRefs: null, resolvedAt: null, isUrgent: false,
          respondBy: null, holdCompletion: false, liableParty: null, amount: null, createdAt: '2026-12-20T03:00:00.000Z',
          updatedAt: '2026-12-20T03:00:00.000Z' });
      }
      if (url === LIST_URL) return envelope(rows);
      if (url === CONTEXT_URL) return envelope(refundContext());
      throw new Error(url);
    });
    const r = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support/:id', component: SupportDetailPage },
      { path: '/console/support', component: { template: '<div />' } },
    ] });
    await r.push(`/console/support/${CASE}`);
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [r] }, attachTo: document.body });
    await r.isReady();
    await flushPromises();
    return wrapper;
  };
  const codes = (wrapper: Awaited<ReturnType<typeof mountPage>>) => Array.from(
    wrapper.get('#case-resolve').findAll('select')[1].element.querySelectorAll('option')).map((o) => o.value);

  it('a live proposal locks the resolve form with the reason and a link to the block', async () => {
    const wrapper = await mountPage([proposal({ proposedBy: 'sm-a', capabilities: { canWithdraw: true, canApprove: false, canReject: false } })]);
    expect(wrapper.get('[data-testid="resolve-refund-pending-hint"]').text()).toBe(
      'Đang có đề xuất hoàn tiền chờ duyệt. Rút đề xuất hoặc chờ Admin duyệt trước khi kết luận.');
    expect(wrapper.get('#case-resolve fieldset').attributes('disabled')).toBeDefined();
    expect(wrapper.get('#case-resolve a').attributes('href')).toBe('#case-refund');
    expect(wrapper.find('[data-testid="refund-propose-open"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('the resolve form never offers "Hoàn tiền vào ví" and points to the proposal block (PO 24/12)', async () => {
    const had = await mountPage([proposal({ status: 'REJECTED', decisionNote: 'Thiếu ảnh hiện trạng.' })]);
    expect(had.find('[data-testid="resolve-refund-pending-hint"]').exists()).toBe(false);
    expect(codes(had)).not.toContain('refund_to_wallet');
    expect(had.get('[data-testid="refund-history-row"]').text()).toContain('Ghi chú: Thiếu ảnh hiện trạng.');
    had.unmount();

    const none = await mountPage([]);
    expect(codes(none)).not.toContain('refund_to_wallet');
    expect(none.get('[data-testid="resolve-refund-proposal-hint"] a').attributes('href')).toBe('#case-refund');
    expect(none.find('[data-testid="refund-propose-open"]').exists()).toBe(true);
    expect(none.find('[data-testid="refund-grant-hint"]').exists()).toBe(false);
    none.unmount();
  });

  it('a service manager without refund:propose reads that an Admin must grant it', async () => {
    const wrapper = await mountPage([], () => signIn(['support:read_all', 'support:resolve'], 'sm-a'));
    expect(wrapper.find('[data-testid="refund-propose-open"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="refund-grant-hint"]').text()).toContain('Cần Admin cấp quyền');
    wrapper.unmount();
  });

  it('an Admin decides on the case page; a service manager with the same list does not', async () => {
    const rows = [proposal({ capabilities: { canWithdraw: false, canApprove: true, canReject: true } })];
    const admin = await mountPage(rows, signInAdmin);
    expect(admin.find('[data-testid="refund-approve"]').exists()).toBe(true);
    expect(admin.get('[data-testid="refund-approve"]').attributes('disabled')).toBeUndefined();
    expect(admin.find('[data-testid="refund-propose-open"]').exists()).toBe(false);
    admin.unmount();
    const sm = await mountPage(rows, () => signIn(['support:read_all', 'support:resolve', 'refund:propose', 'refund:approve'], 'sm-b'));
    expect(sm.find('[data-testid="refund-approve"]').exists()).toBe(false);
    sm.unmount();
  });

  it('409 REFUND_REQUIRES_APPROVAL on resolve reads the case again and points to the proposal', async () => {
    const wrapper = await mountPage([]);
    const form = wrapper.get('#case-resolve');
    await form.findAll('select')[1].setValue('no_action');
    await form.get('textarea').setValue('Khách đồng ý đóng hồ sơ sau khi trao đổi.');
    await form.get('form').trigger('submit');
    await flushPromises();
    apiClientMock.post.mockRejectedValueOnce(httpError(409, 'REFUND_REQUIRES_APPROVAL'));
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('Gửi kết quả'))!.click();
    await flushPromises();
    expect(wrapper.get('[data-testid="case-conflict-notice"]').text()).toContain('phải qua Đề xuất hoàn tiền');
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(apiClientMock.get.mock.calls.filter(([url]) => url === `/support/cases/${CASE}`)).toHaveLength(2);
    wrapper.unmount();
  });
});
