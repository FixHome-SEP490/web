<script setup lang="ts">
import OrderWarrantyLinks from '../../components/common/OrderWarrantyLinks.vue';
import { computed, nextTick, ref, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  User,
  Phone,
  PhoneCall,
  MapPin,
  Wrench,
  ShieldCheck,
  Calendar,
  FileText,
  Receipt,
  Tag,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  Headphones,
  ReceiptText,
  Package,
  MessageSquare,
  ZoomIn,
  Star,
  Camera,
} from 'lucide-vue-next';
import { extractConsoleOrderDetails } from '../../components/console/console-order-fields';
import {
  FhSkeleton,
  FhStatusPill,
  FhMoney,
  FhTimeline,
  FhButton,
  BookingMediaViewer,
  type TimelineStep,
} from '../../components';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import GroupStopIncidentsPanel from '../../components/console/GroupStopIncidentsPanel.vue';
import StoppedWorkFinancePanel from '../../components/console/StoppedWorkFinancePanel.vue';
import SmPartDeclarationsPanel from '../../components/console/SmPartDeclarationsPanel.vue';
import SmFinanceTracePanel from '../../components/console/SmFinanceTracePanel.vue';
import OrderAssignmentHistoryPanel from '../../components/console/OrderAssignmentHistoryPanel.vue';
import CancelPreviewSummary from '../../components/common/CancelPreviewSummary.vue';
import { cancelPreviewApi, isCancelPreviewStale } from '../../api/cancel-preview.api';
import { useCancelPreview } from '../../composables/useCancelPreview';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import { orderStatusLabel, paymentStatusLabel, roleLabel } from '../../components/console/console-labels';
import { consoleOrderContextApi, type ConsoleOrderContext } from '../../api/console-order-context.api';
import { bookingsApi, isFullBookingWithMedia, type BookingItem, type BookingMedia } from '../../api/bookings.api';
import { catalogApi, type ServiceCategory } from '../../api/catalog.api';
import { supportCasesApi, type OpenCaseFromOrderResult, type SupportCaseSummary } from '../../api/support-cases.api';
import CreateSupportCaseDialog from '../../components/console/CreateSupportCaseDialog.vue';
import { toast } from 'vue-sonner';
import { stopOrReplaceTitle, supportCaseStatusLabels, supportCaseTypeLabels } from './support-cases.utils';
import { categoryIcon } from '../../components/booking/service-icons';
import { useAuthStore } from '../../stores/auth';
import { getHttpStatus, type StaffKycRequestScope } from '../../api/client';
import { vnDateTimeString } from '../../utils/vn-time';
import { costStatusLabel } from '../../utils/extra-cost-dispute';
import { ordersApi, type AdditionalCostRecord, type ArrivalProof, type OrderEvidenceRecord } from '../../api/orders.api';
import { consoleTextarea } from '../../components/console/console-ui';
import { userFacingError } from '../../utils/user-facing-error';
import { getCustomerOrderDisplayStatus } from '../../utils/customer-order-display-status';
import { checkinFaceStatusPill } from '../../components/console/checkin-face-labels';
import { useLiveOrderRefresh } from '../../composables/useLiveOrderRefresh';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const isServiceManager = computed(() => authStore.userRole === 'SERVICE_MANAGER');
const isStaffMediaViewerAllowed = computed(() => ['ADMIN', 'SERVICE_MANAGER'].includes(String(authStore.userRole ?? '').toUpperCase()));
const isAdminOrSm = computed(() => ['ADMIN', 'SERVICE_MANAGER'].includes(String(authStore.userRole ?? '').toUpperCase()));
const canReadPartDeclarations = computed(() => isAdminOrSm.value
  && typeof authStore.hasPermission === 'function'
  && authStore.hasPermission('order:read_related'));
// L02: GET /service-orders/:id/assignment-history is SM/Admin with order:read_related.
const canReadAssignmentHistory = canReadPartDeclarations;
const isOrderCancelled = computed(() => String(order.value?.status ?? '').toLowerCase() === 'cancelled');
const assignmentHistoryRefreshKey = computed(() => `${String(order.value?.status ?? '')}:${String(order.value?.activeAssignmentId ?? '')}`);
const canReadFinanceTrace = computed(() => isAdminOrSm.value
  && typeof authStore.hasPermission === 'function'
  && authStore.hasPermission('order:read_related')
  && authStore.hasPermission('invoice:read_related'));
const canReadSupportEvidence = computed(() => typeof authStore.hasPermission === 'function' && authStore.hasPermission('support:read_all'));
// B1: always offered to a manager who may resolve cases; the route is not probed. A "Cannot POST" 404 hides it.
const createCaseUnavailable = ref(false);
const canCreateSupportCase = computed(() => isServiceManager.value && canReadSupportEvidence.value
  && authStore.hasPermission('support:resolve') && !createCaseUnavailable.value);
const createCaseOpen = ref(false);
const staffSessionKey = computed(() => JSON.stringify({
  id: authStore.user?.id ?? '',
  role: String(authStore.userRole ?? '').toUpperCase(),
  token: authStore.token ?? '',
  permissions: [...(authStore.permissions ?? [])].sort(),
}));

let orderId = String(route.params.id ?? '');
let loadGeneration = 0;
let disposed = false;
let activeOrderController: AbortController | null = null;

const loading = ref(true);
const loadError = ref(false);
const order = ref<ConsoleOrderContext | null>(null);
const bookingForMedia = ref<(BookingItem & { media: BookingMedia[] }) | null>(null);
const bookingMedia = computed(() => bookingForMedia.value?.media ?? []);
const bookingMediaBookingId = computed(() => bookingForMedia.value?.id ?? '');
const categories = ref<ServiceCategory[]>([]);
const isQuotationCollapsed = ref(false);
const selectedFallbackImage = ref<string | null>(null);
const orderSupportCases = ref<SupportCaseSummary[]>([]);
const supportReadFailed = ref(false);
// The block says "no case" only after a read succeeded; a failed read never reads as an empty list.
const supportLoaded = ref(false);
const supportTotal = ref(0);
const partialSupport = computed(() => supportTotal.value > orderSupportCases.value.length);
const orderAdditionalCosts = ref<AdditionalCostRecord[]>([]);
const fieldEvidence = ref<OrderEvidenceRecord[]>([]);
const arrivalProof = ref<ArrivalProof | null>(null);
type EvidenceState = 'loading' | 'ready' | 'error';
const photosState = ref<EvidenceState>('loading');
const arrivalState = ref<EvidenceState>('loading');
const evidenceRequests = { photos: 0, arrival: 0 };

function resetEvidence() {
  ++evidenceRequests.photos;
  ++evidenceRequests.arrival;
  fieldEvidence.value = [];
  arrivalProof.value = null;
  selectedFallbackImage.value = null;
  photosState.value = arrivalState.value = 'loading';
}

async function loadEvidence(kind: 'photos' | 'arrival') {
  const request = ++evidenceRequests[kind];
  const id = orderId;
  const session = staffSessionKey.value;
  const current = () => !disposed && request === evidenceRequests[kind]
    && id === orderId && session === staffSessionKey.value;
  const state = kind === 'photos' ? photosState : arrivalState;
  state.value = 'loading';
  try {
    if (kind === 'photos') {
      const rows = await ordersApi.getEvidence(id);
      if (!current()) return;
      if (!Array.isArray(rows)) throw new Error('Missing photo evidence');
      fieldEvidence.value = rows;
    } else {
      const proof = await ordersApi.getArrivalProof(id);
      if (!current()) return;
      if (!proof || proof.checkIn === undefined || proof.face === undefined) throw new Error('Missing arrival proof');
      arrivalProof.value = proof;
    }
    state.value = 'ready';
  } catch {
    if (!current()) return;
    if (kind === 'photos') fieldEvidence.value = [];
    else arrivalProof.value = null;
    state.value = 'error';
  }
}

const evidenceOf = (type: OrderEvidenceRecord['type']) => fieldEvidence.value.filter((item) => item.type === type);
const CHECKIN_RESULT_LABELS: Record<string, string> = {
  valid: 'Hợp lệ', out_of_geofence: 'Ngoài phạm vi địa chỉ', low_accuracy: 'GPS kém chính xác', failed: 'Thất bại',
};
const checkinResultPillStatus = (result: string): string => {
  if (result === 'valid') return 'VERIFIED';
  if (result === 'failed') return 'REJECTED';
  return 'PENDING_APPROVAL';
};
const fieldEvidenceCount = computed(() =>
  evidenceOf('checkin_face').length + evidenceOf('before').length + evidenceOf('after').length,
);
// The order stays EN_ROUTE after the technician arrives; the pill reads the progress like the customer does.
const displayStatus = computed(() => getCustomerOrderDisplayStatus(order.value));
const openSupportCasesCount = computed(
  () => orderSupportCases.value.filter((item) => item.status === 'open' || item.status === 'in_review').length,
);
// Exactly one open case of this order: "Mở hồ sơ sẵn có" goes straight to it. Several: the filtered list link is enough.
const openExistingCase = computed(() => {
  const open = orderSupportCases.value.filter((item) => item.status === 'open' || item.status === 'in_review');
  return open.length === 1 ? open[0] : null;
});

