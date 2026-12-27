import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';

// SM-07: the obligations of a technician who stopped cooperating. Mocked at the HTTP edge, so the reader is covered too.
const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/client')>()), default: http }));
import TechnicianObligations from '../src/components/technician/TechnicianObligations.vue';

const CLAIM = '77777777-7777-4777-8777-777777777777';
const row = (over: Record<string, unknown> = {}) => ({ kind: 'ORDER', orderId: 'o-1', orderCode: 'FH-001', claimId: null, status: 'under_repair',
  dueAt: '2026-12-28T02:00:00.000Z', coverages: [], canOpen: true, readOnly: false, blockedReason: null, ...over });
const answer = (data: unknown, counts = { activeOrders: 1, activeWarranties: 1, openClaims: 2 }, meta: Record<string, unknown> = {}) => ({ data: { success: true, data, meta: {
  total: counts.activeOrders + counts.activeWarranties + counts.openClaims, page: 1, limit: 10, totalPages: 1,
  obligations: { ...counts, observedAt: '2026-12-27T01:00:00.000Z' }, episodeId: 'e', obligationsClearedAt: null, ...meta } } });
const RouterLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
let w: VueWrapper;
async function mountCard() {
  w = mount(TechnicianObligations, { attachTo: document.body, global: { stubs: { 'router-link': RouterLink, RouterLink } } });
  await flushPromises();
  return w;
}
const at = (id: string) => `[data-testid="${id}"]`;
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { w?.unmount(); });

