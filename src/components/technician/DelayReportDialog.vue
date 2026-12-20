<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Camera, Check, Clock, ImagePlus, MapPin, Trash2, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import CameraCapture from './CameraCapture.vue';
import { ordersApi, type DelayDecision, type DelayReasonCode, type ServiceOrderItem } from '../../api/orders.api';
import { ALLOWED_MEDIA_MIME_TYPES, MAX_MEDIA_SIZE_BYTES } from '../../api/media.api';
import {
  DELAY_MINUTES, DELAY_PHOTO_MAX, DELAY_REASON_MAX, DELAY_REASON_MIN, DELAY_REASONS, VISIT_LABEL,
  delayDraftErrors, delayReasonLabel, delayReportErrorText, loadReleasable, mayRelease, nextJobsFor,
  type DelayField, type ReleasableJob,
} from '../../utils/technician-delay-report';
import { vnDateTimeString } from '../../utils/vn-time';

/**
 * The technician, still on this job, tells the customer of the next order it will start late (PO 31/10/2026), same
 * flow as mobile. A reason, 1 to 3 photos of THIS job and a confirmation are saved with the report for the manager.
 */
const props = defineProps<{ currentOrder: Pick<ServiceOrderItem, 'id' | 'code' | 'status' | 'visitGroupId' | 'completionRequestedAt'> }>();
const emit = defineEmits<{ close: []; released: [orderId: string] }>();

/** What the technician told the customer: read back from Backend, or just sent from here until Backend answers. */
interface Report {
  orderId: string;
  minutes: number;
  reasonCode: DelayReasonCode | null;
  reason: string | null;
  decision: DelayDecision | null;
  noticedAt: string | null;
  photoUrls: string[];
}

const repairing = computed(() => String(props.currentOrder.status).toUpperCase() === 'UNDER_REPAIR' && !props.currentOrder.completionRequestedAt);
const all = ref<ReleasableJob[]>([]);
const failedReads = ref(0);
const loading = ref(false);
const loadError = ref('');
const items = computed(() => nextJobsFor(all.value, props.currentOrder));

const pickedId = ref<string | null>(null);
const reasonCode = ref<DelayReasonCode | null>(null);
const reason = ref('');
const minutes = ref<number | null>(null);
const photos = ref<Array<{ file: File; url: string }>>([]);
const confirmed = ref(false);
const attempted = ref(false);
const busy = ref(false);
const sendError = ref('');
const editing = ref(false);
const justSent = ref<Report | null>(null);
const releaseAsk = ref(false);
const camera = ref(false);
const evidenceUrls = ref<Record<string, string>>({});
// A photo already uploaded keeps its evidence id, so a retry after a failed send never uploads it twice.
const uploaded = new Map<File, string>();

const dialog = ref<HTMLElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
let disposed = false;
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';

const selected = computed(() => items.value.find((item) => item.job.id === pickedId.value) ?? items.value[0] ?? null);
const codeOf = (job: ServiceOrderItem) => job.code || job.id.slice(0, 8);
const errors = computed(() => delayDraftErrors({
  orderId: selected.value?.job.id ?? null, reasonCode: reasonCode.value, reason: reason.value,
  photoCount: photos.value.length, confirmed: confirmed.value, minutes: minutes.value,
}));
const shown = computed<Partial<Record<DelayField, string>>>(() => (attempted.value ? errors.value : {}));

const report = computed<Report | null>(() => {
  const item = selected.value;
  if (!item) return null;
  const notice = item.status.delayNotice;
  if (notice) {
    return {
      orderId: item.job.id, minutes: notice.minutes, reasonCode: notice.reasonCode, reason: notice.reason ?? null,
      decision: notice.decision, noticedAt: notice.noticedAt || null,
      photoUrls: (notice.evidenceIds ?? []).map((id) => evidenceUrls.value[id]).filter((url): url is string => !!url),
    };
  }
  return justSent.value?.orderId === item.job.id ? justSent.value : null;
});
const showReport = computed(() => repairing.value && !!selected.value && !!report.value && !editing.value);
const showForm = computed(() => repairing.value && !!selected.value && !showReport.value);
const waiting = computed(() => report.value?.decision === null);
const visit = computed(() => !!selected.value?.job.visitGroupId);