const additionalCostStatusLabels: Record<AdditionalCostRecord['status'], string> = {
  PENDING_APPROVAL: 'Chờ khách duyệt',
  APPROVED: 'Khách đã duyệt',
  REJECTED: 'Khách từ chối',
  EXPIRED: 'Đã hết hạn',
  CANCELLED: 'Đã huỷ',
};

function onSupportCaseCreated(result: OpenCaseFromOrderResult) {
  createCaseOpen.value = false;
  // V4 W3: recording a call only records it; it never claims the case or changes the order.
  if (result.reused && result.reusedReason === 'open_case') toast.info('Đã có hồ sơ này. Đã mở hồ sơ đang xử lý.');
  else if (!result.reused) toast.success('Đã ghi nhận cuộc gọi.');
  void router.push(`/console/support/${encodeURIComponent(result.case.id)}`);
}

function retrySupportCases() {
  supportReadFailed.value = false;
  supportLoaded.value = false;
  void loadOrder(orderId, true);
}

function supportCaseTitle(item: SupportCaseSummary): string {
  return item.requestIntent === 'stop_or_replace'
    ? stopOrReplaceTitle(item)
    : item.target?.type === 'ADDITIONAL_COST' ? 'Chi phí phát sinh'
    : (supportCaseTypeLabels[item.caseType] || 'Yêu cầu hỗ trợ');
}

const loadOrder = async (requestedOrderId = orderId, quiet = false) => {
  const generation = ++loadGeneration;
  const requestedRole = String(authStore.userRole ?? '').toUpperCase();
  const requestedSessionKey = staffSessionKey.value;
  const isStaffRequest = ['ADMIN', 'SERVICE_MANAGER'].includes(requestedRole);
  activeOrderController?.abort();
  activeOrderController = null;
  let requestScope: StaffKycRequestScope | undefined;
  if (isStaffRequest) {
    if (!authStore.token) {
      order.value = null;
      bookingForMedia.value = null;
      orderSupportCases.value = [];
      orderAdditionalCosts.value = [];
      resetEvidence();
      loadError.value = true;
      loading.value = false;
      return;
    }
    const controller = new AbortController();
    activeOrderController = controller;
    requestScope = { accessToken: authStore.token, signal: controller.signal };
  }
  const isCurrent = () => !disposed
    && generation === loadGeneration
    && requestedOrderId === orderId
    && requestedRole === String(authStore.userRole ?? '').toUpperCase()
    && requestedSessionKey === staffSessionKey.value;
  if (!quiet) loading.value = true;
  if (!quiet) {
    supportReadFailed.value = false;
    supportLoaded.value = false;
    supportTotal.value = 0;
    loadError.value = false;
    bookingForMedia.value = null;
    orderSupportCases.value = [];
    orderAdditionalCosts.value = [];
    resetEvidence();
  }
  try {
    const nextOrder = await consoleOrderContextApi.getConsoleOrderContext(requestedOrderId, requestScope);
    if (!isCurrent()) return;
    order.value = nextOrder;

    const bookingId = typeof nextOrder.bookingId === 'string' ? nextOrder.bookingId.trim() : '';
    const canReadSupport = isAdminOrSm.value
      && typeof authStore.hasPermission === 'function'
      && authStore.hasPermission('support:read_all')
      && typeof supportCasesApi?.listCases === 'function';
    const canReadAdditionalCosts = isAdminOrSm.value
      && typeof ordersApi?.getAdditionalCosts === 'function';

    if (canReadSupport) {
      void supportCasesApi.listCases({
        serviceOrderId: requestedOrderId,
        limit: 20,
        sort: 'priority',
      }).then((result) => {
        if (isCurrent() && Array.isArray(result?.data)) {
          orderSupportCases.value = result.data;
          supportTotal.value = result.meta.total;
          supportReadFailed.value = false;
          supportLoaded.value = true;
        }
      }).catch(() => {
        if (!isCurrent()) return;
        orderSupportCases.value = [];
        supportTotal.value = 0;
        supportReadFailed.value = true;
      });
    }

    if (isAdminOrSm.value) {
      void loadEvidence('photos');
      void loadEvidence('arrival');
    }

    if (canReadAdditionalCosts) {
      void ordersApi.getAdditionalCosts(requestedOrderId).then((costs) => {
        if (isCurrent() && Array.isArray(costs)) {
          orderAdditionalCosts.value = costs;
        }
      }).catch(() => {
        if (isCurrent() && !quiet) orderAdditionalCosts.value = [];
      });
    }

    if (isStaffMediaViewerAllowed.value && bookingId) {
      try {
        const booking = await bookingsApi.getBooking(bookingId);
        if (isCurrent() && isFullBookingWithMedia(booking, bookingId)) {
          bookingForMedia.value = booking;
        }
      } catch {
        if (isCurrent()) bookingForMedia.value = null;
      }
    }
  } catch {
    // A failed background read keeps the order on screen.
    if (!isCurrent() || quiet) return;
    order.value = null;
    loadError.value = true;
  } finally {
    if (requestScope && activeOrderController?.signal === requestScope.signal) activeOrderController = null;
    if (isCurrent()) loading.value = false;
  }
};

const loadCatalogCategories = async () => {
  try {
    categories.value = await catalogApi.getCategories(false);
  } catch {
    categories.value = [];
  }
};

onMounted(() => {
  disposed = false;
  void loadOrder();
  void loadCatalogCategories();
});

watch(() => String(route.params.id ?? ''), (nextId, previousId) => {
  if (!nextId || nextId === previousId) return;
  orderId = nextId;
  bookingForMedia.value = null;
  void loadOrder(nextId);
});

watch(staffSessionKey, (nextKey, previousKey) => {
  if (nextKey === previousKey) return;
  activeOrderController?.abort();
  activeOrderController = null;
  order.value = null;
  bookingForMedia.value = null;
  orderSupportCases.value = [];
  orderAdditionalCosts.value = [];
  resetEvidence();
  void loadOrder(orderId);
});

// Status, quotation, extra costs, parts, cash or warranty moved on: read the order again in place.
useLiveOrderRefresh(
  ['order', 'status', 'invoice', 'quotation', 'additional_cost', 'cash', 'warranty', 'assignment', 'evidence', 'arrival'],
  () => { if (order.value && !loading.value) void loadOrder(orderId, true); },
  () => orderId,
);

onUnmounted(() => {
  disposed = true;
  loadGeneration += 1;
  activeOrderController?.abort();
  activeOrderController = null;
  bookingForMedia.value = null;
});

// Late notice of the technician now on the order; only while the order still waits for them.
const delayNotice = computed(() => ['accepted', 'en_route'].includes(String(order.value?.status ?? '').toLowerCase())
  ? order.value?.delayNotice ?? null : null);
const delayNoticeText = computed(() => {
  const notice = delayNotice.value;
  if (!notice) return '';
  const answer = notice.decision === 'wait'
    ? notice.waitUntil ? `Khách đồng ý đợi đến ${vnDateTimeString(notice.waitUntil)}.` : 'Khách đồng ý đợi.'
    : notice.decision === null ? 'Khách chưa trả lời.' : '';
  return `Kỹ thuật viên báo trễ khoảng ${notice.minutes} phút. ${answer}`.trim();
});

// Cancellation handling
// The server re-checks everything; this only keeps a command from leaving without the facts it must carry.
const canCancel = computed(() => isServiceManager.value
  && authStore.hasPermission('order:cancel')
  && order.value?.id === orderId
  && ['accepted', 'en_route'].includes(String(order.value?.status ?? '').toLowerCase())
  && !order.value?.visitGroupId
  // Absent is not null: without the server's answer the confirmed assignment is unknown.
  && order.value?.activeAssignmentId !== undefined);
const cancelGuidance = computed(() => {
  const row = order.value;
  if (!row || !isServiceManager.value || !authStore.hasPermission('order:cancel') || canCancel.value) return '';
  const status = String(row.status ?? '').toLowerCase();
  if (!['accepted', 'en_route', 'under_repair'].includes(status)) return '';
  if (row.visitGroupId) return 'Không thể huỷ riêng một thiết bị trong lượt sửa nhiều thiết bị.';
  if (status === 'under_repair') return 'Đơn đang sửa chữa. Nếu khách muốn dừng hoặc đổi kỹ thuật viên, cần xử lý yêu cầu gián đoạn.';
  return 'Chưa xác minh được phân công. Tải lại đơn trước khi huỷ.';
});
const cancelOpen = ref(false);
const cancelReason = ref('');
const cancelBusy = ref(false);
const cancelError = ref('');
const cancelDone = ref('');
const cancelNotice = ref('');
const cancelReasonInput = ref<HTMLTextAreaElement | null>(null);
// The customer cancels through a Service Manager (they call in): marked so the
// manager can grant the technician a Priority Boost after a check-in (PO 09/12/2026).
const cancelForCustomer = ref(false);
interface CancelSnapshot { orderId: string; status: string; assignmentId: string | null; session: string }
let cancelSnapshot: CancelSnapshot | null = null;
let cancelOpener: HTMLElement | null = null;
let cancelRun = 0;
const ORDER_CHANGED = 'Đơn đã thay đổi, vui lòng kiểm tra lại trước khi huỷ.';
// L02: the server's preview of this cancel (holder, Boost if on behalf); a failed preview keeps the dialog as it was.
let cancelPreviewOrderId = '';
const cancelPreview = useCancelPreview(() => cancelPreviewApi.order(cancelPreviewOrderId));

