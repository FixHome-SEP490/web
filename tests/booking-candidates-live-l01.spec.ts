// L01 (06 L01-S1/S2/S3, 05 §A): the customer's "Kỹ thuật viên gần bạn" page follows the request live.
// Socket events only wake a REST read; the page never trusts or renders event.status.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient } from '@tanstack/vue-query';

type RouteState = { name: string; params: { id: string }; query: Record<string, string>; meta: { visit?: boolean } };

const api = vi.hoisted(() => ({
  getBooking: vi.fn(),
  getCandidates: vi.fn(),
  sendShortlist: vi.fn(),
  getVisit: vi.fn(),
  visitCandidates: vi.fn(),
  visitShortlist: vi.fn(),
  getOrder: vi.fn(),
}));
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), route: null as unknown as RouteState }));

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue');
  nav.route = reactive<RouteState>({ name: 'booking-candidates', params: { id: 'booking-1' }, query: {}, meta: {} });
  return { useRoute: () => nav.route, useRouter: () => ({ push: nav.push, replace: nav.replace }) };
});
vi.mock('../src/api/bookings.api', () => ({
  bookingsApi: { getBooking: api.getBooking, getCandidatesWithDiagnostics: api.getCandidates, sendShortlist: api.sendShortlist },
}));
vi.mock('../src/api/visit-groups.api', () => ({
  visitGroupsApi: { get: api.getVisit, candidatesWithDiagnostics: api.visitCandidates, shortlist: api.visitShortlist },
}));
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getOrder: api.getOrder } }));

type Handlers = Record<string, ((...args: unknown[]) => void) | undefined>;
const socket = vi.hoisted(() => {
  const handlers = new Set<Handlers>();
  return {
    connected: true,
    handlers,
    subscribe: vi.fn((h: Handlers) => { handlers.add(h); return () => handlers.delete(h); }),
    emit(name: string, ...args: unknown[]) { for (const h of [...handlers]) h[name]?.(...args); },
  };
});
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: socket, default: socket }));

import BookingCandidatesPage from '../src/pages/customer/BookingCandidatesPage.vue';
import { startLiveUpdates } from '../src/services/live-updates';

const BOOKING = 'booking-1';
const WINDOW = { preferredAt: '2030-01-01T09:00:00.000Z', preferredEndAt: '2030-01-01T11:00:00.000Z' };
const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();
const invitation = (status: string, expiresAt: string | null) => ({
  id: `inv-${status}`, bookingId: BOOKING, priorityOrder: 1, status, invitedAt: '2029-12-31T00:00:00.000Z', expiresAt,
});
const booking = (status: string, extra: Record<string, unknown> = {}) => ({
  id: BOOKING, status, serviceOrderId: null, invitations: [], ...WINDOW, ...extra,
});
const candidate = (id: string) => ({
  id, userId: id, technicianId: `profile-${id}`, fullName: `Thợ ${id}`,
  averageRating: 4.5, ratingCount: 3, reliabilityScore: 90, yearsExperience: 3,
});
// As GET /visit-groups/:id returns them: member bookings carry no invitations (only 'media' is loaded).
const member = (id: string, status: string, serviceOrderId: string | null = null) => ({
  id, status, serviceOrderId, ...WINDOW, visitGroupId: 'visit-1',
});
const visitOf = (...members: ReturnType<typeof member>[]) => ({
  id: 'visit-1', status: 'submitted', bookingMode: 'scheduled', slot: 'morning',
  preferredStartAt: WINDOW.preferredAt, preferredEndAt: WINDOW.preferredEndAt, leadBookingId: members[0]?.id ?? null,
  items: members.map((item, index) => ({ id: `item-${index}`, sequence: index + 1, serviceId: 'service', deviceLabel: null, booking: item })),
});

