<script setup lang="ts">
// src/pages/customer/BookingDetailPage.vue
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Calendar as CalendarIcon, CheckCircle2, MapPin, MoreHorizontal } from 'lucide-vue-next';
import { BookingMediaViewer, FhBackLink, FhButton, FhConfirmDialog, FhMoney, FhSkeleton } from '../../components';
import { deviceFactsText, readableScope } from '../../components/booking/booking-price';
import BookingSessionPicker from '../../components/customer/BookingSessionPicker.vue';
import OrderComplaintPanel from '../../components/customer/OrderComplaintPanel.vue';
import PartySupportChat from '../../components/support/PartySupportChat.vue';
import { readSupportCaseIdQuery, useOrderSupportAnchor } from '../../composables/useOrderSupportAnchor';
import RebookDialog from '../../components/customer/RebookDialog.vue';
import CustomerCancelledRebookAction from '../../components/customer/CustomerCancelledRebookAction.vue';
import InvitedTechnicians from '../../components/customer/InvitedTechnicians.vue';
import GuaranteeStatusCard from '../../components/customer/GuaranteeStatusCard.vue';
import { bookingsApi, type BookingItem, type BookingMedia } from '../../api/bookings.api';
import { ordersApi } from '../../api/orders.api';
import { onBookingChange, whileOffline } from '../../services/live-updates';
import { userFacingError } from '../../utils/user-facing-error';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import { vnDateTimeString } from '../../utils/vn-time';
import { SLOT_SHORT, sessionDayLabel, sessionLabel, type BookingSlot, type SessionOption } from '../../utils/booking-session';

const route = useRoute();
const focusedSupportCaseId = computed(() => readSupportCaseIdQuery(route?.query?.supportCaseId));
const showRebook = ref(false);
// Set by "Đặt lại thợ" when the same technician was invited.
const rebookedNotice = computed(() => route.query?.rebooked === 'invited'
  ? 'Đã gửi lời mời cho thợ cũ cho buổi bạn chọn, đang chờ thợ xác nhận.' : '');
const router = useRouter();
let bookingId = String(route.params.id ?? '');
let detailGeneration = 0;

const loading = ref(true);
const loadError = ref('');
const saving = ref(false);
const saveError = ref('');
const booking = ref<BookingItem | null>(null);
// A support notification lands on "#order-support"; the card mounts only after the booking is read, so focus it then.
useOrderSupportAnchor(booking);
const bookingMedia = computed<BookingMedia[]>(() => {
  if (booking.value?.media?.length) return booking.value.media;
  return (booking.value?.mediaUrls ?? []).map((url, index) => ({
    id: `legacy-media-${index}`,
    url,
    isPrivate: false,
    legacyInsecure: true,
    mimeType: 'image/*',
    sizeBytes: null,
  }));
});
const checkingOrderLink = ref(false);
const orderLinkError = ref('');
const serviceOrderId = computed(() => booking.value?.serviceOrderId?.trim() ?? '');
const showExtensionModal = ref(false);
const extending = ref(false);
const extensionError = ref('');
const extensionNotice = ref('');
const extensionCompleted = ref(false);
let extensionRequestToken = 0;
let extendedPendingInvitationIds = new Set<string>();

const isFutureServerTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp > Date.now();
};

const livePendingInvitations = computed(() => {
  const invitations = booking.value?.invitations;
  if (!Array.isArray(invitations)) return [];
  return invitations.filter((invitation) => (
    String(invitation.status).toUpperCase() === 'PENDING'
      && isFutureServerTimestamp(invitation.expiresAt)
  ));
});

const currentInvitationExpiry = computed(() => livePendingInvitations.value
  .map((invitation) => invitation.expiresAt)
  .filter((expiresAt): expiresAt is string => typeof expiresAt === 'string')
  .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null);

const canExtendMatching = computed(() => !!booking.value
  && booking.value.status === 'MATCHING'
  && !serviceOrderId.value
  && isFutureServerTimestamp(booking.value.preferredEndAt)
  && livePendingInvitations.value.length > 0
  && !extensionCompleted.value);

const formatServerDate = (value: string | null | undefined) => value
  ? vnDateTimeString(value)
  : '';

const pendingInvitationIds = (nextBooking: BookingItem | null) => new Set(
  (nextBooking?.invitations ?? [])
    .filter((invitation) => String(invitation.status).toUpperCase() === 'PENDING')
    .map((invitation) => invitation.id),
);

const applyBookingState = (nextBooking: BookingItem) => {
  const seenPendingIds = pendingInvitationIds(nextBooking);
  const hasNewPendingInvitation = extensionCompleted.value
    && extendedPendingInvitationIds.size > 0
    && [...seenPendingIds].some((id) => !extendedPendingInvitationIds.has(id));
  if (hasNewPendingInvitation) {
    // A new invitation ID is the only safe client signal for a new shortlist round.
    // Losing or declining members from the extended group keeps the captured IDs.
    extendedPendingInvitationIds = new Set();
    extensionCompleted.value = false;
    extensionNotice.value = '';
    extensionError.value = '';
  }
  booking.value = nextBooking;
};

// Only owner-authorized Booking details can establish a match or linked ServiceOrder.
// Never poll indefinitely after navigation, race an edit/cancel, or overlap requests.
// PO 18/10/2026: the booking is read again when the server says it changed (an
// invitation accepted, declined or expired); it is polled only while the socket
// is down, and read once when it comes back.
let stopMatchingWatch: (() => void) | null = null;
let matchingRequestInFlight = false;
/** A change arrived while the page could not read it (a read in flight, a dialog open): read once it can. */
let matchingRecheck = false;
let matchingPollGeneration = 0;
const invalidateMatchingPoll = () => { matchingPollGeneration += 1; };
let detailMounted = true;
const waitingForMatch = () => !!booking.value && !serviceOrderId.value &&
  ['MATCHING', 'MATCHED'].includes(booking.value.status);
const stopMatchingPoll = () => {
  stopMatchingWatch?.();
  stopMatchingWatch = null;
};
const matchingBlocked = () => loading.value || saving.value || cancelling.value ||
  checkingOrderLink.value || showCancelModal.value || showExtensionModal.value || extending.value;
