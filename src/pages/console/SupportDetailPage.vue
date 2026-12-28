<script setup lang="ts">
import { useSupportCaseRefresh } from '../../composables/useSupportCaseRefresh';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  Clock,
  ExternalLink,
  FileText,
  Headset,
  Image as ImageIcon,
  Info,
  Layers,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  User,
} from 'lucide-vue-next';
import { ordersApi } from '../../api/orders.api';
import { apiErrorCode } from '../../utils/api-error-code';
import { getHttpStatus } from '../../api/client';
import SupportWorkbenchPanel from '../../components/console/SupportWorkbenchPanel.vue';
import SupportCaseContactPanel from '../../components/support/SupportCaseContactPanel.vue';
import SupportCaseCode from '../../components/support/SupportCaseCode.vue';
import SupportEvidenceGallery from '../../components/support/SupportEvidenceGallery.vue';
import SupportReporterText from '../../components/support/SupportReporterText.vue';
import TechnicianReplacementPanel from '../../components/console/TechnicianReplacementPanel.vue';
import RebookProposalPanel from '../../components/console/RebookProposalPanel.vue';
import RefundProposalPanel from '../../components/console/RefundProposalPanel.vue';
import AssistedBookingDraftPanel from '../../components/console/AssistedBookingDraftPanel.vue';
import DraftAssistAction from '../../components/console/DraftAssistAction.vue';
import { draftAssistAccess } from '../../utils/assisted-draft-access';
import SupportAccountHelpPanel from '../../components/console/SupportAccountHelpPanel.vue';
import CustomerProfileDrawer from '../../components/console/CustomerProfileDrawer.vue';
import TechnicianProfileDrawer from '../../components/console/TechnicianProfileDrawer.vue';
import type { RefundPanelState } from '../../api/refund-proposals.api';
import ContactAttemptsPanel from '../../components/console/ContactAttemptsPanel.vue';
import QuoteDisputePanel from '../../components/console/QuoteDisputePanel.vue';
import SafetyPausePanel from '../../components/console/SafetyPausePanel.vue';
import AdminResponsePanel from '../../components/console/AdminResponsePanel.vue';
import GroupStopIncidentsPanel from '../../components/console/GroupStopIncidentsPanel.vue';
import StoppedWorkFinancePanel from '../../components/console/StoppedWorkFinancePanel.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import { consoleField, consoleLabel, consoleTextarea } from '../../components/console/console-ui';
import {
  bookingStatusLabel,
  cashSettlementLabel,
  orderStatusLabel,
  paymentStatusLabel,
} from '../../components/console/console-labels';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import {
  FhButton,
  FhConfirmDialog,
  FhMoney,
  FhSkeleton,
} from '../../components';
import {
  SupportCaseContractError,
  supportCasesApi,
  type SupportWorkbench,
  type SupportCaseDetail,
  type SupportCaseFinalStatus,
  type SupportCaseResolvePayload,
  type TechnicianReportReasonClass,
  type TechnicianResponsibility,
} from '../../api/support-cases.api';
import {
  formatSupportDate,
  supportQueueHref,
  getSupportErrorMessage,
  isCashCase,
  isSafeEvidenceLink,
  isResponseOverdue,
  liablePartyLabels,
  guaranteeDecisionCodeLabels,
  resolutionCodeLabels,
  cashResolutionCodeLabels,
  CASH_CONFIRMED_BY_MANAGER,
  supportCaseStatusLabels,
  technicianReportCodeLabels,
  delayDecisionLabel,
  delayReasonLabel,
  supportAuthorLabel,
  supportExecutionLabel,
  supportInternalNote,
  CONTACT_SOURCE_LABELS,
  supportCaseRef,
  supportCaseTitle,
  adminConclusionLabels,
} from './support-cases.utils';

const route = useRoute();
// "Yêu cầu hỗ trợ" goes back to the filters and page the case was opened from (A03); deep links go to the plain queue.
const queueBackTo = computed(() => supportQueueHref(route.query.queue));
const queueCarry = computed(() => typeof route.query.queue === 'string' ? { queue: route.query.queue } : {});
const router = useRouter();
const auth = useAuthStore();
// Admin's global permission shortcut must never grant manager operations here.
const canManage = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:resolve')
  && auth.hasPermission('support:read_all') && !readOnly.value
  && supportCase.value?.caseType !== 'technician_delay');
const isAdmin = computed(() => auth.userRole === 'ADMIN');
const caseId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const supportCase = ref<SupportCaseDetail | null>(null);
const loading = ref(true);
const delayRefreshing = ref(false);
const error = ref('');
const successMessage = ref('');
let latestRequest = 0;

const workbench = ref<SupportWorkbench | null>(null);
const workbenchPending = ref(false);
const workbenchFailed = ref(false);
const workbenchOutdated = ref(false);
const resolutionNeedsReload = ref(false);
/** A05: a write came back 409. Writes stay off, the case is read again, and nothing is sent again by itself. */
const conflictNotice = ref('');
// Reading a case is not permission to act on it: writes need this case's own advice, freshly read.
const canWrite = computed(() => canManage.value && !!workbench.value);
const writeReady = computed(() => canWrite.value && !workbenchPending.value && !resolutionNeedsReload.value);
const canReadWorkbench = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:read_all'));
const delegated = computed(() => !!supportCase.value?.assignedManagerId && supportCase.value.assignedManagerId !== auth.user?.id);
const canReadOrder = computed(() => auth.hasPermission('order:read_related'));
const ownerLabel = computed(() => {
  if (!supportCase.value?.assignedManagerId) return 'Chưa có người nhận';
  // An admin reads no workbench: the case detail names the manager in charge (SM-06).
  const name = auth.hasPermission('user:read_all') ? workbench.value?.ownerName ?? supportCase.value.assignedManager?.fullName : null;
  return name ?? (delegated.value ? 'Quản lý khác' : 'Bạn');
});
// Who opened the case, from ids already in the case payload; no directory lookup or new permission.
const openerLabel = computed(() => {
  const row = supportCase.value;
  if (!row || row.createdByUserId === undefined) return '';
  if (row.createdByUserId === null) return 'Hệ thống';
  if (row.createdByUserId === row.customerId) return 'Khách hàng';
  if (row.createdByUserId === row.technicianId) return 'Kỹ thuật viên';
  return 'Nhân viên vận hành';
});
const replacementLocked = ref(false);
const stopRecorded = computed(() => !!workbench.value && workbench.value.stopState !== 'NONE');
const awaitingAdmin = computed(() => supportCase.value?.resolutionExecutionKind === 'ESCALATED_ADMIN'
  || supportCase.value?.nextActor === 'admin' || workbench.value?.nextAction === 'ADMIN_REVIEW');
const activeOwner = computed(() => supportCase.value?.status === 'in_review'
  && !!auth.user?.id && supportCase.value.assignedManagerId === auth.user.id);
const allowEscalation = computed(() => canManage.value && activeOwner.value
  && workbench.value?.canEscalate === true && !awaitingAdmin.value);
const incidentOnly = computed(() => requiresInterruptionCommand.value || isTypedTechnicianReport.value || stopRecorded.value);
const readOnly = computed(() => delegated.value || workbench.value?.nextAction === 'READ_ONLY');
const adminIncidentClosure = computed(() => activeOwner.value && workbench.value?.canCloseAfterAdmin === true);
const canResolveNormally = computed(() => canWrite.value && !isTerminal.value && (!incidentOnly.value || adminIncidentClosure.value) && !awaitingAdmin.value
  && workbench.value?.nextAction !== 'CLAIM');
const canClaim = computed(() => canWrite.value && supportCase.value?.status === 'open' && !awaitingAdmin.value
  && workbench.value?.nextAction === 'CLAIM');
const canEscalateIncident = computed(() => allowEscalation.value && incidentOnly.value);
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole, [...auth.permissions].sort().join(',')].join('|'));

/**
 * D3: the two-person refund of a warranty dispute. A live proposal locks the generic resolve. A refund runs only through
 * a proposal an Admin approves (PO 24/12/2026), so the resolve form never offers "Hoàn tiền vào ví".
 */
const refundPanel = useTemplateRef<{ load: () => Promise<void> }>('refund-panel');
const refundState = ref<RefundPanelState>({ known: false, live: false, any: false });
const canReadRefunds = computed(() => ['SERVICE_MANAGER', 'ADMIN'].includes(String(auth.userRole ?? ''))
  && auth.hasPermission('support:read_all'));
const refundEligible = computed(() => supportCase.value?.caseType === 'warranty_dispute'
  && !!supportCase.value.serviceOrderId && !!supportCase.value.customerId);
const refundLocksResolve = computed(() => refundEligible.value && refundState.value.known && refundState.value.live);
const REFUND_PENDING_HINT = 'Đang có đề xuất hoàn tiền chờ duyệt. Rút đề xuất hoặc chờ Admin duyệt trước khi kết luận.';
const REFUND_NEEDS_PROPOSAL = 'Hoàn tiền cho khách phải qua Đề xuất hoàn tiền và được Admin duyệt; không hoàn được ở bước kết luận.';
const canDecideRefund = computed(() => isAdmin.value && auth.hasPermission('refund:approve'));
const missingRefundGrant = computed(() => canManage.value && auth.userRole === 'SERVICE_MANAGER' && !auth.hasPermission('refund:propose'));
const canProposeRefund = computed(() => canManage.value && writeReady.value && auth.userRole === 'SERVICE_MANAGER'
  && auth.hasPermission('refund:propose') && !!auth.user?.id && supportCase.value?.assignedManagerId === auth.user.id);
watch(caseId, () => { refundState.value = { known: false, live: false, any: false }; });

/**
 * D2/FH-04: "Soạn đơn hộ khách" on every case with a customer to chat with. The button (top of the page) and the block
 * are always there for a service manager: the form, or every reason it cannot be used now.
 */
const draftAccess = computed(() => draftAssistAccess(supportCase.value, {
  userId: auth.user?.id, role: auth.userRole, can: (permission) => auth.hasPermission(permission),
}));
/** Brings the form into view, from the button at the top or from the draft card in the chat. */
function openDraftForm() {
  const target = document.getElementById('case-draft');
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  target?.focus({ preventScroll: true });
}
/** Opened from a notification (#case-draft) while the form is not available: the reason is brought into view. */
const draftReason = useTemplateRef<HTMLElement>('draft-reason');
let draftReasonShownFor = '';
watch(draftReason, (el) => {
  // Once per case: reading the case again must not take the focus away.
  if (el && route.hash === '#case-draft' && draftReasonShownFor !== caseId.value) {
    draftReasonShownFor = caseId.value;
    el.scrollIntoView?.({ block: 'start' });
    el.focus();
  }
});

/** FH-05: a person's profile opened over this case by its exact id. */
const person = ref<{ kind: 'customer' | 'technician'; id: string } | null>(null);
watch(caseId, () => { person.value = null; });

let workbenchRequest = 0;
// quiet keeps the current advice visible while the same case is re-read; a failure still fails closed.
async function loadWorkbench(row: SupportCaseDetail, quiet: boolean) {
  const request = ++workbenchRequest;
  const current = () => request === workbenchRequest && supportCase.value === row && canReadWorkbench.value;
  if (!quiet) workbench.value = null;
  workbenchFailed.value = false;
  workbenchPending.value = true;
  try {
    const result = await supportCasesApi.getWorkbench(row);
    if (current()) workbench.value = result;
  } catch (failure) {
    // An older API or stale advisory data cannot grant a new action or hide the case.
    if (current()) {
      workbench.value = null;
      workbenchFailed.value = true;
      workbenchOutdated.value = failure instanceof SupportCaseContractError;
    }
  } finally {
    if (request === workbenchRequest) workbenchPending.value = false;
  }
}