let wrapper: VueWrapper | null = null;
let stopLive: () => void = () => undefined;

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  nav.push.mockReset().mockResolvedValue(undefined);
  nav.replace.mockReset().mockResolvedValue(undefined);
  nav.route.name = 'booking-candidates';
  nav.route.params = { id: BOOKING };
  nav.route.query = {};
  nav.route.meta = {};
  socket.handlers.clear();
  socket.connected = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  stopLive = startLiveUpdates(new QueryClient());
  api.getCandidates.mockResolvedValue({ candidates: [candidate('t1'), candidate('t2')], emptyReason: null });
  api.visitCandidates.mockResolvedValue({ candidates: [candidate('t1')], emptyReason: null });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  stopLive();
  vi.useRealTimers();
});

async function render() {
  wrapper = mount(BookingCandidatesPage, { global: { stubs: { Teleport: true } } });
  await flushPromises();
  return wrapper;
}
/** One burst of booking events, as the server sends them; live-updates merges them for 150 ms. */
async function bookingEvent(bookingId = BOOKING, status = 'matched') {
  socket.emit('onBookingUpdated', { bookingId, status, serviceOrderId: null });
  await vi.advanceTimersByTimeAsync(150);
  await flushPromises();
}
const checkboxes = (page: VueWrapper) => page.findAll('[data-testid="select-technician-btn"]');
const lockedNotice = (page: VueWrapper) => page.find('[data-testid="candidates-locked-notice"]');
const actionBar = (page: VueWrapper) => page.find('[data-testid="candidates-action-bar"]');
async function pickFirstAndSend(page: VueWrapper) {
  await checkboxes(page)[0].trigger('change');
  await actionBar(page).find('button').trigger('click');
}

describe('L01 customer candidates page: picker follows the request', () => {
  it('locks the picker while GET booking shows a pending invitation and opens it again after the invitation expires', async () => {
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(30_000))] }))
      .mockResolvedValueOnce(booking('CLOSED', { invitations: [invitation('EXPIRED', inFuture(-1_000))] }));
    const page = await render();

    expect(api.getBooking).toHaveBeenCalledWith(BOOKING);
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(checkboxes(page)).toHaveLength(0);
    expect(actionBar(page).exists()).toBe(false);
    expect(page.find('[data-testid="candidates-ready-badge"]').exists()).toBe(false);
    await lockedNotice(page).find('[data-testid="candidates-locked-back"]').trigger('click');
    expect(nav.push).toHaveBeenCalledWith({ name: 'booking-detail', params: { id: BOOKING } });
  });

  it('FH-08: names who was invited after a reload, never as assigned, then who said no', async () => {
    const technician = { id: 't1', fullName: 'Thợ Một', avatarUrl: null, ratingAverage: 4.5, ratingCount: 2, trades: ['Điện lạnh'] };
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [{ ...invitation('PENDING', inFuture(30_000)), technician }] }))
      .mockResolvedValue(booking('CLOSED', { invitations: [{ ...invitation('DECLINED', inFuture(-1_000)), technician }] }));
    const page = await render();
    const panel = () => page.get('[data-testid="invited-technicians"]');
    expect(panel().text()).toContain('Đang chờ Thợ Một xác nhận');
    expect(panel().text()).toContain('Điện lạnh');
    expect(panel().text()).not.toMatch(/đã nhận|phụ trách|được giao/i);
    await bookingEvent(BOOKING, 'closed');
    expect(panel().text()).toContain('Đã từ chối lời mời');
    expect(page.get('[data-testid="invited-next-step"]').text()).toContain('chọn kỹ thuật viên khác');
    expect(checkboxes(page).length).toBeGreaterThan(0);
  });

  it('re-reads itself when the invitation should be over, even if no event arrives (the sweep can lag)', async () => {
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(30_000))] }))
      .mockResolvedValueOnce(booking('CLOSED', { invitations: [invitation('EXPIRED', inFuture(-1_000))] }));
    const page = await render();
    expect(api.getCandidates).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(api.getBooking).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    await flushPromises();

    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(lockedNotice(page).exists()).toBe(false);
    // Choosable again: the list is read once more and can be used.
    expect(api.getCandidates).toHaveBeenCalledTimes(2);
    expect(checkboxes(page)).toHaveLength(2);
    expect(actionBar(page).exists()).toBe(true);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('locks on an SM invite and unlocks on a decline, from REST only (event status is ignored)', async () => {
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }))
      .mockResolvedValueOnce(booking('SUBMITTED', { invitations: [invitation('DECLINED', inFuture(600_000))] }));
    const page = await render();
    expect(checkboxes(page)).toHaveLength(2);
    await checkboxes(page)[0].trigger('change');

    // The event says "matched", the server says MATCHING with a live invitation: the server wins.
    await bookingEvent(BOOKING, 'matched');
    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(actionBar(page).exists()).toBe(false);
    expect(nav.replace).not.toHaveBeenCalled();

    await bookingEvent(BOOKING, 'submitted');
    expect(api.getBooking).toHaveBeenCalledTimes(3);
    expect(lockedNotice(page).exists()).toBe(false);
    expect(api.getCandidates).toHaveBeenCalledTimes(2);
    expect(checkboxes(page)).toHaveLength(2);
    expect(actionBar(page).text()).toContain('Đã chọn: 0/2');
  });

  it('keeps the picker of a released technician open: CLOSED with the old order linked still takes a shortlist', async () => {
    nav.route.query = { released: '1' };
    api.getBooking.mockResolvedValue(booking('CLOSED', { serviceOrderId: 'order-old' }));
    const page = await render();
    expect(lockedNotice(page).exists()).toBe(false);
    expect(checkboxes(page)).toHaveLength(2);
    expect(api.getOrder).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('shows a neutral notice, not the waiting one, when the request was cancelled', async () => {
    api.getBooking.mockResolvedValue(booking('CANCELLED'));
    const page = await render();
    expect(lockedNotice(page).text()).toContain('Chưa chọn thợ được lúc này');
    expect(lockedNotice(page).text()).not.toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(checkboxes(page)).toHaveLength(0);
  });

  it('keeps the picker as before when the request cannot be read', async () => {
    api.getBooking.mockRejectedValue(new Error('offline'));
    const page = await render();
    expect(lockedNotice(page).exists()).toBe(false);
    expect(checkboxes(page)).toHaveLength(2);
  });
});

