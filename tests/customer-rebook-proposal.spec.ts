import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import CustomerRebookProposalCard from '../src/components/customer/CustomerRebookProposalCard.vue';
import { supportCasesApi, type MySupportCase } from '../src/api/support-cases.api';
import fixtures from './fixtures/sm-v3-mine-case.fixtures.json';

const CASE = '11111111-1111-4111-8111-111111111111';
const PROPOSAL = '33333333-3333-4333-8333-333333333333';
const NEW_ORDER = '44444444-4444-4444-8444-444444444444';

const rawMine = (over: Record<string, unknown> = {}) => ({
  id: CASE, caseType: 'other', status: 'in_review', bookingId: null, serviceOrderId: 'order-1', reason: 'Thợ đến muộn',
  createdAt: '2026-12-18T09:00:00.000Z', updatedAt: '2026-12-18T10:00:00.000Z',
  waitingOn: 'customer', nextStep: 'CONFIRM_PROPOSAL', canFollowUp: false,
  rebookProposal: { id: PROPOSAL, status: 'PENDING', version: 3, publicReason: 'Đổi sang kỹ thuật viên khác',
    proposedAt: '2026-12-18T10:00:00.000Z', decidedAt: null, canAccept: true, canDecline: true },
  ...over,
});
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });

async function mineCase(over: Record<string, unknown> = {}): Promise<MySupportCase> {
  apiClientMock.get.mockResolvedValueOnce(envelope(rawMine(over)));
  return supportCasesApi.getMine(CASE);
}

describe('B01/B03 customer reads', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the proposal and its capabilities; an unreadable proposal is none', async () => {
    const row = await mineCase();
    expect(row.rebookProposal).toMatchObject({ id: PROPOSAL, status: 'PENDING', version: 3, canAccept: true, canDecline: true });
    expect((await mineCase({ rebookProposal: { id: PROPOSAL, status: 'MAYBE', version: 1 } })).rebookProposal).toBeNull();
    expect((await mineCase({ rebookProposal: undefined })).rebookProposal).toBeNull();
  });

  it('rebookServiceOrderId only with VIEW_NEW_ORDER', async () => {
    expect((await mineCase({ nextStep: 'VIEW_NEW_ORDER', waitingOn: 'fixhome', rebookServiceOrderId: NEW_ORDER })).rebookServiceOrderId).toBe(NEW_ORDER);
    expect((await mineCase({ nextStep: 'BEING_HANDLED', waitingOn: 'fixhome', rebookServiceOrderId: NEW_ORDER })).rebookServiceOrderId).toBeNull();
  });
});

