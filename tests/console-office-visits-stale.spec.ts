import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { OfficeVisitRow } from '../src/api/admin-office-visits.api';

// P1-10 (30/12/2026): only the answer for the office and day on screen is shown, whatever order answers arrive in.
const { listVisits, markAttended, markMissed, resetMissed } = vi.hoisted(() => ({ listVisits: vi.fn(), markAttended: vi.fn(), markMissed: vi.fn(), resetMissed: vi.fn() }));
vi.mock('../src/api/admin-office-visits.api', () => ({ adminOfficeVisitsApi: { listVisits, markAttended, markMissed, resetMissed, listOffices: vi.fn(async () => []) } }));
import ConsoleOfficeVisitsPage from '../src/pages/console/ConsoleOfficeVisitsPage.vue';
import { useAuthStore } from '../src/stores/auth';
import { deferred } from './support/csv';

const DAY_A = '2026-12-10';
const DAY_B = '2026-12-11';
const visit = (id: string, name: string, extra: Partial<OfficeVisitRow> = {}): OfficeVisitRow => ({
  id, officeId: 'off-1', officeName: 'Trụ sở Một', officeAddress: 'Quận 1', scheduledAt: '2026-12-10T02:00:00Z', status: 'scheduled',
  technicianId: `t-${id}`, technicianName: name, technicianPhone: '0901234567', note: null, ...extra,
});
const rowsText = (w: VueWrapper) => w.get('table').text();
const pickDay = (w: VueWrapper, day: string) => w.get('#filter-date').setValue(day);
const button = (w: VueWrapper, label: string) => w.findAll('[role="dialog"] button').filter((b) => b.text().includes(label)).at(-1)!;

/** Every read waits: answer them in any order. */
function heldReads() {
  const reads: { date?: string; done: ReturnType<typeof deferred<OfficeVisitRow[]>> }[] = [];
  listVisits.mockImplementation((q: { date?: string }) => {
    const done = deferred<OfficeVisitRow[]>();
    reads.push({ date: q.date, done });
    return done.promise;
  });
  return reads;
}
async function open(first: OfficeVisitRow[] = []) {
  listVisits.mockResolvedValue(first);
  const w = mount(ConsoleOfficeVisitsPage, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return w;
}

describe('office visits: answers out of order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE' } as never);
  });

  it('a slow answer for day A does not replace day B', async () => {
    const w = await open();
    const reads = heldReads();
    await pickDay(w, DAY_A);
    await pickDay(w, DAY_B);
    expect(reads.map((r) => r.date)).toEqual([DAY_A, DAY_B]);
    reads[1].done.resolve([visit('b', 'Thợ B')]);
    await flushPromises();
    reads[0].done.resolve([visit('a', 'Thợ A')]);
    await flushPromises();
    expect(rowsText(w)).toContain('Thợ B');
    expect(rowsText(w)).not.toContain('Thợ A');
    w.unmount();
  });

  it('a late failure of day A shows no error over day B', async () => {
    const w = await open();
    const reads = heldReads();
    await pickDay(w, DAY_A);
    await pickDay(w, DAY_B);
    reads[1].done.resolve([visit('b', 'Thợ B')]);
    await flushPromises();
    reads[0].done.reject(new Error('down'));
    await flushPromises();
    expect(w.find('table').exists()).toBe(true);
    expect(rowsText(w)).toContain('Thợ B');
    w.unmount();
  });

  it('stays loading until day B answers, even when day A answers first', async () => {
    const w = await open();
    const reads = heldReads();
    await pickDay(w, DAY_A);
    await pickDay(w, DAY_B);
    reads[0].done.resolve([visit('a', 'Thợ A')]);
    await flushPromises();
    expect(w.findComponent({ name: 'ConsoleTable' }).props('loading')).toBe(true);
    expect(w.text()).not.toContain('Thợ A');
    reads[1].done.resolve([visit('b', 'Thợ B')]);
    await flushPromises();
    expect(w.findComponent({ name: 'ConsoleTable' }).props('loading')).toBe(false);
    w.unmount();
  });

  it('a late answer does not close or change the drawer opened on day B, nor reopen a closed one', async () => {
    const w = await open();
    const reads = heldReads();
    await pickDay(w, DAY_A);
    await pickDay(w, DAY_B);
    reads[1].done.resolve([visit('b', 'Thợ B')]);
    await flushPromises();
    await w.get('tbody tr').trigger('click');
    expect(w.get('[role="dialog"]').text()).toContain('Thợ B');
    reads[0].done.resolve([visit('b', 'Thợ cũ', { status: 'missed' })]);
    await flushPromises();
    expect(w.get('[role="dialog"]').text()).toContain('Thợ B');
    expect(w.get('[role="dialog"]').text()).not.toContain('Thợ cũ');
    await button(w, 'Đóng').trigger('click');
    expect(w.find('[role="dialog"]').exists()).toBe(false);
    w.unmount();
  });

  it('when day B cannot be read, nothing of day A stays: no figures, no drawer', async () => {
    const w = await open([visit('a', 'Thợ A')]);
    await w.get('tbody tr').trigger('click');
    const reads = heldReads();
    await pickDay(w, DAY_B);
    reads[0].done.reject(new Error('down'));
    await flushPromises();
    expect(w.text()).not.toContain('Thợ A');
    expect(w.find('[role="dialog"]').exists()).toBe(false);
    expect(w.findAllComponents({ name: 'ConsoleStatCard' })[0].props('value')).toBe(0);
    w.unmount();
  });

  it('the refresh after a write reads the day now on screen and writes to the visit that was confirmed', async () => {
    const w = await open([visit('a', 'Thợ A')]);
    const write = deferred<void>();
    markAttended.mockReturnValue(write.promise);
    await w.get('tbody tr').trigger('click');
    await button(w, 'Xác nhận có mặt').trigger('click');
    await button(w, 'Xác nhận').trigger('click');
    expect(markAttended).toHaveBeenCalledWith('a', undefined);
    const reads = heldReads();
    await pickDay(w, DAY_B);
    write.resolve();
    await flushPromises();
    expect(reads.map((r) => r.date)).toEqual([DAY_B, DAY_B]);
    reads[1].done.resolve([visit('b', 'Thợ B sau')]);
    await flushPromises();
    reads[0].done.resolve([visit('b', 'Thợ B trước')]);
    await flushPromises();
    expect(rowsText(w)).toContain('Thợ B sau');
    expect(rowsText(w)).not.toContain('Thợ B trước');
    w.unmount();
  });
});

