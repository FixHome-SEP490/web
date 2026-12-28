<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import {
  Star,
  MapPin,
  Briefcase,
  Send,
  Eye,
  Info,
  Check,
  Plus,
  ShieldCheck,
  Clock,
  List,
} from 'lucide-vue-next';
import {
  FhBackLink,
  FhButton,
  FhStatusPill,
  FhEmptyState,
  TechnicianProfileModal,
} from '../../components';
import TechnicianRadarLoader from '../../components/customer/TechnicianRadarLoader.vue';
import InvitedTechnicians from '../../components/customer/InvitedTechnicians.vue';
import NearbyTechniciansMap from '../../components/customer/NearbyTechniciansMap.vue';
import { bookingsApi, type BookingInvitation, type BookingItem, type TechnicianCandidate, type CandidateEmptyReason } from '../../api/bookings.api';
import { visitGroupsApi, type Visit } from '../../api/visit-groups.api';
import { ordersApi } from '../../api/orders.api';
import { onBookingChange, onResync, whileOffline } from '../../services/live-updates';
import { hasRating, ratingLabel } from '../../utils/formatters';
import { formatDuration } from '../../utils/geo-route';

const route = useRoute();
// Set by "Đặt lại thợ" when the former technician is not free for the chosen session.
const rebookedChoose = computed(() => route.query?.rebooked === 'choose');
// Set when the technician of this request could not make it in time (PO 20/10/2026).
const technicianReleased = computed(() => route.query?.released === '1');
const router = useRouter();
// Refs, not constants: the customer layout keeps this instance when only the id changes.
const bookingId = ref(route.params?.id as string | undefined);
// The same page chooses a technician for a whole visit of several devices (PO 21/10/2026):
// only technicians who offer every device are listed, and the invitation covers them all.
const isVisit = ref(route.meta?.visit === true);
const backTarget = computed(() => isVisit.value
  ? { name: 'customer-visit', params: { id: bookingId.value } }
  : { name: 'booking-detail', params: { id: bookingId.value } });

const loading = ref(true);
const loadError = ref('');
const sending = ref(false);
const sendError = ref('');
const candidates = ref<TechnicianCandidate[]>([]);
const emptyReason = ref<CandidateEmptyReason | null>(null);
const customerLocation = ref<{ lat: number; lng: number } | null>(null);
let latestLoadId = 0;

// PO 14/12/2026, as on Mobile: a map of technicians near the address, for one device only; the list always stays.
const viewMode = ref<'list' | 'map'>('list');
const nearbyMapFailed = ref(false);
const showMapToggle = computed(() => !isVisit.value && !nearbyMapFailed.value && candidates.value.some(c => !!c.approxLocation));
const onNearbyMapFailed = () => {
  nearbyMapFailed.value = true;
  viewMode.value = 'list';
};
const etaLabel = (tech: TechnicianCandidate) =>
  tech.etaSeconds != null && Number.isFinite(tech.etaSeconds) && tech.etaSeconds >= 0 ? `khoảng ${formatDuration(tech.etaSeconds)}` : null;

// A visit reads the same reasons as one booking (bug 41); only the words naming it differ.
const requestWord = computed(() => isVisit.value ? 'lượt sửa' : 'yêu cầu');
const viewRequestLabel = computed(() => isVisit.value ? 'Xem lượt sửa' : 'Xem yêu cầu');
const emptyState = computed(() => {
  switch (emptyReason.value) {
    case 'OUTSIDE_COVERAGE':
      return {
        title: 'Địa chỉ nằm ngoài khu vực phục vụ',
        description: `FixHome chưa có kỹ thuật viên phục vụ tại địa chỉ đã đặt. Bạn có thể đặt lại ${requestWord.value} này với một địa chỉ khác.`,
        action: 'Đặt lại với địa chỉ khác',
      };
    case 'BOOKING_LOCATION_MISSING':
      return {
        title: 'Chưa xác định được vị trí đặt lịch',
        description: `${isVisit.value ? 'Lượt sửa' : 'Yêu cầu'} chưa có vị trí chính xác đã xác nhận. Vui lòng kiểm tra lại địa chỉ và đặt lại với vị trí đầy đủ.`,
        action: viewRequestLabel.value,
      };
    case 'TIME_UNAVAILABLE':
      return {
        title: 'Chưa có thợ rảnh trong giờ hẹn này',
        description: 'Các thợ phù hợp với địa chỉ đều bận hoặc không làm việc trong giờ hẹn đã chọn. Hãy xem lại lịch hẹn.',
        action: 'Xem lịch hẹn',
      };
    default:
      return {
        title: 'Chưa có kỹ thuật viên phù hợp',
        description: isVisit.value
          ? 'Hiện chưa tìm được thợ nhận sửa được mọi máy trong lượt này. Bạn có thể kiểm tra lại địa chỉ, các máy và thời gian.'
          : 'Hiện chưa tìm được thợ đáp ứng đầy đủ điều kiện của yêu cầu này. Bạn có thể kiểm tra lại địa chỉ, dịch vụ và thời gian.',
        action: viewRequestLabel.value,
      };
  }
});

/**
 * L01 (06 L01-S1/S2/S3): whether the request can still take a shortlist, read over REST only.
 * 'unknown' keeps the picker as before (a failed read proves nothing; the server still refuses a
 * shortlist it cannot take). 'waiting' = a live invitation, the customer's own or the SM's: the
 * customer DTO cannot tell them apart, so the wording stays neutral about who sent it. 'syncing' = a technician took
 * it but the owned order could not be read yet.
 */
type PickerState = 'unknown' | 'open' | 'waiting' | 'closed' | 'syncing';
const pickerState = ref<PickerState>('unknown');
/** Whom the server says was invited (FH-08), from the booking or the visit's lead booking. */
const invitations = ref<BookingInvitation[] | undefined>();
const pickerOpen = computed(() => pickerState.value === 'unknown' || pickerState.value === 'open');
const lockedNotice = computed(() => pickerState.value === 'waiting'
  ? {
      title: 'Đang chờ kỹ thuật viên xác nhận',
      description: `Đã có lời mời đang chờ thợ phản hồi nên tạm chưa chọn thợ được. Khi thợ nhận, trang sẽ tự chuyển sang ${isVisit.value ? 'lượt sửa' : 'đơn'} của bạn.`,
    }
  : {
      title: 'Chưa chọn thợ được lúc này',
      description: `${isVisit.value ? 'Lượt sửa' : 'Yêu cầu'} này không còn ở bước chọn thợ. Mở ${requestWord.value} để xem trạng thái mới nhất.`,
    });