function matchesCancelSnapshot(snapshot: CancelSnapshot): boolean {
  return canCancel.value && order.value?.id === snapshot.orderId && order.value.status === snapshot.status
    && order.value.activeAssignmentId === snapshot.assignmentId && staffSessionKey.value === snapshot.session;
}

function openCancel() {
  const current = order.value;
  if (cancelBusy.value || !canCancel.value || !current || current.activeAssignmentId === undefined) return;
  cancelSnapshot = {
    orderId: current.id, status: current.status, assignmentId: current.activeAssignmentId, session: staffSessionKey.value,
  };
  cancelReason.value = '';
  cancelForCustomer.value = false;
  cancelError.value = '';
  cancelDone.value = '';
  cancelNotice.value = '';
  cancelOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  cancelOpen.value = true;
  cancelPreviewOrderId = current.id;
  void cancelPreview.open();
  void nextTick(() => cancelReasonInput.value?.focus());
}

function closeCancel() {
  cancelOpen.value = false;
  cancelSnapshot = null;
  cancelPreview.reset();
  cancelOpener?.focus();
  cancelOpener = null;
}

function onCancelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (!cancelBusy.value) closeCancel();
    return;
  }
  if (event.key !== 'Tab') return;
  const controls = [...(event.currentTarget as HTMLElement)
    .querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled), input:not(:disabled)')];
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (edge && document.activeElement === edge) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
  }
}

// Another order or another session: nothing about the previous cancellation may survive.
watch([() => String(route.params.id ?? ''), staffSessionKey], () => {
  ++cancelRun;
  cancelBusy.value = false;
  cancelDone.value = '';
  cancelNotice.value = '';
  closeCancel();
}, { flush: 'sync' });
// A background refresh moved the order on while the dialog was open.
watch([() => order.value?.status, () => order.value?.activeAssignmentId, canCancel], () => {
  if (!cancelOpen.value || cancelBusy.value || !cancelSnapshot || matchesCancelSnapshot(cancelSnapshot)) return;
  closeCancel();
  cancelNotice.value = ORDER_CHANGED;
});

async function submitCancel() {
  const snapshot = cancelSnapshot;
  if (cancelBusy.value || !snapshot || cancelPreview.pending.value || cancelPreview.locked.value) return;
  if (!matchesCancelSnapshot(snapshot)) {
    closeCancel();
    cancelNotice.value = ORDER_CHANGED;
    return;
  }
  const reason = cancelReason.value.trim();
  if (reason.length < 10 || reason.length > 2000) {
    cancelError.value = reason.length > 2000 ? 'Lý do không được vượt quá 2.000 ký tự.'
      : reason ? 'Lý do huỷ cần ít nhất 10 ký tự.' : 'Vui lòng nhập lý do huỷ đơn.';
    return;
  }
  const run = ++cancelRun;
  cancelBusy.value = true;
  cancelError.value = '';
  try {
    let refused = '';
    try {
      const previewToken = cancelPreview.token.value;
      await ordersApi.cancelOrder(snapshot.orderId, reason, {
        onBehalfOfCustomer: cancelForCustomer.value,
        expectedAssignmentId: snapshot.assignmentId,
        expectedStatus: snapshot.status,
        ...(previewToken ? { previewToken } : {}),
      });
    } catch (reasonError) {
      if (run !== cancelRun) return;
      const status = getHttpStatus(reasonError);
      if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409) {
        cancelError.value = userFacingError(reasonError, 'Chưa huỷ được đơn. Vui lòng kiểm tra lại thông tin.');
        return;
      }
      // What the preview showed changed: nothing was cancelled. A manager's cancel costs nobody points, so this means
      // the order (status or technician) moved on: close, read the order again and say so, as for any changed order.
      if (isCancelPreviewStale(reasonError)) refused = ORDER_CHANGED;
      // Same 409, two meanings: the order moved on, or this order may not be cancelled here at all.
      else if (status === 409) {
        const code = (reasonError as { response?: { data?: { code?: unknown } } }).response?.data?.code;
        refused = code === 'ORDER_INVALID_TRANSITION'
          ? 'Không thể huỷ đơn này tại đây. Đơn đang sửa hoặc thuộc lượt nhiều thiết bị cần xử lý ở Yêu cầu hỗ trợ.'
          : ORDER_CHANGED;
      }
    }
    if (run !== cancelRun) return;
    closeCancel();
    // Only the order read back from the server proves the outcome; the command is never resent by itself.
    await loadOrder(snapshot.orderId);
    if (run !== cancelRun) return;
    if (refused) cancelNotice.value = refused;
    else if (order.value?.id === snapshot.orderId && String(order.value.status).toLowerCase() === 'cancelled') {
      cancelDone.value = 'Đã huỷ đơn.';
    } else cancelNotice.value = 'Chưa xác nhận được kết quả huỷ. Kiểm tra trạng thái đơn trước khi thử lại.';
  } finally {
    if (run === cancelRun) cancelBusy.value = false;
  }
}

// Payment tone
const paymentTone = computed(() => {
  const status = String(order.value?.paymentStatus ?? '').toUpperCase();
  return status === 'PAID' ? 'COMPLETED' : status === 'REFUNDED' ? 'CANCELLED' : 'PENDING';
});

// Timeline handling
function safeTimelineNote(title: string, status: string): string | undefined {
  const note = title.trim().replace(/\s+/gu, ' ');
  if (!note || note.length > 160) return undefined;
  if (note.toLocaleLowerCase('vi') === orderStatusLabel(status).toLocaleLowerCase('vi')) return undefined;
  if (!/[À-ỹĐđ]/u.test(note)) return undefined;
  if (/\b(?:work|completed|payment|verified|technician|internal|failed|error|system|status)\b/i.test(note)) {
    return undefined;
  }
  if (
    /@|https?:\/\/|www\.|(?:^|[^\p{L}\p{N}_])(?:sđt|điện thoại|email|cccd|căn cước|địa chỉ|số nhà|đường|phường|quận|huyện|tỉnh|thành phố|căn hộ)(?=$|[^\p{L}\p{N}_])|\d(?:[\s().-]*\d){7,}/iu.test(note)
    || /(?:[\p{Ll}\p{M}]\s+\p{Lu}\p{Ll}{1,}|^\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+)/u.test(note)
  ) {
    return undefined;
  }
  return note;
}

const timelineEntries = computed(() => order.value?.timeline ?? []);

const timelineSteps = computed<TimelineStep[]>(() => {
  const entries = timelineEntries.value;
  return entries.map((entry, index) => ({
    key: `${entry.status}-${index}`,
    label: orderStatusLabel(entry.status),
    note: safeTimelineNote(entry.title, entry.status),
    timestamp: entry.timestamp ? vnDateTimeString(entry.timestamp) : undefined,
    actor: entry.actor ? roleLabel(entry.actor) : undefined,
    completed: index < entries.length - 1,
    current: index === entries.length - 1,
  }));
});

// Normalized display details from helper
const details = computed(() => extractConsoleOrderDetails(order.value, bookingForMedia.value));
const artworkError = ref(false);
const serviceArtworkUrl = computed(() => details.value.artworkUrl);

// Category resolution
const categoryName = computed(() => {
  if (order.value?.categoryName) return order.value.categoryName;
  const targetServiceName = (details.value.serviceTitle).trim().toLowerCase();
  const targetServiceId = bookingForMedia.value?.serviceId;
  for (const cat of categories.value) {
    if (targetServiceId && cat.services?.some((s) => s.id === targetServiceId)) {
      return cat.name;
    }
    if (targetServiceName && cat.services?.some((s) => s.name.trim().toLowerCase() === targetServiceName)) {
      return cat.name;
    }
  }
  if (/điều hòa|máy lạnh|tủ lạnh|máy giặt|bình nóng lạnh|máy sấy|máy rửa chén/i.test(targetServiceName)) return 'Điện lạnh';
  if (/nước|vòi|bơm|siphon|lavabo|ống/i.test(targetServiceName)) return 'Điện nước';
  if (/điện|công tắc|ổ cắm|đèn|quạt/i.test(targetServiceName)) return 'Điện gia dụng';
  if (/khóa/i.test(targetServiceName)) return 'Khóa thông minh';
  return 'Điện lạnh';
});

const categoryIconComponent = computed(() => categoryIcon({ name: details.value.serviceTitle }));

const pricingModeLabel = computed(() => {
  const mode = String(order.value?.pricingMode || bookingForMedia.value?.pricingModeSnapshot || '').toUpperCase();
  if (mode === 'INSPECTION_REQUIRED') return 'Cần khảo sát';
  if (mode === 'FIXED_PRICE') return 'Giá cố định';
  return 'Cần khảo sát';
});

