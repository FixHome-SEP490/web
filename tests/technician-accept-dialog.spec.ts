import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

// PO 24/12/2026, 2.2: one popup before accepting, on every screen that can accept.
const { get, post, push } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get, post, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: {}, query: {} }), useRouter: () => ({ push }) }));
import { createPinia, setActivePinia } from 'pinia';
import InvitationsPage from '../src/pages/technician/TechnicianInvitationsPage.vue';
import Dashboard from '../src/pages/technician/TechnicianDashboard.vue';
import QuoteDeclinedActions from '../src/components/technician/QuoteDeclinedActions.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

enableAutoUnmount(afterEach);
const id = (name: string) => `[data-testid="${name}"]`;
const invitation = (extra: Record<string, unknown> = {}) => ({
  id: 'i1', bookingId: 'b1', priorityOrder: 1, status: 'pending', invitedAt: '2030-01-01T08:00:00.000Z', expiresAt: '2030-01-01T08:30:00.000Z',
  booking: { id: 'b1', serviceName: 'Sửa quạt', quantity: 1, urgency: 'normal', bookingMode: 'scheduled', slot: 'morning', preferredStartAt: '2030-01-02T01:00:00.000Z' }, ...extra,
});
let items: unknown[] = [];
let client: ReturnType<typeof createTestQueryClient>;
const global = { stubs: { FhStatusPill: true, FhCountdown: true, RouterLink: true, 'router-link': true, teleport: true } };
async function open(page: typeof InvitationsPage | typeof Dashboard, ...list: unknown[]) {
  items = list;
  const w = mount(page as typeof InvitationsPage, { attachTo: document.body, global });
  await flushPromises();
  await w.findAll('button').find((b) => b.text().includes('Chấp nhận đơn này'))!.trigger('click');
  await flushPromises();
  return w;
}
const text = (w: { text: () => string }) => w.text().replace(/\s+/g, ' ');
const failure = (status: number) => ({ response: { status, data: { error: { code: 'X', message: 'x' } } } });