// Only a found technician makes the "ready" badge true (bug 41: it showed over the empty list).
const showsReadyBadge = computed(() => pickerOpen.value && !loading.value && !loadError.value && candidates.value.length > 0);
// Nothing to choose, nothing to send: the "Đã chọn 0/2, Gửi lời mời" bar shows only over a list.
const showsActionBar = showsReadyBadge;

const rebooking = ref(false);
// Out of area: start a new request for the same service and description, the customer picks
// another address in the form. The current request is left as it is, it can be cancelled there.
const rebookElsewhere = async () => {
  const id = bookingId.value;
  if (!id || rebooking.value || handedOff) return;
  // A visit holds several devices the form cannot be filled with from a link: the form opens
  // empty and the customer adds the devices again at the new address.
  if (isVisit.value) {
    await leaveTo({ name: 'new-booking' });
    return;
  }
  rebooking.value = true;
  const query: Record<string, string> = {};
  try {
    const booking = await bookingsApi.getBooking(id);
    if (booking.serviceId) query.serviceId = booking.serviceId;
    if (booking.description?.trim()) query.desc = booking.description.trim().slice(0, 1000);
  } catch {
    // The form still opens, the customer chooses the service again.
  } finally {
    rebooking.value = false;
  }
  if (pageUnmounted || id !== bookingId.value) return;
  // Through the shared one-shot guard: an accept heard during the read already moved the page.
  await leaveTo({ name: 'new-booking', query });
};

const handleEmptyAction = () => {
  if (emptyReason.value === 'OUTSIDE_COVERAGE') void rebookElsewhere();
  else void leaveTo(backTarget.value);
};

const selectedIds = ref<string[]>([]);
const inviteSent = ref(false);

// Technician profile drawer/modal state
const selectedCandidateForModal = ref<TechnicianCandidate | null>(null);
const isProfileModalOpen = ref(false);

const openProfileModal = (tech: TechnicianCandidate) => {
  selectedCandidateForModal.value = tech;
  isProfileModalOpen.value = true;
};

const closeProfileModal = () => {
  isProfileModalOpen.value = false;
  selectedCandidateForModal.value = null;
};

const handleModalToggleSelect = (id: string) => {
  toggleSelect(id);
};

const MIN_RADAR_SCAN_MS = 3600;
let pageUnmounted = false;

const shouldUseMinScanDelay = () => {
  if (import.meta.env.MODE === 'test') return false;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  return true;
};

const loadCandidates = async () => {
  const loadId = ++latestLoadId;
  const id = bookingId.value;
  const visit = isVisit.value;
  if (!id) {
    loadError.value = 'Không xác định được đơn đặt lịch. Vui lòng tạo lại yêu cầu đặt thợ.';
    loading.value = false;
    return;
  }
  loading.value = true;
  loadError.value = '';
  emptyReason.value = null;
  const startedAt = Date.now();
  try {
    const result = visit
      ? await visitGroupsApi.candidatesWithDiagnostics(id)
      : await bookingsApi.getCandidatesWithDiagnostics(id);
    if (shouldUseMinScanDelay()) {
      const remaining = MIN_RADAR_SCAN_MS - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
      }
    }
    if (pageUnmounted || loadId !== latestLoadId) return;
    candidates.value = result.candidates;
    customerLocation.value = result.customerLocation ?? null;
    emptyReason.value = result.candidates.length ? null : result.emptyReason;
    // The customer may choose one or two technicians; selection order is invitation priority.
    selectedIds.value = [];
  } catch {
    if (pageUnmounted || loadId !== latestLoadId) return;
    candidates.value = [];
    emptyReason.value = null;
    loadError.value = 'Không thể tải danh sách kỹ thuật viên phù hợp. Vui lòng thử lại.';
  } finally {
    if (!pageUnmounted && loadId === latestLoadId) loading.value = false;
  }
};

// ---- L01 live handoff: socket events only wake a REST read of the booking or visit. ----
const CANDIDATE_ROUTES = new Set(['booking-candidates', 'visit-candidates']);
const OFFLINE_POLL_MS = 10_000;
/** The server sweep may lag behind expiresAt; reading a moment later lets GET /bookings/:id settle it. */
const EXPIRY_GRACE_MS = 1_500;
/** An invitation still PENDING after its expiresAt is read again a few times, bounded by the sweep lag (~60 s). */
const OVERDUE_RECHECK_MS = 15_000;
const MAX_OVERDUE_CHECKS = 4;
const MAX_TIMER_MS = 2_147_000_000;
/** A visit's device listeners exist only after a visit read: a failed one is tried again a few times. */
const VISIT_RETRY_MS = [2_000, 5_000, 15_000];
const LIVE_INVITATION = new Set(['PENDING', 'STANDBY']);
const KNOWN_BOOKING_STATUS = new Set<string>(['SUBMITTED', 'MATCHING', 'MATCHED', 'CANCELLED', 'CLOSED']);
// Every status an order can reach once accepted (Mobile only took ACCEPTED and missed a quick EN_ROUTE).
const ACCEPTED_LIFECYCLE = new Set(['ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED']);

/** One-shot: set right before the page leaves, checked first by every handler, so it never navigates twice. */
let handedOff = false;
let stateRun = 0;
let stateReading = false;
/** A change that arrived during a read or while sending is read once the page is free. */
let stateRecheck = false;
const stateBusy = ref(false);
let sendRun = 0;
let stopWatchers: Array<() => void> = [];
const bookingWatchers = new Map<string, () => void>();
let wakeQueued = false;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let overdueChecks = 0;
let visitRetryTimer: ReturnType<typeof setTimeout> | null = null;
let visitRetries = 0;
/** Last visit read: its device bookings (event keys) and the lead booking, where matching runs. */
let visitMemberIds: string[] = [];
let visitLeadId: string | null = null;

const onCandidatesRoute = () => typeof route.name === 'string' && CANDIDATE_ROUTES.has(route.name);
const isFuture = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now();
const futureWindow = (start: unknown, end: unknown) => isFuture(end)
  && typeof start === 'string' && Number.isFinite(Date.parse(start)) && Date.parse(start) < Date.parse(end);
const hasLiveInvitation = (booking: BookingItem) => (booking.invitations ?? [])
  .some((invitation) => LIVE_INVITATION.has(String(invitation.status).toUpperCase()));
const isBookingFor = (value: unknown, id: string): value is BookingItem => !!value && typeof value === 'object'
  && (value as BookingItem).id === id && KNOWN_BOOKING_STATUS.has(String((value as BookingItem).status));
