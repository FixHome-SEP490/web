<script setup lang="ts">
import type { NextStep } from '../utils/warranty-claim';

defineProps<{ step: NextStep; /** One line: the title with its text beside it, for rows in a list. */ compact?: boolean }>();

const toneClasses = {
  warning: 'border-warning-200 bg-warning-50 text-warning-800',
  info: 'border-info-50 bg-info-50 text-info-600',
  repair: 'border-brand-100 bg-brand-50 text-brand-700',
  success: 'border-success-200 bg-success-50 text-success-800',
  neutral: 'border-ink-200 bg-ink-50 text-ink-700',
} as const;
</script>

<template>
  <section v-if="compact" class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-xl border px-3.5 py-2" :class="[toneClasses[step.tone], step.urgent && 'ring-1 ring-warning-200']" aria-label="Bước tiếp theo" data-testid="warranty-next-step">
    <span class="text-sm font-semibold">{{ step.title }}</span>
    <span v-if="step.text" class="text-sm text-pretty opacity-90">{{ step.text }}</span>
  </section>
  <section v-else class="rounded-xl border px-3.5 py-2.5" :class="[toneClasses[step.tone], step.urgent && 'ring-1 ring-warning-200']" aria-label="Bước tiếp theo" data-testid="warranty-next-step">
    <p class="text-xs font-semibold uppercase tracking-wide opacity-80">{{ step.done ? 'Kết quả' : 'Bước tiếp theo' }}</p>
    <p class="mt-0.5 text-base font-semibold">{{ step.title }}</p>
    <p v-if="step.text" class="mt-0.5 text-sm text-pretty">{{ step.text }}</p>
  </section>
</template>
