<script setup lang="ts">
// R4.42 SM manual invitation confirmation. Presentation only: the page owns the
// requestId, permission/capability gate and the POST, so this dialog never
// invents state and cannot submit while the page is already sending.
import { computed, useId } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { consoleLabel, consoleTextarea } from './console-ui';

interface Props {
  open: boolean;
  unitCode: string;
  technicianName: string;
  technicianCode: string | null;
  reason: string;
  error: string;
  submitting: boolean;
  confirmDisabled?: boolean;
  competingWarning: boolean;
  maxLength?: number;
}

const props = withDefaults(defineProps<Props>(), {
  technicianCode: null,
  competingWarning: false,
  maxLength: 500,
});

const emit = defineEmits<{
  (e: 'update:reason', value: string): void;
  (e: 'confirm'): void;
  (e: 'cancel'): void;
}>();

const titleId = `sm-invite-title-${useId()}`;
const descriptionId = `sm-invite-desc-${useId()}`;
const reasonCount = computed(() => props.reason.trim().length);

function onInput(event: Event) {
  emit('update:reason', (event.target as HTMLTextAreaElement).value);
}

function onCancel() {
  if (props.submitting) return;
  emit('cancel');
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div
        v-if="open"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-ink-950/50 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="descriptionId"
        data-testid="matching-invite-dialog"
        @click.self="onCancel"
        @keydown.esc="onCancel"
      >
        <section class="w-full max-w-lg overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)">
          <header class="flex items-start justify-between gap-3 border-b border-ink-200/80 px-5 py-4">
            <div class="min-w-0">
              <h2 :id="titleId" class="text-base font-semibold text-ink-900">Mời kỹ thuật viên</h2>
              <p class="mt-0.5 truncate font-num text-xs text-ink-500">{{ unitCode }}</p>
            </div>
            <button
              type="button"
              class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-45"
              aria-label="Đóng"
              :disabled="submitting"
              @click="onCancel"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <div class="space-y-4 px-5 py-4 text-sm">
            <p :id="descriptionId" class="text-ink-700">
              Gửi lời mời cho
              <span class="font-medium text-ink-900">{{ technicianName }}</span>
              <span v-if="technicianCode" class="font-num text-ink-500">({{ technicianCode }})</span>.
            </p>

            <label :class="consoleLabel">
              <span>Lý do mời <span class="text-danger-600" aria-hidden="true">*</span></span>
              <textarea
                :value="reason"
                :class="consoleTextarea"
                rows="4"
                :maxlength="maxLength"
                placeholder="Nêu ngắn gọn lý do quản lý dịch vụ chọn kỹ thuật viên này"
                :disabled="submitting"
                data-testid="matching-invite-reason"
                @input="onInput"
              />
              <span class="flex justify-between text-xs font-normal text-ink-500">
                <span>Từ 5 đến 500 ký tự.</span>
                <span class="font-num">{{ reasonCount }}/{{ maxLength }}</span>
              </span>
            </label>

            <p
              v-if="error"
              role="alert"
              class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-800"
              data-testid="matching-invite-error"
            >
              {{ error }}
            </p>

            <div
              v-if="competingWarning"
              class="rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800"
              data-testid="matching-invite-competing-warning"
            >
              Các lời mời tự động đang chờ hiện tại sẽ bị hủy và thay thế bằng lời mời của SM.
            </div>

            <p class="rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-3 py-2 text-xs text-ink-700">
              Đây là lời mời, không ép gán đơn. Đơn dịch vụ chỉ được tạo khi kỹ thuật viên bấm Nhận việc.
            </p>
          </div>

          <footer class="flex justify-end gap-2 border-t border-ink-200/80 px-5 py-3">
            <FhButton variant="secondary" size="sm" :disabled="submitting" @click="onCancel">Hủy</FhButton>
            <FhButton
              size="sm"
              :loading="submitting"
              :disabled="submitting || confirmDisabled"
              data-testid="matching-invite-confirm"
              @click="emit('confirm')"
            >
              Gửi lời mời
            </FhButton>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