watch([supportCase, canReadWorkbench], ([row, allowed]) => {
  ++workbenchRequest;
  workbench.value = null;
  workbenchFailed.value = false;
  workbenchPending.value = false;
  if (!row || !allowed) return;
  if (row.workflowVersion == null) {
    workbenchFailed.value = true;
    workbenchOutdated.value = true;
    return;
  }
  void loadWorkbench(row, false);
}, { flush: 'sync' });

// The customer confirms and the technician accepts outside this page; re-read only the read-only
// progress so a matched booking shows its new order without discarding any form in progress.
const tracksRebook = computed(() => workbench.value?.rebook.state === 'AWAITING_CUSTOMER'
  || workbench.value?.rebook.state === 'UNAVAILABLE' || workbench.value?.rebook.state === 'CONFIRMED');
// Only a system delay is read-only by design. Never reload an editable complaint on focus.
function refreshCaseProgress() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const row = supportCase.value;
  if (row?.caseType !== 'technician_delay') {
    refreshRebookProgress();
    return;
  }
  if (delayRefreshing.value || loading.value || row.id !== caseId.value
    || !auth.user || !auth.hasPermission('support:read_all')) return;
  void loadCase(row.id, true);
}

function refreshRebookProgress() {
  const row = supportCase.value;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (!row || !canReadWorkbench.value || !tracksRebook.value || workbenchPending.value) return;
  void loadWorkbench(row, true);
}
// A dropped read keeps the drafts; a case that moved on must be read again in full.
function retryWorkbench() {
  const row = supportCase.value;
  if (!row || workbenchPending.value) return;
  if (workbenchOutdated.value) void loadCase(caseId.value);
  else void loadWorkbench(row, false);
}
onMounted(() => {
  window.addEventListener('focus', refreshCaseProgress);
  document.addEventListener('visibilitychange', refreshCaseProgress);
});
onBeforeUnmount(() => {
  ++workbenchRequest;
  ++latestRequest;
  window.removeEventListener('focus', refreshCaseProgress);
  document.removeEventListener('visibilitychange', refreshCaseProgress);
});

const finalStatus = ref<SupportCaseFinalStatus>('resolved');
const resolutionCode = ref('');
const resolutionReason = ref('');
const evidenceRefsText = ref('');
const formError = ref('');
const showConfirm = ref(false);
const pendingPayload = ref<SupportCaseResolvePayload | null>(null);
const submitting = ref(false);
const resolutionRetry = ref<SupportCaseResolvePayload | null>(null);
const escalating = computed(() => resolutionCode.value === 'escalate_admin');
const liableParty = ref<'' | 'technician' | 'customer' | 'platform' | 'shared'>('');
const amountText = ref<string | number>('');
const actionBusy = ref(false);
const responsibilityDecision = ref<'' | Exclude<TechnicianResponsibility, 'pending'>>('');
const responsibilityReason = ref('');
const responsibilityEvidenceRefsText = ref('');
const responsibilityError = ref('');
const responsibilitySubmitting = ref(false);
const responsibilityCommandId = ref<string | null>(null);

const technicianReportClassLabels: Record<TechnicianReportReasonClass, string> = {
  technician_skill_gap: 'Lỗi thuộc kỹ năng hoặc thao tác kỹ thuật',
  non_technician_exception: 'Ngoại lệ thiết bị hoặc khách hàng',
};
const responsibilityLabels: Record<TechnicianResponsibility, string> = {
  pending: 'Chờ quản lý đánh giá',
  technician_fault: 'Lỗi thuộc trách nhiệm kỹ thuật viên',
  no_technician_fault: 'Không thuộc trách nhiệm kỹ thuật viên',
  inconclusive: 'Chưa đủ căn cứ kết luận',
};
const isTypedTechnicianReport = computed(() => !!supportCase.value?.reasonClass && !!supportCase.value.reasonCode);
const responsibilityEvidenceRefs = computed(() => responsibilityEvidenceRefsText.value
  .split(/\r?\n/).map((value) => value.trim()).filter(Boolean));
const canDecideResponsibility = computed(() => canWrite.value && isTypedTechnicianReport.value
  && (!awaitingAdmin.value || activeOwner.value)
  && workbench.value?.nextAction !== 'CLAIM' && supportCase.value?.responsibility === 'pending'
  && Number.isSafeInteger(supportCase.value.workflowVersion)
  && (supportCase.value.workflowVersion ?? -1) >= 0);

const usesStandardCodes = computed(() => !!supportCase.value && !isCashCase(supportCase.value.caseType));
const requiresInterruptionCommand = computed(
  () => supportCase.value?.requestIntent === 'stop_or_replace' || supportCase.value?.caseType === 'technician_replacement',
);
// Settling cash only makes sense when the case is resolved, not rejected.
const codeLabels = computed<Record<string, string>>(() => {
  if (adminIncidentClosure.value) return { no_action: 'Chốt và báo kết quả, không thay đổi đơn hay tiền' };
  if (usesStandardCodes.value) {
    return Object.fromEntries(
      Object.entries(resolutionCodeLabels).filter(([code]) => {
        if (code === 'escalate_admin' && workbench.value && !allowEscalation.value) return false;
        if (code === 'refund_to_wallet') return false; // Kept as a label for older cases only.
        if (requiresInterruptionCommand.value && (code === 'worker_reassigned' || code === 'order_cancelled_no_fee')) {
          return false;
        }
        return true;
      }),
    );
  }
  if (finalStatus.value === 'rejected') return { no_action: cashResolutionCodeLabels.no_action };
  return cashResolutionCodeLabels;
});
const settlesCash = computed(() => !usesStandardCodes.value && resolutionCode.value === CASH_CONFIRMED_BY_MANAGER);
watch(codeLabels, (labels) => {
  if (adminIncidentClosure.value) finalStatus.value = 'resolved';
  if (resolutionCode.value && !(resolutionCode.value in labels)) resolutionCode.value = '';
});
const canHold = computed(() => canWrite.value && !!supportCase.value?.serviceOrderId && !isTerminal.value
  && (!incidentOnly.value || (activeOwner.value && workbench.value?.nextAction === 'ADMIN_RESPONDED' && supportCase.value?.holdCompletion))
  && !awaitingAdmin.value && workbench.value?.nextAction !== 'CLAIM');
const overdue = computed(() =>
  supportCase.value ? isResponseOverdue(supportCase.value.status, supportCase.value.respondBy) : false,
);

const isTerminal = computed(() =>
  supportCase.value ? ['resolved', 'rejected'].includes(supportCase.value.status) : false,
);

function statusBadgeClasses(status: string): string {
  switch (status) {
    case 'open':
      return 'border-amber-200 bg-amber-50 text-amber-700';
    case 'in_review':
      return 'border-blue-200 bg-blue-50 text-blue-700';
    case 'resolved':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'rejected':
      return 'border-slate-200 bg-slate-100 text-slate-600';
    default:
      return 'border-slate-200 bg-slate-50 text-slate-700';
  }
}

function statusDotClasses(status: string): string {
  switch (status) {
    case 'open':
      return 'bg-amber-500';
    case 'in_review':
      return 'bg-blue-500';
    case 'resolved':
      return 'bg-emerald-500';
    case 'rejected':
      return 'bg-slate-400';
    default:
      return 'bg-slate-400';
  }
}

function onWriteConflict(id: string | undefined) {
  resolutionNeedsReload.value = true;
  conflictNotice.value = 'Hồ sơ vừa được cập nhật. Xem lại trước khi tiếp tục.';
  // D3: a 409 may come from a refund proposal sent meanwhile; read its list again too.
  void refundPanel.value?.load();
  // Read again only while the same case is open; the person then chooses the next step on the fresh data.
  if (id && id === caseId.value) void loadCase(id, false, true);
}

/**
 * `quiet` (after a 409): the case stays on screen while it is read again, with every write kept off until the
 * fresh copy arrives; if that read fails, writes stay off and "Tải lại hồ sơ" is offered.
 */
async function loadCase(id: string, refreshingDelay = false, quiet = false, background = false) {
  const requestId = ++latestRequest;
  if (!background) resetActionForms();
  if (quiet) resolutionNeedsReload.value = true;
  actionBusy.value = false;
  responsibilitySubmitting.value = false;
  delayRefreshing.value = refreshingDelay;
  if (!refreshingDelay && !quiet) supportCase.value = null;
  loading.value = !refreshingDelay && !quiet;
  error.value = '';
  successMessage.value = '';
  try {
    const detail = await supportCasesApi.getCase(id);
    if (detail.id !== id || (refreshingDelay && detail.caseType !== 'technician_delay')) throw new Error('Unexpected support case');
    if (requestId !== latestRequest) return;
    supportCase.value = detail;
    if (quiet) resolutionNeedsReload.value = false;
  } catch (failure) {
    if (requestId !== latestRequest) return;
    if (getHttpStatus(failure) === 403 || getHttpStatus(failure) === 404) {
      supportCase.value = null;
      resetActionForms();
      error.value = 'load';
      return;
    }
    if (quiet && supportCase.value?.id === id) {
      error.value = 'Chưa tải lại được hồ sơ. Các thao tác đang tạm khóa.';
      return;
    }
    supportCase.value = null;
    // A failed load shows one plain sentence and a retry, never the server's text.
    error.value = 'load';
  } finally {
    if (requestId === latestRequest) {
      loading.value = false;
      delayRefreshing.value = false;
    }
  }
}

useSupportCaseRefresh({
  scope: computed(() => principal.value + '|' + caseId.value),
  enabled: computed(() => !!supportCase.value && !loading.value && !workbenchPending.value && !replacementLocked.value && !submitting.value && !actionBusy.value && !responsibilitySubmitting.value && !showConfirm.value && !resolutionRetry.value && auth.hasPermission('support:read_all')),
  accepts: id => id === caseId.value,
  refresh: () => loadCase(caseId.value, false, true, true),
});

function resetActionForms() {
  submitting.value = false;
  resolutionRetry.value = null;
  resolutionNeedsReload.value = false;
  showConfirm.value = false;
  pendingPayload.value = null;
  finalStatus.value = 'resolved';
  resolutionCode.value = '';
  resolutionReason.value = '';
  evidenceRefsText.value = '';
  liableParty.value = '';
  amountText.value = '';
  formError.value = '';
  responsibilityDecision.value = '';
  responsibilityReason.value = '';
  responsibilityEvidenceRefsText.value = '';
  resetResponsibilityCommand();
}

watch(canManage, (allowed) => {
  if (!allowed) resetActionForms();
});

// "Cần thay đổi thợ" cases get their own handling (PO 08/10/2026).
const isReplacementCase = computed(() => canManage.value && !!supportCase.value?.serviceOrderId && (
  supportCase.value.caseType === 'technician_replacement'
  || (supportCase.value.caseType === 'mid_job_interruption' && supportCase.value.requestIntent === 'stop_or_replace')
));
const showReplacementPanel = computed(() => isReplacementCase.value && !isTerminal.value && !!workbench.value
  && !workbench.value.canProposeRebook && !workbench.value.rebookProposal
  && !stopRecorded.value && !awaitingAdmin.value && workbench.value.nextAction !== 'CLAIM');
/**
 * "Bước tiếp theo": the one primary action of the next step (table D), shown only when its target is on the page.
 * CONTACT_CUSTOMER, TRACK_REBOOK, ADMIN_REVIEW, READ_ONLY and CLOSED have no primary button of their own here.
 */
// B7: staff read every thread of a case with support:read_all; the server decides who may write.
const canReadChat = computed(() => ['SERVICE_MANAGER', 'ADMIN'].includes(String(auth.userRole ?? '').toUpperCase())
  && auth.hasPermission('support:read_all'));
const contactPanel = ref<{ focusChannel: (channel: 'customer' | 'technician') => void; reloadThread: () => void } | null>(null);
/** Null until the panel knows; false when the case has no thread (404, e.g. a technician delay). */
const contactAvailable = ref<boolean | null>(null);
watch(() => supportCase.value?.id, () => { contactAvailable.value = null; });
const hasRebookConsent = computed(() => !!workbench.value && (!!workbench.value.rebookProposal || workbench.value.canProposeRebook
  || workbench.value.canWithdrawProposal || workbench.value.canCloseRebook));