describe('L01 customer candidates page: handoff after accept', () => {
  it('moves to the owned order exactly once with router.replace, however many events arrive', async () => {
    let finishRead!: (value: unknown) => void;
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockReturnValueOnce(new Promise((resolve) => { finishRead = resolve; }))
      .mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'EN_ROUTE' });
    await render();

    socket.emit('onBookingUpdated', { bookingId: BOOKING, status: 'matched', serviceOrderId: 'order-1' });
    socket.emit('onOrderUpdated', { serviceOrderId: 'order-1', bookingId: BOOKING, status: 'accepted', kinds: ['status'] });
    await vi.advanceTimersByTimeAsync(150);
    // A second burst while the first read is still running is read after it, not beside it.
    await bookingEvent();
    expect(api.getBooking).toHaveBeenCalledTimes(2);
    finishRead(booking('MATCHED', { serviceOrderId: 'order-1' }));
    await flushPromises();

    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith({ name: 'customer-order-detail', params: { id: 'order-1' } });
    expect(nav.push).not.toHaveBeenCalled();
    expect(api.getOrder).toHaveBeenCalledTimes(1);

    // Every listener is gone: later events, reconnects and polls read nothing more.
    expect(socket.handlers.size).toBe(1);
    await bookingEvent();
    socket.emit('onReconnected');
    await vi.advanceTimersByTimeAsync(60_000);
    await flushPromises();
    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('shows "Đang đồng bộ đơn" when the order cannot be read, and "Thử lại" verifies again, still once', async () => {
    api.getBooking.mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockRejectedValueOnce(new Error('503')).mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    const page = await render();

    const syncing = page.find('[data-testid="candidates-order-syncing"]');
    expect(syncing.text()).toContain('Đang đồng bộ đơn');
    expect(syncing.text()).toContain('Thử lại');
    expect(checkboxes(page)).toHaveLength(0);
    expect(actionBar(page).exists()).toBe(false);
    expect(nav.replace).not.toHaveBeenCalled();

    await page.find('[data-testid="candidates-order-retry"]').trigger('click');
    await flushPromises();
    expect(api.getOrder).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith({ name: 'customer-order-detail', params: { id: 'order-1' } });

    await page.find('[data-testid="candidates-order-retry"]').trigger('click');
    await flushPromises();
    expect(api.getOrder).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('never moves to an order of another booking, nor while the booking is MATCHED without an order', async () => {
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHED', { serviceOrderId: null }))
      .mockResolvedValueOnce(booking('MATCHED', { serviceOrderId: 'order-x' }));
    api.getOrder.mockResolvedValue({ id: 'order-x', bookingId: 'someone-else', status: 'ACCEPTED' });
    const page = await render();
    expect(page.find('[data-testid="candidates-order-syncing"]').exists()).toBe(true);
    expect(api.getOrder).not.toHaveBeenCalled();
    await bookingEvent();
    expect(api.getOrder).toHaveBeenCalledTimes(1);
    expect(page.find('[data-testid="candidates-order-syncing"]').exists()).toBe(true);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('does not navigate when the route already moved to another page', async () => {
    api.getBooking.mockResolvedValueOnce(booking('SUBMITTED')).mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    await render();
    nav.route.name = 'customer-dashboard';
    await bookingEvent();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('moves a visit to its page only once every remaining device has its order (all or none)', async () => {
    nav.route.name = 'visit-candidates';
    nav.route.params = { id: 'visit-1' };
    nav.route.meta = { visit: true };
    // The invitations live on the lead booking, read over GET /bookings/:id.
    api.getBooking.mockResolvedValue(booking('MATCHING', { id: 'vb-1', invitations: [invitation('PENDING', inFuture(600_000))] }));
    api.getVisit
      .mockResolvedValueOnce(visitOf(member('vb-1', 'MATCHING'), member('vb-2', 'MATCHING'), member('vb-3', 'CANCELLED')))
      .mockResolvedValueOnce(visitOf(member('vb-1', 'MATCHED', 'order-a'), member('vb-2', 'MATCHING'), member('vb-3', 'CANCELLED')))
      .mockResolvedValue(visitOf(member('vb-1', 'MATCHED', 'order-a'), member('vb-2', 'MATCHED', 'order-b'), member('vb-3', 'CANCELLED')));
    const page = await render();

    expect(api.getVisit).toHaveBeenCalledWith('visit-1');
    expect(api.visitCandidates).toHaveBeenCalledWith('visit-1');
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');

    // Events carry device booking ids, never the visit id.
    await bookingEvent('visit-1');
    expect(api.getVisit).toHaveBeenCalledTimes(1);

    await bookingEvent('vb-1');
    expect(api.getVisit).toHaveBeenCalledTimes(2);
    expect(page.find('[data-testid="candidates-order-syncing"]').exists()).toBe(true);
    expect(nav.replace).not.toHaveBeenCalled();

    // One burst with every device: one read, one navigation.
    socket.emit('onBookingUpdated', { bookingId: 'vb-1', status: 'matched', serviceOrderId: null });
    socket.emit('onBookingUpdated', { bookingId: 'vb-2', status: 'matched', serviceOrderId: null });
    await vi.advanceTimersByTimeAsync(150);
    await flushPromises();
    expect(api.getVisit).toHaveBeenCalledTimes(3);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith({ name: 'customer-visit', params: { id: 'visit-1' } });
    // Only the lead booking is read (for the invitation expiry, while waiting), never the visit id.
    expect(api.getBooking.mock.calls).toEqual([['vb-1'], ['vb-1']]);
    expect(api.getOrder).not.toHaveBeenCalled();

    await bookingEvent('vb-2');
    expect(api.getVisit).toHaveBeenCalledTimes(3);
    expect(socket.handlers.size).toBe(1);
  });
});

describe('L01 customer candidates page: sending, cleanup and reuse', () => {
  it('defers a change heard while sending and reads it once the send settles', async () => {
    let finishSend!: () => void;
    api.sendShortlist.mockReturnValue(new Promise<void>((resolve) => { finishSend = resolve; }));
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockResolvedValue(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }));
    const page = await render();
    await pickFirstAndSend(page);

    await bookingEvent();
    await bookingEvent();
    expect(api.getBooking).toHaveBeenCalledTimes(1);

    finishSend();
    await flushPromises();
    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(page.text()).toContain('Đã gửi lời mời thành công');
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('an accept heard while sending moves on once after the send, closing the success dialog', async () => {
    let finishSend!: () => void;
    api.sendShortlist.mockReturnValue(new Promise<void>((resolve) => { finishSend = resolve; }));
    api.getBooking.mockResolvedValueOnce(booking('SUBMITTED')).mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'UNDER_REPAIR' });
    const page = await render();
    await pickFirstAndSend(page);
    await bookingEvent();
    expect(nav.replace).not.toHaveBeenCalled();

    finishSend();
    await flushPromises();
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith({ name: 'customer-order-detail', params: { id: 'order-1' } });
    expect(page.find('[data-testid="view-matching-booking"]').exists()).toBe(false);
  });

  it('re-reads the request on a 409 from the shortlist and shows why the picker is locked', async () => {
    api.sendShortlist.mockRejectedValue({ response: { status: 409 } });
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockResolvedValue(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }));
    const page = await render();
    await pickFirstAndSend(page);
    await flushPromises();

    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(page.text()).not.toContain('Không thể gửi lời mời');
  });

  it('the success dialog button shares the one-shot guard: no auto handoff after it', async () => {
    api.sendShortlist.mockResolvedValue(undefined);
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }))
      .mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    const page = await render();
    await pickFirstAndSend(page);
    await flushPromises();

    await page.find('[data-testid="view-matching-booking"]').trigger('click');
    await page.find('[data-testid="view-matching-booking"]').trigger('click');
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith({ name: 'booking-detail', params: { id: BOOKING } });
    await bookingEvent();
    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('cleans up every listener, poll and timer on unmount', async () => {
    socket.connected = false;
    api.getBooking.mockResolvedValue(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(20_000))] }));
    const page = await render();
    expect(socket.handlers.size).toBe(2);

    // Offline: polled every 10 s.
    await vi.advanceTimersByTimeAsync(10_000);
    await flushPromises();
    expect(api.getBooking).toHaveBeenCalledTimes(2);

    page.unmount();
    wrapper = null;
    expect(socket.handlers.size).toBe(1);
    await bookingEvent();
    socket.emit('onReconnected');
    await vi.advanceTimersByTimeAsync(120_000);
    await flushPromises();
    expect(api.getBooking).toHaveBeenCalledTimes(2);
  });

  it('starts over for the new request when the route id changes on the same instance', async () => {
    api.getBooking.mockImplementation(async (id: string) => booking('SUBMITTED', { id }));
    await render();
    expect(api.getBooking).toHaveBeenCalledWith(BOOKING);

    nav.route.params = { id: 'booking-2' };
    await flushPromises();
    expect(api.getBooking).toHaveBeenLastCalledWith('booking-2');
    expect(api.getCandidates).toHaveBeenLastCalledWith('booking-2');
    const reads = api.getBooking.mock.calls.length;

    await bookingEvent(BOOKING);
    expect(api.getBooking).toHaveBeenCalledTimes(reads);
    await bookingEvent('booking-2');
    expect(api.getBooking).toHaveBeenCalledTimes(reads + 1);
    expect(api.getBooking).toHaveBeenLastCalledWith('booking-2');
  });
});

