<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import WarrantyPhotoStrip from './WarrantyPhotoStrip.vue';
import { consoleField, consoleTextarea } from './console-ui';
import { warrantyManagerApi, type StaffWarrantyClaim, type WarrantyEvidenceItem } from '../../api/warranty-claims.api';
import { getHttpStatus } from '../../api/client';
import { apiErrorCode } from '../../utils/api-error-code';
import { formatSupportDate, getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import {
  inspectionResultLabels,
  selectableInspectionLabels,
  notCoveredReasonLabels,
  type InspectionResult,
  declineReasonLabels,
  carriedDecline,
  declineReviewCopy,
  type DeclineReason,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

export type WarrantyDecisionMode = 'approve' | 'reject' | 'close' | 'review' | 'assign';

const props = defineProps<{
  claim: StaffWarrantyClaim | null;
  mode: WarrantyDecisionMode | null;
  readScope?: { accessToken: string | null; sessionKey: string; canRead: boolean; active: boolean };
}>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', claim: StaffWarrantyClaim): void; (e: 'unsure'): void }>();
let evidenceController: AbortController | null = null;
let mutationController: AbortController | null = null;
let modalGeneration = 0;
/** Whose reason a review judges; the queue row does not say, only the claim's page does. */
const declinedBy = computed(() => (props.claim as { detail?: { declined?: { by: { id: string; fullName: string } | null } | null } } | null)?.detail?.declined?.by ?? null);
const carried = computed(() => (props.claim ? carriedDecline(props.claim) : null));
// The person is part of the scope: a note written about one technician is never sent for another.
const effectiveScopeKey = computed(() => `${props.mode === 'review' ? declinedBy.value?.id ?? '' : ''}:${open.value ? props.claim?.id ?? '' : ''}:${props.mode ?? ''}:${props.readScope?.sessionKey ?? ''}:${props.readScope?.accessToken ?? ''}:${props.readScope?.active === true}`);

const MIN_NOTE = 10;

const result = ref<InspectionResult>('covered_workmanship');
const reasonCode = ref<NotCoveredReason>('other_component');
const customerNote = ref('');
const outcome = ref<'resolved' | 'rejected' | 'unfixed'>('resolved');
const closeNote = ref('');
const refundAmount = ref('');
const overrideReason = ref('');
const reviewValid = ref(true);
const reviewNote = ref('');
const technicians = ref<{ id: string; fullName: string; averageRating?: number | null; openClaims?: number }[]>([]);
const techLabel = (tech: { fullName: string; averageRating?: number | null; openClaims?: number }) => [
  tech.fullName,
  typeof tech.averageRating === 'number' ? `${tech.averageRating.toFixed(1)}★` : null,
  typeof tech.openClaims === 'number' ? `${tech.openClaims} bảo hành đang xử lý` : null,
].filter(Boolean).join(' · ');
const panel = ref<HTMLElement | null>(null);
const technicianId = ref('');
const loadingTechnicians = ref(false);
// FINAL F04: the technicians who can take the claim, searched by name and paged on the server.
const TECH_PAGE = 50;
const techSearch = ref('');
const techOffset = ref(0);
const techTotal = ref(0);
let techController: AbortController | null = null;
let techRun = 0;
let techSearchTimer: ReturnType<typeof setTimeout> | null = null;
// The warranty lines the claim covers: what the technician named, which the manager can change.
const coveredIds = ref<string[]>([]);
const initialCoveredIds = ref<string[]>([]);
// The manager normally just approves what the technician proposed; changing it is the exception.
const changing = ref(false);
const submitting = ref(false);
const error = ref('');
const proofEvidences = ref<WarrantyEvidenceItem[]>([]);
// F04: "no photo sent" and "photos did not load" are told apart; a failed read can be tried again.
const proofEvidenceState = ref<'idle' | 'loading' | 'ok' | 'error'>('idle');
const modalProof = computed(() => props.claim?.visit?.proof ?? null);
const modalBeforePhotos = computed(() => proofEvidences.value.filter((e) => e.type === 'before').map((e) => e.url));
const modalAfterPhotos = computed(() => proofEvidences.value.filter((e) => e.type === 'after').map((e) => e.url));

const open = computed(() => !!props.claim && !!props.mode);
const proposal = computed(() => props.claim?.visit?.proposedResult ?? null);
const notCovered = computed(() => result.value === 'not_covered');
// A manager can only approve a part fault as proposed: the faulty parts are named by the technician (mobile), not picked here.
const decisionLabels = computed<Partial<Record<InspectionResult, string>>>(() => (proposal.value === 'covered_part'
  ? { covered_workmanship: inspectionResultLabels.covered_workmanship, covered_part: inspectionResultLabels.covered_part, not_covered: inspectionResultLabels.not_covered }
  : selectableInspectionLabels));
const overriding = computed(() => !!proposal.value && result.value !== proposal.value);
const eligibleLines = computed(() => (props.claim?.order.warrantyLines ?? []).filter((line) => line.eligible));
const showCoveredLines = computed(() => props.mode === 'approve' && !notCovered.value && eligibleLines.value.length > 0);
const coveredChanged = computed(() => {
  const now = [...coveredIds.value].sort().join(',');
  return now !== [...initialCoveredIds.value].sort().join(',');
});
// A manager who changes the result starts that result's lines again (workmanship: the labor lines; part: none until picked).
watch(result, (value) => {
  if (!open.value || value === proposal.value) {
    coveredIds.value = [...initialCoveredIds.value];
    return;
  }
  coveredIds.value = value === 'covered_workmanship' ? eligibleLines.value.filter((line) => line.kind === 'labor').map((line) => line.id) : [];
});
const unfixed = computed(() => outcome.value === 'unfixed');
// A claim concluded "not covered" can only be closed as rejected (the backend enforces it too). The queue row has no decision block, so this only shows on the detail page.
const finalNotCovered = computed(
  () => (props.claim as { detail?: { decision?: { finalResult?: string | null } } } | null)?.detail?.decision?.finalResult === 'not_covered',
);
const customerAgreed = computed(
  () => props.claim?.status === 'awaiting_customer' && props.claim.customerResponse === 'agreed',
);
/** A technician's refusal is never titled "không phản hồi": same reason source as the queue (SM UAT L05). */
const reviewCopy = computed(() => (props.claim ? declineReviewCopy(props.claim) : null));
const title = computed(
  () =>
    ({
      approve: 'Duyệt kết luận kiểm tra',
      reject: 'Từ chối yêu cầu bảo hành',
      close: 'Đóng yêu cầu bảo hành',
      assign: 'Giao lại cho kỹ thuật viên khác',
      review: reviewCopy.value?.title ?? '',
    })[props.mode ?? 'approve'],
);

function clearDrafts() {
  result.value = 'covered_workmanship';
  reasonCode.value = 'other_component';
  customerNote.value = '';
  outcome.value = 'resolved';
  closeNote.value = '';
  refundAmount.value = '';
  overrideReason.value = '';
  reviewValid.value = true;
  reviewNote.value = '';
  technicianId.value = '';
  technicians.value = [];
  techSearch.value = '';
  techOffset.value = 0;
  techTotal.value = 0;
  coveredIds.value = [];
  initialCoveredIds.value = [];
  changing.value = false;
  submitting.value = false;
  error.value = '';
  proofEvidences.value = [];
  proofEvidenceState.value = 'idle';
}

watch(effectiveScopeKey, () => {
  const generation = ++modalGeneration;
  evidenceController?.abort();
  evidenceController = null;
  techController?.abort();
  techController = null;
  techRun++;
  if (techSearchTimer) { clearTimeout(techSearchTimer); techSearchTimer = null; }
  mutationController?.abort();
  mutationController = null;
  clearDrafts();
  if (open.value) void nextTick(() => panel.value?.focus());
  if (!open.value || !props.claim || !props.readScope?.active) return;
  if (props.mode === 'assign') loadTechnicians(generation);
  initialCoveredIds.value = (props.claim.coveredCoverages ?? []).map((line) => line.id);
  coveredIds.value = [...initialCoveredIds.value];
  outcome.value = !finalNotCovered.value && (props.claim.awaitingPrompt === 'completion' || props.claim.status === 'in_progress') ? 'resolved' : 'rejected';
  result.value = proposal.value ?? 'covered_workmanship';
  reasonCode.value = (props.claim.visit?.notCoveredReasonCode as NotCoveredReason) || 'other_component';
  loadEvidence(generation);
}, { immediate: true, flush: 'sync' });

function loadEvidence(generation: number) {
  if (!props.claim?.visit?.proof?.proofRequired || typeof warrantyManagerApi.listEvidence !== 'function'
    || !props.readScope?.canRead || !props.readScope.accessToken) return;
  const id = props.claim.id;
  const token = props.readScope.accessToken;
  const session = props.readScope.sessionKey;
  evidenceController?.abort();
  const controller = new AbortController();
  evidenceController = controller;
  proofEvidenceState.value = 'loading';
  warrantyManagerApi.listEvidence(id, { accessToken: token, signal: controller.signal }).then((rows) => {
    if (!controller.signal.aborted && generation === modalGeneration && props.readScope?.active && props.readScope.sessionKey === session && props.claim?.id === id && open.value) {
      proofEvidences.value = rows;
      proofEvidenceState.value = 'ok';
    }
  }).catch((reason) => {
    if (controller.signal.aborted || generation !== modalGeneration || props.claim?.id !== id || props.readScope?.sessionKey !== session) return;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) emit('close');
    else proofEvidenceState.value = 'error';
  });
}

const retryEvidence = () => loadEvidence(modalGeneration);

function loadTechnicians(generation = modalGeneration) {
  techController?.abort();
  techController = null;
  if (!props.claim || !props.readScope?.canRead || !props.readScope.accessToken) return;
  const id = props.claim.id;
  const own = ++techRun;
  const controller = new AbortController();
  techController = controller;
  loadingTechnicians.value = true;
  warrantyManagerApi.eligibleTechnicians(
    id,
    { accessToken: props.readScope.accessToken, signal: controller.signal },
    { search: techSearch.value, limit: TECH_PAGE, offset: techOffset.value },
  ).then((page) => {
    if (own !== techRun || generation !== modalGeneration || props.claim?.id !== id || !open.value) return;
    technicians.value = page.items;
    techTotal.value = page.total;
    if (!page.items.some((tech) => tech.id === technicianId.value)) technicianId.value = '';
  }).catch(() => {
    if (own === techRun && generation === modalGeneration && !controller.signal.aborted) error.value = 'Chưa tải được danh sách kỹ thuật viên. Vui lòng thử lại.';
  }).finally(() => {
    if (own === techRun && generation === modalGeneration) loadingTechnicians.value = false;
  });
}

function searchTechnicians() {
  if (techSearchTimer) clearTimeout(techSearchTimer);
  techSearchTimer = setTimeout(() => {
    techSearchTimer = null;
    techOffset.value = 0;
    loadTechnicians();
  }, 300);
}

function pageTechnicians(delta: number) {
  techOffset.value = Math.max(0, techOffset.value + delta * TECH_PAGE);
  loadTechnicians();
}

const techRange = computed(() => (techTotal.value
  ? `${techOffset.value + 1}–${Math.min(techOffset.value + technicians.value.length, techTotal.value)} / ${techTotal.value}`
  : ''));

onUnmounted(() => { modalGeneration++; evidenceController?.abort(); techController?.abort(); if (techSearchTimer) clearTimeout(techSearchTimer); mutationController?.abort(); clearDrafts(); });

function close() {
  if (!submitting.value) emit('close');
}

function validate(mode: WarrantyDecisionMode): string {
  if (mode === 'approve' && notCovered.value && customerNote.value.trim().length < MIN_NOTE) {
    return `Vui lòng nhập nội dung giải thích cho khách hàng (ít nhất ${MIN_NOTE} ký tự).`;
  }
  if (mode === 'reject' && customerNote.value.trim().length < MIN_NOTE) {
    return `Vui lòng nhập nội dung giải thích cho khách hàng (ít nhất ${MIN_NOTE} ký tự).`;
  }
  if (mode === 'approve' && showCoveredLines.value) {
    if (!coveredIds.value.length) return 'Chọn ít nhất một hạng mục được bảo hành.';
  }
  if (mode === 'approve' && overriding.value && overrideReason.value.trim().length < MIN_NOTE) {
    return `Vui lòng ghi lý do đổi kết luận của kỹ thuật viên (ít nhất ${MIN_NOTE} ký tự).`;
  }
  if (mode === 'close' && (unfixed.value || !customerAgreed.value) && closeNote.value.trim().length < MIN_NOTE) {
    return `Vui lòng nhập ghi chú đóng yêu cầu (ít nhất ${MIN_NOTE} ký tự).`;
  }
  if (mode === 'close' && unfixed.value && refundAmount.value.trim() && !/^[1-9]\d*$/.test(refundAmount.value.trim())) {
    return 'Số tiền hoàn phải là số nguyên VND lớn hơn 0.';
  }
  const preview = props.claim?.refundPreview;
  if (mode === 'close' && unfixed.value && preview && refundAmount.value.trim() && Number(refundAmount.value.trim()) > preview.maxRefund) {
    return `Số tiền hoàn tối đa là ${preview.maxRefund.toLocaleString('vi-VN')} ₫.`;
  }
  if (mode === 'assign' && !technicianId.value) return 'Chọn kỹ thuật viên nhận yêu cầu.';
  if (mode === 'review' && reviewNote.value.trim().length < MIN_NOTE) {
    return `Vui lòng ghi nhận xét của bạn (ít nhất ${MIN_NOTE} ký tự).`;
  }
  return '';
}

async function run(claim: StaffWarrantyClaim, mode: WarrantyDecisionMode, scope: { accessToken: string; signal: AbortSignal }): Promise<StaffWarrantyClaim> {
  if (mode === 'approve') {
    return warrantyManagerApi.approve(claim.id, {
      ...(result.value !== proposal.value ? { result: result.value } : {}),
      ...(notCovered.value ? { reasonCode: reasonCode.value } : {}),
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      ...(overriding.value ? { overrideReason: overrideReason.value.trim() } : {}),
      ...(showCoveredLines.value && (coveredChanged.value || overriding.value) ? { coveredCoverageIds: coveredIds.value } : {}),
    }, scope);
  }
  if (mode === 'assign') {
    return warrantyManagerApi.assign(claim.id, { technicianId: technicianId.value }, scope);
  }
  if (mode === 'review') {
    return warrantyManagerApi.reviewDecline(claim.id, {
      valid: reviewValid.value,
      note: reviewNote.value.trim(),
      ...(declinedBy.value ? { technicianId: declinedBy.value.id } : {}),
    }, scope);
  }
  if (mode === 'reject') {
    return warrantyManagerApi.reject(claim.id, { reasonCode: reasonCode.value, customerNote: customerNote.value.trim() }, scope);
  }
  return warrantyManagerApi.close(claim.id, {
    outcome: outcome.value,
    ...(closeNote.value.trim() ? { note: closeNote.value.trim() } : {}),
    ...(unfixed.value && refundAmount.value.trim() ? { refundAmount: Number(refundAmount.value.trim()) } : {}),
  }, scope);
}

async function submit() {
  if (!props.claim || !props.mode || submitting.value || !props.readScope?.active || !props.readScope.accessToken) return;
  const invalid = validate(props.mode);
  if (invalid) {
    error.value = invalid;
    return;
  }
  submitting.value = true;
  error.value = '';
  const claimId = props.claim.id;
  const mode = props.mode;
  const scopeKey = effectiveScopeKey.value;
  const generation = modalGeneration;
  const controller = new AbortController();
  mutationController?.abort();
  mutationController = controller;
  const scope = { accessToken: props.readScope.accessToken, signal: controller.signal };
  try {
    const updated = await run(props.claim, mode, scope);
    if (controller.signal.aborted || generation !== modalGeneration || scopeKey !== effectiveScopeKey.value || props.claim?.id !== claimId) return;
    emit('done', updated);
  } catch (reason) {
    if (controller.signal.aborted || generation !== modalGeneration || scopeKey !== effectiveScopeKey.value || props.claim?.id !== claimId) return;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      emit('close');
      return;
    }
    // A timeout or a 5xx may still have changed the claim: have the page read it again so the screen shows the truth.
    const status = getHttpStatus(reason);
    if (status === undefined || status === null || status >= 500) emit('unsure');
    error.value = getSupportErrorMessage(
      reason,
      'Chưa xác nhận được kết quả. Vui lòng tải lại danh sách trước khi thực hiện lại.',
    );
    // F04: the chosen technician no longer qualifies: keep the form open and read the list again to pick another.
    const code = apiErrorCode(reason);
    if (mode === 'assign' && (code === 'TECHNICIAN_NOT_ELIGIBLE' || code === 'TECHNICIAN_COOPERATION_EXITED')) {
      technicianId.value = '';
      loadTechnicians();
    }
  } finally {
    if (generation === modalGeneration) submitting.value = false;
  }
}
</script>

