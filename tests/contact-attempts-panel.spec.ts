import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import ContactAttemptsPanel from '../src/components/console/ContactAttemptsPanel.vue';
import { supportCasesApi, type SupportCaseDetail, type SupportWorkbench } from '../src/api/support-cases.api';

const CASE = '11111111-1111-4111-8111-111111111111';
const ME = 'manager-1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const workbench = (over: Partial<SupportWorkbench> = {}): SupportWorkbench => ({
  caseId: CASE, workflowVersion: 4, assignedManagerId: ME, ownerName: null, customerName: null, technicianName: null,
  serviceName: null, scheduledAt: null, etaUpdatedAt: null, etaSeconds: null, evidenceCount: 0, stopState: 'NONE',
  verifiedStop: false, nextAction: 'REVIEW', reason: 'x', canEscalate: false,
  rebookProposal: null, rebookServiceOrderId: null, canProposeRebook: false, canWithdrawProposal: false, canCloseRebook: false,
  contactAttempts: [], nextCallbackAt: null, callbackOverdue: false,
  rebook: { state: 'NOT_APPLICABLE', targetServiceOrderId: null, bookingId: null, visitGroupId: null, status: null },
  ...over,
});
const ok = (body: { commandId: string }) => Promise.resolve({ data: { success: true, statusCode: 201, message: 'OK',
  data: { receipt: { commandId: body.commandId, kind: 'CONTACT_RECORDED', caseId: CASE, outcome: 'RECORDED', caseVersion: 4,
    at: '2026-12-18T10:00:00.000Z', attemptId: 'a-1', recordedAt: '2026-12-18T10:00:00.000Z' }, case: {} }, meta: { replayed: false } } });
const mountPanel = (props: Partial<InstanceType<typeof ContactAttemptsPanel>['$props']> = {}) => mount(ContactAttemptsPanel, {
  props: { workbench: workbench(), hasTechnician: true, canRecord: true, currentUserId: ME, ...props },
  global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
});

describe('C05 workbench reads', () => {
  beforeEach(() => vi.clearAllMocks());
  it('reads the log, drops unreadable rows and keeps the reminder; older servers read as empty', async () => {
    const row = { id: CASE, workflowVersion: 4, assignedManagerId: ME, serviceOrderId: null, bookingId: null } as unknown as SupportCaseDetail;
    const base = { caseId: CASE, workflowVersion: 4, assignedManagerId: ME, canEscalate: false, verifiedStop: false, evidenceCount: 0,
      nextAction: 'REVIEW', stopState: 'NONE', reason: 'x', rebook: { state: 'NOT_APPLICABLE' } };
    apiClientMock.get.mockResolvedValueOnce({ data: { success: true, statusCode: 200, message: 'OK', data: { ...base,
      contactAttempts: [
        { id: 'a-1', party: 'customer', outcome: 'CALLBACK_REQUESTED', callbackAt: '2026-12-19T03:00:00.000Z', note: ' gọi sau ', recordedBy: ME, recordedAt: '2026-12-18T10:00:00.000Z' },
        { id: 'a-2', party: 'neighbour', outcome: 'REACHED', recordedBy: ME, recordedAt: '2026-12-18T09:00:00.000Z' },
      ],
      nextCallbackAt: '2026-12-19T03:00:00.000Z', callbackOverdue: true } } });
    const read = await supportCasesApi.getWorkbench(row);
    expect(read.contactAttempts).toEqual([{ id: 'a-1', party: 'customer', outcome: 'CALLBACK_REQUESTED', callbackAt: '2026-12-19T03:00:00.000Z',
      note: 'gọi sau', recordedBy: ME, recordedAt: '2026-12-18T10:00:00.000Z' }]);
    expect(read).toMatchObject({ nextCallbackAt: '2026-12-19T03:00:00.000Z', callbackOverdue: true });
    apiClientMock.get.mockResolvedValueOnce({ data: { success: true, statusCode: 200, message: 'OK', data: base } });
    expect(await supportCasesApi.getWorkbench(row)).toMatchObject({ contactAttempts: [], nextCallbackAt: null, callbackOverdue: false });
  });
});