beforeEach(() => {
  setActivePinia(createPinia());
  client = createTestQueryClient();
  installQueryClient(client);
  get.mockReset().mockImplementation(async (url: string) => (url === '/invitations/my' ? { data: { data: items } } : Promise.reject(new Error('off'))));
  post.mockReset();
  push.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('shared accept popup', () => {
  it.each([['list', InvitationsPage], ['dashboard', Dashboard]] as const)('%s: opens first, accepts once on confirm', async (_name, page) => {
    const w = await open(page, invitation({ guaranteeStatus: 'NONE', contactAvailable: false }));
    expect(post).not.toHaveBeenCalled();
    expect(w.find(id('accept-call')).exists()).toBe(false);
    let answer!: (value: unknown) => void;
    post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const confirm = w.get(id('accept-confirm')).element as HTMLButtonElement;
    confirm.click();
    confirm.click();
    await flushPromises();
    expect(post.mock.calls).toEqual([['/invitations/i1/respond', { action: 'ACCEPT' }]]);
    answer({ data: { data: { serviceOrder: { id: 'o1' } } } });
    await flushPromises();
    expect(push).toHaveBeenCalledTimes(1);
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
  });

  it.each([['list', InvitationsPage], ['dashboard', Dashboard]] as const)('%s: an older backend accepts at once, as before', async (_name, page) => {
    post.mockResolvedValue({ data: { data: { serviceOrder: { id: 'o1' } } } });
    const w = await open(page, invitation({ customerHighRisk: true }));
    expect(post).toHaveBeenCalledWith('/invitations/i1/respond', { action: 'ACCEPT' });
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
    // FH-01: the invitation still says something, and never "không có" for a field that was not sent.
    expect(w.get(id('guarantee-indicator')).text()).toBe('Chưa xác nhận khoản đảm bảo');
  });

  it('is not asked twice while the facts are the same, and is asked again when one changes', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE' }));
    post.mockRejectedValue(new Error('timeout'));
    const accept = async () => { await w.findAll('button').find((b) => b.text().includes('Chấp nhận đơn này'))!.trigger('click'); await flushPromises(); };
    const closeIt = async () => { await w.get(id('invitation-accept-dialog')).trigger('keydown', { key: 'Escape' }); };
    // Closed without accepting: still asked.
    await closeIt();
    await accept();
    expect(post).not.toHaveBeenCalled();
    await w.get(id('accept-confirm')).trigger('click');
    await flushPromises();
    await closeIt();
    await accept();
    expect(post).toHaveBeenCalledTimes(2);
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
    items = [invitation({ guaranteeStatus: 'NONE', customerHighRisk: true })];
    await client.refetchQueries();
    await flushPromises();
    await accept();
    expect(post).toHaveBeenCalledTimes(2);
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(true);
  });

  it.each([
    [{ guaranteeStatus: 'NONE' }, 'Khách thanh toán sau • Chưa có khoản đảm bảo', false],
    [{ guaranteeStatus: 'NONE', customerHighRisk: true, contactAvailable: true }, 'Đơn chưa có khoản đảm bảo. Bạn có thể gọi hoặc nhắn tin xác nhận với khách trước khi nhận.', true],
    [{ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000, customerHighRisk: true }, 'Đã giữ 50.000 ₫ đảm bảo', true],
    [{ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 }, 'Đã có đảm bảo 50.000 ₫', false],
    [{ guaranteeStatus: 'UNKNOWN' }, 'Chưa xác nhận khoản đảm bảo', false],
    [{ guaranteeStatus: 'LATER' }, 'Chưa xác nhận khoản đảm bảo', false],
  ])('words %j', async (extra, sentence, risk) => {
    const dialog = (await open(InvitationsPage, invitation(extra))).get(id('invitation-accept-dialog'));
    expect(text(dialog)).toContain(sentence);
    expect(dialog.find(id('customer-high-risk')).exists()).toBe(risk);
    if (extra.guaranteeStatus !== 'HELD') expect(text(dialog)).not.toMatch(/Đã giữ|Đã có đảm bảo/);
  });

  it('asks for the phone only on click, never stores it, never accepts, and forgets it on close', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValue({ data: { data: { customerName: 'Chị An', phone: '0901 234 567' } } });
    const call = w.get(id('accept-call')).element as HTMLButtonElement;
    call.click();
    call.click();
    await flushPromises();
    expect(post.mock.calls).toEqual([['/invitations/i1/contact']]);
    expect(w.get(id('accept-phone')).attributes('href')).toBe('tel:0901234567');
    const kept = JSON.stringify([client.getQueryCache().getAll().map((q) => q.state.data), { ...window.localStorage }, { ...window.sessionStorage }]);
    expect(kept).not.toContain('0901');
    await w.get(id('invitation-accept-dialog')).trigger('keydown', { key: 'Escape' });
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
    await w.findAll('button').find((b) => b.text().includes('Chấp nhận đơn này'))!.trigger('click');
    expect(w.find(id('accept-phone')).exists()).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('keeps focus inside while a call or message is loading, so Escape and Tab still work', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    const dialog = w.get(id('invitation-accept-dialog')).element;
    let answer!: (value: unknown) => void;
    post.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const call = w.get(id('accept-call')).element as HTMLButtonElement;
    call.focus();
    call.click();
    await flushPromises();
    expect(document.activeElement).toBe(dialog);
    answer({ data: { data: { customerName: 'Chị An', phone: '0901234567' } } });
    await flushPromises();
    // The call button became the phone link: focus follows it.
    expect(document.activeElement).toBe(w.get(id('accept-phone')).element);
    post.mockRejectedValueOnce(failure(503));
    const chat = w.get(id('accept-chat')).element as HTMLButtonElement;
    chat.focus();
    chat.click();
    await flushPromises();
    expect(document.activeElement).toBe(w.get(id('accept-chat')).element);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
  });

  it('a chat started before a call that fails ends its own loading', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    let chat!: (error: unknown) => void;
    post.mockReturnValueOnce(new Promise((_resolve, reject) => { chat = reject; }));
    post.mockResolvedValueOnce({ data: { data: { customerName: 'Chị An', phone: '0901234567' } } });
    await w.get(id('accept-chat')).trigger('click');
    await w.get(id('accept-call')).trigger('click');
    await flushPromises();
    chat(failure(503));
    await flushPromises();
    expect(w.get(id('accept-chat')).attributes('disabled')).toBeUndefined();
    expect(w.find(id('accept-contact-error')).exists()).toBe(true);
  });

  it('Escape in the popup leaves the invitation detail under it open', async () => {
    items = [invitation({ guaranteeStatus: 'NONE' })];
    const w = mount(InvitationsPage, { attachTo: document.body, global });
    await flushPromises();
    await w.get(`${id('invitation-i1')} button`).trigger('click');
    await flushPromises();
    const drawers = () => w.findAll('[role="dialog"]').length;
    expect(drawers()).toBe(1);
    await w.findAll('button').filter((b) => b.text().includes('Chấp nhận đơn này')).at(-1)!.trigger('click');
    await flushPromises();
    expect(drawers()).toBe(2);
    // From the page itself (focus lost): the detail under the popup must not close.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(drawers()).toBe(2);
    w.get(id('invitation-accept-dialog')).element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(w.find(id('invitation-accept-dialog')).exists()).toBe(false);
    expect(drawers()).toBe(1);
  });

  it('a customer without a number: says so and keeps the chat', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    post.mockResolvedValueOnce({ data: { data: { customerName: 'Chị An', phone: null } } });
    await w.get(id('accept-call')).trigger('click');
    await flushPromises();
    expect(w.get(id('accept-no-phone')).text()).toBe('Khách chưa có số điện thoại, bạn nhắn qua FixHome nhé.');
    post.mockResolvedValueOnce({ data: { data: { conversationId: 'c1' } } });
    await w.get(id('accept-chat')).trigger('click');
    await flushPromises();
    expect(post).toHaveBeenLastCalledWith('/invitations/i1/conversation');
    expect(push).toHaveBeenCalledWith({ path: '/tech/messages', query: { id: 'c1' } });
    expect(post.mock.calls.some(([url]) => String(url).endsWith('/respond'))).toBe(false);
  });

  it.each([[403, 'chưa liên hệ được'], [429, 'nhiều lần'], [503, 'thử lại']])('contact error %i is plain and can be tried again', async (status, words) => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    post.mockRejectedValueOnce(failure(status));
    await w.get(id('accept-call')).trigger('click');
    await flushPromises();
    expect(w.get(id('accept-contact-error')).text()).toContain(words);
    expect(w.get(id('accept-call')).attributes('disabled')).toBeUndefined();
  });

  it('409: reads the list again and a gone invitation can no longer be accepted', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    items = [];
    post.mockRejectedValueOnce(failure(409));
    await w.get(id('accept-call')).trigger('click');
    await flushPromises();
    expect(w.find(id('accept-gone')).exists()).toBe(true);
    expect(w.get(id('accept-confirm')).attributes('disabled')).toBeDefined();
    expect(w.find(id('accept-call')).exists()).toBe(false);
  });
});