const httpStatus = (error: unknown) => (error as { response?: { status?: unknown } } | null)?.response?.status;

// Several events of one burst (a visit has one per device, a reconnect fires two hooks) make one read.
const wake = () => {
  if (wakeQueued) return;
  wakeQueued = true;
  queueMicrotask(() => {
    wakeQueued = false;
    void refreshState();
  });
};

const clearExpiryTimer = () => {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
};

/** The expiry sweep can lag up to 60 s, so the page reads again itself once the live invitation should be over. */
const scheduleExpiryCheck = (bookings: BookingItem[]) => {
  clearExpiryTimer();
  const pending = bookings.flatMap((booking) => booking.invitations ?? [])
    .filter((invitation) => String(invitation.status).toUpperCase() === 'PENDING');
  if (!pending.length) {
    overdueChecks = 0;
    return;
  }
  const now = Date.now();
  const future = pending.map((invitation) => Date.parse(invitation.expiresAt ?? ''))
    .filter((at) => Number.isFinite(at) && at > now);
  let delay: number;
  if (future.length) {
    overdueChecks = 0;
    delay = Math.min(...future) - now + EXPIRY_GRACE_MS;
  } else if (overdueChecks < MAX_OVERDUE_CHECKS) {
    overdueChecks += 1;
    delay = OVERDUE_RECHECK_MS;
  } else {
    return;
  }
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    wake();
  }, Math.min(delay, MAX_TIMER_MS));
};

const clearVisitRetry = () => {
  if (visitRetryTimer) clearTimeout(visitRetryTimer);
  visitRetryTimer = null;
};

/** Without device listeners a connected socket never wakes a visit read again, so retry a bounded number of times. */
const scheduleVisitRetry = () => {
  if (visitRetryTimer || !isVisit.value || bookingWatchers.size || !stopWatchers.length || handedOff || pageUnmounted) return;
  const delay = VISIT_RETRY_MS[visitRetries];
  if (delay === undefined) return;
  visitRetries += 1;
  visitRetryTimer = setTimeout(() => {
    visitRetryTimer = null;
    wake();
  }, delay);
};

const stopWatching = () => {
  for (const stop of stopWatchers) stop();
  stopWatchers = [];
  for (const stop of bookingWatchers.values()) stop();
  bookingWatchers.clear();
  clearExpiryTimer();
  clearVisitRetry();
};

const startWatching = () => {
  const id = bookingId.value;
  if (!id || stopWatchers.length || handedOff || pageUnmounted) return;
  // A visit's events carry its device bookings' ids, known only after the visit is read.
  if (!isVisit.value) bookingWatchers.set(id, onBookingChange(id, wake));
  stopWatchers.push(whileOffline(wake, OFFLINE_POLL_MS), onResync(wake));
  // Restarted after a refused handoff: listen to the devices already known without reading again.
  if (isVisit.value) watchVisitBookings(visitMemberIds);
};

const watchVisitBookings = (ids: string[]) => {
  if (!stopWatchers.length) return;
  for (const [id, stop] of bookingWatchers) {
    if (!ids.includes(id)) {
      stop();
      bookingWatchers.delete(id);
    }
  }
  for (const id of ids) {
    if (!bookingWatchers.has(id)) bookingWatchers.set(id, onBookingChange(id, wake));
  }
};

const setPickerState = (next: PickerState) => {
  const previous = pickerState.value;
  pickerState.value = next;
  if (next !== 'open') {
    if (next !== 'waiting') clearExpiryTimer();
    sendError.value = '';
    closeProfileModal();
  } else {
    clearExpiryTimer();
    // Choosable again after a lock: who is free may have changed meanwhile, read the list once.
    if (previous !== 'open' && previous !== 'unknown') void loadCandidates();
  }
};

/**
 * A navigation that throws (a lazy chunk that fails to load after a deploy) is refused like a
 * NavigationFailure: otherwise the one-shot flag stays set and every exit of the page is dead.
 */
const navigate = async (go: () => ReturnType<typeof router.push>): Promise<unknown> => {
  try {
    return await go();
  } catch (error) {
    return error ?? true;
  }
};

/** Leaves for the owned order or visit once; refused navigations keep the page listening. */
const handOff = async (target: RouteLocationRaw, id: string) => {
  if (handedOff || pageUnmounted || id !== bookingId.value || !onCandidatesRoute()) return;
  handedOff = true;
  stopWatching();
  inviteSent.value = false;
  closeProfileModal();
  const failure = await navigate(() => router.replace(target));
  if (failure && !pageUnmounted && id === bookingId.value && onCandidatesRoute()) {
    handedOff = false;
    // No read here: a router that keeps refusing would loop. "Thử lại" or the next change tries again.
    pickerState.value = 'syncing';
    startWatching();
  }
};

/** Manual exits share the one-shot flag, so a late event cannot send the customer elsewhere. */
const leaveTo = async (target: RouteLocationRaw) => {
  if (handedOff) return;
  handedOff = true;
  const id = bookingId.value;
  stopWatching();
  const failure = await navigate(() => router.push(target));
  if (failure && !pageUnmounted && id === bookingId.value && onCandidatesRoute()) {
    handedOff = false;
    startWatching();
    wake();
  }
};

/** GET /bookings/:id runs refreshMatching for a MATCHING booking, so an overdue invitation is settled on read. */
const readLead = async (leadId: string): Promise<BookingItem | null> => {
  try {
    const lead = await bookingsApi.getBooking(leadId);
    return isBookingFor(lead, leadId) ? lead : null;
  } catch {
    return null;
  }
};

const applyBooking = async (booking: BookingItem, id: string, current: () => boolean) => {
  invitations.value = booking.invitations;
  if (booking.status === 'MATCHED') {
    const orderId = booking.serviceOrderId?.trim();
    if (!orderId) {
      setPickerState('syncing');
      return;
    }
    let order: Awaited<ReturnType<typeof ordersApi.getOrder>>;
    try {
      order = await ordersApi.getOrder(orderId);
    } catch {
      if (current()) setPickerState('syncing');
      return;
    }
    if (!current()) return;
    const status = String(order?.status ?? '').toUpperCase();
    if (order?.id !== orderId || (order.bookingId && order.bookingId !== id) || !ACCEPTED_LIFECYCLE.has(status)) {
      setPickerState('syncing');
      return;
    }
    await handOff({ name: 'customer-order-detail', params: { id: orderId } }, id);
    return;
  }
  if (booking.status === 'MATCHING' || hasLiveInvitation(booking)) {
    setPickerState('waiting');
    scheduleExpiryCheck([booking]);
    return;
  }
  // Not BookingDetailPage's needsShortlist as is: a released technician (released=1) leaves the
  // order linked while the booking is CLOSED, and the server still takes the new shortlist.
  setPickerState(['SUBMITTED', 'CLOSED'].includes(booking.status) && futureWindow(booking.preferredAt, booking.preferredEndAt)
    ? 'open' : 'closed');
};