// Quotation details
const quotation = computed(() => order.value?.quotation ?? null);
const quotationItems = computed(() => {
  if (quotation.value?.items && quotation.value.items.length > 0) {
    return quotation.value.items;
  }
  if (order.value && order.value.laborTotal > 0) {
    return [
      {
        id: 'labor-default',
        type: 'LABOR' as const,
        description: 'Công kiểm tra và sửa chữa',
        quantity: 1,
        unitPrice: order.value.laborTotal,
        lineTotal: order.value.laborTotal,
      },
      ...(order.value.partsTotal > 0
        ? [{
            id: 'parts-default',
            type: 'PARTS' as const,
            description: 'Linh kiện thay thế',
            quantity: 1,
            unitPrice: order.value.partsTotal,
            lineTotal: order.value.partsTotal,
          }]
        : []),
    ];
  }
  return [];
});

const fallbackMedia = computed(() => order.value?.bookingMedia ?? []);
const totalMediaCount = computed(() => bookingMedia.value.length || fallbackMedia.value.length);

function scrollToAudit() {
  const el = document.getElementById('staff-finance-audit-panel');
  if (el) {
    el.scrollIntoView({ behavior: 'smooth' });
  } else {
    router.push({ path: '/console/support', query: { serviceOrderId: order.value?.id } });
  }
}
</script>

