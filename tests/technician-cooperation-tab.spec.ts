import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// V3 C05 (design 7.6, Backend hoang_sm_r2 37309ec): the "Nghỉ & quay lại" tab. Read only except the decision on an
// open return request; publicNote required for REJECT/NEEDS_INFO; 409 reads again and never sends twice.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import TechnicianCooperationTab from '../src/components/console/TechnicianCooperationTab.vue';
import { technicianCooperationApi } from '../src/api/technician-cooperation.api';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const TECH = '00000000-0000-4000-8000-0000000000t1'.replace('t1', 'a1');
const EPISODE = '00000000-0000-4000-8000-0000000000e1';
const REQUEST = '00000000-0000-4000-8000-0000000000f1';
const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const obligations = { activeOrders: 0, activeWarranties: 1, openClaims: 0, observedAt: '2026-12-21T02:00:00.000Z' };
const listRow = (over: Record<string, unknown> = {}) => ({
  technicianId: TECH, fullName: 'Nguyễn Văn Thợ', episodeId: EPISODE, receiptNo: 'EXIT-2026-000012',
  confirmedAt: '2026-12-21T02:00:00.000Z', endedAt: null, reasonCode: 'TEMPORARY_BREAK', obligationsAtConfirm: obligations,
  obligationsClearedAt: null, returnRequestId: REQUEST, returnStatus: 'REQUESTED', returnRequestedAt: '2026-12-21T03:00:00.000Z',
  returnVersion: 1, reserveState: 'NONE', reserveAmountVnd: 0, ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  id: REQUEST, episodeId: EPISODE, status: 'REQUESTED', reason: 'Tôi đã sắp xếp xong việc gia đình, xin nhận việc lại.',
  publicNote: null, internalNote: null, decidedBy: null, createdAt: '2026-12-21T03:00:00.000Z', decidedAt: null, version: 1, ...over,
});
const detail = (over: Record<string, unknown> = {}, requests: unknown[] = [request()]) => ({
  technicianId: TECH, fullName: 'Nguyễn Văn Thợ', state: 'EXITED', version: 2, currentEpisodeId: EPISODE, currentObligations: obligations,
  episodes: [{
    episodeId: EPISODE, receiptNo: 'EXIT-2026-000012', confirmedAt: '2026-12-21T02:00:00.000Z', reasonCode: 'OTHER',
    reasonText: 'Chuyển nhà', policyVersion: '2026-12', obligationsAtConfirm: obligations, obligationsClearedAt: null, endedAt: null,
    reserve: { state: 'NONE', amountVnd: 0, live: false, quoteStatus: 'NOT_APPLIED', heldAt: null, releasedAt: null },
    returnRequests: requests,
  }],
  ...over,
});
const listMeta = { total: 1, page: 1, limit: 20, totalPages: 1 };
const HOLD = '00000000-0000-4000-8000-0000000000b1';
const hold = {
  id: HOLD, ledger: 'SANDBOX', state: 'HELD', amountVnd: 300000, heldAt: '2026-12-21T02:00:00.000Z', releasedAt: null,
  pendingReason: 'ACTIVE_WARRANTIES', lastCheckedAt: '2026-12-22T02:00:00.000Z', reviewRequired: false, reviewReason: null, episodeIds: [EPISODE],
};
/** A reserve row the server sent without its state and amount (WS0: must not read as NONE / 0đ). */
const unknownReserve = { live: false, quoteStatus: 'QUOTED', heldAt: null, releasedAt: null, holdId: HOLD };
const episodeWith = (reserve: unknown) => ({ ...detail().episodes[0], reserve });