// TH-05 (01/01/2027): an action in progress locks its own technician until it ends, whatever else is confirmed meanwhile.
describe('office visits: two actions at once', () => {
  type Write = ReturnType<typeof deferred<void>>;
  /** Every write waits, by visit or technician id, in the order it was sent. */
  const heldWrites = () => {
    const writes: { id: string; done: Write }[] = [];
    for (const call of [markAttended, markMissed, resetMissed]) {
      call.mockImplementation((id: string) => {
        const done = deferred<void>();
        writes.push({ id, done });
        return done.promise;
      });
    }
    return writes;
  };
  const row = (w: VueWrapper, name: string) => w.findAll('tbody tr').find((r) => r.text().includes(name))!;
  const openRow = async (w: VueWrapper, name: string) => row(w, name).trigger('click');
  const drawerButton = (w: VueWrapper, label: string) => w.findAll('[role="dialog"] footer button').find((b) => b.text().includes(label))!;
  const confirmButton = (w: VueWrapper) => button(w, 'Xác nhận có mặt');
  const attend = async (w: VueWrapper, name: string) => {
    await openRow(w, name);
    await drawerButton(w, 'Xác nhận có mặt').trigger('click');
    await confirmButton(w).trigger('click');
  };
  const locked = async (w: VueWrapper, name: string) => {
    await openRow(w, name);
    return drawerButton(w, 'Xác nhận có mặt').attributes('disabled') !== undefined;
  };
  const menuItem = async (w: VueWrapper, name: string, label: string) => {
    await row(w, name).get('button[aria-haspopup]').trigger('click');
    return w.findAll('[role="menuitem"]').find((b) => b.text().includes(label))!;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE' } as never);
  });

  it.each([
    ['A then B', [0, 1]],
    ['B then A', [1, 0]],
  ])('A, B, A again: one write each, and ending %s opens only what ended', async (_, order) => {
    const w = await open([visit('a', 'Thợ A'), visit('b', 'Thợ B')]);
    const writes = heldWrites();
    await attend(w, 'Thợ A');
    await attend(w, 'Thợ B');
    expect(await locked(w, 'Thợ A')).toBe(true);
    expect(await locked(w, 'Thợ B')).toBe(true);
    expect(writes.map((x) => x.id)).toEqual(['a', 'b']);
    const names = ['Thợ A', 'Thợ B'];
    writes[order[0]].done.resolve();
    await flushPromises();
    expect(await locked(w, names[order[0]])).toBe(false);
    expect(await locked(w, names[order[1]])).toBe(true);
    writes[order[1]].done.reject(new Error('down'));
    await flushPromises();
    expect(await locked(w, names[order[1]])).toBe(false);
    // The failure says whose visit it is: the other one was recorded.
    expect(w.text()).toContain(`${names[order[1]]}: `);
    expect(writes).toHaveLength(2);
    w.unmount();
  });

  it('the row menu is locked too, and a second click on the closing confirmation sends nothing', async () => {
    const w = await open([visit('a', 'Thợ A'), visit('b', 'Thợ B')]);
    const writes = heldWrites();
    await openRow(w, 'Thợ A');
    await drawerButton(w, 'Xác nhận có mặt').trigger('click');
    const confirm = confirmButton(w);
    void confirm.trigger('click');
    await confirm.trigger('click');
    expect(writes.map((x) => x.id)).toEqual(['a']);
    await attend(w, 'Thợ B');
    const item = await menuItem(w, 'Thợ A', 'Ghi nhận vắng');
    expect(item.attributes('disabled')).toBeDefined();
    item.element.removeAttribute('disabled');
    await item.trigger('click');
    expect(w.text()).not.toContain('Ghi nhận thợ vắng');
    expect(writes.map((x) => x.id)).toEqual(['a', 'b']);
    w.unmount();
  });

  it('allowing a technician to book again is locked by technician, across all their missed visits', async () => {
    const missed = { status: 'missed' as const, technicianId: 't-1' };
    const w = await open([visit('a1', 'Thợ A', missed), visit('a2', 'Thợ A', { ...missed, officeName: 'Trụ sở Hai' }), visit('b', 'Thợ B', { status: 'missed' })]);
    const writes = heldWrites();
    await openRow(w, 'Trụ sở Một');
    await drawerButton(w, 'Cho phép đặt lại').trigger('click');
    await button(w, 'Cho phép đặt lại').trigger('click');
    expect(writes.map((x) => x.id)).toEqual(['t-1']);
    await openRow(w, 'Trụ sở Hai');
    expect(drawerButton(w, 'Cho phép đặt lại').attributes('disabled')).toBeDefined();
    await openRow(w, 'Thợ B');
    expect(drawerButton(w, 'Cho phép đặt lại').attributes('disabled')).toBeUndefined();
    writes[0].done.resolve();
    await flushPromises();
    await openRow(w, 'Trụ sở Hai');
    expect(drawerButton(w, 'Cho phép đặt lại').attributes('disabled')).toBeUndefined();
    w.unmount();
  });
});
