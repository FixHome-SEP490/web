import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// SM-03 (27/12/2026): what the technician sees of a disputed additional cost on the job page.
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/client')>()), default: { get, post, patch: vi.fn(), delete: vi.fn() } }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'job-1' }, query: {} }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: { connected: true, subscribe: () => () => undefined } }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }) }));
import TechnicianJobDetailPage from '../src/pages/technician/TechnicianJobDetailPage.vue';

const id = (name: string) => `[data-testid="${name}"]`;
const dispute = (status: string) => ({ supportCaseId: 's1', caseCode: '#ABCD1234', status, conclusionText: 'Tách rõ tiền công', decidedAt: null });
const cost = (name: string, extra: Record<string, unknown>) => ({
  id: name, serviceOrderId: 'job-1', technicianId: 't1', status: 'pending_approval', reason: `Lý do ${name}`, totalLaborDelta: 80000, totalPartsDelta: 0, supersedesId: null,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(), decidedAt: null, createdAt: '2026-12-27T01:00:00Z', dispute: null,
  items: [{ id: `${name}-l1`, type: 'labor', description: 'Công thay tụ', quantity: 1, unitPrice: 80000, lineTotal: 80000 }], ...extra,
});
let costs: ReturnType<typeof cost>[];
const open = async () => {
  const w = mount(TechnicianJobDetailPage, { attachTo: document.body, global: { stubs: { 'router-link': true, TechnicianPartsSection: true, OrderComplaintPanel: true } } });
  await flushPromises();
  return w;
};

beforeEach(() => {
  post.mockReset();
  get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/service-orders/job-1') return { data: { data: { id: 'job-1', code: 'SO-1', bookingId: 'b1', status: 'UNDER_REPAIR', laborTotal: 100000, partsTotal: 0, grandTotal: 100000, paymentStatus: 'UNPAID',
      createdAt: '2026-12-26T00:00:00Z', quotation: { id: 'q1', status: 'approved', items: [], laborTotal: 100000, partsTotal: 0 } } } };
    if (path.endsWith('/additional-costs')) return { data: { data: structuredClone(costs) } };
    return { data: { data: path.endsWith('/invoice') || path.endsWith('/cash-settlement') ? null : [] } };
  });
});

describe('technician · disputed additional cost', () => {
  it('while the manager looks at it: said so, counted apart, not sent again', async () => {
    costs = [cost('c1', { dispute: dispute('OPEN') }), cost('c2', {})];
    const w = await open();
    expect(w.get(id('additional-history-summary')).text()).toContain('1 chờ duyệt');
    expect(w.get(id('additional-history-summary')).text()).toContain('1 SM đang xem xét');
    expect(w.get(id('completion-blockers')).text()).toContain('đang được Quản lý dịch vụ xem xét');
    const list = w.get('#job-extra-costs');
    expect(list.get(id('quote-dispute')).text()).toContain('Bạn tiếp tục phần việc đã duyệt');
    expect(list.text()).not.toContain('Sửa và gửi lại');
    w.unmount();
  });

  it('asked to send it again: the conclusion and one way to send, gone once the new one is there', async () => {
    costs = [cost('c1', { status: 'cancelled', dispute: dispute('REVISION_REQUESTED') })];
    const w = await open();
    expect(w.get('#job-extra-costs').text()).toContain('Tách rõ tiền công');
    await w.get('#job-extra-costs').findAll('button').find((b) => b.text() === 'Sửa và gửi lại')!.trigger('click');
    expect(w.find(id('additional-cost-form')).exists()).toBe(true);
    w.unmount();
    costs = [cost('c2', { supersedesId: 'c1' }), ...costs];
    const next = await open();
    expect(next.get('#job-extra-costs').text()).not.toContain('Sửa và gửi lại');
    next.unmount();
  });

  it('after a refusal the technician may ask the manager, and the list shows the case', async () => {
    costs = [cost('c1', { status: 'rejected', decidedAt: new Date().toISOString() })];
    const w = await open();
    await w.get(id('cost-report-c1')).trigger('click');
    await flushPromises();
    const form = document.body.querySelector<HTMLFormElement>(id('quote-report-dialog'))!;
    expect(form.textContent).toContain('khoản đã bị từ chối');
    const reason = form.querySelector<HTMLTextAreaElement>(id('quote-report-reason'))!;
    reason.value = 'Tụ hỏng, không thay thì máy không chạy';
    reason.dispatchEvent(new Event('input'));
    await flushPromises();
    post.mockImplementation(async () => { costs[0].dispute = dispute('OPEN') as never; return { data: { data: { supportCaseId: 's1', caseCode: '#ABCD1234' } } }; });
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(post.mock.calls).toEqual([['/additional-costs/c1/report', { requestId: expect.any(String), reason: 'Tụ hỏng, không thay thì máy không chạy' }]]);
    expect(w.get('#job-extra-costs').text()).toContain('#ABCD1234');
    expect(w.find(id('cost-report-c1')).exists()).toBe(false);
    w.unmount();
  });
});