<template>
  <div class="mx-auto max-w-7xl space-y-5 pb-16">
    <!-- Skeleton Loading -->
    <div v-if="loading" class="space-y-4" aria-busy="true">
      <FhSkeleton height="16px" width="160px" />
      <FhSkeleton height="32px" width="340px" />
      <div class="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        <div class="space-y-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-xs">
          <FhSkeleton height="20px" width="140px" />
          <FhSkeleton height="16px" :count="3" />
        </div>
        <div class="space-y-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-xs">
          <FhSkeleton height="20px" width="140px" />
          <FhSkeleton height="16px" :count="3" />
        </div>
        <div class="space-y-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-xs">
          <FhSkeleton height="20px" width="140px" />
          <FhSkeleton height="16px" :count="3" />
        </div>
      </div>
      <div class="grid gap-6 lg:grid-cols-3">
        <div class="space-y-4 rounded-2xl border border-ink-100 bg-white p-6 shadow-xs lg:col-span-2">
          <FhSkeleton height="24px" width="220px" />
          <FhSkeleton height="16px" :count="6" />
        </div>
        <div class="space-y-4 rounded-2xl border border-ink-100 bg-white p-6 shadow-xs">
          <FhSkeleton height="24px" width="140px" />
          <FhSkeleton height="16px" :count="4" />
        </div>
      </div>
    </div>

    <!-- Error State -->
    <template v-else-if="loadError">
      <div class="space-y-3">
        <button
          type="button"
          class="inline-flex items-center gap-1 text-sm font-medium text-ink-500 hover:text-ink-800 transition-colors"
          @click="router.push('/console/orders')"
        >
          <ChevronLeft :size="16" aria-hidden="true" />
          <span>Danh sách đơn sửa chữa</span>
        </button>
        <h1 class="text-2xl font-bold text-ink-900">Chi tiết đơn sửa chữa</h1>
      </div>
      <ConsoleLoadError @retry="() => loadOrder()" />
    </template>

    <!-- Order Detail View -->
    <template v-else-if="order">
      <!-- Section A: Header đơn hàng -->
      <header class="animate-slide-up space-y-2.5">
        <!-- Back Link -->
        <button
          type="button"
          class="group inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-ink-500 hover:text-ink-900 transition-colors"
          @click="router.push('/console/orders')"
        >
          <ChevronLeft :size="15" class="transition-transform group-hover:-translate-x-0.5" aria-hidden="true" />
          <span>Danh sách đơn sửa chữa</span>
        </button>

        <!-- Main Title & Badges & Top Actions -->
        <div class="flex flex-wrap items-center justify-between gap-4">
          <!-- Left: Code & Badges -->
          <div class="flex flex-wrap items-center gap-3">
            <h1 class="font-heading text-2xl sm:text-3xl font-extrabold text-ink-950 tracking-tight">
              {{ order.code }}
            </h1>

            <div class="flex items-center gap-2">
              <FhStatusPill :status="displayStatus.status" :label="displayStatus.label" class="whitespace-nowrap" />
              <FhStatusPill :status="paymentTone" :label="paymentStatusLabel(order.paymentStatus)" class="whitespace-nowrap" />
            </div>
          </div>

          <!-- Right Actions (Available for SM and Admin) -->
          <div v-if="isAdminOrSm" class="flex flex-wrap items-center gap-2.5">
            <button
              v-if="canReadSupportEvidence"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-brand-700 shadow-xs transition-colors hover:bg-brand-50 hover:text-brand-800"
              @click="router.push({ path: '/console/support', query: { serviceOrderId: order.id } })"
            >
              <Headphones :size="16" aria-hidden="true" />
              <span>Yêu cầu hỗ trợ</span>
              <span
                v-if="openSupportCasesCount > 0 && !partialSupport"
                data-testid="order-support-open-count"
                class="inline-flex min-w-5 items-center justify-center rounded-full bg-danger-50 border border-danger-200 px-1.5 py-0.5 font-num text-[11px] font-bold text-danger-700"
              >
                {{ openSupportCasesCount }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-ink-700 shadow-xs transition-colors hover:bg-ink-50 hover:text-ink-900"
              @click="scrollToAudit"
            >
              <ReceiptText :size="16" aria-hidden="true" />
              <span>Đối soát</span>
            </button>

            <ConsoleMoreMenu v-if="isServiceManager || canReadSupportEvidence" show-label>
              <ConsoleMenuItem v-if="canReadSupportEvidence" @click="router.push({ path: '/console/support', query: { serviceOrderId: order.id } })">
                Mở yêu cầu hỗ trợ
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="isServiceManager" @click="router.push('/console/cancellations')">
                Xem huỷ đơn
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="canCancel" danger data-testid="order-cancel-open" @click="openCancel">
                Huỷ đơn
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </div>

        <!-- Subheader: Creation time, update time & support link -->
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
          <div class="flex flex-wrap items-center gap-2">
            <span>Đơn sửa chữa</span>
            <span>•</span>
            <span>Tạo lúc: <strong class="font-num font-medium text-ink-700">{{ order.createdAt ? vnDateTimeString(order.createdAt) : '—' }}</strong></span>
            <span>•</span>
            <span>Cập nhật: <strong class="font-num font-medium text-ink-700">{{ order.updatedAt ? vnDateTimeString(order.updatedAt) : '—' }}</strong></span>
          </div>

          <router-link
            v-if="canReadSupportEvidence"
            :to="{ path: '/console/support', query: { serviceOrderId: order.id } }"
            class="font-medium text-brand-700 hover:text-brand-800 underline transition-colors"
            data-testid="order-support-link"
          >
            Yêu cầu hỗ trợ của đơn này
          </router-link>
        </div>

        <p v-if="cancelGuidance" class="text-sm text-ink-700" data-testid="order-cancel-guidance">
          {{ cancelGuidance }}
        </p>
        <Transition name="fh-fade-slide">
          <p
            v-if="cancelDone"
            role="status"
            class="rounded-xl border border-success-200 bg-success-50 px-4 py-2.5 text-sm text-success-800"
          >
            {{ cancelDone }}
          </p>
        </Transition>
        <p
          v-if="cancelNotice"
          role="alert"
          data-testid="order-cancel-notice"
          class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-2.5 text-sm text-warning-800"
        >
          {{ cancelNotice }}
        </p>
        <p
          v-if="delayNoticeText"
          role="status"
          data-testid="order-delay-notice"
          class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-2.5 text-sm text-warning-800"
        >
          {{ delayNoticeText }}
        </p>
      </header>

      <!-- Handoff 18/12: the cases of this order sit right under its header, so a call that starts from an order code reaches its case. -->
      <section
        v-if="canReadSupportEvidence"
        class="rounded-2xl border border-ink-200/90 bg-white p-4 shadow-(--shadow-e1) space-y-3 sm:p-5"
        data-testid="order-support-block"
        aria-labelledby="order-support-title"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 pb-3">
          <div class="flex items-center gap-2">
            <Headphones :size="18" class="text-brand-600 shrink-0" aria-hidden="true" />
            <h2 id="order-support-title" class="text-base font-bold text-ink-950">Hồ sơ của đơn</h2>
            <span v-if="supportLoaded" class="rounded-full bg-ink-100 px-2 py-0.5 font-num text-xs font-semibold text-ink-700">{{ supportTotal }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
            <router-link
              v-if="supportLoaded && supportTotal > 0"
              :to="{ path: '/console/support', query: { serviceOrderId: order.id } }"
              class="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:text-brand-800 hover:underline"
            >
              Xem yêu cầu liên quan
            </router-link>
            <!-- V4 W3: an open case of this order comes first; a new record only when the call is about something else. -->
            <router-link
              v-if="supportLoaded && openExistingCase"
              :to="`/console/support/${encodeURIComponent(openExistingCase.id)}`"
              class="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:text-brand-800 hover:underline"
              data-testid="order-support-open-existing"
            >Mở hồ sơ sẵn có</router-link>
            <FhButton v-if="canCreateSupportCase" size="sm" variant="secondary" data-testid="order-support-create" @click="createCaseOpen = true">
              Ghi nhận cuộc gọi
            </FhButton>
          </div>
        </div>
        <CreateSupportCaseDialog
          v-if="canCreateSupportCase || createCaseOpen"
          :open="createCaseOpen"
          :order-id="order.id"
          :order-summary="`${order.code} · ${displayStatus.label}`"
          @close="createCaseOpen = false"
          @created="onSupportCaseCreated"
          @unavailable="createCaseUnavailable = true"
          @notice="(text) => toast.error(text)"
        />

        <div v-if="supportReadFailed" role="alert" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-warning-800" data-testid="order-support-load-error">
          <span>Chưa tải được các hồ sơ của đơn này. Chưa thể kết luận đơn có hồ sơ hay không.</span>
          <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="order-support-retry" @click="retrySupportCases">Thử lại</button>
        </div>
        <p v-else-if="!supportLoaded" role="status" class="text-sm text-ink-600">Đang tải hồ sơ…</p>
        <div v-else-if="orderSupportCases.length === 0" class="space-y-1 text-sm text-ink-700" data-testid="order-support-empty">
          <p class="font-medium text-ink-900">Đơn này chưa có hồ sơ hỗ trợ.</p>
          <p v-if="canCreateSupportCase">Khách hoặc thợ gọi báo vấn đề? Bấm Ghi nhận cuộc gọi.</p>
          <p v-else>Khách hàng hoặc kỹ thuật viên gửi yêu cầu từ đơn của họ; hồ sơ sẽ hiện tại đây.</p>
        </div>
        <template v-else>
          <p v-if="partialSupport" class="text-sm text-ink-700" data-testid="order-support-preview">
            Đang hiển thị {{ orderSupportCases.length }}/{{ supportTotal }} hồ sơ. Bấm Xem yêu cầu liên quan để xem tất cả.
          </p>
        <ul class="divide-y divide-ink-100" data-testid="order-support-cases-panel">
          <li
            v-for="item in orderSupportCases"
            :key="item.id"
            class="flex flex-col gap-2 py-3 first:pt-1 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
          >
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold text-sm text-ink-950">{{ supportCaseTitle(item) }}</span>
                <FhStatusPill :status="item.status" :label="supportCaseStatusLabels[item.status]" />
                <span
                  v-if="item.isUrgent && (item.status === 'open' || item.status === 'in_review')"
                  class="rounded-full border border-danger-200 bg-danger-50 px-2 py-0.5 text-[11px] font-medium text-danger-700"
                >
                  Cần xử lý ngay
                </span>
                <span
                  v-if="item.holdCompletion"
                  class="rounded-full bg-info-50 px-2 py-0.5 text-[11px] font-medium text-info-600"
                >
                  Đang giữ đơn
                </span>
              </div>
              <p class="text-xs sm:text-sm text-ink-700 whitespace-pre-line">{{ item.reason }}</p>
              <p v-if="item.resolutionReason" class="rounded-lg bg-ink-50 px-2.5 py-1.5 text-xs text-ink-700">
                <span class="font-semibold">Kết quả xử lý:</span> {{ item.resolutionReason }}
              </p>
              <p class="font-num text-xs text-ink-500">
                Gửi lúc {{ vnDateTimeString(item.createdAt) }}
              </p>
            </div>
            <router-link
              :to="`/console/support/${encodeURIComponent(item.id)}`"
              class="inline-flex shrink-0 items-center self-start rounded-lg border border-brand-200 bg-brand-50/70 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100/80 transition-colors"
            >
              {{ isServiceManager && (item.status === 'open' || item.status === 'in_review') ? 'Mở hồ sơ' : 'Xem hồ sơ' }}
            </router-link>
          </li>
        </ul>
        </template>
      </section>

      <OrderWarrantyLinks v-if="order" :order-id="order.id" base-path="/console/warranty" />

      <!-- Section B: Top Row - 3 CARDS IN 3 COLUMNS (Khách hàng, Kỹ thuật viên, Lịch hẹn) -->
      <section aria-label="Thông tin đối tác và lịch hẹn" class="animate-slide-up-delay-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        <!-- Card 1: Khách hàng -->
        <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
          <div class="flex items-center gap-2 text-ink-900 font-semibold text-sm mb-3.5">
            <User :size="16" class="text-brand-600" aria-hidden="true" />
            <span>Khách hàng</span>
          </div>

          <div class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-3 min-w-0">
              <!-- Avatar -->
              <div class="relative shrink-0">
                <img
                  v-if="details.customerPhoto"
                  :src="details.customerPhoto"
                  alt="Avatar khách hàng"
                  class="h-12 w-12 rounded-full object-cover border border-ink-200"
                />
                <div
                  v-else
                  class="flex h-12 w-12 items-center justify-center rounded-full border border-brand-200/70 bg-brand-50 font-bold text-brand-700 text-sm"
                >
                  {{ details.customerLetters }}
                </div>
              </div>

              <!-- Name, Badge, Phone, Address -->
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <h4 class="font-bold text-ink-900 text-sm sm:text-base leading-tight truncate">
                    {{ details.customerTitle }}
                  </h4>
                  <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                    Khách hàng
                  </span>
                </div>

                <p class="font-num text-xs sm:text-sm text-ink-800 font-semibold flex items-center gap-1.5">
                  <Phone :size="13" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>{{ details.customerContact }}</span>
                </p>

                <p class="text-xs text-ink-500 flex items-start gap-1.5 leading-snug pt-0.5">
                  <MapPin :size="13" class="text-ink-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span class="line-clamp-2">{{ details.destinationAddress }}</span>
                </p>
              </div>
            </div>

            <!-- Call Button -->
            <a
              v-if="details.hasContact"
              :href="`tel:${details.customerContact}`"
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-brand-700 transition-colors hover:bg-blue-100 hover:text-brand-800"
              aria-label="Gọi cho khách hàng"
            >
              <PhoneCall :size="12" aria-hidden="true" />
              <span>Gọi</span>
            </a>
          </div>
        </div>

        <!-- Card 2: Kỹ thuật viên -->
        <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
          <div class="flex items-center gap-2 text-ink-900 font-semibold text-sm mb-3.5">
            <Wrench :size="16" class="text-brand-600" aria-hidden="true" />
            <span>Kỹ thuật viên</span>
          </div>

          <!-- When technician is assigned -->
          <div v-if="details.assignedTechnician" class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-3 min-w-0">
              <!-- Avatar -->
              <div class="relative shrink-0">
                <img
                  v-if="details.assignedTechnician.avatarUrl"
                  :src="details.assignedTechnician.avatarUrl"
                  alt="Avatar kỹ thuật viên"
                  class="h-12 w-12 rounded-full object-cover border border-ink-200"
                />
                <div
                  v-else
                  class="flex h-12 w-12 items-center justify-center rounded-full border border-ink-200 bg-ink-100 font-bold text-ink-700 text-sm"
                >
                  {{ details.technicianLetters }}
                </div>
              </div>

              <!-- Name, Badges, Phone, Rating -->
              <div class="min-w-0 space-y-1">
                <h4 class="font-bold text-ink-900 text-sm sm:text-base leading-tight truncate">
                  {{ details.assignedTechnician.fullName }}
                </h4>

                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                    Kỹ thuật viên
                  </span>
                  <!-- The order read does not always carry the verification state: no chip rather than a vague "no information". -->
                  <span
                    v-if="details.technicianVerificationText"
                    data-testid="technician-verification"
                    class="rounded-full border px-2 py-0.5 text-[11px] font-medium flex items-center gap-1"
                    :class="details.technicianVerified ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-ink-50 border-ink-200 text-ink-600'"
                  >
                    <ShieldCheck v-if="details.technicianVerified" :size="11" aria-hidden="true" />
                    <span>{{ details.technicianVerificationText }}</span>
                  </span>
                </div>

                <p class="font-num text-xs sm:text-sm text-ink-800 font-semibold flex items-center gap-1.5">
                  <Phone :size="13" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>{{ details.assignedTechnician.phoneNumber || 'Chưa có SĐT' }}</span>
                </p>

                <!-- Show real rating only when available from backend -->
                <p v-if="details.technicianScore != null" class="font-num text-xs text-ink-600 flex items-center gap-1 pt-0.5">
                  <Star :size="12" class="fill-amber-400 text-amber-500" aria-hidden="true" />
                  <span class="font-semibold text-ink-900">{{ details.technicianScore }}</span>
                </p>
              </div>
            </div>

            <!-- Call Button -->
            <a
              v-if="details.assignedTechnician.phoneNumber"
              :href="`tel:${details.assignedTechnician.phoneNumber}`"
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-brand-700 transition-colors hover:bg-blue-100 hover:text-brand-800"
              aria-label="Gọi cho kỹ thuật viên"
            >
              <PhoneCall :size="12" aria-hidden="true" />
              <span>Gọi</span>
            </a>
          </div>

          <!-- L02: a cancelled order has no current technician and is no longer being dispatched -->
          <div v-else-if="isOrderCancelled" class="flex flex-col items-center justify-center py-2 text-center space-y-1" data-testid="technician-card-cancelled">
            <div class="flex h-9 w-9 items-center justify-center rounded-full bg-ink-100 text-ink-400">
              <User :size="18" aria-hidden="true" />
            </div>
            <p class="text-xs font-semibold text-ink-800">Đơn đã huỷ</p>
            <p class="text-[11px] text-ink-500">
              {{ isAdminOrSm && canReadAssignmentHistory ? 'Không còn thợ phụ trách. Xem khối Thợ từng phụ trách bên dưới.' : 'Không còn thợ phụ trách.' }}
            </p>
          </div>

          <!-- When technician is NOT assigned -->
          <div v-else class="flex flex-col items-center justify-center py-2 text-center space-y-1">
            <div class="flex h-9 w-9 items-center justify-center rounded-full bg-ink-100 text-ink-400">
              <User :size="18" aria-hidden="true" />
            </div>
            <p class="text-xs font-semibold text-ink-800">Chưa phân công kỹ thuật viên</p>
            <p class="text-[11px] text-ink-500">Đang trong quá trình điều phối thợ</p>
          </div>
        </div>

        <!-- Card 3: Lịch hẹn -->
        <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
          <div class="flex items-center gap-2 text-ink-900 font-semibold text-sm mb-3.5">
            <Calendar :size="16" class="text-brand-600" aria-hidden="true" />
            <span>Lịch hẹn</span>
          </div>

          <dl class="space-y-2 text-xs sm:text-sm">
            <div class="flex items-center justify-between gap-2">
              <dt class="text-ink-500">Hẹn</dt>
              <dd class="whitespace-nowrap font-num font-semibold text-ink-900">
                {{ order.scheduledAt ? vnDateTimeString(order.scheduledAt) : 'Chưa xếp lịch' }}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-2">
              <dt class="text-ink-500">Tạo lúc</dt>
              <dd class="whitespace-nowrap font-num text-ink-800 font-medium">
                {{ order.createdAt ? vnDateTimeString(order.createdAt) : '—' }}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-2">
              <dt class="text-ink-500">Cập nhật</dt>
              <dd class="whitespace-nowrap font-num text-ink-800 font-medium">
                {{ order.updatedAt ? vnDateTimeString(order.updatedAt) : '—' }}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <OrderAssignmentHistoryPanel
        v-if="isAdminOrSm && canReadAssignmentHistory"
        class="animate-slide-up-delay-1"
        :order-id="order.id"
        :access-token="authStore.token"
        :session-key="staffSessionKey"
        :can-read="canReadAssignmentHistory"
        :refresh-key="assignmentHistoryRefreshKey"
      />

      <!-- Cancel Dialog Modal -->
      <Transition name="fh-modal">
        <div
          v-if="cancelOpen"
          class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/45 p-4"
          @click.self="cancelBusy || closeCancel()"
          @keydown="onCancelKeydown"
        >
          <section
            class="fh-modal-panel w-full max-w-lg space-y-4 rounded-2xl border border-ink-200 bg-white p-5 shadow-(--shadow-e3) sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-cancel-title"
            data-testid="order-cancel-dialog"
          >
            <h2 id="order-cancel-title" class="text-base font-semibold text-ink-900">Huỷ đơn {{ order.code }}</h2>
            <p class="text-sm text-ink-600">Đơn sẽ kết thúc, kỹ thuật viên rời đơn. Huỷ bởi quản lý không trừ điểm uy tín của khách hay thợ.</p>
            <p v-if="delayNoticeText" data-testid="order-cancel-delay-warning" class="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-800">
              {{ delayNoticeText }} Hãy liên hệ khách trước khi huỷ.
            </p>
            <CancelPreviewSummary
              :preview="cancelPreview.preview.value"
              :state="cancelPreview.state.value"
              :stale="cancelPreview.stale.value"
              audience="staff"
              :on-behalf="cancelForCustomer"
            />
            <label class="flex flex-col gap-1.5 text-sm font-medium text-ink-700">Lý do huỷ (10–2.000 ký tự)
              <textarea ref="cancelReasonInput" v-model="cancelReason" :disabled="cancelBusy" rows="3" maxlength="2000" :class="consoleTextarea" data-testid="order-cancel-reason" />
            </label>
            <label class="flex items-start gap-2.5 text-sm text-ink-700">
              <input
                v-model="cancelForCustomer"
                type="checkbox"
                class="mt-0.5 h-4 w-4 shrink-0 rounded border-ink-300 accent-brand-600"
                data-testid="order-cancel-for-customer"
              />
              <span>
                <span class="font-medium text-ink-900">Huỷ theo yêu cầu của khách</span>
                <span class="block text-xs text-ink-500">Thợ đã check-in thì có thể cấp Priority Boost cho thợ ở trang Huỷ đơn.</span>
              </span>
            </label>
            <Transition name="fh-fade-slide">
              <p v-if="cancelError" class="text-sm text-danger-700" role="alert">{{ cancelError }}</p>
            </Transition>
            <div class="flex justify-end gap-2 border-t border-ink-100 pt-3">
              <FhButton variant="ghost" size="md" :disabled="cancelBusy" @click="closeCancel">Quay lại</FhButton>
              <FhButton variant="danger" size="md" :loading="cancelBusy" :disabled="cancelBusy || cancelPreview.pending.value || cancelPreview.locked.value" data-testid="order-cancel-confirm" @click="submitCancel">Huỷ đơn</FhButton>
            </div>
          </section>
        </div>
      </Transition>

      <GroupStopIncidentsPanel :key="`group:${order.id}`" :order-id="order.id" :group-id="order.visitGroupId ?? null" />
      <div id="staff-finance-audit-panel">
        <StoppedWorkFinancePanel :key="order.id" :order-id="order.id" />
      </div>

      <!-- Main Layout: 2 Columns (2/3 Left, 1/3 Right) -->
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <!-- LEFT COLUMN: Nội dung đơn hàng & Báo giá (col-span-2) -->
        <div class="space-y-6 lg:col-span-2">
          <!-- Card: Nội dung đơn hàng -->
          <div class="rounded-2xl border border-ink-100 bg-white p-5 sm:p-6 shadow-xs space-y-5">
            <h2 class="text-lg font-bold text-ink-950">Nội dung đơn hàng</h2>

            <!-- Service Banner Box -->
            <div class="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center rounded-2xl bg-blue-50/50 p-4 border border-blue-100/70">
              <div class="flex items-center gap-3.5 min-w-0">
                <!-- Appliance Icon / Service 3D Artwork -->
                <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-blue-200/60 bg-white shadow-xs overflow-hidden p-1.5">
                  <img
                    v-if="serviceArtworkUrl && !artworkError"
                    :src="serviceArtworkUrl"
                    :alt="details.serviceTitle"
                    class="h-full w-full object-contain select-none pointer-events-none"
                    loading="lazy"
                    @error="artworkError = true"
                  />
                  <component v-else :is="categoryIconComponent" class="h-6 w-6 text-brand-600" aria-hidden="true" />
                </div>

                <!-- Service Title & Category Breadcrumb -->
                <div class="min-w-0">
                  <h3 class="font-bold text-ink-950 text-base leading-snug [overflow-wrap:anywhere]">
                    {{ details.serviceTitle }}
                  </h3>
                  <p class="text-xs text-ink-500 font-medium mt-0.5 [overflow-wrap:anywhere]">
                    {{ categoryName }} &gt; {{ details.serviceTitle }}
                  </p>
                </div>
              </div>

              <!-- Pricing Mode Badge -->
              <span class="shrink-0 rounded-lg bg-blue-100/70 text-brand-800 border border-blue-200 px-3 py-1 text-xs font-semibold whitespace-nowrap">
                {{ pricingModeLabel }}
              </span>
            </div>

            <!-- Detail Rows with Icons -->
            <div class="space-y-3.5 text-sm">
              <!-- Mô tả sự cố -->
              <div class="flex flex-col items-start gap-1 sm:flex-row sm:gap-4">
                <div class="sm:w-44 shrink-0 font-semibold text-ink-800 flex items-center gap-2">
                  <FileText :size="15" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Mô tả sự cố</span>
                </div>
                <div class="min-w-0 flex-1 text-ink-900 leading-relaxed">
                  {{ details.serviceProblem.trim() || 'Chưa có thông tin' }}
                </div>
              </div>

              <!-- Phạm vi công việc -->
              <div class="flex flex-col items-start gap-1 sm:flex-row sm:gap-4">
                <div class="sm:w-44 shrink-0 font-semibold text-ink-800 flex items-center gap-2">
                  <ShieldCheck :size="15" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Phạm vi công việc</span>
                </div>
                <div class="min-w-0 flex-1 text-ink-900 leading-relaxed">
                  {{ details.workScope.trim() || 'Chưa có thông tin' }}
                </div>
              </div>

              <!-- Ghi chú khách hàng -->
              <div class="flex flex-col items-start gap-1 sm:flex-row sm:gap-4">
                <div class="sm:w-44 shrink-0 font-semibold text-ink-800 flex items-center gap-2">
                  <MessageSquare :size="15" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Ghi chú khách hàng</span>
                </div>
                <div class="min-w-0 flex-1 text-ink-900 leading-relaxed">
                  {{ details.specialNote.trim() || 'Chưa có ghi chú' }}
                </div>
              </div>
            </div>

            <!-- Customer Images Section -->
            <div class="space-y-3 pt-3 border-t border-ink-100">
              <h3 class="text-sm font-bold text-ink-900">
                Hình ảnh khách cung cấp ({{ totalMediaCount }})
              </h3>

              <!-- Full private signed media viewer (thumbnails + zoom modal) -->
              <BookingMediaViewer
                v-if="bookingForMedia && bookingMedia.length > 0"
                :booking-id="bookingMediaBookingId"
                :media="bookingMedia"
                embedded
              />

              <!-- Fallback if direct URLs exist without booking object -->
              <div v-else-if="fallbackMedia.length > 0" class="grid grid-cols-3 gap-3 sm:grid-cols-4">
                <article
                  v-for="(img, idx) in fallbackMedia"
                  :key="img.id || idx"
                  class="aspect-square overflow-hidden rounded-xl border border-ink-200 bg-ink-50 relative group cursor-pointer"
                  @click="selectedFallbackImage = img.url"
                >
                  <img
                    v-if="img.url"
                    :src="img.url"
                    :alt="`Ảnh khách cung cấp ${idx + 1}`"
                    class="h-full w-full object-cover transition-transform group-hover:scale-105"
                  />
                  <div v-else class="flex h-full items-center justify-center text-xs text-ink-400">
                    Ảnh đính kèm
                  </div>
                  <span class="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white shadow-xs">
                    <ZoomIn :size="13" aria-hidden="true" />
                  </span>
                </article>
              </div>

              <!-- Empty media state -->
              <div v-else class="rounded-xl border border-dashed border-ink-200 bg-ink-25/50 p-6 text-center text-xs text-ink-400">
                Khách hàng không đính kèm hình ảnh hoặc video cho đơn này.
              </div>
            </div>
          </div>

          <!-- Card: Bằng chứng tại hiện trường (check-in, khuôn mặt, ảnh trước/sau) -->
          <section v-if="isAdminOrSm" class="rounded-2xl border border-ink-100 bg-white p-5 sm:p-6 shadow-xs space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 pb-3">
              <div class="flex items-center gap-2 text-ink-900 font-bold text-base">
                <Camera :size="18" class="text-brand-600 shrink-0" aria-hidden="true" />
                <h3>Bằng chứng tại hiện trường</h3>
              </div>
              <span v-if="photosState === 'ready'" class="rounded-full bg-ink-100 px-2.5 py-0.5 font-num text-xs font-semibold text-ink-700">
                {{ fieldEvidenceCount }} ảnh
              </span>
            </div>

            <p v-if="arrivalState === 'loading'" role="status" class="text-sm text-ink-600">Đang tải dữ liệu check-in…</p>
            <p v-else-if="arrivalState === 'error'" role="alert" class="text-sm text-ink-700">
              Chưa tải được dữ liệu check-in.
              <button type="button" data-testid="retry-arrival-proof" class="ml-1 font-medium text-brand-700 hover:underline" @click="loadEvidence('arrival')">Thử lại</button>
            </p>
            <dl v-else class="grid gap-3 sm:grid-cols-3">
              <div class="rounded-xl border border-ink-100 bg-ink-25/70 px-3.5 py-3 space-y-1.5">
                <dt class="flex items-center gap-1.5 text-xs font-medium text-ink-500">
                  <MapPin :size="14" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Check-in GPS</span>
                </dt>
                <dd class="flex flex-wrap items-center gap-2">
                  <template v-if="arrivalProof?.checkIn">
                    <FhStatusPill
                      :status="checkinResultPillStatus(arrivalProof.checkIn.result)"
                      :label="CHECKIN_RESULT_LABELS[arrivalProof.checkIn.result] ?? arrivalProof.checkIn.result"
                    />
                    <span class="font-num text-xs font-medium text-ink-600">
                      {{ vnDateTimeString(arrivalProof.checkIn.checkedInAt) }}
                    </span>
                  </template>
                  <span v-else class="text-sm font-medium text-ink-400">Chưa check-in</span>
                </dd>
              </div>

              <div class="rounded-xl border border-ink-100 bg-ink-25/70 px-3.5 py-3 space-y-1.5">
                <dt class="flex items-center gap-1.5 text-xs font-medium text-ink-500">
                  <ShieldCheck :size="14" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Cách địa chỉ / sai số GPS</span>
                </dt>
                <dd>
                  <span v-if="arrivalProof?.checkIn" class="font-num text-sm font-bold text-ink-950">
                    {{ arrivalProof.checkIn.distanceMeters == null ? '—' : Math.round(arrivalProof.checkIn.distanceMeters) + ' m' }}
                    / {{ Math.round(arrivalProof.checkIn.accuracyMeters) }} m
                  </span>
                  <span v-else class="text-sm font-medium text-ink-400">—</span>
                </dd>
              </div>

              <div class="rounded-xl border border-ink-100 bg-ink-25/70 px-3.5 py-3 space-y-1.5">
                <dt class="flex items-center gap-1.5 text-xs font-medium text-ink-500">
                  <User :size="14" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Khuôn mặt check-in</span>
                </dt>
                <dd class="flex flex-wrap items-center gap-2">
                  <template v-if="arrivalProof?.face">
                    <span v-if="arrivalProof.face.similarity != null" class="font-num text-sm font-bold text-ink-950">
                      {{ arrivalProof.face.similarity }}% khớp
                    </span>
                    <FhStatusPill
                      v-if="arrivalProof.face.status !== 'retake'"
                      :status="checkinFaceStatusPill(arrivalProof.face.status).status"
                      :label="checkinFaceStatusPill(arrivalProof.face.status).label"
                    />
                    <FhStatusPill v-else status="PENDING_APPROVAL" label="Yêu cầu chụp lại" />
                  </template>
                  <span v-else-if="evidenceOf('checkin_face').length" class="text-sm font-medium text-ink-600" data-testid="checkin-face-unscored">Đã chụp, chưa có kết quả đối chiếu</span>
                  <span v-else class="text-sm font-medium text-ink-400">Chưa có</span>
                </dd>
              </div>
            </dl>

            <p v-if="photosState === 'loading'" role="status" class="text-sm text-ink-600">Đang tải ảnh hiện trường…</p>
            <p v-else-if="photosState === 'error'" role="alert" class="text-sm text-ink-700">
              Chưa tải được ảnh hiện trường.
              <button type="button" data-testid="retry-order-evidence" class="ml-1 font-medium text-brand-700 hover:underline" @click="loadEvidence('photos')">Thử lại</button>
            </p>
            <div v-else class="space-y-4 pt-1">
              <div
                v-for="group in [
                  { title: 'Ảnh khuôn mặt check-in', items: evidenceOf('checkin_face') },
                  { title: 'Ảnh trước khi sửa', items: evidenceOf('before') },
                  { title: 'Ảnh sau khi sửa', items: evidenceOf('after') },
                ]"
                :key="group.title"
                class="space-y-2.5 border-t border-ink-100 pt-3.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <h4 class="text-sm font-bold text-ink-900">
                    {{ group.title }} <span class="font-num font-semibold text-ink-500">({{ group.items.length }})</span>
                  </h4>
                </div>
                <div v-if="group.items.length" class="grid grid-cols-3 gap-3 sm:grid-cols-5">
                  <button
                    v-for="(item, idx) in group.items"
                    :key="item.id"
                    type="button"
                    class="group relative aspect-square cursor-pointer overflow-hidden rounded-xl border border-ink-200 bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    :aria-label="`Xem ${group.title.toLowerCase()} ${idx + 1}`"
                    @click="selectedFallbackImage = item.mediaUrl"
                  >
                    <img
                      :src="item.mediaUrl"
                      :alt="`${group.title} ${idx + 1}`"
                      class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span class="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white shadow-xs">
                      <ZoomIn :size="13" aria-hidden="true" />
                    </span>
                  </button>
                </div>
                <div
                  v-else
                  class="flex items-center gap-2 rounded-xl border border-dashed border-ink-200 bg-ink-25/60 px-3.5 py-3 text-xs text-ink-500"
                >
                  <Camera :size="14" class="text-ink-400 shrink-0" aria-hidden="true" />
                  <span>Chưa có ảnh.</span>
                </div>
              </div>
            </div>
          </section>

          <SmPartDeclarationsPanel
            v-if="isAdminOrSm"
            :order-id="order.id"
            :access-token="authStore.token"
            :session-key="staffSessionKey"
            :can-read="canReadPartDeclarations"
            :summary="order.partRecord"
          />

          <SmFinanceTracePanel
            v-if="isAdminOrSm"
            :order-id="order.id"
            :access-token="authStore.token"
            :session-key="staffSessionKey"
            :can-read="canReadFinanceTrace"
            :can-read-support="canReadSupportEvidence"
          />

          <!-- Card: Báo giá & hạng mục thực hiện -->
          <div class="rounded-2xl border border-ink-100 bg-white p-5 sm:p-6 shadow-xs space-y-4">
            <div class="flex items-center justify-between border-b border-ink-100 pb-3">
              <div class="flex items-center gap-2 text-ink-900 font-bold text-base">
                <Receipt :size="18" class="text-brand-600" aria-hidden="true" />
                <span>Báo giá &amp; hạng mục thực hiện</span>
              </div>

              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-900 transition-colors"
                :aria-label="isQuotationCollapsed ? 'Mở rộng báo giá' : 'Thu gọn báo giá'"
                @click="isQuotationCollapsed = !isQuotationCollapsed"
              >
                <ChevronUp v-if="!isQuotationCollapsed" :size="18" aria-hidden="true" />
                <ChevronDown v-else :size="18" aria-hidden="true" />
              </button>
            </div>

            <!-- Table of quotation items -->
            <div v-if="!isQuotationCollapsed" class="overflow-x-auto">
              <table class="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-ink-100 text-xs font-semibold text-ink-600">
                    <th class="py-2.5 pr-3">Hạng mục</th>
                    <th class="py-2.5 px-3">Loại</th>
                    <th class="py-2.5 px-3 text-center">Số lượng</th>
                    <th class="py-2.5 px-3 text-right">Đơn giá</th>
                    <th class="py-2.5 pl-3 text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-ink-50">
                  <tr v-for="(item, idx) in quotationItems" :key="item.id || idx" class="hover:bg-ink-25/60 transition-colors">
                    <td class="py-3 pr-3 font-medium text-ink-900">
                      {{ item.description }}
                    </td>
                    <td class="py-3 px-3 whitespace-nowrap">
                      <span
                        v-if="item.type === 'LABOR'"
                        class="rounded bg-blue-50 px-2 py-0.5 text-xs font-medium text-brand-700"
                      >
                        Nhân công
                      </span>
                      <span
                        v-else
                        class="rounded bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-700"
                      >
                        Linh kiện
                      </span>
                    </td>
                    <td class="py-3 px-3 text-center font-num text-ink-800">
                      {{ item.quantity }}
                    </td>
                    <td class="py-3 px-3 text-right font-num text-ink-800 font-medium">
                      <FhMoney :amount="item.unitPrice" />
                    </td>
                    <td class="py-3 pl-3 text-right font-num font-semibold text-ink-950">
                      <FhMoney :amount="item.lineTotal" />
                    </td>
                  </tr>
                </tbody>
              </table>

              <div v-if="quotationItems.length === 0" class="py-6 text-center text-xs text-ink-400">
                Chưa có hạng mục báo giá.
              </div>

              <div
                v-if="orderAdditionalCosts.length > 0"
                class="mt-4 border-t border-ink-100 pt-4 space-y-3"
                data-testid="order-additional-costs-panel"
              >
                <h3 class="text-xs sm:text-sm font-bold text-ink-900">
                  Chi phí &amp; linh kiện phát sinh ({{ orderAdditionalCosts.length }})
                </h3>
                <ul class="divide-y divide-ink-100 rounded-xl border border-ink-100 bg-ink-25/40">
                  <li v-for="cost in orderAdditionalCosts" :key="cost.id" class="p-3.5 space-y-2 text-xs sm:text-sm">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                      <div class="min-w-0 space-y-0.5">
                        <p class="font-medium text-ink-900 text-pretty">{{ cost.reason }}</p>
                        <p v-if="cost.decidedAt" class="font-num text-xs text-ink-500">Quyết định lúc {{ vnDateTimeString(cost.decidedAt) }}</p>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <FhStatusPill :status="cost.status" :label="costStatusLabel(cost, additionalCostStatusLabels)" />
                        <span class="font-num font-semibold text-ink-950">
                          <FhMoney :amount="Number(cost.totalLaborDelta) + Number(cost.totalPartsDelta)" />
                        </span>
                      </div>
                    </div>
                    <ul v-if="cost.items?.length" class="space-y-1 border-t border-ink-100/80 pt-2 text-xs text-ink-600">
                      <li v-for="item in cost.items" :key="item.id" class="flex items-center justify-between gap-3">
                        <span class="min-w-0 truncate">
                          {{ item.description }} · <span class="font-num">{{ item.quantity }} × <FhMoney :amount="item.unitPrice" /></span>
                        </span>
                        <span class="font-num shrink-0 font-medium text-ink-800"><FhMoney :amount="item.lineTotal" /></span>
                      </li>
                    </ul>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        <!-- RIGHT COLUMN: Chi phí & Lịch sử trạng thái (col-span-1) -->
        <div class="space-y-6">
          <!-- Card: Chi phí -->
          <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs space-y-4">
            <h3 class="font-bold text-ink-950 text-base">Chi phí</h3>

            <dl class="space-y-3 text-xs sm:text-sm">
              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-ink-600">
                  <Wrench :size="15" class="text-ink-400" aria-hidden="true" />
                  <span>Tiền công</span>
                </dt>
                <dd class="font-num font-semibold text-ink-900">
                  <FhMoney :amount="order.laborTotal" />
                </dd>
              </div>

              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-ink-600">
                  <Package :size="15" class="text-ink-400" aria-hidden="true" />
                  <span>Linh kiện</span>
                </dt>
                <dd class="font-num font-semibold text-ink-900">
                  <FhMoney :amount="order.partsTotal" />
                </dd>
              </div>

              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-ink-600">
                  <Tag :size="15" class="text-ink-400" aria-hidden="true" />
                  <span>Phụ phí</span>
                </dt>
                <dd class="font-num font-semibold text-ink-900">
                  <FhMoney :amount="0" />
                </dd>
              </div>

              <!-- Total Highlight Box -->
              <div class="rounded-xl bg-blue-50/80 p-3.5 border border-blue-100 flex items-center justify-between gap-3 pt-3">
                <dt class="font-bold text-ink-900 text-sm">Tổng thanh toán</dt>
                <dd class="font-num text-lg font-bold text-brand-700">
                  <FhMoney :amount="order.grandTotal" emphasis />
                </dd>
              </div>
            </dl>
          </div>

          <!-- Card: Lịch sử trạng thái -->
          <div class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs space-y-4">
            <h3 class="font-bold text-ink-950 text-base">Lịch sử trạng thái</h3>

            <!-- FhTimeline component with steps, green checkmarks and current badge -->
            <FhTimeline v-if="timelineSteps.length > 0" :steps="timelineSteps" />
            <p v-else class="text-sm text-ink-500">Chưa có lịch sử trạng thái.</p>

            <!-- Raw Reason accordion for staff inspection & compliance with tests -->
            <div v-if="isStaffMediaViewerAllowed && timelineEntries.length" class="mt-4 space-y-2.5 border-t border-ink-100 pt-4">
              <div class="flex items-center justify-between gap-2">
                <p class="text-xs font-semibold text-ink-600">Lý do gốc do hệ thống ghi nhận</p>
                <span class="rounded-full bg-ink-100 px-2 py-0.5 font-num text-[11px] font-semibold text-ink-600">
                  {{ timelineEntries.length }}
                </span>
              </div>
              <details
                v-for="(entry, index) in timelineEntries"
                :key="`reason-${entry.status}-${index}`"
                class="group min-w-0 overflow-hidden rounded-xl border border-ink-100 bg-ink-25/70 transition-colors open:border-brand-200 open:bg-brand-50/30"
              >
                <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold text-ink-700 hover:text-brand-700 transition-colors select-none [&::-webkit-details-marker]:hidden">
                  <span class="flex min-w-0 items-center gap-2">
                    <FileText :size="14" class="shrink-0 text-brand-600" aria-hidden="true" />
                    <span class="truncate">Xem lý do gốc · <span class="font-num">{{ index + 1 }}</span></span>
                  </span>
                  <ChevronDown
                    :size="15"
                    class="shrink-0 text-ink-400 transition-transform duration-200 group-open:rotate-180 group-open:text-brand-600"
                    aria-hidden="true"
                  />
                </summary>
                <div class="min-w-0 border-t border-ink-100/80 bg-white/90 px-3 py-2.5 text-xs sm:text-sm text-ink-700">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <span class="font-semibold text-ink-900">Mục <span class="font-num">{{ index + 1 }}</span> · {{ orderStatusLabel(entry.status) }}</span>
                    <span v-if="entry.timestamp" class="font-num text-xs text-ink-500">{{ vnDateTimeString(entry.timestamp) }}</span>
                  </div>
                  <p class="mt-1.5 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere] text-ink-700">{{ entry.title }}</p>
                </div>
              </details>
            </div>
          </div>
        </div>
      </div>

      <!-- Fallback Lightbox Modal for standalone images -->
      <Teleport to="body">
        <div
          v-if="selectedFallbackImage"
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          @click.self="selectedFallbackImage = null"
        >
          <div class="relative max-h-[90vh] max-w-[90vw]">
            <img :src="selectedFallbackImage" alt="Ảnh phóng to" class="max-h-[85vh] max-w-full rounded-xl object-contain shadow-2xl" />
            <button
              type="button"
              class="absolute -top-10 right-0 text-white font-bold text-sm bg-white/20 hover:bg-white/30 px-3 py-1 rounded-full"
              @click="selectedFallbackImage = null"
            >
              Đóng
            </button>
          </div>
        </div>
      </Teleport>
    </template>
  </div>
</template>