const checkMatching = async () => {
  if (!detailMounted || !waitingForMatch()) { stopMatchingPoll(); return; }
  // An event is sent once (PO 18/10/2026): a change that cannot be read now is read as soon as the page is free.
  if (matchingRequestInFlight || matchingBlocked()) { matchingRecheck = true; return; }
  matchingRecheck = false;
  matchingRequestInFlight = true;
  const polledBookingId = bookingId;
  const pollGeneration = matchingPollGeneration;
  try {
    const latest = await bookingsApi.getBooking(polledBookingId);
    if (detailMounted && polledBookingId === bookingId && pollGeneration === matchingPollGeneration &&
        !saving.value && !cancelling.value && !showCancelModal.value && !checkingOrderLink.value &&
        !showExtensionModal.value && !extending.value) {
      applyBookingState(latest);
      if (!waitingForMatch()) stopMatchingPoll();
    } else if (detailMounted && polledBookingId === bookingId && pollGeneration === matchingPollGeneration) {
      // A dialog opened while reading: what was read is set aside and read again when it closes.
      // (A newer flow, such as an extension, superseded this read: that flow owns the state, nothing to redo.)
      matchingRecheck = true;
    }
  } catch {
    // A failed read cannot be treated as accepted, expired, or cancelled; the next change reads again.
  } finally {
    matchingRequestInFlight = false;
  }
  if (matchingRecheck && !matchingBlocked()) void checkMatching();
};
const startMatchingPoll = () => {
  if (stopMatchingWatch || !waitingForMatch()) return;
  const stopLive = onBookingChange(bookingId, () => void checkMatching());
  const stopOffline = whileOffline(() => void checkMatching(), 10000);
  stopMatchingWatch = () => {
    stopLive();
    stopOffline();
  };
};
onUnmounted(() => {
  detailMounted = false;
  detailGeneration += 1;
  extensionRequestToken += 1;
  invalidateMatchingPoll();
  stopMatchingPoll();
});
const canCancelBooking = computed(() => !!booking.value && !serviceOrderId.value &&
  ['SUBMITTED', 'MATCHING', 'CLOSED'].includes(booking.value.status));
const showCancelModal = ref(false);
const cancelReason = ref('');
const cancelError = ref('');
const cancelNotice = ref('');
const cancelling = ref(false);
// Declared after every flag it reads (a watch reads them at once).
watch(matchingBlocked, (blocked) => {
  if (!blocked && matchingRecheck && stopMatchingWatch) void checkMatching();
});

const openBookingCancel = () => {
  if (!canCancelBooking.value || saving.value || cancelling.value || loading.value || checkingOrderLink.value || showExtensionModal.value || extending.value) return;
  cancelReason.value = '';
  cancelError.value = '';
  showCancelModal.value = true;
};
const closeBookingCancel = () => {
  if (cancelling.value) return;
  showCancelModal.value = false;
  cancelReason.value = '';
  cancelError.value = '';
};
const finishBookingCancel = () => {
  showCancelModal.value = false;
  cancelReason.value = '';
  cancelError.value = '';
};
const confirmBookingCancel = async () => {
  if (!showCancelModal.value || !canCancelBooking.value || cancelling.value || saving.value || checkingOrderLink.value || showExtensionModal.value || extending.value) return;
  const reason = cancelReason.value.trim();
  if (!reason || reason.length > 2000) {
    cancelError.value = 'Vui lòng nhập lý do huỷ từ 1 đến 2000 ký tự.';
    return;
  }
  cancelling.value = true;
  cancelError.value = '';
  cancelNotice.value = '';
  try {
    const result = await bookingsApi.cancelBooking(bookingId, reason);
    if (result.status !== 'CANCELLED') throw new Error('Unexpected cancellation state');
    applyBookingState(result);
    stopMatchingPoll();
    finishBookingCancel();
    toast.success('Yêu cầu đã được huỷ.');
  } catch {
    // Network failure or an Accept race: never assume the cancellation succeeded.
    // Re-read the owner-checked Booking before offering any retry or an SO link.
    try {
      const fresh = await bookingsApi.getBooking(bookingId);
      applyBookingState(fresh);
      if (fresh.status === 'CANCELLED') {
        finishBookingCancel();
        toast.success('Yêu cầu đã được huỷ theo trạng thái mới nhất.');
        return;
      }
      if (!canCancelBooking.value) {
        finishBookingCancel();
        cancelNotice.value = serviceOrderId.value
          ? 'Kỹ thuật viên đã nhận đơn. Hãy mở đơn dịch vụ để xem hoặc yêu cầu huỷ theo quy trình tương ứng.'
          : 'Trạng thái yêu cầu đã thay đổi. Vui lòng kiểm tra lại trước khi thao tác.';
        return;
      }
    } catch {
      // No verified new state; retain the modal and show a safe retry message.
    }
    cancelError.value = 'Chưa xác nhận được việc huỷ. Vui lòng kiểm tra kết nối và thử lại.';
  } finally {
    cancelling.value = false;
  }
};

const openServiceOrder = () => {
  if (!serviceOrderId.value) return;
  router.push({ name: 'customer-order-detail', params: { id: serviceOrderId.value } });
};

// Refresh the authoritative Booking detail; do not search paged order lists or guess an order ID.
const refreshOrderLink = async () => {
  if (checkingOrderLink.value || loading.value || saving.value || cancelling.value || showCancelModal.value || showExtensionModal.value || extending.value) return;
  checkingOrderLink.value = true;
  orderLinkError.value = '';
  const requestedBookingId = bookingId;
  try {
    const latest = await bookingsApi.getBooking(requestedBookingId);
    if (detailMounted && requestedBookingId === bookingId) {
      applyBookingState(latest);
      if (!waitingForMatch()) stopMatchingPoll();
    }
  } catch {
    orderLinkError.value = 'Không thể kiểm tra liên kết đơn dịch vụ. Vui lòng thử lại.';
  } finally {
    checkingOrderLink.value = false;
  }
};

const description = ref('');

