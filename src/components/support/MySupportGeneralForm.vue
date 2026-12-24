<script setup lang="ts">
// N01 "Liên hệ hỗ trợ FixHome": opens a general case (POST /support/cases/general) with a topic and a message; the
// message is also the first chat message. The server takes no order and no picture for a general case (contract
// 123187d), so the form asks for neither. One requestId per content: sending the same content again after a lost
// answer is safe, changed content is a new request. Nothing is sent again without the person pressing the button.
import { computed, nextTick, onMounted, ref, useId, useTemplateRef } from 'vue';
import { Info } from 'lucide-vue-next';
import FhBackLink from '../FhBackLink.vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { supportCasesApi, type ScopedCaseResult, type SupportGeneralCategory } from '../../api/support-cases.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import {
  GENERAL_CATEGORY_LABELS,
  SCOPED_RATE_LIMIT_TEXT,
  SCOPED_RETRY_TEXT,
  SCOPED_REUSED_TEXT,
  generalCategoryOptions,
  scopedCaseFailure,
  type ScopedCaseFailure,
} from '../../utils/my-support-case';
import type { ComplaintRole } from '../../utils/order-complaint';

const MIN = 10;
const MAX = 2000;

const props = defineProps<{ role: ComplaintRole; initialCategory?: SupportGeneralCategory | null }>();
const emit = defineEmits<{
  (e: 'created', value: ScopedCaseResult): void;
  (e: 'cancel'): void;
  /** Full: go and read the open requests instead. */
  (e: 'show-open'): void;
}>();

const options = computed(() => generalCategoryOptions(props.role));
const category = ref<SupportGeneralCategory | null>(
  props.initialCategory && generalCategoryOptions(props.role).includes(props.initialCategory) ? props.initialCategory : null,
);
const message = ref('');
const touched = ref(false);
const failure = ref<ScopedCaseFailure | null>(null);
const confirmLeave = ref(false);
const command = useSupportCommand();

const uid = useId();
const ids = {
  legend: `general-category-${uid}`,
  categoryError: `general-category-error-${uid}`,
  message: `general-message-${uid}`,
  messageHint: `general-message-hint-${uid}`,
  messageError: `general-message-error-${uid}`,
  counter: `general-message-counter-${uid}`,
  limit: `general-limit-${uid}`,
};
const categoryGroup = useTemplateRef<HTMLElement>('category-group');
const messageInput = useTemplateRef<HTMLTextAreaElement>('message-input');
const formError = useTemplateRef<HTMLElement>('form-error');
const heading = useTemplateRef<HTMLElement>('heading');
onMounted(() => heading.value?.focus());

const trimmed = computed(() => message.value.trim());
const categoryError = computed(() => (touched.value && !category.value ? 'Chọn nhóm vấn đề.' : ''));
const messageError = computed(() => (touched.value && trimmed.value.length < MIN ? `Mô tả ít nhất ${MIN} ký tự.` : ''));
const fingerprint = computed(() => JSON.stringify([category.value, trimmed.value]));
const blocked = computed(() => command.blockedFingerprint.value === fingerprint.value);
const dirty = computed(() => !!trimmed.value);
const remaining = computed(() => MAX - message.value.length);

const failureText = computed(() => {
  switch (failure.value) {
    case 'open_limit': return '';
    case 'command_reused': return SCOPED_REUSED_TEXT;
    case 'rate_limited': return SCOPED_RATE_LIMIT_TEXT;
    case 'invalid': return 'Thông tin chưa hợp lệ, kiểm tra lại các ô có dấu *.';
    case 'forbidden': return 'Tài khoản của bạn hiện không gửi được yêu cầu hỗ trợ.';
    case 'not_found':
    case 'unavailable':
    case 'retryable': return SCOPED_RETRY_TEXT;
    default: return '';
  }
});

async function submit() {
  touched.value = true;
  if (!category.value) {
    categoryGroup.value?.querySelector<HTMLInputElement>('input')?.focus();
    return;
  }
  if (trimmed.value.length < MIN) {
    messageInput.value?.focus();
    return;
  }
  if (blocked.value || command.busy.value) return;
  failure.value = null;
  const picked = category.value;
  const text = trimmed.value;
  let lastError: unknown = null;
  const result = await command.run(fingerprint.value, async (requestId) => {
    try {
      return await supportCasesApi.createGeneral({ requestId, category: picked, message: text });
    } catch (error) {
      lastError = error;
      throw error;
    }
  });
  if (result.ok) {
    emit('created', result.value);
    return;
  }
  if (result.failure === 'busy' || result.failure === 'blocked') return;
  // A malformed answer may still have been saved: the same request can be sent again safely.
  failure.value = lastError && typeof lastError === 'object' && 'response' in lastError ? scopedCaseFailure(lastError) : 'retryable';
  await nextTick();
  formError.value?.focus();
}

