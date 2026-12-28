<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';
import { AlertTriangle, X } from 'lucide-vue-next';
import FhButton from './FhButton.vue';
import { useDialogFocus } from '../composables/useDialogFocus';

interface Props {
  open: boolean;
  title: string;
  consequence: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  loading?: boolean;
  confirmDisabled?: boolean;
  /** Long content or a form: a wider box that scrolls inside the screen. */
  wide?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  confirmText: 'Xác nhận',
  cancelText: 'Quay lại',
  danger: true,
  loading: false,
});

// Screen readers announce the box as a modal dialog named by its title.
const titleId = `fh-confirm-title-${useId()}`;
const consequenceId = `fh-confirm-consequence-${useId()}`;

const emit = defineEmits<{
  (e: 'confirm'): void;
  (e: 'cancel'): void;
}>();

// F10: focus starts on the safe choice, stays inside the box, Escape cancels (not while the action runs).
const dialogEl = useTemplateRef<HTMLElement>('dialog-root');
const { onDialogKeydown } = useDialogFocus(dialogEl, () => props.open, () => {
  if (!props.loading) emit('cancel');
});
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-900/60 backdrop-blur-xs"
      >
        <div
          ref="dialog-root"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-describedby="consequenceId"
          @keydown="onDialogKeydown"
          class="fh-modal-panel bg-white rounded-lg border border-ink-200 shadow-(--shadow-e3) w-full p-6 space-y-4"
          :class="wide ? 'max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain' : 'max-w-md overflow-hidden'"
        >
        <!-- Header -->
        <div class="flex items-start justify-between">
          <div class="flex items-center gap-3">
            <div
              class="w-10 h-10 rounded-sm flex items-center justify-center shrink-0"
              :class="danger ? 'bg-danger-50 text-danger-600' : 'bg-warning-50 text-warning-600'"
            >
              <AlertTriangle :size="22" :stroke-width="1.75" aria-hidden="true" />
            </div>
            <h3 :id="titleId" class="text-h2 font-semibold text-ink-900">
              {{ title }}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            :disabled="loading"
            class="text-ink-400 hover:text-ink-700 p-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            @click="emit('cancel')"
          >
            <X :size="20" aria-hidden="true" />
          </button>
        </div>

        <!-- Consequence Box (Mandated by P7.7) -->
        <div
          class="p-3.5 rounded-sm text-sm border"
          :class="danger ? 'bg-danger-50/70 border-danger-200 text-danger-900' : 'bg-warning-50/70 border-warning-200 text-warning-900'"
        >
          <p :id="consequenceId" class="font-medium [overflow-wrap:anywhere]">
            {{ consequence }}
          </p>
        </div>

        <slot />

        <!-- Actions -->
        <div class="flex items-center justify-end gap-3 pt-2">
          <FhButton
            variant="secondary"
            size="md"
            :data-autofocus="wide ? undefined : ''"
            :disabled="loading"
            @click="emit('cancel')"
          >
            {{ cancelText }}
          </FhButton>
          <FhButton
            :variant="danger ? 'danger' : 'primary'"
            size="md"
            :loading="loading"
            :disabled="confirmDisabled"
            @click="emit('confirm')"
          >
            {{ confirmText }}
          </FhButton>
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