describe('CustomerRebookProposalCard (B01)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { document.body.innerHTML = ''; });

  const mountCard = (item: MySupportCase) => mount(CustomerRebookProposalCard, { props: { item }, attachTo: document.body });

  it('pending: shows the reason and both answers; no flag, no button', async () => {
    const wrapper = mountCard(await mineCase());
    expect(wrapper.get('[data-testid="rebook-proposal-reason"]').text()).toBe('Đổi sang kỹ thuật viên khác');
    expect(wrapper.find('[data-testid="rebook-accept"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="rebook-decline"]').exists()).toBe(true);
    const none = await mineCase({ rebookProposal: { ...rawMine().rebookProposal, canAccept: false, canDecline: false } });
    await wrapper.setProps({ item: none });
    expect(wrapper.find('[data-testid="rebook-accept"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="rebook-decline"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('accept: the confirmation states the consequence without any amount, then sends the proposal version', async () => {
    const wrapper = mountCard(await mineCase());
    await wrapper.get('[data-testid="rebook-accept"]').trigger('click');
    await flushPromises();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Đơn hiện tại sẽ dừng');
    expect(dialog.textContent).toContain('tự chọn lịch hẹn và kỹ thuật viên mới');
    expect(dialog.textContent).not.toMatch(/\d[\d.,]*\s*(đ|₫|VND)/i);
    apiClientMock.post.mockImplementationOnce((_url: string, body: { commandId: string }) => Promise.resolve(envelope({
      receipt: { commandId: body.commandId, kind: 'REBOOK_ACCEPTED', caseId: CASE, outcome: 'ACCEPTED', caseVersion: 9,
        at: '2026-12-18T10:05:00.000Z', proposalId: PROPOSAL, proposalVersion: 4, rebookBookingId: 'booking-1' },
      case: rawMine({ nextStep: 'CONFIRM_REBOOK', rebookBookingId: 'booking-1',
        rebookProposal: { ...rawMine().rebookProposal, status: 'ACCEPTED', version: 4, canAccept: false, canDecline: false } }),
    }, { replayed: false })));
    const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Đồng ý')!;
    confirm.click();
    await flushPromises();
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/support/cases/mine/${CASE}/rebook-proposals/${PROPOSAL}/accept`);
    expect(body).toMatchObject({ expectedVersion: 3 });
    const [row, kind] = wrapper.emitted('updated')![0] as [MySupportCase, string];
    expect(kind).toBe('accepted');
    expect(row.nextStep).toBe('CONFIRM_REBOOK');
    expect(row.rebookBookingId).toBe('booking-1');
    wrapper.unmount();
  });

  it('decline keeps the order: sends the optional note and reports declined', async () => {
    const wrapper = mountCard(await mineCase());
    await wrapper.get('[data-testid="rebook-decline"]').trigger('click');
    await wrapper.get('[data-testid="rebook-decline-note-input"]').setValue('Tôi đợi thợ cũ');
    apiClientMock.post.mockImplementationOnce((_url: string, body: { commandId: string }) => Promise.resolve(envelope({
      receipt: { commandId: body.commandId, kind: 'REBOOK_DECLINED', caseId: CASE, outcome: 'DECLINED', caseVersion: 9,
        at: '2026-12-18T10:05:00.000Z', proposalId: PROPOSAL, proposalVersion: 4 },
      case: rawMine({ nextStep: 'BEING_HANDLED', waitingOn: 'fixhome', rebookProposal: { ...rawMine().rebookProposal, status: 'DECLINED', version: 4, canAccept: false, canDecline: false } }),
    })));
    await wrapper.get('[data-testid="rebook-decline-send"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.post.mock.calls[0][0]).toBe(`/support/cases/mine/${CASE}/rebook-proposals/${PROPOSAL}/decline`);
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ expectedVersion: 3, note: 'Tôi đợi thợ cũ' });
    expect(wrapper.emitted('updated')![0][1]).toBe('declined');
    wrapper.unmount();
  });

  it('409: asks the list to read again and says the proposal changed', async () => {
    const wrapper = mountCard(await mineCase());
    await wrapper.get('[data-testid="rebook-decline"]').trigger('click');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } } } });
    await wrapper.get('[data-testid="rebook-decline-send"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('conflict')).toHaveLength(1);
    expect(wrapper.get('[data-testid="rebook-proposal-error"]').text()).toContain('Phương án vừa thay đổi');
    wrapper.unmount();
  });
});

// V3 A01/A03 (Backend 07ec0f7): "Đồng ý" follows canAccept only; the server's public reason is shown and declining
// stays open. An older server without the field reads as null; its 409 on accept reloads with a neutral notice.

describe('V3 canAccept during a safety hold', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { document.body.innerHTML = ''; });

  const fromFixture = async (name: keyof typeof fixtures) => {
    apiClientMock.get.mockResolvedValueOnce(envelope(fixtures[name]));
    return supportCasesApi.getMine(String((fixtures[name] as { id: string }).id));
  };

  it('reads every backend fixture state; the accept reason only rides on a pending proposal that cannot be accepted', async () => {
    const names = Object.keys(fixtures).filter(name => name !== '_note') as Array<keyof typeof fixtures>;
    expect(names.length).toBe(9);
    for (const name of names) {
      const row = await fromFixture(name);
      const proposal = row.rebookProposal;
      if (!proposal) continue;
      if (proposal.canAccept || proposal.status !== 'PENDING') expect(proposal.acceptUnavailableReason).toBeNull();
    }
    const blocked = await fromFixture('customer_confirm_proposal_accept_blocked');
    expect(blocked.rebookProposal).toMatchObject({ canAccept: false, canDecline: true });
    expect(blocked.rebookProposal?.acceptUnavailableReason).toContain('FixHome đang kiểm tra');
    // An older server sends no field at all.
    expect((await mineCase()).rebookProposal?.acceptUnavailableReason).toBeNull();
  });

  it('blocked accept: no "Đồng ý", the reason is shown and "Không đồng ý" still works', async () => {
    const wrapper = mount(CustomerRebookProposalCard, { props: { item: await fromFixture('customer_confirm_proposal_accept_blocked') }, attachTo: document.body });
    expect(wrapper.find('[data-testid="rebook-accept"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="rebook-accept-unavailable"]').text()).toContain('vẫn có thể từ chối');
    expect(wrapper.find('[data-testid="rebook-decline"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('older server: a 409 on accept reads the case again and says nothing changed, without sending twice', async () => {
    const wrapper = mount(CustomerRebookProposalCard, { props: { item: await mineCase() }, attachTo: document.body });
    await wrapper.get('[data-testid="rebook-accept"]').trigger('click');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } } } });
    const dialog = document.body.querySelector('[role="dialog"]')!;
    [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Đồng ý')!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('conflict')).toHaveLength(1);
    expect(wrapper.get('[data-testid="rebook-proposal-error"]').text()).toBe('FixHome đang kiểm tra, đơn chưa thay đổi.');
    wrapper.unmount();
  });
});
