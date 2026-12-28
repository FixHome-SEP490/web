import './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';
import type { MatchingQueueRow, MatchingUnitDetail } from '../src/api/sm-matching.api';

// SM UAT L01: the matching queue follows the server while it stays open. Socket events only wake it
// up: rows, the total and an open drawer are read again over REST, quietly and once per burst.

const { listQueue, getUnitDetail, getCandidateDiagnostics, sendInvitation } = vi.hoisted(() => ({
  listQueue: vi.fn(),
  getUnitDetail: vi.fn(),
  getCandidateDiagnostics: vi.fn(),
  sendInvitation: vi.fn(),
}));
vi.mock('../src/api/sm-matching.api', async () => {
  const actual = await vi.importActual<typeof import('../src/api/sm-matching.api')>('../src/api/sm-matching.api');
  return { ...actual, smMatchingApi: { listQueue, getUnitDetail, getCandidateDiagnostics, sendInvitation } };
});

const { getTechnician } = vi.hoisted(() => ({ getTechnician: vi.fn() }));
vi.mock('../src/api/sm-directory.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/sm-directory.api')>();
  return { ...actual, smDirectoryApi: { ...actual.smDirectoryApi, getTechnician } };
});

type Handlers = Record<string, ((...args: unknown[]) => void) | undefined>;
const socket = vi.hoisted(() => {
  const handlers = new Set<Handlers>();
  return {
    connected: true,
    handlers,
    subscribe: (h: Handlers) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    emit(name: string, ...args: unknown[]) {
      for (const h of [...handlers]) h[name]?.(...args);
    },
  };
});
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: socket, default: socket }));

// Real live-updates, with the booking and resync subscriptions tracked so a test can see them stop.
const subscriptions = vi.hoisted(() => ({ booking: [] as Array<{ stopped: boolean }>, resync: [] as Array<{ stopped: boolean }> }));
vi.mock('../src/services/live-updates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/live-updates')>();
  const track =
    <L,>(list: Array<{ stopped: boolean }>, subscribe: (listener: L) => () => void) =>
    (listener: L) => {
      const entry = { stopped: false };
      list.push(entry);
      const stop = subscribe(listener);
      return () => {
        entry.stopped = true;
        stop();
      };
    };
  return {
    ...actual,
    onAnyBookingChange: track(subscriptions.booking, actual.onAnyBookingChange),
    onResync: track(subscriptions.resync, actual.onResync),
  };
});

import ConsoleMatchingQueuePage from '../src/pages/console/ConsoleMatchingQueuePage.vue';
import { LIVE_DEBOUNCE_MS, startLiveUpdates } from '../src/services/live-updates';
import { LIVE_RELOAD_DELAY_MS } from '../src/composables/useLiveReload';