/** Description and the whole booking stay editable until a technician accepts. */
const editable = computed(() => !!booking.value && !serviceOrderId.value &&
  ['SUBMITTED', 'MATCHING'].includes(booking.value.status));

// Rescheduling (PO 08/10/2026): by session, also once a technician holds the
// order and has not set out yet; then only sessions that technician is free for.
const orderStatus = ref('');
const canReschedule = computed(() => !!booking.value && (editable.value ||
  (booking.value.status === 'MATCHED' && !!serviceOrderId.value && orderStatus.value === 'ACCEPTED')));
const sessions = ref<SessionOption[]>([]);
const sessionsLoading = ref(false);
const sessionsError = ref('');
const selectedSession = ref<{ date: string; slot: BookingSlot } | null>(null);
const scheduleNotice = ref('');
// The sessions are checked against the technician only when the customer asks to move.
const showReschedule = ref(false);
// What was asked for, as the server froze it (PO 20/10/2026): the device, the labour
// price and the customer's own words stay readable on every status, cancelled too.
const requestDevice = computed(() => {
  const value = booking.value;
  if (!value) return null;
  const facts = deviceFactsText(value.deviceAttributesSnapshot);
  if (facts) return facts;
  const scope = value.catalogV2PricingSnapshot?.selectedVariant?.scopeVi;
  return scope ? readableScope(scope) : null;
});

type RequestPrice = { kind: 'firm'; amount: number } | { kind: 'range'; min: number; max: number } | { kind: 'survey' };
const positiveAmount = (value: unknown): number | null => {
  const amount = typeof value === 'string' ? Number(value) : value;
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null;
};
const requestPrice = computed<RequestPrice | null>(() => {
  const value = booking.value;
  if (!value) return null;
  const snapshot = value.catalogV2PricingSnapshot;
  const tier = positiveAmount(snapshot?.selectedVariant?.laborPriceVnd);
  if (tier !== null) return { kind: 'firm', amount: tier };
  const min = positiveAmount(snapshot?.priceRange?.minLaborVnd);
  const max = positiveAmount(snapshot?.priceRange?.maxLaborVnd);
  if (min !== null && max !== null) return min < max ? { kind: 'range', min, max } : { kind: 'firm', amount: min };
  const unit = positiveAmount(value.fixedUnitPriceSnapshot);
  if (value.pricingModeSnapshot === 'fixed_price' && unit !== null) return { kind: 'firm', amount: unit * Math.max(1, value.quantity ?? 1) };
  if (value.pricingModeSnapshot || snapshot) return { kind: 'survey' };
  return null;
});

const currentSchedule = computed(() => booking.value
  ? sessionLabel({ bookingMode: booking.value.bookingMode, slot: booking.value.slot, start: booking.value.preferredAt })
  : '');

/** One move of the arrival session per booking (PO 21/10/2026); the server refuses a second. */
const rescheduleUsed = computed(() => (booking.value?.rescheduleCount ?? 0) >= 1);

const loadSessions = async () => {
  if (!canReschedule.value || rescheduleUsed.value) return;
  sessionsLoading.value = true;
  sessionsError.value = '';
  try {
    sessions.value = (await bookingsApi.availableSessions(bookingId)).sessions;
  } catch (err) {
    sessionsError.value = userFacingError(err, 'Chưa tải được các buổi còn trống.');
  } finally {
    sessionsLoading.value = false;
  }
};

// Keeps the last known status while it is read again, so the page does not flicker to "cannot reschedule".
const loadOrderStatus = async () => {
  if (!serviceOrderId.value) {
    orderStatus.value = '';
    return;
  }
  try {
    orderStatus.value = String((await ordersApi.getOrder(serviceOrderId.value)).status).toUpperCase();
  } catch {
    orderStatus.value = '';
  }
};

const openReschedule = () => {
  if (rescheduleUsed.value) return;
  showReschedule.value = true;
  void loadSessions();
};

const needsShortlist = (item: BookingItem) => !item.serviceOrderId?.trim()
  && ['SUBMITTED', 'CLOSED'].includes(item.status)
  && isFutureServerTimestamp(item.preferredEndAt)
  && Number.isFinite(Date.parse(item.preferredAt))
  && Date.parse(item.preferredAt) < Date.parse(item.preferredEndAt)
  && !(item.invitations ?? []).some(invitation =>
    ['PENDING', 'STANDBY'].includes(String(invitation.status).toUpperCase()));
const canChooseTechnicians = computed(() => !!booking.value && needsShortlist(booking.value));
const chooseTechnicians = () => {
  if (!booking.value || !needsShortlist(booking.value) || loading.value || saving.value ||
      cancelling.value || checkingOrderLink.value || showCancelModal.value || showExtensionModal.value || extending.value) return;
  router.push(`/app/bookings/${bookingId}/candidates`);
};

/** Only the description changed: the booking's own window goes back as it is, so nothing is moved. Null when it has none. */
const ownWindow = (item: BookingItem): { preferredStartAt: string; preferredEndAt: string } | null =>
  (item.preferredAt && item.preferredEndAt ? { preferredStartAt: item.preferredAt, preferredEndAt: item.preferredEndAt } : null);

// Rare and destructive actions sit in the "⋯" menu (PO 10/10/2026).
const moreOpen = ref(false);

const statusLabel = (status?: string) => {
  switch (status) {
    case 'SUBMITTED': return 'Đang tìm thợ phù hợp';
    case 'MATCHING': return 'Đang chờ thợ xác nhận';
    case 'MATCHED': return 'Đã có thợ nhận đơn';
    case 'CANCELLED': return 'Đã huỷ';
    case 'CLOSED': return 'Thợ đã từ chối / hết hạn';
    default: return 'Trạng thái chưa xác định';
  }
};

const applyBookingDetail = (nextBooking: BookingItem) => {
  applyBookingState(nextBooking);
  startMatchingPoll();
  description.value = nextBooking.description;
  selectedSession.value = null;
  sessions.value = [];
  showReschedule.value = false;
  void loadOrderStatus();
};

