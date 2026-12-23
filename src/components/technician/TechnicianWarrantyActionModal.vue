<script setup lang="ts">
import { computed, ref, shallowReactive, watch, type Ref } from 'vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import WarrantyLinePhotos from './WarrantyLinePhotos.vue';
import { warrantyClaimsApi, type StaffWarrantyClaim } from '../../api/warranty-claims.api';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { getBestPosition } from '../../utils/best-position';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import { upcomingSessions, type BookingSlot } from '../../utils/booking-session';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import { vnKeyAndClockToDate } from '../../utils/vn-time';
import {
  selectableInspectionLabels,
  notCoveredReasonLabels,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

export type WarrantyActionMode = 'accept' | 'reschedule' | 'propose' | 'complete';

const props = defineProps<{ claim: StaffWarrantyClaim | null; mode: WarrantyActionMode | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', claim: StaffWarrantyClaim): void }>();

const MIN_TEXT = 10;
const evidence = useEvidencePhotos();

// The inspection time is a booking-style session (day + morning/afternoon/evening); the server stores its start,
// or "in a few minutes" when the session is already under way, so the time it sees is always in the future.
const SESSION_START_HOUR: Record<BookingSlot, number> = { morning: 8, afternoon: 13, evening: 18 };
const sessions = upcomingSessions(14);
const session = ref<{ date: string; slot: BookingSlot } | null>(null);
const scheduledAt = ref('');
watch(session, (picked) => {
  if (!picked) { scheduledAt.value = ''; return; }
  const start = vnKeyAndClockToDate(picked.date, SESSION_START_HOUR[picked.slot], 0).getTime();
  scheduledAt.value = new Date(Math.max(start, Date.now() + 10 * 60_000)).toISOString();
});
// The customer picks the session from the technician's free calendar; the technician only confirms it.
const customerSession = computed(() => (props.claim ? chosenSessionLabel(props.claim) : ''));
const note = ref('');
const result = ref<InspectionResult>('covered_workmanship');
const notCoveredReason = ref<NotCoveredReason>('other_component');
const findings = ref('');
// The warranty lines of the order the technician found faulty (the customer named none when filing).
const coveredIds = ref<string[]>([]);
const submitting = ref(false);
const error = ref('');

// One form per warranty line (PO 23/12/2026). They are made when the modal opens and kept through a failed send and a
// tick/untick, so nothing the technician typed or uploaded is lost. `reason` is the reason for a faulty line at the
// conclusion and what was redone at completion.
interface LineForm { reason: Ref<string>; evidence: ReturnType<typeof useEvidencePhotos> }
const findingForms = shallowReactive<Record<string, LineForm>>({});
const completionForms = shallowReactive<Record<string, LineForm>>({});
const lineErrors = ref<Record<string, string>>({});
const confirming = ref(false);
function resetForms(forms: Record<string, LineForm>, ids: string[]) {
  for (const key of Object.keys(forms)) delete forms[key];
  for (const id of ids) forms[id] = { reason: ref(''), evidence: useEvidencePhotos(3) };
}
const LINE_MIN_REASON = 10;
const LINE_MIN_DONE = 5;

const open = computed(() => !!props.claim && !!props.mode);
const notCovered = computed(() => result.value === 'not_covered');
// Warranty covers workmanship only, so only the labor lines can be named as faulty.
const warrantyLines = computed(() => (props.claim?.order.warrantyLines ?? []).filter((line) => line.eligible && line.kind !== 'part'));
const useLines = computed(() => warrantyLines.value.length > 0);
watch(result, (value) => {
  if (!useLines.value) return;
  coveredIds.value = value === 'covered_workmanship' ? warrantyLines.value.map((line) => line.id) : [];
});
const coveredLines = computed(() => coveredIds.value.map((id) => warrantyLines.value.find((line) => line.id === id)).filter((line): line is NonNullable<typeof line> => !!line));
// A covered conclusion names each faulty labour line with its own reason; the general description is then not asked for.
const lineMode = computed(() => props.mode === 'propose' && useLines.value && !notCovered.value);
// Completion: every labour line named faulty at the conclusion records what was redone, with its own photos.
const doneLines = computed(() => (props.claim?.visit?.lineFindings ?? [])
  .filter((finding) => finding.kind === 'labor')
  .map((finding) => ({ id: finding.id, name: (props.claim?.order.warrantyLines ?? []).find((line) => line.id === finding.id)?.name ?? 'Hạng mục công' })));
const completionLineMode = computed(() => props.mode === 'complete' && doneLines.value.length > 0);
const confirmNeeded = computed(() => lineMode.value || completionLineMode.value || partCheckMode.value);
// A job with parts installed needs each part's seal and serial checked at every conclusion (the server refuses one
// without), the same check the app sends. A faulty part (covered_part) and its replacement stay on the app: the web
// offers labour and "not covered" only, and never turns a part into a labour line.
const installedParts = computed(() => (props.claim?.originalPartRecords ?? []).filter((part) => part.status === 'installed'));
const partCheckMode = computed(() => props.mode === 'propose' && installedParts.value.length > 0);
type SealStatus = 'intact' | 'broken' | 'missing';
const SEAL_OPTIONS: { value: SealStatus; label: string }[] = [
  { value: 'intact', label: 'Còn nguyên' },
  { value: 'broken', label: 'Bị rách, bóc' },
  { value: 'missing', label: 'Không còn tem' },
];
const sealLabel = (value: SealStatus | '') => SEAL_OPTIONS.find((option) => option.value === value)?.label ?? '';
interface PartCheckForm { seal: Ref<SealStatus | ''>; serial: Ref<string>; photo: ReturnType<typeof useEvidencePhotos> }
const partForms = shallowReactive<Record<string, PartCheckForm>>({});
const partKey = (id: string) => `part:${id}`;
type InstalledPart = NonNullable<StaffWarrantyClaim['originalPartRecords']>[number];
// Same rule as the app: a torn or missing seal, or a serial that differs from the one recorded at installation.
function partMismatch(part: InstalledPart): boolean {
  const form = partForms[part.id];
  if (!form) return false;
  if (form.seal.value === 'broken' || form.seal.value === 'missing') return true;
  const seen = form.serial.value.trim();
  return !part.noSerial && !!part.serial && !!seen && seen.toUpperCase() !== part.serial.trim().toUpperCase();
}
const hasPartMismatch = computed(() => partCheckMode.value && installedParts.value.some(partMismatch));
const suggestionApplied = computed(() => notCovered.value && notCoveredReason.value === 'third_party_repair');
function applyMismatchSuggestion() {
  result.value = 'not_covered';
  notCoveredReason.value = 'third_party_repair';
}
const replacementNeedsApp = computed(() => props.mode === 'complete' && (props.claim?.visit?.faultyPartIds?.length ?? 0) > 0);
const needsApp = computed(() => replacementNeedsApp.value);
const uploading = computed(() => evidence.uploading.value
  || Object.values(findingForms).some((form) => form.evidence.uploading.value)
  || Object.values(completionForms).some((form) => form.evidence.uploading.value)
  || Object.values(partForms).some((form) => form.photo.uploading.value));
const proofRequired = computed(() => !!props.claim?.visit?.proof?.proofRequired);
const proofBeforeCount = computed(() => props.claim?.visit?.proof?.beforeCount ?? 0);
const proofAfterCount = computed(() => props.claim?.visit?.proof?.afterCount ?? 0);
// "Not covered" ends the claim, so it always needs a photo of the reason, also on a visit with field proof.
const evidenceRequired = computed(() => notCovered.value);
const title = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu bảo hành',
      reschedule: 'Đổi lịch kiểm tra',
      propose: 'Gửi kết luận kiểm tra',
      complete: 'Báo đã bảo hành xong',
    })[props.mode ?? 'accept'],
);
const submitLabel = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu',
      reschedule: 'Đổi lịch và báo khách',
      propose: 'Gửi kết luận',
      complete: 'Báo hoàn tất',
    })[props.mode ?? 'accept'],
);
const showPhotos = computed(() => (!proofRequired.value && (props.mode === 'propose' || props.mode === 'complete') && !lineMode.value && !completionLineMode.value) || (props.mode === 'propose' && notCovered.value));

