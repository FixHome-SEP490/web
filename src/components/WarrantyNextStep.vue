<script setup lang="ts">
import type { NextStep } from '../utils/warranty-claim';

defineProps<{ step: NextStep; /** One line: the title with its text beside it, for rows in a list. */ compact?: boolean }>();

const dotClasses = {
  warning: 'bg-warning-500',
  info: 'bg-brand-600',
  repair: 'bg-brand-600',
  success: 'bg-success-600',
  neutral: 'bg-ink-400',
} as const;

const labelClasses = {
  warning: 'text-warning-800',
  info: 'text-brand-700',
  repair: 'text-brand-700',
  success: 'text-success-700',
  neutral: 'text-ink-600',
} as const;
</script>

<template>
  <section
    v-if="compact"
    class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-xl border border-ink-200 bg-ink-25 px-3.5 py-2 text-ink-900"
    :class="step.urgent && 'border-warning-200 bg-warning-50/60'"
    aria-label="Bước tiếp theo"
    data-testid="warranty-next-step"
  >
    <span class="inline-flex items-center gap-1.5 text-sm font-semibold">
      <span class="h-1.5 w-1.5 rounded-full shrink-0" :class="dotClasses[step.tone]" aria-hidden="true" />
      <span>{{ step.title }}</span>
    </span>
    <span v-if="step.text" class="text-xs text-ink-600 text-pretty">{{ step.text }}</span>
  </section>
  <section
    v-else
    class="rounded-xl border px-4 py-3"
    :class="step.urgent || step.tone === 'warning' ? 'border-warning-200 bg-warning-50/55 text-ink-900' : 'border-ink-200 bg-ink-25/80 text-ink-900'"
    aria-label="Bước tiếp theo"
    data-testid="warranty-next-step"
  >
    <p class="inline-flex items-center gap-1.5 text-xs font-semibold" :class="labelClasses[step.tone]">
      <span class="h-1.5 w-1.5 rounded-full shrink-0" :class="dotClasses[step.tone]" aria-hidden="true" />
      <span>{{ step.done ? 'Kết quả' : 'Bước tiếp theo' }}</span>
    </p>
    <p class="mt-0.5 text-sm font-semibold leading-snug text-ink-900">{{ step.title }}</p>
    <p v-if="step.text" class="mt-0.5 text-xs leading-relaxed text-ink-600 text-pretty">{{ step.text }}</p>
  </section>
</template>