describe('after a refused quote', () => {
  const declined = { quotationId: 'q1', declinedAt: null, reason: 'Giá cao', acknowledgedAt: null, canReport: true, supportCaseId: null };
  it('"Kết thúc đơn" is sent once and cancels nothing', async () => {
    post.mockResolvedValue({ data: {} });
    const w = mount(QuoteDeclinedActions, { props: { declined }, global });
    const finish = w.get(id('quote-declined-finish')).element as HTMLButtonElement;
    finish.click();
    finish.click();
    await flushPromises();
    expect(post.mock.calls).toEqual([['/quotations/q1/decline-acknowledgement']]);
    expect(w.find(id('quote-declined-finished')).exists()).toBe(true);
  });
  it('reports with a reason and shows the case code; a retry keeps the same request id', async () => {
    const w = mount(QuoteDeclinedActions, { props: { declined }, global, attachTo: document.body });
    await w.get(id('quote-declined-report')).trigger('click');
    expect(w.get(id('quote-report-send')).attributes('disabled')).toBeDefined();
    await w.get(id('quote-report-reason')).setValue('Tôi đã báo giá đúng');
    post.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ data: { data: { supportCaseId: 's1', caseCode: '#ABC' } } });
    await w.get(id('quote-report-dialog')).trigger('submit');
    await flushPromises();
    expect(w.find(id('quote-report-error')).exists()).toBe(true);
    await w.get(id('quote-report-dialog')).trigger('submit');
    await flushPromises();
    expect(post.mock.calls[0][0]).toBe('/quotations/q1/report');
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    expect(w.text()).toContain('#ABC');
  });
  it('the case link says a manager is reviewing only after this technician asked for it', async () => {
    const w = mount(QuoteDeclinedActions, { props: { declined: { ...declined, supportCaseId: 's1' } }, global: { stubs: { ...global.stubs, 'router-link': { template: '<a><slot /></a>' }, RouterLink: { template: '<a><slot /></a>' } } }, attachTo: document.body });
    expect(w.get(id('quote-declined-case')).text()).toBe('Mở cuộc trò chuyện với SM');
    await w.get(id('quote-declined-report')).trigger('click');
    await w.get(id('quote-report-reason')).setValue('Tôi đã báo giá đúng');
    post.mockResolvedValueOnce({ data: { data: { supportCaseId: 's1', caseCode: '#ABC' } } });
    await w.get(id('quote-report-dialog')).trigger('submit');
    await flushPromises();
    expect(w.get(id('quote-declined-case')).text()).toBe('SM đang xem xét, mở cuộc trò chuyện');
  });
  it('hides the report after seven days', () => {
    expect(mount(QuoteDeclinedActions, { props: { declined: { ...declined, canReport: false } }, global }).find(id('quote-declined-report')).exists()).toBe(false);
  });
});

describe('contact before accepting, without opening the accept box (FH-01)', () => {
  it('the card offers call and chat when the server allows it', async () => {
    const w = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE', contactAvailable: true }));
    expect(w.find(id('invitation-card-call')).exists()).toBe(true);
    expect(w.find(id('invitation-card-chat')).exists()).toBe(true);
  });

  it('the card offers neither when it does not', async () => {
    const closed = await open(InvitationsPage, invitation({ guaranteeStatus: 'NONE' }));
    expect(closed.find(id('invitation-card-call')).exists()).toBe(false);
  });
});
