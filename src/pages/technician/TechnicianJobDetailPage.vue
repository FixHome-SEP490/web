<script setup lang="ts">
import { readSupportCaseIdQuery, useOrderSupportAnchor } from '../../composables/useOrderSupportAnchor';
import OrderWarrantyLinks from '../../components/common/OrderWarrantyLinks.vue';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import TechnicianPrivateNote from '../../components/technician/TechnicianPrivateNote.vue';
import InspectionFeeCollectCard from '../../components/technician/InspectionFeeCollectCard.vue';
import CancellationNote from '../../components/common/CancellationNote.vue';
import TechnicianGuaranteeNote from '../../components/common/TechnicianGuaranteeNote.vue';
import GuaranteeIndicator from '../../components/technician/GuaranteeIndicator.vue';
import QuoteDeclinedActions from '../../components/technician/QuoteDeclinedActions.vue';
import QuoteDisputeNotice from '../../components/common/QuoteDisputeNotice.vue';
import QuoteReportDialog from '../../components/common/QuoteReportDialog.vue';
import type { QuoteReportResult } from '../../api/quote-dispute.api';
import { canSendCostAgain, canTechnicianReportCost, costStatusLabel, isCostUnderReview } from '../../utils/extra-cost-dispute';
import { invoiceGuaranteeLines, readQuoteDeclined, readTechnicianGuarantee } from '../../utils/guarantee';
import CustomerHighRiskBadge from '../../components/technician/CustomerHighRiskBadge.vue';
import { cancelledInspectionInvoice, readVisitInspectionFee } from '../../utils/inspection-fee';
import { canDepartNow, sessionLabel } from '../../utils/booking-session';
import TechnicianJobStepper from '../../components/technician/TechnicianJobStepper.vue';
import { VISIT_DEVICE_ARRIVED_LABEL } from '../../utils/visit-arrival';
import { computed, ref, reactive, provide, onMounted, onUnmounted, watch, onBeforeUnmount, nextTick, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import {
  ArrowLeft,
  MapPin,
  Camera,
  CheckCircle2,
  Circle,
  Sparkles,
  Phone,
  Plus,
  Trash2,
  Navigation,
  MessageSquare,
  Loader2,
  X,
  RefreshCw,
  AlertTriangle,
  ShieldCheck,
  MoreHorizontal,
  ChevronDown,
  Calendar,
  Star,
  Banknote,
  Smartphone,
  Flag,
  Ban,
  FileText,
  ScanFace,
  Info,
} from 'lucide-vue-next';
import {
  FhButton,
  FhCard,
  FhStatusPill,
  FhMoney,
  FhSkeleton,
  BookingMediaViewer,
} from '../../components';
import {
  ordersApi,
  OVERRUN_REASONS,
  type OverrunReasonCode,
  historicalPill,
  isHistoricalOrder,
  historicalCancelNote,
  type HistoricalOrderItem,
  type ServiceOrderItem,
  type QuotationItemPayload,
  type AdditionalCostRecord,
  type ExtraCostItemPayload,
  type EvidencePhase,
  type EvidenceType,
} from '../../api/orders.api';
import FailedRepairDialog from '../../components/technician/FailedRepairDialog.vue';
import ExtraCostProposalForm from '../../components/technician/ExtraCostProposalForm.vue';
import DelayReportDialog from '../../components/technician/DelayReportDialog.vue';
import { createGroupStopPort, type GroupStopResult } from '../../api/group-stop.api';
import CannotContinueDialog from '../../components/technician/CannotContinueDialog.vue';
import { createCannotContinuePort, type CustomerContinuation } from '../../api/platform-continuation.api';
import { failedRepairKey, uploadFailedRepairEvidence } from '../../api/failed-repair.api';
import { createTechnicianFailedRepairPort } from '../../api/technician-failed-repair.api';
import { VISIT_DEVICE_LIMIT, visitGroupsApi, type VisitCheckout } from '../../api/visit-groups.api';
import { cashIntentsApi, type CashIntentCapability, type CashIntentScopeKind } from '../../api/cash-intents.api';
import { bookingsApi, isFullBookingWithMedia, type BookingItem, type BookingMedia } from '../../api/bookings.api';
import { fundedCheckoutApi, NoActiveFundedCashReservationError, type FundedCashReservation, type FundedCashScope } from '../../api/funded-checkout.api';
import { reviewsApi, type Review } from '../../api/reviews.api';
import { useChatStore } from '../../stores/chat.store';
import OrderComplaintPanel from '../../components/customer/OrderComplaintPanel.vue';
import PartySupportChat from '../../components/support/PartySupportChat.vue';
import AiSummaryDialog from '../../components/technician/AiSummaryDialog.vue';
import TechnicianHistoricalAppeal from '../../components/technician/TechnicianHistoricalAppeal.vue';
import CameraCapture from '../../components/technician/CameraCapture.vue';
import TechnicianVisitDeviceNavigator from '../../components/technician/TechnicianVisitDeviceNavigator.vue';
import RoutePreviewCard from '../../components/technician/RoutePreviewCard.vue';
import TravelRouteSection from '../../components/common/TravelRouteSection.vue';
import CancelPreviewSummary from '../../components/common/CancelPreviewSummary.vue';
import { cancelPreviewApi } from '../../api/cancel-preview.api';
import { useCancelPreview } from '../../composables/useCancelPreview';
import { getBestPosition } from '../../utils/best-position';
import { useQueryClient } from '@tanstack/vue-query';
import { useCacheUpdates, useCachedQuery } from '../../composables/useCachedQuery';
import { affectedBy, queryKeys } from '../../lib/query-keys';
import { afterRunningRead, onOrderChange, onResync, whileOffline } from '../../services/live-updates';
import type { OrderChangeKind } from '../../services/chat-socket.service';
import { billingAmount, orderBilling } from '../../utils/order-billing';
import { isAwaitingNewQuotation, isQuotationUnderReview } from '../../utils/quotation-decision';
import { userFacingError } from '../../utils/user-facing-error';
import { allowedComplaintTypes } from '../../utils/order-complaint';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';
import { getHttpStatus } from '../../api/client';
import { projectTechnicianVisitDeviceStatus, type TechnicianVisitDeviceStatus } from '../../utils/technician-visit-device-status';
import { summarizeTechnicianVisitInvoices } from '../../utils/technician-visit-invoice';

const route = useRoute();
/** A04: the support case a notification or receipt points to; only an id-shaped value is passed on. */
const linkedSupportCaseId = computed(() => readSupportCaseIdQuery(route.query?.supportCaseId));
const router = useRouter();
const chatStore = useChatStore();
let jobId = String(route.params.id ?? '');
const jobIdRef = ref(jobId);
const cache = useCacheUpdates();
const queryClient = useQueryClient();

const actionLoading = ref(false);
const job = ref<ServiceOrderItem | null>(null);
const cannotContinuePort = createCannotContinuePort();
const groupStopPort = createGroupStopPort();
const cannotContinueOpen = ref(false);
const interruptionByOrder = ref<Record<string, CustomerContinuation>>({});
const recordedInterruption = computed(() => interruptionByOrder.value[jobIdRef.value] ?? null);
const workStopped = computed(() => job.value?.workStopped === true || job.value?.operationalDisposition === 'STOPPED' || recordedInterruption.value?.workStopped === true);
provide(failedRepairKey, createTechnicianFailedRepairPort());
// Re-evaluated every 30 s so the depart button lights up on time without a reload.
const nowTick = ref(Date.now());
const nowTimer = setInterval(() => { nowTick.value = Date.now(); }, 30_000);
onBeforeUnmount(() => clearInterval(nowTimer));
const isFixedPriceOrder = computed(() => String(job.value?.pricingMode ?? '').toLowerCase() === 'fixed_price');
/**
 * One device of a visit of several devices (PO 21/10/2026): even at a fixed
 * price it is quoted on site and approved by the customer; the visit is paid
 * once, cash included, and left as a whole.
 */
const visitGroupId = computed(() => job.value?.visitGroupId ?? null);
// A fixed-price order, alone or in a visit, has no official quotation: the listed price is the price (PO 04/12/2026).
const skipsQuote = computed(() => isFixedPriceOrder.value);
const visitCheckout = ref<VisitCheckout | null>(null);
const historicalSiblingLinks = ref<Array<{ id: string; sequence: number }>>([]);
const cashIntentCapability = ref<CashIntentCapability | null>(null);
const cashFirstEnabled = computed(() => cashIntentCapability.value?.cashFirstEnabled === true);
const cashIntent = computed(() => cashIntentCapability.value?.intent ?? null);
const cashReceiveCommandId = ref<string | null>(null);
let cashIntentScopeKey = '';
let cashIntentReadVersion = 0;
let cashIntentReadInFlight: { key: string; version: number; promise: Promise<void> } | null = null;
let visitCheckoutReadVersion = 0;
let prefetchedVisitGroupId: string | null = null;
let visitPrefetchEpoch = 0;
const prefetchedVisitOrderIds = new Set<string>();
const siblingOrderPrefetches = new Map<string, Promise<void>>();
const visitChildBundles = ref<Record<string, TechnicianJobBundle>>({});

function clearPrefetchedVisitOrders() {
  visitPrefetchEpoch += 1;
  for (const orderId of prefetchedVisitOrderIds) {
    queryClient.removeQueries({ queryKey: queryKeys.orders.technicianDetail(orderId), exact: true });
  }
  prefetchedVisitOrderIds.clear();
  siblingOrderPrefetches.clear();
  visitChildBundles.value = {};
  prefetchedVisitGroupId = null;
}
const stopVisitCacheSessionListener = queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'removed') return;
  const removedKey = event.query.queryKey;
  if (removedKey.length === 3 && removedKey[0] === 'orders'
    && removedKey[1] === 'technician-detail' && removedKey[2] === jobIdRef.value) {
    // clearQueryCache() runs on logout/account switch; invalidate in-flight
    // sibling reads too, so a late response cannot repopulate the new session.
    clearPrefetchedVisitOrders();
    historicalSiblingLinks.value = [];
    cannotContinuePort.reset();
    groupStopPort.reset();
    cannotContinueOpen.value = false;
    interruptionByOrder.value = {};
  }
});

function prefetchVisitSiblingOrders(checkout: VisitCheckout, activeOrderId: string, groupId: string) {
  const deviceOrderIds = [...checkout.devices]
    .sort((a, b) => a.sequence - b.sequence)
    .slice(0, VISIT_DEVICE_LIMIT)
    .flatMap((device) => device.serviceOrderId?.trim() ? [device.serviceOrderId.trim()] : []);
  for (const orderId of deviceOrderIds) {
    if (orderId !== activeOrderId) prefetchedVisitOrderIds.add(orderId);
  }

  const siblingOrderIds = [...new Set(deviceOrderIds)].filter((orderId) => orderId !== activeOrderId);
  for (const orderId of siblingOrderIds) {
    const key = queryKeys.orders.technicianDetail(orderId);
    const cached = queryClient.getQueryData<TechnicianJobBundle>(key);
    if (cached && (cached.job?.id === orderId || cached.historical?.id === orderId)) {
      cacheVisitChildBundle(orderId, cached, groupId);
      continue;
    }
    const prefetchKey = `${groupId}:${orderId}`;
    if (siblingOrderPrefetches.has(prefetchKey)) continue;
    const requestEpoch = visitPrefetchEpoch;

    const request = (async () => {
      try {
        const bundle = await fetchJobBundle(orderId);
        if (requestEpoch !== visitPrefetchEpoch || visitGroupId.value !== groupId || prefetchedVisitGroupId !== groupId) return;
        if (!bundle.job && !bundle.historical) {
          queryClient.removeQueries({ queryKey: key, exact: true });
          prefetchedVisitOrderIds.delete(orderId);
          return;
        }
        queryClient.setQueryData(key, bundle);
        cacheVisitChildBundle(orderId, bundle, groupId);
      } catch (error) {
        if (requestEpoch !== visitPrefetchEpoch || visitGroupId.value !== groupId || prefetchedVisitGroupId !== groupId) return;
        if (getHttpStatus(error) === 403) clearPrefetchedVisitOrders();
      }
    })();
    siblingOrderPrefetches.set(prefetchKey, request);
    void request.finally(() => {
      if (siblingOrderPrefetches.get(prefetchKey) === request) siblingOrderPrefetches.delete(prefetchKey);
    });
  }
}
// "Không sửa được" (PO 21/10/2026): one quick step for the technician.
const repairFailedOpen = ref(false);
const canReportRepairFailed = computed(() => !recordedInterruption.value && isRepairing.value && !completionRequested.value && !jobInvoice.value
  && (skipsQuote.value || String(job.value?.quotation?.status).toLowerCase() === 'approved'));
function openRepairFailed() {
  if (!canReportRepairFailed.value) return;
  moreOpen.value = false;
  repairFailedOpen.value = true;
}
async function repairFailureReported() {
  repairFailedOpen.value = false;
  void cache.refresh(affectedBy.orderChange);
  toast.success('Đã ghi nhận kết quả không sửa được.');
  await loadJob(jobIdRef.value, { silent: true });
}

let visitCheckoutReadInFlight: { orderId: string; groupId: string; promise: Promise<void> } | null = null;
async function loadVisitCheckout() {
  const groupId = visitGroupId.value;
  const orderId = jobIdRef.value;
  if (!groupId) {
    visitCheckout.value = null;
    clearPrefetchedVisitOrders();
    return;
  }
  if (visitCheckoutReadInFlight?.orderId === orderId && visitCheckoutReadInFlight.groupId === groupId) {
    return visitCheckoutReadInFlight.promise;
  }
  const version = ++visitCheckoutReadVersion;
  if (prefetchedVisitGroupId && prefetchedVisitGroupId !== groupId) {
    clearPrefetchedVisitOrders();
    visitCheckout.value = null;
  }
  prefetchedVisitGroupId = groupId;
  const request = (async () => {
    const result = await visitGroupsApi.checkout(groupId).catch((error) => {
      if (getHttpStatus(error) === 403 && version === visitCheckoutReadVersion && orderId === jobIdRef.value && groupId === visitGroupId.value) {
        clearPrefetchedVisitOrders();
        visitCheckout.value = null;
      }
      return null;
    });
    if (version !== visitCheckoutReadVersion || orderId !== jobIdRef.value || groupId !== visitGroupId.value) return;
    visitCheckout.value = result?.visitGroupId === groupId ? result : null;
    if (visitCheckout.value) {
      if (visitCheckout.value.ready) declaredCashAmount.value = invoiceGuaranteeLines(visitCheckout.value)?.due ?? visitCheckout.value.total;
      prefetchVisitSiblingOrders(visitCheckout.value, orderId, groupId);
    }
  })();
  visitCheckoutReadInFlight = { orderId, groupId, promise: request };
  try {
    await request;
  } finally {
    if (visitCheckoutReadInFlight?.promise === request) visitCheckoutReadInFlight = null;
  }
}
const fixedPriceTotal = computed(() => {
  const unit = job.value?.fixedUnitPrice;
  if (typeof unit !== 'number' || !Number.isFinite(unit)) return null;
  return unit * Math.max(1, Number(job.value?.quantity ?? 1));
});
const historicalJob = ref<HistoricalOrderItem | null>(null);
// A06: a support link also lands on the card when the order is already in the technician's history.
useOrderSupportAnchor(computed(() => job.value ?? historicalJob.value));

// ── Inspection fee to collect after the customer refused this technician's quote ──
// Backend allows the reads/declaration only to the quoting technician while unpaid; 403 means nothing to collect.
const inspectionCollect = ref<{ orderId: string; grandTotal: number } | null>(null);
/** A visit's fee: the group the order belonged to and its checkout, read for the order now shown. */
const inspectionVisitCheckout = ref<{ orderId: string; checkout: VisitCheckout } | null>(null);
const inspectionCollectState = ref<'idle' | 'sending' | 'declared'>('idle');
const inspectionCollectError = ref('');
const inspectionCollectLoading = ref(false);
const inspectionCollectReadFailed = ref(false);
let inspectionCollectRead = 0;
/** The order and visit last read for the fee, so a retry or a live refresh keeps the visit. */
let inspectionCollectTarget: { orderId: string; groupId: string | null } | null = null;
/** The visit fee due now (active sibling order or remembered group), with the server total. */
const inspectionVisitDue = computed(() => {
  const read = historicalJob.value
    ? (inspectionVisitCheckout.value?.orderId === historicalJob.value.id ? inspectionVisitCheckout.value.checkout : null)
    : visitCheckout.value;
  const total = billingAmount(read?.total);
  if (!read || readVisitInspectionFee(read.inspectionFee)?.status !== 'due' || !total) return null;
  return { groupId: read.visitGroupId, total, pendingCash: !!read.pendingCash };
});
const inspectionCollectAmount = computed(() => inspectionVisitDue.value?.total
  ?? (inspectionCollect.value && inspectionCollect.value.orderId === (historicalJob.value?.id ?? job.value?.id) ? inspectionCollect.value.grandTotal : null));
const inspectionCollectShownState = computed(() => inspectionVisitDue.value?.pendingCash ? 'declared' as const : inspectionCollectState.value);
/** Cash-first (server flag) for the fee's scope, read with the fee; null when the server did not say. */
const inspectionCashFirst = ref<boolean | null>(null);
/** With cash-first on the technician cannot declare cash (Backend 409): the customer pays through the FixHome invoice. */
const inspectionCollectCashFirst = computed(() => historicalJob.value
  ? inspectionCashFirst.value === true
  : cashIntentCapability.value?.cashFirstEnabled === true);

function resetInspectionCollect() {
  ++inspectionCollectRead;
  inspectionCollect.value = null;
  inspectionVisitCheckout.value = null;
  inspectionCashFirst.value = null;
  inspectionCollectState.value = 'idle';
  inspectionCollectError.value = '';
  inspectionCollectLoading.value = false;
  inspectionCollectReadFailed.value = false;
  inspectionCollectTarget = null;
}

/** A cancelled order the technician no longer holds: its unpaid INSPECTION invoice, or its visit's fee. */
async function loadInspectionCollection(orderId: string, groupId: string | null) {
  const read = ++inspectionCollectRead;
  inspectionCollectTarget = { orderId, groupId };
  inspectionCollectLoading.value = true;
  inspectionCollectReadFailed.value = false;
  try {
    if (groupId) {
      const checkout = await visitGroupsApi.checkout(groupId);
      if (read !== inspectionCollectRead) return;
      inspectionVisitCheckout.value = checkout?.visitGroupId === groupId ? { orderId, checkout } : null;
      if (inspectionVisitCheckout.value) await readInspectionCashFirst('VISIT_GROUP', groupId, read);
      return;
    }
    const invoice = await ordersApi.getInvoice(orderId);
    if (read !== inspectionCollectRead) return;
    const fee = cancelledInspectionInvoice('CANCELLED', invoice);
    inspectionCollect.value = fee && !fee.paid ? { orderId, grandTotal: fee.grandTotal } : null;
    if (inspectionCollect.value) {
      const settlement = await ordersApi.getCashSettlement(orderId).catch(() => null);
      if (read === inspectionCollectRead && settlement?.status === 'pending_confirmation') inspectionCollectState.value = 'declared';
      await readInspectionCashFirst('SOLO', orderId, read);
    }
  } catch (error) {
    if (read !== inspectionCollectRead) return;
    // 403/404: not the quoting technician or nothing unpaid, so nothing is shown.
    const status = getHttpStatus(error);
    inspectionCollectReadFailed.value = status !== 403 && status !== 404;
  } finally {
    if (read === inspectionCollectRead) inspectionCollectLoading.value = false;
  }
}

/** The same cash-first signal the job page uses; an unreadable flag is never guessed. */
async function readInspectionCashFirst(scopeKind: CashIntentScopeKind, scopeId: string, read: number) {
  const capability = await cashIntentsApi.get(scopeKind, scopeId).catch(() => null);
  if (read === inspectionCollectRead) inspectionCashFirst.value = capability ? capability.cashFirstEnabled : null;
}

function retryInspectionCollection() {
  const target = inspectionCollectTarget;
  if (target && target.orderId === historicalJob.value?.id) void loadInspectionCollection(target.orderId, target.groupId);
}

async function declareInspectionCash() {
  if (inspectionCollectShownState.value !== 'idle' || inspectionCollectCashFirst.value) return;
  const visit = inspectionVisitDue.value;
  const orderId = historicalJob.value?.id ?? job.value?.id;
  const amount = inspectionCollectAmount.value;
  if (!orderId || !amount) return;
  inspectionCollectState.value = 'sending';
  inspectionCollectError.value = '';
  try {
    if (visit) await visitGroupsApi.declareCash(visit.groupId, visit.total);
    else await ordersApi.declareCashSettlement(orderId, { declaredAmount: amount });
    inspectionCollectState.value = 'declared';
  } catch (error) {
    inspectionCollectState.value = 'idle';
    // A cancelled order or visit the technician no longer holds: the cash-first flag may be unreadable (403), so a 409 is the signal.
    // Read the fee again; still due means cash cannot be declared here and the customer pays through the invoice.
    if (getHttpStatus(error) === 409 && historicalJob.value?.id === orderId) {
      // A visit's fee too, as on mobile: the checkout is read again and a fee still due means the invoice.
      await loadInspectionCollection(orderId, visit ? visit.groupId : null);
      const stillDue = visit ? !!inspectionVisitDue.value : !!inspectionCollect.value;
      if (inspectionCollectShownState.value === 'idle' && stillDue) {
        inspectionCashFirst.value = true;
        return;
      }
    }
    inspectionCollectError.value = userFacingError(error, 'Chưa báo nhận tiền mặt được. Vui lòng thử lại.');
  }
}
const actionMessage = ref<{ type: 'success' | 'error'; text: string } | null>(null);
const notifySuccess = (text: string) => {
  actionMessage.value = { type: 'success', text };
  toast.success(text);
};
const notifyError = (text: string) => {
  actionMessage.value = { type: 'error', text };
  toast.error(text);
};
const bookingForMedia = ref<(BookingItem & { media: BookingMedia[] }) | null>(null);
const bookingMedia = computed(() => bookingForMedia.value?.media ?? []);
const bookingMediaBookingId = computed(() => bookingForMedia.value?.id ?? '');
/** What the customer wrote when booking; was not shown to the technician before 10/10/2026. */
const bookingDescription = computed(() => bookingForMedia.value?.description?.trim() ?? '');
/** Only bookings made through the AI flow carry it (PO 10/10/2026). */
const aiSummary = computed(() => bookingForMedia.value?.aiSummary ?? null);
const showAiSummary = ref(false);