const NOW = new Date('2026-12-23T03:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs).toISOString();
/** From a socket event to the quiet read: live-updates merge, then useLiveReload coalesce. */
const EVENT_TO_READ_MS = LIVE_DEBOUNCE_MS + LIVE_RELOAD_DELAY_MS;

function row(id: string, overrides: Partial<MatchingQueueRow> = {}): MatchingQueueRow {
  return {
    unitId: id,
    unitType: 'booking',
    unitCode: `BK-${id.toUpperCase()}`,
    leadBookingId: id,
    deviceCount: 1,
    serviceNames: ['Vệ sinh điều hòa'],
    bookingMode: 'scheduled',
    slot: 'morning',
    preferredStartAt: at(86_400_000),
    preferredEndAt: at(90_000_000),
    createdAt: at(-3_600_000),
    bookingStatus: 'matching',
    effectiveStatus: null,
    isOverdueWindow: false,
    matchingState: 'pending_invite',
    invitationSummary: {
      totalInvites: 1,
      declinedCount: 0,
      expiredCount: 0,
      cancelledCount: 0,
      pendingCount: 1,
      standbyCount: 0,
      hasExpiredPending: false,
      currentPriorityOrder: 1,
      currentExpiresAt: null,
    },
    customer: { id: `c-${id}`, code: 'KH-00000001', fullName: 'Khách thử nghiệm', maskedPhone: '090••••000' },
    area: { provinceName: 'TP. Hồ Chí Minh', districtName: 'Quận 1' },
    linkedOrder: null,
    ...overrides,
  };
}

const withDeadline = (base: MatchingQueueRow, currentExpiresAt: string | null): MatchingQueueRow => ({
  ...base,
  invitationSummary: { ...base.invitationSummary!, currentExpiresAt },
});

const manualInvitation = {
  id: 'inv-manual-1',
  groupId: 'ig-1',
  priorityOrder: 1,
  status: 'pending' as const,
  invitedAt: at(-60_000),
  respondedAt: null,
  expiresAt: at(14 * 60_000),
  isExpiredAtRead: false,
  manualAcceptOnly: true,
  source: 'staff_manual' as const,
  technician: { id: 't9', code: 'KTV-00090009', fullName: 'Võ Thợ Giỏi' },
};

function pendingDetail(base: MatchingQueueRow, overrides: Partial<MatchingUnitDetail> = {}): MatchingUnitDetail {
  return {
    ...base,
    devices: [
      { bookingId: base.leadBookingId, sequence: 1, serviceId: 'svc-1', serviceName: 'Vệ sinh điều hòa', bookingStatus: 'matching', linkedOrder: null },
    ],
    exhaustionEvidence: null,
    invitations: [manualInvitation],
    linkedOrders: [],
    linkedSupportCases: [],
    dispatchCapability: { allowed: true, reasonCode: null },
    ...overrides,
  };
}

const order = { id: 'ord-9', code: 'FH-20261223-0009', status: 'accepted' };

function acceptedDetail(base: MatchingQueueRow): MatchingUnitDetail {
  return pendingDetail(base, {
    matchingState: 'matched',
    bookingStatus: 'matched',
    devices: [
      { bookingId: base.leadBookingId, sequence: 1, serviceId: 'svc-1', serviceName: 'Vệ sinh điều hòa', bookingStatus: 'matched', linkedOrder: order },
    ],
    invitations: [{ ...manualInvitation, status: 'accepted', respondedAt: at(0) }],
    linkedOrders: [order],
    dispatchCapability: { allowed: false, reasonCode: 'EXISTING_SERVICE_ORDER' },
  });
}

const diagnosticsPayload = {
  emptyReason: null,
  skilledCount: 3,
  locationEligibleCount: 2,
  eligibleCount: 1,
  topRejectionSummary: [],
  candidates: [
    {
      userId: 't2',
      code: 'KTV-00020002',
      fullName: 'Lê Kỹ Thuật',
      distanceBand: { minKm: 0, maxKm: 3 },
      ratingSummary: { averageRating: 4.8, ratingCount: 15 },
      reliabilityScore: 98,
      isAvailable: true,
    },
  ],
};

const pageOf = <T>(items: T[], total: number = items.length) => ({ items, total, page: 1, pageSize: 20 });
const fullPage = Array.from({ length: 20 }, (_, index) => row(`b${index}`));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function signIn(extra: string[] = []) {
  useAuthStore().setAuth('token-sm-live', {
    id: 'sm-live',
    email: 'sm-live@fixhome.vn',
    fullName: 'Quản lý dịch vụ',
    role: UserRole.SERVICE_MANAGER,
    status: 'active',
    permissions: ['booking:read_all', 'order:read_related', 'support:read_all', 'assignment:override', ...extra],
  });
}

const RouterLinkStub = { props: ['to'], template: '<a :data-to="to"><slot /></a>' };
const stubs = { RouterLink: RouterLinkStub, Teleport: true };
const mounted: Array<{ unmount: () => void }> = [];

async function mountPage(initialRoute?: string) {
  let router: ReturnType<typeof createRouter> | null = null;
  if (initialRoute) {
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/console/matching', name: 'console-matching', component: ConsoleMatchingQueuePage }],
    });
    await router.push(initialRoute);
    await router.isReady();
  }
  const wrapper = mount(ConsoleMatchingQueuePage, { global: { stubs, plugins: router ? [router] : [] } });
  mounted.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

const bookingEvent = (bookingId: string, status = 'matched') =>
  socket.emit('onBookingUpdated', { bookingId, status, at: at(0) });

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
}

async function openUnit(wrapper: ReturnType<typeof mount>, unitId: string) {
  await wrapper.get(`[data-testid="matching-row-${unitId}"] button`).trigger('click');
  await flushPromises();
}

const setVisibility = (value: 'hidden' | 'visible') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });

let stopLive: () => void = () => undefined;