function leave() {
  if (dirty.value) confirmLeave.value = true;
  else emit('cancel');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !confirmLeave.value) {
    event.preventDefault();
    leave();
  }
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col" aria-labelledby="general-form-heading" data-testid="my-support-form" @keydown="onKeydown">
    <header class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ink-200/80 px-4 py-3">
      <FhBackLink label="Quay lại" @click="leave" />
      <h2 id="general-form-heading" ref="heading" tabindex="-1" class="text-sm font-bold text-ink-900 focus:outline-none sm:text-base">Liên hệ hỗ trợ FixHome</h2>
    </header>

    <form class="flex min-h-0 flex-1 flex-col" novalidate @submit.prevent="submit">
      <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <fieldset
          ref="category-group"
          :aria-invalid="categoryError ? 'true' : undefined"
          :aria-describedby="categoryError ? ids.categoryError : undefined"
          data-testid="my-support-form-category"
        >
          <legend :id="ids.legend" class="mb-2 text-sm font-semibold text-ink-900">Bạn cần hỗ trợ về <span aria-hidden="true" class="text-danger-600">*</span></legend>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label
              v-for="option in options"
              :key="option"
              class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[var(--radius-sm)] border px-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand-500"
              :class="category === option ? 'border-brand-600 bg-brand-50 font-medium text-brand-800' : 'border-ink-200 bg-white text-ink-800 hover:bg-ink-25'"
            >
              <input v-model="category" type="radio" name="general-category" :value="option" class="h-4 w-4 accent-brand-600" :data-testid="`my-support-form-category-${option}`" />
              {{ GENERAL_CATEGORY_LABELS[option] }}
            </label>
          </div>
          <p v-if="categoryError" :id="ids.categoryError" class="mt-1.5 text-xs font-medium text-danger-700">{{ categoryError }}</p>
        </fieldset>

        <div class="space-y-1.5">
          <div class="flex items-baseline justify-between gap-2">
            <label :for="ids.message" class="text-sm font-semibold text-ink-900">Mô tả <span aria-hidden="true" class="text-danger-600">*</span></label>
            <span :id="ids.counter" class="font-num text-xs" :class="remaining <= 0 ? 'font-semibold text-danger-700' : 'text-ink-500'">{{ message.length }}/{{ MAX }}</span>
          </div>
          <textarea
            :id="ids.message"
            ref="message-input"
            v-model="message"
            rows="6"
            :maxlength="MAX"
            required
            class="block w-full resize-y rounded-[var(--radius-sm)] border bg-white px-3 py-2.5 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :class="messageError ? 'border-danger-500' : 'border-ink-200'"
            placeholder="Mô tả vấn đề, thời điểm xảy ra, bạn đã thử những gì..."
            :aria-invalid="messageError ? 'true' : undefined"
            :aria-describedby="[messageError ? ids.messageError : '', ids.messageHint, ids.counter].filter(Boolean).join(' ')"
            data-testid="my-support-form-message"
          />
          <p v-if="messageError" :id="ids.messageError" class="text-xs font-medium text-danger-700">{{ messageError }}</p>
          <p :id="ids.messageHint" class="text-xs text-ink-600">Không ghi mật khẩu, mã OTP hay số thẻ. Mô tả này là tin nhắn đầu tiên gửi FixHome.</p>
          <span class="sr-only" aria-live="polite">{{ remaining < 100 ? `Còn ${remaining} ký tự` : '' }}</span>
        </div>

        <div
          v-if="failure === 'open_limit'"
          :id="ids.limit"
          ref="form-error"
          tabindex="-1"
          role="alert"
          class="flex gap-2 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-3 text-sm text-ink-800 focus:outline-none"
          data-testid="my-support-form-limit"
        >
          <Info :size="16" class="mt-0.5 shrink-0 text-warning-700" aria-hidden="true" />
          <div class="space-y-2">
            <p>
              <span class="font-semibold">Bạn đang có 3 yêu cầu hỗ trợ chung chưa xong.</span>
              Hãy nhắn tiếp trong một yêu cầu đang mở, hoặc chờ FixHome đóng bớt.
            </p>
            <FhButton size="sm" variant="secondary" @click="emit('show-open')">Xem yêu cầu của tôi</FhButton>
          </div>
        </div>
        <p
          v-else-if="failureText"
          ref="form-error"
          tabindex="-1"
          role="alert"
          class="rounded-[var(--radius-sm)] bg-danger-50 p-3 text-sm font-medium text-danger-700 focus:outline-none"
          data-testid="my-support-form-error"
        >{{ failureText }}</p>
      </div>

      <div class="flex shrink-0 flex-wrap justify-end gap-2 border-t border-ink-200/80 px-4 py-3">
        <FhButton variant="ghost" @click="leave">Hủy</FhButton>
        <FhButton
          type="submit"
          :loading="command.busy.value"
          :disabled="blocked"
          :aria-describedby="failure === 'open_limit' ? ids.limit : undefined"
          data-testid="my-support-form-submit"
        >{{ command.busy.value ? 'Đang gửi…' : failure === 'retryable' ? 'Gửi lại' : 'Gửi yêu cầu' }}</FhButton>
      </div>
    </form>

    <FhConfirmDialog
      :open="confirmLeave"
      title="Bỏ nội dung đang soạn?"
      consequence="Nội dung bạn đã nhập sẽ không được lưu."
      confirm-text="Bỏ"
      cancel-text="Ở lại"
      @confirm="confirmLeave = false; emit('cancel')"
      @cancel="confirmLeave = false"
    />
  </section>
</template>