const loadBooking = async (requestedBookingId = bookingId) => {
  const generation = ++detailGeneration;
  loading.value = true;
  loadError.value = '';
  try {
    const nextBooking = await bookingsApi.getBooking(requestedBookingId);
    if (!detailMounted || generation !== detailGeneration || requestedBookingId !== bookingId) return;
    // One device of a visit is followed on the visit page, where it is matched, moved and cancelled (PO 21/10/2026).
    if (nextBooking.visitGroupId) {
      void router.replace(`/app/visits/${nextBooking.visitGroupId}`);
      return;
    }
    applyBookingDetail(nextBooking);
  } catch {
    if (detailMounted && generation === detailGeneration && requestedBookingId === bookingId) {
      loadError.value = 'Không thể tải thông tin đơn. Vui lòng thử lại.';
    }
  } finally {
    if (detailMounted && generation === detailGeneration && requestedBookingId === bookingId) loading.value = false;
  }
};

onMounted(loadBooking);

watch(() => String(route.params.id ?? ''), (nextBookingId, previousBookingId) => {
  if (!nextBookingId || nextBookingId === previousBookingId) return;
  bookingId = nextBookingId;
  detailGeneration += 1;
  extensionRequestToken += 1;
  invalidateMatchingPoll();
  showExtensionModal.value = false;
  extending.value = false;
  extensionError.value = '';
  extensionNotice.value = '';
  extensionCompleted.value = false;
  extendedPendingInvitationIds = new Set();
  booking.value = null;
  stopMatchingPoll();
  void loadBooking(nextBookingId);
});

const handleSave = async () => {
  if (!booking.value || !canReschedule.value || loading.value || checkingOrderLink.value || saving.value || cancelling.value || showCancelModal.value || showExtensionModal.value || extending.value) return;
  saveError.value = '';
  scheduleNotice.value = '';
  const preAccept = editable.value;
  const chosen = selectedSession.value;
  const kept = chosen ? null : ownWindow(booking.value);
  if (!chosen && (!kept || Date.parse(kept.preferredStartAt) <= Date.now())) {
    saveError.value = kept ? 'Đã đến giờ hẹn nên không sửa mô tả được nữa. Bạn vẫn có thể nói thêm với kỹ thuật viên khi họ nhận đơn.' : 'Vui lòng chọn ngày và buổi (sáng, chiều hoặc tối).';
    return;
  }
  saving.value = true;
  try {
    const updated = await bookingsApi.updateBooking(bookingId, {
      ...(preAccept ? { description: description.value } : {}),
      ...(chosen ?? kept!),
    });
    if (preAccept && updated.id === bookingId && updated.status === 'SUBMITTED' && needsShortlist(updated)) {
      // The Backend cancelled the old round; the customer must explicitly choose a new shortlist.
      router.push(`/app/bookings/${bookingId}/candidates`);
    } else if (preAccept) {
      router.push('/app/orders');
    } else if (chosen) {
      // The technician keeps the order; only the session moved.
      await loadBooking();
      scheduleNotice.value = `Đã đổi lịch sang ${sessionDayLabel(chosen.date)}, ${SLOT_SHORT[chosen.slot]}. Kỹ thuật viên đã được báo.`;
    }
  } catch (err) {
    saveError.value = userFacingError(err, 'Không thể lưu thay đổi. Vui lòng thử lại.');
    if (!preAccept) void loadSessions();
  } finally {
    saving.value = false;
  }
};

const openMatchingExtension = () => {
  if (!canExtendMatching.value || extending.value || saving.value || cancelling.value || checkingOrderLink.value || showCancelModal.value) return;
  invalidateMatchingPoll();
  extensionError.value = '';
  extensionNotice.value = '';
  showExtensionModal.value = true;
};

const closeMatchingExtension = () => {
  if (extending.value) return;
  showExtensionModal.value = false;
};

const extensionHttpStatus = (reason: unknown): number | null => {
  if (!reason || typeof reason !== 'object') return null;
  const response = (reason as { response?: { status?: unknown } }).response;
  return typeof response?.status === 'number' ? response.status : null;
};

const reconcileAfterExtension = async (requestedBookingId: string, token: number): Promise<boolean> => {
  try {
    const fresh = await bookingsApi.getBooking(requestedBookingId);
    if (!detailMounted || token !== extensionRequestToken || requestedBookingId !== bookingId) return false;
    applyBookingState(fresh);
    if (!waitingForMatch()) stopMatchingPoll();
    else startMatchingPoll();
    return true;
  } catch {
    return false;
  }
};

const confirmMatchingExtension = async () => {
  if (!showExtensionModal.value || !canExtendMatching.value || extending.value || saving.value || cancelling.value || checkingOrderLink.value) return;
  const requestedBookingId = bookingId;
  invalidateMatchingPoll();
  const token = ++extensionRequestToken;
  extending.value = true;
  extensionError.value = '';
  extensionNotice.value = '';
  try {
    const result = await bookingsApi.extendMatching(requestedBookingId);
    if (!detailMounted || token !== extensionRequestToken || requestedBookingId !== bookingId) return;

    extendedPendingInvitationIds = pendingInvitationIds(booking.value);
    extensionCompleted.value = true;
    showExtensionModal.value = false;
    extensionNotice.value = `Đã gia hạn thời gian chờ thợ cho ${result.extendedInvitationCount} lời mời đang chờ đến ${formatServerDate(result.expiresAt)}.`;

    try {
      const fresh = await bookingsApi.getBooking(requestedBookingId);
      if (!detailMounted || token !== extensionRequestToken || requestedBookingId !== bookingId) return;
      applyBookingState(fresh);
      if (!waitingForMatch()) stopMatchingPoll();
      else startMatchingPoll();
    } catch {
      if (detailMounted && token === extensionRequestToken && requestedBookingId === bookingId) {
        extensionError.value = 'Đã xác nhận gia hạn theo phản hồi của hệ thống, nhưng chưa tải lại được trạng thái yêu cầu.';
      }
    }
  } catch (reason) {
    if (!detailMounted || token !== extensionRequestToken || requestedBookingId !== bookingId) return;
    const status = extensionHttpStatus(reason);
    const reconciled = await reconcileAfterExtension(requestedBookingId, token);
    if (!detailMounted || token !== extensionRequestToken || requestedBookingId !== bookingId) return;
    if (reconciled && !canExtendMatching.value) showExtensionModal.value = false;
    extensionCompleted.value = false;
    if (status === 401) {
      extensionError.value = reconciled
        ? 'Phiên đăng nhập không còn hợp lệ. Trạng thái yêu cầu đã được cập nhật; vui lòng đăng nhập lại.'
        : 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại rồi kiểm tra lại yêu cầu.';
    } else if (status === 403) {
      extensionError.value = reconciled
        ? 'Bạn không có quyền gia hạn yêu cầu này. Trạng thái mới nhất đã được tải lại.'
        : 'Bạn không có quyền gia hạn yêu cầu này.';
    } else if ((status === 409 || status === 410) && booking.value?.serviceOrderId) {
      extensionError.value = 'Trạng thái ghép thợ đã thay đổi vì kỹ thuật viên đã nhận đơn. Lượt gia hạn không được thực hiện.';
    } else if (status === 409 || status === 410) {
      extensionError.value = 'Lượt gia hạn không còn khả dụng. Trạng thái yêu cầu đã được tải lại.';
    } else {
      extensionError.value = reconciled
        ? 'Chưa thể xác nhận gia hạn. Trạng thái yêu cầu đã được tải lại; chưa ghi nhận thành công.'
        : 'Chưa thể xác nhận gia hạn do lỗi kết nối. Vui lòng thử lại; chưa ghi nhận thành công.';
    }
  } finally {
    if (detailMounted && token === extensionRequestToken && requestedBookingId === bookingId) extending.value = false;
  }
};
</script>

