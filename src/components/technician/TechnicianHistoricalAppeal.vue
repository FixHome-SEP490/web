<script setup lang="ts">
// L03: on the summary of a cancelled job the technician no longer holds, ask FixHome to review the cancellation
// (POST /support/cases/historical-appeals). This is the only way in (PO default 0.2.2). The appeal then lives in the
// "Hỗ trợ FixHome" tab like any of my cases; an appeal already open for this job is opened instead of a new one.
import { computed, nextTick, onMounted, ref, useId, useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import { MessageSquareWarning } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import WarrantyLinePhotos from './WarrantyLinePhotos.vue';
import { supportCasesApi } from '../../api/support-cases.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import {
  HISTORICAL_APPEAL_ANCHOR,
  SCOPED_RATE_LIMIT_TEXT,
  SCOPED_RETRY_TEXT,
  SCOPED_REUSED_TEXT,
  pendingMySupportNotice,
  scopedCaseFailure,
  type ScopedCaseFailure,
} from '../../utils/my-support-case';

const MIN = 10;
const MAX = 2000;

const props = defineProps<{ orderId: string }>();
const router = useRouter();

const open = ref(false);
const reason = ref('');
const touched = ref(false);
const failure = ref<ScopedCaseFailure | null>(null);
const command = useSupportCommand();
const evidence = useEvidencePhotos(3);
const uid = useId();
const ids = { reason: `appeal-reason-${uid}`, hint: `appeal-hint-${uid}`, error: `appeal-error-${uid}`, counter: `appeal-counter-${uid}` };
const reasonInput = useTemplateRef<HTMLTextAreaElement>('reason-input');
const errorEl = useTemplateRef<HTMLElement>('error-el');

const trimmed = computed(() => reason.value.trim());
const reasonError = computed(() => (touched.value && trimmed.value.length < MIN ? `Nội dung ít nhất ${MIN} ký tự.` : ''));
const fingerprint = computed(() => JSON.stringify([props.orderId, trimmed.value, ...evidence.urls()]));
const blocked = computed(() => command.blockedFingerprint.value === fingerprint.value);

const failureText = computed(() => {
  switch (failure.value) {
    case 'not_found': return 'Không tìm thấy đơn này trong các việc bạn từng nhận.';
    case 'unavailable': return 'Chỉ gửi khiếu nại cho đơn đã hủy mà bạn không còn phụ trách. Đơn bạn đang phụ trách dùng mục báo sự cố của đơn.';
    case 'command_reused': return SCOPED_REUSED_TEXT;
    case 'rate_limited': return SCOPED_RATE_LIMIT_TEXT;
    case 'invalid': return 'Thông tin chưa hợp lệ, kiểm tra lại nội dung và ảnh.';
    case 'forbidden': return 'Tài khoản của bạn hiện không gửi được khiếu nại.';
    case 'open_limit':
    case 'retryable': return SCOPED_RETRY_TEXT;
    default: return '';
  }
});

async function start() {
  open.value = true;
  await nextTick();
  reasonInput.value?.focus();
}

// "Khiếu nại sau hủy ›" on the jobs list lands here with this anchor: the form opens, as on mobile.
const sectionEl = useTemplateRef<HTMLElement>('section-el');
onMounted(() => {
  if (typeof window === 'undefined' || window.location.hash !== `#${HISTORICAL_APPEAL_ANCHOR}`) return;
  sectionEl.value?.scrollIntoView?.({ block: 'start' });
  void start();
});

function cancel() {
  open.value = false;
  touched.value = false;
  failure.value = null;
}

async function submit() {
  touched.value = true;
  if (trimmed.value.length < MIN) {
    reasonInput.value?.focus();
    return;
  }
  if (blocked.value || command.busy.value || evidence.uploading.value) return;
  failure.value = null;
  const text = trimmed.value;
  const photos = evidence.urls();
  let lastError: unknown = null;
  const result = await command.run(fingerprint.value, async (requestId) => {
    try {
      return await supportCasesApi.createHistoricalAppeal({ requestId, serviceOrderId: props.orderId, reason: text, ...(photos.length ? { evidenceRefs: photos } : {}) });
    } catch (error) {
      lastError = error;
      throw error;
    }
  });
  if (result.ok) {
    const { case: found, reused, replayed } = result.value;
    pendingMySupportNotice.value = { caseId: found.id, kind: reused ? 'appeal_reused' : replayed ? 'replayed' : 'created' };
    void router.push({ path: '/tech/messages', query: { tab: 'support', caseId: found.id } });
    return;
  }
  if (result.failure === 'busy' || result.failure === 'blocked') return;
  failure.value = lastError && typeof lastError === 'object' && 'response' in lastError ? scopedCaseFailure(lastError) : 'retryable';
  await nextTick();
  errorEl.value?.focus();
}
</script>