describe('ContactAttemptsPanel (C05)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('records a call without expectedVersion and reports done', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => ok(body));
    const wrapper = mountPanel();
    await wrapper.get('[data-testid="contact-party-technician"]').setValue(true);
    await wrapper.get('[data-testid="contact-outcome"]').setValue('NO_ANSWER');
    await wrapper.get('[data-testid="contact-note"]').setValue('  gọi 2 lần  ');
    await wrapper.get('[data-testid="contact-attempt-form"]').trigger('submit');
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/support/cases/${CASE}/contact-attempts`);
    expect(body).toEqual({ commandId: expect.stringMatching(UUID), party: 'technician', outcome: 'NO_ANSWER', note: 'gọi 2 lần' });
    expect(body).not.toHaveProperty('expectedVersion');
    expect(wrapper.emitted('done')?.[0]).toEqual(['Đã ghi kết quả liên hệ.']);
  });

  it('callback: asks for a time within 14 days before sending', async () => {
    apiClientMock.post.mockImplementation((_url: string, body: { commandId: string }) => ok(body));
    const wrapper = mountPanel();
    expect(wrapper.find('[data-testid="contact-callback-at"]').exists()).toBe(false);
    await wrapper.get('[data-testid="contact-outcome"]').setValue('CALLBACK_REQUESTED');
    await wrapper.get('[data-testid="contact-callback-at"]').setValue('2027-01-10T09:00');
    await wrapper.get('[data-testid="contact-attempt-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="contact-attempt-error"]').text()).toContain('14 ngày');
    await wrapper.get('[data-testid="contact-callback-at"]').setValue('2026-12-19T09:00');
    await wrapper.get('[data-testid="contact-attempt-form"]').trigger('submit');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ outcome: 'CALLBACK_REQUESTED', callbackAt: new Date('2026-12-19T09:00').toISOString() });
  });

  it('"Mở đơn để gọi" goes to the Console order page (never tel:), only when the case has an order', () => {
    const link = mountPanel({ serviceOrderId: 'order-9' }).get('[data-testid="contact-open-order"]');
    expect(link.attributes('href')).toBe('/console/orders/order-9');
    expect(link.text()).toBe('Mở đơn để gọi');
    expect(mountPanel({ serviceOrderId: null }).find('[data-testid="contact-open-order"]').exists()).toBe(false);
    expect(mountPanel({ serviceOrderId: 'order-9' }).find('a[href^="tel:"]').exists()).toBe(false);
  });

  it('no technician on the case: no technician choice', () => {
    expect(mountPanel({ hasTechnician: false }).find('[data-testid="contact-party-technician"]').exists()).toBe(false);
  });

  it('not the owner: log and reminder only, no form', () => {
    const wrapper = mountPanel({ canRecord: false, workbench: workbench({
      nextCallbackAt: '2026-12-18T09:00:00.000Z', callbackOverdue: true,
      contactAttempts: [{ id: 'a-1', party: 'customer', outcome: 'REACHED', callbackAt: null, note: null, recordedBy: 'other', recordedAt: '2026-12-18T08:00:00.000Z' }],
    }) });
    expect(wrapper.find('[data-testid="contact-attempt-form"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="contact-next-callback"]').attributes('data-overdue')).toBe('true');
    expect(wrapper.get('[data-testid="contact-attempt-row"]').text()).toContain('Quản lý khác');
  });

  it('409 not owner asks the page to read again; 422 explains the callback rule', async () => {
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_CASE_NOT_OWNER' } } } });
    const wrapper = mountPanel();
    await wrapper.get('[data-testid="contact-outcome"]').setValue('BUSY');
    await wrapper.get('[data-testid="contact-attempt-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.emitted('conflict')).toHaveLength(1);
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 422, data: { error: { code: 'VALIDATION_FAILED' } } } });
    await wrapper.get('[data-testid="contact-attempt-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="contact-attempt-error"]').text()).toContain('14 ngày');
  });
});