describe('L01 review fixes: navigation that throws, visit expiry, manual exits, visit retry', () => {
  const CHUNK_ERROR = 'Failed to fetch dynamically imported module';
  const useVisitRoute = () => {
    nav.route.name = 'visit-candidates';
    nav.route.params = { id: 'visit-1' };
    nav.route.meta = { visit: true };
  };
  const buttonByText = (page: VueWrapper, text: string) => page.findAll('button').find((button) => button.text() === text);

  it('a handoff whose replace throws leaves "Đang đồng bộ đơn" usable: "Thử lại" reads again and replaces once more', async () => {
    nav.replace.mockRejectedValueOnce(new Error(CHUNK_ERROR));
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }))
      .mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    const page = await render();

    await bookingEvent();
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(page.find('[data-testid="candidates-order-syncing"]').text()).toContain('Đang đồng bộ đơn');
    // Listening again (the offline/reconnect hook is back), without reading in a loop.
    expect(socket.handlers.size).toBe(2);
    expect(api.getBooking).toHaveBeenCalledTimes(2);

    await page.find('[data-testid="candidates-order-retry"]').trigger('click');
    await flushPromises();
    expect(api.getBooking).toHaveBeenCalledTimes(3);
    expect(nav.replace).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenLastCalledWith({ name: 'customer-order-detail', params: { id: 'order-1' } });
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('after a thrown replace the back link still leaves, once', async () => {
    nav.replace.mockRejectedValueOnce(new Error(CHUNK_ERROR));
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }))
      .mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    const page = await render();
    await bookingEvent();
    expect(page.find('[data-testid="candidates-order-syncing"]').exists()).toBe(true);

    await page.find('[data-testid="back-link"]').trigger('click');
    await flushPromises();
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith({ name: 'booking-detail', params: { id: BOOKING } });
    await bookingEvent();
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('a manual exit whose push throws keeps the page listening and the exit usable', async () => {
    nav.push.mockRejectedValueOnce(new Error(CHUNK_ERROR));
    api.getBooking.mockResolvedValue(booking('MATCHING', { invitations: [invitation('PENDING', inFuture(600_000))] }));
    const page = await render();

    await page.find('[data-testid="candidates-locked-back"]').trigger('click');
    await flushPromises();
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(socket.handlers.size).toBe(2);
    expect(api.getBooking).toHaveBeenCalledTimes(2);

    await page.find('[data-testid="candidates-locked-back"]').trigger('click');
    await flushPromises();
    expect(nav.push).toHaveBeenCalledTimes(2);
    expect(nav.push).toHaveBeenLastCalledWith({ name: 'booking-detail', params: { id: BOOKING } });
  });

  it('a visit whose replace throws listens to its devices again without reading in a loop', async () => {
    useVisitRoute();
    nav.replace.mockRejectedValueOnce(new Error(CHUNK_ERROR));
    api.getVisit.mockResolvedValue(visitOf(member('vb-1', 'MATCHED', 'order-a'), member('vb-2', 'MATCHED', 'order-b')));
    const page = await render();
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(page.find('[data-testid="candidates-order-syncing"]').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.getVisit).toHaveBeenCalledTimes(1);

    await bookingEvent('vb-2');
    expect(api.getVisit).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenCalledTimes(2);
    expect(nav.replace).toHaveBeenLastCalledWith({ name: 'customer-visit', params: { id: 'visit-1' } });
  });

  it('unlocks a visit after the lead invitation expires with no event: the lead is read first, then the visit', async () => {
    useVisitRoute();
    const expiresAt = inFuture(30_000);
    api.getVisit
      .mockResolvedValueOnce(visitOf(member('vb-1', 'MATCHING'), member('vb-2', 'MATCHING')))
      .mockResolvedValue(visitOf(member('vb-1', 'SUBMITTED'), member('vb-2', 'SUBMITTED')));
    api.getBooking
      .mockResolvedValueOnce(booking('MATCHING', { id: 'vb-1', invitations: [invitation('PENDING', expiresAt)] }))
      .mockResolvedValue(booking('SUBMITTED', { id: 'vb-1', invitations: [invitation('EXPIRED', expiresAt)] }));
    const page = await render();
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    expect(api.getBooking.mock.calls).toEqual([['vb-1']]);
    expect(api.visitCandidates).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(api.getVisit).toHaveBeenCalledTimes(1);
    expect(api.getBooking).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    await flushPromises();

    expect(api.getBooking).toHaveBeenCalledTimes(2);
    expect(api.getVisit).toHaveBeenCalledTimes(2);
    // GET /bookings/:lead settles the expiry on the server before GET /visit-groups/:id is read.
    expect(api.getBooking.mock.invocationCallOrder[1]).toBeLessThan(api.getVisit.mock.invocationCallOrder[1]);
    expect(lockedNotice(page).exists()).toBe(false);
    expect(api.visitCandidates).toHaveBeenCalledTimes(2);
    expect(checkboxes(page)).toHaveLength(1);
    expect(actionBar(page).exists()).toBe(true);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('the empty-state action shares the one-shot guard: an accept heard while its push is pending does not navigate', async () => {
    api.getCandidates.mockResolvedValue({ candidates: [], emptyReason: null });
    api.getBooking.mockResolvedValueOnce(booking('SUBMITTED')).mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    nav.push.mockReturnValue(new Promise(() => undefined));
    const page = await render();

    await buttonByText(page, 'Xem yêu cầu')!.trigger('click');
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith({ name: 'booking-detail', params: { id: BOOKING } });
    await bookingEvent();
    expect(api.getBooking).toHaveBeenCalledTimes(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('out of area: the "Xem yêu cầu" button and the rebook share the guard', async () => {
    api.getCandidates.mockResolvedValue({ candidates: [], emptyReason: 'OUTSIDE_COVERAGE' });
    api.getBooking.mockResolvedValueOnce(booking('SUBMITTED')).mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    nav.push.mockReturnValue(new Promise(() => undefined));
    const page = await render();

    await buttonByText(page, 'Xem yêu cầu')!.trigger('click');
    await bookingEvent();
    await buttonByText(page, 'Đặt lại với địa chỉ khác')!.trigger('click');
    await flushPromises();
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(api.getBooking).toHaveBeenCalledTimes(1);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('out of area: an accept heard while the rebook reads the request wins, the rebook does not navigate', async () => {
    let finishRebookRead!: (value: unknown) => void;
    api.getCandidates.mockResolvedValue({ candidates: [], emptyReason: 'OUTSIDE_COVERAGE' });
    api.getBooking
      .mockResolvedValueOnce(booking('SUBMITTED'))
      .mockReturnValueOnce(new Promise((resolve) => { finishRebookRead = resolve; }))
      .mockResolvedValue(booking('MATCHED', { serviceOrderId: 'order-1' }));
    api.getOrder.mockResolvedValue({ id: 'order-1', bookingId: BOOKING, status: 'ACCEPTED' });
    const page = await render();

    await buttonByText(page, 'Đặt lại với địa chỉ khác')!.trigger('click');
    await bookingEvent();
    expect(nav.replace).toHaveBeenCalledTimes(1);
    finishRebookRead(booking('SUBMITTED', { serviceId: 'service-ac' }));
    await flushPromises();
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('a visit whose first read fails reads again by itself and then hears its devices up to the handoff', async () => {
    useVisitRoute();
    api.getVisit
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce(visitOf(member('vb-1', 'MATCHING'), member('vb-2', 'MATCHING')))
      .mockResolvedValue(visitOf(member('vb-1', 'MATCHED', 'order-a'), member('vb-2', 'MATCHED', 'order-b')));
    api.getBooking.mockResolvedValue(booking('MATCHING', { id: 'vb-1', invitations: [invitation('PENDING', inFuture(600_000))] }));
    const page = await render();
    expect(api.getVisit).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);
    await flushPromises();
    expect(api.getVisit).toHaveBeenCalledTimes(2);
    expect(lockedNotice(page).text()).toContain('Đang chờ kỹ thuật viên xác nhận');
    // Listening to the devices now: no more retries.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.getVisit).toHaveBeenCalledTimes(2);

    await bookingEvent('vb-1');
    expect(api.getVisit).toHaveBeenCalledTimes(3);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith({ name: 'customer-visit', params: { id: 'visit-1' } });
  });

  it('retries a failing visit read only a bounded number of times, and stops on unmount', async () => {
    useVisitRoute();
    api.getVisit.mockRejectedValue(new Error('503'));
    const page = await render();
    expect(api.getVisit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(api.getVisit).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.getVisit).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(api.getVisit).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(api.getVisit).toHaveBeenCalledTimes(4);

    // A retry pending at unmount never fires.
    api.getVisit.mockClear();
    nav.route.params = { id: 'visit-2' };
    await flushPromises();
    expect(api.getVisit).toHaveBeenCalledTimes(1);
    page.unmount();
    wrapper = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.getVisit).toHaveBeenCalledTimes(1);
  });
});