describe('SM matching queue live refresh (L01)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: NOW });
    vi.clearAllMocks();
    // Also drop queued once-answers, so a failing test cannot leak into the next one.
    for (const api of [listQueue, getUnitDetail, getCandidateDiagnostics, sendInvitation, getTechnician]) api.mockReset();
    localStorage.clear();
    setActivePinia(createPinia());
    signIn();
    socket.handlers.clear();
    socket.connected = true;
    subscriptions.booking.length = 0;
    subscriptions.resync.length = 0;
    stopLive = startLiveUpdates(new QueryClient());
    listQueue.mockResolvedValue(pageOf(fullPage, 45));
    getUnitDetail.mockImplementation((unitId: string) => Promise.resolve(pendingDetail(row(unitId))));
    getCandidateDiagnostics.mockResolvedValue(diagnosticsPayload);
  });

  afterEach(() => {
    mounted.splice(0).forEach((wrapper) => wrapper.unmount());
    stopLive();
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('reads the list once, quietly, for a burst of events on a shown booking and keeps rows on screen', async () => {
    const { wrapper } = await mountPage();
    expect(listQueue).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('45');

    const fresh = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => fresh.promise);
    // Duplicates and an out-of-order older status for the same booking, plus a second shown one.
    bookingEvent('b3', 'matching');
    bookingEvent('b3', 'matched');
    bookingEvent('b3', 'matching');
    bookingEvent('b5', 'matched');
    await advance(EVENT_TO_READ_MS);

    expect(listQueue).toHaveBeenCalledTimes(2);
    // Same filters and page as the first read.
    expect(listQueue.mock.calls[1][0]).toEqual(listQueue.mock.calls[0][0]);
    // No skeleton while the quiet read is on the way: the current rows stay.
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-row-b3"]').exists()).toBe(true);

    const matched = fullPage.map((item) => (item.unitId === 'b3' ? { ...item, matchingState: 'matched' as const, bookingStatus: 'matched' as const } : item));
    fresh.resolve(pageOf(matched, 44));
    await flushPromises();
    expect(wrapper.get('[data-testid="matching-row-b3"]').text()).toContain('Đã ghép kỹ thuật viên');
    expect(wrapper.text()).toContain('44');
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);

    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).not.toHaveBeenCalled();
  });

  it('waits for the first read: changes heard meanwhile never restart it, then one quiet read follows', async () => {
    const first = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => first.promise);
    const { wrapper } = await mountPage();
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(true);

    // Nothing shown yet, so every booking change is followed: a steady flow while the read is slow.
    for (let tick = 0; tick < 6; tick += 1) {
      bookingEvent(`b-elsewhere-${tick}`, 'matching');
      await advance(600);
    }
    expect(listQueue).toHaveBeenCalledTimes(1);
    expect((listQueue.mock.calls[0][1] as { signal: AbortSignal }).signal.aborted).toBe(false);
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(true);

    const fresh = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => fresh.promise);
    first.resolve(pageOf([row('b1')], 1));
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-row-b1"]').exists()).toBe(true);
    // The changes heard during the first read: one quiet read, rows kept meanwhile.
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-row-b1"]').exists()).toBe(true);

    fresh.resolve(pageOf([row('b1'), row('b-elsewhere-5')], 2));
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-row-b-elsewhere-5"]').exists()).toBe(true);
    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(2);
  });

  it('never restarts a slow live read: changes heard meanwhile are read once after it lands', async () => {
    const { wrapper } = await mountPage();
    const slow = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockImplementationOnce(() => slow.promise);
    bookingEvent('b3');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);

    for (let tick = 0; tick < 6; tick += 1) {
      bookingEvent('b3');
      await advance(600);
    }
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect((listQueue.mock.calls[1][1] as { signal: AbortSignal }).signal.aborted).toBe(false);

    const matched = fullPage.map((item) => (item.unitId === 'b3' ? { ...item, matchingState: 'matched' as const, bookingStatus: 'matched' as const } : item));
    listQueue.mockResolvedValue(pageOf(matched, 44));
    slow.resolve(pageOf(matched, 44));
    await flushPromises();
    expect(wrapper.get('[data-testid="matching-row-b3"]').text()).toContain('Đã ghép kỹ thuật viên');
    expect(wrapper.text()).toContain('44');
    // One coalesced read for the changes heard while the slow one ran, then quiet.
    expect(listQueue).toHaveBeenCalledTimes(3);
    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);
  });

  it('never restarts a slow open-drawer read either', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    const slow = deferred<MatchingUnitDetail>();
    getUnitDetail.mockImplementationOnce(() => slow.promise);
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);

    for (let tick = 0; tick < 6; tick += 1) {
      bookingEvent('b2');
      await advance(600);
    }
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect((getUnitDetail.mock.calls[1][1] as { signal: AbortSignal }).signal.aborted).toBe(false);

    getUnitDetail.mockImplementation((unitId: string) => Promise.resolve(acceptedDetail(row(unitId))));
    slow.resolve(acceptedDetail(row('b2')));
    await flushPromises();
    expect(wrapper.get('[data-testid="matching-drawer"]').text()).toContain('FH-20261223-0009');
    // One more round (list, then the open unit) for the changes heard meanwhile.
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(getUnitDetail).toHaveBeenCalledTimes(3);
    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(getUnitDetail).toHaveBeenCalledTimes(3);
  });

  it('ignores a change to a booking it does not show while the page is full', async () => {
    await mountPage();
    bookingEvent('b-elsewhere');
    await advance(EVENT_TO_READ_MS * 3);
    expect(listQueue).toHaveBeenCalledTimes(1);
  });

  it('follows any booking change while the page has room, since a new unit could appear on it', async () => {
    listQueue.mockResolvedValue(pageOf([row('b1')], 1));
    const { wrapper } = await mountPage();
    listQueue.mockResolvedValueOnce(pageOf([row('b1'), row('b-new')], 2));
    bookingEvent('b-new', 'matching');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="matching-row-b-new"]').exists()).toBe(true);
  });

  it('re-reads an open drawer in place and shows the linked order, without stale invite controls', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    expect(wrapper.find('[data-testid="matching-invite-t2"]').exists()).toBe(true);
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(1);

    const fresh = deferred<MatchingUnitDetail>();
    getUnitDetail.mockImplementationOnce(() => fresh.promise);
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect(getUnitDetail.mock.calls[1][0]).toBe('b2');
    // The drawer keeps its content while the quiet read is on the way.
    const drawer = () => wrapper.get('[data-testid="matching-drawer"]');
    expect(drawer().text()).not.toContain('Đang tải chi tiết');
    expect(drawer().find('[data-testid="matching-invitations"]').exists()).toBe(true);

    fresh.resolve(acceptedDetail(row('b2')));
    await flushPromises();
    expect(drawer().text()).toContain('FH-20261223-0009');
    expect(drawer().find('[data-to="/console/orders/ord-9"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="matching-invite-notice"]').text()).toBe('Kỹ thuật viên vừa nhận việc. Đơn sửa chữa liên quan ở bên dưới.');
    expect(drawer().text()).toContain('Kỹ thuật viên đã nhận việc. Xem đơn sửa chữa liên quan bên dưới.');
    expect(drawer().text()).toContain('Đã ghép kỹ thuật viên');
    expect(wrapper.find('[data-testid="matching-invite-t2"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="matching-dispatch-reason"]').text()).toContain('Đơn vị đã có đơn sửa chữa');
    // Diagnostics are not reloaded by a live refresh.
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(1);
    expect(sendInvitation).not.toHaveBeenCalled();
  });

  it('never reopens a closed drawer, also when it was closed while the read was on the way', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    await wrapper.get('button[aria-label="Đóng"]').trigger('click');
    await flushPromises();
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);

    await openUnit(wrapper, 'b2');
    const late = deferred<MatchingUnitDetail>();
    getUnitDetail.mockImplementationOnce(() => late.promise);
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(getUnitDetail).toHaveBeenCalledTimes(3);
    await wrapper.get('button[aria-label="Đóng"]').trigger('click');
    await flushPromises();
    late.resolve(acceptedDetail(row('b2')));
    await flushPromises();
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-invite-notice"]').exists()).toBe(false);
  });

  it('waits while an invitation is being sent, then reads once after it settles', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    const sending = deferred<{ invitationId: string; groupId: string | null; unitId: string; status: 'pending'; expiresAt: string | null; technicianId: string }>();
    sendInvitation.mockImplementationOnce(() => sending.promise);
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên gần khách và rảnh lịch');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    expect(sendInvitation).toHaveBeenCalledTimes(1);

    bookingEvent('b2');
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS * 2);
    expect(listQueue).toHaveBeenCalledTimes(1);
    expect(getUnitDetail).toHaveBeenCalledTimes(1);

    sending.resolve({ invitationId: 'inv-2', groupId: null, unitId: 'b2', status: 'pending', expiresAt: at(15 * 60_000), technicianId: 't2' });
    await flushPromises();
    // The invitation's own refresh (list, detail, diagnostics), then one deferred live read (list, detail).
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(getUnitDetail).toHaveBeenCalledTimes(3);
    expect(getCandidateDiagnostics).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(true);

    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(getUnitDetail).toHaveBeenCalledTimes(3);
    expect(sendInvitation).toHaveBeenCalledTimes(1);
  });

  it('keeps an F08 unconfirmed invitation across a live refresh and never resends it', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    sendInvitation.mockImplementationOnce(() => deferred<never>().promise);
    await wrapper.get('[data-testid="matching-invite-t2"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Kỹ thuật viên gần khách và rảnh lịch');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    // Moving to another unit leaves the answer unknown; coming back shows the check.
    await openUnit(wrapper, 'b1');
    await openUnit(wrapper, 'b2');
    expect(wrapper.find('[data-testid="matching-invite-checking"]').exists()).toBe(true);
    const reads = getUnitDetail.mock.calls.length;

    bookingEvent('b2', 'matching');
    await advance(EVENT_TO_READ_MS);
    expect(getUnitDetail).toHaveBeenCalledTimes(reads + 1);
    expect(getUnitDetail.mock.calls.at(-1)?.[0]).toBe('b2');
    expect(wrapper.find('[data-testid="matching-invite-checking"]').exists()).toBe(true);
    expect(sendInvitation).toHaveBeenCalledTimes(1);
  });

  it('reads quietly a little after the next invitation deadline, once, and ignores past or far deadlines', async () => {
    const rows = [withDeadline(row('b1'), at(60_000)), withDeadline(row('b2'), at(25 * 3_600_000)), withDeadline(row('b3'), at(-1_000))];
    listQueue.mockResolvedValue(pageOf(rows, 3));
    const { wrapper } = await mountPage();

    await advance(61_000);
    expect(listQueue).toHaveBeenCalledTimes(1);
    listQueue.mockResolvedValue(pageOf([{ ...rows[0], matchingState: 'pending_expired_awaiting_sweep' as const }, rows[1], rows[2]], 3));
    await advance(1_000);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="matching-row-b1"]').text()).toContain('Lời mời đã quá hạn, chờ quét');
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);

    // The deadline is now past and the other one is more than 24 h away: no further timer.
    await advance(30 * 60_000);
    expect(listQueue).toHaveBeenCalledTimes(2);
  });

  it('follows the open unit’s live manual invitation deadline too', async () => {
    listQueue.mockResolvedValue(pageOf([row('b1')], 1));
    getUnitDetail.mockResolvedValue(pendingDetail(row('b1'), { invitations: [{ ...manualInvitation, expiresAt: at(30_000) }] }));
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b1');
    expect(getUnitDetail).toHaveBeenCalledTimes(1);
    await advance(32_000);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
  });

  it('polls quietly while the socket is down and reads once on reconnect', async () => {
    socket.connected = false;
    await mountPage();
    await advance(30_000);
    expect(listQueue).toHaveBeenCalledTimes(2);

    socket.connected = true;
    socket.emit('onStatusChange', true);
    socket.emit('onReconnected');
    await advance(LIVE_RELOAD_DELAY_MS);
    expect(listQueue).toHaveBeenCalledTimes(3);
    await advance(2 * 60_000);
    expect(listQueue).toHaveBeenCalledTimes(3);
  });

  it('does nothing while the tab is hidden', async () => {
    const { wrapper } = await mountPage();
    setVisibility('hidden');
    bookingEvent('b3');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="matching-row-b3"]').exists()).toBe(true);
    // Still listening: a change once visible again is read.
    setVisibility('visible');
    bookingEvent('b3');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
  });

  it('moves to the last page quietly when the total shrank under the current page', async () => {
    const lastPage = [row('b40'), row('b41')];
    listQueue.mockResolvedValue(pageOf(lastPage, 42));
    const { wrapper, router } = await mountPage('/console/matching?page=3');
    expect(listQueue.mock.calls[0][0]).toMatchObject({ page: 3 });

    const clamped = deferred<ReturnType<typeof pageOf>>();
    listQueue.mockResolvedValueOnce(pageOf([], 39));
    listQueue.mockImplementationOnce(() => clamped.promise);
    bookingEvent('b40', 'cancelled');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(3);
    expect(listQueue.mock.calls[2][0]).toMatchObject({ page: 2 });
    expect(router!.currentRoute.value.query.page).toBe('2');
    // No flash while the clamped page is on the way: the old rows stay, never the empty table.
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-row-b40"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Không có đơn vị điều phối phù hợp.');

    clamped.resolve(pageOf(fullPage, 39));
    await flushPromises();
    expect(wrapper.find('[data-testid="console-table-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-row-b40"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-row-b0"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('39');
    await advance(10_000);
    expect(listQueue).toHaveBeenCalledTimes(3);
  });

  it('an empty result for a page that still exists empties the table', async () => {
    listQueue.mockResolvedValue(pageOf([row('b1')], 1));
    const { wrapper } = await mountPage();
    listQueue.mockResolvedValueOnce(pageOf([], 0));
    bookingEvent('b1', 'matched');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="matching-row-b1"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Không có đơn vị điều phối phù hợp.');
  });

  it('a revoked permission on a live read closes everything as denied', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    listQueue.mockRejectedValueOnce({ response: { status: 403 } });
    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(wrapper.find('[data-testid="matching-denied"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="matching-drawer"]').exists()).toBe(false);
  });

  it('a failed live read keeps the rows on screen without an error', async () => {
    const { wrapper } = await mountPage();
    listQueue.mockRejectedValueOnce({ response: { status: 503 } });
    bookingEvent('b3');
    await advance(EVENT_TO_READ_MS);
    expect(listQueue).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="matching-row-b3"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Thử lại');
  });

  // ---- FH-09: the profile in place, and a page that does not move under the finger.
  const technician = {
    id: 't2', code: 'KTV-00020002', fullName: 'Lê Kỹ Thuật', maskedPhone: '090••••222', maskedEmail: 'l***@fixhome.vn',
    accountStatus: 'active', identityStatus: 'verified', serviceAreas: [], categories: [], currentOrder: null,
    availability: { state: 'receiving', receiving: true, until: null, nextStartAt: null, certainty: 'known', isManualAvailable: true, workSuspendedUntil: null },
    averageRating: 4.8, ratingCount: 15, reliabilityScore: 98, reputationPoints: 100, completedOrdersCount: 42, yearsExperience: 7,
    serviceRadiusKm: 10, schedules: [], recentOrders: null, orderCounts: null,
    skills: [
      { id: 's1', serviceCode: 'WM', serviceName: 'Sửa máy giặt', level: 'expert', verificationStatus: 'verified', isActive: true },
      { id: 's2', serviceCode: 'AC', serviceName: 'Vệ sinh điều hòa', level: 'expert', verificationStatus: 'verified', isActive: true },
    ],
    availableSections: { orders: false, bookings: false, support: false, warranty: false, reputation: false, kyc: false },
  };
  const rowIds = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll('[data-testid^="matching-row-"]').map((item) => item.attributes('data-testid')!.replace('matching-row-', ''));

  it('FH-09: opens a candidate profile by exact id over the drawer, keeps it through a live refresh, then invites once', async () => {
    signIn(['user:read_all']);
    getUnitDetail.mockImplementation((unitId: string) => Promise.resolve(pendingDetail(row(unitId), { invitations: [] })));
    getTechnician.mockResolvedValue(technician);
    sendInvitation.mockReturnValue(new Promise(() => undefined));
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    await wrapper.get('[data-testid="matching-profile-t2"]').trigger('click');
    await flushPromises();
    expect(getTechnician.mock.calls).toEqual([['t2', { accessToken: 'token-sm-live', signal: expect.any(AbortSignal) }]]);
    const profile = () => wrapper.find('[data-testid="candidate-profile"]');
    expect(profile().text()).toContain('42');
    expect(profile().get('[data-testid="candidate-profile-skills"] li').text()).toMatch(/Vệ sinh điều hòa[\s\S]*Đúng dịch vụ cần làm/);
    expect(profile().text()).not.toContain('090');

    bookingEvent('b2');
    await advance(EVENT_TO_READ_MS);
    expect(getUnitDetail).toHaveBeenCalledTimes(2);
    expect(profile().exists()).toBe(true);
    expect(getTechnician).toHaveBeenCalledTimes(1);

    await profile().get('[data-testid="candidate-profile-invite"]').trigger('click');
    await flushPromises();
    expect(profile().exists()).toBe(false);
    expect(sendInvitation).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="matching-invite-reason"]').setValue('Khách cần thợ gấp trong sáng nay');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await wrapper.get('[data-testid="matching-invite-confirm"]').trigger('click');
    await flushPromises();
    expect(sendInvitation).toHaveBeenCalledTimes(1);
  });

  it('FH-09: closing the profile returns to the same candidates; a failed read can be tried again', async () => {
    signIn(['user:read_all']);
    getTechnician.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(technician);
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    await wrapper.get('[data-testid="matching-profile-t2"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="candidate-profile-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="candidate-profile-facts"]').exists()).toBe(true);
    await wrapper.get('[data-testid="candidate-profile-back"]').trigger('click');
    expect(wrapper.find('[data-testid="candidate-profile"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="matching-profile-t2"]').exists()).toBe(true);
    expect(getUnitDetail).toHaveBeenCalledTimes(1);
  });

  it('FH-09: without the directory permission there is no profile button', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    expect(wrapper.text()).toContain('Lê Kỹ Thuật');
    expect(wrapper.find('[data-testid="matching-profile-t2"]').exists()).toBe(false);
  });

  it('FH-09: a live refresh keeps the order on screen: gone units leave, new ones go last', async () => {
    listQueue.mockResolvedValueOnce(pageOf([row('a'), row('b'), row('c')]));
    const { wrapper } = await mountPage();
    listQueue.mockResolvedValue(pageOf([row('n'), row('c'), row('a')]));
    bookingEvent('b');
    await advance(EVENT_TO_READ_MS);
    expect(rowIds(wrapper)).toEqual(['a', 'c', 'n']);
  });

  it('FH-09: focusing the window reads again with the rows and the open drawer still on screen', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    const readsBefore = listQueue.mock.calls.length;
    const late = deferred<ReturnType<typeof pageOf<MatchingQueueRow>>>();
    listQueue.mockReturnValueOnce(late.promise);
    window.dispatchEvent(new Event('focus'));
    await advance(EVENT_TO_READ_MS);
    expect(listQueue.mock.calls.length).toBe(readsBefore + 1);
    expect(rowIds(wrapper)).toHaveLength(20);
    expect(wrapper.text()).toContain('Lê Kỹ Thuật');
    late.resolve(pageOf(fullPage, 45));
    await flushPromises();
    expect(rowIds(wrapper)).toHaveLength(20);
    expect(wrapper.text()).toContain('Lê Kỹ Thuật');
  });

  it('FH-09: hiding the tab clears the drawer, returning opens the same unit again', async () => {
    const { wrapper } = await mountPage();
    await openUnit(wrapper, 'b2');
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Lê Kỹ Thuật');
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(EVENT_TO_READ_MS);
    expect(getUnitDetail.mock.calls.at(-1)![0]).toBe('b2');
    expect(wrapper.text()).toContain('Lê Kỹ Thuật');
    expect(sendInvitation).not.toHaveBeenCalled();
  });

  it('stops listening, polling and the deadline timer once closed', async () => {
    socket.connected = false;
    listQueue.mockResolvedValue(pageOf([withDeadline(row('b1'), at(60_000))], 1));
    const timersBefore = vi.getTimerCount();
    const { wrapper } = await mountPage();
    // live-updates itself plus the page's offline poll.
    expect(socket.handlers.size).toBe(2);
    // The offline poll and the deadline timer.
    expect(vi.getTimerCount()).toBe(timersBefore + 2);
    expect(subscriptions.booking).toHaveLength(1);
    expect(subscriptions.resync).toHaveLength(1);
    wrapper.unmount();
    mounted.splice(0);
    expect(socket.handlers.size).toBe(1);
    expect(vi.getTimerCount()).toBe(timersBefore);
    expect(subscriptions.booking.every((entry) => entry.stopped)).toBe(true);
    expect(subscriptions.resync.every((entry) => entry.stopped)).toBe(true);

    bookingEvent('b1');
    socket.emit('onReconnected');
    await advance(5 * 60_000);
    expect(listQueue).toHaveBeenCalledTimes(1);
  });
});
