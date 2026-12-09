<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { warrantyClaimsApi, type StaffWarrantyClaim } from '../../api/warranty-claims.api';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { getBestPosition } from '../../utils/best-position';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import { upcomingSessions, type BookingSlot } from '../../utils/booking-session';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import { vnKeyAndClockToDate } from '../../utils/vn-time';
import {
  declineReasonLabels,
  inspectionResultLabels,
  notCoveredReasonLabels,
  type DeclineReason,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

export type WarrantyActionMode = 'accept' | 'reschedule' | 'decline' | 'propose' | 'complete';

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
const declineReason = ref<DeclineReason>('busy');
const note = ref('');
const result = ref<InspectionResult>('covered_part');
const notCoveredReason = ref<NotCoveredReason>('other_component');
const findings = ref('');
const faultyIds = ref<string[]>([]);
// The warranty lines of the order the technician found faulty (the customer named none when filing).
const coveredIds = ref<string[]>([]);
const faultyCounts = ref<Record<string, number>>({});
const countOf = (line: { id: string; quantity: number }) => faultyCounts.value[line.id] ?? line.quantity;
const submitting = ref(false);
const error = ref('');

const open = computed(() => !!props.claim && !!props.mode);
const notCovered = computed(() => result.value === 'not_covered');
const partLines = computed(() => props.claim?.order.partLines ?? []);
const warrantyLines = computed(() => (props.claim?.order.warrantyLines ?? []).filter((line) => line.eligible));
// A backend that does not send the lines yet keeps the old part picker.
const useLines = computed(() => warrantyLines.value.length > 0);
const lineCount = (line: { invoiceItemId: string | null; quantity: number }) => (line.invoiceItemId ? faultyCounts.value[line.invoiceItemId] : undefined) ?? line.quantity;
const pickedPartLines = computed(() => warrantyLines.value.filter((line) => line.kind === 'part' && line.invoiceItemId && coveredIds.value.includes(line.id)));
watch(result, (value) => {
  if (!useLines.value) return;
  // A workmanship fault starts from the labor lines, a part fault from none: the technician names what is faulty.
  coveredIds.value = value === 'covered_workmanship' ? warrantyLines.value.filter((line) => line.kind === 'labor').map((line) => line.id) : [];
});
const proofRequired = computed(() => !!props.claim?.visit?.proof?.proofRequired);
const proofBeforeCount = computed(() => props.claim?.visit?.proof?.beforeCount ?? 0);
const proofAfterCount = computed(() => props.claim?.visit?.proof?.afterCount ?? 0);
// FixHome pays the part on a part fault, and "not covered" ends the claim: both need proof.
const evidenceRequired = computed(() => !proofRequired.value && (notCovered.value || result.value === 'covered_part'));
const title = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu bảo hành',
      reschedule: 'Đổi lịch kiểm tra',
      decline: 'Không nhận được yêu cầu bảo hành',
      propose: 'Gửi kết luận kiểm tra',
      complete: 'Báo đã bảo hành xong',
    })[props.mode ?? 'accept'],
);
const submitLabel = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu',
      reschedule: 'Đổi lịch và báo khách',
      decline: 'Gửi lý do',
      propose: 'Gửi kết luận',
      complete: 'Báo hoàn tất',
    })[props.mode ?? 'accept'],
);
const showPhotos = computed(() => !proofRequired.value && (props.mode === 'propose' || props.mode === 'complete'));

watch(open, (isOpen) => {
  if (!isOpen) return;
  session.value = null;
  scheduledAt.value = '';
  declineReason.value = 'busy';
  note.value = '';
  result.value = 'covered_part';
  notCoveredReason.value = 'other_component';
  findings.value = '';
  faultyIds.value = [];
  coveredIds.value = [];
  faultyCounts.value = {};
  error.value = '';
  evidence.reset();
}, { immediate: true });

function close() {
  if (submitting.value || evidence.uploading.value) return;
  emit('close');
}

