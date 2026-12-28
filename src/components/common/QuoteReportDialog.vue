<script setup lang="ts">
// "Báo giá không hợp lý" (customer) and "Báo SM xem xét" (technician after a refusal): a required reason,
// the lines it is about and up to three photos. The same form reports an additional cost (SM-03).
// One request id per content, so a resend never opens a second case.
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhMoney from '../FhMoney.vue';
import WarrantyLinePhotos from '../technician/WarrantyLinePhotos.vue';
import { quoteDisputeApi, type QuoteDisputeTarget, type QuoteReportResult } from '../../api/quote-dispute.api';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { userFacingError } from '../../utils/user-facing-error';

const props = withDefaults(defineProps<{
  open: boolean;
  /** The quotation, or the additional cost when `target` says so. */
  quotationId: string;
  target?: QuoteDisputeTarget;
  audience?: 'customer' | 'technician';
  items?: Array<{ id?: string; description: string; lineTotal: number }>;
}>(), { audience: 'customer', target: 'INITIAL_QUOTATION', items: () => [] });
const emit = defineEmits<{ close: []; reported: [result: QuoteReportResult] }>();

const MIN = 10;
const MAX = 500;
const uid = useId();
const root = useTemplateRef<HTMLElement>('report-dialog');
const reason = ref('');
const picked = ref<string[]>([]);
const sending = ref(false);
const error = ref('');
const evidence = useEvidencePhotos(3);
let request: { id: string; content: string } | null = null;

const close = () => { if (!sending.value) emit('close'); };
const { onDialogKeydown } = useDialogFocus(root, () => props.open, close);
const choosable = computed(() => props.items.filter((item): item is { id: string; description: string; lineTotal: number } => !!item.id));
const extraCost = computed(() => props.target === 'ADDITIONAL_COST');
const title = computed(() => (props.audience === 'technician' ? 'Báo SM xem xét' : extraCost.value ? 'Báo chi phí phát sinh không hợp lý' : 'Báo giá không hợp lý'));
const intro = computed(() => {
  if (extraCost.value) {
    return props.audience === 'customer'
      ? 'Quản lý dịch vụ sẽ xem khoản này và phản hồi. Trong lúc chờ, bạn chưa cần đồng ý hay từ chối. Phần việc đã duyệt vẫn tiếp tục.'
      : 'Quản lý dịch vụ sẽ xem khoản đã bị từ chối và phản hồi cho bạn. Đơn vẫn tiếp tục với phần đã duyệt.';
  }
  return props.audience === 'customer'
    ? 'Quản lý dịch vụ sẽ xem báo giá và phản hồi. Trong lúc chờ, bạn chưa cần duyệt hay từ chối.'
    : 'Quản lý dịch vụ sẽ xem báo giá đã bị từ chối và phản hồi cho bạn.';
});
const length = computed(() => reason.value.trim().length);
const canSend = computed(() => length.value >= MIN && length.value <= MAX && !sending.value && !evidence.uploading.value);

watch(() => [props.open, props.quotationId], ([open], previous) => {
  // Kept after a failed send or an accidental close; cleared only for another quotation.
  if (previous && previous[1] !== props.quotationId) {
    reason.value = '';
    picked.value = [];
    evidence.reset();
    request = null;
  }
  if (open) error.value = '';
});

async function send() {
  if (!canSend.value) return;
  const body = {
    reason: reason.value.trim(),
    ...(picked.value.length ? { itemIds: [...picked.value] } : {}),
    ...(evidence.urls().length ? { evidenceRefs: evidence.urls() } : {}),
  };
  const content = JSON.stringify([props.quotationId, body]);
  if (request?.content !== content) request = { id: crypto.randomUUID(), content };
  sending.value = true;
  error.value = '';
  try {
    const result = await quoteDisputeApi.report(props.quotationId, { requestId: request.id, ...body }, props.target);
    request = null;
    reason.value = '';
    picked.value = [];
    evidence.reset();
    emit('reported', result);
  } catch (failure) {
    error.value = userFacingError(failure, 'Chưa gửi được yêu cầu. Nội dung vẫn được giữ, vui lòng thử lại.');
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div v-if="open" class="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/60 p-0 sm:items-center sm:p-4">
        <form
          ref="report-dialog"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="`${uid}-title`"
          class="fh-modal-panel flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-2xl border border-ink-200 bg-white text-sm shadow-(--shadow-e3) sm:rounded-lg"
          data-testid="quote-report-dialog"
          @keydown="onDialogKeydown"
          @submit.prevent="send"
        >
          <header class="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-4">
            <h2 :id="`${uid}-title`" class="text-h2 font-semibold text-ink-900">{{ title }}</h2>
            <button type="button" aria-label="Đóng" :disabled="sending" class="rounded p-1 text-ink-500 hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="close"><X :size="20" aria-hidden="true" /></button>
          </header>
          <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <p class="text-pretty text-ink-700">
              {{ intro }}
            </p>
            <label class="block space-y-1.5">
              <span class="font-medium text-ink-800">Lý do (bắt buộc)</span>
              <textarea v-model="reason" data-autofocus rows="4" :maxlength="MAX" :disabled="sending" required class="w-full rounded-xl border border-ink-300 p-3 text-sm text-ink-900 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="quote-report-reason" />
              <span class="flex justify-between text-xs text-ink-500"><span>Từ {{ MIN }} đến {{ MAX }} ký tự</span><span class="font-num">{{ length }}/{{ MAX }}</span></span>
            </label>
            <fieldset v-if="choosable.length" :disabled="sending" class="space-y-1">
              <legend class="font-medium text-ink-800">Hạng mục cần xem lại (không bắt buộc)</legend>
              <label v-for="item in choosable" :key="item.id" class="flex min-h-11 cursor-pointer items-center gap-3">
                <input v-model="picked" type="checkbox" :value="item.id" class="h-4 w-4 shrink-0 accent-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600" data-testid="quote-report-item" />
                <span class="min-w-0 flex-1 break-words text-ink-800">{{ item.description }}</span>
                <span class="whitespace-nowrap font-num text-ink-600"><FhMoney :amount="item.lineTotal" /></span>
              </label>
            </fieldset>
            <WarrantyLinePhotos :evidence="evidence" line-name="yêu cầu xem xét" hint="Ảnh (không bắt buộc, tối đa 3 ảnh)" :disabled="sending" />
            <p v-if="error" role="alert" class="text-danger-700" data-testid="quote-report-error">{{ error }}</p>
          </div>
          <footer class="flex justify-end gap-3 border-t border-ink-100 px-5 py-4">
            <FhButton type="button" variant="secondary" size="md" :disabled="sending" @click="close">Quay lại</FhButton>
            <FhButton type="submit" size="md" :loading="sending" :disabled="!canSend" data-testid="quote-report-send">Gửi yêu cầu</FhButton>
          </footer>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>