const applyVisit = async (visit: Visit, id: string, current: () => boolean, leadRead: BookingItem | null) => {
  const members = visit.items.flatMap((item) => item.booking?.id ? [item.booking] : []);
  visitMemberIds = members.map((booking) => booking.id);
  visitLeadId = visit.leadBookingId ?? null;
  watchVisitBookings(visitMemberIds);
  if (bookingWatchers.size) {
    clearVisitRetry();
    visitRetries = 0;
  }
  const active = members.filter((booking) => booking.status !== 'CANCELLED');
  if (visit.status === 'cancelled' || !active.length) {
    setPickerState('closed');
    return;
  }
  const held = active.filter((booking) => !!booking.serviceOrderId?.trim());
  // All or none: the visit page takes over only once every remaining device has its order.
  if (held.length === active.length) {
    await handOff({ name: 'customer-visit', params: { id } }, id);
    return;
  }
  if (held.length || active.some((booking) => booking.status === 'MATCHED')) {
    setPickerState('syncing');
    return;
  }
  if (active.some((booking) => booking.status === 'MATCHING' || hasLiveInvitation(booking))) {
    setPickerState('waiting');
    // GET /visit-groups/:id carries no invitations: the expiry comes from the lead booking.
    let lead = leadRead && leadRead.id === visitLeadId ? leadRead : null;
    if (!lead && visitLeadId) {
      lead = await readLead(visitLeadId);
      if (!current()) return;
    }
    if (lead) invitations.value = lead.invitations;
    scheduleExpiryCheck(lead ? [lead] : active);
    return;
  }
  // Who declined or ran out of time, so the customer knows why they are choosing again.
  const sent = leadRead?.invitations ?? active.find((booking) => booking.invitations?.length)?.invitations;
  if (sent) invitations.value = sent;
  else if (visitLeadId && active.some((booking) => booking.status === 'CLOSED')) {
    void readLead(visitLeadId).then((lead) => { if (lead && current()) invitations.value = lead.invitations; });
  }
  setPickerState(active.every((booking) => ['SUBMITTED', 'CLOSED'].includes(booking.status))
    && futureWindow(visit.preferredStartAt, visit.preferredEndAt) ? 'open' : 'closed');
};

/** Reads GET /bookings/:id or GET /visit-groups/:id, never the candidate list (radar delay, no status guard). */
const refreshState = async () => {
  if (handedOff || pageUnmounted || !bookingId.value) return;
  if (stateReading || sending.value) {
    stateRecheck = true;
    return;
  }
  stateRecheck = false;
  stateReading = true;
  stateBusy.value = true;
  const own = ++stateRun;
  const id = bookingId.value;
  const visitMode = isVisit.value;
  // A send started meanwhile owns the page: what was read is set aside and read again after it.
  const current = () => {
    if (own !== stateRun || pageUnmounted || handedOff || id !== bookingId.value) return false;
    if (sending.value) {
      stateRecheck = true;
      return false;
    }
    return true;
  };
  let visitUnread = false;
  try {
    if (visitMode) {
      // While waiting, the lead is read first so the server settles an expired invitation before the
      // visit is read; GET /visit-groups/:id does not (the sweep can lag up to 60 s).
      let leadRead: BookingItem | null = null;
      if (pickerState.value === 'waiting' && visitLeadId) {
        leadRead = await readLead(visitLeadId);
        if (!current()) return;
      }
      const visit = await visitGroupsApi.get(id);
      if (!current()) return;
      if (!visit || visit.id !== id || !Array.isArray(visit.items)) {
        visitUnread = true;
        return;
      }
      await applyVisit(visit, id, current, leadRead);
    } else {
      const booking = await bookingsApi.getBooking(id);
      if (!current() || !isBookingFor(booking, id)) return;
      await applyBooking(booking, id, current);
    }
  } catch {
    // A failed read cannot be taken as matched, expired or cancelled; the next change reads again.
    if (visitMode) visitUnread = true;
  } finally {
    if (own === stateRun) {
      stateReading = false;
      stateBusy.value = false;
      if (visitUnread) scheduleVisitRetry();
    }
  }
  if (own === stateRun && stateRecheck) void refreshState();
};

const retryOrderSync = () => {
  void refreshState();
};

const startPage = () => {
  startWatching();
  void refreshState();
  void loadCandidates();
};

/** The layout reuses this instance when only the id changes: drop everything of the previous request. */
const resetForRoute = (nextId: string | undefined, nextVisit: boolean) => {
  latestLoadId += 1;
  sendRun += 1;
  stateRun += 1;
  stateReading = false;
  stateRecheck = false;
  stateBusy.value = false;
  stopWatching();
  overdueChecks = 0;
  visitRetries = 0;
  visitMemberIds = [];
  visitLeadId = null;
  invitations.value = undefined;
  handedOff = false;
  pickerState.value = 'unknown';
  bookingId.value = nextId;
  isVisit.value = nextVisit;
  candidates.value = [];
  emptyReason.value = null;
  customerLocation.value = null;
  selectedIds.value = [];
  sendError.value = '';
  loadError.value = '';
  sending.value = false;
  inviteSent.value = false;
  viewMode.value = 'list';
  nearbyMapFailed.value = false;
  closeProfileModal();
  startPage();
};

onMounted(startPage);
watch(() => [route.params?.id, route.name, route.meta?.visit] as const, ([nextId]) => {
  // Leaving for another page also changes the route before this one unmounts: ignore that.
  if (pageUnmounted || !onCandidatesRoute()) return;
  const id = typeof nextId === 'string' ? nextId : undefined;
  const visit = route.meta?.visit === true;
  if (id === bookingId.value && visit === isVisit.value) return;
  resetForRoute(id, visit);
});
onUnmounted(() => {
  pageUnmounted = true;
  stateRun += 1;
  stopWatching();
});

const toggleSelect = (id: string) => {
  if (!pickerOpen.value || handedOff) return;
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  } else {
    if (selectedIds.value.length >= 2) {
      sendError.value = 'Chỉ được chọn tối đa 2 kỹ thuật viên theo thứ tự ưu tiên.';
      return;
    }
    sendError.value = '';
    selectedIds.value.push(id);
  }
};

