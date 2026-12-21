import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('vue-sonner', () => ({ toast: toastMock }));

import RebookProposalPanel from '../src/components/console/RebookProposalPanel.vue';
import type { SupportWorkbench } from '../src/api/support-cases.api';

const CASE = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';
const PROPOSAL = '33333333-3333-4333-8333-333333333333';
const NEW_ORDER = '44444444-4444-4444-8444-444444444444';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const workbench = (over: Partial<SupportWorkbench> = {}): SupportWorkbench => ({
  caseId: CASE, workflowVersion: 7, assignedManagerId: 'm1', ownerName: null, customerName: null, technicianName: null,
  serviceName: null, scheduledAt: null, etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE',
  verifiedStop: false, nextAction: 'REVIEW', reason: 'x', canEscalate: false,
  rebookProposal: null, rebookServiceOrderId: null, canProposeRebook: false, canWithdrawProposal: false, canCloseRebook: false,
  contactAttempts: [], nextCallbackAt: null, callbackOverdue: false,
  rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
  ...over,
});
const proposal = (status: 'PENDING' | 'ACCEPTED' | 'DECLINED', over = {}) => ({
  id: PROPOSAL, status, version: 1, proposedAt: '2026-12-18T10:00:00.000Z', decidedAt: null,
  invalidatedReason: null, declineNote: null, ...over,
});
const receipt = (body: { commandId: string }, kind: string) => ({ data: {
  success: true, statusCode: 201, message: 'OK',
  data: { receipt: { commandId: body.commandId, kind, caseId: CASE, outcome: 'PENDING', caseVersion: 8, at: '2026-12-18T10:00:00.000Z',
    proposalId: PROPOSAL, proposalVersion: 1 }, case: {} },
  meta: { replayed: false },
} });
const mountPanel = (wb: SupportWorkbench, serviceOrderId: string | null = ORDER) => mount(RebookProposalPanel, {
  props: { workbench: wb, serviceOrderId },
  global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
});

describe('RebookProposalPanel (B01/B03, SM)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('shows nothing without a proposal or a capability', () => {
    expect(mountPanel(workbench()).find('[data-testid="rebook-proposal-panel"]').exists()).toBe(false);
  });

  it('propose: sends one commandId, the case workflowVersion and the trimmed reason, then reports done', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REBOOK_PROPOSED')));
    const wrapper = mountPanel(workbench({ canProposeRebook: true }));
    expect(wrapper.find('[data-testid="rebook-withdraw"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="rebook-close-form"]').exists()).toBe(false);
    await wrapper.get('[data-testid="rebook-public-reason"]').setValue('  Thợ không đến được, đề xuất đổi thợ  ');
    await wrapper.get('[data-testid="rebook-propose-form"]').trigger('submit');
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/support/cases/${CASE}/rebook-proposals`);
    expect(body).toMatchObject({ expectedVersion: 7, publicReason: 'Thợ không đến được, đề xuất đổi thợ' });
    expect(body.commandId).toMatch(UUID);
    expect(wrapper.emitted('done')?.[0]).toEqual(['Đã gửi phương án cho khách.']);
  });

  it('pending: withdraw, the hint to withdraw before closing and the customer web link (internal path only)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REBOOK_WITHDRAWN')));
    const wrapper = mountPanel(workbench({ rebookProposal: proposal('PENDING'), canWithdrawProposal: true }));
    expect(wrapper.get('[data-testid="rebook-close-hint"]').text()).toContain('Rút phương án trước');
    expect(wrapper.find('[data-testid="rebook-close-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="rebook-customer-link"]').text()).toContain('Khách xác nhận ngay trong app');
    expect(wrapper.text()).not.toContain('chưa có nút xác nhận');
    await wrapper.get('[data-testid="rebook-copy-link"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/app/orders/${ORDER}?supportCaseId=${CASE}#order-support`);
    await wrapper.get('[data-testid="rebook-withdraw"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`/support/cases/${CASE}/rebook-proposals/${PROPOSAL}/withdraw`);
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ expectedVersion: 7 });
  });

  it('declined: shows the customer note; NOT_REBOOKED only while there is no new order', async () => {
    const wrapper = mountPanel(workbench({ rebookProposal: proposal('DECLINED', { declineNote: 'Tôi muốn giữ thợ cũ' }), canCloseRebook: true }));
    expect(wrapper.get('[data-testid="rebook-decline-note"]').text()).toContain('Tôi muốn giữ thợ cũ');
    expect(wrapper.find('[data-testid="rebook-outcome-rebooked"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="rebook-customer-link"]').exists()).toBe(false);
  });

  it('accepted with a new order: links the order and closes REBOOKED', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REBOOK_CASE_CLOSED')));
    const wrapper = mountPanel(workbench({ rebookProposal: proposal('ACCEPTED'), rebookServiceOrderId: NEW_ORDER, canCloseRebook: true }));
    expect(wrapper.get('[data-testid="rebook-new-order"]').attributes('href')).toBe(`/console/orders/${NEW_ORDER}`);
    expect(wrapper.find('[data-testid="rebook-outcome-not-rebooked"]').exists()).toBe(false);
    await wrapper.get('[data-testid="rebook-outcome-rebooked"]').setValue(true);
    await wrapper.get('[data-testid="rebook-public-note"]').setValue('Đã có thợ mới nhận lịch hẹn');
    await wrapper.get('[data-testid="rebook-close-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`/support/cases/${CASE}/close-rebook`);
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ outcome: 'REBOOKED', publicNote: 'Đã có thợ mới nhận lịch hẹn', expectedVersion: 7 });
  });

  it('409 version changed: asks the page to read the case again, shows no error of its own', async () => {
    apiClientMock.post.mockRejectedValue({ response: { status: 409, data: { error: { code: 'SUPPORT_CASE_VERSION_CHANGED' } } } });
    const wrapper = mountPanel(workbench({ rebookProposal: proposal('PENDING'), canWithdrawProposal: true }));
    await wrapper.get('[data-testid="rebook-withdraw"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('conflict')).toHaveLength(1);
    expect(wrapper.find('[data-testid="rebook-form-error"]').exists()).toBe(false);
  });

  it('network failure keeps the same commandId on the next press', async () => {
    apiClientMock.post.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce((_url: string, body: { commandId: string }) => Promise.resolve(receipt(body, 'REBOOK_WITHDRAWN')));
    const wrapper = mountPanel(workbench({ rebookProposal: proposal('PENDING'), canWithdrawProposal: true }));
    await wrapper.get('[data-testid="rebook-withdraw"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="rebook-form-error"]').text()).toContain('không ghi hai lần');
    await wrapper.get('[data-testid="rebook-withdraw"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[1][1].commandId).toBe(apiClientMock.post.mock.calls[0][1].commandId);
  });
});
