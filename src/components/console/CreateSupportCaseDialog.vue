<script setup lang="ts">
// B1: a service manager opens a support case from an order (a call from the customer or the technician, or
// something the manager noticed). The server either creates the case or returns the one already open for the
// same order and type. The order itself is never changed here.
import { computed, nextTick, ref, useId, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { consoleField, consoleLabel, consoleTextarea } from './console-ui';
import { getHttpStatus } from '../../api/client';
import {
  MANAGER_OPENABLE_CASE_TYPES,
  SUPPORT_CASE_CONTACT_SOURCES,
  SupportCaseContractError,
  supportCasesApi,
  type ManagerOpenableCaseType,
  type OpenCaseFromOrderResult,
  type SupportCaseContactSource,
} from '../../api/support-cases.api';
import { MANAGER_CASE_TYPE_LABELS, CONTACT_SOURCE_LABELS } from '../../pages/console/support-cases.utils';

const props = defineProps<{
  open: boolean;
  orderId: string;
  /** One line that names the order: service, customer, status. */
  orderSummary: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'created', result: OpenCaseFromOrderResult): void;
  /** The server has no such route yet: the page hides the entry. */
  (e: 'unavailable'): void;
  /** A failure that also closes the form; the page shows it. */
  (e: 'notice', text: string): void;
}>();

const REASON_MIN = 10;
const REASON_MAX = 2000;
const DESCRIPTION_MAX = 5000;

const titleId = `create-case-title-${useId()}`;
const contactSource = ref<SupportCaseContactSource>('customer_call');
const caseType = ref<ManagerOpenableCaseType>('arrival_abnormal');
const reason = ref('');
const description = ref('');
const isUrgent = ref(false);
const submitting = ref(false);
const error = ref('');
const reasonField = ref<HTMLTextAreaElement | null>(null);

// One requestId per form content: a retry of the same content reuses it, so a lost response never opens a
// second case; any change of the content, or a 409, takes a new one.
let requestId = '';
let requestFor = '';

const reasonLength = computed(() => reason.value.trim().length);
const descriptionLength = computed(() => description.value.trim().length);
const reasonInvalid = computed(() => reasonLength.value < REASON_MIN || reasonLength.value > REASON_MAX);
const canSubmit = computed(() => !submitting.value && !reasonInvalid.value && descriptionLength.value <= DESCRIPTION_MAX);

function reset() {
  contactSource.value = 'customer_call';
  caseType.value = 'arrival_abnormal';
  reason.value = '';
  description.value = '';
  isUrgent.value = false;
  error.value = '';
  requestId = '';
  requestFor = '';
}

watch(() => props.open, (open) => {
  if (!open) return;
  reset();
  void nextTick(() => reasonField.value?.focus());
});

function close() {
  if (submitting.value) return;
  emit('close');
}

function signature(): string {
  return JSON.stringify([props.orderId, contactSource.value, caseType.value, reason.value.trim(), description.value.trim(), isUrgent.value]);
}

function failureMessage(failure: unknown): { text: string; closeAfter?: boolean; unavailable?: boolean; newId?: boolean } {
  if (failure instanceof SupportCaseContractError) return { text: 'Máy chủ trả kết quả không hợp lệ. Bấm “Xem yêu cầu liên quan” để kiểm tra trước khi gửi lại.' };
  const status = getHttpStatus(failure);
  const body = (failure as { response?: { data?: { message?: unknown; error?: { code?: unknown } } } } | null)?.response?.data;
  const code = typeof body?.error?.code === 'string' ? body.error.code : '';
  const message = typeof body?.message === 'string' ? body.message : '';
  if (status === 404 && /cannot post/i.test(message) && code !== 'NOT_FOUND') {
    return { text: 'Chức năng tạo hồ sơ chưa bật trên máy chủ.', closeAfter: true, unavailable: true };
  }
  if (status === 404) return { text: 'Không tìm thấy đơn.', closeAfter: true };
  if (status === 403) return { text: 'Bạn không có quyền tạo hồ sơ.', closeAfter: true };
  if (status === 409) return { text: 'Yêu cầu này đã được gửi với nội dung khác. Kiểm tra lại rồi gửi lại.', newId: true };
  if (status === 400) return { text: `Thông tin chưa hợp lệ. Lý do cần ${REASON_MIN}–${REASON_MAX} ký tự, mô tả tối đa ${DESCRIPTION_MAX} ký tự.` };
  if (status === 401) return { text: 'Phiên đăng nhập đã hết hạn.', closeAfter: true };
  return { text: 'Chưa tạo được hồ sơ. Bấm Thử lại; hồ sơ sẽ không bị tạo hai lần.' };
}