/** UAT 27/12: what the admin needs to know about an escalated case, from the case detail (SM-06). Never a blank field. */
const escalationView = computed(() => {
  const row = supportCase.value;
  if (!row || (!row.escalation && !row.requester)) return null;
  const who = row.requester;
  const roleWord = who?.role === 'technician' ? 'Kỹ thuật viên' : who?.role === 'customer' ? 'Khách hàng' : 'Người dùng';
  const kind: 'customer' | 'technician' | null = who?.role === 'technician' ? 'technician' : who?.role === 'customer' ? 'customer' : null;
  const esc = row.escalation;
  const by = esc?.escalatedBy?.fullName;
  const answer = esc?.adminResponse;
  return {
    requester: who ? `${who.fullName ?? 'Chưa đủ quyền xem tên'} · ${roleWord}` : 'Hồ sơ không gắn với tài khoản khách hàng hoặc kỹ thuật viên.',
    contact: [who?.emailMasked, who?.phoneMasked].filter(Boolean).join(' · '),
    locked: !!who?.status && who.status !== 'active',
    profile: who && kind ? { kind, id: who.userId } : null,
    manager: row.assignedManager ? row.assignedManager.fullName ?? 'Quản lý dịch vụ' : 'Chưa có người nhận',
    when: esc ? `${formatSupportDate(esc.escalatedAt)}${by ? ` · ${by}` : ''}` : 'Chưa ghi nhận lần chuyển',
    state: !esc ? 'Chưa chuyển quản trị viên' : esc.state === 'WAITING_ADMIN' ? 'Đang chờ quản trị viên' : esc.state === 'ANSWERED' ? 'Đã trả kết quả cho quản lý' : 'Hồ sơ đã kết thúc trước khi trả lời',
    reason: esc?.reason ?? 'Quản lý không ghi lý do chuyển.',
    evidence: esc?.evidenceRefs.length ? `${esc.evidenceRefs.length} chứng cứ nội bộ (xem ở phần chứng cứ của hồ sơ)` : '',
    answer: answer ? `${adminConclusionLabels[answer.conclusion] ?? answer.conclusion}: ${answer.note}${answer.adminName ? ` (${answer.adminName}, ${formatSupportDate(answer.respondedAt)})` : ''}` : '',
  };
});
/** D02: an Admin with support:admin_respond answers an escalated case that is still open. */
const canAdminRespond = computed(() => auth.hasPermission('support:admin_respond')
  && supportCase.value?.status === 'in_review' && supportCase.value.resolutionCode === 'escalate_admin'
  && Number.isSafeInteger(supportCase.value.workflowVersion));
async function onAdminResponded(message: string) {
  const id = supportCase.value?.id;
  if (!id) return;
  conflictNotice.value = '';
  // The answer comes back as a receipt only: read the case again.
  await loadCase(id, false, true);
  if (supportCase.value?.id === id && caseId.value === id) successMessage.value = message;
}
const nextStepCta = computed<'claim' | 'resolve' | 'replacement' | 'escalate' | 'contact' | 'rebook' | null>(() => {
  const action = workbench.value?.nextAction;
  if (action === 'CLAIM') return canClaim.value ? 'claim' : null;
  if (action === 'REVIEW') return canResolveNormally.value ? 'resolve' : canEscalateIncident.value ? 'escalate' : null;
  if (action === 'CHECK_REPLACEMENT') return workbench.value?.canProposeRebook ? 'rebook' : showReplacementPanel.value ? 'replacement' : null;
  if (action === 'ESCALATE') return canEscalateIncident.value ? 'escalate' : null;
  // No thread to open: no primary button, like ADMIN_REVIEW.
  if (action === 'CONTACT_CUSTOMER') return canReadChat.value && contactAvailable.value === true
    && supportCase.value?.caseType !== 'technician_delay' ? 'contact' : null;
  // B01/B03: waiting on the customer has no button; after a decline the customer is called first.
  if (action === 'CONTACT_AFTER_DECLINE') return canReadChat.value && contactAvailable.value === true ? 'contact'
    : hasRebookConsent.value ? 'rebook' : null;
  if (action === 'FOLLOW_UP_REBOOK' || action === 'CONFIRM_AND_CLOSE') return workbench.value?.canCloseRebook ? 'rebook' : null;
  // D02: after the Admin's answer the owner closes the case with the command that fits its type.
  if (action === 'ADMIN_RESPONDED') {
    if (workbench.value?.canCloseRebook) return 'rebook';
    if (canResolveNormally.value) return 'resolve';
    if (supportCase.value?.holdCompletion) return null;
    if (showReplacementPanel.value) return 'replacement';
    return canEscalateIncident.value ? 'escalate' : null;
  }
  return null;
});
// V4b: the inbox's next step links here with an anchor (#case-resolve, #case-rebook…). The router scrolls before the
// case is read, so once its advice is in, bring that part into view and move focus to it, once per visit. A part
// this page does not show for the case leaves the page at the top with its own next step.
const NEXT_STEP_ANCHORS = new Set(['#case-resolve', '#case-replacement', '#case-escalate', '#case-rebook', '#case-contact']);
let anchoredFor = '';
watch(() => [route.fullPath, workbench.value] as const, async ([path, advice]) => {
  if (!advice || !NEXT_STEP_ANCHORS.has(route.hash) || anchoredFor === path) return;
  anchoredFor = path;
  await nextTick();
  const part = route.hash === '#case-resolve' && caseDecisionOpen.value ? 'case-quote-dispute' : route.hash.slice(1);
  const target = typeof document !== 'undefined' ? document.getElementById(part) : null;
  if (!target) return;
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  target.focus?.({ preventScroll: true });
});
const nextStepLinkClass = 'inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 sm:w-auto';
async function onReplacementDone(message: string) {
  const id = supportCase.value?.id;
  if (!id) return;
  await loadCase(id);
  if (supportCase.value?.id === id && caseId.value === id) successMessage.value = message;
}

/** C05: the owner of an open case notes calls; the server checks ownership again. */
const canRecordContact = computed(() => canManage.value && !isTerminal.value && !!auth.user?.id
  && supportCase.value?.assignedManagerId === auth.user.id && !!workbench.value);
/** C05: the case version did not move; only the workbench (log and reminder) is read again. */
async function onContactRecorded(message: string) {
  const row = supportCase.value;
  if (!row) return;
  await loadWorkbench(row, true);
  if (supportCase.value === row) successMessage.value = message;
}

/** D3: after every refund command the case is read again; the panel shows its own result and reads its list. */
async function onRefundRefresh() {
  const id = supportCase.value?.id;
  if (!id) return;
  conflictNotice.value = '';
  await loadCase(id, false, true);
}

/** B01/B03, D01: the command wrote; read the case again on screen, then say what happened. */
async function onCaseCommandDone(message: string) {
  const id = supportCase.value?.id;
  if (!id) return;
  conflictNotice.value = '';
  await loadCase(id, false, true);
  if (supportCase.value?.id === id && caseId.value === id) successMessage.value = message;
}

async function runAction(action: () => Promise<SupportCaseDetail>, success: string) {
  if (!writeReady.value || actionBusy.value || resolutionRetry.value) return;
  const requestId = latestRequest;
  actionBusy.value = true;
  error.value = '';
  successMessage.value = '';
  conflictNotice.value = '';
  try {
    const detail = await action();
    if (requestId !== latestRequest || !canManage.value) return;
    if (detail.id !== caseId.value) throw new Error('Unexpected support case');
    supportCase.value = detail;
    successMessage.value = success;
  } catch (reason) {
    if (requestId !== latestRequest || !canManage.value) return;
    if (getHttpStatus(reason) === 409) {
      onWriteConflict(supportCase.value?.id);
      return;
    }
    error.value = getSupportErrorMessage(reason, 'Chưa xác nhận được kết quả. Vui lòng tải lại trước khi thực hiện lại.');
  } finally {
    if (requestId === latestRequest) actionBusy.value = false;
  }
}

function resetResponsibilityCommand() {
  responsibilityCommandId.value = null;
  responsibilityError.value = '';
}

async function submitResponsibilityDecision() {
  const current = supportCase.value;
  const requestId = latestRequest;
  const reason = responsibilityReason.value.trim();
  const evidenceRefs = responsibilityEvidenceRefs.value;
  if (!current || !canDecideResponsibility.value || !writeReady.value || responsibilitySubmitting.value || replacementLocked.value
    || actionBusy.value || submitting.value || resolutionRetry.value) return;
  responsibilityError.value = '';
  if (!responsibilityDecision.value) {
    responsibilityError.value = 'Chọn kết luận trách nhiệm.';
    return;
  }
  if (reason.length < 10 || reason.length > 2000) {
    responsibilityError.value = 'Lý do kết luận cần từ 10 đến 2000 ký tự.';
    return;
  }
  if (evidenceRefs.length > 20 || evidenceRefs.some((value) => value.length > 512)) {
    responsibilityError.value = 'Tối đa 20 bằng chứng, mỗi mục không quá 512 ký tự.';
    return;
  }
  responsibilityCommandId.value ??= crypto.randomUUID();
  responsibilitySubmitting.value = true;
  error.value = '';
  try {
    const detail = await supportCasesApi.decideTechnicianResponsibility(current.id, {
      commandId: responsibilityCommandId.value,
      workflowVersion: current.workflowVersion!,
      decision: responsibilityDecision.value,
      reason,
      ...(evidenceRefs.length ? { evidenceRefs } : {}),
    });
    if (requestId !== latestRequest || !canManage.value) return;
    if (detail.id !== current.id) throw new Error('Unexpected support case');
    supportCase.value = detail;
    responsibilityCommandId.value = null;
    successMessage.value = 'Đã ghi nhận kết luận trách nhiệm.';
  } catch (reasonError) {
    if (requestId !== latestRequest || !canManage.value) return;
    if (getHttpStatus(reasonError) === 409) {
      responsibilityCommandId.value = null;
      onWriteConflict(current.id);
    } else {
      responsibilityError.value = getSupportErrorMessage(reasonError, 'Chưa lưu được kết luận. Có thể thử lại với cùng mã thao tác.');
    }
  } finally {
    if (requestId === latestRequest) responsibilitySubmitting.value = false;
  }
}

// V4 B3: the claim carries the version last read (0 is valid). A 409 keeps drafts, reads the case again and never
// sends the claim a second time by itself (runAction → onWriteConflict).
const startReview = () => {
  const current = supportCase.value;
  if (!canClaim.value || !current) return false;
  const version = current.workflowVersion;
  const expected = typeof version === 'number' && Number.isSafeInteger(version) && version >= 0 ? version : undefined;
  return runAction(() => supportCasesApi.startReview(current.id, expected), 'Bạn đã nhận xử lý yêu cầu này.');
};

const toggleHold = () => {
  const current = supportCase.value;
  const version = current?.workflowVersion;
  if (!current || !canHold.value || version == null || !Number.isSafeInteger(version) || version < 0) return;
  return runAction(
    () => supportCasesApi.setHold(current.id, !current.holdCompletion, version),
    current.holdCompletion ? 'Đã bỏ giữ hoàn tất đơn.' : 'Đơn sẽ không tự hoàn tất cho đến khi yêu cầu hỗ trợ được xử lý hoặc bạn bỏ giữ.',
  );
};