const handleCheckboxChange = (event: Event, id: string) => {
  toggleSelect(id);
  // Native checkbox state changes before Vue receives the change event.
  // Restore the DOM to the selection source of truth when a third is rejected.
  if (event.target instanceof HTMLInputElement) {
    event.target.checked = selectedIds.value.includes(id);
  }
};

const handleSendShortlist = async () => {
  const id = bookingId.value;
  if (sending.value || inviteSent.value || !id || !pickerOpen.value || handedOff) return;
  if (selectedIds.value.length < 1 || selectedIds.value.length > 2) {
    sendError.value = 'Vui lòng chọn 1 hoặc 2 kỹ thuật viên theo thứ tự ưu tiên.';
    return;
  }
  sendError.value = '';
  sending.value = true;
  const own = ++sendRun;
  try {
    if (isVisit.value) await visitGroupsApi.shortlist(id, selectedIds.value);
    else await bookingsApi.sendShortlist(id, selectedIds.value);
    if (own !== sendRun || pageUnmounted) return;
    inviteSent.value = true;
    // The invitation now exists: read the request once so the picker locks even if no event arrives.
    stateRecheck = true;
  } catch (err) {
    if (own !== sendRun || pageUnmounted) return;
    sendError.value = 'Không thể gửi lời mời. Vui lòng thử lại.';
    // 409: a live invitation exists (possibly sent by the SM): read the request again.
    if (httpStatus(err) === 409) stateRecheck = true;
  } finally {
    if (own === sendRun) sending.value = false;
  }
  if (own === sendRun && stateRecheck) void refreshState();
};

const selectedCount = computed(() => selectedIds.value.length);
const successMessage = computed(() => selectedCount.value === 1
  ? 'Đã gửi lời mời cho kỹ thuật viên đã chọn.'
  : 'Đã gửi lời mời cho thợ ưu tiên số 1. Thợ số 2 sẽ chỉ nhận lời mời nếu thợ số 1 từ chối hoặc hết hạn phản hồi.');

type SortOption = 'recommended' | 'distance' | 'rating';
const sortBy = ref<SortOption>('recommended');

const sortOptions = [
  { key: 'recommended' as const, label: 'Gợi ý tốt nhất' },
  { key: 'distance' as const, label: 'Gần bạn nhất' },
  { key: 'rating' as const, label: 'Đánh giá cao' },
];

const sortedCandidates = computed(() => {
  const list = [...candidates.value];
  if (sortBy.value === 'distance') {
    return list.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
  }
  if (sortBy.value === 'rating') {
    return list.sort((a, b) => (b.averageRating ?? 0) - (a.averageRating ?? 0));
  }
  return list;
});

const selectedTechs = computed(() => {
  return selectedIds.value
    .map((id) => candidates.value.find((c) => c.id === id))
    .filter((c): c is TechnicianCandidate => c != null);
});
</script>