<template>
  <Transition name="fh-modal">
    <div
      v-if="open && claim && mode"
      class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4"
      @click.self="close"
      @keydown.esc="close"
    >
      <div
        ref="panel"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="warranty-decision-title"
        class="fh-modal-panel bg-white rounded-[var(--radius-lg)] border border-ink-200/90 max-w-lg w-full flex flex-col max-h-[90dvh] overflow-hidden shadow-(--shadow-e3)"
      >
        <div class="flex items-center justify-between border-b border-ink-100 bg-ink-50/70 px-6 py-4 shrink-0">
          <h3 id="warranty-decision-title" class="text-base font-bold text-ink-900">{{ title }}</h3>
          <button type="button" class="rounded-[var(--radius-sm)] p-1 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 cursor-pointer" aria-label="Đóng" @click="close">
            <X :size="18" />
          </button>
        </div>

        <div class="flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
          <div class="p-3 rounded-[var(--radius-sm)] border border-ink-100 bg-ink-50/80 text-xs space-y-1">
            <p>
              Đơn <span class="font-num font-bold text-brand-700">{{ claim.order.code }}</span> ·
              {{ claim.order.serviceName || 'Bảo hành dịch vụ' }} · Khách hàng: {{ claim.order.customerName }}
            </p>
            <p class="whitespace-pre-line text-ink-700">{{ claim.description }}</p>
            <p v-if="claim.submittedAfterExpiry" class="text-warning-700">Yêu cầu được gửi sau khi hạng mục hết hạn bảo hành.</p>
          </div>

          <template v-if="mode === 'approve'">
            <div v-if="claim.visit" class="p-3 rounded-[var(--radius-sm)] border border-ink-200/90 bg-ink-50/40 text-xs space-y-1.5">
              <p class="font-semibold text-ink-800">Đề xuất của kỹ thuật viên</p>
              <p>{{ proposal ? inspectionResultLabels[proposal] : '—' }}</p>
              <p v-if="claim.visit.faultyPartIds?.length" data-testid="faulty-part-count">Linh kiện lỗi do thợ chọn: {{ claim.visit.faultyPartIds.length }}</p>
              <p v-if="claim.visit.notCoveredReasonCode">
                Lý do: {{ notCoveredReasonLabels[claim.visit.notCoveredReasonCode as NotCoveredReason] || 'Khác' }}
              </p>
              <p class="whitespace-pre-line text-ink-700">{{ claim.visit.findings }}</p>
              <WarrantyPhotoStrip :urls="claim.visit.evidenceRefs" label="Bằng chứng của kỹ thuật viên" />
              <div v-if="modalProof?.proofRequired" class="pt-2 border-t border-ink-200/70 space-y-1.5" data-testid="modal-warranty-proof">
                <p class="font-semibold text-ink-800">Minh chứng hiện trường</p>
                <p class="text-ink-600">
                  <template v-if="modalProof.arrivalVerifiedAt">Check-in GPS lúc {{ formatSupportDate(modalProof.arrivalVerifiedAt) }}<template v-if="modalProof.distanceMeters !== null"> (cách {{ Math.round(modalProof.distanceMeters) }} m)</template></template>
                  <template v-else>Chưa xác nhận GPS</template>
                  · Khuôn mặt: {{ modalProof.faceClearedAt ? 'Đã xác minh' : modalProof.faceStatus === 'pending' ? 'Chờ duyệt' : 'Chưa xong' }}
                </p>
                <p v-if="proofEvidenceState === 'loading'" class="text-ink-500" data-testid="modal-proof-loading">Đang tải ảnh minh chứng…</p>
                <div v-else-if="proofEvidenceState === 'error'" class="flex flex-wrap items-center gap-x-2 text-danger-800" role="alert" data-testid="modal-proof-error">
                  <span>Chưa tải được ảnh minh chứng.</span>
                  <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="retryEvidence">Thử lại</button>
                </div>
                <template v-else-if="proofEvidenceState === 'ok'">
                  <div class="space-y-1">
                    <span class="text-[11px] font-medium text-ink-500">Ảnh trước kiểm tra</span>
                    <WarrantyPhotoStrip :urls="modalBeforePhotos" label="Ảnh hiện trường trước kiểm tra" empty-text="Chưa có ảnh trước kiểm tra." />
                  </div>
                  <div class="space-y-1">
                    <span class="text-[11px] font-medium text-ink-500">Ảnh sau bảo hành</span>
                    <WarrantyPhotoStrip :urls="modalAfterPhotos" label="Ảnh sau bảo hành" empty-text="Chưa có ảnh sau bảo hành." />
                  </div>
                </template>
              </div>
            </div>
            <div v-if="!changing" class="flex items-center justify-between gap-3 p-3 rounded-[var(--radius-sm)] border border-ink-200 text-xs">
              <span class="text-ink-700">Kết luận cuối cùng: <strong class="text-ink-900">{{ inspectionResultLabels[result] }}</strong></span>
              <button type="button" class="shrink-0 font-medium text-brand-700 transition-colors hover:text-brand-800 hover:underline cursor-pointer" @click="changing = true">Đổi kết luận</button>
            </div>
            <fieldset v-if="changing" class="space-y-1.5">
              <legend class="text-xs font-medium text-ink-700 mb-1">Kết luận cuối cùng</legend>
              <label
                v-for="(label, value) in decisionLabels"
                :key="value"
                class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer"
                :class="result === value ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'"
              >
                <input v-model="result" type="radio" name="warranty-final" :value="value" class="accent-brand-600" />
                {{ label }}
                <span v-if="value === proposal" class="ml-auto text-ink-500">Đề xuất</span>
              </label>
            </fieldset>
            <div v-if="overriding" class="space-y-1.5">
              <label for="warranty-override-reason" class="text-xs font-medium text-warning-700">Lý do đổi kết luận của kỹ thuật viên</label>
              <textarea
                id="warranty-override-reason"
                v-model="overrideReason"
                rows="2"
                maxlength="2000"
                :class="consoleTextarea"
              ></textarea>
            </div>
            <fieldset v-if="showCoveredLines" class="space-y-1.5" data-testid="approve-covered-lines">
              <legend class="text-xs font-medium text-ink-700 mb-1">Hạng mục được bảo hành (FixHome chỉ bảo hành tiền công)</legend>
              <label
                v-for="line in eligibleLines"
                :key="line.id"
                class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs cursor-pointer"
                :class="coveredIds.includes(line.id) ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white'"
              >
                <input v-model="coveredIds" type="checkbox" :value="line.id" class="accent-brand-600" />
                <span class="min-w-0 flex-1"><span class="mr-1 text-ink-500">{{ line.kind === 'part' ? 'Linh kiện' : 'Công sửa' }} ·</span>{{ line.name }}</span>
                <span v-if="initialCoveredIds.includes(line.id)" class="text-ink-500">Thợ chọn</span>
              </label>
            </fieldset>
            <div v-if="notCovered" class="space-y-1.5">
              <label for="warranty-final-reason" class="text-xs font-medium text-ink-700">Lý do không bảo hành</label>
              <select
                id="warranty-final-reason"
                v-model="reasonCode"
                :class="[consoleField, 'w-full']"
              >
                <option v-for="(label, value) in notCoveredReasonLabels" :key="value" :value="value">{{ label }}</option>
              </select>
            </div>
            <div class="space-y-1.5">
              <label for="warranty-customer-note" class="text-xs font-medium text-ink-700">
                Nội dung gửi khách hàng {{ notCovered ? '' : '(không bắt buộc)' }}
              </label>
              <textarea
                id="warranty-customer-note"
                v-model="customerNote"
                rows="4"
                maxlength="2000"
                :class="consoleTextarea"
              ></textarea>
            </div>
          </template>

          <template v-else-if="mode === 'reject'">
            <div class="space-y-1.5">
              <label for="warranty-reject-reason" class="text-xs font-medium text-ink-700">Lý do từ chối</label>
              <select
                id="warranty-reject-reason"
                v-model="reasonCode"
                :class="[consoleField, 'w-full']"
              >
                <option v-for="(label, value) in notCoveredReasonLabels" :key="value" :value="value">{{ label }}</option>
              </select>
            </div>
            <div class="space-y-1.5">
              <label for="warranty-reject-note" class="text-xs font-medium text-ink-700">Nội dung gửi khách hàng</label>
              <textarea
                id="warranty-reject-note"
                v-model="customerNote"
                rows="4"
                maxlength="2000"
                :class="consoleTextarea"
              ></textarea>
            </div>
          </template>

          <template v-else-if="mode === 'assign'">
            <p v-if="claim.technicianLocked" class="text-xs text-warning-700">Tài khoản kỹ thuật viên đang giữ yêu cầu đã bị khóa, nên không bị thu lại tiền công.</p>
            <div class="space-y-1.5">
              <label for="warranty-assign-search" class="text-xs font-medium text-ink-700">Tìm kỹ thuật viên theo tên</label>
              <input
                id="warranty-assign-search"
                v-model="techSearch"
                type="search"
                maxlength="100"
                autocomplete="off"
                :class="[consoleField, 'w-full']"
                data-testid="warranty-assign-search"
                @input="searchTechnicians"
              />
              <label for="warranty-assign-tech" class="text-xs font-medium text-ink-700">Kỹ thuật viên nhận yêu cầu</label>
              <select id="warranty-assign-tech" v-model="technicianId" :class="[consoleField, 'w-full']" :disabled="loadingTechnicians">
                <option value="" disabled>{{ loadingTechnicians ? 'Đang tải…' : technicians.length ? 'Chọn kỹ thuật viên' : techSearch.trim() ? 'Không có kỹ thuật viên khớp tên này' : 'Chưa có kỹ thuật viên phù hợp' }}</option>
                <option v-for="tech in technicians" :key="tech.id" :value="tech.id">{{ techLabel(tech) }}</option>
              </select>
              <div v-if="techTotal > technicians.length || techOffset > 0" class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600" data-testid="warranty-assign-pager">
                <span class="font-num">{{ techRange }}</span>
                <span class="flex gap-2">
                  <button type="button" class="min-h-11 cursor-pointer px-2 font-medium text-brand-700 hover:underline disabled:cursor-not-allowed disabled:text-ink-400 disabled:no-underline" :disabled="loadingTechnicians || techOffset === 0" @click="pageTechnicians(-1)">Trang trước</button>
                  <button type="button" class="min-h-11 cursor-pointer px-2 font-medium text-brand-700 hover:underline disabled:cursor-not-allowed disabled:text-ink-400 disabled:no-underline" :disabled="loadingTechnicians || techOffset + technicians.length >= techTotal" @click="pageTechnicians(1)">Trang sau</button>
                </span>
              </div>
              <p class="text-xs text-ink-500">
                Chỉ hiện kỹ thuật viên đã xác minh, đang nhận việc, có kỹ năng của dịch vụ và đủ số dư ví tối thiểu. Khách sẽ chọn lại buổi hẹn theo lịch của kỹ thuật viên mới.
              </p>
              <p class="text-xs text-ink-500">
                Giao lại là ngoại lệ (thợ không nhận, báo không đến được, báo không khắc phục được hoặc bị khóa); thợ làm đơn nào mặc định bảo hành đơn đó. FixHome ứng công và linh kiện thay thế (theo giá thật có hóa đơn) cho kỹ thuật viên mới. Tiền công (có trần) bị trừ ngay từ ví kỹ thuật viên gốc, có thể âm, và được hoàn lại nếu bạn xét lý do chính đáng; FixHome chịu phần thiếu. Nếu kết luận không thuộc bảo hành, kỹ thuật viên mới nhận phí đi lại cố định, khách không phải trả.
              </p>
            </div>
          </template>

          <template v-else-if="mode === 'review'">
            <p v-if="carried" class="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-700">
              <span class="font-semibold">Lý do của {{ carried.name }}<template v-if="carried.former"> (kỹ thuật viên trước)</template></span>.
              Kết quả chỉ áp dụng cho {{ carried.name }}, yêu cầu bảo hành giữ nguyên.
            </p>
            <p v-if="claim.declineReasonCode && !['no_response', 'no_show'].includes(claim.declineReasonCode)" class="text-xs text-ink-700">
              Kỹ thuật viên báo không đến được: <span class="font-semibold">{{ declineReasonLabels[claim.declineReasonCode as DeclineReason] ?? claim.declineReasonCode }}</span><template v-if="claim.declineNote"> · {{ claim.declineNote }}</template>
            </p>
            <WarrantyPhotoStrip :urls="claim.declineEvidenceRefs" label="Bằng chứng của kỹ thuật viên" />
            <p v-if="reviewCopy?.kind !== 'declined'" class="text-xs text-ink-700">
              {{ reviewCopy?.kind === 'no_show' ? 'Kỹ thuật viên đã nhận nhưng chưa xác nhận đã đến đúng hạn.' : 'Kỹ thuật viên không phản hồi yêu cầu đúng hạn.' }}
            </p>
            <p v-else-if="!claim.declineReasonCode" class="text-xs text-ink-700">
              Kỹ thuật viên từ chối yêu cầu.
            </p>
            <fieldset class="space-y-1.5">
              <label class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="reviewValid ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="reviewValid" type="radio" name="warranty-review" :value="true" class="accent-brand-600" /> {{ carried ? 'Hợp lệ, không trừ điểm; hoàn lại tiền công đã trừ khi giao lại (nếu có)' : 'Hợp lệ, không trừ điểm; khách chọn lại buổi hẹn với kỹ thuật viên này' }}
              </label>
              <label class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="!reviewValid ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="reviewValid" type="radio" name="warranty-review" :value="false" class="accent-brand-600" /> Không chính đáng, trừ điểm uy tín và tạm ngưng nhận đơn mới theo cấu hình (bảo hành vẫn nhận bình thường){{ carried ? '' : '; sau đó có thể giao lại' }}
              </label>
            </fieldset>
            <div class="space-y-1.5">
              <label for="warranty-review-note" class="text-xs font-medium text-ink-700">Nhận xét</label>
              <textarea
                id="warranty-review-note"
                v-model="reviewNote"
                rows="3"
                maxlength="2000"
                :class="consoleTextarea"
              ></textarea>
            </div>
          </template>

          <template v-else>
            <fieldset class="space-y-1.5">
              <legend class="text-xs font-medium text-ink-700 mb-1">Kết quả đóng</legend>
              <label v-if="!finalNotCovered" class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="outcome === 'resolved' ?'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="outcome" type="radio" name="warranty-outcome" value="resolved" class="accent-brand-600" /> Đã hoàn tất bảo hành
              </label>
              <label class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="outcome === 'rejected' ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="outcome" type="radio" name="warranty-outcome" value="rejected" class="accent-brand-600" /> Không được bảo hành
              </label>
              <label v-if="!finalNotCovered && (claim.handoverCount ?? 0) >= 1" class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="outcome === 'unfixed' ?'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="outcome" type="radio" name="warranty-outcome" value="unfixed" class="accent-brand-600" /> Không khắc phục được: hoàn tiền cho khách
              </label>
              <p v-else-if="!finalNotCovered" class="text-xs text-ink-500" data-testid="unfixed-needs-handover">Chỉ hoàn tiền khi kỹ thuật viên thứ hai cũng không khắc phục được. Hãy giao yêu cầu cho kỹ thuật viên khác trước.</p>
            </fieldset>
            <div v-if="unfixed" class="space-y-1.5">
              <label for="warranty-refund" class="text-xs font-medium text-ink-700">Số tiền hoàn vào ví khách (₫, để trống = toàn bộ số khách đã thanh toán, gồm cả linh kiện)</label>
              <input
                id="warranty-refund"
                v-model="refundAmount"
                inputmode="numeric"
                :class="[consoleField, 'w-full font-num']"
              />
              <ul v-if="claim.refundPreview" class="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-700" data-testid="refund-preview">
                <li>Khách đã trả: <strong class="font-num">{{ claim.refundPreview.paid.toLocaleString('vi-VN') }} ₫</strong>, đã hoàn: <strong class="font-num">{{ claim.refundPreview.refunded.toLocaleString('vi-VN') }} ₫</strong></li>
                <li>Hoàn tối đa: <strong class="font-num">{{ claim.refundPreview.maxRefund.toLocaleString('vi-VN') }} ₫</strong></li>
                <li>Nếu hoàn tối đa: thợ làm đơn gốc bị trừ <strong class="font-num">{{ claim.refundPreview.technicianDebitIfAll.toLocaleString('vi-VN') }} ₫</strong>, FixHome chịu <strong class="font-num">{{ Math.max(0, claim.refundPreview.maxRefund - claim.refundPreview.technicianDebitIfAll).toLocaleString('vi-VN') }} ₫</strong></li>
              </ul>
              <p class="text-xs text-ink-500">Khách được hoàn toàn bộ số đã trả. Thợ làm đơn gốc chỉ bị trừ phần tiền thực nhận của đơn (sau hoa hồng và phí vận hành), FixHome chịu phần còn lại. Kỹ thuật viên nhận bảo hành bị trừ điểm uy tín.</p>
            </div>
            <p v-if="claim.status === 'disputed'" class="text-xs text-warning-700">
              Yêu cầu bị khách phản đối: quản lý dịch vụ đã duyệt lần đầu không thể tự đóng, cần một quản lý dịch vụ khác xem xét.
            </p>
            <div class="space-y-1.5">
              <label for="warranty-close-note" class="text-xs font-medium text-ink-700">
                Ghi chú {{ customerAgreed && !unfixed ? '(không bắt buộc vì khách hàng đã đồng ý)' : '' }}
              </label>
              <textarea
                id="warranty-close-note"
                v-model="closeNote"
                rows="3"
                maxlength="2000"
                :class="consoleTextarea"
              ></textarea>
            </div>
          </template>

          <Transition name="fh-fade-slide">
            <p v-if="error" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-700">{{ error }}</p>
          </Transition>
        </div>

        <div class="flex gap-2 border-t border-ink-100 bg-ink-50/50 px-6 py-3.5 shrink-0">
          <FhButton variant="ghost" size="sm" class="flex-1" :disabled="submitting" @click="close">Đóng</FhButton>
          <FhButton variant="primary" size="sm" class="flex-1" :loading="submitting" :disabled="submitting" @click="submit">
            {{ submitting ? 'Đang gửi yêu cầu…' : 'Xác nhận' }}
          </FhButton>
        </div>
      </div>
    </div>
  </Transition>
</template>