async function retryCompletion() {
  const orderId = supportCase.value?.serviceOrderId;
  if (!canHold.value || !writeReady.value || !orderId || actionBusy.value || resolutionRetry.value) return;
  const requestId = latestRequest;
  actionBusy.value = true;
  error.value = '';
  successMessage.value = '';
  try {
    const result = await ordersApi.retryCompletion(orderId);
    if (requestId !== latestRequest || !canManage.value) return;
    successMessage.value = result.completed
      ? 'Đơn đã được hoàn tất.'
      : 'Đơn chưa đủ điều kiện hoàn tất (thiếu xác nhận của khách hoặc thanh toán).';
  } catch (reason) {
    if (requestId !== latestRequest || !canManage.value) return;
    error.value = getSupportErrorMessage(reason, 'Chưa kiểm tra lại được, vui lòng thử lại.');
  } finally {
    if (requestId === latestRequest) actionBusy.value = false;
  }
}

function buildResolvePayload(): SupportCaseResolvePayload | null {
  if (resolutionRetry.value) return resolutionRetry.value;
  const code = resolutionCode.value.trim();
  const reason = resolutionReason.value.trim();
  const evidenceRefs = evidenceRefsText.value
    .split(/\r?\n/)
    .map((ref) => ref.trim())
    .filter(Boolean);

  if (!code) {
    formError.value = 'Chọn kết quả xử lý.';
    return null;
  }
  if (code.length > 128) {
    formError.value = 'Kết quả xử lý không hợp lệ.';
    return null;
  }
  if (!(code in codeLabels.value) || (incidentOnly.value && !adminIncidentClosure.value && (code !== 'escalate_admin' || !allowEscalation.value))) {
    formError.value = 'Vui lòng chọn kết quả xử lý trong danh sách.';
    return null;
  }
  const rawAmount = code === 'escalate_admin' || adminIncidentClosure.value ? '' : String(amountText.value ?? '').trim();
  const amount = rawAmount === '' ? undefined : Number(rawAmount);
  if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 0 || amount > 2_000_000_000)) {
    formError.value = 'Số tiền phải là số nguyên không âm.';
    return null;
  }
  if (reason.length < 10) {
    formError.value = 'Lý do xử lý phải có ít nhất 10 ký tự.';
    return null;
  }
  if (reason.length > 2000) {
    formError.value = 'Lý do xử lý không được vượt quá 2000 ký tự.';
    return null;
  }
  if (evidenceRefs.length > 20) {
    formError.value = 'Tối đa 20 bằng chứng.';
    return null;
  }
  if (evidenceRefs.some((ref) => ref.length > 512)) {
    formError.value = 'Mỗi bằng chứng tối đa 512 ký tự.';
    return null;
  }
  const version = supportCase.value?.workflowVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647
    || version !== workbench.value?.workflowVersion) {
    formError.value = 'Chưa đối chiếu được trạng thái. Tải lại hồ sơ trước khi gửi kết quả.';
    resolutionNeedsReload.value = true;
    return null;
  }
  if (code === 'escalate_admin') {
    if (evidenceRefs.some(ref => !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(ref))) {
      formError.value = 'Chuyển quản trị viên chỉ nhận mã bằng chứng nội bộ (UUID).'; return null;
    }
    return { finalStatus: 'resolved', resolutionCode: code, reason, commandId: crypto.randomUUID(), expectedVersion: version,
      ...(evidenceRefs.length ? { evidenceRefs } : {}) };
  }

  const payload: SupportCaseResolvePayload = {
    finalStatus: adminIncidentClosure.value ? 'resolved' : finalStatus.value,
    expectedVersion: version,
    resolutionCode: code,
    reason,
  };
  if (evidenceRefs.length > 0) payload.evidenceRefs = evidenceRefs;
  if (usesStandardCodes.value && !adminIncidentClosure.value) {
    if (liableParty.value) payload.liableParty = liableParty.value;
    if (amount !== undefined) payload.amount = amount;
  }
  return payload;
}

function submitIncidentEscalation() {
  if (!canEscalateIncident.value || !writeReady.value || replacementLocked.value || responsibilitySubmitting.value || actionBusy.value) return;
  resolutionCode.value = 'escalate_admin';
  evidenceRefsText.value = '';
  submitResolution();
}

/** FH-12: account help on a general request of a customer or technician. Booking and wallet topics have their own tools.
 *  UAT 27/12: an admin gets the same tools while the case waits for the admin. */
const adminHelpsAccount = computed(() => isAdmin.value && canAdminRespond.value);
const showsAccountHelp = computed(() => {
  const row = supportCase.value;
  return !!row && (auth.userRole === 'SERVICE_MANAGER' || adminHelpsAccount.value) && (!!row.customerId || !!row.technicianId)
    && (row.scope === 'GENERAL' || (row.scope === undefined && !!row.category))
    && row.category !== 'booking_help' && row.category !== 'wallet_payment';
});
/** The same hand-over to an Admin as the rest of the page: the incident form, or that choice in the conclusion form. */
async function openEscalation() {
  if (!allowEscalation.value) return;
  if (!canEscalateIncident.value) resolutionCode.value = 'escalate_admin';
  await nextTick();
  const el = document.getElementById(canEscalateIncident.value ? 'case-escalate' : 'case-resolve');
  el?.scrollIntoView({ block: 'start' });
  el?.focus();
}

/** D01: while a safety pause holds the order, no command closes the case (escalation to Admin keeps it open). */
const safetyPaused = computed(() => !!workbench.value?.safetyPause);
const SAFETY_PAUSE_CLOSE_HINT = 'Gỡ tạm dừng trước khi đóng ca.';
/** A guarantee or quotation still waits for its own conclusion: the general form may only escalate. */
const DECISION_PENDING_HINT = 'Kết luận báo giá hoặc khoản đảm bảo ở mục phía trên trước khi đóng ca.';
const caseDecisionOpen = computed(() => !!(supportCase.value?.quoteDispute?.allowedDecisions.length
  || supportCase.value?.guaranteeReview?.allowedDecisions.length));
const decisionPending = computed(() => resolutionCode.value !== 'escalate_admin' && caseDecisionOpen.value);
const resolutionBlockedByPause = computed(() => safetyPaused.value && resolutionCode.value !== 'escalate_admin');

function submitResolution() {
  if (resolutionBlockedByPause.value) {
    formError.value = SAFETY_PAUSE_CLOSE_HINT;
    return;
  }
  if (decisionPending.value) {
    formError.value = DECISION_PENDING_HINT;
    return;
  }
  if (refundLocksResolve.value) {
    formError.value = REFUND_PENDING_HINT;
    return;
  }
  if (!writeReady.value || !supportCase.value || isTerminal.value || submitting.value || resolutionNeedsReload.value
    || awaitingAdmin.value || replacementLocked.value || workbenchPending.value || workbench.value?.nextAction === 'CLAIM') return;
  formError.value = '';
  const payload = buildResolvePayload();
  if (!payload) return;
  pendingPayload.value = payload;
  showConfirm.value = true;
}

function cancelResolution() {
  if (submitting.value) return;
  showConfirm.value = false;
  pendingPayload.value = null;
}

async function confirmResolution() {
  if (!writeReady.value || !supportCase.value || !pendingPayload.value || submitting.value || isTerminal.value) return;
  if (refundLocksResolve.value) {
    showConfirm.value = false;
    formError.value = REFUND_PENDING_HINT;
    return;
  }
  if (awaitingAdmin.value || resolutionNeedsReload.value || replacementLocked.value || workbench.value?.nextAction === 'CLAIM'
    || (incidentOnly.value && !adminIncidentClosure.value && (!allowEscalation.value || pendingPayload.value.resolutionCode !== 'escalate_admin'))) return;
  if (pendingPayload.value.expectedVersion !== supportCase.value.workflowVersion) {
    showConfirm.value = false;
    resolutionNeedsReload.value = true;
    formError.value = 'Hồ sơ đã thay đổi. Tải lại hồ sơ trước khi gửi kết quả.';
    return;
  }
  const requestId = latestRequest;
  submitting.value = true;
  error.value = '';
  formError.value = '';
  if (pendingPayload.value.resolutionCode === 'escalate_admin') resolutionRetry.value = { ...pendingPayload.value };
  try {
    const detail = await supportCasesApi.resolveCase(supportCase.value.id, pendingPayload.value);
    if (requestId !== latestRequest || !canManage.value) return;
    if (detail.id !== caseId.value) throw new Error('Unexpected support case');
    supportCase.value = detail;
    successMessage.value = supportExecutionLabel(detail);
    resolutionRetry.value = null;
    showConfirm.value = false;
    pendingPayload.value = null;
  } catch (reason) {
    if (requestId !== latestRequest || !canManage.value) return;
    error.value = getSupportErrorMessage(reason, 'Chưa lưu được kết quả, vui lòng thử lại.');
    const status = getHttpStatus(reason);
    if (status === 409) {
      showConfirm.value = false;
      onWriteConflict(supportCase.value?.id);
      if (apiErrorCode(reason) === 'REFUND_REQUIRES_APPROVAL') conflictNotice.value = REFUND_NEEDS_PROPOSAL;
      return;
    } else if (resolutionRetry.value) {
      if (status === 400 || status === 422) resolutionRetry.value = null;
      else if (status !== undefined && status < 500 && status !== 408) resolutionNeedsReload.value = true;
      else error.value = 'Chưa xác nhận được kết quả chuyển quản trị viên. Thử lại giữ nguyên nội dung và mã lệnh.';
    }
    showConfirm.value = false;
  } finally {
    if (requestId === latestRequest) submitting.value = false;
  }
}

const confirmConsequence = computed(() => {
  if (pendingPayload.value?.resolutionCode === 'escalate_admin') return 'Hồ sơ vẫn đang rà soát, giữ nguyên việc giữ đơn. Quản trị viên chỉ xem xét; quản lý dịch vụ tiếp tục phụ trách.';
  const status = pendingPayload.value?.finalStatus === 'rejected' ? 'Từ chối' : 'Đã giải quyết';
  const outcome = resolutionLabel(pendingPayload.value?.resolutionCode);
  return `Yêu cầu sẽ đóng với trạng thái "${status}", kết quả "${outcome}".`;
});

function resolutionLabel(code: string | null | undefined): string {
  if (!code) return '—';
  if (code === 'interrupted_for_rebook') return 'Kết thúc đơn để khách đặt lại';
  return resolutionCodeLabels[code] ?? guaranteeDecisionCodeLabels[code] ?? cashResolutionCodeLabels[code] ?? 'Kết quả khác';
}

function openEvidence(refValue: string) {
  if (!isSafeEvidenceLink(refValue)) return;
  window.open(refValue, '_blank', 'noopener,noreferrer');
}

watch([caseId, principal], ([id]) => {
  conflictNotice.value = '';
  if (id && auth.user && auth.hasPermission('support:read_all')) void loadCase(id);
  else {
    ++latestRequest;
    resetActionForms();
    supportCase.value = null;
    loading.value = false;
    error.value = 'load';
  }
}, { immediate: true, flush: 'sync' });
</script>