<template>
  <section :id="HISTORICAL_APPEAL_ANCHOR" ref="section-el" class="rounded-[var(--radius-md)] border border-ink-200 p-4" aria-labelledby="historical-appeal-heading" data-testid="historical-appeal">
    <h2 id="historical-appeal-heading" class="flex items-center gap-2 text-sm font-semibold text-ink-900">
      <MessageSquareWarning :size="16" class="shrink-0 text-brand-600" aria-hidden="true" />
      Khiếu nại về việc hủy đơn
    </h2>
    <p class="mt-1 text-sm text-ink-600">Nếu bạn thấy đơn bị hủy chưa đúng, gửi FixHome xem xét lại. Bạn sẽ trao đổi tiếp trong mục Hỗ trợ FixHome.</p>

    <FhButton v-if="!open" class="mt-3" variant="secondary" data-testid="historical-appeal-start" @click="start">Gửi khiếu nại</FhButton>

    <form v-else class="mt-3 space-y-2" novalidate data-testid="historical-appeal-form" @submit.prevent="submit">
      <div class="flex items-baseline justify-between gap-2">
        <label :for="ids.reason" class="text-sm font-semibold text-ink-900">Nội dung khiếu nại <span aria-hidden="true" class="text-danger-600">*</span></label>
        <span :id="ids.counter" class="font-num text-xs" :class="reason.length >= MAX ? 'font-semibold text-danger-700' : 'text-ink-500'">{{ reason.length }}/{{ MAX }}</span>
      </div>
      <textarea
        :id="ids.reason"
        ref="reason-input"
        v-model="reason"
        rows="4"
        :maxlength="MAX"
        required
        class="block w-full resize-y rounded-[var(--radius-sm)] border bg-white px-3 py-2.5 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        :class="reasonError ? 'border-danger-500' : 'border-ink-200'"
        placeholder="Ví dụ: tôi đã đến đúng giờ nhưng đơn bị hủy"
        :aria-invalid="reasonError ? 'true' : undefined"
        :aria-describedby="[reasonError ? ids.error : '', ids.hint, ids.counter].filter(Boolean).join(' ')"
        data-testid="historical-appeal-reason"
      />
      <p v-if="reasonError" :id="ids.error" class="text-xs font-medium text-danger-700">{{ reasonError }}</p>
      <p :id="ids.hint" class="text-xs text-ink-600">Nội dung này là tin nhắn đầu tiên gửi FixHome. Nội dung chỉ gửi tới FixHome, khách hàng không xem được.</p>
      <div data-testid="historical-appeal-photos">
        <WarrantyLinePhotos :evidence="evidence" line-name="khiếu nại" hint="Ảnh minh chứng (không bắt buộc, tối đa 3 ảnh)" :disabled="command.busy.value" />
        <p v-if="evidence.uploading.value" role="status" class="mt-1 text-xs text-ink-600">Đang tải ảnh lên, vui lòng chờ xong rồi gửi.</p>
      </div>
      <p class="text-xs text-ink-600" data-testid="historical-appeal-one-open">Mỗi đơn chỉ có một khiếu nại đang mở. Nếu bạn đã gửi trước đó, ứng dụng mở lại khiếu nại đó<template v-if="evidence.photos.value.length"> và không thêm ảnh ở đây vào</template>.</p>
      <p
        v-if="failureText"
        ref="error-el"
        tabindex="-1"
        role="alert"
        class="rounded-[var(--radius-sm)] bg-danger-50 p-3 text-sm font-medium text-danger-700 focus:outline-none"
        data-testid="historical-appeal-error"
      >{{ failureText }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <FhButton variant="ghost" :disabled="command.busy.value" @click="cancel">Hủy</FhButton>
        <FhButton type="submit" :loading="command.busy.value" :disabled="blocked || evidence.uploading.value" data-testid="historical-appeal-submit">
          {{ command.busy.value ? 'Đang gửi…' : failure === 'retryable' ? 'Gửi lại' : 'Gửi khiếu nại' }}
        </FhButton>
      </div>
    </form>
  </section>
</template>
