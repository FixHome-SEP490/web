<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import WarrantyPhotoStrip from './WarrantyPhotoStrip.vue';
import { consoleField, consoleTextarea } from './console-ui';
import { warrantyManagerApi, type StaffWarrantyClaim, type WarrantyEvidenceItem } from '../../api/warranty-claims.api';
import { getHttpStatus } from '../../api/client';
import { formatSupportDate, getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import {
  inspectionResultLabels,
  selectableInspectionLabels,
  notCoveredReasonLabels,
  type InspectionResult,
  declineReasonLabels,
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
const effectiveScopeKey = computed(() => `${open.value ? props.claim?.id ?? '' : ''}:${props.mode ?? ''}:${props.readScope?.sessionKey ?? ''}:${props.readScope?.accessToken ?? ''}:${props.readScope?.active === true}`);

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
// The warranty lines the claim covers: what the technician named, which the manager can change.
const coveredIds = ref<string[]>([]);
const initialCoveredIds = ref<string[]>([]);
// The manager normally just approves what the technician proposed; changing it is the exception.
const changing = ref(false);
const submitting = ref(false);
const error = ref('');
const proofEvidences = ref<WarrantyEvidenceItem[]>([]);
const modalProof = computed(() => props.claim?.visit?.proof ?? null);
const modalBeforePhotos = computed(() => proofEvidences.value.filter((e) => e.type === 'before'));
const modalAfterPhotos = computed(() => proofEvidences.value.filter((e) => e.type === 'after'));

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
const title = computed(
  () =>
    ({
      approve: 'Duyệt kết luận kiểm tra',
      reject: 'Từ chối yêu cầu bảo hành',
      close: 'Đóng yêu cầu bảo hành',
      assign: 'Giao lại cho kỹ thuật viên khác',
      review: props.claim?.noShowFlaggedAt ? 'Xét việc không đến kiểm tra' : 'Xét việc không phản hồi',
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
  coveredIds.value = [];
  initialCoveredIds.value = [];
  changing.value = false;
  submitting.value = false;
  error.value = '';
  proofEvidences.value = [];
}

watch(effectiveScopeKey, () => {
  const generation = ++modalGeneration;
  evidenceController?.abort();
  evidenceController = null;
  mutationController?.abort();
  mutationController = null;
  clearDrafts();
  if (open.value) void nextTick(() => panel.value?.focus());
  if (!open.value || !props.claim || !props.readScope?.active) return;
  if (props.mode === 'assign' && props.readScope.canRead && props.readScope.accessToken) {
    const id = props.claim.id;
    loadingTechnicians.value = true;
    const techController = new AbortController();
    evidenceController = techController;
    warrantyManagerApi.eligibleTechnicians(id, { accessToken: props.readScope.accessToken, signal: techController.signal }).then((rows) => {
      if (generation === modalGeneration && props.claim?.id === id && open.value) technicians.value = rows;
    }).catch(() => { if (generation === modalGeneration) error.value = 'Chưa tải được danh sách kỹ thuật viên. Vui lòng thử lại.'; }).finally(() => { if (generation === modalGeneration) loadingTechnicians.value = false; });
  }
  initialCoveredIds.value = (props.claim.coveredCoverages ?? []).map((line) => line.id);
  coveredIds.value = [...initialCoveredIds.value];
  outcome.value = !finalNotCovered.value && (props.claim.awaitingPrompt === 'completion' || props.claim.status === 'in_progress') ? 'resolved' : 'rejected';
  result.value = proposal.value ?? 'covered_workmanship';
  reasonCode.value = (props.claim.visit?.notCoveredReasonCode as NotCoveredReason) || 'other_component';
  if (props.claim.visit?.proof?.proofRequired && typeof warrantyManagerApi.listEvidence === 'function'
    && props.readScope.canRead && props.readScope.accessToken) {
    const id = props.claim.id;
    const token = props.readScope.accessToken;
    const session = props.readScope.sessionKey;
    const controller = new AbortController();
    evidenceController = controller;
    warrantyManagerApi.listEvidence(id, { accessToken: token, signal: controller.signal }).then((rows) => {
      if (!controller.signal.aborted && generation === modalGeneration && props.readScope?.active && props.readScope.sessionKey === session && props.claim?.id === id && open.value) proofEvidences.value = rows;
    }).catch((reason) => {
      if (controller.signal.aborted || generation !== modalGeneration || props.claim?.id !== id || props.readScope?.sessionKey !== session) return;
      if ([401, 403].includes(getHttpStatus(reason) ?? 0)) emit('close');
    });
  }
}, { immediate: true, flush: 'sync' });

onUnmounted(() => { modalGeneration++; evidenceController?.abort(); mutationController?.abort(); clearDrafts(); });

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
    return warrantyManagerApi.reviewDecline(claim.id, { valid: reviewValid.value, note: reviewNote.value.trim() }, scope);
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
              <div v-if="claim.visit.evidenceRefs?.length" class="flex flex-wrap gap-2">
                <a v-for="url in claim.visit.evidenceRefs" :key="url" :href="url" target="_blank" rel="noopener noreferrer">
                  <img :src="url" alt="Bằng chứng của kỹ thuật viên" class="w-14 h-14 object-cover rounded-[var(--radius-sm)] border border-ink-200" />
                </a>
              </div>
              <div v-if="modalProof?.proofRequired" class="pt-2 border-t border-ink-200/70 space-y-1.5" data-testid="modal-warranty-proof">
                <p class="font-semibold text-ink-800">Minh chứng hiện trường</p>
                <p class="text-ink-600">
                  <template v-if="modalProof.arrivalVerifiedAt">Check-in GPS lúc {{ formatSupportDate(modalProof.arrivalVerifiedAt) }}<template v-if="modalProof.distanceMeters !== null"> (cách {{ Math.round(modalProof.distanceMeters) }} m)</template></template>
                  <template v-else>Chưa xác nhận GPS</template>
                  · Khuôn mặt: {{ modalProof.faceClearedAt ? 'Đã xác minh' : modalProof.faceStatus === 'pending' ? 'Chờ duyệt' : 'Chưa xong' }}
                </p>
                <div v-if="modalBeforePhotos.length" class="space-y-1">
                  <span class="text-[11px] font-medium text-ink-500">Ảnh trước kiểm tra</span>
                  <div class="flex flex-wrap gap-2">
                    <a v-for="item in modalBeforePhotos" :key="item.id" :href="item.url" target="_blank" rel="noopener noreferrer">
                      <img :src="item.url" alt="Ảnh hiện trường trước kiểm tra" class="w-14 h-14 object-cover rounded-[var(--radius-sm)] border border-ink-200" />
                    </a>
                  </div>
                </div>
                <div v-if="modalAfterPhotos.length" class="space-y-1">
                  <span class="text-[11px] font-medium text-ink-500">Ảnh sau bảo hành</span>
                  <div class="flex flex-wrap gap-2">
                    <a v-for="item in modalAfterPhotos" :key="item.id" :href="item.url" target="_blank" rel="noopener noreferrer">
                      <img :src="item.url" alt="Ảnh sau bảo hành" class="w-14 h-14 object-cover rounded-[var(--radius-sm)] border border-ink-200" />
                    </a>
                  </div>
                </div>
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
              <label for="warranty-assign-tech" class="text-xs font-medium text-ink-700">Kỹ thuật viên nhận yêu cầu</label>
              <select id="warranty-assign-tech" v-model="technicianId" :class="[consoleField, 'w-full']" :disabled="loadingTechnicians">
                <option value="" disabled>{{ loadingTechnicians ? 'Đang tải…' : technicians.length ? 'Chọn kỹ thuật viên' : 'Chưa có kỹ thuật viên phù hợp' }}</option>
                <option v-for="tech in technicians" :key="tech.id" :value="tech.id">{{ techLabel(tech) }}</option>
              </select>
              <p class="text-xs text-ink-500">
                Chỉ hiện kỹ thuật viên đã xác minh, đang nhận việc, có kỹ năng của dịch vụ và đủ số dư ví tối thiểu. Khách sẽ chọn lại buổi hẹn theo lịch của kỹ thuật viên mới.
              </p>
              <p class="text-xs text-ink-500">
                Giao lại là ngoại lệ (thợ không nhận, báo không đến được, báo không khắc phục được hoặc bị khóa); thợ làm đơn nào mặc định bảo hành đơn đó. FixHome ứng công và linh kiện thay thế (theo giá thật có hóa đơn) cho kỹ thuật viên mới. Tiền công (có trần) bị trừ ngay từ ví kỹ thuật viên gốc, có thể âm, và được hoàn lại nếu bạn xét lý do chính đáng; FixHome chịu phần thiếu. Nếu kết luận không thuộc bảo hành, kỹ thuật viên mới nhận phí đi lại cố định, khách không phải trả.
              </p>
            </div>
          </template>

          <template v-else-if="mode === 'review'">
            <p v-if="claim.declineReasonCode && !['no_response', 'no_show'].includes(claim.declineReasonCode)" class="text-xs text-ink-700">
              Kỹ thuật viên báo không đến được: <span class="font-semibold">{{ declineReasonLabels[claim.declineReasonCode as DeclineReason] ?? claim.declineReasonCode }}</span><template v-if="claim.declineNote"> · {{ claim.declineNote }}</template>
            </p>
            <WarrantyPhotoStrip :urls="claim.declineEvidenceRefs" label="Bằng chứng của kỹ thuật viên" />
            <p class="text-xs text-ink-700">
              {{ claim.noShowFlaggedAt ? 'Kỹ thuật viên đã nhận nhưng chưa xác nhận đã đến đúng hạn.' : 'Kỹ thuật viên không phản hồi yêu cầu đúng hạn.' }}
            </p>
            <fieldset class="space-y-1.5">
              <label class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="reviewValid ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="reviewValid" type="radio" name="warranty-review" :value="true" class="accent-brand-600" /> Hợp lệ, không trừ điểm; khách chọn lại buổi hẹn với kỹ thuật viên này
              </label>
              <label class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border text-xs transition-colors duration-150 cursor-pointer" :class="!reviewValid ? 'border-brand-600 bg-brand-50/70' : 'border-ink-200 bg-white hover:bg-ink-50'">
                <input v-model="reviewValid" type="radio" name="warranty-review" :value="false" class="accent-brand-600" /> Không chính đáng, trừ điểm uy tín và tạm ngưng nhận đơn mới theo cấu hình (bảo hành vẫn nhận bình thường); sau đó có thể giao lại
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