watch(open, (isOpen) => {
  if (!isOpen) return;
  session.value = null;
  scheduledAt.value = '';
  note.value = '';
  result.value = 'covered_workmanship';
  notCoveredReason.value = 'other_component';
  findings.value = '';
  coveredIds.value = warrantyLines.value.map((line) => line.id);
  error.value = '';
  lineErrors.value = {};
  confirming.value = false;
  resetForms(findingForms, warrantyLines.value.map((line) => line.id));
  resetForms(completionForms, doneLines.value.map((line) => line.id));
  for (const key of Object.keys(partForms)) delete partForms[key];
  for (const part of installedParts.value) partForms[part.id] = { seal: ref(''), serial: ref(''), photo: useEvidencePhotos(1) };
  evidence.reset();
}, { immediate: true });

function close() {
  if (submitting.value || uploading.value) return;
  emit('close');
}

async function run(claim: StaffWarrantyClaim, mode: WarrantyActionMode): Promise<StaffWarrantyClaim> {
  const refs = evidence.photos.value.length ? { evidenceRefs: evidence.urls() } : {};
  if (mode === 'accept' || mode === 'reschedule') {
    const payload = customerSession.value ? {} : { scheduledAt: new Date(scheduledAt.value).toISOString() };
    return mode === 'accept' ? warrantyClaimsApi.accept(claim.id, payload) : warrantyClaimsApi.reschedule(claim.id, { scheduledAt: new Date(scheduledAt.value).toISOString() });
  }
  if (mode === 'propose') {
    return warrantyClaimsApi.propose(claim.id, {
      result: result.value,
      ...(notCovered.value ? { notCoveredReasonCode: notCoveredReason.value } : {}),
      ...(useLines.value && !notCovered.value ? { coveredCoverageIds: coveredIds.value } : {}),
      ...(lineMode.value
        ? { lineFindings: coveredIds.value.map((id) => ({ kind: 'labor' as const, id, reason: findingForms[id].reason.value.trim(), evidenceRefs: findingForms[id].evidence.urls() })) }
        : { findings: findings.value.trim() }),
      ...(partCheckMode.value
        ? {
            partChecks: installedParts.value.map((part) => {
              const form = partForms[part.id];
              const serial = form.serial.value.trim();
              return {
                declarationId: part.id,
                sealStatus: form.seal.value as SealStatus,
                ...(!part.noSerial && serial ? { observedSerial: serial } : {}),
                photoRef: form.photo.urls()[0],
              };
            }),
          }
        : {}),
      ...((!proofRequired.value || notCovered.value) && !lineMode.value ? refs : {}),
    });
  }
  let gps: { lat?: number; lng?: number; accuracyMeters?: number } = {};
  if (proofRequired.value) {
    try {
      const pos = await getBestPosition({ maxWaitMs: 6000 });
      gps = { lat: pos.lat, lng: pos.lng, accuracyMeters: pos.accuracyMeters };
    } catch { /* Best-effort completion position; server records when provided. */ }
  }
  return warrantyClaimsApi.complete(claim.id, {
    ...(completionLineMode.value
      ? { lineCompletions: doneLines.value.map((line) => ({ id: line.id, notes: completionForms[line.id].reason.value.trim(), evidenceRefs: completionForms[line.id].evidence.urls() })) }
      : { notes: note.value.trim() }),
    ...(!proofRequired.value && !completionLineMode.value ? refs : {}),
    ...gps,
  });
}