function signIn(role: UserRole, permissions: string[]) {
  useAuthStore().setAuth('token-x', { id: 'staff-1', email: 'staff@example.test', fullName: 'Nhân viên', role, status: 'active', permissions });
}
function routeGets(detailBody: () => unknown = () => detail(), rowBody: () => unknown = () => listRow()) {
  apiClientMock.get.mockImplementation((url: string) => {
    if (url === '/service-manager/technician-cooperation') return Promise.resolve(envelope([rowBody()], listMeta));
    if (url === `/service-manager/technician-cooperation/${TECH}`) return Promise.resolve(envelope(detailBody()));
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}
async function mountTab() {
  const wrapper = mount(TechnicianCooperationTab, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}
async function openDrawer(wrapper: Awaited<ReturnType<typeof mountTab>>) {
  await wrapper.get(`[data-testid="cooperation-row-${TECH}"] button`).trigger('click');
  await flushPromises();
}
/** The confirmation box, not the drawer (both are dialogs and share button words). */
const dialogButton = (label: string) => [...document.body.querySelectorAll('[role="dialog"]:not([data-testid="cooperation-drawer"]) button')]
  .find(button => button.textContent?.trim() === label) as HTMLButtonElement | undefined;
const typeInto = async (testId: string, value: string) => {
  const input = document.body.querySelector(`[data-testid="${testId}"]`) as HTMLTextAreaElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
};

describe('technicianCooperationApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends filters and reads paging from meta', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope([listRow()], { total: 41, page: 3, limit: 20, totalPages: 3 }));
    const page = await technicianCooperationApi.list({ state: 'EXITED', returnStatus: 'REQUESTED', search: ' Thợ ', page: 3 });
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-manager/technician-cooperation', {
      params: { page: 3, limit: 20, state: 'EXITED', returnStatus: 'REQUESTED', search: 'Thợ' }, signal: undefined });
    expect(page).toMatchObject({ total: 41, page: 3, pageSize: 20 });
    expect(page.items[0]).toMatchObject({ receiptNo: 'EXIT-2026-000012', returnVersion: 1 });
  });

  it('a partial obligations read is unknown, never "nothing left"', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(detail({ currentObligations: { activeOrders: 0 } })));
    expect((await technicianCooperationApi.detail(TECH)).currentObligations).toBeNull();
  });

  it('L06: a reserve without state or amount is unknown (null), never NONE or 0; holds, holdId and sandbox are read', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(detail({ episodes: [episodeWith(unknownReserve)], securityHolds: [hold, { id: 'bad' }] })));
    const read = await technicianCooperationApi.detail(TECH);
    expect(read.episodes[0].reserve).toEqual({ state: null, amountVnd: null, live: false, quoteStatus: 'QUOTED', heldAt: null,
      releasedAt: null, holdId: HOLD, sandbox: true });
    expect(read.securityHolds).toEqual([hold]);
  });

  it('L06: an older reserve without holdId/sandbox reads as no hold and sandbox unknown; an older server without holds as none', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope(detail()));
    const read = await technicianCooperationApi.detail(TECH);
    expect(read.episodes[0].reserve).toMatchObject({ state: 'NONE', amountVnd: 0, holdId: null, sandbox: null });
    expect(read.securityHolds).toEqual([]);
  });
});