async function submit() {
  if (!canSubmit.value) return;
  const current = signature();
  if (!requestId || requestFor !== current) {
    requestId = globalThis.crypto.randomUUID();
    requestFor = current;
  }
  submitting.value = true;
  error.value = '';
  try {
    const result = await supportCasesApi.openFromOrder({
      requestId,
      serviceOrderId: props.orderId,
      caseType: caseType.value,
      contactSource: contactSource.value,
      reason: reason.value,
      ...(description.value.trim() ? { description: description.value } : {}),
      ...(isUrgent.value ? { isUrgent: true } : {}),
    });
    submitting.value = false;
    emit('created', result);
  } catch (failure) {
    submitting.value = false;
    const outcome = failureMessage(failure);
    if (outcome.newId) requestFor = '';
    if (outcome.unavailable) emit('unavailable');
    if (outcome.closeAfter) {
      emit('notice', outcome.text);
      emit('close');
      return;
    }
    error.value = outcome.text;
  }
}

const retrying = computed(() => !!error.value && !!requestId && requestFor === signature());
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div
        v-if="open"
        class="fixed inset-0 z-[60] flex items-stretch justify-center bg-ink-950/50 backdrop-blur-[1px] sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        data-testid="create-support-case-dialog"
        @click.self="close"
        @keydown.esc="close"
      >
        <form
          class="flex w-full flex-col overflow-hidden bg-white shadow-(--shadow-e3) sm:max-h-[90vh] sm:max-w-[560px] sm:rounded-[var(--radius-lg)] sm:border sm:border-ink-200"
          novalidate
          @submit.prevent="submit"
        >
          <header class="flex items-start justify-between gap-3 border-b border-ink-200/80 px-5 py-4">
            <div class="min-w-0">
              <h2 :id="titleId" class="text-base font-semibold text-ink-900">Ghi nhận cuộc gọi cho đơn</h2>
              <p class="mt-0.5 text-xs text-ink-600 [overflow-wrap:anywhere]">{{ orderSummary }}</p>
            </div>
            <button
              type="button"
              class="min-h-11 min-w-11 cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900 focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đóng"
              :disabled="submitting"
              @click="close"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <fieldset :disabled="submitting" class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <fieldset class="space-y-2">
              <legend class="text-sm font-medium text-ink-700">Ai báo vấn đề? <span class="text-danger-700" aria-hidden="true">*</span></legend>
              <div class="grid grid-cols-1 gap-1 sm:grid-cols-2">
                <label v-for="source in SUPPORT_CASE_CONTACT_SOURCES" :key="source" class="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-800">
                  <input v-model="contactSource" type="radio" name="contact-source" :value="source" class="size-4 accent-brand-600" :data-testid="`contact-source-${source}`" />
                  {{ CONTACT_SOURCE_LABELS[source] }}
                </label>
              </div>
            </fieldset>

            <label :class="consoleLabel">
              <span>Loại vấn đề <span class="text-danger-700" aria-hidden="true">*</span></span>
              <select v-model="caseType" :class="[consoleField, 'h-11 w-full']" data-testid="create-case-type">
                <option v-for="type in MANAGER_OPENABLE_CASE_TYPES" :key="type" :value="type">{{ MANAGER_CASE_TYPE_LABELS[type] }}</option>
              </select>
            </label>

            <label :class="consoleLabel">
              <span>Lý do <span class="text-danger-700" aria-hidden="true">*</span> <span class="font-normal text-ink-500">({{ REASON_MIN }}–{{ REASON_MAX }} ký tự)</span></span>
              <textarea
                ref="reasonField"
                v-model="reason"
                :class="consoleTextarea"
                rows="3"
                :maxlength="REASON_MAX"
                required
                aria-describedby="create-case-reason-count"
                data-testid="create-case-reason"
              />
              <span id="create-case-reason-count" class="font-num text-xs font-normal" :class="reason && reasonInvalid ? 'text-danger-700' : 'text-ink-500'">
                {{ reasonLength }}/{{ REASON_MAX }}<template v-if="reason && reasonLength < REASON_MIN"> · cần ít nhất {{ REASON_MIN }} ký tự</template>
              </span>
            </label>

            <label :class="consoleLabel">
              <span>Mô tả thêm <span class="font-normal text-ink-500">(không bắt buộc, tối đa {{ DESCRIPTION_MAX }} ký tự)</span></span>
              <textarea v-model="description" :class="consoleTextarea" rows="3" :maxlength="DESCRIPTION_MAX" data-testid="create-case-description" />
            </label>

            <label class="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-800">
              <input v-model="isUrgent" type="checkbox" class="size-4 accent-brand-600" data-testid="create-case-urgent" />
              Cần xử lý gấp
            </label>

            <p class="text-sm text-ink-600">Hồ sơ mới chưa có người nhận. Bạn nhận phụ trách ở bước sau.</p>
            <p v-if="error" role="alert" class="text-sm text-danger-700" data-testid="create-case-error">{{ error }}</p>
          </fieldset>

          <footer class="flex flex-col-reverse gap-2 border-t border-ink-200/80 px-5 py-4 sm:flex-row sm:justify-end">
            <FhButton type="button" variant="secondary" class="w-full sm:w-auto" :disabled="submitting" @click="close">Huỷ</FhButton>
            <FhButton type="submit" class="w-full sm:w-auto" :loading="submitting" :disabled="!canSubmit" data-testid="create-case-submit">
              {{ submitting ? 'Đang ghi nhận…' : retrying ? 'Thử lại' : 'Ghi nhận' }}
            </FhButton>
          </footer>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>
