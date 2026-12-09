<script setup lang="ts">
import { computed, ref } from 'vue';
import { Camera, PackageCheck, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { partRequestsApi, type FaultyPartStatus } from '../../api/part-requests.api';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  faultyPartStatusLabels,
  faultyPartStatusTones,
  faultyReceivedText,
  faultyToneClasses,
  owedFaultyLines,
} from '../../utils/warranty-claim';

/** The faulty part of a warranty request: the technician hands it in here (warranty detail, parts section, returns page). */
const props = defineProps<{
  request: {
    id: string;
    status: string;
    faultyReturnDueAt?: string | null;
    faultyReturnedAt?: string | null;
    faultyReturnChargedAt?: string | null;
    items?: { id: string; name?: string; partNameSnapshot?: string; quantity: number; usageStatus?: string | null; faultyStatus?: FaultyPartStatus | null; faultyReceivedQty?: number }[];
  };
}>();
const emit = defineEmits<{ (e: 'returned'): void }>();

const lines = computed(() => owedFaultyLines(props.request.items));
const visible = computed(() => ['received', 'completed'].includes(String(props.request.status).toLowerCase()) && (!props.request.items?.length || lines.value.length > 0));
// Only the manager counting units in stops the clock, so a reported hand-in is still overdue until then.
const missing = computed(() => !lines.value.length || lines.value.some((item) => ['awaiting', 'partial'].includes(item.faultyStatus ?? 'awaiting')));
const overdue = computed(() => missing.value && !!props.request.faultyReturnDueAt && new Date(props.request.faultyReturnDueAt).getTime() < Date.now());

const evidence = useEvidencePhotos();
const note = ref('');
const formOpen = ref(false);
const busy = ref(false);
const error = ref('');

async function submit() {
  if (busy.value || evidence.uploading.value) return;
  busy.value = true;
  error.value = '';
  try {
    await partRequestsApi.returnFaultyPart(props.request.id, {
      ...(note.value.trim() ? { note: note.value.trim() } : {}),
      ...(evidence.photos.value.length ? { evidenceRefs: evidence.urls() } : {}),
    });
    formOpen.value = false;
    note.value = '';
    evidence.reset();
    emit('returned');
  } catch (reason) {
    error.value = getSupportErrorMessage(reason, 'Không ghi nhận được. Vui lòng thử lại.');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    v-if="visible"
    class="rounded-2xl border p-5 shadow-(--shadow-e1) space-y-3"
    :class="overdue ? 'bg-danger-50/40 border-danger-200' : 'bg-white border-ink-200/80'"
    data-testid="faulty-part-return"
  >
    <h2 class="text-base font-semibold text-ink-900">Nộp linh kiện hỏng về kho</h2>
    <template v-if="request.faultyReturnedAt">
      <p class="text-ink-700 leading-relaxed">
        Đã nộp lúc <span class="font-num font-medium text-ink-900">{{ formatDateTimeVN(request.faultyReturnedAt) }}</span>.
        <template v-if="missing">Chờ kho xác nhận đã nhận linh kiện hỏng.</template>
        <template v-else>Kho đã nhận đủ linh kiện hỏng.</template>
      </p>
      <p v-if="request.faultyReturnChargedAt && missing" class="text-danger-700 font-medium leading-relaxed">
        Quá hạn nộp nên giá phần chưa được kho nhận đã bị trừ vào ví. Kho nhận linh kiện sẽ hoàn lại phần tương ứng.
      </p>
      <ul class="divide-y divide-ink-100 rounded-xl border border-ink-200" data-testid="faulty-line-status">
        <li v-for="item in lines" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
          <span class="min-w-0 break-words font-medium text-ink-900">{{ item.name ?? item.partNameSnapshot }}</span>
          <span v-if="item.faultyStatus" class="flex flex-wrap items-center gap-2">
            <span class="inline-flex rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-medium" :class="faultyToneClasses[faultyPartStatusTones[item.faultyStatus]]">{{ faultyPartStatusLabels[item.faultyStatus] }}</span>
            <span class="font-num text-xs text-ink-600">{{ faultyReceivedText(item) }}</span>
          </span>
        </li>
      </ul>
    </template>
    <template v-else>
      <p :class="overdue ? 'text-danger-700 font-medium' : 'text-ink-700'" class="leading-relaxed">
        <template v-if="request.faultyReturnChargedAt">Quá hạn nộp nên giá linh kiện chưa được kho nhận đã bị trừ vào ví. Kho nhận linh kiện sẽ hoàn lại phần tương ứng.</template>
        <template v-else-if="overdue">Đã quá hạn nộp. Giá linh kiện thay thế sẽ bị trừ vào ví.</template>
        <template v-else>Hạn nộp: <span class="font-num font-semibold text-ink-900">{{ request.faultyReturnDueAt ? formatDateTimeVN(request.faultyReturnDueAt) : '' }}</span>. Quá hạn, giá linh kiện thay thế sẽ bị trừ vào ví.</template>
      </p>
      <FhButton v-if="!formOpen" variant="secondary" size="md" block data-testid="faulty-return-open" @click="formOpen = true">
        <PackageCheck :size="16" aria-hidden="true" /> Đã nộp linh kiện hỏng
      </FhButton>
      <form v-else class="space-y-3" data-testid="faulty-return-form" @submit.prevent="submit">
        <div>
          <label for="faulty-return-note" class="block text-xs font-medium text-ink-700 mb-1">Ghi chú (không bắt buộc)</label>
          <input id="faulty-return-note" v-model="note" type="text" maxlength="500" placeholder="Ví dụ: đã giao cho thủ kho chiều nay" class="h-10 w-full rounded-xl border border-ink-300 bg-white px-3 text-sm text-ink-900 focus:border-brand-600 focus:outline-none" />
        </div>
        <div class="space-y-2">
          <span class="text-xs font-medium text-ink-700">Ảnh linh kiện đã nộp (không bắt buộc, tối đa {{ evidence.maxPhotos }} ảnh)</span>
          <div class="flex flex-wrap items-center gap-2">
            <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
              <img :src="photo.url" :alt="photo.name" class="w-20 h-20 object-cover rounded-xl border border-ink-200" />
              <button type="button" class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center" :aria-label="`Bỏ ảnh ${photo.name}`" @click="evidence.remove(index)">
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
        <p v-if="error || evidence.error.value" role="alert" class="text-xs text-danger-700">{{ error || evidence.error.value }}</p>
        <div class="flex gap-2">
          <FhButton variant="ghost" size="md" class="flex-1" :disabled="busy" @click="formOpen = false">Hủy</FhButton>
          <FhButton type="submit" variant="primary" size="md" class="flex-1" :loading="busy" :disabled="busy || evidence.uploading.value" data-testid="faulty-return-submit">Xác nhận đã nộp</FhButton>
        </div>
      </form>
    </template>
  </section>
</template>