async function load() {
  if (!repairing.value) return;
  loading.value = true; loadError.value = '';
  try {
    const result = await loadReleasable(await ordersApi.getTechnicianJobs(), (id) => ordersApi.overrunReleaseStatus(id));
    if (disposed) return;
    all.value = result.items; failedReads.value = result.failed;
  } catch (err) {
    if (!disposed) loadError.value = delayReportErrorText(err);
  } finally {
    if (!disposed) loading.value = false;
  }
}

// Photos of a report read back from Backend are ADDITIONAL evidence of the current order.
watch(() => selected.value?.status.delayNotice?.evidenceIds ?? [], async (ids) => {
  if (!ids.length || ids.every((id) => evidenceUrls.value[id])) return;
  try {
    const rows = await ordersApi.getEvidence(props.currentOrder.id);
    if (!disposed) evidenceUrls.value = Object.fromEntries(rows.map((row) => [row.id, row.mediaUrl]));
  } catch { /* the summary still lists the report without thumbnails */ }
});

function close() { if (!busy.value) emit('close'); }

function addFiles(files: File[]) {
  camera.value = false;
  if (busy.value || !files.length) return;
  sendError.value = '';
  if (photos.value.length + files.length > DELAY_PHOTO_MAX) { sendError.value = `Tối đa ${DELAY_PHOTO_MAX} ảnh.`; return; }
  if (files.some((file) => !ALLOWED_MEDIA_MIME_TYPES.includes(file.type) || file.size > MAX_MEDIA_SIZE_BYTES)) {
    sendError.value = 'Chọn ảnh JPG, PNG hoặc WebP, tối đa 10 MB mỗi ảnh.'; return;
  }
  photos.value.push(...files.map((file) => ({ file, url: URL.createObjectURL(file) })));
}
function filesChanged(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])]; input.value = ''; addFiles(files);
}
function removePhoto(index: number) {
  if (busy.value) return;
  const [photo] = photos.value.splice(index, 1);
  if (photo) URL.revokeObjectURL(photo.url);
}

async function uploadAll(): Promise<string[]> {
  const ids: string[] = [];
  for (const { file } of photos.value) {
    let id = uploaded.get(file);
    if (!id) { id = (await ordersApi.uploadEvidenceAdditional(props.currentOrder.id, file)).id; uploaded.set(file, id); }
    ids.push(id);
  }
  return ids;
}

async function submit() {
  const item = selected.value;
  if (busy.value || !item || !repairing.value) return;
  attempted.value = true; releaseAsk.value = false;
  if (Object.keys(errors.value).length) return;
  busy.value = true; sendError.value = '';
  try {
    const evidenceIds = await uploadAll();
    const text = reason.value.trim();
    await ordersApi.sendDelayNotice(item.job.id, { reasonCode: reasonCode.value!, reason: text, evidenceIds, confirm: true, delayMinutes: minutes.value! });
    if (disposed) return;
    justSent.value?.photoUrls.forEach((url) => URL.revokeObjectURL(url));
    justSent.value = { orderId: item.job.id, minutes: minutes.value!, reasonCode: reasonCode.value, reason: text, decision: null, noticedAt: new Date().toISOString(), photoUrls: photos.value.map((p) => p.url) };
    editing.value = false; attempted.value = false; reason.value = ''; confirmed.value = false;
    // The summary keeps showing these photos, so their preview URLs are released on unmount only.
    photos.value = [];
    void load();
  } catch (err) {
    if (!disposed) sendError.value = delayReportErrorText(err);
  } finally {
    if (!disposed) busy.value = false;
  }
}

function askRelease() {
  const item = selected.value;
  if (busy.value || !item) return;
  attempted.value = true;
  // Releasing needs everything a delay notice needs except the minutes.
  const needed = delayDraftErrors({ orderId: item.job.id, reasonCode: reasonCode.value, reason: reason.value, photoCount: photos.value.length, confirmed: confirmed.value, minutes: DELAY_MINUTES[0] });
  releaseAsk.value = Object.keys(needed).length === 0;
}