<template>
  <div class="mx-auto min-w-0 max-w-7xl space-y-4 pb-16 [overflow-wrap:anywhere] sm:space-y-5">
    <!-- Skeleton Loading -->
    <div v-if="loading" class="space-y-4" aria-busy="true">
      <FhSkeleton height="16px" width="160px" />
      <div class="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6 space-y-3">
        <FhSkeleton height="32px" width="72%" />
        <FhSkeleton height="18px" width="220px" />
      </div>
      <div class="grid gap-6 md:grid-cols-2">
        <div class="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6 space-y-3">
          <FhSkeleton height="20px" width="140px" />
          <FhSkeleton height="16px" :count="4" />
        </div>
        <div class="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6 space-y-3">
          <FhSkeleton height="20px" width="140px" />
          <FhSkeleton height="16px" :count="4" />
        </div>
      </div>
      <div class="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
        <FhSkeleton height="24px" width="200px" />
      </div>
    </div>

    <!-- Error State -->
    <template v-else-if="error && !supportCase">
      <ConsolePageHeader title="Chi tiết yêu cầu hỗ trợ" :back-to="queueBackTo" back-label="Yêu cầu hỗ trợ" />
      <ConsoleLoadError @retry="loadCase(caseId)" />
    </template>

    <!-- Main Detail Content -->
    <template v-else-if="supportCase">
      <!-- Role / Delay System Notice -->
      <div
        v-if="supportCase.caseType === 'technician_delay'"
        class="rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-sm text-blue-800"
        role="status"
      >
        Chỉ xem. Đây là thông báo hệ thống về kỹ thuật viên đến trễ; không thực hiện hủy đơn hoặc quyết định tài chính tại đây.
        <div>
          <button type="button" data-testid="delay-refresh" :disabled="delayRefreshing"
            class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait"
            @click="refreshCaseProgress">
            <RotateCw :size="14" aria-hidden="true" :class="delayRefreshing ? 'animate-spin motion-reduce:animate-none' : ''" />
            {{ delayRefreshing ? 'Đang cập nhật…' : 'Cập nhật phản hồi của khách' }}
          </button>
        </div>
        <dl v-if="!delayRefreshing && supportCase.technicianDelay?.noticedAt" data-testid="technician-delay" class="mt-3 grid gap-3 text-ink-700 sm:grid-cols-2 lg:grid-cols-4">
          <div><dt class="text-xs">Báo trễ lúc</dt><dd class="font-num font-medium text-ink-900">{{ formatSupportDate(supportCase.technicianDelay.noticedAt) }}</dd></div>
          <div v-if="supportCase.technicianDelay.delayMinutes !== null"><dt class="text-xs">Thời gian trễ dự kiến</dt><dd class="font-num font-medium text-ink-900">{{ supportCase.technicianDelay.delayMinutes }} phút</dd></div>
          <div><dt class="text-xs">Lý do</dt><dd class="font-medium text-ink-900">{{ delayReasonLabel(supportCase.technicianDelay.reasonCode) }}</dd></div>
          <div><dt class="text-xs">Khách hàng</dt><dd class="font-medium text-ink-900">{{ delayDecisionLabel(supportCase.technicianDelay.decision) }}</dd></div>
          <div v-if="supportCase.technicianDelay.currentOrderCode"><dt class="text-xs">Đơn kỹ thuật viên đang làm dở</dt><dd class="font-num font-medium text-ink-900">{{ supportCase.technicianDelay.currentOrderCode }}</dd></div>
        </dl>
        <p v-else-if="!delayRefreshing && supportCase.technicianDelay" class="mt-2">Báo trễ này đã được thay bằng thông tin mới hơn trên đơn.</p>
      </div>

      <!-- V3 A03 (S07): an Admin answering this case is not "read only"; the manager still owns and closes it. -->
      <div
        v-if="isAdmin"
        class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700"
        role="status"
        data-testid="admin-role-note"
      >
        <template v-if="canAdminRespond">Quản lý dịch vụ chuyển hồ sơ này cho quản trị viên. Trả kết quả cho quản lý ở bên dưới; quản lý dịch vụ chốt hồ sơ.</template>
        <template v-else>Chỉ xem. Quản lý dịch vụ thực hiện các thao tác xử lý.</template>
      </div>

      <!-- UAT 27/12: who the escalated case is about, who is in charge and why it came to the admin. -->
      <section
        v-if="isAdmin && escalationView"
        class="rounded-2xl border border-ink-100 bg-white p-4 shadow-xs sm:p-6"
        aria-labelledby="case-escalation-title"
        data-testid="admin-escalation-context"
      >
        <h2 id="case-escalation-title" class="text-base font-semibold text-ink-900">Hồ sơ chuyển quản trị viên</h2>
        <dl class="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt class="text-xs text-ink-600">Người cần hỗ trợ</dt>
            <dd class="font-medium text-ink-900 [overflow-wrap:anywhere]" data-testid="escalation-requester">{{ escalationView.requester }}</dd>
            <dd v-if="escalationView.contact" class="text-ink-700">{{ escalationView.contact }}</dd>
            <dd v-if="escalationView.locked" class="text-danger-700">Tài khoản đang bị khóa</dd>
            <dd v-if="escalationView.profile" class="mt-1">
              <FhButton size="sm" variant="secondary" data-testid="escalation-open-profile" @click="person = escalationView.profile">Mở hồ sơ người dùng</FhButton>
            </dd>
          </div>
          <div>
            <dt class="text-xs text-ink-600">Quản lý phụ trách</dt>
            <dd class="font-medium text-ink-900" data-testid="escalation-manager">{{ escalationView.manager }}</dd>
          </div>
          <div>
            <dt class="text-xs text-ink-600">Chuyển lúc</dt>
            <dd class="font-num text-ink-900">{{ escalationView.when }}</dd>
          </div>
          <div>
            <dt class="text-xs text-ink-600">Trạng thái</dt>
            <dd class="text-ink-900">{{ escalationView.state }}</dd>
          </div>
          <div class="sm:col-span-2">
            <dt class="text-xs text-ink-600">Lý do chuyển</dt>
            <dd class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]" data-testid="escalation-reason">{{ escalationView.reason }}</dd>
          </div>
          <div v-if="escalationView.evidence" class="sm:col-span-2">
            <dt class="text-xs text-ink-600">Chứng cứ kèm theo</dt>
            <dd class="text-ink-900">{{ escalationView.evidence }}</dd>
          </div>
          <div v-if="escalationView.answer" class="sm:col-span-2">
            <dt class="text-xs text-ink-600">Kết quả đã trả cho quản lý</dt>
            <dd class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]">{{ escalationView.answer }}</dd>
          </div>
        </dl>
        <p v-if="adminHelpsAccount && !showsAccountHelp" class="mt-3 text-sm text-ink-700">
          Hồ sơ này không phải yêu cầu về tài khoản. Khóa hoặc mở tài khoản trong hồ sơ người dùng; các việc khác ghi hướng xử lý và trả kết quả cho quản lý ở bên dưới.
        </p>
      </section>

      <!-- Breadcrumb -->
      <nav class="flex items-center gap-1.5 text-xs text-slate-500" aria-label="Breadcrumb">
        <router-link
          :to="queueBackTo"
          class="flex items-center gap-1 font-medium text-slate-500 transition-colors hover:text-slate-900"
        >
          <ChevronLeft :size="14" />
          <span>Yêu cầu hỗ trợ</span>
        </router-link>
        <span class="text-slate-300">/</span>
        <span class="font-medium text-slate-700">Chi tiết yêu cầu</span>
      </nav>

      <!-- Section A: Header Card -->
      <div class="animate-slide-up rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
        <div class="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div class="flex min-w-0 flex-1 items-start gap-4">
            <!-- Icon container -->
            <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 shadow-xs">
              <Headset :size="24" class="stroke-[1.75]" />
            </div>

            <!-- Title, Status, Subtitle, Meta -->
            <div class="min-w-0 flex-1">
              <div class="mb-1.5 flex flex-wrap items-center gap-2">
                <h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                  {{ supportCaseTitle(supportCase) }}
                </h1>
                <SupportCaseCode :case-id="supportCase.id" class="text-sm" />

                <!-- Status Badge -->
                <span
                  class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
                  :class="statusBadgeClasses(supportCase.status)"
                >
                  <span class="h-1.5 w-1.5 rounded-full" :class="statusDotClasses(supportCase.status)"></span>
                  {{ supportCaseStatusLabels[supportCase.status] }}
                </span>

                <!-- Overdue Badge -->
                <span
                  v-if="overdue"
                  class="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700"
                >
                  <Clock :size="12" />
                  Quá hạn phản hồi
                </span>

                <!-- Hold Completion Badge -->
                <span
                  v-if="supportCase.holdCompletion"
                  class="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700"
                >
                  <RotateCw :size="12" />
                  Đang giữ đơn
                </span>

                <!-- Urgent Badge -->
                <span
                  v-if="supportCase.isUrgent && !isTerminal"
                  class="inline-flex items-center gap-1 rounded-full border border-rose-200/80 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700"
                >
                  <AlertTriangle :size="12" />
                  Cần xử lý ngay
                </span>
              </div>

              <!-- C06: a follow-up points back at its closed case; a closed case lists its follow-ups (oldest first). -->
              <p v-if="supportCase.parentCaseId || supportCase.followUpCaseIds?.length" class="mb-1.5 flex flex-wrap items-center gap-x-2 text-sm text-slate-600" data-testid="case-follow-up-links">
                <template v-if="supportCase.parentCaseId">
                  <span>Tiếp nối yêu cầu</span>
                  <router-link :to="{ path: `/console/support/${encodeURIComponent(supportCase.parentCaseId)}`, query: queueCarry }"
                    class="font-medium text-brand-700 underline" data-testid="case-parent-link">{{ supportCaseRef(supportCase.parentCaseId) }}</router-link>
                </template>
                <template v-if="supportCase.followUpCaseIds?.length">
                  <span>Yêu cầu tiếp nối:</span>
                  <router-link v-for="followUpId in supportCase.followUpCaseIds" :key="followUpId"
                    :to="{ path: `/console/support/${encodeURIComponent(followUpId)}`, query: queueCarry }"
                    class="font-medium text-brand-700 underline" data-testid="case-follow-up-link">{{ supportCaseRef(followUpId) }}</router-link>
                </template>
              </p>

              <!-- Subtitle / Reason -->
              <p class="mb-3 text-sm text-slate-500" data-testid="case-reason">
                <span v-if="supportCase.reason" class="font-medium text-slate-700">{{ supportAuthorLabel(supportCase) }}: </span>{{ supportCase.reason || 'Quản lý yêu cầu hỗ trợ liên quan đến đơn và lịch làm việc.' }}
              </p>

              <!-- Meta info bar -->
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-num text-xs text-slate-500">
                <div class="inline-flex items-center gap-1.5">
                  <Calendar :size="14" class="text-slate-400" />
                  <span>Tạo lúc: <strong class="font-medium text-slate-700">{{ formatSupportDate(supportCase.createdAt) }}</strong></span>
                </div>
                <span class="hidden text-slate-200 sm:inline">|</span>
                <div class="inline-flex items-center gap-1.5">
                  <RotateCw :size="14" class="text-slate-400" />
                  <span>Cập nhật: <strong class="font-medium text-slate-700">{{ formatSupportDate(supportCase.updatedAt) }}</strong></span>
                </div>
                <span class="hidden text-slate-200 sm:inline">|</span>
                <div class="inline-flex items-center gap-1.5">
                  <User :size="14" class="text-slate-400" />
                  <span>Người xử lý: <strong class="font-medium text-slate-700">{{ ownerLabel }}</strong></span>
                </div>
              </div>
            </div>
          </div>

          <!-- Header Actions -->
          <div class="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            <FhButton v-if="supportCase.customerId" variant="secondary" size="sm" data-testid="case-customer-file" @click="person = { kind: 'customer', id: supportCase.customerId }">Hồ sơ khách</FhButton>
            <FhButton v-if="supportCase.technicianId" variant="secondary" size="sm" data-testid="case-technician-file" @click="person = { kind: 'technician', id: supportCase.technicianId }">Hồ sơ thợ</FhButton>
            <ConsoleMoreMenu
              v-if="canHold || (canReadOrder && supportCase.serviceOrderId && !workbench) || (canManage && isCashCase(supportCase.caseType))"
              show-label
              button-label="Thao tác"
            >
              <ConsoleMenuItem v-if="canHold" :disabled="!writeReady || actionBusy" @click="toggleHold">
                {{ supportCase.holdCompletion ? 'Bỏ giữ hoàn tất đơn' : 'Giữ đơn không tự hoàn tất' }}
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="canHold && !supportCase.holdCompletion" :disabled="!writeReady || actionBusy" @click="retryCompletion">
                Kiểm tra lại hoàn tất đơn
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="canReadOrder && supportCase.serviceOrderId && !workbench" @click="router.push(`/console/orders/${supportCase.serviceOrderId}`)">
                Xem đơn sửa chữa
              </ConsoleMenuItem>
              <ConsoleMenuItem
                v-if="canManage && isCashCase(supportCase.caseType)"
                @click="router.push({ path: `/console/support/cash/${encodeURIComponent(supportCase.id)}`, query: queueCarry })"
              >
                Xem đối soát tiền mặt
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </div>
        <DraftAssistAction
          class="my-4"
          :access="draftAccess"
          :can-claim="canClaim && writeReady && !replacementLocked && !responsibilitySubmitting && nextStepCta !== 'claim'"
          :claiming="actionBusy"
          @open="openDraftForm"
          @claim="startReview"
        />
        <SupportWorkbenchPanel v-if="workbench" :row="supportCase" :workbench="workbench" :admin-responding="canAdminRespond"
          :refreshing="workbenchPending" @refresh="refreshRebookProgress">
          <template #cta>
            <!-- One primary action per next step (table D). Never a resolve-interruption command here. -->
            <FhButton v-if="nextStepCta === 'claim'" data-testid="next-step-claim" class="w-full sm:w-auto"
              :loading="actionBusy" :disabled="!writeReady || actionBusy || replacementLocked || responsibilitySubmitting"
              @click="startReview">
              Nhận phụ trách
            </FhButton>
            <!-- The resolve form is locked until the quote or the guarantee is concluded. -->
            <a v-else-if="nextStepCta === 'resolve' && caseDecisionOpen" href="#case-quote-dispute" data-testid="next-step-decision" :class="nextStepLinkClass">Kết luận hồ sơ</a>
            <a v-else-if="nextStepCta === 'resolve'" href="#case-resolve" data-testid="next-step-resolve" :class="nextStepLinkClass">{{ adminIncidentClosure ? 'Chốt và báo kết quả' : 'Ghi nhận kết quả' }}</a>
            <a v-else-if="nextStepCta === 'replacement'" href="#case-replacement" data-testid="next-step-replacement" :class="nextStepLinkClass">Xem phương án dừng sửa / đổi thợ</a>
            <a v-else-if="nextStepCta === 'escalate'" href="#case-escalate" data-testid="next-step-escalate" :class="nextStepLinkClass">Chuyển quản trị viên</a>
            <a v-else-if="nextStepCta === 'rebook'" href="#case-rebook" data-testid="next-step-rebook" :class="nextStepLinkClass">{{ workbench?.nextAction === 'CONFIRM_AND_CLOSE' || workbench?.nextAction === 'ADMIN_RESPONDED' ? 'Xác nhận và đóng hồ sơ' : 'Xem phương án đặt lại' }}</a>
            <a v-else-if="nextStepCta === 'contact'" href="#case-contact" data-testid="next-step-contact" :class="nextStepLinkClass" @click="contactPanel?.focusChannel('customer')">Nhắn khách hàng</a>
          </template>
        </SupportWorkbenchPanel>
        <p v-else-if="workbenchPending" class="mt-3 text-sm text-ink-600" role="status">Đang kiểm tra thông tin xử lý…</p>
        <div v-else-if="workbenchFailed" class="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-ink-700" role="status">
          Chưa đối chiếu được thông tin bổ sung. Chỉ dùng điều kiện xử lý đã xác minh.
          <button type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" data-testid="workbench-retry"
            :disabled="replacementLocked || submitting || responsibilitySubmitting || actionBusy" @click="retryWorkbench">Tải lại hồ sơ</button>
        </div>
        <a v-if="awaitingAdmin && canDecideResponsibility" href="#case-responsibility"
          class="mt-2 inline-flex min-h-11 items-center rounded font-medium text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500">
          Trách nhiệm kỹ thuật viên vẫn cần đánh giá riêng
        </a>
        <p v-if="readOnly && !canAdminRespond && workbench?.nextAction !== 'READ_ONLY'" class="mt-2 text-sm text-ink-600">Chỉ xem. Hồ sơ đã có người phụ trách.</p>
      </div>

      <!-- Feedback Alerts -->
      <Transition name="fh-fade-slide">
        <div v-if="error" class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
          {{ error }}
          <button v-if="!resolutionRetry" type="button" class="ml-2 cursor-pointer font-medium underline" @click="loadCase(caseId)">Tải lại hồ sơ</button>
        </div>
      </Transition>
      <Transition name="fh-fade-slide">
        <div v-if="conflictNotice" class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert" data-testid="case-conflict-notice">
          {{ conflictNotice }}
        </div>
      </Transition>
      <Transition name="fh-fade-slide">
        <div v-if="successMessage" class="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          <CheckCircle2 :size="16" aria-hidden="true" />
          {{ successMessage }}
        </div>
      </Transition>

      <AdminResponsePanel
        v-if="canAdminRespond"
        :key="`admin-response-${supportCase.id}`"
        :case-id="supportCase.id"
        :workflow-version="supportCase.workflowVersion!"
        :disabled="loading || resolutionNeedsReload"
        @conflict="onWriteConflict(supportCase.id)"
        @done="onAdminResponded"
      />

      <!-- B7, below the page's own alerts so a chat error never comes before them: "Liên hệ", the manager's threads with the customer and the technician of this case -->
      <SupportCaseContactPanel
        v-if="canReadChat"
        ref="contactPanel"
        :key="supportCase.id"
        :case-id="supportCase.id"
        :case-version="`${supportCase.status}:${supportCase.assignedManagerId ?? ''}:${supportCase.updatedAt}`"
        :can-claim="canClaim && writeReady && !replacementLocked && !responsibilitySubmitting && nextStepCta !== 'claim'"
        :case-closed="isTerminal"
        :claiming="actionBusy"
        @claim="startReview"
        :can-manage-draft="draftAccess.ready"
        @availability="contactAvailable = $event"
        @draft-manage="openDraftForm"
      />

      <!-- Replacement Action Panel -->
      <div v-if="showReplacementPanel" id="case-replacement" tabindex="-1" class="scroll-mt-24 focus:outline-none">
      <p v-if="safetyPaused" class="mb-2 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800" data-testid="replacement-safety-pause-hint">
        <a href="#case-safety-pause" class="underline">{{ SAFETY_PAUSE_CLOSE_HINT }}</a>
      </p>
      <TechnicianReplacementPanel
        :key="supportCase.id"
        :support-case="supportCase"
        :disabled="safetyPaused || resolutionNeedsReload || workbenchPending || actionBusy || responsibilitySubmitting || submitting || showConfirm || !!resolutionRetry"
        @locked="replacementLocked = $event"
        @refresh="loadCase(caseId)"
        @done="onReplacementDone"
      />
      </div>

      <QuoteDisputePanel
        v-if="supportCase.quoteDispute || supportCase.guaranteeReview || supportCase.guarantee"
        :key="`quote-dispute-${supportCase.id}`"
        :case-id="supportCase.id"
        :dispute="supportCase.quoteDispute ?? null"
        :review="supportCase.guaranteeReview ?? null"
        :guarantee="supportCase.guarantee"
        :can-decide="canManage && activeOwner"
        :disabled="!writeReady || resolutionNeedsReload || actionBusy || submitting || showConfirm || !!resolutionRetry"
        @conflict="onWriteConflict(supportCase.id)"
        @done="onCaseCommandDone"
      />

      <SafetyPausePanel
        v-if="canManage && workbench"
        :workbench="workbench"
        :disabled="!writeReady || resolutionNeedsReload || workbenchPending || actionBusy || responsibilitySubmitting || submitting || showConfirm || !!resolutionRetry"
        @conflict="onWriteConflict(supportCase.id)"
        @done="onCaseCommandDone"
      />

      <RebookProposalPanel
        v-if="canManage && workbench && hasRebookConsent"
        :workbench="workbench"
        :close-blocked="safetyPaused"
        :service-order-id="supportCase.serviceOrderId"
        :disabled="!writeReady || resolutionNeedsReload || workbenchPending || actionBusy || responsibilitySubmitting || submitting || showConfirm || !!resolutionRetry || replacementLocked"
        @conflict="onWriteConflict(supportCase.id)"
        @done="onCaseCommandDone"
      />

      <RefundProposalPanel
        v-if="canReadRefunds && refundEligible"
        ref="refund-panel"
        :support-case="supportCase"
        :current-user-id="auth.user?.id ?? null"
        :can-propose="canProposeRefund"
        :can-decide="canDecideRefund"
        :missing-propose-grant="missingRefundGrant"
        :owner-name="auth.hasPermission('user:read_all') ? workbench?.ownerName ?? null : null"
        :focus-on-load="route.hash === '#case-refund'"
        :disabled="resolutionNeedsReload || workbenchPending || actionBusy || responsibilitySubmitting || submitting || showConfirm || !!resolutionRetry"
        @state="refundState = $event"
        @refresh="onRefundRefresh"
      />

      <AssistedBookingDraftPanel
        v-if="draftAccess.ready"
        :key="supportCase.id"
        :support-case="supportCase"
        :current-user-id="auth.user?.id ?? null"
        :focus-on-load="route.hash === '#case-draft'"
        :disabled="resolutionNeedsReload || actionBusy || submitting || showConfirm"
        @changed="contactPanel?.reloadThread()"
      />
      <section v-else-if="draftAccess.visible" id="case-draft" ref="draft-reason" tabindex="-1" aria-labelledby="case-draft-title"
        class="scroll-mt-24 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6" data-testid="assisted-draft-unavailable">
        <h2 id="case-draft-title" class="text-base font-semibold text-ink-900">Soạn đơn hộ khách</h2>
        <p v-for="reason in draftAccess.reasons" :key="reason" class="mt-1 text-sm text-ink-700 [overflow-wrap:anywhere]">{{ reason }}</p>
      </section>

      <SupportAccountHelpPanel
        v-if="showsAccountHelp"
        :key="`account-${supportCase.id}`"
        :case-id="supportCase.id"
        :is-owner="!!auth.user?.id && supportCase.assignedManagerId === auth.user.id"
        :case-open="supportCase.status === 'open' || supportCase.status === 'in_review'"
        :can-escalate="!isAdmin && allowEscalation && (canEscalateIncident || canResolveNormally)"
        :as-admin="adminHelpsAccount"
        @escalate="openEscalation"
      />

      <form v-if="canEscalateIncident" id="case-escalate" tabindex="-1" class="scroll-mt-24 space-y-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs sm:p-6"
        data-testid="escalate-incident" @submit.prevent="submitIncidentEscalation">
        <h2 class="text-base font-semibold text-ink-900">Chuyển quản trị viên</h2>
        <p class="text-sm text-ink-700">Hồ sơ vẫn do bạn phụ trách. Giữ nguyên đơn, khoản tiền và kết luận trách nhiệm.</p>
        <label :class="consoleLabel">Lý do chuyển (10–2.000 ký tự)
          <textarea v-model="resolutionReason" :class="consoleTextarea" rows="2" maxlength="2000" :disabled="submitting || !!resolutionRetry" />
        </label>
        <p v-if="formError" role="alert" class="text-sm text-danger-700">{{ formError }}</p>
        <FhButton v-if="resolutionNeedsReload" variant="secondary" @click="loadCase(caseId)">Tải lại hồ sơ</FhButton>
        <FhButton v-else type="submit" :variant="stopRecorded ? 'primary' : 'secondary'"
          :disabled="!writeReady || replacementLocked || responsibilitySubmitting || submitting || actionBusy">
          {{ resolutionRetry ? 'Thử lại cùng lệnh' : 'Xác nhận chuyển' }}
        </FhButton>
      </form>

      <!-- Section B: Two Horizontal Cards (Desktop) -->
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <!-- Cột trái: Thông tin yêu cầu -->
        <div class="flex flex-col justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
          <div>
            <div class="mb-5 flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <Info :size="18" />
              </div>
              <h2 class="text-base font-semibold text-slate-900">Thông tin yêu cầu</h2>
            </div>

            <dl class="space-y-3.5 text-sm">
              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-slate-500">
                  <Calendar :size="16" class="text-slate-400" />
                  <span>Hạn phản hồi</span>
                </dt>
                <dd class="whitespace-nowrap font-num">
                  <span
                    v-if="supportCase.respondBy"
                    :class="overdue ? 'rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700' : 'font-medium text-slate-800'"
                  >
                    {{ formatSupportDate(supportCase.respondBy) }}
                  </span>
                  <span v-else class="text-slate-400">—</span>
                </dd>
              </div>

              <div v-if="openerLabel" class="flex items-center justify-between gap-3" data-testid="case-opener">
                <dt class="flex items-center gap-2 text-slate-500">
                  <Headset :size="16" class="text-slate-400" />
                  <span>Người gửi yêu cầu</span>
                </dt>
                <dd class="font-medium text-slate-800">{{ openerLabel }}</dd>
              </div>

              <div v-if="supportCase.contactSource" class="flex items-center justify-between gap-3" data-testid="case-contact-source">
                <dt class="flex items-center gap-2 text-slate-500">
                  <Headset :size="16" class="text-slate-400" />
                  <span>Nguồn</span>
                </dt>
                <dd class="font-medium text-slate-800">{{ CONTACT_SOURCE_LABELS[supportCase.contactSource] }}</dd>
              </div>

              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-slate-500">
                  <User :size="16" class="text-slate-400" />
                  <span>Người xử lý</span>
                </dt>
                <dd class="font-medium text-slate-800">
                  {{ ownerLabel }}
                </dd>
              </div>

              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-slate-500">
                  <RotateCw :size="16" class="text-slate-400" />
                  <span>Cập nhật gần nhất</span>
                </dt>
                <dd class="whitespace-nowrap font-num font-medium text-slate-800">
                  {{ formatSupportDate(supportCase.updatedAt) }}
                </dd>
              </div>

              <div class="flex items-center justify-between gap-3">
                <dt class="flex items-center gap-2 text-slate-500">
                  <Tag :size="16" class="text-slate-400" />
                  <span>Loại yêu cầu</span>
                </dt>
                <dd>
                  <span class="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                    {{ supportCaseTitle(supportCase) }}
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <!-- SM-04: the reporter's own words, apart from the managers' notes. -->
          <SupportReporterText detail-only class="mt-5 border-t border-slate-100 pt-4" :support-case="supportCase" />
        </div>

        <!-- Cột phải: Đơn liên quan -->
        <div class="flex flex-col justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
          <div>
            <div class="mb-5 flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <FileText :size="18" />
              </div>
              <h2 class="text-base font-semibold text-slate-900">{{ stopRecorded || workbench?.rebook.state === 'CONFIRMED' ? 'Đơn gốc' : 'Đơn liên quan' }}</h2>
            </div>

            <template v-if="supportCase.serviceOrder">
              <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
                <router-link
                  v-if="canReadOrder"
                  :to="`/console/orders/${encodeURIComponent(supportCase.serviceOrder.id)}`"
                  class="inline-flex items-center gap-1.5 font-num text-base font-bold text-blue-600 transition-colors hover:text-blue-800"
                >
                  <span>{{ supportCase.serviceOrder.code }}</span>
                  <ExternalLink :size="14" />
                </router-link>
                <span v-else class="font-medium text-ink-900">{{ supportCase.serviceOrder.code }}</span>
              </div>

              <div class="mb-4 flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                  <span class="h-1.5 w-1.5 rounded-full bg-slate-400"></span>
                  {{ orderStatusLabel(supportCase.serviceOrder.status) }}
                </span>
                <span class="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                  <span class="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                  {{ paymentStatusLabel(supportCase.serviceOrder.paymentStatus) }}
                </span>
              </div>

              <dl class="space-y-3.5 text-sm">
                <div v-if="supportCase.serviceOrder.laborTotal != null" class="flex items-center justify-between gap-3">
                  <dt class="text-slate-500">Tiền công</dt>
                  <dd><FhMoney :amount="supportCase.serviceOrder.laborTotal" /></dd>
                </div>
                <div v-if="supportCase.serviceOrder.partsTotal != null" class="flex items-center justify-between gap-3">
                  <dt class="text-slate-500">Linh kiện</dt>
                  <dd><FhMoney :amount="supportCase.serviceOrder.partsTotal" /></dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="flex items-center gap-2 font-medium text-slate-500">
                    <Banknote :size="16" class="text-slate-400" />
                    <span>Tổng tiền</span>
                  </dt>
                  <dd class="font-num font-bold text-slate-900">
                    <FhMoney :amount="supportCase.serviceOrder.grandTotal" emphasis />
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="flex items-center gap-2 text-slate-500">
                    <Calendar :size="16" class="text-slate-400" />
                    <span>Yêu cầu đặt lịch</span>
                  </dt>
                  <dd>
                    <span
                      v-if="supportCase.booking"
                      class="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                    >
                      {{ bookingStatusLabel(supportCase.booking.status) }}
                    </span>
                    <span v-else-if="supportCase.bookingId" class="text-xs text-slate-500">Đã liên kết</span>
                    <span v-else class="text-slate-400">—</span>
                  </dd>
                </div>
              </dl>
            </template>

            <template v-else-if="supportCase.booking">
              <dl class="space-y-3.5 text-sm">
                <div class="flex items-center justify-between gap-3">
                  <dt class="flex items-center gap-2 text-slate-500">
                    <Calendar :size="16" class="text-slate-400" />
                    <span>Yêu cầu đặt lịch</span>
                  </dt>
                  <dd>
                    <span class="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                      {{ bookingStatusLabel(supportCase.booking.status) }}
                    </span>
                  </dd>
                </div>
              </dl>
            </template>

            <div v-else class="py-8 text-center text-sm text-slate-400">
              Không có đơn liên quan.
            </div>
          </div>

          <!-- Secondary Context (Invoice / Cash declaration) -->
          <div v-if="supportCase.invoice || supportCase.cashSettlement" class="mt-5 space-y-3 border-t border-slate-100 pt-4">
            <div v-if="supportCase.invoice" class="space-y-1.5 rounded-xl bg-slate-50/70 p-3 text-xs text-slate-600">
              <div class="flex items-center justify-between font-medium text-slate-800">
                <span>Hóa đơn</span>
                <span class="rounded-full border border-slate-200 bg-white px-2 py-0.5">{{ paymentStatusLabel(supportCase.invoice.paymentStatus) }}</span>
              </div>
              <div class="flex justify-between"><span>Tổng cộng:</span><FhMoney :amount="supportCase.invoice.grandTotal" /></div>
              <div v-if="supportCase.invoice.paidAt" class="flex justify-between text-slate-500"><span>Đã trả lúc:</span><span class="font-num">{{ formatSupportDate(supportCase.invoice.paidAt) }}</span></div>
            </div>

            <div v-if="supportCase.cashSettlement" class="space-y-1.5 rounded-xl bg-slate-50/70 p-3 text-xs text-slate-600">
              <div class="flex items-center justify-between font-medium text-slate-800">
                <span>Tiền mặt</span>
                <span class="rounded-full border border-slate-200 bg-white px-2 py-0.5">{{ cashSettlementLabel(supportCase.cashSettlement.status) }}</span>
              </div>
              <div class="flex justify-between"><span>Thợ khai:</span><FhMoney :amount="supportCase.cashSettlement.declaredAmount" /></div>
              <div v-if="supportCase.cashSettlement.confirmedAmount != null" class="flex justify-between"><span>Đã xác nhận:</span><FhMoney :amount="supportCase.cashSettlement.confirmedAmount" /></div>
              <div v-if="supportCase.cashSettlement.receiptEvidenceUrl" class="pt-1">
                <a
                  v-if="isSafeEvidenceLink(supportCase.cashSettlement.receiptEvidenceUrl)"
                  :href="supportCase.cashSettlement.receiptEvidenceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-blue-600 hover:underline"
                  @click.prevent="openEvidence(supportCase.cashSettlement.receiptEvidenceUrl)"
                >
                  <span>Xem biên nhận</span>
                  <ExternalLink :size="12" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Section C: Đối soát công việc gián đoạn -->
      <StoppedWorkFinancePanel
        v-if="supportCase.serviceOrderId"
        :order-id="supportCase.serviceOrderId"
      />

      <GroupStopIncidentsPanel
        v-if="supportCase.serviceOrderId && ['customer_absent', 'customer_unreachable'].includes(supportCase.reasonCode ?? '')"
        :key="supportCase.id"
        :order-id="supportCase.serviceOrderId"
      />

      <!-- Section D: Đánh giá trách nhiệm -->
      <div v-if="isTypedTechnicianReport" id="case-responsibility" tabindex="-1" class="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
        <div class="mb-1 flex items-center gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <ShieldCheck :size="20" />
          </div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">Đánh giá trách nhiệm</h2>
            <p class="text-xs text-slate-500">Báo cáo của kỹ thuật viên; kết luận này không thay đổi trạng thái đơn sửa chữa.</p>
          </div>
        </div>

        <dl class="mt-5 grid gap-4 sm:grid-cols-2">
          <div class="flex items-center gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Layers :size="16" />
            </div>
            <div class="min-w-0">
              <dt class="text-xs font-medium text-slate-400">Nhóm tình huống</dt>
              <dd class="mt-0.5 text-pretty text-sm font-medium text-slate-900">{{ technicianReportClassLabels[supportCase.reasonClass!] }}</dd>
            </div>
          </div>

          <div class="flex items-center gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <SlidersHorizontal :size="16" />
            </div>
            <div class="min-w-0">
              <dt class="text-xs font-medium text-slate-400">Lý do</dt>
              <dd class="mt-0.5 text-pretty text-sm font-medium text-slate-900">{{ technicianReportCodeLabels[supportCase.reasonCode!] }}</dd>
            </div>
          </div>
        </dl>

        <!-- Trạng thái đánh giá -->
        <div class="mt-4 flex items-start gap-3 rounded-xl border border-amber-200/80 bg-amber-50/50 p-4">
          <Clock :size="18" class="mt-0.5 shrink-0 text-amber-600" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-slate-900">{{ responsibilityLabels[supportCase.responsibility ?? 'pending'] }}</p>
            <p v-if="supportCase.responsibilityReason" class="mt-1 text-pretty text-sm text-slate-700">{{ supportCase.responsibilityReason }}</p>
            <p v-if="supportCase.responsibility === 'pending'" class="mt-1 text-pretty text-sm text-slate-600">Chưa có quyết định về điểm uy tín. Báo cáo không tự trừ điểm kỹ thuật viên.</p>
            <p v-if="supportCase.responsibilityDecidedAt" class="mt-2 font-num text-xs text-slate-500">Quyết định lúc {{ formatSupportDate(supportCase.responsibilityDecidedAt) }}</p>
            <ul v-if="supportCase.responsibilityEvidenceRefs?.length" class="mt-3 space-y-1 text-sm">
              <li v-for="(refValue, idx) in supportCase.responsibilityEvidenceRefs" :key="refValue">
                <a
                  v-if="isSafeEvidenceLink(refValue)"
                  :href="refValue"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline"
                  @click.prevent="openEvidence(refValue)"
                >
                  <span>Bằng chứng quyết định <span class="font-num">{{ idx + 1 }}</span></span>
                  <ExternalLink :size="12" />
                </a>
                <span v-else class="break-all font-mono text-xs text-slate-700">{{ refValue }}</span>
              </li>
            </ul>
          </div>
        </div>

        <!-- Form kết luận trách nhiệm -->
        <form
          v-if="canDecideResponsibility"
          data-testid="responsibility-form"
          class="mt-5 max-w-3xl space-y-4 border-t border-slate-100 pt-5"
          @submit.prevent="submitResponsibilityDecision"
        >
          <label :class="consoleLabel">
            Kết luận của quản lý
            <select
              v-model="responsibilityDecision"
              data-testid="responsibility-decision"
              required
              :class="consoleField"
              class="h-11 w-full"
              @change="resetResponsibilityCommand"
            >
              <option value="" disabled>Chọn kết luận</option>
              <option value="technician_fault">Lỗi thuộc trách nhiệm kỹ thuật viên</option>
              <option value="no_technician_fault">Không thuộc trách nhiệm kỹ thuật viên</option>
              <option value="inconclusive">Chưa đủ căn cứ kết luận</option>
            </select>
            <span
              v-if="responsibilityDecision === 'technician_fault'"
              class="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-pretty text-xs font-normal text-amber-800"
            >
              Xác nhận lỗi của kỹ thuật viên có thể làm giảm điểm uy tín của họ.
            </span>
          </label>
          <label :class="consoleLabel">
            Lý do kết luận
            <textarea
              v-model="responsibilityReason"
              data-testid="responsibility-reason"
              maxlength="2000"
              rows="4"
              required
              :class="consoleTextarea"
              aria-describedby="responsibility-reason-hint"
              @input="resetResponsibilityCommand"
            />
            <span id="responsibility-reason-hint" class="text-xs font-normal text-slate-500">10–2.000 ký tự, nêu rõ căn cứ cho kết luận.</span>
          </label>
          <label :class="consoleLabel">
            Bằng chứng bổ sung (không bắt buộc)
            <textarea
              v-model="responsibilityEvidenceRefsText"
              rows="3"
              :class="consoleTextarea"
              aria-describedby="responsibility-evidence-hint"
              @input="resetResponsibilityCommand"
            />
            <span id="responsibility-evidence-hint" class="text-xs font-normal text-slate-500">Mỗi dòng một liên kết, tối đa 20 bằng chứng.</span>
          </label>
          <Transition name="fh-fade-slide">
            <p v-if="responsibilityError" class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ responsibilityError }}</p>
          </Transition>
          <div class="flex justify-end">
            <FhButton v-if="resolutionNeedsReload" type="button" variant="secondary" data-testid="responsibility-reload" @click="loadCase(caseId)">Tải lại hồ sơ</FhButton>
            <FhButton v-else type="submit" class="w-full sm:w-auto" :disabled="!writeReady || responsibilitySubmitting" :loading="responsibilitySubmitting">Gửi kết luận</FhButton>
          </div>
        </form>
        <p v-else-if="canManage && supportCase.responsibility === 'pending' && supportCase.workflowVersion == null" class="mt-4 text-sm text-amber-800">
          Thiếu phiên bản quy trình mới nhất. Tải lại hồ sơ trước khi quyết định.
        </p>
      </div>

      <!-- Section E: Bằng chứng -->
      <div id="case-evidence" tabindex="-1" class="scroll-mt-20 rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6">
        <div class="mb-4 flex items-center gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <ImageIcon :size="20" />
          </div>
          <h2 class="text-base font-semibold text-slate-900">Bằng chứng</h2>
        </div>

        <!-- A07: stored evidence ids open through the case reader; old https links keep opening as before. -->
        <SupportEvidenceGallery :case-id="supportCase.id" :refs="supportCase.evidenceRefs ?? []" :link-images="supportCase.scope === 'HISTORICAL_APPEAL'" />
      </div>

      <!-- Section F: Kết quả xử lý (nếu đã có kết luận) -->
      <div
        v-if="supportCase.resolutionCode || supportCase.resolutionReason || supportCase.resolvedAt"
        class="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6"
      >
        <div class="mb-4 flex items-center gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <CheckCircle2 :size="20" />
          </div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">Kết quả xử lý</h2>
            <p class="font-medium text-xs text-slate-500" data-testid="support-execution-state">{{ supportExecutionLabel(supportCase) }}</p>
          </div>
        </div>

        <p v-if="supportCase.resolutionExecutionKind !== 'DOMAIN_ACTION_EXECUTED'" class="mb-4 text-sm text-slate-600">
          Kết luận chưa thực hiện thao tác nghiệp vụ như hoàn tiền, điều chỉnh giá, phạt hoặc thay đổi bảo hành.
        </p>
        <p v-if="supportCase.needsManualAction" class="mb-4 rounded-lg border border-amber-200/80 bg-amber-50/70 px-4 py-2.5 text-sm text-amber-800">
          Cần xử lý tiếp: {{ supportCase.nextActor === 'admin' ? 'Quản trị viên xem xét; quản lý dịch vụ vẫn phụ trách' : 'Quản lý dịch vụ' }}.
        </p>

        <dl class="space-y-3 text-sm">
          <div class="flex justify-between gap-3"><dt class="text-slate-500">Kết quả</dt><dd class="text-right font-medium text-slate-900">{{ resolutionLabel(supportCase.resolutionCode) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-slate-500">Thời điểm</dt><dd class="whitespace-nowrap font-num text-slate-800">{{ formatSupportDate(supportCase.resolvedAt) }}</dd></div>
          <div v-if="supportCase.liableParty" class="flex justify-between gap-3"><dt class="text-slate-500">Bên chịu trách nhiệm</dt><dd class="text-slate-800">{{ liablePartyLabels[supportCase.liableParty] ?? 'Chưa xác định' }}</dd></div>
          <div v-if="supportCase.amount != null" class="flex justify-between gap-3"><dt class="text-slate-500">Số tiền</dt><dd><FhMoney :amount="supportCase.amount" /></dd></div>
        </dl>
        <div v-if="supportCase.resolutionReason" class="mt-4 border-t border-slate-100 pt-4 text-sm">
          <p v-if="supportInternalNote(supportCase)" class="mb-0.5 text-xs text-slate-500" data-testid="case-internal-note-label">Ghi chú nội bộ, khách và thợ không thấy</p>
          <p class="text-pretty text-slate-800">{{ supportCase.resolutionReason }}</p>
        </div>
      </div>

      <!-- Section G: Ghi nhận kết quả (Form cho Service Manager khi chưa hoàn tất; không dùng cho case đổi thợ/dừng sửa) -->
      <div
        v-if="canResolveNormally"
        id="case-resolve"
        tabindex="-1"
        class="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
      >
        <div class="mb-4 flex items-center gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <CheckCircle2 :size="20" />
          </div>
          <h2 class="text-base font-semibold text-slate-900">{{ adminIncidentClosure ? 'Chốt và báo kết quả' : 'Ghi nhận kết quả' }}</h2>
        </div>

        <form class="space-y-4" @submit.prevent="submitResolution">
          <p v-if="decisionPending" class="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-800" data-testid="resolve-decision-hint">
            <a href="#case-quote-dispute" class="underline">{{ DECISION_PENDING_HINT }}</a>
          </p>
          <p v-if="refundLocksResolve" class="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-800" data-testid="resolve-refund-pending-hint">
            <a href="#case-refund" class="underline">{{ REFUND_PENDING_HINT }}</a>
          </p>
          <p v-else-if="canReadRefunds && refundEligible" class="text-sm text-slate-600" data-testid="resolve-refund-proposal-hint">
            Cần hoàn tiền cho khách? Dùng <a href="#case-refund" class="text-brand-700 underline">Đề xuất hoàn tiền</a>, Admin sẽ duyệt.
          </p>
          <fieldset :disabled="submitting || !!resolutionRetry || resolutionNeedsReload || refundLocksResolve" class="min-w-0 space-y-4">
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label :class="consoleLabel">
                Trạng thái cuối
                <select v-model="finalStatus" :disabled="escalating || adminIncidentClosure" :class="consoleField" class="h-10">
                  <option value="resolved">Đã giải quyết</option>
                  <option value="rejected">Từ chối</option>
                </select>
              </label>
              <label :class="consoleLabel">
                Kết quả xử lý
                <select v-model="resolutionCode" required :class="consoleField" class="h-10">
                  <option value="" disabled>Chọn kết quả</option>
                  <option v-for="(label, code) in codeLabels" :key="code" :value="code">{{ label }}</option>
                </select>
                <span
                  v-if="settlesCash"
                  class="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-pretty text-xs font-normal text-amber-800"
                >
                  Hoá đơn được ghi đã trả bằng tiền mặt, phí nền tảng trừ vào ví kỹ thuật viên, đơn hoàn tất nếu khách đã xác nhận công việc.
                </span>
              </label>
            </div>

            <div v-if="usesStandardCodes && !escalating && !adminIncidentClosure" class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label :class="consoleLabel">
                Bên chịu trách nhiệm
                <select v-model="liableParty" :class="consoleField" class="h-10">
                  <option value="">Chưa xác định</option>
                  <option v-for="(label, value) in liablePartyLabels" :key="value" :value="value">{{ label }}</option>
                </select>
              </label>
              <label :class="consoleLabel">
                Số tiền ghi nhận (₫, không bắt buộc)
                <input v-model="amountText" type="number" min="0" step="1" inputmode="numeric" :class="consoleField" class="h-10 font-num" />
              </label>
            </div>

            <label :class="consoleLabel">
              {{ adminIncidentClosure ? 'Kết quả gửi khách (không sao chép ghi chú nội bộ)' : 'Lý do xử lý' }}
              <textarea v-model="resolutionReason" maxlength="2000" rows="5" required :class="consoleTextarea" placeholder="Tối thiểu 10 ký tự" />
              <span class="self-end font-num text-xs font-normal text-slate-500">{{ resolutionReason.length }}/2000</span>
            </label>

            <label :class="consoleLabel">
              {{ escalating ? 'Mã bằng chứng nội bộ (UUID, không bắt buộc, mỗi dòng một mã)' : 'Bằng chứng (không bắt buộc, mỗi dòng một liên kết)' }}
              <textarea v-model="evidenceRefsText" rows="3" :class="consoleTextarea" />
            </label>
            <p v-if="escalating" class="text-sm text-slate-600">Hồ sơ tiếp tục rà soát và giữ nguyên việc giữ đơn; không thực hiện quyết định tiền hoặc trách nhiệm.</p>
          </fieldset>

          <Transition name="fh-fade-slide">
            <div v-if="formError" class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{{ formError }}</div>
          </Transition>

          <div class="flex justify-end">
            <FhButton v-if="resolutionNeedsReload" type="button" variant="secondary" @click="loadCase(caseId)">Tải lại hồ sơ</FhButton>
            <FhButton v-else type="submit" :disabled="!writeReady || submitting || resolutionBlockedByPause || decisionPending || refundLocksResolve">{{ resolutionRetry ? 'Thử lại cùng lệnh' : 'Kiểm tra và xác nhận' }}</FhButton>
          </div>
          <p v-if="resolutionBlockedByPause" class="text-right text-sm text-warning-800" data-testid="resolve-safety-pause-hint">
            <a href="#case-safety-pause" class="underline">{{ SAFETY_PAUSE_CLOSE_HINT }}</a>
          </p>
        </form>
      </div>

      <!-- C05: the case owner's call log and callback reminder (internal). -->
      <ContactAttemptsPanel
        v-if="canReadWorkbench && workbench"
        :workbench="workbench"
        :has-technician="!!supportCase.technicianId"
        :can-record="canRecordContact && !resolutionNeedsReload"
        :current-user-id="auth.user?.id ?? null"
        :service-order-id="supportCase.serviceOrderId ?? null"
        :disabled="workbenchPending || resolutionNeedsReload || actionBusy"
        @conflict="onWriteConflict(supportCase.id)"
        @done="onContactRecorded"
      />

      <!-- Confirm Dialog -->
      <FhConfirmDialog
        v-if="canManage"
        :open="showConfirm"
        :loading="submitting"
        :danger="pendingPayload?.finalStatus === 'rejected'"
        title="Xác nhận kết quả xử lý"
        :consequence="confirmConsequence"
        confirm-text="Gửi kết quả"
        cancel-text="Kiểm tra lại"
        @confirm="confirmResolution"
        @cancel="cancelResolution"
      />
    </template>

    <CustomerProfileDrawer :person-id="person?.kind === 'customer' ? person.id : null" @close="person = null" />
    <TechnicianProfileDrawer :person-id="person?.kind === 'technician' ? person.id : null" @close="person = null" />
  </div>
</template>