function validate(mode: WarrantyActionMode): string {
  if ((mode === 'accept' || mode === 'reschedule') && !customerSession.value) {
    const at = Date.parse(scheduledAt.value);
    if (!Number.isFinite(at) || at <= Date.now()) return 'Vui lòng chọn lịch kiểm tra ở thời điểm sau hiện tại.';
  }
  if (mode === 'propose') {
    if (proofRequired.value && proofBeforeCount.value < 1) {
      return 'Cần chụp ít nhất 1 ảnh hiện trường bằng camera trước khi gửi kết luận.';
    }
    const errors: Record<string, string> = {};
    for (const part of partCheckMode.value ? installedParts.value : []) {
      const form = partForms[part.id];
      if (!form?.seal.value) errors[partKey(part.id)] = 'Chọn tình trạng tem của linh kiện này.';
      else if (!form.photo.photos.value.length) errors[partKey(part.id)] = 'Cần 1 ảnh tem hiện tại của linh kiện này.';
    }
    if (lineMode.value) {
      if (!coveredIds.value.length) {
        lineErrors.value = errors;
        return 'Chọn ít nhất một hạng mục bảo hành bị lỗi.';
      }
      for (const line of coveredLines.value) {
        if ((findingForms[line.id]?.reason.value.trim().length ?? 0) < LINE_MIN_REASON) errors[line.id] = `Cần nhập lý do lỗi ít nhất ${LINE_MIN_REASON} ký tự.`;
      }
    }
    lineErrors.value = errors;
    if (Object.keys(errors).some((key) => key.startsWith('part:'))) return 'Hãy chọn tình trạng tem và chụp ảnh tem cho từng linh kiện đã lắp.';
    if (Object.keys(errors).length) return 'Hãy ghi lý do cho từng hạng mục được đánh dấu lỗi.';
    if (!lineMode.value && findings.value.trim().length < MIN_TEXT) {
      return `Vui lòng mô tả kết quả kiểm tra ít nhất ${MIN_TEXT} ký tự.`;
    }
    if (evidenceRequired.value && !evidence.photos.value.length) {
      return 'Cần ít nhất một ảnh làm bằng chứng khi kết luận không bảo hành.';
    }
  }
  if (mode === 'complete') {
    if (proofRequired.value && proofAfterCount.value < 1) {
      return 'Cần chụp ít nhất 1 ảnh sau bảo hành bằng camera trước khi báo hoàn tất.';
    }
    if (completionLineMode.value) {
      const errors: Record<string, string> = {};
      for (const line of doneLines.value) {
        const form = completionForms[line.id];
        if ((form?.reason.value.trim().length ?? 0) < LINE_MIN_DONE) errors[line.id] = `Cần ghi đã làm lại gì (ít nhất ${LINE_MIN_DONE} ký tự).`;
        else if (!form.evidence.photos.value.length) errors[line.id] = 'Cần từ 1 đến 3 ảnh sau bảo hành cho hạng mục này.';
      }
      lineErrors.value = errors;
      if (Object.keys(errors).length) return 'Hãy ghi việc đã làm và chụp ảnh sau bảo hành cho từng hạng mục.';
    } else if (note.value.trim().length < MIN_TEXT) {
      return `Vui lòng mô tả việc đã làm ít nhất ${MIN_TEXT} ký tự.`;
    }
  }
  return '';
}

