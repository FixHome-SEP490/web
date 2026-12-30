import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { OfficeVisitRow } from '../src/api/admin-office-visits.api';

// P1-10 (30/12/2026): only the answer for the office and day on screen is shown, whatever order answers arrive in.
const { listVisits, markAttended } = vi.hoisted(() => ({ listVisits: vi.fn(), markAttended: vi.fn() }));
vi.mock('../src/api/admin-office-visits.api', () => ({ adminOfficeVisitsApi: { listVisits, markAttended, markMissed: vi.fn(), resetMissed: vi.fn(), listOffices: vi.fn(async () => []) } }));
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