describe('TechnicianCooperationTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('lists exits with their request, old obligations and display-only reserve', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read', 'technician_cooperation:decide']);
    routeGets();
    const wrapper = await mountTab();
    const row = wrapper.get(`[data-testid="cooperation-row-${TECH}"]`);
    expect(row.text()).toContain('Nguyễn Văn Thợ');
    expect(row.text()).toContain('EXIT-2026-000012');
    expect(row.text()).toContain('Xin quay lại');
    expect(row.text()).toContain('0 đơn · 1 bảo hành · 0 claim');
    expect(row.text()).toContain('Chưa áp dụng');
    wrapper.unmount();
  });

  it('shows the technician reason, public and internal notes apart, all read only', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read', 'technician_cooperation:decide']);
    routeGets(() => detail({}, [request(), request({ id: '00000000-0000-4000-8000-0000000000f0', status: 'REJECTED',
      publicNote: 'Cần hoàn tất bảo hành đang mở trước.', internalNote: 'Đã gọi xác nhận lúc 9h.', createdAt: '2026-12-20T03:00:00.000Z',
      decidedAt: '2026-12-20T05:00:00.000Z', version: 2 })]));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    const drawer = document.body.querySelector('[data-testid="cooperation-drawer"]')!;
    expect(drawer.textContent).toContain('Lý do khác · Chuyển nhà');
    expect(drawer.querySelector('[data-testid="cooperation-public-note"]')!.textContent).toContain('Cần hoàn tất bảo hành đang mở trước.');
    expect(drawer.querySelector('[data-testid="cooperation-internal-note"]')!.textContent).toContain('Đã gọi xác nhận lúc 9h.');
    expect(drawer.querySelector('[data-testid="cooperation-reserve"]')!.textContent).toBe('Chưa áp dụng');
    expect(drawer.querySelectorAll('[data-testid^="cooperation-decide-"]')).toHaveLength(3);
    wrapper.unmount();
  });

  it('L06: a reserve without state or amount says "Chưa có dữ liệu", never "Chưa áp dụng" or 0đ', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    const shown: string[] = [];
    for (const reserve of [unknownReserve, { ...unknownReserve, state: 'NONE' }, { ...unknownReserve, amountVnd: 300000 }]) {
      routeGets(() => detail({ episodes: [episodeWith(reserve)] }));
      const wrapper = await mountTab();
      await openDrawer(wrapper);
      shown.push(document.body.querySelector('[data-testid="cooperation-reserve"]')!.textContent ?? '');
      wrapper.unmount();
      document.body.innerHTML = '';
    }
    expect(shown).toEqual(['Chưa có dữ liệu', 'Chưa có dữ liệu', 'Chưa có dữ liệu']);
  });

  it('L06: a reserve state this build does not know reads "Chưa có dữ liệu" in the drawer, never "Chưa áp dụng · 300.000đ"', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    routeGets(() => detail({ episodes: [episodeWith({ ...unknownReserve, state: 'DEDUCTED', amountVnd: 300000 })] }));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    expect(document.body.querySelector('[data-testid="cooperation-reserve"]')!.textContent).toBe('Chưa có dữ liệu');
    wrapper.unmount();
  });

  it('L06: the list reserve column: unknown state or half a row is "Chưa có dữ liệu"; no reserve row is "Chưa áp dụng"', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    const shown: string[] = [];
    for (const over of [
      { reserveState: 'DEDUCTED', reserveAmountVnd: 300000 },
      { reserveState: 'NONE', reserveAmountVnd: null },
      { reserveState: null, reserveAmountVnd: 300000 },
      { reserveState: null, reserveAmountVnd: null },
      { reserveState: 'NONE', reserveAmountVnd: 300000 },
      { reserveState: 'HELD', reserveAmountVnd: null },
    ]) {
      routeGets(undefined, () => listRow(over));
      const wrapper = await mountTab();
      // The last cell of the row is the reserve column.
      const cells = wrapper.get(`[data-testid="cooperation-row-${TECH}"]`).findAll('td');
      shown.push(cells[cells.length - 1].text());
      wrapper.unmount();
      document.body.innerHTML = '';
    }
    expect(shown).toEqual(['Chưa có dữ liệu', 'Chưa có dữ liệu', 'Chưa có dữ liệu', 'Chưa áp dụng', 'Chưa áp dụng · 300.000đ', 'Đang giữ']);
  });

  it('L06: a known reserve state keeps its label even when the amount is missing', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    routeGets(() => detail({ episodes: [episodeWith({ ...unknownReserve, state: 'HELD' })] }));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    expect(document.body.querySelector('[data-testid="cooperation-reserve"]')!.textContent).toBe('Đang giữ');
    wrapper.unmount();
  });

  function routeCounts(answer: () => Promise<unknown>) {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    routeGets();
    const plain = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation((url: string) => (url.endsWith('/technician-cooperation/counts') ? answer() : plain(url)));
  }

  it('FH-10: the cards are filled by one read of the counts route', async () => {
    routeCounts(() => Promise.resolve(envelope({ state: { all: 12, EXITED: 8, RETURNED: 4 }, returnStatus: { all: 12, REQUESTED: 3, NEEDS_INFO: 1 } })));
    const w = await mountTab();
    const card = (key: string) => w.get(`[data-testid="count-card-${key}"]`).text().match(/\d+/)?.[0];
    expect(['all', 'exited', 'returned', 'requested', 'needs_info'].map(card)).toEqual(['12', '8', '4', '3', '1']);
    expect(apiClientMock.get.mock.calls.filter(([url]) => String(url).endsWith('/counts'))).toHaveLength(1);
    w.unmount();
  });

  it('FH-10: a server without the counts route hides the cards and keeps the list', async () => {
    routeCounts(() => Promise.reject(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 404 } })));
    const w = await mountTab();
    expect(w.find('[data-testid^="count-card"]').exists()).toBe(false);
    expect(w.find(`[data-testid="cooperation-row-${TECH}"]`).exists()).toBe(true);
    w.unmount();
  });

  it('REJECT needs a public note, then sends expectedVersion and a commandId once', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read', 'technician_cooperation:decide']);
    routeGets();
    apiClientMock.post.mockResolvedValueOnce(envelope(request({ status: 'REJECTED', version: 2, publicNote: 'Chưa đủ điều kiện quay lại.' })));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    (document.body.querySelector('[data-testid="cooperation-decide-REJECT"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(dialogButton('Từ chối')!.disabled).toBe(true);
    await typeInto('cooperation-public-note-input', 'Chưa đủ điều kiện quay lại.');
    await typeInto('cooperation-internal-note-input', 'Còn một bảo hành mở.');
    expect(dialogButton('Từ chối')!.disabled).toBe(false);
    dialogButton('Từ chối')!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    const [url, body] = apiClientMock.post.mock.calls[0];
    expect(url).toBe(`/service-manager/technician-cooperation/return-requests/${REQUEST}/decision`);
    expect(body).toMatchObject({ decision: 'REJECT', expectedVersion: 1, publicNote: 'Chưa đủ điều kiện quay lại.', internalNote: 'Còn một bảo hành mở.' });
    expect(body.commandId).toMatch(/^[0-9a-f-]{36}$/);
    expect(document.body.querySelector('[data-testid="cooperation-notice"]')!.textContent).toContain('Đã từ chối');
    wrapper.unmount();
  });

  it('409: reads the case again with a notice and never sends a second time', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read', 'technician_cooperation:decide']);
    let answered = false;
    routeGets(() => answered ? detail({ state: 'ACTIVE', currentEpisodeId: null }, [request({ status: 'APPROVED', version: 2 })]) : detail());
    apiClientMock.post.mockImplementationOnce(() => { answered = true;
      return Promise.reject({ response: { status: 409, data: { error: { code: 'COOPERATION_VERSION_CHANGED' } } } }); });
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    (document.body.querySelector('[data-testid="cooperation-decide-APPROVE"]') as HTMLButtonElement).click();
    await flushPromises();
    dialogButton('Duyệt quay lại')!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[data-testid="cooperation-notice"]')!.textContent).toContain('Đã tải lại');
    expect(document.body.querySelector('[data-testid="cooperation-open-request"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="cooperation-state"]')!.textContent).toBe('Đang hợp tác');
    wrapper.unmount();
  });

  it('a lost answer keeps the same commandId when the manager presses again', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read', 'technician_cooperation:decide']);
    routeGets();
    apiClientMock.post.mockRejectedValueOnce(new Error('network lost'))
      .mockResolvedValueOnce(envelope(request({ status: 'APPROVED', version: 2 })));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    (document.body.querySelector('[data-testid="cooperation-decide-APPROVE"]') as HTMLButtonElement).click();
    await flushPromises();
    dialogButton('Duyệt quay lại')!.click();
    await flushPromises();
    expect(document.body.querySelector('[data-testid="cooperation-decision-error"]')!.textContent).toContain('không ghi hai lần');
    dialogButton('Duyệt quay lại')!.click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(2);
    expect(apiClientMock.post.mock.calls[1][1].commandId).toBe(apiClientMock.post.mock.calls[0][1].commandId);
    wrapper.unmount();
  });

  it('read permission only (or an Admin): no decision buttons', async () => {
    for (const [role, permissions] of [[UserRole.SERVICE_MANAGER, ['technician_cooperation:read']], [UserRole.ADMIN, []]] as const) {
      setActivePinia(createPinia());
      signIn(role, [...permissions]);
      routeGets();
      const wrapper = await mountTab();
      await openDrawer(wrapper);
      expect(document.body.querySelector('[data-testid^="cooperation-decide-"]')).toBeNull();
      expect(document.body.querySelector('[data-testid="cooperation-read-only"]')).not.toBeNull();
      wrapper.unmount();
      document.body.innerHTML = '';
    }
  });

  it('an older server without the API (404): says "Chưa khả dụng" instead of failing', async () => {
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
    apiClientMock.get.mockRejectedValue({ response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } });
    const wrapper = await mountTab();
    expect(wrapper.get('[data-testid="cooperation-unavailable"]').text()).toContain('Chưa khả dụng');
    wrapper.unmount();
  });
});

