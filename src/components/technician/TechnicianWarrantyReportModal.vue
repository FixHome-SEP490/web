<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { warrantyClaimsApi, type WarrantyUnavailableReason } from '../../api/warranty-claims.api';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';

/** `unavailable`: the technician cannot come (before setting out). `unfixable`: the item cannot be fixed. Same rules as the app. */
export type WarrantyReportMode = 'unavailable' | 'unfixable';

const props = defineProps<{ claimId: string; mode: WarrantyReportMode | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done'): void }>();

const REASONS: { value: WarrantyUnavailableReason; label: string }[] = [
  { value: 'busy', label: 'Đang bận việc khác' },
  { value: 'sick', label: 'Bị ốm' },
  { value: 'on_leave', label: 'Đang nghỉ phép' },
  { value: 'other', label: 'Lý do khác' },
];
const MIN_NOTE = 10;
const MAX_NOTE = 500;

const reason = ref<WarrantyUnavailableReason>('busy');
const note = ref('');
const evidence = useEvidencePhotos(3);
const submitting = ref(false);
const error = ref('');

// A new opening starts empty: nothing typed for one report carries over to the other.
watch(() => props.mode, (mode) => {
  if (!mode) return;
  reason.value = 'busy';
  note.value = '';
  evidence.photos.value = [];
  error.value = '';
});

const unfixable = computed(() => props.mode === 'unfixable');
const title = computed(() => (unfixable.value ? 'Báo không khắc phục được' : 'Báo không đến được'));
const canSend = computed(() => !submitting.value && !evidence.uploading.value
  && note.value.trim().length >= MIN_NOTE && evidence.photos.value.length >= 1);
const hint = computed(() => {
  if (evidence.uploading.value) return 'Đang tải ảnh lên, vui lòng chờ xong rồi gửi.';
  if (note.value.trim().length < MIN_NOTE) return `Mô tả ngắn gọn chuyện gì xảy ra (tối thiểu ${MIN_NOTE} ký tự).`;
  if (!evidence.photos.value.length) return 'Đính kèm ít nhất 1 ảnh làm bằng chứng.';
  return '';
});

function close() {
  if (submitting.value) return;
  emit('close');
}

async function send() {
  if (!canSend.value || !props.mode) return;
  submitting.value = true;
  error.value = '';
  const evidenceRefs = evidence.photos.value.map((photo) => photo.url);
  try {
    if (props.mode === 'unfixable') await warrantyClaimsApi.reportUnfixable(props.claimId, { note: note.value, evidenceRefs });
    else await warrantyClaimsApi.reportUnavailable(props.claimId, { reason: reason.value, note: note.value, evidenceRefs });
    emit('done');
  } catch (reasonError) {
    error.value = getSupportErrorMessage(reasonError, unfixable.value ? 'Chưa gửi được báo cáo. Vui lòng thử lại.' : 'Chưa gửi được lý do. Vui lòng thử lại.');
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Transition name="fh-modal">
    <div
      v-if="mode"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-900/50 backdrop-blur-xs sm:p-4"
      @keydown.esc="close"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="warranty-report-title"
        class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-(--shadow-e3) max-h-[90dvh] overflow-y-auto overscroll-contain"
        :data-testid="`warranty-report-${mode}`"
      >
        <div class="flex items-center justify-between">
          <h3 id="warranty-report-title" class="text-base font-bold text-ink-900">{{ title }}</h3>
          <button type="button" class="w-9 h-9 -mr-1.5 rounded-xl text-ink-500 hover:bg-ink-100 hover:text-ink-700 flex items-center justify-center transition-colors" aria-label="Đóng" :disabled="submitting" @click="close">
            <X :size="18" />
          </button>
        </div>

        <p v-if="unfixable" class="text-xs leading-relaxed text-ink-600">
          Quản lý dịch vụ sẽ giao yêu cầu cho kỹ thuật viên khác. Chỉ khi cả hai đều không sửa được thì khách mới được hoàn tiền. Nếu yêu cầu được giao lại, phần tiền công ứng trước cho kỹ thuật viên mới (tối đa theo mức quy định) sẽ trừ vào ví của bạn.
        </p>
        <p v-else class="text-xs leading-relaxed text-ink-600">
          Quản lý dịch vụ sẽ xem lý do. Nếu hợp lệ, khách chọn lại buổi hẹn với bạn và bạn không bị trừ điểm. Nếu không, yêu cầu có thể giao cho kỹ thuật viên khác.
        </p>

        <fieldset v-if="!unfixable" class="space-y-2">
          <legend class="text-xs font-medium text-ink-700">Lý do</legend>
          <label
            v-for="item in REASONS"
            :key="item.value"
            class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm"
            :class="reason === item.value ? 'border-brand-500 bg-brand-50/50 font-semibold text-brand-700' : 'border-ink-200 text-ink-800'"
          >
            <input v-model="reason" type="radio" name="warranty-unavailable-reason" :value="item.value" :disabled="submitting" class="accent-brand-600" />
            {{ item.label }}
          </label>
        </fieldset>

        <div class="space-y-1.5">
          <label for="warranty-report-note" class="text-xs font-medium text-ink-700">Mô tả</label>
          <textarea
            id="warranty-report-note"
            v-model="note"
            rows="3"
            :maxlength="MAX_NOTE"
            :disabled="submitting"
            placeholder="Mô tả ngắn gọn chuyện gì xảy ra (tối thiểu 10 ký tự)"
            class="w-full rounded-xl border border-ink-300 bg-white p-3 text-sm text-ink-900 focus-visible:border-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
          ></textarea>
        </div>

        <div class="space-y-2">
          <p class="text-xs text-ink-600">
            {{ unfixable
              ? 'Đính kèm ít nhất một ảnh làm bằng chứng: ảnh hỏng hóc, linh kiện không thay được...'
              : 'Đính kèm ít nhất một ảnh làm bằng chứng: giấy khám, đơn nghỉ phép, ảnh chụp công việc đang làm...' }}
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
              <img :src="photo.url" :alt="photo.name" class="h-20 w-20 rounded-xl border border-ink-200 object-cover" />
              <button
                type="button"
                class="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-ink-300 bg-white disabled:opacity-50"
                :aria-label="`Bỏ ảnh ${photo.name}`"
                :disabled="evidence.uploading.value || submitting"
                @click="evidence.remove(index)"
              >
                <X :size="12" />
              </button>
            </div>
            <label
              v-if="evidence.photos.value.length < evidence.maxPhotos"
              class="inline-flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-ink-300 text-ink-500 transition-colors focus-within:ring-2 focus-within:ring-brand-500 hover:border-brand-500 hover:bg-brand-50/30 hover:text-brand-600"
              :class="{ 'pointer-events-none opacity-60': evidence.uploading.value || submitting }"
            >
              <Camera :size="20" />
              <span class="mt-1 text-xs">{{ evidence.uploading.value ? 'Đang tải…' : 'Thêm ảnh' }}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple class="sr-only" :disabled="evidence.uploading.value || submitting" aria-label="Thêm ảnh bằng chứng" @change="evidence.pick" />
            </label>
          </div>
        </div>

        <p v-if="error || evidence.error.value" role="alert" class="text-xs text-danger-700">{{ error || evidence.error.value }}</p>
        <p v-else-if="hint" class="text-xs text-ink-600" data-testid="warranty-report-hint">{{ hint }}</p>

        <div class="flex gap-2 pt-1">
          <FhButton variant="primary" size="sm" class="flex-1" :loading="submitting" :disabled="!canSend" data-testid="warranty-report-send" @click="send">Gửi cho quản lý</FhButton>
          <FhButton variant="secondary" size="sm" class="flex-1" :disabled="submitting" @click="close">Đóng</FhButton>
        </div>
      </div>
    </div>
  </Transition>
</template>