// Work steps state
const isEnRoute = ref(false);
const gpsCheckedIn = ref(false);
const beforePhotoUploaded = ref(false);
const quotationSubmitted = ref(false);
const afterPhotoUploaded = ref(false);
const isCompleted = ref(false);
const customerReview = ref<Review | null>(null);

const parsedCustomerReview = computed(() => {
  if (!customerReview.value?.comment) {
    return { tags: [] as string[], text: '' };
  }
  const raw = customerReview.value.comment.trim();
  const match = raw.match(/^\[(.*?)\]\s*(.*)$/s);
  if (match) {
    const tags = match[1]
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const text = match[2]?.trim() || '';
    return { tags, text };
  }
  return { tags: [] as string[], text: raw };
});

// Cash settlement state
const declaredCashAmount = ref<number>(0);
const technicianCashNotes = ref('');
const cashSettled = ref(false);
const cashSettlementStatus = ref<'pending_confirmation' | 'confirmed' | 'disputed' | null>(null);
const hasCashPayment = ref<'YES' | 'NO' | null>(null);
const uncertainFundedCashScopes = new Set<string>();

// Quotation items form
const quotationItems = ref<QuotationItemPayload[]>([]);
const jobInvoice = ref<Record<string, unknown> | null>(null);
// Labor warranty for this quote; starts from what the order took from the technician's default (PO 10/10/2026).
const quoteLaborWarranty = ref<number | ''>('');
const editingQuotation = ref(false);
const quoteEditorDismissed = ref(false);

// Additional cost (chi phí phát sinh)
const additionalCosts = ref<AdditionalCostRecord[]>([]);
const showAdditionalCostForm = ref(false);
const acReviseId = ref<string | null>(null);
const acReviseRecord = ref<AdditionalCostRecord | null>(null);
// A new key each time the form opens, so it starts from the chosen request (or blank).
const acFormKey = ref(0);
const acForm = ref<InstanceType<typeof ExtraCostProposalForm> | null>(null);
const acSubmitting = ref(false);

const completionRequested = ref(false);
const completionConfirmOpen = ref(false);
const canQuoteAdditional = computed(() => statusUpper.value === 'UNDER_REPAIR' && !completionRequested.value && !jobInvoice.value && !visitDeviceFailed.value && !isPaid.value
  && (skipsQuote.value || ['approved', 'accepted'].includes(String(job.value?.quotation?.status ?? '').toLowerCase())));
const additionalHistorySummary = computed(() => [
  `${additionalCosts.value.filter(row => row.status === 'PENDING_APPROVAL' && !isCostUnderReview(row)).length} chờ duyệt`,
  `${additionalCosts.value.filter(row => row.status === 'APPROVED').length} đã duyệt`,
  `${additionalCosts.value.filter(row => row.status === 'REJECTED').length} từ chối`,
  ...(additionalCosts.value.some(isCostUnderReview) ? [`${additionalCosts.value.filter(isCostUnderReview).length} SM đang xem xét`] : []),
].join(' · '));

export interface EvidenceRecord {
  id: string;
  type: EvidenceType;
  mediaUrl: string;
  createdAt?: string;
}
const evidences = ref<EvidenceRecord[]>([]);
const evidencesOfType = (type: EvidenceType) =>
  (Array.isArray(evidences.value) ? evidences.value : []).filter((e) => String(e.type ?? '').toLowerCase() === type);
const beforeEvidences = computed(() => evidencesOfType('before'));
const afterEvidences = computed(() => evidencesOfType('after'));
/** The face photo taken at check-in (PO 11/10/2026); the backend wants it before any "before" photo. */
const faceEvidences = computed(() => evidencesOfType('checkin_face'));
const faceUploaded = ref(false);
const hasFacePhoto = computed(() => faceUploaded.value || faceEvidences.value.length > 0);
const previewModalUrl = ref<string | null>(null);
const previewImage = (url: string) => {
  previewModalUrl.value = url;
};
const activePreviewEvidence = computed(() => evidences.value.find((e) => e.mediaUrl === previewModalUrl.value));
const uploadingPhase = ref<EvidencePhase | null>(null);
const pendingEvidenceUpload = ref<{ phase: EvidencePhase; files: File[] } | null>(null);
const remainingEvidenceSlots = computed(() => {
  const reported = Number(job.value?.beforeEvidenceCount ?? 0) + Number(job.value?.afterEvidenceCount ?? 0) + (hasFacePhoto.value ? 1 : 0);
  return Math.max(0, 20 - Math.max(evidences.value.length, reported));
});
const checkingIn = ref(false);

// Every job photo is taken with the camera, never chosen from the gallery (PO 11/10/2026).
type CameraPurpose = 'checkin' | 'face' | 'before' | 'after';
const cameraPurpose = ref<CameraPurpose | null>(null);
const CAMERA_TITLES: Record<CameraPurpose, string> = {
  checkin: 'Check-in',
  face: 'Chụp khuôn mặt check-in',
  before: 'Ảnh máy trước khi sửa',
  after: 'Ảnh máy sau khi sửa',
};
const cameraMode = computed<'face' | 'product'>(() =>
  cameraPurpose.value === 'checkin' || cameraPurpose.value === 'face' ? 'face' : 'product',
);
const cameraMultiple = computed(() => cameraPurpose.value === 'after' ||
  cameraPurpose.value === 'before');
const openCamera = (purpose: CameraPurpose) => {
  if (actionLoading.value) return;
  if (purpose === 'before' && !canAddBeforePhoto.value) return;
  if (purpose === 'after' && !canAddAfterPhoto.value) return;
  cameraPurpose.value = purpose;
};
const openDepartureChoice = async () => {
  if (actionLoading.value || statusUpper.value !== 'ACCEPTED') return;
  await handleEnRoute();
};

// Rare actions live in one "Thêm" menu instead of separate cards.
const moreOpen = ref(false);
const complaintPanel = ref<{ openForm: () => void; showReceipt: (caseId: string) => void } | null>(null);
const sections = reactive({ photos: false, extra: false, costLines: false });
const expandedAcIds = reactive<Record<string, boolean>>({});
// Cancel the order (the technician's "Huỷ đơn"; same cancel API and reasons as before).
const showWithdrawModal = ref(false);
const withdrawReason = ref('Sự cố phương tiện giao thông trên đường (hỏng xe, va chạm)');
const customWithdrawReason = ref('');
const withdrawing = ref(false);
const withdrawError = ref('');

const WITHDRAW_REASONS = [
  'Sự cố phương tiện giao thông trên đường (hỏng xe, va chạm)',
  'Sự cố sức khỏe hoặc gia đình đột xuất',
  'Kẹt xe nghiêm trọng không thể đến kịp giờ hẹn',
  'Không liên lạc được với khách hàng sau nhiều lần gọi',
  'Khách hàng hẹn lại thời gian khác ngoài giờ làm việc',
  'Lý do khác (tự nhập)',
];

// Still on another job and this one starts soon (PO 20/10/2026): release it, no points lost, the customer picks another technician.
// The technician on THIS job reports the next order late (same flow as mobile DelayReportScreen).
const delayReportOpen = ref(false);
const overrun = ref<{ eligible: boolean; canRelease: boolean | null; currentOrderCode: string | null; currentOrderId: string | null } | null>(null);
// An older server does not say `canRelease`; a device of a visit is then refused here as it is there.
const canReleaseForOverrun = computed(() => !!overrun.value
  && (overrun.value.canRelease ?? (overrun.value.eligible && !job.value?.visitGroupId)));
const showOverrunModal = ref(false);
const releasing = ref(false);
const releaseError = ref('');
// The server needs a reason (10-2000 characters), 1 to 3 photos of the job still under repair and a confirmation.
const overrunReasonCode = ref<OverrunReasonCode | ''>('');
const overrunReason = ref('');
const overrunPhotos = ref<File[]>([]);
const overrunConfirmed = ref(false);
// A photo already uploaded keeps its id, so a retry never uploads it twice.
const overrunUploaded = new Map<File, string>();
const pickOverrunPhotos = (event: Event) => {
  const input = event.target as HTMLInputElement;
  overrunPhotos.value = Array.from(input.files ?? []).slice(0, 3);
};
const handleReleaseForOverrun = async () => {
  if (releasing.value) return;
  const reason = overrunReason.value.trim();
  if (!overrunReasonCode.value) { releaseError.value = 'Chọn lý do.'; return; }
  if (reason.length < 10 || reason.length > 2000) { releaseError.value = 'Mô tả tình huống từ 10 đến 2000 ký tự.'; return; }
  if (!overrunPhotos.value.length) { releaseError.value = 'Thêm 1 đến 3 ảnh đơn đang sửa.'; return; }
  if (!overrunConfirmed.value) { releaseError.value = 'Xác nhận thông tin là đúng.'; return; }
  const currentOrderId = overrun.value?.currentOrderId;
  if (!currentOrderId) { releaseError.value = 'Chưa đọc được đơn đang sửa. Vui lòng tải lại trang.'; return; }
  releasing.value = true;
  releaseError.value = '';
  try {
    const evidenceIds: string[] = [];
    for (const file of overrunPhotos.value) {
      let id = overrunUploaded.get(file);
      if (!id) {
        id = (await uploadFailedRepairEvidence(currentOrderId, file)).evidenceId;
        overrunUploaded.set(file, id);
      }
      evidenceIds.push(id);
    }
    await ordersApi.releaseForOverrun(jobId, { reasonCode: overrunReasonCode.value, reason, evidenceIds, confirm: true });
    void cache.refresh(affectedBy.orderChange);
    showOverrunModal.value = false;
    toast.success('Đã nhả đơn. Khách sẽ chọn thợ khác.');
    await router.push('/tech/jobs');
  } catch (err: unknown) {
    releaseError.value = userFacingError(err, 'Chưa nhả được đơn. Vui lòng thử lại.');
  } finally {
    releasing.value = false;
  }
};

const canWithdraw = computed(() => {
  if (!job.value || workStopped.value) return false;
  const s = String(job.value.status).toUpperCase();
  return s === 'ACCEPTED' || (s === 'EN_ROUTE' && !gpsCheckedIn.value);
});
// Asked only while the order can still be left; the server decides.
watch(
  () => [jobIdRef.value, canWithdraw.value] as const,
  async ([id, can]) => {
    overrun.value = null;
    if (!can || !id) return;
    try {
      const status = await ordersApi.overrunReleaseStatus(String(id));
      if (id === jobIdRef.value) overrun.value = status;
    } catch {
      overrun.value = null;
    }
  },
  { immediate: true },
);

// L02: a single order's cancel shows the server's preview; leaving a whole visit has none and sends no token.
const withdrawPreview = useCancelPreview(() => cancelPreviewApi.order(jobId));
watch(showWithdrawModal, (open) => {
  if (open && !visitGroupId.value) void withdrawPreview.open();
  else withdrawPreview.reset();
});
const withdrawWaiting = computed(() => !visitGroupId.value && (withdrawPreview.pending.value || withdrawPreview.locked.value));

const openWithdraw = () => {
  moreOpen.value = false;
  withdrawError.value = '';
  showWithdrawModal.value = true;
};

const handleWithdrawOrder = async () => {
  const reason =
    withdrawReason.value === 'Lý do khác (tự nhập)'
      ? customWithdrawReason.value.trim()
      : withdrawReason.value;

  if (!reason) {
    withdrawError.value = 'Vui lòng ghi lý do huỷ đơn.';
    return;
  }

  if (withdrawWaiting.value) return;
  withdrawing.value = true;
  actionLoading.value = true;
  withdrawError.value = '';
  try {
    // A visit is left as a whole: every device's order goes back to matching together.
    if (visitGroupId.value) await visitGroupsApi.withdraw(visitGroupId.value, reason);
    else {
      const previewToken = withdrawPreview.token.value;
      await ordersApi.cancelOrder(jobId, reason, previewToken ? { previewToken } : undefined);
    }
    void cache.refresh(affectedBy.orderChange);
    showWithdrawModal.value = false;
    toast.success(visitGroupId.value ? 'Đã rút khỏi cả lượt sửa.' : 'Đã huỷ đơn.');
    await router.push('/tech/jobs');
  } catch (err: unknown) {
    // The preview changed since it was shown: the new one is on screen, confirm again.
    if (!visitGroupId.value && await withdrawPreview.handleStale(err)) return;
    withdrawError.value = userFacingError(err, 'Chưa huỷ được đơn. Vui lòng thử lại.');
    notifyError(withdrawError.value);
  } finally {
    withdrawing.value = false;
    actionLoading.value = false;
  }
};

// Google Maps navigation URL
const googleMapsUrl = computed(() => {
  if (job.value?.destination?.lat != null && job.value?.destination?.lng != null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${job.value.destination.lat},${job.value.destination.lng}`;
  }
  if (job.value?.addressSummary) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(job.value.addressSummary)}`;
  }
  return null;
});

const statusUpper = computed(() => workStopped.value ? 'STOPPED' : String(job.value?.status ?? '').toUpperCase());
// Before arrival the preview card carries the Google Maps hand-off, so the plain link steps aside.
const showRoutePreview = computed(() =>
  !!googleMapsUrl.value && !job.value?.assignmentReleased && (statusUpper.value === 'ACCEPTED' || statusUpper.value === 'EN_ROUTE'));
const isCancelled = computed(() => statusUpper.value === 'CANCELLED');
const isPaid = computed(() => String(job.value?.paymentStatus ?? '').toUpperCase() === 'PAID');
const visitDeviceFailed = computed(() => !!job.value && visitCheckout.value?.devices.some((device) =>
  device.serviceOrderId === job.value?.id && device.state === 'failed') === true);
const hasBeforePhoto = computed(() => beforePhotoUploaded.value || beforeEvidences.value.length > 0);
const hasAfterPhoto = computed(() => afterPhotoUploaded.value || afterEvidences.value.length > 0);
const canRecoverFixedPriceRepair = computed(() => skipsQuote.value && statusUpper.value === 'EN_ROUTE' &&
  gpsCheckedIn.value && hasBeforePhoto.value && !pendingEvidenceUpload.value && uploadingPhase.value === null);
/** The customer refused the quote: acknowledge it, or ask a manager to look at it. */
const quoteDeclined = computed(() => historicalJob.value?.quoteDeclined ?? readQuoteDeclined(job.value?.quoteDeclined));
/** A manager is looking at the quote: no other quote may be sent until the conclusion. */
const quoteUnderReview = computed(() => isQuotationUnderReview(job.value?.quotation));
const quotationRejected = computed(() => String(job.value?.quotation?.status ?? '').toLowerCase() === 'rejected');
const isRepairing = computed(() => statusUpper.value === 'UNDER_REPAIR' || statusUpper.value === 'IN_PROGRESS');
const completionBlockers = computed(() => {
  if (!isRepairing.value || completionRequested.value) return [] as string[];
  const blockers: string[] = [];
  if (acSubmitting.value) blockers.push('Đang gửi báo giá bổ sung. Chờ xác nhận trước khi hoàn thành.');
  const quotation = job.value?.quotation;
  const quoteStatus = String(quotation?.status ?? '').toLowerCase();
  if (['draft', 'pending', 'sent'].includes(quoteStatus)) blockers.push('Báo giá đang chờ khách quyết định.');
  const waitingCosts = additionalCosts.value.filter(cost => cost.status === 'PENDING_APPROVAL');
  if (waitingCosts.some(cost => !isCostUnderReview(cost))) blockers.push('Chi phí phát sinh đang chờ khách duyệt.');
  if (waitingCosts.some(isCostUnderReview)) blockers.push('Chi phí phát sinh đang được Quản lý dịch vụ xem xét.');
  return [...new Set(blockers)];
});
const canRequestCompletion = computed(() => statusUpper.value === 'UNDER_REPAIR' && !completionRequested.value && !jobInvoice.value && hasAfterPhoto.value && completionBlockers.value.length === 0 && !actionLoading.value);

// Five steps; the page shows the current one and lists all of them only on "Xem thêm".
const currentStepNumber = computed<1 | 2 | 3 | 4 | 5>(() => {
  if (!job.value) return 1;
  const s = statusUpper.value;
  if (s === 'COMPLETED' || completionRequested.value || isCompleted.value) return 5;
  if (isRepairing.value) return 4;
  if (s === 'EN_ROUTE' && gpsCheckedIn.value && hasBeforePhoto.value) return 3;
  if (s === 'EN_ROUTE') return 2;
  return 1; // ACCEPTED
});

const steps = computed(() =>
  [
    'Xuất phát',
    'Check-in, chụp ảnh máy',
    skipsQuote.value ? 'Chuyển sang sửa chữa' : 'Báo giá cho khách',
    'Sửa xong, chụp ảnh',
    'Thu tiền',
  ].map((label, index) => {
    const n = index + 1;
    const done = isCompleted.value || n < currentStepNumber.value;
    return { n, label, state: done ? ('done' as const) : n === currentStepNumber.value ? ('current' as const) : ('todo' as const) };
  }),
);
const stepsExpanded = ref(false);
/** Each step opens to what happened in it (PO 10/10/2026). */
const openStep = ref<number | null>(null);
const toggleStep = (n: number) => { openStep.value = openStep.value === n ? null : n; };
/** When the order entered a status, from its history. */
const reachedAt = (status: string) =>
  job.value?.timeline?.find((t) => String(t.status).toLowerCase() === status)?.timestamp ?? null;
const QUOTATION_STATUS: Record<string, string> = {
  draft: 'Nháp', pending: 'Chờ khách duyệt', sent: 'Chờ khách duyệt', approved: 'Khách đã duyệt', accepted: 'Khách đã duyệt', rejected: 'Khách từ chối',
};

/** Show the quotation form while there is none, it was refused, or the technician reopens it. */
const showQuotationForm = computed(
  () => currentStepNumber.value === 3 && !completionRequested.value && !jobInvoice.value && !skipsQuote.value && !quoteEditorDismissed.value && !quoteUnderReview.value && (!quotationSubmitted.value || quotationRejected.value || editingQuotation.value),
);
/** The payment step asks how the customer pays until a cash declaration exists. */
const showPaymentChoice = computed(
  () => completionRequested.value && !isCompleted.value && !isPaid.value && !cashSettled.value
    && cashIntentCapability.value?.cashFirstEnabled === false && guaranteeLines.value?.due !== 0,
);

interface PrimaryAction {
  label: string;
  run: () => unknown;
  icon: Component;
  disabled?: boolean;
  loading?: boolean;
}
interface NowStep {
  title: string;
  hint?: string;
  action?: PrimaryAction;
}

