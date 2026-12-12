<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { DECLARATION_TEXT } from '../../utils/technician-declaration';

const props = defineProps<{ open: boolean; loading?: boolean; error?: string }>();
const emit = defineEmits<{ confirm: []; cancel: [] }>();
const accepted = ref(false);
const checkbox = ref<HTMLInputElement>();
let previousFocus: HTMLElement | null = null;
function onKey(event: KeyboardEvent) {
  if (!props.open) return;
  if (event.key === 'Escape') { event.preventDefault(); if (!props.loading) emit('cancel'); }
  if (event.key !== 'Tab') return;
  const controls = Array.from(checkbox.value?.closest('[role="dialog"]')?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? []);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
watch(() => props.open, async (open) => {
  if (open) {
    accepted.value = false;
    previousFocus = document.activeElement as HTMLElement;
    document.addEventListener('keydown', onKey);
    await nextTick();
    checkbox.value?.focus();
  } else {
    document.removeEventListener('keydown', onKey);
    previousFocus?.focus();
  }
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <FhConfirmDialog :open="open" title="Cam kết thông tin trung thực" :consequence="DECLARATION_TEXT"
    :danger="false" :loading="loading" :confirm-disabled="!accepted || loading"
    cancel-text="Kiểm tra lại" confirm-text="Đồng ý và tiếp tục"
    @cancel="!loading && emit('cancel')" @confirm="accepted && !loading && emit('confirm')">
    <label class="flex items-start gap-3 text-sm text-ink-800">
      <input ref="checkbox" v-model="accepted" type="checkbox" :disabled="loading" class="mt-1 accent-brand-600" />
      <span>Tôi đã đọc và đồng ý với nội dung cam kết.</span>
    </label>
    <p v-if="error" role="alert" class="text-sm text-danger-600">{{ error }}</p>
  </FhConfirmDialog>
</template>