describe('Nghĩa vụ còn lại', () => {
  it('lists each job, claim and warranty with its code, status, date and its own link; counts come with the rows', async () => {
    http.get.mockResolvedValue(answer([
      row(),
      row({ kind: 'CLAIM', orderId: 'o-2', orderCode: 'FH-002', claimId: CLAIM, status: 'submitted', dueAt: null }),
      row({ kind: 'WARRANTY', orderId: 'o-3', orderCode: 'FH-003', status: 'active', dueAt: '2027-03-01T00:00:00.000Z', coverages: [
        { id: 'c1', label: 'Thay block', status: 'active', expiresAt: '2027-03-01T00:00:00.000Z' }, { id: 'c2', label: 'Vệ sinh', status: 'pending', expiresAt: '2027-02-01T00:00:00.000Z' }] }),
    ]));
    await mountCard();
    expect(http.get).toHaveBeenCalledWith('/technicians/me/cooperation/obligations', { params: { page: 1, limit: 10 }, signal: expect.anything() });
    expect(w.get(at('obligations-group-ALL')).text()).toBe('Tất cả 4');
    expect(w.get(at('obligations-group-CLAIM')).text()).toBe('Yêu cầu bảo hành 2');
    const items = w.findAll(at('obligation-item'));
    expect(items[0].text()).toContain('#FH-001');
    expect(items[0].text()).toContain('Đang sửa chữa');
    expect(items[0].text()).toContain('Lịch hẹn 09:00 28/12/2026');
    expect(items[1].text()).toContain('Chưa có lịch hẹn');
    expect(items[2].text()).toContain('Bảo hành đến 01/03/2027');
    expect(items[2].text()).toContain('Vệ sinh: Chưa bắt đầu');
    expect(w.findAll(at('obligation-open')).map((a) => a.attributes('href'))).toEqual(['/tech/jobs/o-1', `/tech/warranty/${CLAIM}`, '/tech/jobs/o-3']);
  });

  it('a claim handed to another technician is read only: view when allowed, support otherwise, never "Chờ bạn nhận"', async () => {
    http.get.mockResolvedValue(answer([
      row({ kind: 'CLAIM', claimId: CLAIM, status: 'submitted', dueAt: null, readOnly: true, blockedReason: 'Yêu cầu này đã giao cho kỹ thuật viên khác. Bạn chỉ xem được, không cần xử lý.' }),
      row({ kind: 'CLAIM', claimId: null, status: 'accepted', dueAt: null, canOpen: false, readOnly: true, blockedReason: 'Yêu cầu này do kỹ thuật viên khác xử lý.' }),
    ]));
    await mountCard();
    const items = w.findAll(at('obligation-item'));
    expect(items[0].text()).not.toContain('Chờ bạn nhận');
    expect(items[0].get(at('obligation-reason')).text()).toContain('chỉ xem được');
    expect(items[0].find(at('obligation-open')).exists()).toBe(true);
    expect(items[1].find(at('obligation-open')).exists()).toBe(false);
    expect(items[1].get(at('obligation-support')).attributes('href')).toContain('/tech/messages');
  });

  it('a failed read says "Chưa tải được nghĩa vụ", never zero or done, and can be tried again', async () => {
    http.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answer([row()], { activeOrders: 1, activeWarranties: 0, openClaims: 0 }));
    await mountCard();
    expect(w.get(at('obligations-error')).text()).toContain('Chưa tải được nghĩa vụ');
    expect(w.text()).not.toMatch(/Đã thanh lý|Không còn|Tất cả/);
    await w.get(at('obligations-retry')).trigger('click');
    await flushPromises();
    expect(w.findAll(at('obligation-item'))).toHaveLength(1);
  });

  it.each([[{ data: { data: [] } }], [{ data: { data: [], meta: { total: 0, obligations: { activeOrders: 0, activeWarranties: 0 } } } }]])('an answer without readable counts is a failure, not an empty list', async (body) => {
    http.get.mockResolvedValue(body);
    await mountCard();
    expect(w.find(at('obligations-error')).exists()).toBe(true);
  });

  it('nothing left waits for the server; "Đã thanh lý" needs its time', async () => {
    const zero = { activeOrders: 0, activeWarranties: 0, openClaims: 0 };
    http.get.mockResolvedValue(answer([], zero));
    await mountCard();
    expect(w.get(at('obligations-waiting')).text()).toContain('FixHome sẽ xác nhận thanh lý');
    expect(w.text()).not.toContain('Đã thanh lý');
    w.unmount();
    http.get.mockResolvedValue(answer([], zero, { obligationsClearedAt: '2026-12-26T03:00:00.000Z' }));
    await mountCard();
    expect(w.get(at('obligations-cleared')).text()).toBe('Đã thanh lý lúc 10:00 26/12/2026.');
  });

  it('filters and pages on the server; a late answer for the previous filter is dropped', async () => {
    const counts = { activeOrders: 0, activeWarranties: 25, openClaims: 1 };
    http.get.mockResolvedValue(answer([row({ kind: 'WARRANTY', orderCode: 'FH-100', status: 'active' })], counts));
    await mountCard();
    let late!: (value: unknown) => void;
    http.get.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    await w.get(at('obligations-group-CLAIM')).trigger('click');
    http.get.mockResolvedValueOnce(answer([row({ kind: 'WARRANTY', orderCode: 'FH-200', status: 'active' })], counts, { total: 25 }));
    await w.get(at('obligations-group-WARRANTY')).trigger('click');
    await flushPromises();
    late(answer([row({ kind: 'CLAIM', claimId: CLAIM, orderCode: 'FH-LATE' })], counts, { total: 1 }));
    await flushPromises();
    expect(http.get.mock.calls.at(-1)![1].params).toEqual({ page: 1, limit: 10, kind: 'WARRANTY' });
    expect(w.text()).toContain('FH-200');
    expect(w.text()).not.toContain('FH-LATE');
    http.get.mockResolvedValueOnce(answer([row({ kind: 'WARRANTY', orderCode: 'FH-300', status: 'active' })], counts, { total: 25, page: 2 }));
    await w.findAll('button').find((b) => b.text() === '2')!.trigger('click');
    await flushPromises();
    expect(http.get.mock.calls.at(-1)![1].params).toEqual({ page: 2, limit: 10, kind: 'WARRANTY' });
    expect(w.text()).toContain('FH-300');
  });
});