/** What the technician has to do now: one line and at most one primary button. */
const nowStep = computed<NowStep | null>(() => {
  if (!job.value) return null;
  if (workStopped.value) return {
    title: 'Đã dừng công việc',
    hint: 'Phân công đã được nhả. Báo giá và tiền cũ chỉ để đối soát; chưa xác định khoản phải trả hoặc hoàn tiền.',
  };
  if (recordedInterruption.value) return {
    title: 'Đã ghi nhận gián đoạn',
    hint: 'Đơn chưa được hủy. Báo giá và tiền cũ được giữ để đối soát riêng.',
  };
  const s = statusUpper.value;

  if (s === 'CANCELLED') return { title: 'Đơn đã huỷ' };

  if (s === 'COMPLETED' || isCompleted.value) {
    return { title: 'Đơn đã hoàn thành', hint: 'Tiền công đã được ghi nhận vào ví của bạn.' };
  }

  // A visit is paid once, after every device has its result (PO 21/10/2026).
  if (completionRequested.value && visitGroupId.value && !isPaid.value) {
    const visitPay = visitCheckout.value;
    if (!visitPay || visitPay.waiting > 0) {
      return {
        title: 'Chờ các máy khác trong lượt',
        hint: 'Khách trả tiền một lần khi mọi thiết bị đã có kết quả.',
        action: { label: 'Kiểm tra lại', run: () => { void loadVisitCheckout(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value },
      };
    }
    if (visitPay.paid) {
      return { title: 'Đã thanh toán', hint: `Gồm ${visitPay.devices.length} thiết bị.`, action: { label: 'Làm mới', run: refreshJobStatus, icon: RefreshCw, loading: refreshingStatus.value } };
    }
    if (visitPay.pendingCash) {
      return {
        title: 'Chờ khách xác nhận tiền mặt',
        hint: 'Khách xác nhận một lần cho cả lượt.',
        action: { label: 'Kiểm tra lại', run: () => { void loadVisitCheckout(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value },
      };
    }
    if (cashIntentCapability.value === null) {
      return { title: 'Kiểm tra trạng thái tiền mặt', hint: 'Chưa tải được trạng thái do máy chủ cung cấp. Không khai báo tiền mặt khi chưa xác nhận yêu cầu của khách.', action: { label: 'Kiểm tra lại', run: () => { void loadCashIntent(); void loadVisitCheckout(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value } };
    }
    if (cashFirstEnabled.value) {
      if (cashIntent.value?.status === 'pending') {
        return {
          title: 'Yêu cầu tiền mặt của khách',
          hint: `Khách cần trả ${cashIntent.value.customerDueVnd.toLocaleString('vi-VN')} ₫ cho cả ${visitPay.devices.length} thiết bị.`,
          action: { label: 'Xác nhận đã nhận tiền mặt', run: handleReceiveCashIntent, icon: Banknote, disabled: actionLoading.value, loading: actionLoading.value },
        };
      }
      if (cashIntent.value?.status === 'received') {
        return { title: 'Đã báo nhận tiền mặt', hint: `Máy chủ ghi nhận ${cashIntent.value.customerDueVnd.toLocaleString('vi-VN')} ₫ cho cả lượt.`, action: { label: 'Kiểm tra trạng thái', run: () => { void loadCashIntent(); void loadVisitCheckout(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value } };
      }
      return { title: 'Chờ khách tạo yêu cầu tiền mặt', hint: 'Chỉ nhận tiền sau khi khách gửi yêu cầu trên ứng dụng.', action: { label: 'Kiểm tra lại', run: () => { void loadCashIntent(); void loadVisitCheckout(); }, icon: RefreshCw, loading: refreshingStatus.value } };
    }
    return {
      title: 'Thanh toán',
      hint: `Gồm ${visitPay.devices.length} thiết bị. Khách trả qua ví hoặc VNPay; nếu nhận tiền mặt, hãy xác nhận đúng tổng.`,
      action: { label: 'Xác nhận tiền mặt', run: handleDeclareCash, icon: Banknote, disabled: actionLoading.value, loading: actionLoading.value },
    };
  }

  // Customer inspects & confirms acceptance first, then proceeds to payment.
  if (completionRequested.value) {
    if (isPaid.value) {
      return {
        title: 'Khách đã thanh toán',
        hint: 'Đơn sẽ sớm chuyển sang hoàn thành.',
        action: { label: 'Làm mới', run: refreshJobStatus, icon: RefreshCw, loading: refreshingStatus.value },
      };
    }
    if (cashSettled.value) {
      return {
        title: cashSettlementStatus.value === 'confirmed' ? 'Khách đã xác nhận tiền mặt' : 'Chờ khách xác nhận tiền mặt',
        action: { label: 'Kiểm tra lại', run: refreshJobStatus, icon: RefreshCw, loading: refreshingStatus.value },
      };
    }
    if (cashIntentCapability.value === null) {
      return { title: 'Kiểm tra trạng thái tiền mặt', hint: 'Chưa tải được trạng thái do máy chủ cung cấp. Không khai báo tiền mặt khi chưa xác nhận yêu cầu của khách.', action: { label: 'Kiểm tra lại', run: () => { void loadCashIntent(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value } };
    }
    if (cashFirstEnabled.value) {
      if (cashIntent.value?.status === 'pending') {
        return {
          title: 'Yêu cầu tiền mặt của khách',
          hint: `Khách cần trả ${cashIntent.value.customerDueVnd.toLocaleString('vi-VN')} ₫.`,
          action: { label: 'Xác nhận đã nhận tiền mặt', run: handleReceiveCashIntent, icon: Banknote, disabled: actionLoading.value, loading: actionLoading.value },
        };
      }
      if (cashIntent.value?.status === 'received') {
        return { title: 'Đã báo nhận tiền mặt', hint: `Máy chủ ghi nhận ${cashIntent.value.customerDueVnd.toLocaleString('vi-VN')} ₫.`, action: { label: 'Kiểm tra trạng thái', run: () => { void loadCashIntent(); void refreshJobStatus(); }, icon: RefreshCw, loading: refreshingStatus.value } };
      }
      return { title: 'Chờ khách tạo yêu cầu tiền mặt', hint: 'Chỉ nhận tiền sau khi khách gửi yêu cầu trên ứng dụng.', action: { label: 'Kiểm tra lại', run: () => { void loadCashIntent(); }, icon: RefreshCw, loading: refreshingStatus.value } };
    }
    if (hasCashPayment.value === 'YES') {
      return {
        title: 'Thu tiền',
        hint: 'Nhập số tiền mặt đã thu, khách sẽ xác nhận trong ứng dụng.',
        action: {
          label: 'Khai báo đã thu tiền mặt',
          run: handleDeclareCash,
          icon: Banknote,
          disabled: actionLoading.value,
          loading: actionLoading.value,
        },
      };
    }
    if (hasCashPayment.value === 'NO') {
      return {
        title: 'Thu tiền',
        hint: 'Nhắc khách thanh toán trong ứng dụng FixHome.',
        action: { label: 'Kiểm tra thanh toán', run: refreshJobStatus, icon: RefreshCw, loading: refreshingStatus.value },
      };
    }
    return { title: 'Thu tiền', hint: 'Khách trả bằng cách nào?' };
  }

  if (isRepairing.value) {
    if (!hasAfterPhoto.value) {
      return {
        title: 'Đang sửa chữa',
        hint: statusUpper.value !== 'UNDER_REPAIR' ? 'Chỉ có thể gửi ảnh sau sửa khi đơn đang ở bước sửa chữa.' : remainingEvidenceSlots.value > 0 ? 'Chụp ảnh sau sửa, sau đó gửi yêu cầu hoàn thành.' : 'Đã đạt giới hạn 20 ảnh của đơn.',
        action: {
          label: uploadingPhase.value === 'AFTER' ? 'Đang tải ảnh…' : 'Chụp ảnh sau sửa',
          run: () => openCamera('after'),
          icon: Camera,
          disabled: !canAddAfterPhoto.value,
          loading: uploadingPhase.value === 'AFTER',
        },
      };
    }
    return {
      title: 'Sẵn sàng hoàn thành',
      hint: completionBlockers.value[0] ?? 'Đã có ảnh sau sửa. Kiểm tra lại rồi gửi hoàn thành.',
      action: {
        label: 'Gửi hoàn thành',
        run: handleCompleteOrder,
        icon: ShieldCheck,
        disabled: !canRequestCompletion.value,
        loading: actionLoading.value,
      },
    };
  }

  if (s === 'EN_ROUTE' && gpsCheckedIn.value) {
    if (!hasBeforePhoto.value && !hasFacePhoto.value) {
      return {
        title: 'Chụp khuôn mặt check-in',
        hint: 'Đã check-in. Chụp khuôn mặt để tiếp tục.',
        action: {
          label: uploadingPhase.value === 'CHECKIN_FACE' ? 'Đang tải ảnh…' : 'Chụp khuôn mặt check-in',
          run: () => openCamera('face'),
          icon: ScanFace,
          disabled: actionLoading.value,
          loading: uploadingPhase.value === 'CHECKIN_FACE',
        },
      };
    }
    if (!hasBeforePhoto.value) {
      return {
        title: 'Chụp ảnh máy trước khi sửa',
        hint: 'Cần ít nhất 1 ảnh.',
        action: {
          label: uploadingPhase.value === 'BEFORE' ? 'Đang tải ảnh…' : 'Chụp ảnh máy',
          run: openBeforeCamera,
          icon: Camera,
          disabled: actionLoading.value,
          loading: uploadingPhase.value === 'BEFORE',
        },
      };
    }
    if (skipsQuote.value) {
      const recoveryAction = canRecoverFixedPriceRepair.value;
      return {
        title: 'Chờ chuyển sang sửa chữa',
        hint: 'Giá cố định, không cần báo giá.',
        action: {
          label: recoveryAction ? 'Hoàn tất ảnh trước, bắt đầu sửa' : 'Tải lại trạng thái',
          run: recoveryAction ? startFixedPriceRepairFromBefore : () => loadJob(jobId, { silent: true }),
          icon: recoveryAction ? CheckCircle2 : RefreshCw,
          disabled: actionLoading.value,
          loading: actionLoading.value,
        },
      };
    }
    if (showQuotationForm.value) {
      return {
        title: quotationRejected.value ? 'Khách chưa đồng ý báo giá' : 'Gửi báo giá cho khách',
        hint: quotationRejected.value ? 'Sửa lại rồi gửi lần nữa.' : undefined,
        action: {
          label: 'Gửi báo giá cho khách duyệt',
          run: handleSubmitQuotation,
          icon: FileText,
          disabled: !beforePhotoUploaded.value || actionLoading.value || !quotationValid.value,
          loading: actionLoading.value,
        },
      };
    }
    if (quoteUnderReview.value) {
      return {
        title: 'Báo giá đang được xem xét',
        hint: 'Quản lý dịch vụ sẽ phản hồi. Bạn chưa cần gửi báo giá mới.',
        action: { label: 'Kiểm tra lại', run: () => loadJob(jobId, { silent: true }), icon: RefreshCw, disabled: actionLoading.value, loading: actionLoading.value },
      };
    }
    if (!quotationSubmitted.value || quotationRejected.value) {
      return {
        title: quotationRejected.value ? 'Khách từ chối báo giá' : 'Tạo báo giá cho khách',
        hint: 'Có thể mở lại bản nháp khi cần.',
        action: {
          label: quotationRejected.value ? 'Chỉnh sửa báo giá' : 'Tạo báo giá',
          run: () => { quoteEditorDismissed.value = false; editingQuotation.value = quotationRejected.value; },
          icon: FileText,
        },
      };
    }
    return {
      title: 'Chờ khách duyệt báo giá',
      hint: 'Khách duyệt xong, đơn tự chuyển sang sửa chữa.',
      action: {
        label: 'Kiểm tra khách đã duyệt chưa',
        run: () => loadJob(jobId, { silent: true }),
        icon: RefreshCw,
        disabled: actionLoading.value,
        loading: actionLoading.value,
      },
    };
  }

  if (s === 'EN_ROUTE') {
    return {
      title: 'Đang đến nhà khách',
      hint: 'Tới nơi thì check-in bằng khuôn mặt.',
      action: {
        label: checkingIn.value ? 'Đang check-in…' : 'Check-in',
        run: () => openCamera('checkin'),
        icon: Camera,
        disabled: actionLoading.value,
        loading: actionLoading.value,
      },
    };
  }

  // ACCEPTED
  const departOpen = canDepartNow(job.value.departAvailableAt, nowTick.value);
  return {
    title: 'Xuất phát đến nhà khách',
    hint: departOpen ? undefined : `Được xuất phát từ ${vnDateTimeString(job.value.departAvailableAt!)}.`,
    action: {
      label: 'Bắt đầu di chuyển',
      run: openDepartureChoice,
      icon: Navigation,
      disabled: actionLoading.value || !departOpen,
      loading: actionLoading.value,
    },
  };
});

const canReport = computed(
  () =>
    !!job.value &&
    allowedComplaintTypes(String(job.value.status), job.value.completedAt ?? null, new Date(), 'technician').length > 0,
);

const openReport = () => {
  moreOpen.value = false;
  complaintPanel.value?.openForm();
};

async function handleDeleteEvidence(evidence?: EvidenceRecord | null) {
  if (!evidence || !canDeleteEvidence(evidence)) return;
  if (!window.confirm('Xoá ảnh này?')) return;
  actionLoading.value = true;
  try {
    if (typeof ordersApi.deleteEvidence === 'function') {
      await ordersApi.deleteEvidence(jobId, evidence.id);
    }
    evidences.value = evidences.value.filter((e) => e.id !== evidence.id);
    if (previewModalUrl.value === evidence.mediaUrl) {
      previewModalUrl.value = null;
    }
    await loadJob(jobId, { silent: true });
    notifySuccess('Đã xoá ảnh.');
  } catch (err: unknown) {
    notifyError(userFacingError(err, 'Chưa xoá được ảnh. Vui lòng thử lại.'));
  } finally {
    actionLoading.value = false;
  }
}

async function uploadSelectedEvidence(phase: EvidencePhase, files: File[]) {
  if (files.length === 0 || files.length > remainingEvidenceSlots.value) return false;
  if (phase === 'BEFORE' && (!canAddBeforePhoto.value || statusUpper.value !== 'EN_ROUTE')) return false;
  if (phase === 'AFTER' && !canAddAfterPhoto.value) return false;
  let saved = false;
  let uploaded = 0;
  actionLoading.value = true;
  uploadingPhase.value = phase;
  try {
    for (const [index, file] of files.entries()) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error('Chỉ nhận ảnh JPEG, PNG hoặc WebP dưới 10 MB.');
      }
      const deferAutoStart = phase === 'BEFORE' ? index < files.length - 1 : undefined;
      await ordersApi.uploadEvidence(jobId, { phase, file, ...(deferAutoStart === undefined ? {} : { deferAutoStart }) });
      uploaded += 1;
    }
    saved = true;
    pendingEvidenceUpload.value = null;
    if (phase === 'CHECKIN_FACE') faceUploaded.value = true;
    await loadJob(jobId, { silent: true });
    notifySuccess(files.length > 1 ? `Đã lưu ${files.length} ảnh.` : 'Đã lưu ảnh.');
  } catch (err: unknown) {
    if (phase !== 'CHECKIN_FACE' && uploaded < files.length) {
      pendingEvidenceUpload.value = { phase, files: files.slice(uploaded) };
      if (uploaded > 0) await loadJob(jobId, { silent: true });
    }
    notifyError(userFacingError(err, 'Chưa lưu được ảnh. Vui lòng chụp lại.'));
  } finally {
    actionLoading.value = false;
    uploadingPhase.value = null;
  }
  return saved;
}

let workflowDialogPreviousFocus: HTMLElement | null = null;
function workflowDialogElement() {
  return document.querySelector<HTMLElement>(completionConfirmOpen.value
    ? '[data-testid="completion-confirm-dialog"]'
    : '[data-no-workflow-dialog]');
}
watch(completionConfirmOpen, async (complete) => {
  if (complete) {
    await nextTick();
    workflowDialogElement()?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  } else {
    await nextTick();
    if (workflowDialogPreviousFocus?.isConnected) workflowDialogPreviousFocus.focus();
    workflowDialogPreviousFocus = null;
  }
});
const handleKeyDown = (e: KeyboardEvent) => {
  const dialog = workflowDialogElement();
  if (dialog && e.key === 'Tab') {
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]'));
    const first = controls[0];
    const last = controls.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    return;
  }
  if (e.key !== 'Escape') return;
  if (cameraPurpose.value) return; // the camera closes itself on Escape
  if (previewModalUrl.value) previewModalUrl.value = null;
  else if (moreOpen.value) moreOpen.value = false;
  else if (completionConfirmOpen.value && !actionLoading.value) completionConfirmOpen.value = false;
  else if (showWithdrawModal.value && !withdrawing.value) showWithdrawModal.value = false;
};

// Everything the job page reads, in one cached answer: a return visit shows it at
// once and reads it again in the background; every action of the technician
// reads it again (and drops the other order lists, so none is shown stale).
type CashSettlementRecord = Awaited<ReturnType<typeof ordersApi.getCashSettlement>>;
interface TechnicianJobBundle {
  historical: HistoricalOrderItem | null;
  job: ServiceOrderItem | null;
  /** undefined when the evidence endpoint is not there. */
  evidences?: EvidenceRecord[];
  booking: (BookingItem & { media: BookingMedia[] }) | null;
  settlement: CashSettlementRecord;
  /** Read only once the repair started; undefined keeps what is shown. */
  costs?: AdditionalCostRecord[];
  invoice?: Record<string, unknown> | null;
  /** Read only for a completed job; undefined keeps what is shown. */
  review?: Review | null;
}

function cacheVisitChildBundle(orderId: string, bundle: TechnicianJobBundle, groupId: string) {
  const child = bundle.job;
  if (!child || child.id !== orderId || child.visitGroupId !== groupId) {
    const next = { ...visitChildBundles.value };
    delete next[orderId];
    visitChildBundles.value = next;
    return;
  }
  visitChildBundles.value = { ...visitChildBundles.value, [orderId]: bundle };
}

function authorizedVisitChildBundle(orderId: string, groupId: string): TechnicianJobBundle | null {
  const deviceExists = visitCheckout.value?.visitGroupId === groupId
    && visitCheckout.value.devices.slice(0, VISIT_DEVICE_LIMIT).some((device) => device.serviceOrderId === orderId);
  if (!deviceExists) return null;
  const bundle = visitChildBundles.value[orderId]
    ?? queryClient.getQueryData<TechnicianJobBundle>(queryKeys.orders.technicianDetail(orderId));
  if (!bundle?.job || bundle.job.id !== orderId || bundle.job.visitGroupId !== groupId) return null;
  return bundle;
}

const visitDeviceStatusByOrderId = computed<Record<string, TechnicianVisitDeviceStatus>>(() => {
  const groupId = visitGroupId.value;
  if (!groupId || visitCheckout.value?.visitGroupId !== groupId) return {};
  const statuses: Record<string, TechnicianVisitDeviceStatus> = {};
  for (const device of visitCheckout.value.devices.slice(0, VISIT_DEVICE_LIMIT)) {
    const orderId = device.serviceOrderId?.trim();
    if (!orderId) continue;
    const bundle = authorizedVisitChildBundle(orderId, groupId);
    statuses[orderId] = projectTechnicianVisitDeviceStatus(device.state, bundle?.job ?? null);
  }
  return statuses;
});

const visitDeviceOverview = computed(() => {
  const groupId = visitGroupId.value;
  const overview: Record<string, { price: number | null; priceLabel: string; extraLabel: string }> = {};
  if (!groupId || visitCheckout.value?.visitGroupId !== groupId) return overview;
  for (const device of visitCheckout.value.devices.slice(0, VISIT_DEVICE_LIMIT)) {
    const id = device.serviceOrderId;
    if (!id) continue;
    const bundle = authorizedVisitChildBundle(id, groupId);
    if (!bundle?.job) continue;
    const child = bundle.job;
    const costs = id === jobIdRef.value ? additionalCosts.value : bundle.costs ?? [];
    const invoice = id === jobIdRef.value ? jobInvoice.value : bundle.invoice;
    const quoted = !!child.quotation;
    const fixed = String(child.pricingMode).toUpperCase() === 'FIXED_PRICE';
    const unit = billingAmount(child.fixedUnitPrice);
    const price = invoice || quoted ? orderBilling(child, invoice ?? null, costs).total
      : fixed && unit !== null ? unit * Math.max(1, Number(child.quantity ?? 1)) : null;
    overview[id] = { price,
      priceLabel: invoice ? 'Hóa đơn máy này' : quoted ? 'Báo giá máy này · Tạm tính' : fixed ? 'Tiền công cố định' : 'Cần khảo sát để báo giá',
      extraLabel: costs.length ? `${costs.filter(row => row.status === 'PENDING_APPROVAL').length} chờ duyệt · ${costs.filter(row => row.status === 'APPROVED').length} đã duyệt` : '',
    };
  }
  return overview;
});

const technicianVisitInvoiceSummary = computed(() => summarizeTechnicianVisitInvoices(
  visitCheckout.value?.visitGroupId === visitGroupId.value ? visitCheckout.value : null,
  (orderId) => {
    if (orderId === jobIdRef.value && job.value?.id === orderId) return jobInvoice.value;
    const groupId = visitGroupId.value;
    return groupId ? authorizedVisitChildBundle(orderId, groupId)?.invoice ?? null : null;
  },
));

// The booking (with its private photos) is read once per visit; later reads of the
// same job reuse it, as the page did before the cache.
let bookingReadThisVisit = false;

/**
 * Reads the job. With `kinds` (a live update, PO 18/10/2026) only what that
 * change touched is read again and the rest kept; a status change, a change of
 * technician, or no kinds reads everything.
 */
async function fetchJobBundle(id: string, kinds?: OrderChangeKind[]): Promise<TechnicianJobBundle> {
  const kept = kinds ? queryClient.getQueryData<TechnicianJobBundle>(queryKeys.orders.technicianDetail(id)) : undefined;
  const all = !kept?.job || !kinds || kinds.some((kind) => kind === 'status' || kind === 'order' || kind === 'assignment');
  const touched = (...names: OrderChangeKind[]) => all || names.some((name) => kinds!.includes(name));
  const data = await ordersApi.getTechnicianOrder(id);
  if (isHistoricalOrder(data)) {
    // No private data or workspace API calls for old technicians.
    return { historical: data, job: null, booking: null, settlement: null };
  }
  let evidences: EvidenceRecord[] | undefined = kept?.evidences;
  if (touched('evidence', 'arrival')) {
    try {
      if (typeof ordersApi.getEvidence === 'function') {
        const evList = await ordersApi.getEvidence(id);
        evidences = Array.isArray(evList) ? evList : [];
      }
    } catch {
      evidences = [];
    }
  }

  let booking: TechnicianJobBundle['booking'] = null;
  const bookingId = typeof data.bookingId === 'string' ? data.bookingId.trim() : '';
  const previous = queryClient.getQueryData<TechnicianJobBundle>(queryKeys.orders.technicianDetail(id));
  if (bookingId && bookingReadThisVisit && previous?.job?.id === id && previous.booking?.id === bookingId) {
    booking = previous.booking;
  } else if (bookingId) {
    try {
      const read = await bookingsApi.getBooking(bookingId);
      if (isFullBookingWithMedia(read, bookingId)) booking = read;
    } catch {
      booking = null;
    }
  }
  bookingReadThisVisit = true;

  const settlement = touched('cash', 'invoice') ? await ordersApi.getCashSettlement(id) : (kept?.settlement ?? null);
  const costs =
    data.status === 'UNDER_REPAIR' || data.status === 'COMPLETED'
      ? touched('additional_cost') ? await ordersApi.getAdditionalCosts(id) : kept?.costs
      : undefined;
  let review: Review | null | undefined = all ? undefined : kept?.review;
  if (data.status === 'COMPLETED' && (all || review === undefined)) {
    try {
      review = await reviewsApi.getByOrder(id);
    } catch {
      review = null;
    }
  }
  let invoice = kept?.invoice;
  if (touched('invoice', 'cash', 'status')) {
    try { invoice = await ordersApi.getInvoice(id); } catch { /* Keep the last confirmed invoice; no fabricated final total. */ }
  }
  return { historical: null, job: data, evidences, booking, settlement, costs, review, invoice };
}

const jobQuery = useCachedQuery({
  key: () => queryKeys.orders.technicianDetail(jobIdRef.value),
  fetch: async () => {
    const id = jobIdRef.value;
    try {
      return await fetchJobBundle(id);
    } catch (error) {
      if (getHttpStatus(error) === 403) {
        clearPrefetchedVisitOrders();
        queryClient.removeQueries({ queryKey: queryKeys.orders.technicianDetail(id), exact: true });
        if (id === jobIdRef.value) {
          job.value = null;
          historicalJob.value = null;
          bookingForMedia.value = null;
          visitCheckout.value = null;
          ++visitCheckoutReadVersion;
        }
      }
      throw error;
    }
  },
  enabled: () => !!jobIdRef.value,
  // Status and money of a job change from the other side too (customer, manager):
  // the cached copy shows at once, and every visit reads it again.
  staleTime: 0,
  // Each answer is applied to the page state below, even one equal to the last.
  structuralSharing: false,
});

/** Spreads one answer over the page state. */
function applyJobBundle(bundle: TechnicianJobBundle) {
  if (bundle.historical) {
    if (bundle.historical.id !== jobIdRef.value) return;
    // The summary names the visit only for the quoting technician of a visit fee that is due;
    // otherwise keep the group known from the live order of this same id.
    const rememberedGroup = bundle.historical.inspectionVisitGroupId
      ?? (job.value?.id === bundle.historical.id ? job.value.visitGroupId ?? null
        : inspectionCollectTarget?.orderId === bundle.historical.id ? inspectionCollectTarget.groupId : null);
    if (String(bundle.historical.status).toUpperCase() === 'CANCELLED' && !bundle.historical.workStopped) {
      void loadInspectionCollection(bundle.historical.id, rememberedGroup);
    }
    if (visitCheckout.value) historicalSiblingLinks.value = visitCheckout.value.devices.flatMap(device => {
      const id = device.serviceOrderId;
      const sibling = id && visitCheckout.value ? authorizedVisitChildBundle(id, visitCheckout.value.visitGroupId)?.job : null;
      return sibling && id !== bundle.historical?.id && !sibling.workStopped && sibling.operationalDisposition !== 'STOPPED'
        && ['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR'].includes(sibling.status.toUpperCase())
        ? [{ id: sibling.id, sequence: device.sequence }] : [];
    });
    historicalJob.value = bundle.historical;
    job.value = null;
    bookingForMedia.value = null;
    ++visitCheckoutReadVersion;
    visitCheckout.value = null;
    stopLocationPing();
    return;
  }
  const data = bundle.job;
  if (!data || data.id !== jobIdRef.value) return;
  historicalJob.value = null;
  job.value = data;
  if (data.visitGroupId) cacheVisitChildBundle(data.id, bundle, data.visitGroupId);
  void loadCashIntent(data);
  if (bundle.invoice !== undefined) jobInvoice.value = bundle.invoice;
  isEnRoute.value = data.status !== 'ACCEPTED';
  gpsCheckedIn.value = !!data.arrivalVerified;
  if (!workStopped.value && data.status === 'EN_ROUTE' && !data.arrivalVerified) startLocationPing();
  else stopLocationPing();

  if (bundle.evidences !== undefined) evidences.value = bundle.evidences;
  beforePhotoUploaded.value = beforeEvidences.value.length > 0 || Number(data.beforeEvidenceCount) > 0;
  afterPhotoUploaded.value = afterEvidences.value.length > 0 || Number(data.afterEvidenceCount) > 0;
  isCompleted.value = data.status === 'COMPLETED';
  completionRequested.value = !!data.completionRequestedAt;
  quotationSubmitted.value = !!data.quotation && !isAwaitingNewQuotation(data.quotation);
  declaredCashAmount.value = invoiceGuaranteeLines(jobInvoice.value)?.due ?? Number(data.grandTotal);
  // Assigned group jobs need sibling navigation before completion too.
  void loadVisitCheckout();
  bookingForMedia.value = bundle.booking;

  const settlement = bundle.settlement;
  cashSettled.value = !!settlement;
  cashSettlementStatus.value = (settlement?.status as typeof cashSettlementStatus.value) || null;
  if (settlement) hasCashPayment.value = 'YES';
  if (bundle.costs) additionalCosts.value = bundle.costs;
  if (bundle.review !== undefined) customerReview.value = bundle.review;
}

let mounted = false;
watch(
  () => [jobQuery.query.data.value, jobQuery.query.dataUpdatedAt.value] as const,
  ([bundle]) => {
    if (mounted && bundle) applyJobBundle(bundle);
  },
);

/** Skeleton only when nothing of this job is known yet. */
const loading = computed(() => !job.value && !historicalJob.value && jobQuery.query.data.value === undefined && jobQuery.loading.value);
const loadFailed = computed(
  () => !!jobQuery.error.value && jobQuery.query.data.value === undefined && !job.value && !historicalJob.value,
);
// Background cached reads can fail without invalidating the last verified job.
// Only explicitly initiated mutations report their own errors, at their source.

/**
 * PO 18/10/2026: what the customer or the manager does (approving the quote, an
 * extra cost, paying, a warranty claim) shows here as it happens. Each change
 * reads only what it touched; changes during a read are merged into the next.
 */
let liveReading: Promise<void> | null = null;
let liveQueued: OrderChangeKind[] | undefined | null = null;
async function liveRefresh(id: string, kinds: OrderChangeKind[] | undefined) {
  if (liveReading) {
    liveQueued = liveQueued === null ? kinds : liveQueued && kinds ? [...new Set([...liveQueued, ...kinds])] : undefined;
    return liveReading;
  }
  liveReading = (async () => {
    try {
      await afterRunningRead(queryClient, queryKeys.orders.technicianDetail(id));
      const bundle = await fetchJobBundle(id, kinds);
      if (mounted && id === jobIdRef.value) queryClient.setQueryData(queryKeys.orders.technicianDetail(id), bundle);
    } catch {
      // The next change, or the next visit, reads it again.
    }
  })();
  await liveReading;
  liveReading = null;
  if (liveQueued !== null) {
    const next = liveQueued;
    liveQueued = null;
    // The job on screen now: the technician may have opened another one during the read.
    await liveRefresh(jobIdRef.value, next);
  }
}
let stopLiveOrder = onOrderChange(jobIdRef.value, (event) => void liveRefresh(jobIdRef.value, event.kinds));
watch(jobIdRef, (id) => {
  stopLiveOrder();
  stopLiveOrder = onOrderChange(id, (event) => void liveRefresh(id, event.kinds));
});
const stopResync = onResync(() => {
  void liveRefresh(jobIdRef.value, undefined);
});
const stopOfflineOrder = whileOffline(() => void liveRefresh(jobIdRef.value, undefined), 20_000);
onUnmounted(() => {
  stopLiveOrder();
  stopResync();
  stopOfflineOrder();
  stopVisitCacheSessionListener();
});

onMounted(() => {
  mounted = true;
  window.addEventListener('keydown', handleKeyDown);
  // A cached answer shows at once; a stale one is read again in the background.
  const cached = jobQuery.query.data.value;
  if (cached) applyJobBundle(cached);
});

/**
 * Reads the job again. After an action (`silent`) every order list, wallet and
 * earnings copy is refreshed or dropped too, so nothing shows the state before it.
 */
const loadJob = async (requestedJobId = jobId, options: { silent?: boolean } = {}) => {
  // A reload asked for a job the page has since left does nothing.
  if (requestedJobId !== jobIdRef.value) return;
  if (options.silent) await cache.refresh(affectedBy.orderChange);
  else await jobQuery.refetch();
};

watch(
  () => String(route.params.id ?? ''),
  (nextId, previousId) => {
    if (!nextId || nextId === previousId) return;
    const currentGroupId = visitGroupId.value;
    const isKnownSibling = !!currentGroupId
      && visitCheckout.value?.visitGroupId === currentGroupId
      && visitCheckout.value.devices.slice(0, VISIT_DEVICE_LIMIT).some((device) => device.serviceOrderId === nextId);
    const cachedBundle = queryClient.getQueryData<TechnicianJobBundle>(queryKeys.orders.technicianDetail(nextId))
      ?? (isKnownSibling ? authorizedVisitChildBundle(nextId, currentGroupId!) : null);
    const cachedSiblingReady = isKnownSibling
      && cachedBundle?.job?.id === nextId
      && cachedBundle.job.visitGroupId === currentGroupId;

    // Drop every child-specific view before showing the next child. A verified
    // same-visit bundle is applied synchronously below so it never flashes the
    // full-page skeleton while the route's query observer catches up.
    job.value = null;
    historicalJob.value = null;
    historicalSiblingLinks.value = [];
    resetInspectionCollect();
    evidences.value = [];
    quotationItems.value = [];
    pendingEvidenceUpload.value = null;
    jobInvoice.value = null;
    additionalCosts.value = [];
    actionMessage.value = null;
    showAiSummary.value = false;
    previewModalUrl.value = null;
    customerReview.value = null;
    isEnRoute.value = false;
    gpsCheckedIn.value = false;
    beforePhotoUploaded.value = false;
    afterPhotoUploaded.value = false;
    quotationSubmitted.value = false;
    isCompleted.value = false;
    completionRequested.value = false;
    declaredCashAmount.value = 0;
    technicianCashNotes.value = '';
    cashSettled.value = false;
    cashSettlementStatus.value = null;
    hasCashPayment.value = null;
    cashIntentCapability.value = null;
    cashReceiveCommandId.value = null;
    cashIntentScopeKey = '';
    cashIntentReadVersion += 1;
    actionLoading.value = false;
    editingQuotation.value = false;
    quoteEditorDismissed.value = false;
    quoteLaborWarranty.value = '';
    showAdditionalCostForm.value = false;
    acReviseId.value = null;
    acReviseRecord.value = null;
    costReport.value = null;
    costReportOpen.value = false;
    acSubmitting.value = false;
    completionConfirmOpen.value = false;
    repairFailedOpen.value = false;
    cannotContinueOpen.value = false;
    moreOpen.value = false;
    showWithdrawModal.value = false;
    technicianReportSent.value = false;
    sections.photos = false;
    sections.extra = false;
    jobId = nextId;
    ++visitCheckoutReadVersion;
    if (!isKnownSibling) visitCheckout.value = null;
    bookingReadThisVisit = false;
    bookingForMedia.value = null;
    faceUploaded.value = false;
    cameraPurpose.value = null;
    if (!isKnownSibling) clearPrefetchedVisitOrders();
    jobIdRef.value = nextId;
    if (cachedSiblingReady) applyJobBundle(cachedBundle);
  },
);

const handleChatWithCustomer = async () => {
  if (!job.value) return;
  const bookingId = (job.value as unknown as { bookingId?: string }).bookingId || jobId;
  const conv = await chatStore.openConversationForBooking(bookingId);
  if (!conv) {
    const found = chatStore.conversations.find(
      (c) => c.bookingId === bookingId || c.serviceOrderId === jobId,
    );
    if (found) {
      await chatStore.selectConversation(found.id);
      chatStore.toggleWidget(true);
    } else {
      chatStore.toggleWidget(true);
    }
  }
};

const laborTotal = () =>
  quotationItems.value
    .filter((i) => i.type === 'LABOR')
    .reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);

const addItem = (type: 'LABOR') => {
  quotationItems.value.push({
    type,
    description: '',
    quantity: 1,
    unitPrice: 0,
  });
};

const removeItem = (idx: number) => {
  quotationItems.value.splice(idx, 1);
  if (!quotationItems.value.length) quoteEditorDismissed.value = true;
};

let locationPing: ReturnType<typeof setInterval> | null = null;
/** The last fix the en-route ping got; a check-in may fall back to it (see RECENT_FIX_MS). */
let lastPingFix: { lat: number; lng: number; accuracyMeters: number; at: number } | null = null;
/**
 * How old a ping fix may be and still stand in for a check-in position. A browser that
 * already handed the ping a fix may not produce a fresh one within the check-in wait
 * (desktop Chrome on Wi-Fi location does this), and a fix from the last two minutes is
 * still where the technician is; the server applies the same 5 km geofence to it.
 */
const RECENT_FIX_MS = 120_000;
const stopLocationPing = () => {
  if (locationPing) {
    clearInterval(locationPing);
    locationPing = null;
  }
};
watch(workStopped, stopped => { if (stopped) { stopLocationPing(); lastPingFix = null; } });
const startLocationPing = () => {
  stopLocationPing();
  if (workStopped.value) return;
  const sourceId = jobIdRef.value;
  const ping = () => {
    if (workStopped.value || sourceId !== jobIdRef.value || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mounted || workStopped.value || sourceId !== jobIdRef.value) return;
        lastPingFix = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
          at: Date.now(),
        };
        ordersApi
          .updateLocation(sourceId, {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
          })
          .catch(() => {
            /* transient network error, next ping retries */
          });
      },
      () => {
        /* location unavailable this tick, next ping retries */
      },
      { timeout: 10000, enableHighAccuracy: true },
    );
  };
  ping();
  locationPing = setInterval(ping, 20000);
};

onUnmounted(() => {
  mounted = false;
  bookingForMedia.value = null;
  stopLocationPing();
  window.removeEventListener('keydown', handleKeyDown);
});

const handleEnRoute = async () => {
  if (workStopped.value) return false;
  try {
    actionLoading.value = true;
    await ordersApi.enRoute(jobId);
    cache.markChanged(affectedBy.orderChange);
    isEnRoute.value = true;
    if (job.value) job.value = { ...job.value, status: 'EN_ROUTE' };
    startLocationPing();
    notifySuccess('Đã báo khách là bạn đang đến.');
    return true;
  } catch (err) {
    notifyError(userFacingError(err, 'Chưa bắt đầu di chuyển được. Vui lòng thử lại.'));
    return false;
  } finally {
    actionLoading.value = false;
  }
};

const KM_FORMAT = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** One plain line for a check-in the server did not accept. */
const checkInRefusal = (result: Record<string, unknown>): string => {
  if (result.result === 'out_of_geofence') {
    const meters = typeof result.distanceMeters === 'number' ? result.distanceMeters : Number.NaN;
    return Number.isFinite(meters)
      ? `Bạn đang cách địa chỉ khách khoảng ${KM_FORMAT.format(meters / 1000)} km. Hãy đến đúng địa chỉ rồi check-in lại.`
      : 'Bạn đang ở xa địa chỉ khách. Hãy đến đúng địa chỉ rồi check-in lại.';
  }
  if (result.result === 'low_accuracy') return 'Định vị chưa đủ chính xác. Bật GPS/Wi-Fi rồi thử lại.';
  return 'Chưa check-in được. Vui lòng thử lại.';
};

/**
 * Check-in (PO 11/10/2026): the face photo is taken first, then the GPS position (the server
 * accepts up to 5 km), then the check-in, and only a valid check-in stores the face photo.
 */
const handleCheckInWithFace = async (face: File) => {
  actionLoading.value = true;
  checkingIn.value = true;
  try {
    let coords: { lat: number; lng: number; accuracyMeters: number };
    try {
      coords = await getBestPosition();
    } catch {
      const recent = lastPingFix && Date.now() - lastPingFix.at <= RECENT_FIX_MS ? lastPingFix : null;
      if (!recent) {
        notifyError('Không lấy được vị trí. Hãy cho phép trình duyệt dùng vị trí rồi thử lại.');
        return;
      }
      coords = { lat: recent.lat, lng: recent.lng, accuracyMeters: recent.accuracyMeters };
    }

    let result: Record<string, unknown>;
    try {
      result = await ordersApi.checkIn(jobId, coords);
    } catch (err: unknown) {
      notifyError(userFacingError(err, 'Chưa check-in được. Vui lòng thử lại.'));
      return;
    }
    if (result.result !== 'valid') {
      notifyError(checkInRefusal(result));
      return;
    }

    gpsCheckedIn.value = true;
    stopLocationPing();
    checkingIn.value = false;
    uploadingPhase.value = 'CHECKIN_FACE';
    let faceSaved = false;
    try {
      await ordersApi.uploadEvidence(jobId, { phase: 'CHECKIN_FACE', file: face });
      faceUploaded.value = true;
      faceSaved = true;
    } catch {
      // The check-in stands; the next step asks for the face photo again.
    }
    await loadJob(jobId, { silent: true });
    if (faceSaved) {
      notifySuccess('Đã check-in. Giờ chụp ảnh máy trước khi sửa.');
    } else {
      notifyError('Đã check-in nhưng chưa lưu được ảnh khuôn mặt. Bấm "Chụp khuôn mặt check-in" để chụp lại.');
    }
  } finally {
    actionLoading.value = false;
    checkingIn.value = false;
    uploadingPhase.value = null;
  }
};

/** More "before" photos: after check-in and once the face photo is stored (the server refuses earlier). */
const canAddBeforePhoto = computed(() => statusUpper.value === 'EN_ROUTE' && gpsCheckedIn.value && hasFacePhoto.value && !completionRequested.value && !isCompleted.value && !actionLoading.value && remainingEvidenceSlots.value > 0);
const canAddAfterPhoto = computed(() => statusUpper.value === 'UNDER_REPAIR' && !completionRequested.value && !isCompleted.value && !actionLoading.value && remainingEvidenceSlots.value > 0);
const openBeforeCamera = () => {
  if (canAddBeforePhoto.value) openCamera('before');
};
const canDeleteEvidence = (evidence: EvidenceRecord) => {
  if (!ordersApi.deleteEvidence || completionRequested.value || isCompleted.value || actionLoading.value) return false;
  const type = String(evidence.type ?? '').toLowerCase();
  return (type === 'before' && statusUpper.value === 'EN_ROUTE') || (type === 'after' && statusUpper.value === 'UNDER_REPAIR');
};
// Uploading evidence and requesting completion are separate actions.
const handleUploadAfter = async (files: File[]) => {
  if (!canAddAfterPhoto.value) return;
  await uploadSelectedEvidence('AFTER', files);
};

const onCameraCapture = async (capture: File | File[]) => {
  const files = Array.isArray(capture) ? capture : [capture];
  const purpose = cameraPurpose.value;
  cameraPurpose.value = null;
  if (purpose === 'checkin' && files[0]) await handleCheckInWithFace(files[0]);
  else if (purpose === 'face' && files[0]) await uploadSelectedEvidence('CHECKIN_FACE', [files[0]]);
  else if (purpose === 'before') await uploadSelectedEvidence('BEFORE', files);
  else if (purpose === 'after') await handleUploadAfter(files);
};

const retryPendingEvidenceUpload = async () => {
  const pending = pendingEvidenceUpload.value;
  if (!pending || actionLoading.value) return;
  pendingEvidenceUpload.value = null;
  await uploadSelectedEvidence(pending.phase, pending.files);
};

watch(
  () => job.value?.laborWarrantyDays,
  (days) => { if (quoteLaborWarranty.value === '' && days != null) quoteLaborWarranty.value = days; },
  { immediate: true },
);
const quoteLaborWarrantyValid = computed(() => {
  const days = quoteLaborWarranty.value;
  return days === '' || (Number.isInteger(days) && days >= 0 && days <= 3650);
});

/** One cost line as the technician reads it: labour, or a part with its quantity and where it comes from. */
function costLineLabel(item: { type: string; description: string; quantity: number; partSource?: string | null; partNameSnapshot?: string | null }): string {
  if (String(item.type).toUpperCase() === 'LABOR') return `Tiền công: ${item.description}`;
  const source = item.partSource === 'fixhome' ? 'FixHome' : item.partSource === 'technician' ? 'thợ tự có' : 'mua ngoài';
  return `${item.partNameSnapshot || item.description} × ${item.quantity} · ${source}`;
}
const quotationStatusLabel = computed(() => ({ approved: 'Khách đã duyệt', accepted: 'Khách đã duyệt', sent: 'Chờ khách duyệt', pending: 'Chờ khách duyệt', rejected: 'Khách từ chối', superseded: 'Đã thay bằng bản mới', draft: 'Bản nháp' } as Record<string, string>)[String(job.value?.quotation?.status ?? '').toLowerCase()] ?? '');
const jobBilling = computed(() => orderBilling(job.value, jobInvoice.value, additionalCosts.value));
/** The customer's guarantee paid part of the bill: the server says what is left to collect. Null: the whole bill, as before. */
const guaranteeLines = computed(() => invoiceGuaranteeLines(visitGroupId.value ? visitCheckout.value : jobInvoice.value));
const guaranteeBillPaid = computed(() => isPaid.value || (!!visitGroupId.value && visitCheckout.value?.paid === true));
const cashDue = computed(() => guaranteeLines.value?.due ?? jobBilling.value.total);
const financialStage = computed(() => jobInvoice.value ? (isPaid.value ? 'Hóa đơn · Đã thanh toán' : 'Hóa đơn cuối cùng')
  : String(job.value?.quotation?.status).toLowerCase() === 'approved' ? 'Báo giá đã duyệt · Tạm tính' : 'Báo giá dự kiến');
const quotationValid = computed(() => quotationItems.value.length > 0 && quotationItems.value.every(item =>
  !!item.description.trim() && item.description.length <= 2000 && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 1000 &&
  Number.isInteger(item.unitPrice) && item.unitPrice >= 0 && item.unitPrice <= 999999999 &&
  item.type === 'LABOR',
) && quoteLaborWarrantyValid.value);
const cancelQuotation = () => {
  quoteEditorDismissed.value = true;
  quotationItems.value = [];
  quoteLaborWarranty.value = job.value?.laborWarrantyDays ?? '';
  editingQuotation.value = false;
};

const handleSubmitQuotation = async () => {
  if (workStopped.value || actionLoading.value || completionRequested.value || jobInvoice.value || !quotationValid.value || ['approved', 'accepted'].includes(String(job.value?.quotation?.status).toLowerCase())) return;
  const submittedJobId = jobIdRef.value;
  actionLoading.value = true;
  try {
    const days = quoteLaborWarranty.value;
    await ordersApi.submitQuotation(
      submittedJobId,
      quotationItems.value.map((item) => (item.type === 'LABOR' && days !== '' ? { ...item, warrantyDays: days } : item)),
    );
    if (submittedJobId !== jobIdRef.value) return;
    quotationSubmitted.value = true;
    editingQuotation.value = false;
    quoteEditorDismissed.value = false;
    quotationItems.value = [];
    notifySuccess('Đã gửi báo giá, chờ khách duyệt.');
    await loadJob(jobId, { silent: true });
  } catch (err) {
    if (submittedJobId !== jobIdRef.value) return;
    notifyError(userFacingError(err, 'Chưa gửi được báo giá. Kiểm tra nội dung và giá rồi thử lại.'));
  } finally {
    if (submittedJobId === jobIdRef.value) actionLoading.value = false;
  }
};

watch(canQuoteAdditional, allowed => { if (!allowed) showAdditionalCostForm.value = false; });

function openAdditionalCostForm(revise?: AdditionalCostRecord) {
  if (!canQuoteAdditional.value || actionLoading.value || acSubmitting.value) return;
  acReviseId.value = revise?.id ?? null;
  acReviseRecord.value = revise ?? null;
  acFormKey.value += 1;
  showAdditionalCostForm.value = true;
  sections.extra = true;
  void nextTick(() => {
    const form = document.getElementById('job-extra-costs');
    form?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    acForm.value?.focus();
  });
}

async function handleSubmitAdditionalCost(body: { reason: string; items: ExtraCostItemPayload[]; evidenceUrls?: string[] }) {
  if (!canQuoteAdditional.value || acSubmitting.value || actionLoading.value) return;
  const id = jobIdRef.value;
  const reviseId = acReviseId.value;
  acSubmitting.value = true;
  try {
    const saved = reviseId
      ? await ordersApi.reviseAdditionalCost(reviseId, body)
      : await ordersApi.createAdditionalCost(id, body);
    if (id !== jobIdRef.value) return;
    additionalCosts.value = [saved, ...additionalCosts.value.filter((c) => c.id !== saved.id && c.id !== reviseId)];
    const key = queryKeys.orders.technicianDetail(id);
    const bundle = queryClient.getQueryData<TechnicianJobBundle>(key);
    if (bundle?.job?.id === id) queryClient.setQueryData(key, { ...bundle, costs: additionalCosts.value });
    cache.markChanged(affectedBy.orderChange);
    showAdditionalCostForm.value = false;
    notifySuccess('Đã gửi chi phí phát sinh, chờ khách duyệt.');
  } catch (err: unknown) {
    if (id === jobIdRef.value) notifyError(userFacingError(err, 'Chưa gửi được chi phí phát sinh. Vui lòng thử lại.'));
  } finally {
    if (id === jobIdRef.value) acSubmitting.value = false;
  }
}

const AC_STATUS_LABELS: Record<string, string> = {
  PENDING_APPROVAL: 'Chờ khách duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  EXPIRED: 'Hết hạn chờ duyệt',
  CANCELLED: 'Đã huỷ',
};

// SM-03: after a refusal the technician may ask the manager to look at that one cost, within 7 days.
const costReport = ref<AdditionalCostRecord | null>(null);
const costReportOpen = ref(false);
function openCostReport(cost: AdditionalCostRecord) {
  costReport.value = cost;
  costReportOpen.value = true;
}
async function onCostReported(result: QuoteReportResult) {
  costReportOpen.value = false;
  notifySuccess(`Đã gửi yêu cầu xem xét chi phí phát sinh.${result.caseCode ? ` Mã yêu cầu: ${result.caseCode}` : ''}`);
  await liveRefresh(jobIdRef.value, ['additional_cost']);
}

const technicianReportSent = ref(false);
const reportTargetOrderId = ref<string | null>(null);
const reportDevices = computed(() => {
  const groupId = visitGroupId.value;
  if (!groupId || visitCheckout.value?.visitGroupId !== groupId) return [];
  return visitCheckout.value.devices.slice(0, VISIT_DEVICE_LIMIT).flatMap(device => {
    const id = device.serviceOrderId;
    const child = id ? authorizedVisitChildBundle(id, groupId)?.job : null;
    return id && child && child.arrivalVerified && !child.workStopped && device.state === 'open'
      && ['EN_ROUTE', 'UNDER_REPAIR'].includes(String(child.status).toUpperCase())
      ? [{ id, label: `Máy ${device.sequence}${device.deviceLabel ? ` · ${device.deviceLabel}` : ''}` }] : [];
  });
});
const reportGroupDevices = computed(() => {
  const groupId = visitGroupId.value;
  if (!groupId || visitCheckout.value?.visitGroupId !== groupId) return [];
  return visitCheckout.value.devices.map(device => {
    const child = device.serviceOrderId ? authorizedVisitChildBundle(device.serviceOrderId, groupId)?.job : null;
    const protectedDevice = device.state !== 'open' || device.paid || !!child?.completionRequestedAt
      || ['COMPLETED', 'CANCELLED'].includes(String(child?.status).toUpperCase());
    return { id: device.bookingId, label: `Máy ${device.sequence}${device.deviceLabel ? ` · ${device.deviceLabel}` : ''}`,
      disposition: protectedDevice ? 'protected' as const : child && child.arrivalVerified && !child.workStopped
        && ['EN_ROUTE', 'UNDER_REPAIR'].includes(String(child.status).toUpperCase()) ? 'active' as const : 'unknown' as const };
  });
});
async function groupInterruptionRecorded(result: GroupStopResult) {
  if (!mounted || result.groupId !== visitGroupId.value || !result.stopped.some(child => child.orderId === jobIdRef.value)) return;
  cannotContinueOpen.value = false;
  repairFailedOpen.value = false;
  if (job.value?.id === jobIdRef.value) job.value = { ...job.value, workStopped: true, assignmentReleased: true, operationalDisposition: 'STOPPED' };
  stopLocationPing();
  cache.markChanged(affectedBy.orderChange);
  clearPrefetchedVisitOrders();
  notifySuccess(`Đã dừng ${result.stopped.length} máy, giữ nguyên ${result.preserved.length} máy. Tiền và linh kiện cũ cần đối soát riêng.`);
  await loadJob(jobIdRef.value, { silent: true }).catch(() => undefined);
}
const reportEvidence = computed(() => evidences.value.filter(item => item.mediaUrl?.trim())
  .map((item, index) => ({ url: item.mediaUrl, label: `Ảnh hiện trường ${index + 1}` })));
const canCreateTypedTechnicianReport = computed(() => !recordedInterruption.value && gpsCheckedIn.value
  && ['EN_ROUTE', 'UNDER_REPAIR'].includes(statusUpper.value));
const canStopOnsite = computed(() => canCreateTypedTechnicianReport.value && !completionRequested.value && !actionLoading.value);
function openCannotContinue() {
  if (!canCreateTypedTechnicianReport.value) return;
  moreOpen.value = false;
  cannotContinueOpen.value = true;
}
async function interruptionRecorded(result: CustomerContinuation) {
  const source = result.customerContinuation.source;
  if (!mounted || source?.serviceOrderId !== jobIdRef.value || source.bookingId !== job.value?.bookingId) return;
  interruptionByOrder.value[source.serviceOrderId] = result;
  cannotContinueOpen.value = false;
  repairFailedOpen.value = false;
  notifySuccess(result.workStopped ? 'Đã dừng công việc và nhả phân công. Tiền cũ được đối soát riêng.' : 'Đã ghi nhận gián đoạn. Đơn chưa được hủy; tiền và linh kiện cũ vẫn cần đối soát riêng.');
  cache.markChanged(affectedBy.orderChange);
  await loadJob(source.serviceOrderId, { silent: true }).catch(() => undefined);
}
async function selectReportDevice(orderId: string) {
  if (!reportDevices.value.some(device => device.id === orderId) || orderId === jobIdRef.value) return;
  cannotContinueOpen.value = false;
  reportTargetOrderId.value = orderId;
  await router.push({ path: `/tech/jobs/${orderId}`, query: route.query });
}
watch([() => job.value?.id, canCreateTypedTechnicianReport], () => {
  if (reportTargetOrderId.value === job.value?.id && job.value?.id === jobIdRef.value && canCreateTypedTechnicianReport.value) {
    reportTargetOrderId.value = null;
    cannotContinueOpen.value = true;
  }
});
function technicianSupportReported(caseId: string) {
  technicianReportSent.value = true;
  cannotContinueOpen.value = false;
  notifySuccess('Đã gửi báo cáo hỗ trợ. Công việc vẫn tiếp tục; báo cáo này không dừng hoặc hủy đơn.');
  // A04: the card keeps "Đã gửi yêu cầu #…" and reads that exact case, not the first rows of the list.
  complaintPanel.value?.showReceipt(caseId);
}

async function loadCashIntent(data: ServiceOrderItem | null = job.value) {
  if (!data?.id) return;
  const scopeKind: CashIntentScopeKind = data.visitGroupId ? 'VISIT_GROUP' : 'SOLO';
  const scopeId = data.visitGroupId ?? data.id;
  const key = `${scopeKind}:${scopeId}`;
  if (cashIntentScopeKey !== key) {
    cashIntentScopeKey = key;
    cashIntentCapability.value = null;
    cashReceiveCommandId.value = null;
    cashIntentReadVersion += 1;
  }
  if (cashIntentReadInFlight?.key === key) return cashIntentReadInFlight.promise;
  const version = ++cashIntentReadVersion;
  const promise = (async () => {
    try {
      const capability = await cashIntentsApi.get(scopeKind, scopeId);
      if (mounted && version === cashIntentReadVersion && key === cashIntentScopeKey && jobIdRef.value === data.id) {
        cashIntentCapability.value = capability;
      }
    } catch {
      // Preserve the last known capability and intent; never infer the flag from an error.
    } finally {
      if (cashIntentReadInFlight?.version === version) cashIntentReadInFlight = null;
    }
  })();
  cashIntentReadInFlight = { key, version, promise };
  return promise;
}
const handleCompleteOrder = async () => {
  if (!hasAfterPhoto.value) {
    notifyError('Chụp ít nhất một ảnh sau sửa trước khi gửi hoàn thành.');
    return;
  }
  if (completionBlockers.value.length > 0) {
    notifyError(completionBlockers.value[0]);
    return;
  }
  if (!canRequestCompletion.value) return;
  workflowDialogPreviousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  completionConfirmOpen.value = true;
};
const confirmCompleteRepair = async () => {
  if (!completionConfirmOpen.value || !canRequestCompletion.value) return;
  const id = jobIdRef.value;
  actionLoading.value = true;
  try {
    await ordersApi.completeRepair(id, { completionNote: 'Hoàn tất công việc' });
    if (id !== jobIdRef.value) return;
    // Freeze locally as soon as the server accepts, even if the background read fails.
    completionRequested.value = true;
    completionConfirmOpen.value = false;
    await loadJob(id, { silent: true });
    if (id === jobIdRef.value) notifySuccess('Đã gửi yêu cầu hoàn thành. Chờ khách hàng kiểm tra và xác nhận nghiệm thu.');
  } catch (err) {
    if (id === jobIdRef.value) notifyError(userFacingError(err, 'Chưa hoàn thành được. Kiểm tra ảnh sau sửa và chi phí đang chờ duyệt.'));
  } finally {
    if (id === jobIdRef.value) actionLoading.value = false;
  }
};

function newCashCommandId(): string { return globalThis.crypto.randomUUID(); }

async function handleReceiveCashIntent() {
  const intent = cashIntent.value;
  if (!cashFirstEnabled.value || intent?.status !== 'pending' || actionLoading.value) return;
  const orderId = jobIdRef.value;
  const scopeKind = intent.scopeKind;
  const scopeId = intent.scopeId;
  if (scopeId !== (scopeKind === 'VISIT_GROUP' ? visitGroupId.value : orderId)) return;
  cashReceiveCommandId.value ??= newCashCommandId();
  actionLoading.value = true;
  actionMessage.value = null;
  try {
    const updated = await cashIntentsApi.receive(scopeKind, scopeId, {
      intentId: intent.id,
      commandId: cashReceiveCommandId.value,
      receivedAmountVnd: intent.customerDueVnd,
    });
    if (orderId !== jobIdRef.value || scopeId !== (scopeKind === 'VISIT_GROUP' ? visitGroupId.value : orderId)) return;
    cashIntentCapability.value = { cashFirstEnabled: true, intent: updated };
    if (updated.status !== 'received') {
      await loadCashIntent();
      throw new Error('Máy chủ chưa xác nhận kỹ thuật viên đã nhận tiền mặt.');
    }
    cashReceiveCommandId.value = null;
    notifySuccess('Máy chủ đã ghi nhận kỹ thuật viên nhận tiền mặt. Trạng thái thanh toán sẽ được cập nhật từ hóa đơn.');
    if (scopeKind === 'VISIT_GROUP') void loadVisitCheckout();
    void loadJob(orderId, { silent: true }).catch(() => undefined);
  } catch (error) {
    await loadCashIntent();
    if (scopeKind === 'VISIT_GROUP') await loadVisitCheckout();
    notifyError(userFacingError(error, 'Chưa xác nhận được tiền mặt. Hãy kiểm tra trạng thái trước khi thử lại.'));
  } finally {
    actionLoading.value = false;
  }
}

const handleDeclareCash = async () => {
  if (actionLoading.value || cashIntentCapability.value === null || cashFirstEnabled.value) return;
  if (!visitGroupId.value && hasCashPayment.value !== 'YES') return;
  if (!Number.isFinite(declaredCashAmount.value) || declaredCashAmount.value < 0) {
    notifyError('Vui lòng nhập số tiền mặt đã thu.');
    return;
  }
  const orderId = jobIdRef.value;
  const groupId = visitGroupId.value;
  const cashScope: FundedCashScope = groupId
    ? { kind: 'VISIT_GROUP', id: groupId }
    : { kind: 'SOLO', serviceOrderId: orderId };
  const scopeKey = groupId ? `VISIT_GROUP:${groupId}` : `SOLO:${orderId}`;
  try {
    actionLoading.value = true;
    actionMessage.value = null;
    let reservation: FundedCashReservation;
    try {
      reservation = await fundedCheckoutApi.cashReservation(cashScope);
    } catch (error) {
      if (!(error instanceof NoActiveFundedCashReservationError)) throw error;
      if (uncertainFundedCashScopes.has(scopeKey)) {
        throw new Error('Chưa xác định được lần khai báo trước. Hãy làm mới trạng thái trước khi thử lại.');
      }
      // An explicit no-hold result preserves the established gross cash path.
      // Authorization, lookup failures, ambiguity and expiry never reach here.
      if (orderId !== jobIdRef.value || groupId !== visitGroupId.value
        || (!groupId && hasCashPayment.value !== 'YES')) return;
      if (groupId) {
        await visitGroupsApi.declareCash(groupId, declaredCashAmount.value);
        await loadVisitCheckout();
        notifySuccess('Đã báo nhận tiền mặt cả lượt, chờ khách xác nhận.');
      } else {
        const res = await ordersApi.declareCashSettlement(orderId, {
          declaredAmount: declaredCashAmount.value,
          technicianNotes: technicianCashNotes.value,
        });
        cashSettled.value = true;
        hasCashPayment.value = 'YES';
        cashSettlementStatus.value = String(res.status || 'pending_confirmation') as
          | 'pending_confirmation'
          | 'confirmed'
          | 'disputed';
        notifySuccess('Đã khai báo tiền mặt, chờ khách xác nhận.');
      }
      return;
    }

    if (orderId !== jobIdRef.value || groupId !== visitGroupId.value
      || (!groupId && hasCashPayment.value !== 'YES')) return;
    if (reservation.customerDueVnd <= 0) {
      throw new Error('Voucher này không còn khoản tiền mặt cần thu. Hãy làm mới trạng thái thanh toán.');
    }
    uncertainFundedCashScopes.add(scopeKey);
    await fundedCheckoutApi.declareCash(cashScope, reservation.voucherReservationId, {
      declaredAmount: reservation.customerDueVnd,
      technicianNotes: technicianCashNotes.value,
    });
    uncertainFundedCashScopes.delete(scopeKey);
    if (orderId !== jobIdRef.value || groupId !== visitGroupId.value) return;
    declaredCashAmount.value = reservation.customerDueVnd;
    cashSettled.value = true;
    hasCashPayment.value = 'YES';
    cashSettlementStatus.value = 'pending_confirmation';
    if (groupId) await loadVisitCheckout();
    notifySuccess(groupId
      ? 'Đã báo nhận tiền mặt cả lượt, chờ khách xác nhận.'
      : 'Đã khai báo tiền mặt, chờ khách xác nhận.');
  } catch (err) {
    notifyError(err instanceof NoActiveFundedCashReservationError
      ? err.message
      : userFacingError(err, 'Chưa khai báo được tiền mặt. Vui lòng thử lại.'));
  } finally {
    actionLoading.value = false;
  }
};

const refreshingStatus = ref(false);
const refreshJobStatus = async () => {
  moreOpen.value = false;
  refreshingStatus.value = true;
  try {
    await loadJob(jobId, { silent: true });
    if (isCompleted.value || job.value?.status === 'COMPLETED') {
      notifySuccess('Đơn đã hoàn thành.');
    } else if (isPaid.value) {
      notifySuccess('Khách đã thanh toán.');
    } else {
      notifySuccess('Đã cập nhật.');
    }
  } catch {
    notifyError('Chưa cập nhật được. Vui lòng thử lại.');
  } finally {
    refreshingStatus.value = false;
  }
};

const startFixedPriceRepairFromBefore = async () => {
  if (!canRecoverFixedPriceRepair.value || actionLoading.value) return;
  actionLoading.value = true;
  actionMessage.value = null;
  try {
    try {
      await ordersApi.startRepair(jobId);
    } catch (err: unknown) {
      notifyError(userFacingError(err, 'Chưa bắt đầu được sửa chữa. Vui lòng thử lại.'));
      try { await loadJob(jobId, { silent: true }); } catch { /* Keep the start-repair error visible. */ }
      return;
    }

    try {
      await loadJob(jobId, { silent: true });
      notifySuccess('Đã bắt đầu sửa chữa.');
    } catch (err: unknown) {
      notifyError(userFacingError(err, 'Đã gửi yêu cầu bắt đầu sửa chữa nhưng chưa tải lại được trạng thái.'));
    }
  } finally {
    actionLoading.value = false;
  }
};

const toggleMore = async () => {
  moreOpen.value = !moreOpen.value;
  if (moreOpen.value) {
    await nextTick();
    document.querySelector<HTMLElement>('[data-more-menu] [role="menuitem"]')?.focus();
  }
};
</script>

<template>
  <div class="w-full mx-auto space-y-5" :class="job && nowStep?.action ? 'pb-24 sm:pb-0' : ''" data-testid="technician-job-detail-shell">
    <!-- Top bar: back link on left, overflow actions menu on right -->
    <div
      class="flex items-center justify-between gap-3 relative"
      :class="moreOpen ? 'z-40' : 'z-10'"
    >
      <a
        href="/tech/jobs"
        class="inline-flex items-center gap-1.5 h-9 -ml-1 px-1 rounded-lg text-sm font-medium text-ink-600 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 whitespace-nowrap transition-colors"
        @click.prevent="router.push('/tech/jobs')"
      >
        <ArrowLeft :size="16" /> Công việc
      </a>

      <div v-if="job && !loading && !historicalJob" class="relative shrink-0" data-more-menu>
        <button
          type="button"
          class="h-9 px-3 rounded-xl border border-ink-200 bg-white text-sm font-medium text-ink-700 hover:bg-ink-50 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 cursor-pointer"
          aria-haspopup="menu"
          :aria-expanded="moreOpen"
          data-testid="job-more-button"
          @click="toggleMore"
        >
          <MoreHorizontal :size="18" />
          Thêm
        </button>
        <div v-if="moreOpen" class="fixed inset-0 z-40" @click="moreOpen = false" />
        <Transition
          enter-active-class="transition ease-out duration-150 motion-reduce:transition-none"
          enter-from-class="opacity-0 scale-95 -translate-y-1.5"
          enter-to-class="opacity-100 scale-100 translate-y-0"
          leave-active-class="transition ease-in duration-100 motion-reduce:transition-none"
          leave-from-class="opacity-100 scale-100 translate-y-0"
          leave-to-class="opacity-0 scale-95 -translate-y-1.5"
        >
          <div
            v-if="moreOpen"
            role="menu"
            class="absolute right-0 mt-2 w-60 origin-top-right bg-white rounded-2xl border border-ink-200 shadow-(--shadow-e3) py-1.5 z-50 text-sm"
            @keydown.esc="moreOpen = false"
          >
            <button type="button" role="menuitem" class="w-full h-11 px-4 flex items-center gap-3 text-ink-700 hover:bg-ink-50 text-left transition-colors" @click="refreshJobStatus">
              <RefreshCw :size="16" class="text-ink-500" :class="{ 'animate-spin': refreshingStatus }" />
              Làm mới
            </button>
            <button
              v-if="canCreateTypedTechnicianReport"
              type="button"
              role="menuitem"
              class="w-full min-h-11 px-4 py-2 flex items-center gap-3 whitespace-normal text-ink-700 hover:bg-ink-50 text-left transition-colors"
              data-testid="job-cannot-continue-menu"
              @click="openCannotContinue"
            >
              <Flag :size="16" class="shrink-0 text-ink-500" />
              Báo cáo vấn đề sửa chữa
            </button>
            <button
              v-if="canReport && !gpsCheckedIn"
              type="button"
              role="menuitem"
              class="w-full h-11 px-4 flex items-center gap-3 text-ink-700 hover:bg-ink-50 text-left transition-colors"
              @click="openReport"
            >
              <Flag :size="16" class="text-ink-500" />
              Báo cáo vấn đề
            </button>
            <button
              v-if="canReportRepairFailed"
              type="button"
              role="menuitem"
              class="w-full h-11 px-4 flex items-center gap-3 text-danger-700 hover:bg-danger-50 text-left transition-colors"
              data-testid="job-repair-failed-menu"
              @click="openRepairFailed"
            >
              <AlertTriangle :size="16" />
              Không sửa được máy này
            </button>
            <button
              v-if="statusUpper === 'UNDER_REPAIR' && !completionRequested"
              type="button"
              role="menuitem"
              class="w-full h-11 px-4 flex items-center gap-3 text-ink-700 hover:bg-ink-50 text-left transition-colors"
              data-testid="delay-report-menu"
              @click="moreOpen = false; delayReportOpen = true"
            >
              <Calendar :size="16" class="text-ink-500" />
              Báo trễ đơn tiếp theo
            </button>
            <button
              v-if="overrun && canReleaseForOverrun"
              type="button"
              role="menuitem"
              class="w-full h-11 px-4 flex items-center gap-3 text-ink-700 hover:bg-ink-50 text-left transition-colors"
              data-testid="overrun-release-menu"
              @click="moreOpen = false; showOverrunModal = true"
            >
              <Calendar :size="16" class="text-ink-500" />
              Không kịp tới, nhả đơn
            </button>
            <template v-if="canWithdraw">
              <div class="my-1.5 border-t border-ink-100" />
              <button
                type="button"
                role="menuitem"
                class="w-full h-11 px-4 flex items-center gap-3 text-danger-600 hover:bg-danger-50 text-left transition-colors"
                @click="openWithdraw"
              >
                <Ban :size="16" />
                Huỷ đơn
              </button>
            </template>
          </div>
        </Transition>
      </div>
    </div>

    <!-- Result of the last action -->
    <div
      v-if="actionMessage"
      class="px-4 py-3 rounded-xl text-sm flex items-start gap-2 border"
      :class="actionMessage.type === 'success' ? 'bg-success-50 text-success-800 border-success-200' : 'bg-danger-50 text-danger-700 border-danger-200'"
      :role="actionMessage.type === 'success' ? 'status' : 'alert'"
    >
      <CheckCircle2 v-if="actionMessage.type === 'success'" :size="18" class="text-success-600 shrink-0 mt-px" />
      <AlertTriangle v-else :size="18" class="text-danger-600 shrink-0 mt-px" />
      <span class="flex-1 min-w-0 text-pretty">{{ actionMessage.text }}</span>
      <button type="button" class="shrink-0 -m-1 p-1 rounded-lg text-ink-400 hover:text-ink-700" aria-label="Đóng thông báo" @click="actionMessage = null">
        <X :size="16" />
      </button>
    </div>

    <!-- Loading: the shape of the page that is coming -->
    <div v-if="loading" class="space-y-4" aria-busy="true" aria-label="Đang tải công việc" data-testid="technician-job-loading-skeleton">
      <div class="rounded-2xl border border-ink-200 bg-white p-5 space-y-2.5">
        <FhSkeleton height="28px" width="55%" />
        <FhSkeleton height="18px" width="35%" />
      </div>
      <div class="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,.9fr)] lg:items-start">
        <div class="space-y-4">
          <div class="bg-white rounded-2xl border border-ink-200 p-5 sm:p-6 space-y-3">
            <FhSkeleton height="10px" width="100%" rounded="full" />
            <FhSkeleton height="22px" width="60%" />
            <FhSkeleton height="16px" width="80%" />
            <FhSkeleton height="44px" width="200px" rounded="md" />
          </div>
          <div class="bg-white rounded-2xl border border-ink-200 p-5 sm:p-6 space-y-3">
            <FhSkeleton height="18px" width="40%" />
            <FhSkeleton height="16px" :count="3" />
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-ink-200 p-5 space-y-3">
          <FhSkeleton height="18px" width="45%" />
          <FhSkeleton height="56px" width="100%" rounded="md" />
          <FhSkeleton height="40px" width="100%" rounded="md" />
        </div>
      </div>
    </div>

    <!-- Historical read-only detail: the technician no longer holds this order -->
    <div
      v-else-if="historicalJob"
      data-testid="technician-historical-detail"
      class="animate-slide-up rounded-2xl border border-ink-200/90 bg-white p-5 sm:p-6 space-y-3 shadow-2xs"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="text-lg font-bold text-ink-900">Công việc <span class="font-num whitespace-nowrap">{{ historicalJob.code }}</span></h1>
        <FhStatusPill :status="historicalPill(historicalJob).status" :label="historicalPill(historicalJob).label" />
      </div>
      <p class="text-sm text-ink-600">Ngày ghi nhận: <span class="font-num whitespace-nowrap">{{ vnDateString(historicalJob.createdAt) }}</span></p>
      <p v-if="historicalJob.serviceName" class="text-sm text-ink-700">{{ historicalJob.serviceName }}</p>
      <CancellationNote v-if="historicalJob.cancellation" :cancellation="historicalJob.cancellation" audience="technician" />
      <p v-else-if="historicalCancelNote(historicalJob)" class="text-sm text-ink-700" data-testid="historical-cancel-note">{{ historicalCancelNote(historicalJob) }}<template v-if="historicalJob.status === 'CANCELLED' && historicalJob.cancelledAt"> · <span class="font-num whitespace-nowrap">{{ vnDateTimeString(historicalJob.cancelledAt) }}</span></template></p>
      <TechnicianGuaranteeNote v-if="historicalJob.guaranteeOutcome" :outcome="historicalJob.guaranteeOutcome" :cancellation="historicalJob.cancellation" />
      <p v-if="historicalJob.workStopped" class="text-sm text-ink-600">Công việc đã dừng và phân công đã được nhả. Nghĩa vụ tiền cũ được đối soát riêng.</p>
      <p class="text-sm text-ink-600">Bạn không còn phụ trách đơn này nên không xem được thông tin của khách.</p>
      <p v-if="inspectionCollectLoading" role="status" class="text-sm text-ink-600" data-testid="inspection-fee-collect-loading">Đang kiểm tra phí kiểm tra…</p>
      <div v-else-if="inspectionCollectReadFailed" role="alert" class="flex flex-wrap items-center justify-between gap-2 text-sm text-danger-700" data-testid="inspection-fee-collect-read-error">
        <span>Chưa kiểm tra được phí kiểm tra.</span>
        <FhButton variant="secondary" size="sm" @click="retryInspectionCollection">Thử lại</FhButton>
      </div>
      <InspectionFeeCollectCard
        v-else-if="inspectionCollectAmount"
        :amount="inspectionCollectAmount"
        :state="inspectionCollectShownState"
        :cash-first="inspectionCollectCashFirst"
        :visit="!!inspectionVisitDue"
        :error="inspectionCollectError"
        @declare="declareInspectionCash"
      />
      <QuoteDeclinedActions v-if="quoteDeclined" :key="quoteDeclined.quotationId" :declined="quoteDeclined" @changed="loadJob(jobId)" />
      <!-- L03: the only way in to an appeal of the cancellation (PO default 0.2.2). -->
      <TechnicianHistoricalAppeal v-if="historicalJob.status === 'CANCELLED'" :key="historicalJob.id" :order-id="historicalJob.id" />
      <nav class="flex flex-wrap gap-2" aria-label="Tiếp tục công việc">
        <FhButton v-for="sibling in historicalSiblingLinks" :key="sibling.id" size="md" :data-testid="`historical-sibling-${sibling.sequence}`" @click="router.push({ path: `/tech/jobs/${sibling.id}` })">Tiếp tục máy {{ sibling.sequence }}</FhButton>
        <FhButton variant="secondary" size="md" data-testid="historical-jobs" @click="router.push({ path: '/tech/jobs' })">Danh sách công việc</FhButton>
      </nav>
      <!-- A06: support cases this technician sent stay readable after the order moved to history; nothing new is sent here. -->
      <div id="order-support" tabindex="-1" class="scroll-mt-24 focus:outline-none" data-testid="historical-support">
        <OrderComplaintPanel
          :order-id="historicalJob.id"
          order-status="CANCELLED"
          role="technician"
          inline
          read-only
          :focus-case-id="linkedSupportCaseId"
        >
          <template #case-extra="{ item }">
            <PartySupportChat :case-id="item.id" :case-open="item.status === 'open' || item.status === 'in_review'" />
          </template>
        </OrderComplaintPanel>
      </div>
    </div>

    <!-- Could not load at all: one friendly line and a retry -->
    <div v-else-if="loadFailed && !job" class="rounded-2xl border border-ink-200 bg-white p-6 text-center space-y-3 shadow-2xs" role="alert">
      <p class="text-sm text-ink-700">Chưa tải được công việc. Vui lòng thử lại.</p>
      <FhButton variant="secondary" @click="loadJob(jobId)">Thử lại</FhButton>
    </div>

    <template v-else-if="job">
      <!-- 1. Header: service artwork, title, code, status -->
      <div class="overflow-hidden rounded-2xl border border-ink-200/75 bg-white shadow-(--shadow-e1)">
        <div class="relative overflow-hidden bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-4 sm:px-6 sm:py-5">
          <div
            class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-36 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
            aria-hidden="true"
          >
            <img
              :src="'/images/ui/detail-order-home.png'"
              alt=""
              data-testid="tech-job-header-ambient-artwork"
              class="h-20 w-24 sm:h-24 sm:w-28 object-contain object-center p-1"
              loading="lazy"
            />
          </div>
          <div class="relative z-10 flex flex-wrap items-start justify-between gap-3 sm:pr-32">
            <!-- On a phone the name takes the whole row and the status pill goes below it, instead of squeezing the name. -->
            <div class="flex items-start gap-3.5 min-w-0 basis-full lg:basis-0 flex-1">
              <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-brand-50/70 border border-brand-100/80 flex items-center justify-center shrink-0 p-1.5 overflow-hidden">
                <img
                  :src="getServiceArtworkUrl({ name: job.serviceName })"
                  alt=""
                  class="w-full h-full object-contain select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <div class="min-w-0 flex-1">
                <h1 class="text-xl sm:text-2xl font-bold text-ink-900 text-balance leading-snug">{{ job.serviceName || 'Chi tiết công việc' }}</h1>
                <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-500">
                  <span class="font-num font-medium text-ink-600 whitespace-nowrap">#{{ job.code }}</span>
                  <span aria-hidden="true">·</span>
                  <span>{{ sessionLabel({ bookingMode: job.bookingMode, slot: job.slot, start: job.scheduledAt }) }}</span>
                </p>
                <CustomerHighRiskBadge v-if="job.customerHighRisk === true" stage="assigned" class="mt-2.5" />
                <GuaranteeIndicator :guarantee="readTechnicianGuarantee(job)" :high-risk="job.customerHighRisk === true" class="mt-2" />
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <FhStatusPill :status="workStopped ? 'CANCELLED' : job.status" :label="workStopped ? 'Đã dừng công việc' : job.status === 'EN_ROUTE' && job.arrivalVerified ? VISIT_DEVICE_ARRIVED_LABEL : undefined" />
            </div>
          </div>
        </div>
      </div>
      <section v-if="isCancelled && job.cancellation" class="rounded-2xl border border-ink-200 bg-white p-4 sm:p-5"><CancellationNote :cancellation="job.cancellation" audience="technician" /></section>
      <QuoteDeclinedActions v-if="quoteDeclined" :key="quoteDeclined.quotationId" :declined="quoteDeclined" :items="job.quotation?.items" @changed="loadJob(jobId)" />
      <QuoteDisputeNotice v-if="job.quotation?.dispute" :dispute="job.quotation.dispute" audience="technician" />
      <section
        v-if="visitGroupId"
        class="rounded-2xl bg-white border border-ink-200 p-4 flex flex-wrap items-center gap-3 text-sm"
        data-testid="job-visit"
      >
        <div v-if="visitCheckout?.visitGroupId === visitGroupId && visitCheckout.devices.length > 1" class="min-w-0 flex-1 basis-full">
          <TechnicianVisitDeviceNavigator
            :devices="visitCheckout.devices"
            :active-order-id="job.id"
            :status-by-order-id="visitDeviceStatusByOrderId"
            :overview-by-order-id="visitDeviceOverview"
          />
        </div>
        <p v-else class="flex-1 min-w-0 text-ink-700 text-pretty">Thiết bị này thuộc một lượt sửa nhiều máy: mỗi máy báo giá riêng, khách trả tiền một lần cho cả lượt.</p>
      </section>

      <section
        v-if="overrun && canReleaseForOverrun"
        class="rounded-2xl bg-white border border-brand-200 p-4 flex flex-wrap items-center gap-3"
        data-testid="overrun-release-card"
      >
        <div class="min-w-0 flex-[1_1_16rem]">
          <p class="font-semibold text-ink-900">Đơn #{{ overrun.currentOrderCode }} chưa xong?</p>
          <p class="text-sm text-ink-600 mt-1">Bạn có thể nhả đơn này để khách chọn kỹ thuật viên khác. Không bị trừ điểm uy tín.</p>
        </div>
        <FhButton variant="secondary" @click="showOverrunModal = true">Nhả đơn</FhButton>
      </section>

      <div class="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,.9fr)] lg:items-start" data-testid="work-console-grid">
      <aside class="order-2 min-w-0 lg:col-start-2 lg:row-span-5 lg:sticky lg:top-20 space-y-4">
      <OrderWarrantyLinks v-if="job" :order-id="job.id" base-path="/tech/warranty" />
      <section data-testid="job-cost-summary" class="animate-slide-up-delay-1 overflow-hidden rounded-2xl border border-ink-200/80 bg-white text-sm shadow-2xs">
        <div class="relative overflow-hidden border-b border-ink-100/80 bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-5 sm:px-6 sm:py-6 min-h-[6.75rem] sm:min-h-[7.25rem] flex items-center">
          <div
            class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-[35%] flex items-center justify-center overflow-hidden opacity-50 sm:opacity-95"
            aria-hidden="true"
          >
            <div class="absolute inset-0 bg-gradient-to-l from-brand-50/90 via-brand-50/35 to-transparent" />
            <img
              :src="'/images/ui/card-quote-checklist.png'"
              alt=""
              data-testid="tech-job-costs-ambient-artwork"
              class="relative h-24 w-24 sm:h-28 sm:w-28 object-contain object-center p-1.5 sm:p-2"
              loading="lazy"
            />
          </div>
          <div class="relative z-10 pr-24 sm:pr-[35%]">
            <h2 class="text-base sm:text-lg font-semibold text-ink-900">{{ visitGroupId ? 'Máy đang xem · ' : '' }}{{ financialStage }}</h2>
          </div>
        </div>

        <div class="p-5 space-y-3.5 bg-white">
        <div class="rounded-xl border border-ink-200/70 bg-ink-50/80 px-4 py-3 space-y-2.5">
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-xs font-medium uppercase tracking-wide text-ink-500">{{ jobInvoice ? 'Tổng hóa đơn' : 'Tổng báo giá' }}</span>
            <span class="font-num text-xl font-bold text-ink-900">
              <FhMoney v-if="(showQuotationForm ? laborTotal() : jobBilling.total) !== null" :amount="showQuotationForm ? laborTotal() : jobBilling.total" emphasis />
              <span v-else class="text-sm font-medium text-ink-500">Chưa xác định</span>
            </span>
          </div>
          <dl class="grid grid-cols-2 gap-3 border-t border-ink-200/60 pt-2.5 text-xs">
            <div class="min-w-0">
              <dt class="text-ink-500">Tiền công</dt>
              <dd class="mt-0.5 font-num text-sm font-semibold text-ink-900">
                <FhMoney v-if="(showQuotationForm ? laborTotal() : jobBilling.labor) !== null" :amount="showQuotationForm ? laborTotal() : jobBilling.labor" />
                <span v-else class="font-normal text-ink-500">Chưa xác định</span>
              </dd>
            </div>
            <div v-if="!showQuotationForm && Number(jobBilling.parts) > 0" class="min-w-0">
              <dt class="text-ink-500">Linh kiện (đơn cũ)</dt>
              <dd class="mt-0.5 font-num text-sm font-semibold text-ink-900"><FhMoney :amount="jobBilling.parts" /></dd>
            </div>
          </dl>
        </div>
        <!-- Every line of the quotation and of each additional cost, after approval too (BUG DETECTOR 13). -->
        <div v-if="!showQuotationForm && (job?.quotation?.items?.length || additionalCosts.length)" class="border-t border-ink-100 pt-2 text-xs" data-testid="cost-lines">
          <button
            type="button"
            class="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg py-1.5 text-left font-medium text-brand-700 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 cursor-pointer"
            :aria-expanded="sections.costLines"
            @click="sections.costLines = !sections.costLines"
          >
            <span>Xem chi tiết báo giá và phát sinh</span>
            <ChevronDown :size="16" class="shrink-0 text-ink-400 transition-transform duration-200" :class="{ 'rotate-180': sections.costLines }" />
          </button>
          <div v-show="sections.costLines" class="mt-1.5 space-y-2.5">
            <div v-if="job?.quotation?.items?.length" class="rounded-xl bg-ink-50/75 p-3 space-y-1.5" data-testid="cost-lines-quotation">
              <h3 class="font-semibold text-ink-800">Báo giá<span class="font-normal text-ink-500"> · {{ quotationStatusLabel }}</span></h3>
              <ul class="divide-y divide-ink-200/60 text-ink-700">
                <li v-for="(item, index) in job.quotation.items" :key="index" class="flex justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                  <span class="min-w-0">{{ costLineLabel(item) }}</span>
                  <FhMoney :amount="item.lineTotal" class="shrink-0 font-num font-medium text-ink-900" />
                </li>
              </ul>
            </div>
            <div v-for="cost in additionalCosts" :key="cost.id" class="rounded-xl bg-ink-50/75 p-3 space-y-1.5" data-testid="cost-lines-additional">
              <h3 class="font-semibold text-ink-800">Phát sinh<span class="font-normal text-ink-500"> · {{ costStatusLabel(cost, AC_STATUS_LABELS) }}</span></h3>
              <ul class="divide-y divide-ink-200/60 text-ink-700">
                <li v-for="item in cost.items" :key="item.id" class="flex justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                  <span class="min-w-0">{{ costLineLabel(item) }}</span>
                  <FhMoney :amount="item.lineTotal" class="shrink-0 font-num font-medium text-ink-900" />
                </li>
              </ul>
            </div>
          </div>
        </div>
        </div>
      </section>
      <TechnicianPrivateNote :order-id="jobIdRef" class="animate-slide-up-delay-1" />
      </aside>

      <!-- 2. What to do now: one line, one primary button, the steps behind "Xem thêm" -->
      <FhCard v-if="nowStep" data-testid="job-now" class="animate-slide-up order-1 lg:col-start-1">
        <div v-if="!isCancelled" class="mb-4 pb-3.5 border-b border-ink-100">
          <TechnicianJobStepper :steps="steps" />
        </div>
        <h2 class="text-lg font-semibold text-ink-900 text-balance">{{ nowStep.title }}</h2>
        <p v-if="nowStep.hint" class="mt-1 text-sm text-ink-600 text-pretty">{{ nowStep.hint }}</p>
        <div v-if="isRepairing && !completionRequested && completionBlockers.length" class="mt-3 rounded-xl border border-warning-200 bg-warning-50/80 p-3.5 text-sm text-warning-900 space-y-2" role="status" data-testid="completion-blockers">
          <p class="font-semibold flex items-center gap-1.5"><AlertTriangle :size="16" class="text-warning-700 shrink-0" aria-hidden="true" /> Cần xử lý trước khi gửi hoàn thành</p>
          <ul class="list-disc pl-5 space-y-1 text-ink-800">
            <li v-for="blocker in completionBlockers" :key="blocker">{{ blocker }}</li>
          </ul>
        </div>
        <div v-if="pendingEvidenceUpload" class="mt-3 rounded-xl border border-danger-200 bg-danger-50/80 p-3.5 text-sm text-danger-800 space-y-2" role="alert" data-testid="pending-evidence-upload">
          <p class="font-semibold flex items-center gap-1.5"><AlertTriangle :size="16" class="text-danger-600 shrink-0" aria-hidden="true" /> Chưa tải hết ảnh. Còn {{ pendingEvidenceUpload.files.length }} ảnh chưa gửi.</p>
          <div class="flex flex-wrap gap-3 pt-1">
            <button type="button" class="h-10 px-3 rounded-xl bg-danger-600 text-white font-medium hover:bg-danger-700 transition-colors" :disabled="actionLoading" @click="retryPendingEvidenceUpload">Thử gửi lại</button>
            <button type="button" class="h-10 px-3 rounded-xl border border-danger-300 text-danger-800 font-medium hover:bg-danger-100 transition-colors" :disabled="actionLoading" @click="pendingEvidenceUpload = null">Bỏ ảnh còn lại</button>
          </div>
        </div>
        <p v-if="technicianReportSent" class="mt-3 text-sm text-success-700" role="status">
          Quản lý sẽ liên hệ để thống nhất hướng xử lý hoặc đặt lại lịch nếu cần. Đơn mới không được tự động tạo.
        </p>

        <p v-if="additionalCosts.length" class="mt-3 text-sm text-ink-700" data-testid="additional-history-summary">Báo giá bổ sung: {{ additionalHistorySummary }}</p>
        <!-- Quotation form (inspection jobs, after check-in with a photo) -->
        <div v-if="showQuotationForm" class="mt-4 space-y-3" data-testid="quotation-form">
          <details class="text-xs text-ink-600 rounded-xl border border-ink-200/70 bg-ink-50/75 px-3 py-2">
            <summary class="cursor-pointer font-medium text-brand-700"><Info :size="15" aria-hidden="true" class="inline-block align-middle mr-1" /> Thông tin báo giá</summary>
            <p class="mt-2">Báo giá chỉ gồm tiền công. Linh kiện bạn thay được khai trong ứng dụng di động, có giá và tính chung vào hóa đơn khách trả qua FixHome.</p>
          </details>
          <div
            v-for="(item, idx) in quotationItems"
            :key="idx"
            class="p-3 rounded-xl border border-ink-200/90 bg-ink-50/45 flex flex-wrap items-center gap-2.5"
          >
            <span v-if="item.type === 'LABOR'" class="shrink-0 w-20 text-xs font-semibold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg whitespace-nowrap text-center">Tiền công</span>
            <input
              v-if="item.type === 'LABOR'"
              v-model="item.description"
              type="text"
              placeholder="Mô tả công việc..."
              aria-label="Mô tả công việc"
              class="flex-1 min-w-[140px] h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />

            <div class="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-start">
              <input
                v-model.number="item.unitPrice"
                type="number"
                min="0"
                step="1"
                inputmode="numeric"
                placeholder="Đơn giá"
                aria-label="Đơn giá"
                class="w-32 h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-right focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
              <button
                type="button"
                class="shrink-0 w-10 h-10 rounded-xl text-ink-400 hover:text-danger-600 hover:bg-danger-50 inline-flex items-center justify-center ml-auto sm:ml-0 transition-colors"
                aria-label="Xoá dòng này"
                @click="removeItem(idx)"
              >
                <Trash2 :size="16" />
              </button>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="h-10 px-3 rounded-xl text-sm font-medium text-brand-700 hover:bg-brand-50 inline-flex items-center gap-1.5 whitespace-nowrap" @click="addItem('LABOR')">
              <Plus :size="16" /> Thêm tiền công
            </button>
            <button type="button" class="h-10 px-3 rounded-xl text-sm text-ink-600" @click="cancelQuotation">Hủy báo giá</button>
          </div>
          <p v-if="!quotationItems.length" class="text-sm text-ink-500">Chưa có hạng mục báo giá. Thêm tiền công để gửi.</p>
          <label class="flex items-center justify-between gap-3 text-sm" data-testid="quote-labor-warranty">
            <span class="font-medium text-ink-700">Bảo hành công</span>
            <span class="relative w-32 shrink-0">
              <input
                v-model.number="quoteLaborWarranty"
                type="number"
                min="0"
                max="3650"
                step="1"
                inputmode="numeric"
                placeholder="30"
                aria-label="Số ngày bảo hành công"
                class="w-full h-10 pl-3 pr-12 bg-white border border-ink-200 rounded-xl text-sm font-num text-right"
                :class="{ 'border-danger-500': !quoteLaborWarrantyValid }"
              />
              <span class="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-500 pointer-events-none">ngày</span>
            </span>
          </label>
          <dl class="pt-3 border-t border-ink-100 space-y-1 text-sm">
            <div class="flex justify-between gap-3 text-ink-600"><dt>Tiền công</dt><dd class="font-num whitespace-nowrap"><FhMoney :amount="laborTotal()" /></dd></div>
            <div class="flex justify-between gap-3 font-semibold text-ink-900"><dt>Tổng báo giá</dt><dd class="font-num whitespace-nowrap"><FhMoney :amount="laborTotal()" /></dd></div>
          </dl>
        </div>
        <button
          v-else-if="currentStepNumber === 3 && !skipsQuote && quotationSubmitted && !quotationRejected && !quoteUnderReview"
          type="button"
          class="mt-2 h-10 -ml-1 px-1 text-sm font-medium text-brand-700 hover:underline whitespace-nowrap"
          @click="editingQuotation = true"
        >
          Gửi lại báo giá khác
        </button>

        <!-- Display-only historical gross; actual payment remains server-authoritative. -->
        <section
          v-if="technicianVisitInvoiceSummary"
          class="mt-4 rounded-xl border border-ink-200 bg-ink-50 p-3 text-sm sm:p-4"
          aria-label="Tổng hóa đơn cả lượt sửa"
          data-testid="technician-visit-invoice-summary"
        >
          <h3 class="font-semibold text-ink-900">Tổng hóa đơn cả lượt · {{ technicianVisitInvoiceSummary.rows.length }} máy</h3>
          <ul class="mt-3 divide-y divide-ink-200">
            <li v-for="row in technicianVisitInvoiceSummary.rows" :key="row.sequence" class="flex flex-wrap items-start justify-between gap-2 py-2" :data-testid="`technician-visit-invoice-row-${row.sequence}`">
              <div><p class="font-medium text-ink-800">Máy {{ row.sequence }} · {{ row.name }}</p><p class="text-xs text-ink-600">{{ row.state === 'failed' ? 'Không sửa được' : row.state === 'quote_declined' ? 'Không duyệt báo giá' : row.state === 'cancelled' ? 'Đã hủy' : row.paid ? 'Đã thanh toán' : 'Chưa thanh toán' }}</p></div>
              <template v-if="!row.stateOnly">
                <FhMoney v-if="row.amount !== null" :amount="row.amount" class="shrink-0 whitespace-nowrap" data-testid="technician-visit-invoice-amount" />
                <span v-else class="text-ink-600" data-testid="technician-visit-invoice-unknown">Chưa xác định</span>
              </template>
            </li>
          </ul>
          <p v-if="technicianVisitInvoiceSummary.inspectionLine" class="flex flex-wrap items-baseline justify-between gap-2 border-t border-ink-200 pt-2 text-ink-700" data-testid="technician-visit-inspection-fee">
            <span>{{ technicianVisitInvoiceSummary.inspectionLine.text }}</span>
            <FhMoney v-if="technicianVisitInvoiceSummary.inspectionLine.amount !== null" :amount="technicianVisitInvoiceSummary.inspectionLine.amount" class="whitespace-nowrap font-semibold" />
          </p>
          <div class="mt-2 flex items-center justify-between gap-3 border-t border-ink-200 pt-3 font-semibold">
            <span>{{ technicianVisitInvoiceSummary.pending ? 'Tổng hóa đơn đã chốt' : 'Tổng hóa đơn gốc' }}</span>
            <FhMoney v-if="technicianVisitInvoiceSummary.confirmedGross !== null" :amount="technicianVisitInvoiceSummary.confirmedGross" emphasis data-testid="technician-visit-invoice-gross" />
            <span v-else class="font-normal text-ink-600">Chưa xác định</span>
          </div>
          <div class="mt-2 flex items-center justify-between gap-2 text-ink-600">
            <span>Hóa đơn gốc chưa thanh toán</span>
            <FhMoney v-if="technicianVisitInvoiceSummary.unpaidGross !== null" :amount="technicianVisitInvoiceSummary.unpaidGross" data-testid="technician-visit-invoice-unpaid" />
            <span v-else>Chưa xác định</span>
          </div>
          <p v-if="technicianVisitInvoiceSummary.pending" class="mt-2 text-xs text-ink-600">Còn {{ technicianVisitInvoiceSummary.pending }} máy chưa có hóa đơn cuối cùng. Đây chưa phải tổng đầy đủ.</p>
        </section>
        <InspectionFeeCollectCard
          v-if="inspectionVisitDue"
          :amount="inspectionVisitDue.total"
          :state="inspectionCollectShownState"
          :cash-first="inspectionCollectCashFirst"
          :visit="!!inspectionVisitDue"
          :error="inspectionCollectError"
          @declare="declareInspectionCash"
        />

        <p v-if="guaranteeLines" class="mt-3 text-sm text-ink-700" data-testid="technician-guarantee-due">
          Hóa đơn đã trừ <span class="font-num whitespace-nowrap"><FhMoney :amount="guaranteeLines.applied" /></span> đảm bảo.
          <template v-if="guaranteeBillPaid" />
          <template v-else-if="guaranteeLines.due === 0">Khách không cần trả thêm.</template>
          <template v-else>Khách còn trả <strong class="font-num whitespace-nowrap"><FhMoney :amount="guaranteeLines.due" /></strong>.</template>
        </p>

        <!-- Payment: how the customer pays, then the cash amount -->
        <div v-if="showPaymentChoice" class="mt-4 space-y-3" data-testid="payment-choice">
          <div class="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Khách trả bằng cách nào">
            <button
              type="button"
              role="radio"
              :aria-checked="hasCashPayment === 'YES'"
              class="h-11 px-3 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer"
              :class="hasCashPayment === 'YES' ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-2xs' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="hasCashPayment = 'YES'; if (!declaredCashAmount && cashDue) declaredCashAmount = cashDue"
            >
              <Banknote :size="16" /> Có thu tiền mặt
            </button>
            <button
              type="button"
              role="radio"
              :aria-checked="hasCashPayment === 'NO'"
              class="h-11 px-3 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer"
              :class="hasCashPayment === 'NO' ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-2xs' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="hasCashPayment = 'NO'"
            >
              <Smartphone :size="16" /> Khách trả online
            </button>
          </div>
          <div v-if="hasCashPayment === 'YES'" class="p-3 bg-brand-50/50 rounded-xl border border-brand-100 space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label class="block text-sm">
                <div class="flex items-center justify-between mb-1">
                  <span class="font-medium text-ink-700">Số tiền đã thu (₫)</span>
                  <button
                    v-if="cashDue && declaredCashAmount !== cashDue"
                    type="button"
                    class="text-xs text-brand-700 hover:underline font-medium"
                    @click="declaredCashAmount = cashDue"
                  >
                    Thu đủ theo hóa đơn
                  </button>
                </div>
                <input
                  v-model.number="declaredCashAmount"
                  type="number"
                  step="1"
                  inputmode="numeric"
                  placeholder="VD: 300000"
                  class="w-full h-11 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-ink-900"
                />
              </label>
              <label class="block text-sm">
                <span class="block mb-1 font-medium text-ink-700">Ghi chú</span>
                <input
                  v-model="technicianCashNotes"
                  type="text"
                  placeholder="VD: Đã nhận đủ tiền mặt từ khách"
                  class="w-full h-11 px-3 bg-white border border-ink-200 rounded-xl text-sm"
                />
              </label>
            </div>
            <p v-if="cashDue && declaredCashAmount === cashDue" class="text-xs text-brand-800 font-medium flex items-center gap-1.5">
              <CheckCircle2 :size="14" class="text-success-600 shrink-0" />
              <span>Đã tự động điền số tiền theo hóa đơn ({{ cashDue.toLocaleString('vi-VN') }} ₫).</span>
            </p>
          </div>
        </div>
        <p v-if="cashSettled && !isCompleted" class="mt-2 text-sm text-ink-600">
          Đã khai báo <span class="font-num whitespace-nowrap"><FhMoney :amount="declaredCashAmount" /></span>.
        </p>

        <!-- Completed: the customer's review, if any -->
        <div v-if="isCompleted" class="mt-4 pt-4 border-t border-ink-100 space-y-2.5 text-sm" data-testid="customer-review">
          <template v-if="customerReview">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm font-semibold text-ink-900">Đánh giá của khách</h3>
              <span v-if="customerReview.createdAt" class="text-xs text-ink-500 font-num whitespace-nowrap">{{ vnDateTimeString(customerReview.createdAt) }}</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="inline-flex items-center gap-0.5" :aria-label="`${customerReview.rating} trên 5 sao`">
                <Star
                  v-for="s in 5"
                  :key="s"
                  :size="18"
                  :class="s <= customerReview.rating ? 'text-warning-400 fill-warning-400' : 'text-ink-200'"
                />
              </span>
              <span class="font-num font-semibold text-ink-900 whitespace-nowrap">{{ customerReview.rating }}/5</span>
            </div>
            <div v-if="parsedCustomerReview.tags.length > 0" class="flex flex-wrap gap-1.5">
              <span
                v-for="tag in parsedCustomerReview.tags"
                :key="tag"
                class="inline-flex items-center h-7 px-2.5 rounded-full text-xs font-medium bg-ink-100 text-ink-700 whitespace-nowrap"
              >
                {{ tag }}
              </span>
            </div>
            <p v-if="parsedCustomerReview.text" class="text-ink-800 text-pretty">“{{ parsedCustomerReview.text }}”</p>
          </template>
          <p v-else class="text-ink-500">Khách chưa đánh giá.</p>
        </div>

        <div v-if="nowStep.action" class="mt-5 gap-2 flex-wrap" :class="canQuoteAdditional ? 'flex' : 'hidden sm:flex'">
          <FhButton
            variant="primary"
            class="min-h-11 flex-1 basis-48"
            :disabled="nowStep.action.disabled"
            :loading="nowStep.action.loading"
            @click="nowStep.action.run"
          >
            <component :is="nowStep.action.icon" v-if="!nowStep.action.loading" :size="16" />
            {{ nowStep.action.label }}
          </FhButton>
          <FhButton v-if="canQuoteAdditional" variant="secondary" class="min-h-11 flex-1 basis-48" :disabled="actionLoading || acSubmitting" data-testid="repair-additional-quote" @click="openAdditionalCostForm()"><Plus :size="16" aria-hidden="true" />Báo giá bổ sung</FhButton>
        </div>

        <div v-if="!isCancelled" class="mt-5 pt-3 border-t border-ink-100">
          <div class="flex items-center justify-between gap-3">
            <span class="text-sm text-ink-500 whitespace-nowrap">
              {{ isCompleted ? 'Đã xong 5/5 bước' : `Bước ${currentStepNumber}/5` }}
            </span>
            <button
              type="button"
              class="h-10 px-2 -mr-2 rounded-lg text-sm font-medium text-brand-700 hover:bg-brand-50 inline-flex items-center gap-1 whitespace-nowrap"
              :aria-expanded="stepsExpanded"
              aria-controls="job-steps"
              data-testid="steps-toggle"
              @click="stepsExpanded = !stepsExpanded"
            >
              {{ stepsExpanded ? 'Thu gọn' : 'Xem thêm' }}
              <ChevronDown :size="16" class="transition-transform" :class="{ 'rotate-180': stepsExpanded }" />
            </button>
          </div>
          <Transition name="fh-fade-slide">
            <ol v-if="stepsExpanded" id="job-steps" class="mt-3 space-y-0.5" data-testid="job-steps">
              <li v-for="(step, sIdx) in steps" :key="step.n" class="relative text-sm">
                <span
                  v-if="sIdx < steps.length - 1"
                  aria-hidden="true"
                  class="pointer-events-none absolute left-[18px] top-8 bottom-0 w-px"
                  :class="step.state === 'done' ? 'bg-brand-200' : 'bg-ink-200/80'"
                />
                <button
                  type="button"
                  class="relative z-10 w-full flex items-center gap-3 px-2 py-2 text-left rounded-xl transition-colors hover:bg-ink-50/75 disabled:hover:bg-transparent disabled:cursor-default cursor-pointer"
                  :disabled="step.state === 'todo'"
                  :aria-expanded="openStep === step.n"
                  :data-testid="`step-row-${step.n}`"
                  @click="toggleStep(step.n)"
                >
                  <CheckCircle2 v-if="step.state === 'done'" :size="18" class="shrink-0 bg-white text-success-600" />
                  <span v-else-if="step.state === 'current'" class="shrink-0 w-[18px] h-[18px] bg-white rounded-full border-[5px] border-brand-600 ring-3 ring-brand-100" />
                  <Circle v-else :size="18" class="shrink-0 bg-white text-ink-300" />
                  <span
                    class="flex-1 min-w-0"
                    :class="step.state === 'current' ? 'font-semibold text-ink-900' : step.state === 'done' ? 'font-medium text-ink-700' : 'text-ink-400'"
                  >
                    {{ step.label }}
                  </span>
                  <span v-if="step.state === 'current'" class="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 whitespace-nowrap">Đang làm</span>
                  <ChevronDown v-if="step.state !== 'todo'" :size="16" class="shrink-0 text-ink-400 transition-transform duration-200" :class="{ 'rotate-180': openStep === step.n }" />
                </button>
                <Transition name="fh-fade-slide">
                  <div v-if="openStep === step.n" class="ml-[34px] mb-2.5 rounded-xl bg-ink-50/80 px-3.5 py-2.5 space-y-2 text-ink-700" :data-testid="`step-detail-${step.n}`">
                    <template v-if="step.n === 1">
                      <p>{{ reachedAt('en_route') ? `Xuất phát lúc ${vnDateTimeString(reachedAt('en_route')!)}` : 'Chưa xuất phát.' }}</p>
                    </template>
                    <template v-else-if="step.n === 2">
                      <p>{{ gpsCheckedIn ? 'Đã check-in đúng địa chỉ.' : 'Chưa check-in.' }}</p>
                      <div v-if="faceEvidences.length" class="flex flex-wrap gap-2" data-testid="checkin-face-photos">
                        <button v-for="e in faceEvidences" :key="e.id" type="button" class="w-16 h-16 rounded-lg overflow-hidden border border-ink-200" aria-label="Xem ảnh khuôn mặt check-in" @click="previewImage(e.mediaUrl)">
                          <img :src="e.mediaUrl" alt="" class="w-full h-full object-cover" loading="lazy" />
                        </button>
                      </div>
                      <div v-if="beforeEvidences.length" class="flex flex-wrap gap-2">
                        <button v-for="e in beforeEvidences" :key="e.id" type="button" class="w-16 h-16 rounded-lg overflow-hidden border border-ink-200" aria-label="Xem ảnh trước khi sửa" @click="previewImage(e.mediaUrl)">
                          <img :src="e.mediaUrl" alt="" class="w-full h-full object-cover" loading="lazy" />
                        </button>
                      </div>
                    </template>
                    <template v-else-if="step.n === 3">
                      <template v-if="skipsQuote">
                        <p>Giá cố định <span class="font-num font-semibold text-ink-900 whitespace-nowrap"><FhMoney :amount="fixedPriceTotal ?? 0" /></span>, không cần báo giá.</p>
                        <p v-if="job.laborWarrantyDays" data-testid="fixed-labor-warranty">Bảo hành công {{ job.laborWarrantyDays }}&nbsp;ngày.</p>
                        <p v-if="reachedAt('under_repair')">Chuyển sang sửa lúc {{ vnDateTimeString(reachedAt('under_repair')!) }}</p>
                      </template>
                      <template v-else-if="job.quotation">
                        <p>{{ QUOTATION_STATUS[String(job.quotation.status).toLowerCase()] ?? 'Đã gửi báo giá' }}</p>
                        <ul class="space-y-0.5">
                          <li v-for="(item, i) in job.quotation.items" :key="i" class="flex justify-between gap-3">
                            <span class="min-w-0">{{ item.description }}<template v-if="item.quantity > 1"> × {{ item.quantity }}</template></span>
                            <span class="font-num whitespace-nowrap"><FhMoney :amount="item.lineTotal" /></span>
                          </li>
                        </ul>
                        <p class="flex justify-between gap-3 font-semibold text-ink-900"><span>Tổng</span><span class="font-num whitespace-nowrap"><FhMoney :amount="Number(job.quotation.laborTotal) + Number(job.quotation.partsTotal)" /></span></p>
                      </template>
                      <p v-else>Chưa gửi báo giá.</p>
                    </template>
                    <template v-else-if="step.n === 4">
                      <p>{{ job.completionRequestedAt ? `Hoàn thành lúc ${vnDateTimeString(job.completionRequestedAt)}` : 'Chưa hoàn thành.' }}</p>
                      <div v-if="afterEvidences.length" class="flex flex-wrap gap-2">
                        <button v-for="e in afterEvidences" :key="e.id" type="button" class="w-16 h-16 rounded-lg overflow-hidden border border-ink-200" aria-label="Xem ảnh sau khi sửa" @click="previewImage(e.mediaUrl)">
                          <img :src="e.mediaUrl" alt="" class="w-full h-full object-cover" loading="lazy" />
                        </button>
                      </div>
                    </template>
                    <template v-else>
                      <p class="flex justify-between gap-3"><span>Tổng tiền</span><span class="font-num font-semibold text-ink-900 whitespace-nowrap"><FhMoney :amount="job.grandTotal ?? 0" /></span></p>
                      <p>
                        {{ isPaid || isCompleted ? 'Khách đã thanh toán.' : cashSettlementStatus === 'pending_confirmation' ? 'Đã khai tiền mặt, chờ khách xác nhận.' : cashSettlementStatus === 'disputed' ? 'Khách chưa đồng ý số tiền mặt, quản lý đang xử lý.' : 'Chờ khách thanh toán.' }}
                      </p>
                    </template>
                  </div>
                </Transition>
              </li>
            </ol>
          </Transition>
        </div>
      </FhCard>

      <!-- 3. Customer and job: secondary actions appear once, here -->
      <FhCard data-testid="job-summary" class="animate-slide-up-delay-1 order-3 lg:col-start-1">
        <div class="space-y-3.5">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p class="text-base font-semibold text-ink-900">{{ job.customerName }}</p>
              <span v-if="job.customerPhone" class="text-sm text-ink-500 font-num whitespace-nowrap">{{ job.customerPhone }}</span>
            </div>
          </div>
          <ul class="rounded-xl bg-ink-50/80 p-3.5 space-y-2 text-sm text-ink-700">
            <li class="flex items-start gap-2.5">
              <FileText :size="16" class="shrink-0 mt-0.5 text-ink-400" />
              <span class="min-w-0 font-medium text-ink-900">{{ job.serviceName }}</span>
            </li>
            <li class="flex items-start gap-2.5">
              <Calendar :size="16" class="shrink-0 mt-0.5 text-ink-400" />
              <span class="min-w-0">{{ sessionLabel({ bookingMode: job.bookingMode, slot: job.slot, start: job.scheduledAt }) }}</span>
            </li>
            <li class="flex items-start gap-2.5">
              <MapPin :size="16" class="shrink-0 mt-0.5 text-ink-400" />
              <span class="min-w-0 text-pretty">{{ job.addressSummary }}</span>
            </li>
          </ul>
          <div class="grid grid-cols-3 sm:flex sm:flex-wrap gap-2">
            <a
              v-if="job.customerPhone"
              :href="'tel:' + job.customerPhone"
              class="h-10 min-w-0 px-1.5 sm:px-3.5 rounded-xl border border-ink-200 bg-white text-sm font-medium text-ink-700 hover:bg-ink-50 hover:border-ink-300 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              <Phone :size="16" class="shrink-0 text-ink-500 hidden min-[380px]:block" /> Gọi
            </a>
            <button
              type="button"
              class="h-10 min-w-0 px-1.5 sm:px-3.5 rounded-xl border border-ink-200 bg-white text-sm font-medium text-ink-700 hover:bg-ink-50 hover:border-ink-300 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              @click="handleChatWithCustomer"
            >
              <MessageSquare :size="16" class="shrink-0 text-ink-500 hidden min-[380px]:block" /> Nhắn tin
            </button>
            <a
              v-if="googleMapsUrl && !showRoutePreview"
              :href="googleMapsUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="h-10 min-w-0 px-1.5 sm:px-3.5 rounded-xl border border-ink-200 bg-white text-sm font-medium text-ink-700 hover:bg-ink-50 hover:border-ink-300 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              <Navigation :size="16" class="shrink-0 text-ink-500 hidden min-[380px]:block" /> Chỉ đường
            </a>
          </div>
          <RoutePreviewCard
            v-if="showRoutePreview && googleMapsUrl"
            :order-id="job.id"
            :maps-url="googleMapsUrl"
            :destination="job.destination ?? null"
          />
          <p v-if="bookingDescription" class="text-sm text-ink-700 whitespace-pre-line text-pretty" data-testid="booking-description">
            <span class="text-ink-500">Khách mô tả:</span> {{ bookingDescription }}
          </p>
          <button
            v-if="aiSummary"
            type="button"
            class="h-10 px-3.5 rounded-xl border border-brand-200 bg-brand-50/90 text-sm font-semibold text-brand-700 hover:bg-brand-100 active:scale-[0.98] transition-[background-color,transform] duration-150 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            data-testid="ai-summary-button"
            @click="showAiSummary = true"
          >
            <Sparkles :size="16" class="shrink-0" /> Xem tóm tắt vấn đề từ AI
          </button>
          <p
            v-if="job.customerNote"
            class="text-sm text-warning-800 bg-warning-50 border border-warning-200 rounded-xl px-3.5 py-2.5 text-pretty"
            data-testid="customer-note"
          >
            Ghi chú của khách: {{ job.customerNote }}
          </p>

          <!-- Fixed price saved with the booking: no quotation for these jobs -->
          <div v-if="isFixedPriceOrder" data-testid="fixed-price-order-summary" class="pt-3 border-t border-ink-100 space-y-1.5 text-sm">
            <div v-if="fixedPriceTotal != null" data-testid="fixed-price-breakdown" class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span class="text-ink-600">Giá cố định</span>
              <span class="font-num font-semibold text-ink-900 whitespace-nowrap">
                <FhMoney :amount="fixedPriceTotal" />
                <span v-if="Number(job.quantity ?? 1) > 1" class="font-normal text-ink-500"> (<FhMoney :amount="job.fixedUnitPrice ?? 0" /> × {{ job.quantity }})</span>
              </span>
            </div>
            <p v-else role="status" class="text-danger-700">Chưa có giá cố định đã lưu. Báo quản lý dịch vụ trước khi sửa.</p>
            <p v-if="job.scopeDescription" class="text-ink-600 text-pretty">{{ job.scopeDescription }}</p>
            <p v-if="currentStepNumber <= 3 && !completionRequested" class="text-ink-500" data-testid="fixed-price-auto-start">
              Check-in có ảnh xong, đơn tự chuyển sang sửa chữa.
            </p>
          </div>

          <!-- What the customer sent with the booking -->
          <div v-if="bookingForMedia && bookingMedia.length > 0" class="pt-3 border-t border-ink-100 space-y-2">
            <p class="text-sm font-medium text-ink-700">Ảnh khách gửi</p>
            <BookingMediaViewer :booking-id="bookingMediaBookingId" :media="bookingMedia" />
          </div>
        </div>
      </FhCard>

      <TravelRouteSection
        v-if="job.travelSummary"
        class="animate-slide-up-delay-1 order-3 lg:col-start-1"
        :order="job"
        role="technician"
      />

      <!-- 4. Details needed only sometimes: one surface, collapsed rows -->
      <FhCard v-if="!isCancelled || visitDeviceFailed" padding="none" data-testid="job-details" class="animate-slide-up-delay-2 order-4 lg:col-start-1">
        <div class="divide-y divide-ink-100">
          <!-- Photos -->
          <section>
            <button
              type="button"
              class="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-ink-25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600 sm:px-6 cursor-pointer"
              :aria-expanded="sections.photos"
              aria-controls="job-photos"
              @click="sections.photos = !sections.photos"
            >
              <span class="text-base font-semibold text-ink-900">Ảnh hiện trường</span>
              <span class="flex items-center gap-2 text-sm text-ink-500 whitespace-nowrap">
                <span class="rounded-full bg-ink-100 px-2 py-0.5 font-num text-xs font-medium text-ink-700">{{ beforeEvidences.length + afterEvidences.length }} ảnh</span>
                <ChevronDown :size="18" class="transition-transform duration-200" :class="{ 'rotate-180': sections.photos }" />
              </span>
            </button>
            <Transition name="fh-fade-slide">
            <div v-show="sections.photos" id="job-photos" class="px-5 sm:px-6 pb-5 space-y-4">
              <div class="space-y-2">
                <p class="text-sm font-medium text-ink-700">Trước khi sửa</p>
                <div class="flex flex-wrap gap-2.5">
                  <TransitionGroup name="fh-pop">
                    <div
                      v-for="(img, idx) in beforeEvidences"
                      :key="img.id || idx"
                      class="relative w-20 h-20 rounded-xl overflow-hidden border border-ink-200 bg-ink-100"
                    >
                      <button type="button" class="w-full h-full" :aria-label="`Xem ảnh trước sửa ${idx + 1}`" @click="previewImage(img.mediaUrl)">
                        <img :src="img.mediaUrl" :alt="`Ảnh trước sửa ${idx + 1}`" class="w-full h-full object-cover" />
                      </button>
                      <button
                        v-if="canDeleteEvidence(img)"
                        type="button"
                        class="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl bg-white/95 text-ink-600 hover:text-danger-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
                        aria-label="Xoá ảnh này"
                        :disabled="actionLoading"
                        @click="handleDeleteEvidence(img)"
                      >
                        <X :size="12" />
                      </button>
                    </div>
                  </TransitionGroup>
                  <button
                    v-if="!isCompleted && !completionRequested"
                    type="button"
                    class="w-20 h-20 rounded-xl border border-dashed flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors"
                    :class="!canAddBeforePhoto ? 'border-ink-200 text-ink-400 bg-ink-25 cursor-not-allowed' : 'border-ink-300 text-ink-600 hover:border-brand-500 hover:text-brand-700 cursor-pointer'"
                    data-testid="before-evidence-picker"
                    :aria-label="!gpsCheckedIn ? 'Check-in xong mới thêm được ảnh' : !hasFacePhoto ? 'Chụp khuôn mặt check-in xong mới thêm được ảnh' : statusUpper !== 'EN_ROUTE' ? 'Không thể thêm ảnh trước sửa ở trạng thái hiện tại' : remainingEvidenceSlots === 0 ? 'Đã đạt giới hạn 20 ảnh' : 'Chụp thêm ảnh trước khi sửa'"
                    :tabindex="canAddBeforePhoto ? 0 : -1"
                    :aria-disabled="!canAddBeforePhoto"
                    @click="openBeforeCamera"
                    @keydown.enter.prevent="openBeforeCamera"
                    @keydown.space.prevent="openBeforeCamera"
                  >
                    <Loader2 v-if="uploadingPhase === 'BEFORE'" :size="18" class="animate-spin" />
                    <Camera v-else :size="18" />
                    Thêm
                  </button>
                </div>
              </div>
              <div v-if="currentStepNumber >= 4 || afterEvidences.length > 0" class="space-y-2">
                <p class="text-sm font-medium text-ink-700">Sau khi sửa</p>
                <div class="flex flex-wrap gap-2.5">
                  <TransitionGroup name="fh-pop">
                    <div
                      v-for="(img, idx) in afterEvidences"
                      :key="img.id || idx"
                      class="relative w-20 h-20 rounded-xl overflow-hidden border border-ink-200 bg-ink-100"
                    >
                      <button type="button" class="w-full h-full" :aria-label="`Xem ảnh sau sửa ${idx + 1}`" @click="previewImage(img.mediaUrl)">
                        <img :src="img.mediaUrl" :alt="`Ảnh sau sửa ${idx + 1}`" class="w-full h-full object-cover" />
                      </button>
                      <button
                        v-if="canDeleteEvidence(img)"
                        type="button"
                        class="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl bg-white/95 text-ink-600 hover:text-danger-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
                        aria-label="Xoá ảnh này"
                        :disabled="actionLoading"
                        @click="handleDeleteEvidence(img)"
                      >
                        <X :size="12" />
                      </button>
                    </div>
                  </TransitionGroup>
                  <button
                    v-if="!isCompleted && !completionRequested"
                    type="button"
                    class="w-20 h-20 rounded-xl border border-dashed border-ink-300 text-ink-600 hover:border-brand-500 hover:text-brand-700 flex flex-col items-center justify-center gap-1 text-xs font-medium disabled:opacity-50"
                    aria-label="Chụp thêm ảnh sau khi sửa"
                    data-testid="after-evidence-picker"
                    :disabled="!canAddAfterPhoto"
                    @click="openCamera('after')"
                  >
                    <Loader2 v-if="uploadingPhase === 'AFTER'" :size="18" class="animate-spin" />
                    <Camera v-else :size="18" />
                    {{ remainingEvidenceSlots === 0 ? 'Đủ 20 ảnh' : 'Thêm' }}
                  </button>
                </div>
              </div>
            </div>
            </Transition>
          </section>

          <!-- Additional costs: only once the repair has started -->
          <section v-if="isRepairing || isCompleted">
            <button
              type="button"
              class="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-ink-25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600 sm:px-6 cursor-pointer"
              :aria-expanded="sections.extra"
              aria-controls="job-extra-costs"
              @click="sections.extra = !sections.extra"
            >
              <span class="text-base font-semibold text-ink-900">Chi phí phát sinh</span>
              <span class="flex items-center gap-2 text-sm text-ink-500 whitespace-nowrap">
                <span v-if="additionalCosts.length > 0" class="rounded-full bg-ink-100 px-2 py-0.5 font-num text-xs font-medium text-ink-700">{{ additionalCosts.length }} yêu cầu</span>
                <ChevronDown :size="18" class="transition-transform duration-200" :class="{ 'rotate-180': sections.extra }" />
              </span>
            </button>
            <Transition name="fh-fade-slide">
            <div v-show="sections.extra" id="job-extra-costs" class="px-5 sm:px-6 pb-5 space-y-3 text-sm">
              <ul v-if="additionalCosts.length > 0" class="divide-y divide-ink-100">
                <li v-for="cost in additionalCosts" :key="cost.id" class="py-3 first:pt-0 space-y-1">
                  <div class="flex items-center justify-between gap-3">
                    <FhStatusPill :status="cost.status" :label="costStatusLabel(cost, AC_STATUS_LABELS)" />
                    <span class="font-num font-semibold text-ink-900 whitespace-nowrap">
                      <FhMoney :amount="Number(cost.totalLaborDelta) + Number(cost.totalPartsDelta)" />
                    </span>
                  </div>
                  <p class="text-ink-600 text-pretty">{{ cost.reason }}</p>
                  <p v-if="cost.createdAt" class="text-xs text-ink-600">{{ vnDateTimeString(cost.createdAt) }}</p>
                  <div v-if="cost.items?.length" class="pt-1 text-xs" :data-testid="`additional-cost-lines-${cost.id}`">
                    <button
                      type="button"
                      class="inline-flex min-h-9 items-center gap-1.5 rounded-lg font-medium text-brand-700 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 cursor-pointer"
                      :aria-expanded="!!expandedAcIds[cost.id]"
                      @click="expandedAcIds[cost.id] = !expandedAcIds[cost.id]"
                    >
                      <span>Xem {{ cost.items.length }} dòng chi tiết</span>
                      <ChevronDown :size="15" class="transition-transform duration-200" :class="{ 'rotate-180': expandedAcIds[cost.id] }" />
                    </button>
                    <ul v-show="expandedAcIds[cost.id]" class="mt-1.5 rounded-xl bg-ink-50/75 p-3 divide-y divide-ink-200/60 text-ink-700">
                      <li v-for="item in cost.items" :key="item.id" class="flex items-center justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                        <span class="min-w-0">
                          {{ costLineLabel(item) }}
                        </span>
                        <FhMoney :amount="item.lineTotal" class="shrink-0 font-num font-medium text-ink-900" />
                      </li>
                    </ul>
                  </div>
                  <QuoteDisputeNotice v-if="cost.dispute" :dispute="cost.dispute" audience="technician" target="ADDITIONAL_COST" :pending="cost.status === 'PENDING_APPROVAL'" />
                  <div class="flex flex-wrap gap-x-4">
                    <button
                      v-if="canSendCostAgain(cost, additionalCosts) && canQuoteAdditional"
                      type="button"
                      class="h-10 -ml-1 px-1 text-sm font-medium text-brand-700 hover:underline whitespace-nowrap"
                      @click="openAdditionalCostForm(cost)"
                    >
                      Sửa và gửi lại
                    </button>
                    <button
                      v-if="canTechnicianReportCost(cost)"
                      type="button"
                      class="h-10 -ml-1 px-1 text-sm font-medium text-brand-700 hover:underline whitespace-nowrap"
                      :data-testid="`cost-report-${cost.id}`"
                      @click="openCostReport(cost)"
                    >
                      Báo SM xem xét
                    </button>
                  </div>
                </li>
              </ul>
              <p v-else-if="!showAdditionalCostForm" class="text-ink-500">Chưa có chi phí phát sinh.</p>

              <QuoteReportDialog
                v-if="costReport"
                :open="costReportOpen"
                target="ADDITIONAL_COST"
                audience="technician"
                :quotation-id="costReport.id"
                :items="costReport.items"
                @close="costReportOpen = false"
                @reported="onCostReported"
              />

              <!-- Additional cost form -->
              <ExtraCostProposalForm
                v-if="showAdditionalCostForm && canQuoteAdditional"
                :key="acFormKey"
                ref="acForm"
                :order-id="jobIdRef"
                :revise="acReviseRecord"
                :submitting="acSubmitting"
                @submit="handleSubmitAdditionalCost"
                @cancel="showAdditionalCostForm = false"
              />
            </div>
            </Transition>
          </section>
        </div>
      </FhCard>

      <!-- "Hỗ trợ đơn này": every status, right after what to do now; the form also opens from the "Thêm" menu -->
      <div id="order-support" tabindex="-1" class="order-2 lg:col-start-1 scroll-mt-24 focus:outline-none">
        <OrderComplaintPanel
          ref="complaintPanel"
          :order-id="job.id"
          :order-status="workStopped ? 'CANCELLED' : job.status"
          :completed-at="job.completedAt"
          :focus-case-id="linkedSupportCaseId"
          role="technician"
        >
          <template #case-extra="{ item }">
            <PartySupportChat :case-id="item.id" :case-open="item.status === 'open' || item.status === 'in_review'" />
          </template>
        </OrderComplaintPanel>
      </div>
      </div>
    </template>

    <!-- Phones: the one primary action sits above the tab bar, always in reach -->
    <div
      v-if="job && nowStep?.action && !canQuoteAdditional && !historicalJob && !loading"
      class="sm:hidden fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 bg-white/95 backdrop-blur-md border-t border-ink-200/80 shadow-[0_-8px_24px_rgba(15,23,42,0.06)] px-4 py-3"
      data-testid="job-action-bar"
    >
      <FhButton
        variant="primary"
        block
        :disabled="nowStep.action.disabled"
        :loading="nowStep.action.loading"
        @click="nowStep.action.run"
      >
        <component :is="nowStep.action.icon" v-if="!nowStep.action.loading" :size="16" />
        {{ nowStep.action.label }}
      </FhButton>
    </div>

    <AiSummaryDialog
      v-if="aiSummary"
      :open="showAiSummary"
      :summary="aiSummary"
      :description="bookingDescription"
      :booking-id="bookingMediaBookingId"
      :media="bookingMedia"
      @close="showAiSummary = false"
    />

    <Transition name="fh-modal">
      <div v-if="completionConfirmOpen" class="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 sm:items-center sm:p-4 backdrop-blur-xs" @click.self="!actionLoading && (completionConfirmOpen = false)">
        <section role="dialog" aria-modal="true" aria-labelledby="completion-confirm-title" class="fh-modal-panel fh-modal-panel--sheet w-full space-y-4 rounded-t-[20px] bg-white p-5 sm:max-w-xl sm:rounded-[20px] sm:p-6 max-h-[90dvh] overflow-y-auto overscroll-contain" data-testid="completion-confirm-dialog">
          <h2 id="completion-confirm-title" class="text-lg font-semibold text-ink-900">Còn khoản phát sinh chưa báo?</h2>
          <p class="text-sm text-ink-700">Hoàn tất sửa sẽ chốt quyết toán và khóa báo giá bổ sung ngay, kể cả khi khách chưa thanh toán. Kiểm tra tiền công, linh kiện và ảnh của máy này trước khi xác nhận.</p>
          <p class="text-sm text-ink-700">{{ additionalHistorySummary }}</p>
          <p v-if="showAdditionalCostForm" class="text-sm text-warning-800">Còn bản nháp báo giá bổ sung chưa gửi. Quay lại nếu cần khách duyệt khoản này trước khi chốt.</p>
          <ul v-if="completionBlockers.length" class="list-disc pl-5 text-sm text-danger-700" role="alert"><li v-for="blocker in completionBlockers" :key="blocker">{{ blocker }}</li></ul>
          <div class="flex flex-wrap justify-end gap-2">
            <FhButton variant="secondary" class="min-h-11" :disabled="actionLoading" @click="completionConfirmOpen = false">Quay lại kiểm tra</FhButton>
            <FhButton class="min-h-11" data-testid="confirm-finalize-repair" :disabled="!canRequestCompletion" :loading="actionLoading" @click="confirmCompleteRepair">Hoàn tất sửa / Chốt quyết toán</FhButton>
          </div>
        </section>
      </div>
    </Transition>

    <CannotContinueDialog
      v-if="cannotContinueOpen"
      :key="`${jobIdRef}:${job?.bookingId ?? ''}`"
      :order-id="jobIdRef"
      :booking-id="job?.bookingId ?? ''"
      :visit-group-id="visitGroupId"
      :allowed="canStopOnsite"
      :port="cannotContinuePort"
      :group-port="groupStopPort"
      :group-devices="reportGroupDevices"
      :customer-phone="job?.customerPhone"
      @group-recorded="groupInterruptionRecorded"
      unified
      :support-allowed="canCreateTypedTechnicianReport && !technicianReportSent"
      :devices="reportDevices"
      :evidence="reportEvidence"
      @device="selectReportDevice"
      @supported="technicianSupportReported"
      @close="cannotContinueOpen = false"
      @recorded="interruptionRecorded"
    />

    <FailedRepairDialog
      v-if="repairFailedOpen"
      :key="jobIdRef"
      :order-id="jobIdRef"
      @close="repairFailedOpen = false"
      @reported="repairFailureReported"
    />

    <!-- Dialog: cancel the order -->
    <Transition name="fh-modal">
      <div
        v-if="showWithdrawModal"
        class="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-ink-900/50 backdrop-blur-xs"
        @click.self="!withdrawing && (showWithdrawModal = false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-title"
          class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-[20px] sm:rounded-[20px] shadow-(--shadow-e3) w-full sm:max-w-lg p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain"
          data-testid="cancel-order-dialog"
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <h3 id="cancel-order-title" class="text-lg font-bold text-ink-900">Huỷ đơn sửa chữa?</h3>
              <p v-if="visitGroupId || !withdrawPreview.preview.value?.allowed" class="mt-1 text-sm text-danger-700" data-testid="withdraw-points-warning">Huỷ đơn sẽ bị trừ điểm uy tín.</p>
            </div>
            <button type="button" class="shrink-0 -m-1 p-2 rounded-lg text-ink-400 hover:text-ink-700" aria-label="Đóng" :disabled="withdrawing" @click="showWithdrawModal = false">
              <X :size="18" />
            </button>
          </div>

          <fieldset class="space-y-1.5 text-sm">
            <legend class="mb-2 font-medium text-ink-800">Lý do</legend>
            <label
              v-for="r in WITHDRAW_REASONS"
              :key="r"
              class="flex items-start gap-2.5 px-3 py-2.5 rounded-xl border cursor-pointer"
              :class="withdrawReason === r ? 'border-brand-600 bg-brand-50 text-ink-900' : 'border-ink-200 bg-white text-ink-700'"
            >
              <input v-model="withdrawReason" type="radio" :value="r" class="mt-0.5" />
              <span>{{ r }}</span>
            </label>
            <textarea
              v-if="withdrawReason === 'Lý do khác (tự nhập)'"
              v-model="customWithdrawReason"
              rows="2"
              aria-label="Lý do khác"
              placeholder="Ghi lý do"
              class="mt-1 w-full p-3 bg-white border border-ink-200 rounded-xl text-sm"
            ></textarea>
          </fieldset>

          <CancelPreviewSummary
            v-if="!visitGroupId"
            :preview="withdrawPreview.preview.value"
            :state="withdrawPreview.state.value"
            :stale="withdrawPreview.stale.value"
            audience="technician"
          />

          <p v-if="withdrawError" role="alert" class="text-sm text-danger-700">{{ withdrawError }}</p>

          <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <FhButton variant="secondary" :disabled="withdrawing" @click="showWithdrawModal = false">Giữ lại đơn</FhButton>
            <FhButton variant="danger" :loading="withdrawing" :disabled="withdrawing || withdrawWaiting" data-testid="cancel-order-confirm" @click="handleWithdrawOrder">Huỷ đơn sửa chữa</FhButton>
          </div>
        </div>
      </div>
    </Transition>

    <DelayReportDialog
      v-if="delayReportOpen && job"
      :current-order="job"
      @close="delayReportOpen = false"
      @released="delayReportOpen = false"
    />

    <!-- Dialog: release an upcoming order while still on another job -->
    <Transition name="fh-modal">
      <div
        v-if="showOverrunModal"
        class="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-ink-900/50 backdrop-blur-xs"
        @click.self="!releasing && (showOverrunModal = false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="overrun-release-title"
          class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-[20px] sm:rounded-[20px] shadow-(--shadow-e3) w-full sm:max-w-lg p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain"
          data-testid="overrun-release-dialog"
        >
          <div>
            <h3 id="overrun-release-title" class="text-lg font-bold text-ink-900">Nhả đơn này?</h3>
            <p class="mt-1 text-sm text-ink-600">Bạn đang làm đơn #{{ overrun?.currentOrderCode }} chưa xong. Khách được báo và chọn thợ khác, giá và lịch hẹn giữ nguyên. Không trừ điểm uy tín.</p>
          </div>
          <div class="space-y-3 text-sm">
            <label class="block">
              <span class="block font-medium text-ink-700 mb-1">Lý do</span>
              <select v-model="overrunReasonCode" :disabled="releasing" data-testid="overrun-reason-code" class="w-full h-11 px-3 bg-white border border-ink-200 rounded-xl focus:outline-none focus:border-brand-600">
                <option value="" disabled>Chọn lý do</option>
                <option v-for="option in OVERRUN_REASONS" :key="option.code" :value="option.code">{{ option.label }}</option>
              </select>
            </label>
            <label class="block">
              <span class="block font-medium text-ink-700 mb-1">Mô tả tình huống</span>
              <textarea v-model="overrunReason" rows="3" maxlength="2000" :disabled="releasing" data-testid="overrun-reason" placeholder="Ít nhất 10 ký tự" class="w-full px-3 py-2 bg-white border border-ink-200 rounded-xl focus:outline-none focus:border-brand-600"></textarea>
            </label>
            <label class="block">
              <span class="block font-medium text-ink-700 mb-1">Ảnh đơn #{{ overrun?.currentOrderCode }} đang sửa (1 đến 3 ảnh)</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple :disabled="releasing" data-testid="overrun-photos" class="block w-full text-sm" @change="pickOverrunPhotos" />
              <span v-if="overrunPhotos.length" class="mt-1 block text-xs text-ink-500">Đã chọn {{ overrunPhotos.length }} ảnh</span>
            </label>
            <label class="flex items-start gap-2">
              <input v-model="overrunConfirmed" type="checkbox" :disabled="releasing" data-testid="overrun-confirm" class="mt-0.5" />
              <span class="text-ink-700">Tôi xác nhận thông tin trên là đúng.</span>
            </label>
          </div>
          <p v-if="releaseError" role="alert" class="text-sm text-danger-700">{{ releaseError }}</p>
          <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <FhButton variant="secondary" :disabled="releasing" @click="showOverrunModal = false">Giữ lại đơn</FhButton>
            <FhButton :loading="releasing" :disabled="releasing" data-testid="overrun-release-confirm" @click="handleReleaseForOverrun">Nhả đơn</FhButton>
          </div>
        </div>
      </div>
    </Transition>


    <!-- Photo preview (synced dark lightbox style with customer order detail) -->
    <Transition name="fh-modal">
      <div
        v-if="previewModalUrl"
        class="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        @click.self="previewModalUrl = null"
      >
        <div role="dialog" aria-modal="true" aria-label="Xem ảnh" class="fh-modal-panel relative max-w-4xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
          <div class="p-3.5 px-5 bg-ink-900 text-white flex items-center justify-between gap-3">
            <span class="text-sm font-medium">
              {{ activePreviewEvidence ? ({ before: 'Trước khi sửa', after: 'Sau khi sửa', checkin_face: 'Check-in', additional: 'Phát sinh' }[String(activePreviewEvidence.type).toLowerCase()] ?? 'Ảnh hiện trường') : 'Ảnh hiện trường' }}
            </span>
            <div class="flex items-center gap-2">
              <FhButton
                v-if="activePreviewEvidence && !isCompleted"
                variant="ghost"
                size="sm"
                class="text-danger-300 hover:text-white hover:bg-danger-600/30"
                :disabled="actionLoading"
                @click="handleDeleteEvidence(activePreviewEvidence)"
              >
                <Trash2 :size="14" /> Xoá ảnh
              </FhButton>
              <button
                type="button"
                class="p-1.5 rounded-lg text-ink-400 hover:text-white hover:bg-ink-800 transition-colors"
                aria-label="Đóng"
                @click="previewModalUrl = null"
              >
                <X :size="20" />
              </button>
            </div>
          </div>
          <div class="flex-1 overflow-auto bg-ink-950 flex items-center justify-center p-4 min-h-72 max-h-[65vh]">
            <img :src="previewModalUrl" alt="Ảnh phóng to" class="max-h-[60vh] max-w-full object-contain rounded-lg" />
          </div>
          <div v-if="activePreviewEvidence?.createdAt" class="px-5 py-3 bg-white border-t border-ink-100 flex items-center justify-end text-xs text-ink-500 font-num whitespace-nowrap">
            {{ vnDateTimeString(activePreviewEvidence.createdAt) }}
          </div>
        </div>
      </div>
    </Transition>

    <!-- Camera for the check-in face and the job photos; no gallery picker -->
    <CameraCapture
      v-if="cameraPurpose"
      :mode="cameraMode"
      :title="CAMERA_TITLES[cameraPurpose]"
      :multiple="cameraMultiple"
      :max-shots="remainingEvidenceSlots"
      @capture="onCameraCapture"
      @close="cameraPurpose = null"
    />

  </div>
</template>