async function release() {
  const item = selected.value;
  if (busy.value || !item) return;
  busy.value = true; sendError.value = '';
  try {
    const evidenceIds = await uploadAll();
    await ordersApi.releaseForOverrun(item.job.id, { reasonCode: reasonCode.value!, reason: reason.value.trim(), evidenceIds, confirm: true });
    if (!disposed) emit('released', item.job.id);
  } catch (err) {
    if (!disposed) { releaseAsk.value = false; sendError.value = delayReportErrorText(err); }
  } finally {
    if (!disposed) busy.value = false;
  }
}

function keydown(event: KeyboardEvent) {
  if (camera.value) return;
  if (event.key === 'Escape') { event.preventDefault(); close(); }
  if (event.key !== 'Tab') return;
  const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type=file]), textarea:not(:disabled)') ?? [])];
  const first = controls[0]; const last = controls.at(-1);
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}

onMounted(async () => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
  void load();
  await nextTick(); if (!disposed) dialog.value?.focus();
});
onBeforeUnmount(() => {
  disposed = true;
  photos.value.forEach((photo) => URL.revokeObjectURL(photo.url));
  justSent.value?.photoUrls.forEach((url) => URL.revokeObjectURL(url));
  document.body.style.overflow = previousOverflow; previousFocus?.focus();
});