async function run(claim: StaffWarrantyClaim, mode: WarrantyActionMode): Promise<StaffWarrantyClaim> {
  const refs = evidence.photos.value.length ? { evidenceRefs: evidence.urls() } : {};
  if (mode === 'accept' || mode === 'reschedule') {
    const payload = customerSession.value ? {} : { scheduledAt: new Date(scheduledAt.value).toISOString() };
    return mode === 'accept' ? warrantyClaimsApi.accept(claim.id, payload) : warrantyClaimsApi.reschedule(claim.id, { scheduledAt: new Date(scheduledAt.value).toISOString() });
  }
  if (mode === 'decline') {
    return warrantyClaimsApi.decline(claim.id, {
      reasonCode: declineReason.value,
      ...(note.value.trim() ? { note: note.value.trim() } : {}),
    });
  }
  if (mode === 'propose') {
    return warrantyClaimsApi.propose(claim.id, {
      result: result.value,
      ...(notCovered.value ? { notCoveredReasonCode: notCoveredReason.value } : {}),
      ...(useLines.value && !notCovered.value ? { coveredCoverageIds: coveredIds.value } : {}),
      ...(result.value === 'covered_part' && useLines.value ? { faultyInvoiceItemIds: pickedPartLines.value.map((l) => l.invoiceItemId as string), faultyQuantities: Object.fromEntries(pickedPartLines.value.map((l) => [l.invoiceItemId as string, lineCount(l)])) } : {}),
      ...(result.value === 'covered_part' && !useLines.value ? { faultyInvoiceItemIds: faultyIds.value, faultyQuantities: Object.fromEntries(partLines.value.filter((l) => faultyIds.value.includes(l.id)).map((l) => [l.id, countOf(l)])) } : {}),
      findings: findings.value.trim(),
      ...(!proofRequired.value ? refs : {}),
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
    notes: note.value.trim(),
    ...(!proofRequired.value ? refs : {}),
    ...gps,
  });
}

function validate(mode: WarrantyActionMode): string {
  if ((mode === 'accept' || mode === 'reschedule') && !customerSession.value) {
    const at = Date.parse(scheduledAt.value);
    if (!Number.isFinite(at) || at <= Date.now()) return 'Vui lòng chọn lịch kiểm tra ở thời điểm sau hiện tại.';
  }
  if (mode === 'decline' && declineReason.value === 'other' && note.value.trim().length < MIN_TEXT) {
    return `Vui lòng ghi rõ lý do ít nhất ${MIN_TEXT} ký tự.`;
  }
  if (mode === 'propose') {
    if (proofRequired.value && proofBeforeCount.value < 1) {
      return 'Cần chụp ít nhất 1 ảnh hiện trường bằng camera trước khi gửi kết luận.';
    }
    if (findings.value.trim().length < MIN_TEXT) return `Vui lòng mô tả kết quả kiểm tra ít nhất ${MIN_TEXT} ký tự.`;
    if (useLines.value && !notCovered.value) {
      if (!coveredIds.value.length) return 'Chọn ít nhất một hạng mục bảo hành bị lỗi.';
      if (result.value === 'covered_part' && !pickedPartLines.value.length) return 'Lỗi linh kiện cần chọn ít nhất một linh kiện bị hỏng.';
      if (pickedPartLines.value.some((l) => !Number.isInteger(lineCount(l)) || lineCount(l) < 1 || lineCount(l) > l.quantity)) return 'Số cái bị hỏng phải từ 1 đến số lượng đã dùng.';
    }
    if (!useLines.value && result.value === 'covered_part' && !faultyIds.value.length) return 'Chọn ít nhất một linh kiện bị hỏng.';
    const badCount = !useLines.value && partLines.value.some((l) => faultyIds.value.includes(l.id) && (!Number.isInteger(countOf(l)) || countOf(l) < 1 || countOf(l) > l.quantity));
    if (!useLines.value && result.value === 'covered_part' && badCount) return 'Số cái bị hỏng phải từ 1 đến số lượng đã dùng.';
    if (evidenceRequired.value && !evidence.photos.value.length) {
      return notCovered.value
        ? 'Cần ít nhất một ảnh làm bằng chứng khi kết luận không bảo hành.'
        : 'Cần ít nhất một ảnh linh kiện hỏng khi kết luận lỗi linh kiện.';
    }
  }
  if (mode === 'complete') {
    if (proofRequired.value && proofAfterCount.value < 1) {
      return 'Cần chụp ít nhất 1 ảnh sau bảo hành bằng camera trước khi báo hoàn tất.';
    }
    if (note.value.trim().length < MIN_TEXT) {
      return `Vui lòng mô tả việc đã làm ít nhất ${MIN_TEXT} ký tự.`;
    }
  }
  return '';
}

async function submit() {
  if (!props.claim || !props.mode || submitting.value || evidence.uploading.value) return;
  const invalid = validate(props.mode);
  if (invalid) {
    error.value = invalid;
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    emit('done', await run(props.claim, props.mode));
  } catch (reason) {
    error.value = getSupportErrorMessage(
      reason,
      'Chưa xác nhận được kết quả. Vui lòng tải lại danh sách trước khi thực hiện lại.',
    );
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

      <template v-if="mode === 'accept' || mode === 'reschedule'">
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

      <template v-else-if="mode === 'decline'">
        <div class="space-y-1">
          <label for="warranty-decline-reason" class="text-xs font-medium text-ink-700">Lý do</label>
          <select
            id="warranty-decline-reason"
            v-model="declineReason"
            class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          >
            <option v-for="(label, value) in declineReasonLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
        <div class="space-y-1">
          <label for="warranty-decline-note" class="text-xs font-medium text-ink-700">
            Ghi chú {{ declineReason === 'other' ? '' : '(không bắt buộc)' }}
          </label>
          <textarea
            id="warranty-decline-note"
            v-model="note"
            rows="3"
            maxlength="2000"
            class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          ></textarea>
        </div>
        <p class="text-xs text-ink-500">Nghỉ phép và ngoài khu vực được hệ thống kiểm tra. Lý do khác chờ quản lý xét; không chính đáng sẽ bị trừ điểm uy tín.</p>
      </template>

      <template v-else-if="mode === 'propose'">
        <fieldset class="space-y-1.5">
          <legend class="text-xs font-medium text-ink-700 mb-1">Kết luận đề xuất</legend>
          <label
            v-for="(label, value) in inspectionResultLabels"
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
            <span class="min-w-0 flex-1"><span class="mr-1 text-ink-500">{{ line.kind === 'part' ? 'Linh kiện' : 'Công sửa' }} ·</span>{{ line.name }}</span>
            <span v-if="!(line.kind === 'part' && line.invoiceItemId && coveredIds.includes(line.id) && line.quantity > 1)" class="font-num text-ink-500">{{ line.kind === 'part' ? `× ${line.quantity}` : '' }}</span>
            <span v-else class="flex items-center gap-1 font-num text-ink-700" data-testid="faulty-quantity">
              <span class="text-ink-500">Hỏng</span>
              <input v-model.number="faultyCounts[line.invoiceItemId as string]" type="number" min="1" :max="line.quantity" :placeholder="String(line.quantity)" class="w-14 h-7 px-1 text-center rounded-[var(--radius-sm)] border border-ink-300" :aria-label="`Số cái hỏng của ${line.name}`" />
              <span class="text-ink-500">/ {{ line.quantity }}</span>
            </span>
          </label>
        </fieldset>
        <fieldset v-else-if="!useLines && result === 'covered_part'" class="space-y-1.5" data-testid="faulty-lines">
          <legend class="text-xs font-medium text-ink-700 mb-1">Linh kiện nào bị hỏng?</legend>
          <p v-if="!partLines.length" class="text-xs text-ink-500">Đơn gốc không có linh kiện. Hãy chọn kết luận khác.</p>
          <label
            v-for="line in partLines"
            :key="line.id"
            class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
            :class="faultyIds.includes(line.id) ? 'border-brand-600 bg-brand-50' : ''"
          >
            <input v-model="faultyIds" type="checkbox" :value="line.id" />
            <span class="min-w-0 flex-1">{{ line.name }}</span>
            <span v-if="!(faultyIds.includes(line.id) && line.quantity > 1)" class="font-num text-ink-500">× {{ line.quantity }}</span>
            <span v-else class="flex items-center gap-1 font-num text-ink-700" data-testid="faulty-quantity">
              <span class="text-ink-500">Hỏng</span>
              <input v-model.number="faultyCounts[line.id]" type="number" min="1" :max="line.quantity" :placeholder="String(line.quantity)" class="w-14 h-7 px-1 text-center rounded-[var(--radius-sm)] border border-ink-300" :aria-label="`Số cái hỏng của ${line.name}`" />
              <span class="text-ink-500">/ {{ line.quantity }}</span>
            </span>
          </label>
        </fieldset>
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
        <div class="space-y-1">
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

      <template v-else>
        <div class="space-y-1">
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
        <p class="text-xs text-ink-500">Chỉ gửi khi đã sửa xong. Ảnh sau khi sửa không bắt buộc, nhưng giúp tránh tranh cãi nếu khách phản đối.</p>
      </template>

      <div v-if="showPhotos" class="space-y-2" data-testid="warranty-photos">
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
        <FhButton variant="ghost" size="sm" class="flex-1" :disabled="submitting || evidence.uploading.value" @click="close">
          Đóng
        </FhButton>
        <FhButton
          variant="primary"
          size="sm"
          class="flex-1"
          :loading="submitting"
          :disabled="submitting || evidence.uploading.value"
          @click="submit"
        >
          {{ submitting ? 'Đang gửi yêu cầu…' : submitLabel }}
        </FhButton>
      </div>
    </div>
  </div>
  </Transition>
</template>
