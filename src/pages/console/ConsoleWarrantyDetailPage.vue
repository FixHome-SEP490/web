<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Droplets,
  ExternalLink,
  FileSearch,
  Home,
  Image,
  Info,
  KeyRound,
  Layers,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Receipt,
  ShieldCheck,
  Snowflake,
  User,
  UserCheck,
  Wrench,
  X,
  UserRoundCog,
  Zap,
} from 'lucide-vue-next';
import { FhButton, FhMoney, FhSkeleton } from '../../components';
import { partWarrantyLabel } from '../../utils/part-warranty';
import FhTimeline, { type TimelineStep } from '../../components/FhTimeline.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import WarrantyDecisionModal, { type WarrantyDecisionMode } from '../../components/console/WarrantyDecisionModal.vue';
import WarrantyPhotoStrip from '../../components/console/WarrantyPhotoStrip.vue';
import SmPartDeclarationsPanel from '../../components/console/SmPartDeclarationsPanel.vue';
import { ordersApi, type OrderEvidenceRecord } from '../../api/orders.api';
import { getHttpStatus } from '../../api/client';
import { warrantyManagerApi, type WarrantyClaimDetail, type WarrantyEvidenceItem } from '../../api/warranty-claims.api';
import { useAuthStore } from '../../stores/auth';
import SmWarrantyMoneyBlock from '../../components/console/SmWarrantyMoneyBlock.vue';
import {
  managerClaimDisplayMeta,
  claimOutcomeLabels,
  declineReasonLabels,
  carriedDecline,
  systemFlagLabels,
  declineReviewCopy,
  inspectionResultLabels,
  coverageStanding,
  invoiceLineTypeLabels,
  notCoveredReasonLabels,
  paymentStatusLabels,
  visitStatusLabels,
  warrantyClaimToneClasses,
  type DeclineReason,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';
import { formatSupportDate, getSupportErrorMessage, isSafeEvidenceLink } from './support-cases.utils';
import { useLiveOrderRefresh } from '../../composables/useLiveOrderRefresh';
import { getServiceArtworkUrl } from '../../utils/service-presentation';

const route = useRoute();
const authStore = useAuthStore();
const canDecide = computed(() => authStore.userRole === 'SERVICE_MANAGER' && authStore.hasPermission('support:resolve'));
const canRead = computed(() => ['SERVICE_MANAGER', 'ADMIN'].includes(authStore.userRole ?? '') && authStore.hasPermission('support:read_all'));
const canReadPartEvidence = computed(() => canRead.value && authStore.hasPermission('order:read_related'));
const sessionKey = computed(() => `${authStore.user?.id ?? ''}:${authStore.userRole ?? ''}:${authStore.token ?? ''}:${[...authStore.permissions].sort().join(',')}`);

const claimId = computed(() => String(route.params.id));
const claim = ref<WarrantyClaimDetail | null>(null);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const orderPhotos = ref<OrderEvidenceRecord[]>([]);
const proofEvidences = ref<WarrantyEvidenceItem[]>([]);
// F04: "the technician sent no photo" and "the photos did not load" are different answers.
const proofEvidenceState = ref<'idle' | 'loading' | 'ok' | 'error'>('idle');
const modalMode = ref<WarrantyDecisionMode | null>(null);
const activeTab = ref<'general' | 'history'>('general');
let activeController: AbortController | null = null;
let loadGeneration = 0;
watch(canDecide, (allowed) => { if (!allowed) modalMode.value = null; });
const partSealLabels = { intact: 'Nguyên vẹn', broken: 'Bị rách', missing: 'Bị mất' } as const;

const meta = computed(() => (claim.value ? managerClaimDisplayMeta(claim.value) : null));
const detail = computed(() => claim.value?.detail ?? null);
const visit = computed(() => claim.value?.visit ?? claim.value?.detail.visits?.[0] ?? null);
const recordedVisits = computed(() => claim.value?.detail.visits ?? []);
const partObservations = computed(() => claim.value?.originalPartRecords ?? []);
const lineName = (id: string) => (detail.value?.originalJob.lines ?? []).find((l) => l.id === id)?.description ?? 'Hạng mục công';
const lineFindingRows = computed(() => (visit.value?.lineFindings ?? []).map((f) => ({
  ...f,
  name: f.kind === 'part'
    ? (claim.value?.originalPartRecords ?? []).find((p) => p.id === f.id)?.name ?? 'Linh kiện'
    : (detail.value?.originalJob.lines ?? []).find((l) => l.id === f.id)?.description ?? 'Hạng mục công',
})));
const partChecks = computed(() => claim.value?.partChecks ?? []);
const visitProof = computed(() => visit.value?.proof ?? null);
const proofFaceUrls = computed(() => proofEvidences.value.filter((e) => e.type === 'checkin_face').map((e) => e.url));
const proofBeforeUrls = computed(() => proofEvidences.value.filter((e) => e.type === 'before').map((e) => e.url));
const proofAfterUrls = computed(() => proofEvidences.value.filter((e) => e.type === 'after').map((e) => e.url));
const closed = computed(() => !!claim.value && ['resolved', 'rejected'].includes(claim.value.status));

const reasonLabel = (code: string | null | undefined) =>
  code ? notCoveredReasonLabels[code as NotCoveredReason] ?? declineReasonLabels[code as DeclineReason] ?? systemFlagLabels[code] ?? 'Khác' : '';
const resultLabel = (result: string | null | undefined) => (result ? inspectionResultLabels[result as InspectionResult] ?? 'Khác' : '—');
const date = (value: string | null | undefined) => formatSupportDate(value);
const partSourceLabel = (source: string | null) => (source === 'fixhome' ? 'FixHome' : source === 'technician' ? 'Thợ khai' : '');
const safePhotos = (urls: string[] | null | undefined) => (urls ?? []).filter(isSafeEvidenceLink);


/** What a pending decline review judges, from the queue's reason source; the claim's code, else the recorded decline's. */
const reviewCopy = computed(() => {
  const c = claim.value;
  return declineReviewCopy({ ...(c ?? { status: '' }), declineReasonCode: c?.declineReasonCode ?? detail.value?.declined?.reasonCode ?? null });
});

/** A reason judged beside the claim's own next step, because its technician was replaced. */
const carried = computed(() => (claim.value ? carriedDecline(claim.value) : null));

/** The one thing a manager is most likely to do next with this claim. */
const primary = computed<{ mode: WarrantyDecisionMode; label: string } | null>(() => {
  const current = claim.value;
  if (!current || !canDecide.value || closed.value) return null;
  if (current.declineReview === 'pending' && !carried.value) return { mode: 'review', label: reviewCopy.value.button };
  if ((current.technicianLocked || current.unfixableReportedAt) && canAssign.value) return { mode: 'assign', label: 'Giao lại kỹ thuật viên khác' };
  if (current.status === 'inspected') return { mode: 'approve', label: 'Duyệt kết luận' };
  if (['in_progress', 'awaiting_customer', 'disputed'].includes(current.status) && !closeBlocked.value) return { mode: 'close', label: 'Đóng yêu cầu' };
  return null;
});
// The backend refuses to let the manager who approved a disputed claim close it; another manager has to.
const closeBlocked = computed(() => claim.value?.status === 'disputed' && detail.value?.decision.reviewedBy?.id === authStore.user?.id);
// A manager may also hand over a claim the customer disputed or has not answered, or one the technician cannot fix (reassignment is the exception: the technician of the order normally does the warranty).
const canAssign = computed(() => canDecide.value && ['submitted', 'accepted', 'inspected', 'in_progress', 'awaiting_customer', 'disputed'].includes(claim.value?.status ?? ''));
const canReject = computed(() => canDecide.value && ['submitted', 'accepted', 'inspected'].includes(claim.value?.status ?? ''));

const serviceArtwork = computed(() => getServiceArtworkUrl({ name: claim.value?.order.serviceName }));
const artworkError = ref(false);
const serviceIcon = computed(() => {
  const name = (claim.value?.order.serviceName || '').toLowerCase();
  if (/điều hòa|lạnh|máy giặt|tủ lạnh|bình nóng lạnh|máy sấy/i.test(name)) return Snowflake;
  if (/nước|vòi|bơm|siphon|lavabo|ống/i.test(name)) return Droplets;
  if (/điện|công tắc|ổ cắm|đèn|quạt/i.test(name)) return Zap;
  if (/khóa|cửa/i.test(name)) return KeyRound;
  return Wrench;
});
const statusIcon = computed(() => {
  switch (claim.value?.status) {
    case 'resolved': return CheckCircle2;
    case 'rejected': return Ban;
    case 'disputed': return AlertCircle;
    case 'in_progress': return Wrench;
    case 'accepted': return UserCheck;
    default: return Clock;
  }
});

const originalTechName = computed(() => {
  const techs = detail.value?.originalJob.technicians;
  if (techs?.length) return (techs.find((t) => t.isActive) ?? techs[0]).fullName || '—';
  return claim.value?.technician?.fullName || '—';
});


/** Every labour and part line that carries a warranty; the term ends warranty days after the job was completed. */
const warrantyLines = computed(() => {
  // The real warranty lines of the order (status, hạn and which ones were found faulty); older backends fall back to the invoice lines.
  const real = claim.value?.order.warrantyLines;
  if (real?.length) {
    const faultyIds = new Set([...(claim.value?.coveredCoverageIds ?? []), ...(claim.value?.coveredCoverages ?? []).map((c) => c.id)]);
    return real.map((line) => ({ id: line.id, name: line.name, type: line.kind === 'part' ? 'Linh kiện' : 'Công sửa', days: line.warrantyDays, standing: coverageStanding(line), faulty: faultyIds.has(line.id) }));
  }
  const job = detail.value?.originalJob;
  if (!job?.completedAt) return [];
  const done = new Date(job.completedAt).getTime();
  return job.lines
    .filter((line) => line.warrantyDays > 0)
    .map((line) => {
      const until = new Date(done + line.warrantyDays * 86_400_000).toISOString();
      return { id: line.id, name: line.description, type: invoiceLineTypeLabels[line.type] ?? 'Khác', days: line.warrantyDays, standing: coverageStanding({ status: null, expiresAt: until }), faulty: !!line.faulty };
    });
});

const faultyWarranty = computed(() => warrantyLines.value.filter((line) => line.faulty));

const faultyLines = computed(() => (detail.value?.originalJob.lines ?? []).filter((line) => line.faulty));
const showRefund = computed(() => claim.value?.outcomeCode === 'unfixed' || (claim.value?.refundAmount ?? 0) > 0);

const hasProposal = computed(() => !!visit.value?.proposedResult);
const hasDecision = computed(() => !!detail.value?.decision.reviewedAt || !!claim.value?.autoApproved);
const hasOutcome = computed(() => {
  const c = claim.value;
  const d = detail.value;
  return !!(c?.awaitingPrompt || c?.customerResponse || c?.resolvedAt || visit.value?.reServiceNotes || visit.value?.lineCompletions?.length || d?.decision.escalatedSupportCaseId);
});

function waited(since: string | null | undefined): string {
  if (!since) return '';
  const ms = Date.now() - new Date(since).getTime();
  if (Number.isNaN(ms) || ms < 0) return '';
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return 'Đã chờ dưới 1 giờ';
  return hours < 48 ? `Đã chờ ${hours} giờ` : `Đã chờ ${Math.floor(hours / 24)} ngày`;
}

/** Who has to act now, said once: the progress list and the history below hold the facts. */
const nextStep = computed<{ title: string; text: string; tone: 'warning' | 'info' | 'success' | 'neutral'; since: string } | null>(() => {
  const c = claim.value;
  if (!c) return null;
  if (c.status === 'resolved') return { title: 'Yêu cầu đã đóng', text: !hasDecision.value && c.resolutionNotes ? c.resolutionNotes : 'Bảo hành đã hoàn tất.', tone: 'success', since: '' };
  if (c.status === 'rejected') return { title: 'Yêu cầu không được bảo hành', text: !hasDecision.value && c.resolutionNotes ? c.resolutionNotes : '', tone: 'neutral', since: '' };
  if (c.unfixableReportedAt && ['inspected', 'in_progress'].includes(c.status)) {
    return {
      title: 'Kỹ thuật viên báo không khắc phục được',
      text: `${c.unfixableNote ?? ''} Hãy giao cho kỹ thuật viên khác; chỉ hoàn tiền khi kỹ thuật viên đó cũng không khắc phục được.`.trim(),
      tone: 'warning',
      since: c.unfixableReportedAt,
    };
  }
  if (c.technicianLocked && ['submitted', 'accepted', 'inspected'].includes(c.status)) {
    return { title: 'Tài khoản kỹ thuật viên đã bị khóa', text: 'Giao yêu cầu cho kỹ thuật viên khác để khách không phải chờ.', tone: 'warning', since: c.submittedAt };
  }
  if (c.customerSlotRequired) {
    return { title: 'Chờ khách chọn buổi hẹn mới', text: 'Khách cần chọn lại buổi hẹn bảo hành theo lịch của kỹ thuật viên phụ trách.', tone: 'info', since: '' };
  }
  if (c.declineReview === 'pending' && !carried.value) {
    return {
      title: reviewCopy.value.banner,
      text: 'Xét lý do để quyết định có tính vào uy tín của kỹ thuật viên hay không.',
      tone: 'warning',
      since: c.noShowFlaggedAt ?? '',
    };
  }
  switch (c.status) {
    case 'submitted':
      return c.technician
        ? { title: 'Chờ kỹ thuật viên nhận yêu cầu', text: `${c.technician.fullName} chưa nhận yêu cầu.`, tone: 'info', since: c.submittedAt }
        : { title: 'Kỹ thuật viên của đơn không còn hoạt động', text: 'Yêu cầu chưa có người xử lý. Có thể từ chối yêu cầu nếu không thể bảo hành.', tone: 'warning', since: c.submittedAt };
    case 'accepted':
      return {
        title: visit.value?.checkedInAt ? 'Chờ kỹ thuật viên gửi kết luận' : 'Chờ kỹ thuật viên đến kiểm tra',
        text: visit.value?.scheduledAt ? `Lịch kiểm tra: ${date(visit.value.scheduledAt)}.` : '',
        tone: 'info',
        since: '',
      };
    case 'inspected':
      return { title: 'Quản lý dịch vụ cần duyệt kết luận', text: 'So sánh đề xuất và ảnh kiểm tra với yêu cầu của khách.', tone: 'warning', since: '' };
    case 'in_progress':
      return { title: 'Kỹ thuật viên đang bảo hành', text: 'Chờ kỹ thuật viên xác nhận hoàn tất.', tone: 'info', since: '' };
    case 'awaiting_customer':
      return c.customerResponse === 'agreed'
        ? { title: 'Khách đã đồng ý, chờ quản lý dịch vụ đóng', text: '', tone: 'warning', since: detail.value?.decision.customerRespondedAt ?? '' }
        : { title: 'Chờ khách hàng phản hồi', text: 'Yêu cầu tự đóng khi khách không phản hồi đúng hạn.', tone: 'info', since: detail.value?.decision.awaitingSince ?? '' };
    case 'disputed':
      return {
        title: 'Khách phản đối, cần quản lý dịch vụ xem xét',
        text: closeBlocked.value ? 'Bạn đã duyệt yêu cầu này nên một quản lý dịch vụ khác phải đóng.' : '',
        tone: 'warning',
        since: detail.value?.decision.customerRespondedAt ?? '',
      };
    default:
      return null;
  }
});

const nextStepClasses = {
  warning: 'border-warning-200 bg-warning-50 text-warning-800',
  info: 'border-info-50 bg-info-50 text-info-600',
  success: 'border-success-200 bg-success-50 text-success-800',
  neutral: 'border-ink-200 bg-ink-50 text-ink-700',
} as const;

/** One list, built from facts the server returned: when closed, unreached intermediate steps are omitted. */
const progress = computed(() => {
  const c = claim.value;
  const d = detail.value;
  if (!c || !d) return [];
  const v = visit.value;
  const isRejected = c.status === 'rejected';
  const notCovered = d.decision.finalResult === 'not_covered' || c.awaitingPrompt === 'conclusion' || (isRejected && !v?.completedAt);
  const customerResponded = !!d.decision.customerRespondedAt || (closed.value && !!c.customerResponse);
  const rawSteps: Array<{ label: string; done: boolean; rejected?: boolean; include: boolean }> = [
    { label: 'Gửi yêu cầu', done: true, include: true },
    { label: 'Kỹ thuật viên nhận', done: !!v, include: !closed.value || !!v },
    { label: 'Kiểm tra', done: !!v?.proposedResult, include: !closed.value || !!v?.proposedResult || !!v?.checkedInAt },
    { label: 'Duyệt kết luận', done: hasDecision.value, include: !closed.value || hasDecision.value },
    { label: 'Bảo hành', done: !!v?.completedAt, include: !notCovered && (!closed.value || !!v?.completedAt) },
    { label: 'Khách xác nhận', done: customerResponded, include: !closed.value || customerResponded },
    { label: notCovered ? 'Không bảo hành' : 'Đóng', done: closed.value, rejected: isRejected, include: true },
  ];
  const steps = rawSteps.filter((s) => s.include);
  const currentIndex = closed.value ? -1 : steps.findIndex((s) => !s.done);
  return steps.map((s, index) => ({
    label: s.label,
    done: s.done,
    rejected: s.rejected,
    current: index === currentIndex,
  }));
});

/** The history: only moments the server has recorded, in the order they happen. */
const historySteps = computed<TimelineStep[]>(() => {
  const c = claim.value;
  const d = detail.value;
  if (!c || !d) return [];
  const v = visit.value;
  const steps: TimelineStep[] = [
    { key: 'submitted', label: 'Khách hàng gửi yêu cầu', timestamp: date(c.submittedAt), actor: c.order.customerName, note: c.submittedAfterExpiry ? 'Gửi sau khi hết hạn bảo hành.' : undefined, completed: true },
  ];
  if (d.declined) {
    // No answer and no arrival are what the system recorded, not a refusal.
    const flag = systemFlagLabels[d.declined.reasonCode ?? ''];
    steps.push({ key: 'declined', label: flag ?? 'Kỹ thuật viên không nhận yêu cầu', timestamp: d.declined.at ? date(d.declined.at) : undefined, actor: d.declined.by?.fullName, note: d.declined.note || (flag ? undefined : reasonLabel(d.declined.reasonCode)) || undefined, completed: true });
  }
  if (c.declineReview === 'valid' || c.declineReview === 'invalid') {
    steps.push({ key: 'decline-review', label: c.declineReview === 'valid' ? 'Quản lý chấp nhận lý do của kỹ thuật viên' : 'Quản lý không chấp nhận lý do (trừ điểm, tạm ngưng đơn mới)', actor: d.decision.reviewedBy?.fullName, completed: true });
  }
  if ((c.handoverCount ?? 0) > 0) {
    steps.push({ key: 'handover', label: `Đã giao lại cho kỹ thuật viên khác (${c.handoverCount} lần)`, note: c.technician?.fullName ? `Đang giữ: ${c.technician.fullName}` : undefined, completed: true });
  }
  if (c.unfixableReportedAt) {
    steps.push({ key: 'unfixable', label: 'Kỹ thuật viên báo không khắc phục được', timestamp: date(c.unfixableReportedAt), actor: c.technician?.fullName, note: c.unfixableNote || undefined, completed: true });
  }
  if (v?.scheduledAt) {
    steps.push({ key: 'scheduled', label: 'Kỹ thuật viên nhận và hẹn kiểm tra', timestamp: date(v.scheduledAt), actor: c.technician?.fullName, completed: true });
  }
  if (v?.checkedInAt) {
    steps.push({ key: 'checked-in', label: 'Kỹ thuật viên đã có mặt', timestamp: date(v.checkedInAt), actor: c.technician?.fullName, completed: true });
  }
  if (c.noShowFlaggedAt) {
    steps.push({ key: 'no-show', label: 'Ghi nhận kỹ thuật viên không đến', timestamp: date(c.noShowFlaggedAt), note: c.declineReview ? 'Quản lý dịch vụ xét lý do.' : undefined, completed: true });
  }
  if (v?.proposedResult) {
    steps.push({ key: 'proposal', label: 'Kỹ thuật viên đề xuất kết luận', actor: c.technician?.fullName, note: [resultLabel(v.proposedResult), v.notCoveredReasonCode ? reasonLabel(v.notCoveredReasonCode) : ''].filter(Boolean).join(' · '), completed: true });
  }
  if (d.decision.reviewedAt || c.autoApproved) {
    steps.push({
      key: 'decision',
      label: c.autoApproved ? 'Hệ thống tự duyệt kết luận' : 'Quản lý dịch vụ duyệt kết luận',
      timestamp: d.decision.reviewedAt ? date(d.decision.reviewedAt) : undefined,
      actor: d.decision.reviewedBy?.fullName,
      note: [resultLabel(d.decision.finalResult), d.decision.smOverrodeProposal ? 'Đã đổi kết luận so với đề xuất' : ''].filter(Boolean).join(' · '),
      completed: true,
    });
  }
  if (v?.completedAt) {
    steps.push({ key: 'completed', label: 'Kỹ thuật viên hoàn tất bảo hành', timestamp: date(v.completedAt), actor: c.technician?.fullName, note: v.reServiceNotes || undefined, completed: true });
  }
  if (d.decision.customerRespondedAt) {
    steps.push({ key: 'customer', label: c.customerResponse === 'agreed' ? 'Khách hàng đồng ý kết quả' : 'Khách hàng phản đối kết quả', timestamp: date(d.decision.customerRespondedAt), actor: c.order.customerName, completed: true });
  }
  if (c.resolvedAt) {
    steps.push({
      key: 'closed',
      label: c.status === 'resolved' ? 'Đóng yêu cầu' : 'Không được bảo hành',
      timestamp: date(c.resolvedAt),
      actor: d.decision.reviewedBy?.fullName,
      note: [c.resolutionNotes || (c.outcomeCode ? claimOutcomeLabels[c.outcomeCode] : ''),
        c.refundAmount ? `Hoàn khách ${c.refundAmount.toLocaleString('vi-VN')} ₫${c.technicianDebit ? `, thợ gốc bị trừ ${c.technicianDebit.toLocaleString('vi-VN')} ₫` : ''}` : ''].filter(Boolean).join(' · ') || undefined,
      completed: true,
    });
  } else if (nextStep.value) {
    steps.push({ key: 'next', label: nextStep.value.title, current: true });
  }
  return steps;
});

// The technician or customer moved the claim on: read it again in place, no skeleton.
useLiveOrderRefresh(['warranty'], async () => {
  if (!claim.value || loading.value || !canRead.value || !authStore.token) return;
  const controller = new AbortController();
  activeController?.abort();
  activeController = controller;
  const token = authStore.token;
  const session = sessionKey.value;
  const generation = ++loadGeneration;
  const requestedId = claimId.value;
  try {
    const loaded = await warrantyManagerApi.getDetail(requestedId, { accessToken: token, signal: controller.signal });
    if (!isCurrentRead(generation, requestedId, session, controller)) return;
    claim.value = loaded;
    if (canReadPartEvidence.value) void loadPhotos(loaded.order.id, { accessToken: token, signal: controller.signal });
    else orderPhotos.value = [];
    void loadProofEvidence(loaded.id, { accessToken: token, signal: controller.signal });
  } catch (reason) {
    if (isCurrentRead(generation, requestedId, session, controller) && [401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearDetailScope('Bạn không có quyền xem yêu cầu bảo hành.');
    }
  }
}, () => claim.value?.order.id);

function isCurrentRead(generation: number, requestedId: string, session: string, controller: AbortController) {
  return generation === loadGeneration && requestedId === claimId.value && session === sessionKey.value && !controller.signal.aborted;
}

function clearDetailScope(message = '') {
  loadGeneration++;
  activeController?.abort();
  activeController = null;
  claim.value = null;
  orderPhotos.value = [];
  proofEvidences.value = [];
  proofEvidenceState.value = 'idle';
  modalMode.value = null;
  notice.value = '';
  loading.value = false;
  error.value = message;
}

async function loadProofEvidence(id: string, scope: { accessToken: string; signal: AbortSignal }) {
  const session = sessionKey.value;
  if (!visitProof.value?.proofRequired) {
    proofEvidences.value = [];
    proofEvidenceState.value = 'idle';
    return;
  }
  proofEvidenceState.value = 'loading';
  try {
    const evidence = await warrantyManagerApi.listEvidence(id, scope);
    if (!scope.signal.aborted && session === sessionKey.value && claim.value?.id === id) {
      proofEvidences.value = evidence;
      proofEvidenceState.value = 'ok';
    }
  } catch (reason) {
    if (!scope.signal.aborted && session === sessionKey.value && claim.value?.id === id) {
      if (getHttpStatus(reason) === 401) clearDetailScope('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      else {
        proofEvidences.value = [];
        proofEvidenceState.value = 'error';
      }
    }
  }
}

function retryProofEvidence() {
  const token = authStore.token;
  const controller = activeController;
  if (!claim.value || !token || !controller || controller.signal.aborted) return;
  void loadProofEvidence(claim.value.id, { accessToken: token, signal: controller.signal });
}

async function load() {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const generation = ++loadGeneration;
  const token = authStore.token;
  const session = sessionKey.value;
  if (!canRead.value || !token) {
    clearDetailScope('Bạn không có quyền xem yêu cầu bảo hành.');
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const loaded = await warrantyManagerApi.getDetail(claimId.value, { accessToken: token, signal: controller.signal });
    if (!isCurrentRead(generation, claimId.value, session, controller)) return;
    claim.value = loaded;
    if (canReadPartEvidence.value) void loadPhotos(claim.value.order.id, { accessToken: token, signal: controller.signal });
    else orderPhotos.value = [];
    void loadProofEvidence(claim.value.id, { accessToken: token, signal: controller.signal });
  } catch (reason) {
    if (!isCurrentRead(generation, claimId.value, session, controller)) return;
    clearDetailScope([401, 403].includes(getHttpStatus(reason) ?? 0)
      ? 'Bạn không có quyền xem yêu cầu bảo hành.'
      : getSupportErrorMessage(reason, 'Không thể tải yêu cầu bảo hành. Vui lòng thử lại.'));
  } finally {
    if (generation === loadGeneration && session === sessionKey.value) loading.value = false;
  }
}

async function loadPhotos(orderId: string, scope: { accessToken: string; signal: AbortSignal }) {
  if (!canReadPartEvidence.value) {
    orderPhotos.value = [];
    return;
  }
  const session = sessionKey.value;
  try {
    const rows = await ordersApi.getEvidence(orderId, scope);
    if (!scope.signal.aborted && session === sessionKey.value && claim.value?.order.id === orderId) orderPhotos.value = rows.filter((row) => row.type === 'before' || row.type === 'after');
  } catch (reason) {
    if (!scope.signal.aborted && session === sessionKey.value && claim.value?.order.id === orderId) {
      if (getHttpStatus(reason) === 401) clearDetailScope('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      else if (getHttpStatus(reason) === 403) orderPhotos.value = [];
    }
  }
}

function openModal(mode: WarrantyDecisionMode) {
  notice.value = '';
  modalMode.value = mode;
}

async function onDone() {
  // A carried reason is not about the technician holding the claim now, so its verdict leads to no handover.
  const wasReview = modalMode.value === 'review' && !carried.value;
  modalMode.value = null;
  notice.value = 'Đã ghi nhận quyết định của bạn.';
  await load();
  // A reason judged not justified usually ends in handing the claim to someone else: offer it straight away.
  if (wasReview && canAssign.value && claim.value?.declineReview === 'invalid' && ['submitted', 'accepted'].includes(claim.value.status)) {
    openModal('assign');
    notice.value = 'Đã ghi nhận quyết định của bạn. Chọn kỹ thuật viên khác nếu muốn giao lại ngay.';
  }
}

watch(() => [claimId.value, sessionKey.value], () => {
  clearDetailScope();
  void load();
}, { immediate: true, flush: 'pre' });
onUnmounted(() => { loadGeneration++; activeController?.abort(); });
</script>

<template>
  <div class="w-full space-y-5 pb-10">
    <div v-if="loading && !claim" class="space-y-4" aria-busy="true">
      <FhSkeleton height="14px" width="140px" />
      <FhSkeleton height="28px" width="320px" />
      <FhSkeleton height="96px" :count="3" rounded="md" />
    </div>

    <template v-else-if="error && !claim">
      <nav class="mb-2 flex items-center gap-1.5 text-xs text-ink-500">
        <router-link to="/console/warranty" class="inline-flex items-center gap-1 transition-colors hover:text-brand-700">
          <Home :size="13" class="text-ink-400" />
          <span>Bảo hành</span>
        </router-link>
        <ChevronRight :size="12" class="text-ink-300" />
        <span class="font-medium text-ink-700">Chi tiết yêu cầu bảo hành</span>
      </nav>
      <ConsoleLoadError :message="error" @retry="load" />
    </template>

    <template v-else-if="claim && detail && meta">
      <nav class="flex items-center gap-1.5 text-xs text-ink-500" aria-label="Breadcrumb">
        <router-link to="/console/warranty" class="inline-flex items-center gap-1 transition-colors hover:text-brand-700">
          <Home :size="13" class="text-ink-400" />
          <span>Bảo hành</span>
        </router-link>
        <ChevronRight :size="12" class="text-ink-300" />
        <span class="font-medium text-ink-700">Chi tiết yêu cầu bảo hành</span>
      </nav>

      <div class="animate-slide-up rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex min-w-0 items-start gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-blue-100/80 bg-blue-50/60 p-1 shadow-2xs sm:h-12 sm:w-12">
              <img
                v-if="!artworkError"
                :src="serviceArtwork"
                :alt="claim.order.serviceName"
                class="pointer-events-none h-full w-full select-none object-contain drop-shadow-xs"
                loading="lazy"
                @error="artworkError = true"
              />
              <component :is="serviceIcon" v-else :size="22" class="text-blue-600" aria-hidden="true" />
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-lg font-bold tracking-tight text-ink-900 sm:text-xl">
                  {{ claim.order.serviceName || 'Yêu cầu bảo hành' }}
                </h1>
                <span class="inline-flex items-center rounded-md bg-ink-100 px-2 py-0.5 font-num text-xs font-semibold text-ink-700">
                  #{{ claim.order.code || claim.id.slice(0, 8) }}
                </span>
                <span
                  class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  :class="warrantyClaimToneClasses[meta.tone]"
                >
                  <component :is="statusIcon" :size="12" />
                  {{ meta.label }}
                </span>
                <span
                  v-if="claim.submittedAfterExpiry"
                  class="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-warning-200/80 bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-700"
                >
                  <AlertTriangle :size="12" />
                  Gửi sau khi hết hạn
                </span>
                <span
                  v-if="claim.autoApproved"
                  class="inline-flex items-center whitespace-nowrap rounded-full bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-600"
                >
                  Tự động duyệt
                </span>
              </div>
              <p class="mt-1 text-xs text-ink-500">
                Khách gửi lúc <span class="font-num">{{ date(claim.submittedAt) }}</span>
              </p>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <FhButton v-if="primary" size="sm" @click="openModal(primary.mode)">{{ primary.label }}</FhButton>
            <ConsoleMoreMenu
              v-if="canAssign || canReject || detail.decision.escalatedSupportCaseId"
              :show-label="true"
              button-label="Thao tác"
              label="Thao tác với yêu cầu"
            >
              <ConsoleMenuItem v-if="detail.decision.escalatedSupportCaseId" @click="$router.push(`/console/support/${detail.decision.escalatedSupportCaseId}`)">
                <FileSearch :size="15" />
                Xem hồ sơ phản đối
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="canAssign" @click="openModal('assign')">
                <UserRoundCog :size="15" />
                Giao lại kỹ thuật viên
              </ConsoleMenuItem>
              <ConsoleMenuItem v-if="canReject" danger @click="openModal('reject')">
                <Ban :size="15" />
                Từ chối
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </div>

        <p v-if="!canDecide" class="mt-2.5 text-xs text-ink-500" role="status">
          Chỉ xem. Quản lý dịch vụ thực hiện các quyết định.
        </p>

        <Transition name="fh-fade-slide">
          <div v-if="notice" class="mt-3.5 flex items-center gap-2 rounded-xl border border-success-200 bg-success-50 px-3.5 py-2.5 text-sm text-success-800" role="status">
            <CheckCircle2 :size="16" aria-hidden="true" /> {{ notice }}
          </div>
        </Transition>
        <Transition name="fh-fade-slide">
          <div v-if="error" class="mt-3.5 rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm text-danger-800" role="alert">
            {{ error }}
          </div>
        </Transition>
        <Transition name="fh-fade-slide">
          <div v-if="!claim.detailLoaded" class="mt-3.5 rounded-xl border border-ink-200 bg-ink-50 px-3.5 py-2.5 text-sm text-ink-700" role="status" data-testid="warranty-detail-missing">
            Chưa tải được đủ thông tin chi tiết (đơn gốc, lượt kiểm tra, quyết định). Đang hiện phần có sẵn, vui lòng tải lại trang để thử lại.
          </div>
        </Transition>

        <section
          v-if="nextStep"
          class="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
          :class="nextStepClasses[nextStep.tone]"
          :aria-label="closed ? 'Kết quả' : 'Bước tiếp theo'"
          data-testid="warranty-next-step"
        >
          <div class="min-w-0 text-[13px] leading-5">
            <span class="font-semibold">{{ closed ? 'Kết quả' : 'Bước tiếp theo' }}:</span>
            <span class="ml-1.5 font-semibold">{{ nextStep.title }}</span>
            <span v-if="nextStep.text" class="ml-1.5 font-normal opacity-90">· {{ nextStep.text }}</span>
          </div>
          <span v-if="waited(nextStep.since)" class="shrink-0 font-num text-xs font-medium opacity-80">
            {{ waited(nextStep.since) }}
          </span>
        </section>

        <section
          v-if="carried && detail.declined"
          class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-200 bg-warning-50 px-3.5 py-2.5 text-warning-800"
          aria-label="Lý do đang chờ xét"
          data-testid="warranty-former-decline"
        >
          <div class="min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]">
            <span class="font-semibold">Chờ xét lý do của {{ carried.name }} (kỹ thuật viên trước)</span>
            <span class="ml-1.5">· {{ [reasonLabel(detail.declined.reasonCode), detail.declined.note].filter(Boolean).join(': ') }}</span>
          </div>
          <FhButton v-if="canDecide" variant="secondary" size="sm" @click="openModal('review')">Xét lý do của {{ carried.name }}</FhButton>
        </section>

        <ol class="scrollbar-none mt-4 flex overflow-x-auto pb-0.5" aria-label="Tiến trình yêu cầu">
          <li
            v-for="(step, index) in progress"
            :key="step.label"
            class="relative flex min-w-[92px] flex-1 flex-col items-center gap-1.5 text-center"
            :aria-current="step.current ? 'step' : undefined"
          >
            <span
              v-if="index > 0"
              class="absolute right-1/2 top-3 h-0.5 w-full"
              :class="
                progress[index - 1]?.done && step.rejected
                  ? 'bg-danger-300'
                  : progress[index - 1]?.done && (step.done || step.current)
                  ? 'bg-success-600'
                  : 'bg-ink-200'
              "
              aria-hidden="true"
            />
            <span
              class="relative z-10 inline-flex h-6 w-6 items-center justify-center rounded-full font-num text-xs font-semibold"
              :class="
                step.rejected
                  ? 'border border-danger-300 bg-danger-50 text-danger-700'
                  : step.done
                  ? 'bg-success-600 text-white'
                  : step.current
                  ? 'bg-brand-600 text-white ring-4 ring-brand-100'
                  : 'border border-ink-200 bg-white text-ink-500'
              "
            >
              <X v-if="step.rejected" :size="13" :stroke-width="2.75" aria-hidden="true" />
              <Check v-else-if="step.done" :size="13" :stroke-width="3" aria-hidden="true" />
              <template v-else>{{ index + 1 }}</template>
            </span>
            <span
              class="text-xs leading-4"
              :class="
                step.rejected
                  ? 'font-semibold text-danger-700'
                  : step.current
                  ? 'font-semibold text-brand-700'
                  : step.done
                  ? 'font-medium text-ink-800'
                  : 'text-ink-500'
              "
            >{{ step.label }}</span>
          </li>
        </ol>
      </div>

      <div class="border-b border-ink-200 px-1">
        <div class="scrollbar-none flex gap-6 overflow-x-auto" role="tablist" aria-label="Phân loại thông tin">
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'general'"
            class="-mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :class="activeTab === 'general' ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:border-ink-300 hover:text-ink-800'"
            @click="activeTab = 'general'"
          >
            <Info :size="15" />
            <span>Thông tin chung</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'history'"
            class="-mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :class="activeTab === 'history' ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:border-ink-300 hover:text-ink-800'"
            @click="activeTab = 'history'"
          >
            <Clock :size="15" />
            <span>Lịch sử</span>
          </button>
        </div>
      </div>

      <div v-show="activeTab === 'general'" class="animate-slide-up-delay-1 grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <!-- Cột chính (8/12): Nội dung yêu cầu, đề xuất, quyết định, đơn sửa chữa gốc -->
        <div class="min-w-0 space-y-5 lg:col-span-8">
          <div class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <MessageSquare :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Nội dung yêu cầu</span>
            </h2>
            <p class="whitespace-pre-line text-sm leading-relaxed text-ink-800 text-pretty">{{ claim.description }}</p>
            <div v-if="safePhotos(claim.evidenceRefs).length" class="mt-3.5">
              <WarrantyPhotoStrip :urls="claim.evidenceRefs" label="Ảnh khách gửi" />
            </div>
            <dl class="mt-4 grid grid-cols-1 gap-x-5 gap-y-2.5 border-t border-ink-100 pt-3.5 text-[13px] sm:grid-cols-2">
              <div>
                <dt class="text-xs text-ink-500">Khách hàng</dt>
                <dd class="mt-0.5 font-medium text-ink-900">{{ claim.order.customerName }}</dd>
              </div>
              <div>
                <dt class="text-xs text-ink-500">Điện thoại</dt>
                <dd class="mt-0.5 flex items-center gap-2">
                  <span class="font-num font-medium text-ink-900">{{ claim.order.customerPhone }}</span>
                  <a
                    v-if="claim.order.customerPhone"
                    :href="`tel:${claim.order.customerPhone}`"
                    class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-blue-600 transition-colors hover:bg-blue-100"
                    aria-label="Gọi cho khách hàng"
                  >
                    <Phone :size="12" />
                  </a>
                </dd>
              </div>
              <div class="sm:col-span-2">
                <dt class="text-xs text-ink-500">Địa chỉ</dt>
                <dd class="mt-0.5 flex items-start gap-1.5 text-ink-800 text-pretty">
                  <MapPin :size="13" class="mt-0.5 shrink-0 text-ink-500" aria-hidden="true" />
                  <span>{{ claim.order.addressSummary }}</span>
                </dd>
              </div>
            </dl>
          </div>

          <div v-if="hasProposal" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-proposal-card">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <FileSearch :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Đề xuất của kỹ thuật viên</span>
            </h2>
            <div class="grid gap-x-6 gap-y-3.5 text-[13px] md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <div class="space-y-3">
                <div>
                  <div class="text-xs text-ink-500">Kết luận đề xuất</div>
                  <div class="mt-0.5 font-semibold text-ink-900">{{ resultLabel(visit?.proposedResult) }}</div>
                </div>
                <div v-if="visit?.faultyPartIds?.length">
                  <div class="text-xs text-ink-500">Linh kiện lỗi do thợ chọn</div>
                  <div class="mt-0.5 text-ink-900">{{ visit.faultyPartIds.length }} linh kiện</div>
                </div>
                <div v-if="visit?.notCoveredReasonCode">
                  <div class="text-xs text-ink-500">Lý do</div>
                  <div class="mt-0.5 text-ink-900">{{ reasonLabel(visit.notCoveredReasonCode) }}</div>
                </div>
                <div v-if="faultyLines.length">
                  <div class="text-xs text-ink-500">Hạng mục bị lỗi (linh kiện kèm số lượng)</div>
                  <ul class="mt-1 flex flex-wrap gap-1.5">
                    <li v-for="line in faultyLines" :key="line.id" class="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-ink-50 px-2.5 py-1 text-xs text-ink-900">
                      {{ line.description }}
                      <span class="font-num text-ink-500">× {{ line.faultyQuantity ?? line.quantity }}<template v-if="line.faultyQuantity && line.faultyQuantity !== line.quantity">/{{ line.quantity }}</template></span>
                    </li>
                  </ul>
                </div>
              </div>
              <div class="space-y-3">
                <div v-for="f in lineFindingRows" :key="f.kind + f.id" data-testid="warranty-line-finding">
                  <div class="text-xs text-ink-500">{{ f.kind === 'part' ? 'Linh kiện' : 'Công' }}: <span class="font-semibold text-ink-900">{{ f.name }}</span></div>
                  <p class="mt-1 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-ink-800 text-pretty">{{ f.reason }}</p>
                  <WarrantyPhotoStrip v-if="safePhotos(f.evidenceRefs).length" class="mt-1.5" :urls="f.evidenceRefs" :label="'Ảnh ' + f.name" />
                </div>
                <div v-if="visit?.findings">
                  <div class="text-xs text-ink-500">Nhận xét của kỹ thuật viên</div>
                  <p class="mt-1 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-ink-800 text-pretty">{{ visit.findings }}</p>
                </div>
                <div v-if="safePhotos(visit?.evidenceRefs).length">
                  <div class="mb-1 text-xs text-ink-500">Ảnh kiểm tra</div>
                  <WarrantyPhotoStrip :urls="visit?.evidenceRefs" label="Ảnh kiểm tra" />
                </div>
              </div>
            </div>
          </div>

          <div v-if="hasDecision" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-decision-card">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <ShieldCheck :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Quyết định của quản lý dịch vụ</span>
            </h2>
            <dl class="grid gap-x-6 gap-y-2.5 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt class="text-xs text-ink-500">Kết luận cuối</dt>
                <dd class="mt-0.5 font-semibold text-ink-900">{{ resultLabel(detail.decision.finalResult) }}</dd>
              </div>
              <div v-if="detail.decision.finalReasonCode">
                <dt class="text-xs text-ink-500">Lý do</dt>
                <dd class="mt-0.5 text-ink-900">{{ reasonLabel(detail.decision.finalReasonCode) }}</dd>
              </div>
              <div v-if="detail.decision.reviewedBy">
                <dt class="text-xs text-ink-500">Người duyệt</dt>
                <dd class="mt-0.5 text-ink-900">{{ detail.decision.reviewedBy.fullName }}<span v-if="detail.decision.reviewedAt" class="font-num text-ink-500"> · {{ date(detail.decision.reviewedAt) }}</span></dd>
              </div>
              <div v-if="claim.autoApproved" class="text-xs text-ink-600 sm:col-span-2 lg:col-span-3">
                Hệ thống tự duyệt vì lỗi tay nghề, không có linh kiện.
              </div>
            </dl>
            <p v-if="detail.decision.smOverrodeProposal" class="mt-3 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800">
              Quản lý dịch vụ đã đổi kết luận so với đề xuất của kỹ thuật viên.
            </p>
            <p v-if="claim.resolutionNotes" class="mt-3 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-ink-800 text-pretty">
              <span class="block text-xs text-ink-500">Ghi chú gửi khách</span>
              {{ claim.resolutionNotes }}
            </p>
          </div>

          <div v-if="hasOutcome" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-outcome-card">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <CheckCircle2 :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Kết quả và phản hồi của khách</span>
            </h2>
            <dl class="grid gap-x-6 gap-y-2.5 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
              <div v-if="claim.awaitingPrompt">
                <dt class="text-xs text-ink-500">Khách được hỏi xác nhận</dt>
                <dd class="mt-0.5 text-ink-900">{{ claim.awaitingPrompt === 'completion' ? 'Kết quả sau khi bảo hành' : 'Kết luận không bảo hành' }}</dd>
              </div>
              <div v-if="claim.customerResponse">
                <dt class="text-xs text-ink-500">Phản hồi của khách</dt>
                <dd class="mt-0.5 font-medium text-ink-900">
                  {{ claim.customerResponse === 'agreed' ? 'Đồng ý' : 'Phản đối' }}
                  <span v-if="detail.decision.customerRespondedAt" class="font-num font-normal text-ink-500"> · {{ date(detail.decision.customerRespondedAt) }}</span>
                </dd>
              </div>
              <div v-if="claim.outcomeCode">
                <dt class="text-xs text-ink-500">Kết quả xử lý</dt>
                <dd class="mt-0.5 font-medium text-ink-900">{{ claimOutcomeLabels[claim.outcomeCode] ?? 'Khác' }}</dd>
              </div>
              <div v-if="showRefund">
                <dt class="text-xs text-ink-500">Đã hoàn cho khách</dt>
                <dd class="mt-0.5 font-num font-medium text-ink-900"><FhMoney :amount="claim.refundAmount ?? 0" /></dd>
              </div>
              <div v-if="claim.resolvedAt">
                <dt class="text-xs text-ink-500">Đóng lúc</dt>
                <dd class="mt-0.5 font-num text-ink-900">{{ date(claim.resolvedAt) }}</dd>
              </div>
            </dl>
            <div v-if="visit?.reServiceNotes || visit?.lineCompletions?.length || safePhotos(visit?.reServiceEvidenceRefs).length" class="mt-3.5 border-t border-ink-100 pt-3">
              <div class="text-xs font-medium text-ink-500">Ghi chú hoàn tất bảo hành</div>
              <div v-for="c in visit?.lineCompletions ?? []" :key="c.id" class="mt-1.5" data-testid="warranty-line-completion">
                <div class="text-xs text-ink-500">Công: <span class="font-semibold text-ink-900">{{ lineName(c.id) }}</span></div>
                <p class="mt-0.5 whitespace-pre-line text-[13px] text-ink-800 text-pretty">{{ c.notes }}</p>
                <WarrantyPhotoStrip v-if="safePhotos(c.evidenceRefs).length" class="mt-1.5" :urls="c.evidenceRefs" :label="'Ảnh sau ' + lineName(c.id)" />
              </div>
              <p v-if="visit?.reServiceNotes && !visit?.lineCompletions?.length" class="mt-1 whitespace-pre-line text-[13px] text-ink-800 text-pretty">{{ visit.reServiceNotes }}</p>
              <div class="mt-2"><WarrantyPhotoStrip :urls="visit?.reServiceEvidenceRefs" label="Ảnh sau bảo hành" /></div>
            </div>
            <router-link
              v-if="detail.decision.escalatedSupportCaseId"
              :to="`/console/support/${detail.decision.escalatedSupportCaseId}`"
              class="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
            >
              <FileSearch :size="13" aria-hidden="true" /> Xem hồ sơ phản đối
            </router-link>
          </div>

          <div class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <Wrench :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Đơn sửa chữa gốc</span>
            </h2>
            <div class="grid grid-cols-1 gap-3 border-b border-ink-100 pb-3.5 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div class="text-xs text-ink-500">Mã đơn</div>
                <router-link :to="`/console/orders/${claim.order.id}`" class="mt-0.5 inline-flex items-center gap-1 font-num font-semibold text-brand-700 hover:underline">
                  #{{ claim.order.code }}
                  <ExternalLink :size="12" aria-hidden="true" />
                </router-link>
              </div>
              <div>
                <div class="text-xs text-ink-500">Kỹ thuật viên làm đơn</div>
                <div class="mt-0.5 inline-flex items-center gap-1 font-medium text-ink-900">
                  <User :size="12" class="text-ink-500" aria-hidden="true" />{{ originalTechName }}
                </div>
              </div>
              <div>
                <div class="text-xs text-ink-500">Dịch vụ</div>
                <div class="mt-0.5 truncate font-medium text-ink-900">{{ claim.order.serviceName }}</div>
              </div>
              <div>
                <div class="text-xs text-ink-500">Ngày hoàn thành</div>
                <div class="mt-0.5 font-num font-medium text-ink-900">{{ date(detail.originalJob.completedAt) }}</div>
              </div>
            </div>

            <details v-if="claim.detailLoaded || orderPhotos.length" class="group mt-3.5" :open="!closed">
              <summary class="flex cursor-pointer select-none items-center justify-between py-1 text-xs font-semibold text-brand-700 hover:text-brand-800">
                <span class="inline-flex items-center gap-1.5">
                  <Receipt :size="13" aria-hidden="true" />
                  Hạng mục sửa chữa & ảnh đơn gốc (thanh toán: {{ paymentStatusLabels[detail.originalJob.paymentStatus] ?? 'Khác' }})
                </span>
                <ChevronDown :size="14" class="text-ink-500 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div v-if="detail.originalJob.lines.length" class="mt-3 overflow-hidden rounded-lg border border-ink-200/80">
                <div class="overflow-x-auto overscroll-x-contain">
                  <table class="w-full text-left text-xs">
                    <thead>
                      <tr class="border-b border-ink-200/80 bg-ink-50/90 font-semibold text-ink-600">
                        <th scope="col" class="px-3 py-2">Hạng mục</th>
                        <th scope="col" class="px-3 py-2">Nguồn</th>
                        <th scope="col" class="px-3 py-2 text-right">SL</th>
                        <th scope="col" class="px-3 py-2 text-right">Thành tiền</th>
                        <th scope="col" class="px-3 py-2 text-right">Bảo hành</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-ink-100">
                      <tr
                        v-for="line in detail.originalJob.lines"
                        :key="line.id"
                        :class="line.faulty ? 'bg-brand-50/60' : 'hover:bg-brand-50/25'"
                        :data-testid="`warranty-line-${line.id}`"
                      >
                        <td class="px-3 py-2 text-ink-900">
                          {{ line.description }}
                          <span v-if="line.faulty" class="ml-1 whitespace-nowrap rounded-full bg-brand-100 px-1.5 py-0.5 font-num text-[11px] font-medium text-brand-700">
                            Kỹ thuật viên báo hỏng{{ line.faultyQuantity && line.faultyQuantity !== line.quantity ? ` ${line.faultyQuantity}/${line.quantity}` : '' }}
                          </span>
                          <span class="block text-[11px] text-ink-500">{{ invoiceLineTypeLabels[line.type] ?? 'Khác' }}</span>
                        </td>
                        <td class="px-3 py-2 text-ink-700">{{ partSourceLabel(line.partSource) || '—' }}</td>
                        <td class="px-3 py-2 text-right font-num">{{ line.quantity }}</td>
                        <td class="px-3 py-2 text-right font-num"><FhMoney :amount="line.lineTotal" /></td>
                        <td class="px-3 py-2 text-right font-num text-ink-700">{{ line.warrantyDays > 0 ? `${line.warrantyDays} ngày` : 'Không' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <dl v-if="claim.detailLoaded" class="mt-2.5 flex flex-wrap justify-end gap-x-5 gap-y-1 text-xs">
                <div class="flex gap-1.5"><dt class="text-ink-500">Tiền công:</dt><dd class="font-num"><FhMoney :amount="detail.originalJob.laborTotal" /></dd></div>
                <div class="flex gap-1.5"><dt class="text-ink-500">Linh kiện:</dt><dd class="font-num"><FhMoney :amount="detail.originalJob.partsTotal" /></dd></div>
                <div class="flex gap-1.5"><dt class="font-semibold text-ink-600">Tổng:</dt><dd class="font-num font-semibold text-ink-900"><FhMoney :amount="detail.originalJob.grandTotal" /></dd></div>
              </dl>
              <div v-if="orderPhotos.length" class="mt-3 border-t border-ink-100 pt-2.5">
                <div class="mb-1.5 flex items-center gap-1.5 text-xs text-ink-500"><Image :size="13" aria-hidden="true" /> Ảnh trước và sau khi sửa</div>
                <div class="flex flex-wrap gap-2">
                  <a v-for="item in orderPhotos" :key="item.id" :href="item.mediaUrl" target="_blank" rel="noopener noreferrer">
                    <img :src="item.mediaUrl" :alt="item.type === 'before' ? 'Ảnh trước khi sửa' : 'Ảnh sau khi sửa'" loading="lazy" class="h-14 w-14 rounded-md border border-ink-200 object-cover" />
                  </a>
                </div>
              </div>
            </details>
          </div>
        </div>

        <!-- Cột phụ (4/12): Kỹ thuật viên phụ trách, phạm vi bảo hành, linh kiện bảo hành -->
        <div class="min-w-0 space-y-5 lg:col-span-4">
          <div class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-technician-card">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <UserCheck :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Kỹ thuật viên bảo hành</span>
            </h2>
            <p v-if="!claim.technician" class="text-[13px] text-ink-600">Chưa có kỹ thuật viên phụ trách.</p>
            <dl v-else class="space-y-2 text-[13px]">
              <div class="flex items-center justify-between gap-3">
                <dt class="text-ink-500">Kỹ thuật viên</dt>
                <dd class="font-medium text-ink-900 text-right">{{ claim.technician.fullName }}</dd>
              </div>
              <div v-if="visit?.status" class="flex items-center justify-between gap-3">
                <dt class="text-ink-500">Lượt kiểm tra</dt>
                <dd class="font-medium text-ink-900 text-right">{{ visitStatusLabels[visit.status] ?? 'Khác' }}</dd>
              </div>
              <div v-if="visit?.scheduledAt" class="flex items-center justify-between gap-3">
                <dt class="text-ink-500">Lịch kiểm tra</dt>
                <dd class="font-num font-medium text-ink-900 text-right">{{ date(visit.scheduledAt) }}</dd>
              </div>
              <div v-if="visit?.checkedInAt" class="flex items-center justify-between gap-3">
                <dt class="text-ink-500">Có mặt lúc</dt>
                <dd class="font-num font-medium text-ink-900 text-right">{{ date(visit.checkedInAt) }}</dd>
              </div>
              <div v-if="visit?.completedAt" class="flex items-center justify-between gap-3">
                <dt class="text-ink-500">Hoàn tất lúc</dt>
                <dd class="font-num font-medium text-ink-900 text-right">{{ date(visit.completedAt) }}</dd>
              </div>
            </dl>
            <p v-if="claim.noShowFlaggedAt" class="mt-3 flex items-start gap-1.5 rounded-lg bg-warning-50 px-3 py-2 text-xs text-warning-800">
              <AlertTriangle :size="14" class="mt-0.5 shrink-0" aria-hidden="true" />
              Ghi nhận không đến lúc {{ date(claim.noShowFlaggedAt) }}.
            </p>
            <p v-if="detail.declined" class="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-700">
              {{ detail.declined.by?.fullName || 'Kỹ thuật viên' }}{{ systemFlagLabels[detail.declined.reasonCode ?? ''] ? '' : ' không nhận yêu cầu' }}: {{ detail.declined.note || reasonLabel(detail.declined.reasonCode) }}.
            </p>
            <div v-if="visitProof?.proofRequired" class="mt-3.5 border-t border-ink-100 pt-3 space-y-2 text-xs" data-testid="warranty-proof-card">
              <div class="font-semibold text-ink-800">Minh chứng hiện trường</div>
              <dl class="space-y-1.5">
                <div v-if="visitProof.enRouteAt" class="flex justify-between gap-2"><dt class="text-ink-500">Di chuyển</dt><dd class="font-num text-ink-900 text-right">{{ date(visitProof.enRouteAt) }}</dd></div>
                <div class="flex justify-between gap-2">
                  <dt class="text-ink-500">Check-in GPS</dt>
                  <dd class="font-num text-ink-900 text-right">
                    <template v-if="visitProof.arrivalVerifiedAt">{{ date(visitProof.arrivalVerifiedAt) }}<template v-if="visitProof.distanceMeters !== null"> (cách {{ Math.round(visitProof.distanceMeters) }} m)</template></template>
                    <template v-else>{{ visitProof.arrivalResult === 'out_of_geofence' ? 'Ngoài bán kính' : visitProof.arrivalResult === 'low_accuracy' ? 'GPS yếu' : 'Chưa check-in' }}</template>
                  </dd>
                </div>
                <div class="flex justify-between gap-2">
                  <dt class="text-ink-500">Khuôn mặt</dt>
                  <dd class="text-ink-900 text-right">
                    <span v-if="visitProof.faceSimilarity != null" class="mr-1.5 font-num font-semibold" data-testid="warranty-face-similarity">{{ visitProof.faceSimilarity }}% khớp</span>
                    <span v-else-if="proofFaceUrls.length" class="mr-1.5 text-ink-500" data-testid="warranty-face-no-match">Chưa so khớp (chụp 1 ảnh)</span>
                    <template v-if="visitProof.faceClearedAt">Đã xác minh ({{ date(visitProof.faceClearedAt) }})</template>
                    <template v-else-if="visitProof.faceStatus === 'pending'">
                      <router-link to="/console/checkin-faces" class="font-medium text-brand-700 hover:underline">Chờ duyệt ›</router-link>
                    </template>
                    <template v-else-if="visitProof.faceStatus === 'rejected'">Bị từ chối</template>
                    <template v-else>Chưa chụp</template>
                  </dd>
                </div>
                <div v-if="visitProof.completeDistanceMeters !== null" class="flex justify-between gap-2"><dt class="text-ink-500">Cách điểm hẹn</dt><dd class="font-num text-ink-900 text-right">{{ Math.round(visitProof.completeDistanceMeters) }} m</dd></div>
              </dl>
              <p v-if="proofEvidenceState === 'loading'" class="text-ink-500" data-testid="warranty-proof-loading">Đang tải ảnh minh chứng…</p>
              <div v-else-if="proofEvidenceState === 'error'" class="flex flex-wrap items-center gap-x-2 rounded-lg bg-danger-50 px-3 py-2 text-danger-800" role="alert" data-testid="warranty-proof-error">
                <span>Chưa tải được ảnh minh chứng.</span>
                <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="retryProofEvidence">Thử lại</button>
              </div>
              <p v-else-if="proofEvidenceState === 'ok' && !proofEvidences.length" class="text-ink-500" data-testid="warranty-proof-empty">Kỹ thuật viên chưa gửi ảnh minh chứng.</p>
              <div v-if="proofFaceUrls.length" class="pt-1" data-testid="warranty-face-photos">
                <div class="mb-1 text-ink-500">Ảnh khuôn mặt check-in ({{ proofFaceUrls.length }})</div>
                <WarrantyPhotoStrip :urls="proofFaceUrls" label="Ảnh khuôn mặt check-in" />
              </div>
              <div v-if="proofBeforeUrls.length" class="pt-1">
                <div class="mb-1 text-ink-500">Ảnh trước kiểm tra ({{ proofBeforeUrls.length }})</div>
                <WarrantyPhotoStrip :urls="proofBeforeUrls" label="Ảnh trước kiểm tra" />
              </div>
              <div v-if="proofAfterUrls.length" class="pt-1">
                <div class="mb-1 text-ink-500">Ảnh sau bảo hành ({{ proofAfterUrls.length }})</div>
                <WarrantyPhotoStrip :urls="proofAfterUrls" label="Ảnh sau bảo hành" />
              </div>
            </div>
          </div>

          <div class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5">
            <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900">
              <ShieldCheck :size="15" class="text-ink-500" aria-hidden="true" />
              <span>Bảo hành của đơn này</span>
            </h2>
            <p v-if="!faultyWarranty.length" class="mb-2.5 text-xs text-ink-600" data-testid="warranty-claimed-part">Chưa xác định: khách chưa biết lỗi ở đâu, kỹ thuật viên kiểm tra rồi báo lại hạng mục bị lỗi.</p>
            <ul v-if="warrantyLines.length" class="space-y-1.5 text-xs" data-testid="warranty-lines">
              <li v-for="line in warrantyLines" :key="line.id" class="flex flex-wrap items-baseline justify-between gap-1.5 rounded-lg px-2.5 py-1.5" :class="line.faulty ? 'border border-brand-200/80 bg-brand-50/60' : 'bg-ink-50/60'">
                <span class="text-ink-900">
                  <span class="text-ink-500">{{ line.type }} · </span>{{ line.name }}
                  <span v-if="line.faulty" class="ml-1 rounded-full bg-brand-100 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">Bị lỗi</span>
                </span>
                <span class="font-num" :class="line.standing.active ? 'text-success-700' : 'text-ink-500'">{{ line.days ? line.days + ' ngày · ' : '' }}{{ line.standing.label }}</span>
              </li>
            </ul>
          </div>

        </div>
      </div>

      <SmPartDeclarationsPanel
        v-if="claim"
        :key="`${claim.order.id}:${sessionKey}`"
        :order-id="claim.order.id"
        :access-token="authStore.token"
        :session-key="sessionKey"
        :can-read="canReadPartEvidence"
      />

      <section v-if="claim.originalPartRecords?.length || claim.partChecks?.length || claim.partSuggestion" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-part-observations">
        <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900"><Package :size="15" class="text-ink-500" aria-hidden="true" />Quan sát linh kiện đã ghi nhận</h2>
        <p v-if="!partObservations.length && !partChecks.length" class="text-sm text-ink-600">Chưa có bản ghi hoặc kiểm tra linh kiện.</p>
        <ul v-if="partObservations.length" class="space-y-2 text-sm">
          <li v-for="part in partObservations" :key="part.id" class="rounded-lg border border-ink-100 p-3">
            <div class="flex flex-wrap justify-between gap-2"><strong class="text-ink-900">{{ part.name }}<span v-if="part.brandModel" class="font-normal text-ink-600"> · {{ part.brandModel }}</span></strong><span class="text-xs text-ink-600">{{ part.status === 'installed' ? 'Đã lắp' : part.status === 'approved' ? 'Đã duyệt' : part.status === 'not_used' ? 'Không sử dụng' : part.status === 'declared' ? 'Đã khai báo' : 'Chưa rõ trạng thái' }}</span></div>
            <p class="mt-1 text-xs text-ink-700">Số lượng {{ part.quantity }} · Mã sê-ri gốc: {{ part.noSerial ? 'Không có' : part.serial || 'Chưa ghi nhận' }}<template v-if="partWarrantyLabel({ source: part.source ?? 'technician_bought', warrantyDays: part.warrantyDays })"> · {{ partWarrantyLabel({ source: part.source ?? 'technician_bought', warrantyDays: part.warrantyDays }) }} (cam kết của thợ, FixHome chỉ bảo hành tiền công)</template></p>
          </li>
        </ul>
        <ul v-if="partChecks.length" class="mt-3 space-y-2 text-sm" aria-label="Quan sát linh kiện tại lượt kiểm tra">
          <li v-for="(check, index) in partChecks" :key="`${check.declarationId}:${index}`" class="rounded-lg bg-ink-50 px-3 py-2">
            <p class="text-xs font-medium text-ink-700">{{ partObservations.find((part) => part.id === check.declarationId)?.name || 'Linh kiện đã kiểm tra' }} · Quan sát tại lượt kiểm tra</p>
            <p class="mt-1 text-xs text-ink-700">Niêm phong {{ partSealLabels[check.sealStatus] ?? 'Chưa rõ' }} · Mã quan sát: {{ check.observedSerial || 'Chưa ghi nhận' }} · Đối chiếu sê-ri: {{ check.serialMatches === true ? 'Khớp' : check.serialMatches === false ? 'Không khớp' : 'Chưa xác định' }}</p>
          </li>
        </ul>
        <p v-if="claim.partSuggestion" class="mt-3 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800" role="note">Gợi ý cần xem xét: Backend ghi nhận dữ liệu niêm phong hoặc sê-ri có điểm cần đối chiếu; đây không phải kết luận trách nhiệm.</p>
      </section>

      <section v-if="claim.detailLoaded" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5" data-testid="warranty-recorded-visits">
        <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900"><Wrench :size="15" class="text-ink-500" aria-hidden="true" />Lượt kiểm tra đã ghi nhận</h2>
        <p v-if="!recordedVisits.length" class="text-sm text-ink-600">Chưa có lượt kiểm tra được ghi nhận.</p>
        <ol v-else class="space-y-3">
          <li v-for="(record, index) in recordedVisits" :key="record.id" class="rounded-lg border border-ink-100 p-3 text-sm">
            <div class="flex flex-wrap justify-between gap-2"><strong class="text-ink-900">Lượt {{ index + 1 }} · {{ record.technician?.fullName || 'Chưa ghi nhận kỹ thuật viên' }}</strong><span class="text-ink-600">{{ visitStatusLabels[record.status] ?? 'Khác' }}</span></div>
            <p class="mt-1 text-xs text-ink-600">Lịch: {{ date(record.scheduledAt) }} · Có mặt: {{ date(record.checkedInAt) }} · Hoàn tất: {{ date(record.completedAt) }}</p>
            <p v-if="record.proposedResult" class="mt-1 text-xs text-ink-700">Kết quả đề xuất: {{ resultLabel(record.proposedResult) }}<span v-if="record.notCoveredReasonCode"> · {{ reasonLabel(record.notCoveredReasonCode) }}</span></p>
            <p v-if="record.findings" class="mt-1 whitespace-pre-line text-sm text-ink-800">{{ record.findings }}</p>
            <p v-if="record.faultyInvoiceItemIds?.length" class="mt-1 text-xs text-ink-600">Mã hạng mục được báo lỗi: {{ record.faultyInvoiceItemIds.join(', ') }}</p>
            <p v-if="!record.findings && !record.proposedResult && !record.faultyInvoiceItemIds?.length" class="mt-1 text-xs text-ink-500">Chưa có ghi chú, kết quả hoặc hạng mục lỗi được lưu.</p>
          </li>
        </ol>
      </section>

      <div v-show="activeTab === 'history'" class="rounded-xl border border-ink-100 bg-white p-4 shadow-xs sm:p-5">
        <h2 class="mb-4 flex items-center gap-2 text-sm font-semibold text-ink-900">
          <Layers :size="15" class="text-ink-500" aria-hidden="true" />
          <span>Lịch sử xử lý</span>
        </h2>
        <FhTimeline :steps="historySteps" />
      </div>
    </template>

    <SmWarrantyMoneyBlock
      v-if="claim"
      class="mt-4"
      :order-id="claim.order.id"
      :claim-id="claim.id"
      :refresh-key="[claim.status, claim.refundAmount ?? '', claim.handoverCount ?? 0, claim.technicianDebit ?? ''].join('|')"
      :access-token="authStore.token"
      :session-key="sessionKey"
      :can-read="canRead && authStore.hasPermission('order:read_related') && authStore.hasPermission('invoice:read_related')"
    />

    <WarrantyDecisionModal
      v-if="claim"
      :claim="modalMode ? claim : null"
      :mode="modalMode"
      :read-scope="{ accessToken: authStore.token, sessionKey, canRead, active: canDecide && canRead && !!modalMode && !!claim }"
      @close="modalMode = null"
      @done="onDone"
      @unsure="void load()"
    />
  </div>
</template>
