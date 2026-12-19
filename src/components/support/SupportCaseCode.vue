<script setup lang="ts">
import { computed } from 'vue';
import { Copy } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { supportCaseRef } from '../../pages/console/support-cases.utils';

// Case code with a copy button. Shows the short code; copies the full id so staff can find the exact case.
const props = defineProps<{ caseId: string; label?: string }>();
const code = computed(() => supportCaseRef(props.caseId));

async function copy() {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('clipboard');
    await navigator.clipboard.writeText(props.caseId);
    toast.success(`Đã chép mã yêu cầu ${code.value}`);
  } catch {
    toast.error('Chưa chép được mã. Hãy chọn và chép mã thủ công.');
  }
}
</script>

<template>
  <span class="inline-flex max-w-full items-center gap-1 align-middle" data-testid="support-case-code">
    <span v-if="label" class="text-ink-600">{{ label }}</span>
    <span class="font-num font-semibold text-ink-900 select-all" :title="caseId">{{ code }}</span>
    <button
      type="button"
      class="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-ink-600 hover:bg-ink-100 hover:text-ink-900 focus-visible:ring-2 focus-visible:ring-brand-500"
      :aria-label="`Chép mã yêu cầu ${code}`"
      data-testid="support-case-code-copy"
      @click.stop="copy"
    ><Copy :size="14" aria-hidden="true" /></button>
  </span>
</template>