// What the technician is about to send, line by line, for the last look before it goes.
const summary = computed(() => {
  if (props.mode !== 'propose') {
    return doneLines.value.map((line) => ({ id: line.id, name: line.name, text: completionForms[line.id]?.reason.value.trim() ?? '', photos: completionForms[line.id]?.evidence.photos.value.length ?? 0 }));
  }
  const lines = lineMode.value
    ? coveredLines.value.map((line) => ({ id: line.id, name: line.name, text: findingForms[line.id]?.reason.value.trim() ?? '', photos: findingForms[line.id]?.evidence.photos.value.length ?? 0 }))
    : [];
  const parts = partCheckMode.value
    ? installedParts.value.map((part) => {
        const form = partForms[part.id];
        const serial = form?.serial.value.trim() ?? '';
        const serialText = part.noSerial ? 'Không có serial' : serial ? `Serial đang thấy: ${serial}` : 'Chưa ghi serial đang thấy';
        return {
          id: partKey(part.id),
          name: `Linh kiện · ${part.name}`,
          text: `Tem: ${sealLabel(form?.seal.value ?? '')} · ${serialText}${partMismatch(part) ? ' · Không khớp với lúc lắp' : ''}`,
          photos: form?.photo.photos.value.length ?? 0,
        };
      })
    : [];
  return [...lines, ...parts];
});
const resultSummary = computed(() => (notCovered.value
  ? `Không bảo hành · ${notCoveredReasonLabels[notCoveredReason.value]}`
  : selectableInspectionLabels.covered_workmanship));

