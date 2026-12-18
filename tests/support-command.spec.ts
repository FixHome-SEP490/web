import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import {
  normalizeSupportReceipt,
  supportCasesApi,
  supportCommandFailure,
  type SupportCaseDetail,
} from '../src/api/support-cases.api';
import { normalizeSupportChatChannel } from '../src/api/support-chat.api';
import { useSupportCommand } from '../src/composables/useSupportCommand';

const CASE = '11111111-1111-4111-8111-111111111111';
const COMMAND = '22222222-2222-4222-8222-222222222222';
const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });
const httpError = (status: number, code?: string) => ({
  response: { status, data: { success: false, statusCode: status, ...(code ? { error: { code, message: 'x' } } : {}), path: '/x' } },
});

describe('phase 2 command receipt', () => {
  it('reads the receipt, keeps slice ids aside and marks a replay', () => {
    const receipt = normalizeSupportReceipt({
      receipt: { commandId: COMMAND, kind: 'REBOOK_PROPOSED', caseId: CASE, outcome: 'APPLIED', caseVersion: 0, at: '2026-12-18T09:00:00.000Z', proposalId: 'p-1' },
      case: {},
    }, COMMAND, { replayed: true });
    expect(receipt).toMatchObject({ kind: 'REBOOK_PROPOSED', caseVersion: 0, replayed: true, extra: { proposalId: 'p-1' } });
  });

  it('refuses a receipt for another command or without a time', () => {
    const base = { commandId: COMMAND, kind: 'X', caseId: CASE, outcome: 'APPLIED', caseVersion: 1, at: '2026-12-18T09:00:00.000Z' };
    expect(() => normalizeSupportReceipt({ receipt: { ...base, commandId: 'other' } }, COMMAND)).toThrow();
    expect(() => normalizeSupportReceipt({ receipt: { ...base, at: 'later' } }, COMMAND)).toThrow();
    expect(() => normalizeSupportReceipt({ receipt: { ...base, caseVersion: -1 } }, COMMAND)).toThrow();
  });

  it('branches on error.code only, with safe defaults by status', () => {
    expect(supportCommandFailure(httpError(409, 'SUPPORT_CASE_VERSION_CHANGED'))).toBe('version_changed');
    expect(supportCommandFailure(httpError(409, 'SUPPORT_CASE_NOT_OWNER'))).toBe('not_owner');
    expect(supportCommandFailure(httpError(409, 'SUPPORT_ACTION_UNAVAILABLE'))).toBe('unavailable');
    expect(supportCommandFailure(httpError(409, 'SUPPORT_COMMAND_REUSED'))).toBe('command_reused');
    expect(supportCommandFailure(httpError(409))).toBe('version_changed');
    expect(supportCommandFailure(httpError(403))).toBe('forbidden');
    expect(supportCommandFailure(httpError(404))).toBe('not_found');
    expect(supportCommandFailure(httpError(400))).toBe('invalid');
    expect(supportCommandFailure(httpError(503))).toBe('retryable');
    expect(supportCommandFailure(new Error('offline'))).toBe('retryable');
  });
});