const chip = (on: boolean) => ['min-h-11 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-60',
  on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-ink-200 bg-white text-ink-800 hover:bg-ink-50'];
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal" appear>
      <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 backdrop-blur-xs sm:items-center sm:p-4" @click.self="close" @keydown="keydown">
        <section ref="dialog" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="delay-report-title" :aria-busy="busy || loading" class="fh-modal-panel fh-modal-panel--sheet max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm text-ink-700 shadow-(--shadow-e3) outline-none sm:rounded-2xl sm:p-6" data-testid="delay-report-dialog">
          <header class="flex items-start justify-between gap-2">
            <h2 id="delay-report-title" class="text-lg font-semibold text-ink-900">Báo trễ đơn kế tiếp</h2>
            <button type="button" :disabled="busy" aria-label="Đóng" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-ink-50 focus-visible:ring-2 focus-visible:ring-brand-600" @click="close"><X :size="20" aria-hidden="true" /></button>
          </header>

          <p v-if="!repairing" role="status" class="rounded-xl bg-warning-50 p-3 text-warning-800">Chỉ báo trễ được khi đơn bạn đang làm còn đang sửa và chưa yêu cầu bàn giao.</p>
          <p v-else-if="loading && !selected" role="status" class="rounded-xl bg-ink-50 p-3">Đang kiểm tra các đơn kế tiếp…</p>
          <div v-else-if="loadError && !selected" role="alert" class="space-y-2 rounded-xl bg-danger-50 p-3 text-danger-700">
            <p>{{ loadError }}</p>
            <FhButton variant="secondary" size="md" @click="load">Thử lại</FhButton>
          </div>
          <div v-else-if="!selected" role="status" class="space-y-2 rounded-xl bg-ink-50 p-3">
            <p>Chưa có đơn kế tiếp nào cần báo trễ.</p>
            <template v-if="failedReads">
              <p>Chưa kiểm tra được {{ failedReads }} đơn.</p>
              <FhButton variant="secondary" size="md" @click="load">Thử lại</FhButton>
            </template>
          </div>

          <!-- Report already sent -->
          <div v-if="showReport && selected && report" class="space-y-3" data-testid="delay-summary">
            <div role="status" class="flex items-center gap-3 rounded-2xl p-3" :class="waiting ? 'bg-warning-50' : 'bg-success-50'">
              <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white" :class="waiting ? 'bg-warning-600' : 'bg-success-600'" aria-hidden="true">
                <Clock v-if="waiting" :size="22" /><Check v-else :size="22" />
              </span>
              <div>
                <h3 class="text-base font-bold" :class="waiting ? 'text-warning-800' : 'text-success-800'">{{ waiting ? 'Đã báo trễ, chờ khách trả lời' : 'Khách đồng ý đợi thêm' }}</h3>
                <p class="mt-0.5 text-ink-800">
                  {{ waiting
                    ? `${visit ? 'Khách sẽ chọn đợi thêm hoặc hủy cả lượt' : 'Khách sẽ chọn đợi thêm, đổi kỹ thuật viên hoặc hủy'}. Bạn sẽ nhận thông báo khi khách trả lời.`
                    : `Hãy tới đơn #${codeOf(selected.job)} đúng giờ bạn đã báo, trễ khoảng ${report.minutes} phút.` }}
                </p>
              </div>
            </div>
            <section class="space-y-2 rounded-2xl border border-ink-100 p-4" aria-labelledby="delay-sent-title">
              <h3 id="delay-sent-title" class="text-base font-bold text-ink-900">Báo cáo đã gửi</h3>
              <dl class="space-y-2">
                <div><dt class="text-xs text-ink-500">Đơn kế tiếp</dt><dd class="text-ink-900">#{{ codeOf(selected.job) }}<span v-if="visit" class="block text-ink-500">{{ VISIT_LABEL }}</span><span v-if="selected.job.scheduledAt" class="block text-ink-500">{{ vnDateTimeString(selected.job.scheduledAt) }}</span><span v-if="selected.job.addressSummary" class="block text-ink-500">{{ selected.job.addressSummary }}</span></dd></div>
                <div><dt class="text-xs text-ink-500">Trễ dự kiến</dt><dd class="text-ink-900">{{ report.minutes }} phút</dd></div>
                <div><dt class="text-xs text-ink-500">Lý do</dt><dd class="text-ink-900">{{ delayReasonLabel(report.reasonCode) }}</dd></div>
                <div v-if="report.reason"><dt class="text-xs text-ink-500">Mô tả</dt><dd class="whitespace-pre-line wrap-break-word text-ink-900">{{ report.reason }}</dd></div>
                <div v-if="report.noticedAt"><dt class="text-xs text-ink-500">Báo lúc</dt><dd class="text-ink-900">{{ vnDateTimeString(report.noticedAt) }}</dd></div>
                <div v-if="report.photoUrls.length"><dt class="text-xs text-ink-500">Ảnh bằng chứng ({{ report.photoUrls.length }})</dt><dd class="mt-1 grid grid-cols-3 gap-2"><img v-for="(url, i) in report.photoUrls" :key="url" :src="url" :alt="`Ảnh bằng chứng ${i + 1}`" class="aspect-square w-full rounded-xl object-cover" /></dd></div>
              </dl>
            </section>
            <footer class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <FhButton variant="secondary" size="md" @click="close">Quay lại đơn</FhButton>
              <FhButton v-if="waiting" variant="secondary" size="md" data-testid="delay-edit" @click="editing = true">Báo lại với thông tin mới</FhButton>
            </footer>
          </div>

          <!-- Form -->
          <template v-if="showForm && selected">
            <p class="rounded-xl bg-brand-50 p-3 text-ink-800">Bạn đang làm đơn #{{ currentOrder.code }}. Báo cho khách biết bạn sẽ tới trễ; {{ selected.job.visitGroupId ? 'khách quyết định đợi hoặc hủy cả lượt' : 'khách quyết định đợi, đổi kỹ thuật viên hoặc hủy' }}. Không bị trừ điểm uy tín.</p>

            <fieldset :disabled="busy" class="space-y-2">
              <legend class="mb-1 font-semibold text-ink-900">1. Đơn kế tiếp</legend>
              <div role="radiogroup" aria-label="Đơn kế tiếp" class="space-y-2">
                <label v-for="item in items" :key="item.job.id" class="flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border p-3" :class="item.job.id === selected.job.id ? 'border-brand-600 bg-brand-50' : 'border-ink-200'" :data-testid="`delay-order-${item.job.id}`">
                  <input type="radio" name="delay-next-order" :value="item.job.id" :checked="item.job.id === selected.job.id" class="mt-1 h-4 w-4 shrink-0 accent-brand-600" @change="pickedId = item.job.id; releaseAsk = false" />
                  <span class="min-w-0 flex-1 space-y-1">
                    <span class="block font-bold text-ink-900">#{{ codeOf(item.job) }}</span>
                    <span v-if="item.job.visitGroupId" class="block text-ink-500">{{ VISIT_LABEL }}</span>
                    <span v-if="item.job.scheduledAt" class="flex items-center gap-1 text-ink-500"><Clock :size="14" aria-hidden="true" />{{ vnDateTimeString(item.job.scheduledAt) }}</span>
                    <span v-if="item.job.addressSummary" class="flex items-start gap-1 text-ink-500"><MapPin :size="14" class="mt-0.5 shrink-0" aria-hidden="true" /><span class="line-clamp-2">{{ item.job.addressSummary }}</span></span>
                    <span v-if="item.status.delayNotice" class="block font-semibold text-warning-800">{{ item.status.delayNotice.decision === 'wait' ? 'Khách đã chọn đợi thêm' : `Đã báo trễ ${item.status.delayNotice.minutes} phút · chờ khách trả lời` }}</span>
                  </span>
                </label>
              </div>
              <p v-if="shown.order" role="alert" class="text-danger-700">{{ shown.order }}</p>
            </fieldset>

            <fieldset :disabled="busy" class="space-y-2">
              <legend class="mb-1 font-semibold text-ink-900">2. Lý do</legend>
              <div role="radiogroup" aria-label="Nhóm lý do" class="grid grid-cols-2 gap-2">
                <button v-for="option in DELAY_REASONS" :key="option.code" type="button" role="radio" :aria-checked="reasonCode === option.code" :class="chip(reasonCode === option.code)" :data-testid="`delay-reason-${option.code}`" @click="reasonCode = option.code">{{ option.label }}</button>
              </div>
              <p v-if="shown.reasonCode" role="alert" class="text-danger-700">{{ shown.reasonCode }}</p>
              <label class="block space-y-1">
                <span class="flex items-center justify-between"><span class="font-medium text-ink-800">Mô tả tình huống</span><span class="text-xs text-ink-500">{{ reason.trim().length }}/{{ DELAY_REASON_MAX }}</span></span>
                <textarea v-model="reason" rows="4" :maxlength="DELAY_REASON_MAX" aria-required="true" :aria-invalid="!!shown.reason" aria-describedby="delay-reason-hint" placeholder="Ví dụ: phát hiện thêm lỗi bo mạch, cần thêm thời gian sửa" data-testid="delay-reason-text" class="w-full rounded-xl border px-3 py-2 focus:ring-2 focus:ring-brand-600" :class="shown.reason ? 'border-danger-600' : 'border-ink-300'" />
                <span id="delay-reason-hint" class="block text-xs text-ink-600">Ít nhất {{ DELAY_REASON_MIN }} ký tự</span>
              </label>
              <p v-if="shown.reason" role="alert" class="text-danger-700">{{ shown.reason }}</p>
            </fieldset>

            <fieldset :disabled="busy" class="space-y-2">
              <legend class="mb-1 font-semibold text-ink-900">3. Số phút trễ dự kiến</legend>
              <div role="radiogroup" aria-label="Số phút trễ dự kiến" class="grid grid-cols-4 gap-2">
                <button v-for="m in DELAY_MINUTES" :key="m" type="button" role="radio" :aria-checked="minutes === m" :aria-label="`${m} phút`" :data-testid="`delay-minutes-${m}`" class="flex min-h-14 flex-col items-center justify-center rounded-xl border focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-60" :class="minutes === m ? 'border-brand-700 bg-brand-700 text-white' : 'border-ink-200 text-ink-900 hover:bg-ink-50'" @click="minutes = m">
                  <span class="text-lg font-bold leading-6">{{ m }}</span><span class="text-xs" :class="minutes === m ? 'text-white' : 'text-ink-500'">phút</span>
                </button>
              </div>
              <p v-if="shown.minutes" role="alert" class="text-danger-700">{{ shown.minutes }}</p>
            </fieldset>

            <fieldset :disabled="busy" class="space-y-2">
              <legend class="mb-1 font-semibold text-ink-900">4. Ảnh bằng chứng ({{ photos.length }}/{{ DELAY_PHOTO_MAX }})</legend>
              <p class="text-ink-600">Chụp ảnh đơn đang sửa cho thấy lỗi hoặc tiến độ. Ảnh riêng tư, chỉ bạn và quản lý dịch vụ xem được.</p>
              <ul v-if="photos.length" class="grid grid-cols-3 gap-2">
                <li v-for="(photo, index) in photos" :key="photo.url" class="min-w-0">
                  <img :src="photo.url" :alt="`Ảnh bằng chứng ${index + 1}`" class="aspect-square w-full rounded-xl object-cover" />
                  <button type="button" :aria-label="`Xóa ảnh ${index + 1}`" :data-testid="`delay-drop-photo-${index}`" class="flex min-h-11 w-full items-center justify-center gap-1 rounded-lg text-ink-600 transition-colors hover:text-danger-700 focus-visible:ring-2 focus-visible:ring-brand-600" @click="removePhoto(index)"><Trash2 :size="16" aria-hidden="true" />Xóa</button>
                </li>
              </ul>
              <div v-if="photos.length < DELAY_PHOTO_MAX" class="flex flex-wrap gap-2">
                <FhButton variant="secondary" size="md" data-testid="delay-capture" @click="camera = true"><Camera :size="18" aria-hidden="true" />Chụp ảnh</FhButton>
                <FhButton variant="secondary" size="md" @click="fileInput?.click()"><ImagePlus :size="18" aria-hidden="true" />Tải ảnh</FhButton>
              </div>
              <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" multiple class="hidden" aria-label="Chọn ảnh bằng chứng" data-testid="delay-photos" @change="filesChanged" />
              <p v-if="shown.photos" role="alert" class="text-danger-700">{{ shown.photos }}</p>
            </fieldset>

            <label class="flex min-h-11 cursor-pointer items-start gap-3">
              <input v-model="confirmed" type="checkbox" :disabled="busy" data-testid="delay-confirm" class="mt-1 h-4 w-4 shrink-0 accent-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600" />
              <span class="text-ink-800">Tôi xác nhận thông tin và ảnh là thật.</span>
            </label>
            <p v-if="shown.confirm" role="alert" class="text-danger-700">{{ shown.confirm }}</p>

            <p v-if="busy" role="status" class="text-ink-600">Đang tải ảnh và gửi báo cáo…</p>
            <p v-if="sendError" role="alert" class="rounded-xl bg-danger-50 p-3 text-danger-700">{{ sendError }}</p>

            <div v-if="releaseAsk" role="alertdialog" aria-labelledby="delay-release-title" aria-describedby="delay-release-text" class="space-y-2 rounded-xl border border-danger-200 bg-danger-50 p-3" data-testid="delay-release-ask">
              <p id="delay-release-title" class="font-semibold text-ink-900">Nhả đơn này?</p>
              <p id="delay-release-text">Đơn #{{ codeOf(selected.job) }} không còn thuộc bạn, khách sẽ chọn thợ khác. Không bị trừ điểm.</p>
              <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <FhButton variant="secondary" size="md" :disabled="busy" @click="releaseAsk = false">Giữ đơn</FhButton>
                <FhButton variant="danger" size="md" :loading="busy" :disabled="busy" data-testid="delay-release-confirm" @click="release">Nhả đơn</FhButton>
              </div>
            </div>

            <footer class="flex flex-col gap-2">
              <FhButton size="md" :loading="busy" :disabled="busy" data-testid="delay-send-notice" @click="submit">{{ busy ? 'Đang gửi…' : 'Báo trễ cho khách' }}</FhButton>
              <FhButton v-if="mayRelease(selected) && !releaseAsk" variant="secondary" size="md" :disabled="busy" data-testid="delay-release" @click="askRelease">Không kịp, nhả đơn cho khách chọn thợ khác</FhButton>
              <FhButton v-if="editing" variant="secondary" size="md" :disabled="busy" data-testid="delay-keep" @click="editing = false">Giữ báo cáo đã gửi</FhButton>
            </footer>
          </template>
        </section>
      </div>
    </Transition>
    <CameraCapture v-if="camera" mode="product" title="Chụp ảnh bằng chứng" multiple :max-shots="DELAY_PHOTO_MAX - photos.length" @capture="files => addFiles(Array.isArray(files) ? files : [files])" @close="camera = false" />
  </Teleport>
</template>
