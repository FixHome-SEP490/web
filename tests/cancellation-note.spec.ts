import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: { get }, getHttpStatus: () => undefined }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'o1' }, query: {} }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ conversations: [] }) }));
import CancellationNote from '../src/components/common/CancellationNote.vue';
import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';
import { ordersApi } from '../src/api/orders.api';
import { readCancellation, type CancellationAudience } from '../src/utils/cancellation';

// FH-03: who cancelled, why and the manager's quote decision, in the list and in the detail of both sides.
const raw = {
  by: 'service_manager', reason: 'Báo giá không hợp lý', at: '2026-12-25T03:00:00.000Z',
  quoteDispute: { decision: 'UNREASONABLE', decidedAt: '2026-12-25T02:59:00.000Z', caseId: 'case-1' },
};
const ID = '11111111-1111-4111-8111-111111111111';
const old = { id: ID, code: 'SO-1', status: 'cancelled', historical: true, createdAt: '2026-12-24T03:00:00.000Z', cancelledAt: raw.at };
const RouterLink = { props: ['to'], template: '<a :href="`${to.path}?caseId=${to.query?.caseId}`"><slot /></a>' };
const note = (value: unknown, audience: CancellationAudience, link = true) =>
  mount(CancellationNote, { props: { cancellation: readCancellation(value)!, audience, link }, global: { stubs: { RouterLink } } });

beforeEach(() => get.mockReset());

describe('cancelled order explanation', () => {
  it('reads the contract, and nothing from an older or broken answer', () => {
    expect(readCancellation(raw)).toEqual(raw);
    expect(readCancellation({ quoteDispute: { decision: 'REVISION_REQUESTED' } })?.quoteDispute?.decision).toBe('REVISION_REQUESTED');
    expect(readCancellation({ by: 'robot', reason: 'x', quoteDispute: { decision: 'LATER' } })).toEqual({ by: null, reason: 'x', at: null, quoteDispute: null });
    for (const empty of [undefined, null, 'x', {}, { by: null, reason: null, at: null, quoteDispute: null }]) expect(readCancellation(empty)).toBeNull();
  });

  it('names the actor from the reader\'s side and links the case only when it may be opened', () => {
    expect(note({ by: 'customer' }, 'customer').text()).toContain('Bạn đã hủy đơn');
    expect(note({ by: 'customer' }, 'technician').text()).toContain('Khách hàng đã hủy đơn');
    const full = note(raw, 'technician');
    expect(full.text()).toContain('Quản lý dịch vụ đã hủy đơn');
    expect(full.text()).toContain('Lý do: Báo giá không hợp lý');
    expect(full.text()).toMatch(/kết luận:\s*báo giá không hợp lý/);
    expect(full.text()).not.toMatch(/UNREASONABLE|service_manager/);
    expect(full.get('[data-testid="cancellation-case"]').attributes('href')).toBe('/tech/messages?caseId=case-1');
    expect(note({ ...raw, quoteDispute: { ...raw.quoteDispute, caseId: null } }, 'customer').find('[data-testid="cancellation-case"]').exists()).toBe(false);
  });

  it('the job list and the history list both show it; the customer order keeps it too', async () => {
    get.mockResolvedValue({ data: { data: [{ ...old, cancellation: raw }], meta: { total: 1 } } });
    const w = mount(TechnicianJobsPage, { global: { stubs: { RouterLink } } });
    await flushPromises();
    const row = w.get('[data-testid="technician-historical-order"]');
    expect(row.text()).toContain('Lý do: Báo giá không hợp lý');
    expect(row.find('button [data-testid="cancellation-case"]').exists()).toBe(false);
    await w.get('[data-testid="jobs-list-switch-history"]').trigger('click');
    await flushPromises();
    const history = w.get('[data-testid="technician-withdrawn-order"]');
    expect(history.text()).toContain('Quản lý dịch vụ đã hủy đơn');
    expect(history.find('[data-testid="cancellation-case"]').exists()).toBe(true);
    w.unmount();
    get.mockResolvedValue({ data: { data: { id: 'o1', status: 'cancelled', paymentStatus: 'unpaid', cancellation: { ...raw, note: 'nội bộ' } } } });
    expect((await ordersApi.getOrder('o1')).cancellation).toEqual(raw);
  });

  it('an older server: the job list says who cancelled from the plain fields', async () => {
    get.mockResolvedValue({ data: { data: [{ ...old, cancelledBy: 'customer' }], meta: { total: 1 } } });
    const w = mount(TechnicianJobsPage, { global: { stubs: { RouterLink } } });
    await flushPromises();
    expect(w.get('[data-testid="technician-historical-order"]').text()).toContain('Khách hàng đã hủy đơn.');
    w.unmount();
  });
});