// L06: the security holds block in the drawer, read only from the cooperation detail (never the Admin ledger).
describe('TechnicianCooperationTab: security holds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    signIn(UserRole.SERVICE_MANAGER, ['technician_cooperation:read']);
  });
  afterEach(() => { document.body.innerHTML = ''; });
  const text = (id: string) => document.body.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();

  it('shows amount, state, ledger, pending reason, last check, review and the exits sharing it', async () => {
    const OTHER_EPISODE = '00000000-0000-4000-8000-0000000000e9';
    routeGets(() => detail({ securityHolds: [{ ...hold, reviewRequired: true, reviewReason: 'AMOUNT_BELOW_POLICY', episodeIds: [EPISODE, OTHER_EPISODE] }] }));
    const wrapper = await mountTab();
    await openDrawer(wrapper);
    const block = text('cooperation-hold') ?? '';
    expect(block).toContain('300.000đ');
    expect(block).toContain('Đang giữ');
    expect(text('cooperation-hold-ledger')).toContain('tiền giả');
    expect(text('cooperation-hold-pending')).toBe('Còn bảo hành đang hiệu lực');
    expect(text('cooperation-hold-checked')).toBe('09:00 22/12/2026');
    expect(text('cooperation-hold-review')).toContain('số tiền thấp hơn mức quy định');
    expect(text('cooperation-hold-episodes')).toBe('EXIT-2026-000012, 1 lần dừng khác');
    // Only the cooperation endpoints are read: no Admin ledger.
    expect(apiClientMock.get.mock.calls.every(([url]) => String(url).startsWith('/service-manager/technician-cooperation'))).toBe(true);
    wrapper.unmount();
  });

  it('FH-13: a live hold says the money is locked and why; once released it shows when and no longer says locked', async () => {
    const drawer = () => document.body.querySelector('[data-testid="cooperation-drawer"]')!;
    const has = (id: string) => drawer().querySelector(`[data-testid="${id}"]`) !== null;
    routeGets(() => detail({ securityHolds: [{ ...hold, ledger: 'LIVE' }] }));
    const w = await mountTab();
    await openDrawer(w);
    expect(drawer().textContent).toContain('300.000');
    expect(has('cooperation-hold-live-note')).toBe(true);
    expect(has('cooperation-hold-fake')).toBe(false);
    expect(drawer().textContent).toContain('Còn giữ vì');
    w.unmount();

    routeGets(() => detail({ securityHolds: [{ ...hold, ledger: 'LIVE', state: 'RELEASED', pendingReason: null, releasedAt: '2026-12-23T02:00:00.000Z' }] }));
    const released = await mountTab();
    await openDrawer(released);
    expect(has('cooperation-hold-live-note')).toBe(false);
    expect(drawer().textContent).not.toContain('Còn giữ vì');
    expect(drawer().textContent).toContain('23/12/2026');
    released.unmount();
  });

  it('missing data reads "Chưa có dữ liệu"; a live hold reads "Tiền thật"; no holds at all reads "Chưa có dữ liệu"', async () => {
    routeGets(() => detail({ securityHolds: [{ ...hold, ledger: 'LIVE', pendingReason: null, lastCheckedAt: null, episodeIds: [] }] }));
    let wrapper = await mountTab();
    await openDrawer(wrapper);
    expect(text('cooperation-hold-ledger')).toContain('Tiền thật');
    expect(text('cooperation-hold-pending')).toBe('Chờ kiểm tra đơn và bảo hành còn lại');
    expect(text('cooperation-hold-checked')).toBe('Chưa có dữ liệu');
    expect(text('cooperation-hold-review')).toBe('Không');
    expect(text('cooperation-hold-episodes')).toBe('Chưa có dữ liệu');
    wrapper.unmount();
    document.body.innerHTML = '';

    routeGets(() => detail());
    wrapper = await mountTab();
    await openDrawer(wrapper);
    expect(text('cooperation-holds-empty')).toBe('Chưa có dữ liệu');
    expect(document.body.querySelector('[data-testid="cooperation-hold"]')).toBeNull();
    wrapper.unmount();
  });
});
