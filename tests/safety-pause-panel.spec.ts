import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import SafetyPausePanel from '../src/components/console/SafetyPausePanel.vue';
import RebookProposalPanel from '../src/components/console/RebookProposalPanel.vue';
import { supportCasesApi, type SupportCaseDetail, type SupportWorkbench } from '../src/api/support-cases.api';

const CASE = '11111111-1111-4111-8111-111111111111';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAUSE = { id: 'pause-1', pausedAt: '2026-12-18T10:00:00.000Z', reason: 'Kiểm tra lại an toàn điện', pausedByName: 'Quản lý A' };

const workbench = (over: Partial<SupportWorkbench> = {}): SupportWorkbench => ({
  caseId: CASE, workflowVersion: 5, assignedManagerId: 'm1', ownerName: null, customerName: null, technicianName: null,
  serviceName: null, scheduledAt: null, etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE',
  verifiedStop: false, nextAction: 'REVIEW', reason: 'x', canEscalate: false,
  rebookProposal: null, rebookServiceOrderId: null, canProposeRebook: false, canWithdrawProposal: false, canCloseRebook: false,
  contactAttempts: [], nextCallbackAt: null, callbackOverdue: false,
  safetyPause: null, canSafetyPause: false, canReleaseSafetyPause: false,
  rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
  ...over,
});
const receipt = (body: { commandId: string }, kind: string) => Promise.resolve({ data: { success: true, statusCode: 201, message: 'OK',
  data: { receipt: { commandId: body.commandId, kind, caseId: CASE, outcome: 'APPLIED', caseVersion: 6, at: '2026-12-18T10:00:00.000Z', pauseId: 'pause-1' }, case: {} },
  meta: { replayed: false } } });

describe('D01 workbench reads', () => {
  beforeEach(() => vi.clearAllMocks());
  it('reads the pause and its capabilities; older servers read as none', async () => {
    const row = { id: CASE, workflowVersion: 5, assignedManagerId: 'm1' } as unknown as SupportCaseDetail;
    const base = { caseId: CASE, workflowVersion: 5, assignedManagerId: 'm1', canEscalate: false, verifiedStop: false, evidenceCount: 0,
      nextAction: 'REVIEW', stopState: 'NONE', reason: 'x', rebook: { state: 'NOT_APPLICABLE' } };
    const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });
    apiClientMock.get.mockResolvedValueOnce(envelope({ ...base, safetyPause: PAUSE, canSafetyPause: true, canReleaseSafetyPause: true }));
    expect(await supportCasesApi.getWorkbench(row)).toMatchObject({ safetyPause: PAUSE, canSafetyPause: false, canReleaseSafetyPause: true });
    apiClientMock.get.mockResolvedValueOnce(envelope(base));
    expect(await supportCasesApi.getWorkbench(row)).toMatchObject({ safetyPause: null, canSafetyPause: false, canReleaseSafetyPause: false });
  });
});

describe('SafetyPausePanel (D01)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { document.body.innerHTML = ''; });
  const mountPanel = (wb: SupportWorkbench) => mount(SafetyPausePanel, { props: { workbench: wb }, attachTo: document.body });

  it('shows nothing without a pause or a capability', () => {
    expect(mountPanel(workbench()).find('[data-testid="safety-pause-panel"]').exists()).toBe(false);
  });

  it('pause: confirms the consequence (no money words), then sends commandId, expectedVersion and the reason', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => receipt(body, 'SAFETY_PAUSED'));
    const wrapper = mountPanel(workbench({ canSafetyPause: true }));
    await wrapper.get('[data-testid="safety-pause-reason"]').setValue('Nghi ngờ rò điện, cần kiểm tra');
    await wrapper.get('[data-testid="safety-pause-form"]').trigger('submit');
    await flushPromises();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('không chuyển sang hoàn tất');
    expect(dialog.textContent).not.toMatch(/giữ tiền|tiền/i);
    [...dialog.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Tạm dừng')!.click();
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/support/cases/${CASE}/safety-pause`);
    expect(body).toEqual({ commandId: expect.stringMatching(UUID), expectedVersion: 5, reason: 'Nghi ngờ rò điện, cần kiểm tra' });
    expect(wrapper.emitted('done')?.[0][0]).toContain('không tự hoàn tất');
    wrapper.unmount();
  });

  it('release: says the order completes once eligible, not by itself', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => receipt(body, 'SAFETY_RELEASED'));
    const wrapper = mountPanel(workbench({ safetyPause: PAUSE, canReleaseSafetyPause: true }));
    expect(wrapper.get('[data-testid="safety-pause-active"]').text()).toContain('Kiểm tra lại an toàn điện');
    expect(wrapper.get('[data-testid="safety-pause-active"]').text()).toContain('Quản lý A');
    await wrapper.get('[data-testid="safety-pause-reason"]').setValue('Đã kiểm tra xong, an toàn');
    await wrapper.get('[data-testid="safety-pause-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`/support/cases/${CASE}/safety-pause/release`);
    expect(wrapper.emitted('done')?.[0]).toEqual(['Đã gỡ tạm dừng. Đơn sẽ hoàn tất khi đủ điều kiện.']);
    wrapper.unmount();
  });

  it('paused but not the owner: the pause is shown without any button', () => {
    const wrapper = mountPanel(workbench({ safetyPause: PAUSE }));
    expect(wrapper.find('[data-testid="safety-pause-active"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="safety-pause-form"]').exists()).toBe(false);
  });

  it('409 unavailable asks the page to read again', async () => {
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } } } });
    const wrapper = mountPanel(workbench({ safetyPause: PAUSE, canReleaseSafetyPause: true }));
    await wrapper.get('[data-testid="safety-pause-reason"]').setValue('Đã kiểm tra xong, an toàn');
    await wrapper.get('[data-testid="safety-pause-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.emitted('conflict')).toHaveLength(1);
    wrapper.unmount();
  });

  it('close-rebook waits for the release: hint instead of the form', () => {
    const wrapper = mount(RebookProposalPanel, {
      props: { workbench: workbench({ rebookProposal: { id: 'p-1', status: 'DECLINED', version: 2, proposedAt: '2026-12-18T09:00:00.000Z',
        decidedAt: null, invalidatedReason: null, declineNote: null }, canCloseRebook: true, safetyPause: PAUSE }), closeBlocked: true },
      global: { stubs: { RouterLink: true } },
    });
    expect(wrapper.find('[data-testid="rebook-close-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="rebook-close-paused"]').text()).toContain('Gỡ tạm dừng trước khi đóng ca');
  });
});
