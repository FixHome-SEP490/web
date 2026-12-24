<script setup lang="ts">
/**
 * One label, no count and no reason (user-approved 24/12/2026). Shown only on the technician's
 * own pages and only when the server sends customerHighRisk === true. It never blocks accepting.
 * The hidden ". " keeps the two lines apart when read aloud, also inside the invitation card's button.
 */
defineProps<{
  /** invite = before accepting; assigned = the job is already the technician's. */
  stage: 'invite' | 'assigned';
}>();
</script>

<template>
  <span
    class="flex w-fit max-w-full flex-col gap-0.5 rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-800"
    role="note"
    data-testid="customer-high-risk"
  >
    <span class="font-semibold" data-testid="customer-high-risk-label"><span aria-hidden="true">⚠</span> Khách có rủi ro cao<span class="sr-only">. </span></span>
    <span class="text-xs text-warning-700 text-pretty" data-testid="customer-high-risk-hint">
      {{ stage === 'invite' ? 'Bạn cân nhắc trước khi nhận việc.' : 'Lưu ý khi làm việc với khách này.' }}
    </span>
  </span>
</template>