async function submit() {
  if (!props.claim || !props.mode || submitting.value || uploading.value || needsApp.value) return;
  const invalid = validate(props.mode);
  if (invalid) {
    error.value = invalid;
    confirming.value = false;
    return;
  }
  if (confirmNeeded.value && !confirming.value) {
    error.value = '';
    confirming.value = true;
    return;
  }
  // The server names the row it refused ("hạng mục công thứ 2"); the form keeps the order it was sent in.
  const sentOrder = lineMode.value ? [...coveredIds.value] : completionLineMode.value ? doneLines.value.map((line) => line.id) : [];
  submitting.value = true;
  error.value = '';
  lineErrors.value = {};
  try {
    const updated = await run(props.claim, props.mode);
    confirming.value = false;
    emit('done', updated);
  } catch (reason) {
    const message = getSupportErrorMessage(
      reason,
      'Chưa xác nhận được kết quả. Vui lòng tải lại danh sách trước khi thực hiện lại.',
    );
    error.value = message;
    confirming.value = false;
    const row = /(?:hạng mục công|linh kiện) thứ (\d+)/.exec(message);
    const rowId = row ? sentOrder[Number(row[1]) - 1] : undefined;
    if (rowId) lineErrors.value = { [rowId]: message };
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Transition name="fh-modal">
    <div
      v-if="open && claim && mode"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-900/50 backdrop-blur-xs sm:p-4"
      @keydown.esc="close"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="warranty-action-title"
        class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-(--shadow-e3) max-h-[90dvh] overflow-y-auto overscroll-contain"
      >
      <div class="flex items-center justify-between">
        <h3 id="warranty-action-title" class="text-base font-bold text-ink-900">{{ title }}</h3>
        <button type="button" class="w-9 h-9 -mr-1.5 rounded-xl text-ink-500 hover:bg-ink-100 hover:text-ink-700 flex items-center justify-center transition-colors" aria-label="Đóng" @click="close">
          <X :size="18" />
        </button>
      </div>

      <p class="text-xs text-ink-600">
        Đơn <span class="font-mono font-bold text-brand-700">{{ claim.order.code }}</span> ·
        {{ claim.order.serviceName || 'Bảo hành dịch vụ' }}
      </p>

      <div v-if="needsApp && !confirming" role="status" class="rounded-xl border border-warning-200 bg-warning-50 p-3 text-xs text-warning-900 space-y-1" data-testid="warranty-part-app-notice">
        <p class="font-semibold">Phần linh kiện cần tiếp tục trên app FixHome</p>
        <p>
          Kết luận có linh kiện lỗi, cần ghi linh kiện mới thay vào trước khi báo hoàn tất. Việc thay linh kiện hiện chỉ làm được trên app FixHome. Hãy mở app FixHome để tiếp tục.
        </p>
      </div>

      <template v-if="!confirming && (mode === 'accept' || mode === 'reschedule')">
        <div v-if="customerSession" id="warranty-schedule" class="space-y-1" data-testid="warranty-customer-session">
          <p class="text-xs font-medium text-ink-700">Buổi khách đã chọn từ lịch của bạn</p>
          <p class="text-base font-semibold text-ink-900 font-num">{{ customerSession }}</p>
          <p class="text-xs text-ink-500">Buổi này do khách chọn từ lịch của bạn nên bạn không tự đổi được. Nếu cần dời, hãy nhắn tin hoặc gọi để khách tự đổi buổi.</p>
        </div>
        <div v-else id="warranty-schedule" class="space-y-1.5">
          <p class="text-xs font-medium text-ink-700">Buổi tới kiểm tra đã hẹn với khách (bắt buộc)</p>
          <BookingSessionPicker v-model="session" :sessions="sessions" compact />
          <p class="text-xs text-ink-500">Bạn hãy liên hệ khách hàng để thống nhất lịch. Bảo hành không thu phí công.</p>
        </div>
      </template>

      <template v-else-if="!confirming && mode === 'propose'">
        <section v-if="partCheckMode" class="space-y-2" data-testid="warranty-part-checks" aria-labelledby="warranty-part-checks-title">
          <div class="space-y-0.5">
            <p id="warranty-part-checks-title" class="text-xs font-semibold text-ink-900">Kiểm tra linh kiện đã lắp</p>
            <p class="text-xs text-ink-500">Đơn gốc có {{ installedParts.length }} linh kiện đã lắp. Kiểm tem, serial và chụp ảnh tem của từng linh kiện trước khi kết luận.</p>
          </div>
          <div v-if="hasPartMismatch" role="status" class="rounded-xl border border-warning-200 bg-warning-50 p-3 text-xs text-warning-900 space-y-2" data-testid="warranty-part-mismatch">
            <p>Tem hoặc serial không khớp với lúc lắp. Gợi ý: Không bảo hành, lý do "{{ notCoveredReasonLabels.third_party_repair }}".</p>
            <FhButton v-if="!suggestionApplied" variant="secondary" size="sm" data-testid="warranty-part-apply-suggestion" @click="applyMismatchSuggestion">Dùng gợi ý này</FhButton>
          </div>
          <div
            v-for="part in installedParts"
            :key="part.id"
            class="rounded-xl border p-3 space-y-2"
            :class="lineErrors[partKey(part.id)] ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`part-check-${part.id}`"
          >
            <div>
              <p class="text-xs font-semibold text-ink-900">{{ part.name }}</p>
              <p class="text-[11px] text-ink-500">
                {{ part.brandModel ? `${part.brandModel} · ` : '' }}SL {{ part.quantity }} · Serial gốc: {{ part.noSerial ? 'Không có serial' : (part.serial || 'Chưa ghi') }}
              </p>
            </div>
            <fieldset v-if="partForms[part.id]" class="space-y-1">
              <legend class="text-xs font-medium text-ink-700 mb-1">Tình trạng tem<span class="sr-only"> của {{ part.name }}</span></legend>
              <div class="flex flex-wrap gap-1.5">
                <label
                  v-for="option in SEAL_OPTIONS"
                  :key="option.value"
                  class="flex items-center gap-1.5 px-2.5 py-2 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
                  :class="partForms[part.id].seal.value === option.value ? 'border-brand-600 bg-brand-50' : ''"
                >
                  <input v-model="partForms[part.id].seal.value" type="radio" :name="`seal-${part.id}`" :value="option.value" :data-testid="`part-${part.id}-seal-${option.value}`" />
                  {{ option.label }}
                </label>
              </div>
            </fieldset>
            <div v-if="partForms[part.id] && !part.noSerial" class="space-y-1">
              <label :for="`part-serial-${part.id}`" class="text-xs font-medium text-ink-700">Serial đang thấy<span class="sr-only"> của {{ part.name }}</span></label>
              <input
                :id="`part-serial-${part.id}`"
                v-model="partForms[part.id].serial.value"
                type="text"
                maxlength="120"
                autocapitalize="characters"
                placeholder="Nhập serial hiện tại trên linh kiện"
                class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
              />
            </div>
            <WarrantyLinePhotos
              v-if="partForms[part.id]"
              :evidence="partForms[part.id].photo"
              :line-name="part.name"
              hint="Ảnh tem hiện tại (bắt buộc, 1 ảnh)"
            />
            <p v-if="lineErrors[partKey(part.id)]" role="alert" class="text-xs text-danger-700" :data-testid="`part-check-error-${part.id}`">{{ lineErrors[partKey(part.id)] }}</p>
          </div>
          <p class="text-xs text-ink-500">Nếu lỗi do chính linh kiện, hãy kết luận trên app FixHome để ghi linh kiện thay thế. Web chỉ ghi lỗi công hoặc không bảo hành.</p>
        </section>
        <fieldset class="space-y-1.5">
          <legend class="text-xs font-medium text-ink-700 mb-1">Kết luận đề xuất</legend>
          <label
            v-for="(label, value) in selectableInspectionLabels"
            :key="value"
            class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
            :class="result === value ? 'border-brand-600 bg-brand-50' : ''"
          >
            <input v-model="result" type="radio" name="warranty-result" :value="value" />
            {{ label }}
          </label>
        </fieldset>
        <fieldset v-if="useLines && !notCovered" class="space-y-1.5" data-testid="covered-lines">
          <legend class="text-xs font-medium text-ink-700 mb-1">Hạng mục bảo hành nào bị lỗi?</legend>
          <label
            v-for="line in warrantyLines"
            :key="line.id"
            class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
            :class="coveredIds.includes(line.id) ? 'border-brand-600 bg-brand-50' : ''"
          >
            <input v-model="coveredIds" type="checkbox" :value="line.id" />
            <span class="min-w-0 flex-1"><span class="mr-1 text-ink-500">Công sửa ·</span>{{ line.name }}</span>
          </label>
        </fieldset>
        <div v-if="lineMode" class="space-y-2" data-testid="finding-lines">
          <div
            v-for="line in coveredLines"
            :key="line.id"
            class="rounded-xl border p-3 space-y-2"
            :class="lineErrors[line.id] ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`finding-line-${line.id}`"
          >
            <p class="text-xs font-semibold text-ink-900">{{ line.name }}</p>
            <div class="space-y-1">
              <div class="flex items-center justify-between">
                <label :for="`finding-reason-${line.id}`" class="text-xs font-medium text-ink-700">Lý do lỗi (tối thiểu {{ LINE_MIN_REASON }} ký tự)</label>
                <span class="text-[11px] font-num" :class="(findingForms[line.id]?.reason.value.trim().length ?? 0) < LINE_MIN_REASON ? 'text-ink-500' : 'text-success-700'">{{ findingForms[line.id]?.reason.value.trim().length ?? 0 }}/{{ LINE_MIN_REASON }}</span>
              </div>
              <textarea
                v-if="findingForms[line.id]"
                :id="`finding-reason-${line.id}`"
                v-model="findingForms[line.id].reason.value"
                rows="3"
                maxlength="2000"
                placeholder="Vì sao hạng mục này bị lỗi (vị trí, nguyên nhân bạn xác định)"
                class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
                :aria-invalid="!!lineErrors[line.id]"
              ></textarea>
            </div>
            <WarrantyLinePhotos
              v-if="findingForms[line.id]"
              :evidence="findingForms[line.id].evidence"
              :line-name="line.name"
              hint="Ảnh bằng chứng (không bắt buộc, tối đa 3 ảnh)"
            />
            <p v-if="lineErrors[line.id]" role="alert" class="text-xs text-danger-700" :data-testid="`finding-error-${line.id}`">{{ lineErrors[line.id] }}</p>
          </div>
        </div>
        <div v-if="notCovered" class="space-y-1">
          <label for="warranty-not-covered" class="text-xs font-medium text-ink-700">Lý do không bảo hành</label>
          <select
            id="warranty-not-covered"
            v-model="notCoveredReason"
            class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          >
            <option v-for="(label, value) in notCoveredReasonLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
        <div v-if="!lineMode" class="space-y-1">
          <label for="warranty-findings" class="text-xs font-medium text-ink-700">Kết quả kiểm tra</label>
          <textarea
            id="warranty-findings"
            v-model="findings"
            rows="4"
            maxlength="2000"
            placeholder="Mô tả tình trạng thực tế, vị trí lỗi và nguyên nhân bạn xác định"
            class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          ></textarea>
        </div>
        <p class="text-xs text-ink-500">{{ result === 'covered_workmanship' ? 'Lỗi do tay nghề được ghi nhận ngay, bạn sửa lại cho khách mà không cần quản lý dịch vụ duyệt.' : 'Kết luận chỉ là đề xuất. Quản lý dịch vụ sẽ duyệt trước khi thông báo cho khách hàng.' }}</p>
      </template>

      <template v-else-if="!confirming">
        <div v-if="completionLineMode" class="space-y-2" data-testid="completion-lines">
          <div
            v-for="line in doneLines"
            :key="line.id"
            class="rounded-xl border p-3 space-y-2"
            :class="lineErrors[line.id] ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`completion-line-${line.id}`"
          >
            <p class="text-xs font-semibold text-ink-900">{{ line.name }}</p>
            <div class="space-y-1">
              <label :for="`completion-notes-${line.id}`" class="text-xs font-medium text-ink-700">Đã làm lại gì (tối thiểu {{ LINE_MIN_DONE }} ký tự)</label>
              <textarea
                v-if="completionForms[line.id]"
                :id="`completion-notes-${line.id}`"
                v-model="completionForms[line.id].reason.value"
                rows="3"
                maxlength="2000"
                placeholder="Đã xử lý gì, thay gì cho hạng mục này"
                class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
                :aria-invalid="!!lineErrors[line.id]"
              ></textarea>
            </div>
            <WarrantyLinePhotos
              v-if="completionForms[line.id]"
              :evidence="completionForms[line.id].evidence"
              :line-name="line.name"
              hint="Ảnh sau bảo hành (bắt buộc, từ 1 đến 3 ảnh)"
            />
            <p v-if="lineErrors[line.id]" role="alert" class="text-xs text-danger-700" :data-testid="`completion-error-${line.id}`">{{ lineErrors[line.id] }}</p>
          </div>
        </div>
        <div v-else class="space-y-1">
          <label for="warranty-complete-notes" class="text-xs font-medium text-ink-700">Việc đã làm</label>
          <textarea
            id="warranty-complete-notes"
            v-model="note"
            rows="4"
            maxlength="2000"
            placeholder="Ghi chú hoàn tất (ít nhất 10 ký tự: đã làm gì, thay gì)"
            class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          ></textarea>
        </div>
        <p class="text-xs text-ink-500">{{ completionLineMode ? 'Chỉ gửi khi đã sửa xong. Mỗi hạng mục cần ghi việc đã làm và có ảnh sau bảo hành riêng.' : 'Chỉ gửi khi đã sửa xong. Ảnh sau khi sửa không bắt buộc, nhưng giúp tránh tranh cãi nếu khách phản đối.' }}</p>
      </template>

      <div v-else data-testid="warranty-confirm" class="space-y-2">
        <p class="text-sm font-semibold text-ink-900">Kiểm tra lại trước khi gửi</p>
        <p class="text-xs text-ink-600">
          {{ mode === 'propose' && notCovered
            ? 'Kết luận "không bảo hành" là đề xuất: quản lý dịch vụ duyệt trước khi báo cho khách.'
            : mode === 'propose'
            ? 'Kết luận "được bảo hành" cho yêu cầu còn trong hạn được ghi nhận ngay, bạn sửa lại cho khách; yêu cầu quá hạn thì quản lý dịch vụ duyệt trước.'
            : 'Sau khi gửi, khách sẽ được nhờ xác nhận bảo hành đã hoàn tất.' }}
        </p>
        <p v-if="mode === 'propose'" class="text-xs text-ink-900" data-testid="confirm-result">Kết luận: <span class="font-semibold">{{ resultSummary }}</span></p>
        <ul class="space-y-2">
          <li v-for="item in summary" :key="item.id" class="rounded-xl border border-ink-200 p-3 text-xs space-y-0.5" :data-testid="`confirm-line-${item.id}`">
            <p class="font-semibold text-ink-900">{{ item.name }}</p>
            <p class="text-ink-700 break-words">{{ item.text }}</p>
            <p class="text-ink-500">{{ item.photos ? `${item.photos} ảnh đính kèm` : 'Không đính kèm ảnh' }}</p>
          </li>
        </ul>
      </div>

      <div v-if="showPhotos && !confirming" class="space-y-2" data-testid="warranty-photos">
        <span class="text-xs font-medium text-ink-700">
          Ảnh đính kèm ({{ mode === 'propose' && evidenceRequired ? 'bắt buộc' : 'không bắt buộc' }}, tối đa {{ evidence.maxPhotos }} ảnh)
        </span>
        <div class="flex flex-wrap items-center gap-2">
          <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
            <img :src="photo.url" :alt="photo.name" class="w-20 h-20 object-cover rounded-xl border border-ink-200" />
            <button
              type="button"
              class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center"
              :aria-label="`Bỏ ảnh ${photo.name}`"
              @click="evidence.remove(index)"
            >
              <X :size="12" />
            </button>
          </div>
          <label
            v-if="evidence.photos.value.length < evidence.maxPhotos"
            class="inline-flex flex-col items-center justify-center w-20 h-20 rounded-xl border border-dashed border-ink-300 hover:border-brand-500 hover:bg-brand-50/30 text-ink-500 hover:text-brand-600 cursor-pointer transition-colors"
            :class="{ 'opacity-60 pointer-events-none': evidence.uploading.value }"
          >
            <Camera :size="20" />
            <span class="text-xs mt-1">{{ evidence.uploading.value ? 'Đang tải…' : 'Thêm ảnh' }}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple class="sr-only" @change="evidence.pick" />
          </label>
        </div>
      </div>

      <p v-if="error || evidence.error.value" role="alert" class="text-xs text-danger-700">
        {{ error || evidence.error.value }}
      </p>

      <div class="flex gap-2 pt-2">
        <FhButton variant="ghost" size="sm" class="flex-1" :disabled="submitting || uploading" @click="confirming ? (confirming = false) : close()">
          {{ confirming ? 'Sửa lại' : 'Đóng' }}
        </FhButton>
        <FhButton
          variant="primary"
          size="sm"
          class="flex-1"
          :loading="submitting"
          :disabled="submitting || uploading || needsApp"
          @click="submit"
        >
          {{ submitting ? 'Đang gửi yêu cầu…' : confirming ? 'Xác nhận gửi' : submitLabel }}
        </FhButton>
      </div>
    </div>
  </div>
  </Transition>
</template>