<template>
  <div class="w-full mx-auto space-y-6 pb-16">
    <!-- Top Bar: Back & Actions menu -->
    <div
      class="flex items-center justify-between gap-3 relative"
      :class="moreOpen ? 'z-40' : 'z-10'"
    >
      <FhBackLink label="Đơn của tôi" @click="router.push('/app/orders')" />

      <div v-if="booking && canCancelBooking" class="relative">
        <button
          type="button"
          class="w-9 h-9 rounded-xl bg-white border border-ink-200 text-ink-600 hover:bg-ink-50 hover:text-ink-900 transition-colors flex items-center justify-center shadow-2xs"
          aria-label="Thao tác khác"
          :aria-expanded="moreOpen"
          data-testid="booking-more"
          @click="moreOpen = !moreOpen"
        >
          <MoreHorizontal :size="18" />
        </button>
        <div v-if="moreOpen" class="fixed inset-0 z-40" @click="moreOpen = false" />
        <Transition
          enter-active-class="transition ease-out duration-150 motion-reduce:transition-none"
          enter-from-class="opacity-0 scale-95 -translate-y-1"
          enter-to-class="opacity-100 scale-100 translate-y-0"
          leave-active-class="transition ease-in duration-100 motion-reduce:transition-none"
          leave-from-class="opacity-100 scale-100 translate-y-0"
          leave-to-class="opacity-0 scale-95 -translate-y-1"
        >
          <div
            v-show="moreOpen"
            role="menu"
            class="absolute right-0 mt-2 w-60 origin-top-right bg-white rounded-2xl border border-ink-200 shadow-(--shadow-e3) py-1.5 z-50 text-sm"
            @keydown.esc="moreOpen = false"
          >
            <button
              data-testid="booking-start-cancel"
              type="button"
              role="menuitem"
              class="w-full text-left px-4 py-2.5 text-danger-600 hover:bg-danger-50 whitespace-nowrap disabled:opacity-50 transition-colors font-medium cursor-pointer"
              :disabled="saving || checkingOrderLink || cancelling || showExtensionModal || extending"
              @click="moreOpen = false; openBookingCancel()"
            >
              Huỷ yêu cầu đặt lịch
            </button>
          </div>
        </Transition>
      </div>
    </div>

    <!-- Loading State Skeleton -->
    <section v-if="loading" class="bg-white rounded-2xl border border-ink-200/85 p-5 sm:p-6 space-y-5 shadow-2xs animate-slide-up-delay-1" aria-busy="true" aria-label="Đang tải yêu cầu">
      <div class="flex justify-between items-center">
        <FhSkeleton width="55%" height="28px" />
        <FhSkeleton width="100px" height="24px" rounded="full" />
      </div>
      <FhSkeleton width="40%" height="18px" />
      <div class="space-y-3 pt-2">
        <FhSkeleton height="16px" :count="3" />
      </div>
    </section>

    <!-- Load Error State -->
    <div
      v-else-if="loadError"
      class="bg-white rounded-2xl border border-ink-200/85 p-8 flex flex-col items-center text-center gap-3 shadow-2xs animate-slide-up-delay-1"
      role="alert"
    >
      <div class="w-12 h-12 rounded-full bg-danger-50 text-danger-600 flex items-center justify-center">
        <MoreHorizontal :size="20" />
      </div>
      <p class="text-sm font-medium text-ink-700 max-w-sm">{{ loadError }}</p>
      <FhButton variant="secondary" size="sm" @click="() => loadBooking()">Thử lại</FhButton>
    </div>

    <!-- Authoritative Booking Detail Card -->
    <template v-else-if="booking">
      <section class="overflow-hidden bg-white rounded-2xl border border-ink-200/85 shadow-2xs animate-slide-up-delay-1">
        <!-- Bounded Top Header Strip: Service Artwork + Title + Ambient Illustration -->
        <div class="relative overflow-hidden border-b border-ink-100/80 bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-4 sm:px-6 sm:py-5">
          <div
            class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-32 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
            aria-hidden="true"
          >
            <img
              :src="'/images/ui/booking-single-schedule.png'"
              alt=""
              data-testid="booking-detail-ambient-artwork"
              class="h-20 w-20 sm:h-24 sm:w-24 object-contain object-center p-1.5"
              loading="lazy"
            />
          </div>
          <div class="relative z-10 flex flex-wrap items-start justify-between gap-3 pr-20 sm:pr-32">
            <div class="flex items-start gap-3.5 min-w-0 flex-1">
              <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-brand-50/70 border border-brand-100/80 flex items-center justify-center shrink-0 p-1.5 overflow-hidden">
                <img
                  :src="getServiceArtworkUrl({ name: booking.serviceName })"
                  :alt="booking.serviceName || 'Dịch vụ sửa chữa'"
                  data-testid="booking-detail-service-artwork"
                  class="w-full h-full object-contain select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <div class="min-w-0 flex-1 space-y-1.5">
                <h1 class="text-xl sm:text-2xl font-bold text-ink-900 tracking-tight text-balance min-w-0">
                  {{ booking.serviceName }}
                </h1>
                <span
                  class="inline-flex items-center h-7 px-3 rounded-full text-xs font-semibold whitespace-nowrap"
                  :class="booking.status === 'CANCELLED'
                    ? 'bg-ink-100 text-ink-600'
                    : booking.status === 'MATCHED'
                      ? 'bg-success-50 text-success-700'
                      : 'bg-warning-50 text-warning-800'"
                >
                  {{ statusLabel(booking.status) }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="p-5 sm:p-6 space-y-5 bg-white">
        <!-- Unified Booking Key Info & Request Summary -->
        <div class="rounded-xl bg-ink-50/80 p-4 space-y-3 text-sm">
          <div class="flex items-start gap-2.5">
            <CalendarIcon :size="16" class="shrink-0 mt-0.5 text-ink-400" />
            <div class="min-w-0 flex-1">
              <span class="text-xs text-ink-500">Lịch hẹn</span>
              <p class="font-semibold text-ink-900 mt-0.5" data-testid="booking-current-session">
                {{ currentSchedule }}
              </p>
            </div>
          </div>

          <div class="flex items-start gap-2.5 pt-2.5 border-t border-ink-200/60">
            <MapPin :size="16" class="shrink-0 mt-0.5 text-ink-400" />
            <div class="min-w-0 flex-1">
              <span class="text-xs text-ink-500">Địa chỉ phục vụ</span>
              <p class="text-ink-800 text-pretty mt-0.5 font-medium">
                {{ booking.addressSummary }}
              </p>
            </div>
          </div>

          <dl
            v-if="requestDevice || requestPrice"
            class="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 pt-2.5 border-t border-ink-200/60 text-sm"
            data-testid="booking-request-summary"
          >
            <template v-if="requestDevice">
              <dt class="text-ink-500">Thiết bị</dt>
              <dd class="font-medium text-ink-900" data-testid="booking-request-device">{{ requestDevice }}</dd>
            </template>
            <template v-if="requestPrice">
              <dt class="text-ink-500">Tiền công</dt>
              <dd class="text-ink-900" data-testid="booking-request-price">
                <span v-if="requestPrice.kind === 'firm'" class="font-semibold font-num"><FhMoney :amount="requestPrice.amount" /></span>
                <span v-else-if="requestPrice.kind === 'range'" class="font-semibold font-num"><FhMoney :amount="requestPrice.min" /> – <FhMoney :amount="requestPrice.max" /></span>
                <span v-else>Thợ báo giá tại nhà</span>
                <span class="block text-xs text-ink-500">{{ requestPrice.kind === 'firm' ? 'Chưa gồm linh kiện, vật tư' : 'Thợ báo giá để bạn duyệt trước khi sửa' }}</span>
              </dd>
            </template>
          </dl>
        </div>

        <!-- Customer note if present -->
        <div v-if="booking.customerNote" class="rounded-xl border border-warning-200/80 bg-warning-50/70 px-3.5 py-2.5 text-xs sm:text-sm text-warning-900 text-pretty">
          Ghi chú cho thợ: {{ booking.customerNote }}
        </div>

        <!-- Status / Flow notices -->
        <div
          v-if="cancelNotice || extensionNotice || extensionError || scheduleNotice || rebookedNotice"
          class="space-y-2"
        >
          <p v-if="cancelNotice" data-testid="booking-cancel-notice" role="status" class="rounded-xl border border-warning-200 bg-warning-50 px-3.5 py-2.5 text-sm font-medium text-warning-900">
            {{ cancelNotice }}
          </p>
          <p v-if="extensionNotice" data-testid="matching-extension-notice" role="status" class="rounded-xl border border-success-200 bg-success-50 px-3.5 py-2.5 text-sm font-medium text-success-800">
            {{ extensionNotice }}
          </p>
          <p v-if="extensionError" data-testid="matching-extension-error" role="alert" class="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800">
            {{ extensionError }}
          </p>
          <p v-if="scheduleNotice" role="status" data-testid="booking-schedule-notice" class="rounded-xl border border-success-200 bg-success-50 px-3.5 py-2.5 text-sm font-medium text-success-800">
            {{ scheduleNotice }}
          </p>
          <p v-if="rebookedNotice" role="status" data-testid="booking-rebooked-notice" class="rounded-xl border border-success-200 bg-success-50 px-3.5 py-2.5 text-sm font-medium text-success-800">
            {{ rebookedNotice }}
          </p>
        </div>

        <InvitedTechnicians v-if="!serviceOrderId && ['SUBMITTED', 'MATCHING', 'CLOSED'].includes(booking.status)" :invitations="booking.invitations" />

        <!-- Primary Action Blocks -->
        <!-- Case 1: Service Order Created -->
        <div v-if="serviceOrderId" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-success-50/60 p-4 rounded-xl border border-success-200/80">
          <div>
            <p class="font-semibold text-ink-900 text-sm">Kỹ thuật viên đã nhận đơn!</p>
            <p class="text-xs sm:text-sm text-ink-600 mt-0.5">Đơn sửa chữa đã được khởi tạo, bạn có thể theo dõi tiến độ sửa ngay.</p>
          </div>
          <FhButton data-testid="booking-open-service-order" variant="primary" size="md" class="shrink-0" @click="openServiceOrder">
            Mở đơn sửa chữa
          </FhButton>
        </div>

        <!-- Case 2: Shortlist Needed -->
        <div v-else-if="canChooseTechnicians" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-warning-50/60 p-4 rounded-xl border border-warning-200/80">
          <p class="text-xs sm:text-sm text-ink-700 text-pretty min-w-0 flex-1 leading-relaxed">
            Chọn 2 kỹ thuật viên theo thứ tự ưu tiên để gửi lại lời mời cho buổi này.
          </p>
          <FhButton
            data-testid="booking-choose-technicians"
            variant="primary"
            size="md"
            class="shrink-0"
            :disabled="saving || cancelling || checkingOrderLink || showCancelModal || showExtensionModal || extending"
            @click="chooseTechnicians"
          >
            {{ booking.status === 'CLOSED' ? 'Chọn lại kỹ thuật viên' : 'Chọn kỹ thuật viên' }}
          </FhButton>
        </div>

        <!-- Case 3: Matching in progress (single unified panel, including extension option when eligible) -->
        <div v-else-if="['SUBMITTED', 'MATCHING', 'MATCHED'].includes(booking.status)" class="space-y-2.5">
          <div class="rounded-xl bg-ink-50/90 border border-ink-200/80 overflow-hidden">
            <div class="p-4 flex flex-col sm:flex-row items-center gap-4">
              <div class="w-14 h-14 sm:w-16 sm:h-16 shrink-0 flex items-center justify-center">
                <img
                  :src="'/images/ui/booking-technician-match.png'"
                  alt="Đang kết nối thợ"
                  class="w-full h-full object-contain select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <div class="flex-1 min-w-0 text-center sm:text-left space-y-1">
                <h4 class="text-sm sm:text-base font-semibold text-ink-900">
                  {{ booking.status === 'MATCHING' ? 'Đang chờ thợ xác nhận tiếp nhận đơn' : 'Đang kết nối kỹ thuật viên phù hợp' }}
                </h4>
                <p class="text-xs sm:text-sm text-ink-600 leading-relaxed">
                  FixHome sẽ cập nhật ngay khi kỹ thuật viên xác nhận và kích hoạt đơn sửa chữa tại đây.
                </p>
              </div>
              <button
                type="button"
                data-testid="booking-refresh-order-link"
                class="h-9 px-3.5 rounded-xl border border-ink-200 bg-white hover:bg-ink-50 text-xs sm:text-sm font-semibold text-brand-700 whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
                :disabled="checkingOrderLink || saving || cancelling || showExtensionModal || extending"
                @click="refreshOrderLink"
              >
                {{ checkingOrderLink ? 'Đang kiểm tra…' : 'Kiểm tra lại' }}
              </button>
            </div>
            <div v-if="canExtendMatching" data-testid="matching-extension-card" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-t border-ink-200/70 bg-white/60">
              <p class="text-xs sm:text-sm text-ink-700 text-pretty min-w-0 flex-1 leading-relaxed">
                Lời mời đang chờ hết hạn lúc <span class="font-num font-semibold text-ink-900 whitespace-nowrap">{{ formatServerDate(currentInvitationExpiry) }}</span>. Bạn có thể gia hạn 1 lần.
              </p>
              <FhButton
                data-testid="booking-start-matching-extension"
                variant="secondary"
                size="sm"
                class="shrink-0"
                :disabled="saving || cancelling || checkingOrderLink || showExtensionModal || extending"
                @click="openMatchingExtension"
              >
                {{ extending ? 'Đang gửi…' : 'Gia hạn chờ thợ' }}
              </FhButton>
            </div>
          </div>
          <p v-if="orderLinkError" data-testid="booking-link-error" role="alert" class="text-xs sm:text-sm text-danger-700 font-medium">{{ orderLinkError }}</p>
        </div>

        <!-- Case 4: Fallback if extension window eligible outside Case 3 -->
        <div v-if="canExtendMatching && !['SUBMITTED', 'MATCHING', 'MATCHED'].includes(booking.status)" data-testid="matching-extension-card" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-ink-50/80 border border-ink-200/80">
          <p class="text-xs sm:text-sm text-ink-700 text-pretty min-w-0 flex-1 leading-relaxed">
            Lời mời đang chờ hết hạn lúc <span class="font-num font-semibold text-ink-900 whitespace-nowrap">{{ formatServerDate(currentInvitationExpiry) }}</span>. Bạn có thể gia hạn 1 lần.
          </p>
          <FhButton
            data-testid="booking-start-matching-extension"
            variant="secondary"
            size="sm"
            class="shrink-0"
            :disabled="saving || cancelling || checkingOrderLink || showExtensionModal || extending"
            @click="openMatchingExtension"
          >
            {{ extending ? 'Đang gửi…' : 'Gia hạn chờ thợ' }}
          </FhButton>
        </div>

        <!-- Case 5: Cancelled Rebook action -->
        <div v-if="booking.status === 'CANCELLED' && booking.serviceOrderId" class="pt-3 border-t border-ink-100">
          <CustomerCancelledRebookAction :booking-id="booking.id" :order-id="booking.serviceOrderId" :status="booking.status" @legacy="showRebook = true" />
        </div>
        </div>
      </section>

      <GuaranteeStatusCard v-if="booking.guarantee" :guarantee="booking.guarantee" />

      <!-- Attached Photos Viewer -->
      <section
        v-if="booking.description?.trim() || bookingMedia.length"
        class="bg-white rounded-2xl border border-ink-200/85 shadow-2xs p-5 sm:p-6 space-y-4"
        aria-labelledby="booking-description-title"
        data-testid="booking-description-card"
      >
        <h2 id="booking-description-title" class="text-base sm:text-lg font-bold text-ink-900">Mô tả</h2>
        <p v-if="booking.description?.trim()" class="text-sm sm:text-[15px] leading-relaxed text-ink-800 text-pretty whitespace-pre-line" data-testid="booking-request-description">{{ booking.description.trim() }}</p>
        <BookingMediaViewer :booking-id="booking.id" :media="bookingMedia" embedded />
      </section>

      <!-- Reschedule & Request Editing Section -->
      <section v-if="canReschedule" class="bg-white rounded-2xl border border-ink-200/85 shadow-2xs p-5 sm:p-6 space-y-5 animate-slide-up-delay-2">
        <h2 class="text-base sm:text-lg font-bold text-ink-900">Điều chỉnh yêu cầu</h2>

        <div v-if="editable" class="space-y-1.5">
          <label for="booking-description" class="block font-semibold text-ink-800 text-sm">Mô tả sự cố / yêu cầu</label>
          <textarea
            id="booking-description"
            v-model="description"
            rows="3"
            class="w-full p-3.5 bg-white border border-ink-200 rounded-xl text-base sm:text-sm text-ink-900 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20 transition-[border-color,box-shadow] leading-relaxed"
            placeholder="Mô tả chi tiết tình trạng để thợ nắm rõ"
          ></textarea>
        </div>

        <div v-if="!showReschedule" class="space-y-1.5">
          <FhButton variant="secondary" size="sm" data-testid="booking-open-reschedule" class="shadow-2xs" :disabled="rescheduleUsed" @click="openReschedule">
            <CalendarIcon :size="14" /> Đổi buổi hẹn
          </FhButton>
          <p v-if="rescheduleUsed" class="text-xs text-ink-500" data-testid="booking-reschedule-used">Mỗi đơn chỉ đổi lịch hẹn một lần, đơn này đã đổi rồi.</p>
        </div>

        <div v-else class="space-y-3 pt-2">
          <div class="space-y-1">
            <p class="font-bold text-ink-900 text-sm">Chọn buổi hẹn mới</p>
            <p class="text-xs sm:text-sm text-ink-500 text-pretty">
              <template v-if="editable">Đổi buổi trước khi có thợ nhận thì lượt mời cũ bị huỷ, bạn chọn lại thợ cho buổi mới.</template>
              <template v-else>Chỉ chọn được buổi mà kỹ thuật viên của đơn còn trống lịch.</template>
            </p>
          </div>

          <div v-if="sessionsLoading" aria-busy="true" aria-label="Đang tải các buổi" class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <FhSkeleton v-for="i in 4" :key="i" height="56px" rounded="md" />
          </div>
          <div v-else-if="sessionsError" class="flex flex-wrap items-center justify-between gap-3 p-3 bg-danger-50 rounded-xl">
            <p class="text-sm text-danger-700">{{ sessionsError }}</p>
            <FhButton variant="secondary" size="sm" @click="loadSessions">Thử lại</FhButton>
          </div>
          <BookingSessionPicker v-else v-model="selectedSession" :sessions="sessions" compact />
        </div>

        <div
          v-if="saveError"
          data-testid="booking-save-error"
          role="alert"
          class="rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800"
        >
          {{ saveError }}
        </div>

        <div v-if="editable || showReschedule" class="flex justify-end pt-2">
          <FhButton
            variant="primary"
            size="md"
            class="shadow-xs"
            :loading="saving"
            :disabled="showCancelModal || showExtensionModal || cancelling || extending || (!editable && !selectedSession)"
            data-testid="booking-save"
            @click="handleSave"
          >
            <CheckCircle2 :size="16" /> {{ editable ? 'Lưu thay đổi' : 'Đổi lịch' }}
          </FhButton>
        </div>
      </section>

      <p v-else-if="!['CANCELLED', 'CLOSED'].includes(booking.status)" class="text-xs sm:text-sm text-ink-500 text-center">
        Đơn ở trạng thái này không thể đổi lịch.
      </p>
    </template>

    <!-- V3: the customer's own cases of this booking are found by bookingId; nothing shows while there are none. -->
    <section v-if="booking" id="order-support" tabindex="-1" class="scroll-mt-24 focus:outline-none">
      <OrderComplaintPanel :key="booking.id" :booking-id="booking.id" order-status="" :focus-case-id="focusedSupportCaseId" read-only hide-empty>
        <!-- V3 A03 (S09): the same support chat as on an order, when the server opens a thread for this case. -->
        <template #case-extra="{ item }">
          <PartySupportChat :case-id="item.id" :case-open="item.status === 'open' || item.status === 'in_review'"
            unavailable-text="Hồ sơ này chưa mở trò chuyện với FixHome. FixHome sẽ liên hệ bạn khi cần." />
        </template>
      </OrderComplaintPanel>
    </section>

    <!-- Dialogs -->
    <FhConfirmDialog
      :open="showCancelModal"
      :loading="cancelling"
      title="Huỷ yêu cầu đặt lịch?"
      consequence="Lời mời đang chờ sẽ bị huỷ theo. Bạn có thể đặt lại sau bất kỳ lúc nào."
      confirm-text="Huỷ yêu cầu"
      cancel-text="Giữ yêu cầu"
      @confirm="confirmBookingCancel"
      @cancel="closeBookingCancel"
    >
      <div class="space-y-1.5">
        <label for="booking-cancel-reason" class="block text-sm font-semibold text-ink-700">Lý do huỷ *</label>
        <textarea
          id="booking-cancel-reason"
          v-model="cancelReason"
          data-testid="booking-cancel-reason"
          rows="3"
          maxlength="2000"
          :disabled="cancelling"
          class="w-full rounded-xl border border-ink-200 p-3 text-base sm:text-sm text-ink-900 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20"
          placeholder="Cho FixHome biết lý do bạn muốn huỷ"
        ></textarea>
        <p v-if="cancelError" data-testid="booking-cancel-error" role="alert" class="text-sm text-danger-700">{{ cancelError }}</p>
      </div>
    </FhConfirmDialog>

    <FhConfirmDialog
      :open="showExtensionModal"
      :loading="extending"
      :danger="false"
      title="Gia hạn thời gian chờ thợ?"
      consequence="Lời mời đang chờ được thêm thời gian trong khung giờ bạn đã chọn. Không có lời mời mới, và chỉ gia hạn được một lần."
      confirm-text="Gia hạn"
      cancel-text="Giữ nguyên"
      @confirm="confirmMatchingExtension"
      @cancel="closeMatchingExtension"
    />

    <RebookDialog
      v-if="booking && showRebook"
      :open="showRebook"
      :booking-id="booking.id"
      :service-name="booking.serviceName"
      :service-id="booking.serviceId"
      @close="showRebook = false"
    />
  </div>
</template>