describe('useSupportCommand', () => {
  let n = 0;
  const ids = () => `cmd-${++n}`;
  beforeEach(() => { n = 0; });

  it('keeps one id per intent so a send without an answer is the same command when pressed again', async () => {
    const command = useSupportCommand(ids);
    const sent: string[] = [];
    const first = await command.run('reason A', async (id) => { sent.push(id); throw new Error('offline'); });
    expect(first).toEqual({ ok: false, failure: 'retryable' });
    await command.run('reason A', async (id) => { sent.push(id); return 'ok'; });
    expect(sent).toEqual(['cmd-1', 'cmd-1']);
    // After a receipt the next intent is a new command.
    await command.run('reason A', async (id) => { sent.push(id); return 'ok'; });
    expect(sent[2]).toBe('cmd-2');
  });

  it('after SUPPORT_COMMAND_REUSED does not send again until the form changes', async () => {
    const command = useSupportCommand(ids);
    const send = vi.fn().mockRejectedValueOnce(httpError(409, 'SUPPORT_COMMAND_REUSED')).mockResolvedValue('ok');
    expect(await command.run('reason A', send)).toEqual({ ok: false, failure: 'command_reused' });
    expect(await command.run('reason A', send)).toEqual({ ok: false, failure: 'blocked' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await command.run('reason B', send)).toEqual({ ok: true, value: 'ok' });
    expect(send).toHaveBeenLastCalledWith('cmd-2');
  });

  it('after a changed case the next press is a new command and nothing is sent by itself', async () => {
    const command = useSupportCommand(ids);
    const send = vi.fn().mockRejectedValueOnce(httpError(409, 'SUPPORT_CASE_VERSION_CHANGED')).mockResolvedValue('ok');
    expect(await command.run('reason A', send)).toEqual({ ok: false, failure: 'version_changed' });
    expect(send).toHaveBeenCalledTimes(1);
    await command.run('reason A', send);
    expect(send).toHaveBeenLastCalledWith('cmd-2');
  });

  it('refuses a second press while one is on its way', async () => {
    const command = useSupportCommand(ids);
    let finish!: (value: string) => void;
    const running = command.run('x', () => new Promise<string>((resolve) => { finish = resolve; }));
    expect(await command.run('x', async () => 'again')).toEqual({ ok: false, failure: 'busy' });
    finish('ok');
    expect(await running).toEqual({ ok: true, value: 'ok' });
  });
});

describe('phase 2 values from a newer server never break the reader', () => {
  beforeEach(() => vi.clearAllMocks());

  const mine = (extra: Record<string, unknown>) => ({
    id: CASE, caseType: 'technician_replacement', status: 'in_review', bookingId: null, serviceOrderId: 'order-1',
    reason: 'Kỹ thuật viên không thể tiếp tục.', description: null, resolutionReason: null, evidenceRefs: null,
    isUrgent: false, respondBy: null, resolvedAt: null, createdAt: '2026-12-18T07:00:00.000Z', updatedAt: '2026-12-18T07:00:00.000Z',
    ...extra,
  });

  it.each(['CONFIRM_PROPOSAL', 'WAIT_FOR_TECHNICIAN', 'VIEW_NEW_ORDER'])('reads nextStep %s', async (nextStep) => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ waitingOn: nextStep === 'WAIT_FOR_TECHNICIAN' ? 'technician' : 'customer', nextStep })));
    expect((await supportCasesApi.getMine(CASE)).nextStep).toBe(nextStep);
  });

  it('C06: canFollowUp only when the server says true; parentCaseId when present', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ status: 'resolved', canFollowUp: true, parentCaseId: 'case-parent' })));
    expect(await supportCasesApi.getMine(CASE)).toMatchObject({ canFollowUp: true, parentCaseId: 'case-parent' });
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ status: 'resolved', canFollowUp: 'yes' })));
    expect(await supportCasesApi.getMine(CASE)).toMatchObject({ canFollowUp: false, parentCaseId: null });
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ status: 'resolved' })));
    expect((await supportCasesApi.getMine(CASE)).canFollowUp).toBe(false);
  });

  it('falls back to the status for an unknown nextStep', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(mine({ waitingOn: 'someone', nextStep: 'SOMETHING_NEW' })));
    expect(await supportCasesApi.getMine(CASE)).toMatchObject({ waitingOn: 'fixhome', nextStep: 'BEING_HANDLED' });
  });

  it('reads an unknown workbench action as read-only, and the new ones as they are', async () => {
    const row = { id: CASE, serviceOrderId: 'order-1', bookingId: 'booking-1', workflowVersion: 0, assignedManagerId: 'sm-1' } as unknown as SupportCaseDetail;
    const workbench = (nextAction: string) => envelope({
      caseId: CASE, workflowVersion: 0, assignedManagerId: 'sm-1', ownerName: null, customerName: null, technicianName: null,
      evidenceCount: 0, verifiedStop: false, stopState: 'NONE', nextAction, canEscalate: false, reason: 'x',
      rebook: { state: 'NOT_APPLICABLE' },
    });
    apiClientMock.get.mockResolvedValueOnce(workbench('WAIT_CUSTOMER_DECISION'));
    expect((await supportCasesApi.getWorkbench(row)).nextAction).toBe('WAIT_CUSTOMER_DECISION');
    apiClientMock.get.mockResolvedValueOnce(workbench('SOMETHING_NEW'));
    expect((await supportCasesApi.getWorkbench(row)).nextAction).toBe('READ_ONLY');
  });

  it('keeps a thread read-only for technician_replaced and for an unknown reason', () => {
    const channel = (readOnlyReason: string) => normalizeSupportChatChannel({
      caseId: CASE, channel: 'technician', canSend: true, readOnlyReason, counterpart: null, unreadCount: 0,
      lastMessage: null, lastReadAt: null, counterpartLastReadAt: null,
    });
    expect(channel('technician_replaced')).toMatchObject({ readOnlyReason: 'technician_replaced', canSend: false });
    expect(channel('something_new')).toMatchObject({ readOnlyReason: 'other', canSend: false });
  });
});