<template>
  <div class="w-full space-y-5 pb-16">
    <!-- Rebook notice when former tech is busy -->
    <div
      v-if="rebookedChoose"
      role="status"
      data-testid="rebook-choose-notice"
      class="rounded-2xl border border-warning-200 bg-warning-50/80 p-4 text-sm text-warning-800 flex items-start gap-3 shadow-xs animate-in fade-in duration-200"
    >
      <div class="w-8 h-8 rounded-full bg-warning-100 text-warning-700 flex items-center justify-center shrink-0 font-bold text-sm">!</div>
      <div class="flex-1 text-pretty leading-relaxed">
        <strong>Thợ cũ không rảnh buổi bạn chọn.</strong> Vui lòng chọn kỹ thuật viên khác bên dưới cho yêu cầu mới này.
      </div>
    </div>

    <div
      v-if="technicianReleased"
      role="status"
      data-testid="released-choose-notice"
      class="rounded-2xl border border-brand-200 bg-white p-4 text-sm text-ink-700"
    >
      <strong class="text-ink-900">Thợ trước không kịp tới buổi hẹn.</strong> Bạn chọn thợ khác, giá và lịch hẹn giữ nguyên.
    </div>

    <!-- Top Navigation & Header -->
    <div class="space-y-3 animate-slide-up">
      <!-- The request already exists: back opens it, never the emptied form (PO 21/10/2026). -->
      <FhBackLink :label="isVisit ? 'Lượt sửa của bạn' : 'Yêu cầu của bạn'" @click="leaveTo(backTarget)" />

      <header class="relative overflow-hidden rounded-2xl border border-ink-200/85 bg-white px-5 py-4 sm:px-6 sm:py-5">
        <div
          class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-36 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
          aria-hidden="true"
        >
          <div class="absolute inset-0 bg-gradient-to-l from-brand-50/90 via-brand-50/35 to-transparent" />
          <img
            :src="'/images/ui/booking-technician-match.png'"
            alt=""
            data-testid="candidates-header-artwork"
            class="relative h-20 w-20 sm:h-28 sm:w-28 object-contain object-center p-2"
            loading="lazy"
          />
        </div>
        <div class="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pr-20 sm:pr-36">
          <div class="min-w-0 space-y-1">
            <h1 class="text-2xl sm:text-3xl font-bold text-ink-900 tracking-tight text-balance">Kỹ thuật viên gần bạn</h1>
            <p class="text-sm text-ink-600 text-pretty">
              Được FixHome xác thực tay nghề, lý lịch và đang trống lịch trong khung giờ bạn chọn
            </p>
          </div>
          <div
            v-if="showsReadyBadge"
            data-testid="candidates-ready-badge"
            class="hidden sm:flex items-center gap-2 text-xs font-medium text-ink-600 bg-ink-50 px-3 py-1.5 rounded-full border border-ink-200/60 shrink-0"
          >
            <span class="w-2 h-2 rounded-full bg-success-500 animate-pulse"></span>
            Đang có thợ sẵn sàng nhận đơn
          </div>
        </div>
      </header>
    </div>

    <!-- Customer-ranked invitations policy callout -->
    <div v-if="pickerOpen" class="rounded-2xl border border-ink-200/80 bg-ink-50/70 p-4 text-ink-700 text-xs sm:text-sm shadow-2xs animate-slide-up-delay-1">
      <div class="flex items-start gap-3.5">
        <div class="w-8 h-8 rounded-xl bg-white border border-ink-200/90 text-brand-600 flex items-center justify-center shrink-0 shadow-2xs mt-0.5">
          <Info :size="16" aria-hidden="true" />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <h2 class="font-semibold text-ink-900 text-sm">Chọn 1 hoặc 2 kỹ thuật viên theo thứ tự ưu tiên</h2>
          <p class="text-xs text-ink-600 leading-relaxed text-pretty">
            • <strong class="font-medium text-ink-800">Chọn 1 người:</strong> Chọn 1 người thì người đó được mời ngay.<br class="hidden sm:inline" />
            • <strong class="font-medium text-ink-800">Chọn 2 người:</strong> Người số 1 nhận lời mời trước; người số 2 là dự phòng và chỉ được mời khi người số 1 từ chối hoặc hết hạn phản hồi.
          </p>
        </div>
      </div>
    </div>

    <!-- Send/select error banner -->
    <div
      v-if="sendError"
      role="alert"
      class="p-4 rounded-2xl bg-danger-50 border border-danger-200 text-danger-800 text-sm font-medium flex items-center gap-3 animate-in fade-in"
    >
      <div class="w-2 h-2 rounded-full bg-danger-500 shrink-0"></div>
      {{ sendError }}
    </div>

    <InvitedTechnicians
      v-if="pickerState === 'waiting' || (pickerState === 'open' && !sending && !inviteSent)"
      :invitations="invitations"
      class="animate-slide-up-delay-1"
    />

    <!-- A technician took the request but the owned order is not readable yet (L01, 05 §A) -->
    <div
      v-if="pickerState === 'syncing'"
      role="status"
      aria-live="polite"
      data-testid="candidates-order-syncing"
      class="bg-white rounded-3xl border border-ink-200 p-8 flex flex-col items-center text-center gap-3 shadow-xs animate-slide-up-delay-2"
    >
      <div class="w-12 h-12 rounded-full bg-success-50 text-success-600 flex items-center justify-center">
        <Check :size="22" aria-hidden="true" />
      </div>
      <h2 class="text-base font-semibold text-ink-900">Đang đồng bộ đơn</h2>
      <p class="text-sm text-ink-600 max-w-md text-pretty">
        Thợ đã nhận {{ requestWord }} của bạn. Đơn đang được cập nhật, bạn thử lại sau ít giây.
      </p>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <FhButton data-testid="candidates-order-retry" variant="primary" size="sm" :loading="stateBusy" @click="retryOrderSync">Thử lại</FhButton>
        <FhButton variant="ghost" size="sm" @click="leaveTo(backTarget)">{{ viewRequestLabel }}</FhButton>
      </div>
    </div>

    <!-- The request cannot take a shortlist now: a live invitation, or it moved on -->
    <div
      v-else-if="!pickerOpen"
      role="status"
      aria-live="polite"
      data-testid="candidates-locked-notice"
      class="bg-white rounded-3xl border border-ink-200 p-8 flex flex-col items-center text-center gap-3 shadow-xs animate-slide-up-delay-2"
    >
      <div class="w-12 h-12 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center">
        <Clock v-if="pickerState === 'waiting'" :size="22" aria-hidden="true" />
        <Info v-else :size="22" aria-hidden="true" />
      </div>
      <h2 class="text-base font-semibold text-ink-900">{{ lockedNotice.title }}</h2>
      <p class="text-sm text-ink-600 max-w-md text-pretty">{{ lockedNotice.description }}</p>
      <FhButton data-testid="candidates-locked-back" variant="secondary" size="sm" @click="leaveTo(backTarget)">{{ viewRequestLabel }}</FhButton>
    </div>

    <!-- Candidate List Loading State -->
    <TechnicianRadarLoader v-else-if="loading" :is-visit="isVisit" />

    <!-- Candidate List Load Error -->
    <div
      v-else-if="loadError"
      class="bg-white rounded-3xl border border-ink-200 p-8 flex flex-col items-center text-center gap-3 shadow-xs animate-slide-up-delay-2"
      role="alert"
    >
      <div class="w-12 h-12 rounded-full bg-danger-50 text-danger-600 flex items-center justify-center">
        <MapPin :size="22" />
      </div>
      <p class="text-sm font-medium text-ink-700 max-w-md">{{ loadError }}</p>
      <FhButton v-if="bookingId" variant="secondary" size="sm" @click="loadCandidates">Thử lại</FhButton>
    </div>

    <!-- Candidate List Empty State -->
    <FhEmptyState
      v-else-if="candidates.length === 0"
      class="animate-slide-up-delay-2"
      illustration="/images/ui/booking-technician-match.png"
      :title="emptyState.title"
      :description="emptyState.description"
      :action-text="emptyState.action"
      data-testid="candidates-empty"
      @action="handleEmptyAction"
    >
      <template v-if="emptyReason === 'OUTSIDE_COVERAGE'" #extra>
        <FhButton variant="ghost" size="sm" class="mt-2" :disabled="rebooking" @click="leaveTo(backTarget)">{{ viewRequestLabel }}</FhButton>
      </template>
    </FhEmptyState>

    <!-- Candidates Section -->
    <div v-else class="space-y-3 animate-slide-up-delay-2">
      <!-- Filter / Sort Toolbar (Only when multiple candidates) -->
      <div v-if="candidates.length > 1 && viewMode === 'list'" class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
        <span class="text-xs font-semibold text-ink-500 uppercase tracking-wider">
          {{ candidates.length }} kỹ thuật viên phù hợp
        </span>
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5" role="group" aria-label="Sắp xếp danh sách">
          <button
            v-for="sort in sortOptions"
            :key="sort.key"
            type="button"
            class="h-8 px-3 rounded-lg text-xs font-medium transition-[background-color,color,border-color,transform] duration-150 motion-reduce:transition-none whitespace-nowrap active:scale-95 cursor-pointer"
            :class="sortBy === sort.key ? 'bg-ink-900 text-white shadow-2xs font-semibold' : 'bg-white border border-ink-200 text-ink-600 hover:bg-ink-50 hover:border-ink-300'"
            @click="sortBy = sort.key"
          >
            {{ sort.label }}
          </button>
        </div>
      </div>

      <div
        v-if="showMapToggle"
        class="grid grid-cols-2 gap-1 rounded-xl border border-ink-200/90 bg-white p-1"
        role="group"
        aria-label="Cách xem thợ"
      >
        <button
          v-for="mode in (['list', 'map'] as const)"
          :key="mode"
          type="button"
          :data-testid="`candidates-toggle-${mode}`"
          :aria-pressed="viewMode === mode"
          class="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-sm font-semibold cursor-pointer transition-colors"
          :class="viewMode === mode ? 'bg-brand-50 text-brand-700' : 'text-ink-600 hover:bg-ink-50'"
          @click="viewMode = mode"
        >
          <List v-if="mode === 'list'" :size="15" aria-hidden="true" />
          <MapPin v-else :size="15" aria-hidden="true" />
          <span class="font-num">{{ mode === 'list' ? `Danh sách (${candidates.length})` : 'Bản đồ gần bạn' }}</span>
        </button>
      </div>
      <p
        v-if="nearbyMapFailed && !isVisit"
        data-testid="nearby-map-unavailable"
        class="rounded-xl bg-ink-50/80 border border-ink-200/80 px-3 py-2.5 text-xs sm:text-sm text-ink-600 text-pretty"
      >
        Chưa hiển thị được bản đồ. Bạn vẫn chọn được thợ ở danh sách bên dưới.
      </p>

      <NearbyTechniciansMap
        v-if="showMapToggle && viewMode === 'map'"
        :candidates="candidates"
        :customer-location="customerLocation"
        :selected-ids="selectedIds"
        @pick="toggleSelect"
        @open-details="openProfileModal"
        @failed="onNearbyMapFailed"
      />

      <!-- Candidate Cards (Compact height, direct profile trigger on name/avatar) -->
      <template v-if="viewMode === 'list' || !showMapToggle">
      <div
        v-for="tech in sortedCandidates"
        :key="tech.id"
        role="button"
        tabindex="0"
        :aria-pressed="selectedIds.includes(tech.id)"
        class="group relative p-3.5 sm:p-4 rounded-2xl border bg-white flex flex-col gap-2.5 transition-[border-color,background-color,box-shadow,transform] duration-150 motion-reduce:transition-none cursor-pointer select-none active:scale-[0.99]"
        :class="selectedIds.includes(tech.id)
          ? 'border-brand-600 bg-brand-50/20 ring-2 ring-brand-500/20 shadow-xs'
          : 'border-ink-200/90 hover:border-brand-300 hover:shadow-2xs'"
        @click="toggleSelect(tech.id)"
        @keydown.enter.prevent="toggleSelect(tech.id)"
        @keydown.space.prevent="toggleSelect(tech.id)"
      >
        <!-- Top Row: Checkbox, Profile Trigger (Avatar + Name), and Selection Pill -->
        <div class="flex items-center justify-between gap-3 min-w-0">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <!-- Native Checkbox for accessibility and unit test contracts -->
            <div class="shrink-0" @click.stop>
              <input
                type="checkbox"
                :checked="selectedIds.includes(tech.id)"
                :aria-label="`Chọn ${tech.fullName}`"
                data-testid="select-technician-btn"
                class="w-5 h-5 rounded-md border-ink-300 text-brand-600 focus:ring-brand-500 cursor-pointer transition-colors"
                @change="handleCheckboxChange($event, tech.id)"
              />
            </div>

            <!-- Profile Trigger: Click Avatar or Name to open Profile Modal -->
            <button
              type="button"
              data-testid="view-profile-btn"
              class="group/profile text-left flex items-center gap-3 min-w-0 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 rounded-xl"
              title="Nhấn để xem hồ sơ kỹ thuật viên"
              :aria-label="`Xem hồ sơ kỹ thuật viên ${tech.fullName}`"
              @click.stop="openProfileModal(tech)"
            >
              <!-- Avatar with Online Dot and Selection Priority Badge -->
              <div class="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-brand-100/70 to-brand-50 text-brand-700 border border-brand-200/70 flex items-center justify-center font-bold text-base shrink-0 relative shadow-2xs group-hover/profile:border-brand-400 group-hover/profile:scale-105 motion-reduce:group-hover/profile:scale-100 transition-[border-color,transform] duration-150">
                <img
                  v-if="tech.avatarUrl"
                  :src="tech.avatarUrl"
                  :alt="tech.fullName"
                  class="w-full h-full object-cover rounded-xl"
                />
                <span v-else>{{ tech.fullName.charAt(0) }}</span>
                <Transition name="fh-pop">
                  <span
                    v-if="selectedIds.includes(tech.id)"
                    class="absolute -top-1.5 -right-1.5 w-5 h-5 bg-brand-600 text-white text-[11px] font-bold font-num rounded-full flex items-center justify-center border-2 border-white shadow-xs"
                  >
                    #{{ selectedIds.indexOf(tech.id) + 1 }}
                  </span>
                </Transition>
                <span
                  v-if="tech.isAvailable !== false"
                  class="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-success-500 border-2 border-white shadow-2xs"
                  title="Đang sẵn sàng nhận đơn"
                />
              </div>

              <!-- Name & Ratings -->
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h3 class="font-bold text-sm sm:text-base text-ink-900 group-hover/profile:text-brand-700 group-hover/profile:underline transition-colors truncate">
                    {{ tech.fullName }}
                  </h3>
                  <Eye :size="13" class="text-ink-400 group-hover/profile:text-brand-600 shrink-0 opacity-60 group-hover/profile:opacity-100 transition-opacity" />
                  <FhStatusPill status="COMPLETED" label="Đã xác thực" />
                </div>

                <!-- Rating & Distance line -->
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-600 mt-0.5">
                  <span class="flex items-center gap-1 whitespace-nowrap font-num font-medium text-ink-900">
                    <template v-if="hasRating(tech.averageRating, tech.ratingCount, tech.initialRating)">
                      <Star :size="12" class="text-warning-500 fill-warning-400 shrink-0" />
                      <span class="font-bold">{{ ratingLabel(tech.averageRating, tech.ratingCount, tech.initialRating) }}</span>
                      <span class="text-ink-400 font-normal">({{ tech.ratingCount }})</span>
                    </template>
                    <template v-else>
                      <span class="text-ink-400 font-normal">Chưa có đánh giá</span>
                    </template>
                  </span>

                  <span v-if="tech.initialRating === 5" class="text-xs text-ink-600">Thợ mới · Điểm khởi tạo</span>
                  <template v-if="tech.distanceKm != null">
                    <span class="text-ink-300" aria-hidden="true">·</span>
                    <span class="flex items-center gap-1 whitespace-nowrap font-num text-ink-600">
                      <MapPin :size="11" class="text-ink-400 shrink-0" />
                      <span>Cách {{ tech.distanceKm }} km</span>
                    </span>
                  </template>
                  <template v-if="!isVisit && etaLabel(tech)">
                    <span class="text-ink-300" aria-hidden="true">·</span>
                    <span class="flex items-center gap-1 whitespace-nowrap font-num font-semibold text-brand-700" data-testid="candidate-eta">
                      <Clock :size="11" class="shrink-0" aria-hidden="true" />
                      <span>{{ etaLabel(tech) }}</span>
                    </span>
                  </template>
                </div>
              </div>
            </button>
          </div>

          <!-- Selection Badge / Indicator (Right Side) -->
          <div class="shrink-0 pointer-events-none">
            <span
              v-if="selectedIds.includes(tech.id)"
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold font-num shadow-2xs transition-[background-color,color] duration-150"
              :class="selectedIds.indexOf(tech.id) === 0 ? 'bg-brand-600 text-white' : 'bg-brand-100 text-brand-800 border border-brand-200'"
            >
              <Check :size="13" class="stroke-[3]" />
              <span>#{{ selectedIds.indexOf(tech.id) + 1 }} {{ selectedIds.indexOf(tech.id) === 0 ? 'Ưu tiên chính' : 'Dự phòng' }}</span>
            </span>
            <span
              v-else
              class="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-ink-500 bg-ink-100/70 group-hover:bg-brand-50 group-hover:text-brand-700 transition-colors"
            >
              <Plus :size="12" /> Chọn thợ
            </span>
          </div>
        </div>

        <!-- Trust Highlights Row (Aligned neatly with content) -->
        <div class="flex flex-wrap items-center gap-1.5 pl-8 sm:pl-16 text-[11px] sm:text-xs">
          <span v-if="tech.reliabilityScore != null" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-50 text-ink-700 border border-ink-100 font-medium">
            <span class="w-1.5 h-1.5 rounded-full bg-success-500"></span>
            Độ tin cậy <span class="font-num font-bold text-ink-900">{{ tech.reliabilityScore }}%</span>
          </span>
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-50 text-ink-700 border border-ink-100 font-medium">
            <Briefcase :size="11" class="text-ink-400 shrink-0" />
            <span>{{ tech.yearsExperience }} năm kinh nghiệm</span>
          </span>
          <span v-if="tech.typicalWarrantyDays" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-success-50 text-success-800 border border-success-200/70 font-medium">
            <ShieldCheck :size="11" class="text-success-600 shrink-0" />
            <span>Bảo hành {{ tech.typicalWarrantyDays }} ngày</span>
          </span>
        </div>
      </div>
      </template>
    </div>

    <!-- Technician Profile Modal -->
    <Transition name="fh-modal">
      <TechnicianProfileModal
        v-if="isProfileModalOpen && selectedCandidateForModal"
        :is-open="isProfileModalOpen"
        :candidate="selectedCandidateForModal"
        :is-selected="selectedCandidateForModal ? selectedIds.includes(selectedCandidateForModal.id) : false"
        :priority-index="selectedCandidateForModal ? selectedIds.indexOf(selectedCandidateForModal.id) : -1"
        :can-select="pickerOpen && (selectedIds.length < 2 || (selectedCandidateForModal ? selectedIds.includes(selectedCandidateForModal.id) : false))"
        @close="closeProfileModal"
        @toggle-select="handleModalToggleSelect"
      />
    </Transition>

    <!-- Success Feedback Modal with Smooth Transitions -->
    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="inviteSent"
          class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/55 p-4 backdrop-blur-xs"
        >
          <div class="fh-modal-panel bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 text-center space-y-4 shadow-2xl">
            <div class="mx-auto max-w-[130px] flex items-center justify-center">
              <img
                :src="'/images/ui/booking-confirmed.png'"
                alt="Thành công"
                class="w-full h-auto max-h-32 object-contain drop-shadow-md select-none pointer-events-none"
                loading="lazy"
              />
            </div>
            <div class="space-y-1.5">
              <h3 class="text-xl font-bold text-ink-900 tracking-tight">Đã gửi lời mời thành công</h3>
              <p class="text-xs sm:text-sm text-ink-600 leading-relaxed text-pretty">
                {{ successMessage }}
              </p>
            </div>
            <FhButton
              data-testid="view-matching-booking"
              variant="primary"
              size="md"
              class="w-full justify-center shadow-xs"
              @click="leaveTo(backTarget)"
            >
              Xem trạng thái yêu cầu
            </FhButton>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Floating Sticky Action Bar -->
    <Transition name="fh-dock">
      <div
        v-if="showsActionBar"
        data-testid="candidates-action-bar"
        class="fixed bottom-[calc(4rem_+_env(safe-area-inset-bottom))] lg:bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-ink-200/80 py-3.5 shadow-(--shadow-e2)"
      >
        <div class="max-w-4xl mx-auto flex items-center justify-between gap-4 px-4 sm:px-6">
          <div class="flex items-center gap-3 min-w-0">
            <div class="flex items-center gap-1.5 shrink-0">
              <span
                class="w-3 h-3 rounded-full transition-[background-color,transform] duration-150 motion-reduce:transition-none"
                :class="selectedCount >= 1 ? 'bg-brand-600 ring-2 ring-brand-200 scale-110' : 'bg-ink-200'"
              ></span>
              <span
                class="w-3 h-3 rounded-full transition-[background-color,transform] duration-150 motion-reduce:transition-none"
                :class="selectedCount >= 2 ? 'bg-brand-600 ring-2 ring-brand-200 scale-110' : 'bg-ink-200'"
              ></span>
            </div>
            <div class="min-w-0">
              <div class="text-sm font-semibold text-ink-900 whitespace-nowrap">
                Đã chọn: <strong class="font-num text-brand-700 font-bold">{{ selectedCount }}</strong>/2
              </div>
              <div class="text-xs text-ink-500 truncate hidden sm:block">
                <template v-if="selectedCount === 0">Chọn ít nhất 1 thợ chính để gửi lời mời</template>
                <template v-else-if="selectedCount === 1">Thợ chính: <span class="font-medium text-ink-800">{{ selectedTechs[0]?.fullName }}</span> · Có thể chọn thêm 1 thợ dự phòng</template>
                <template v-else>Thợ #1: <span class="font-medium text-ink-800">{{ selectedTechs[0]?.fullName }}</span> · Thợ #2: <span class="font-medium text-ink-800">{{ selectedTechs[1]?.fullName }}</span></template>
              </div>
            </div>
          </div>

          <FhButton
            variant="primary"
            size="md"
            :disabled="selectedCount < 1"
            :loading="sending"
            class="px-6 shadow-xs shrink-0"
            @click="handleSendShortlist"
          >
            <Send :size="15" /> Gửi lời mời
          </FhButton>
        </div>
      </div>
    </Transition>
  </div>
</template>
