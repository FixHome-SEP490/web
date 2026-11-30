<script setup lang="ts">
import { Check, X } from 'lucide-vue-next';

export interface TimelineStep {
  key: string;
  label: string;
  timestamp?: string;
  actor?: string;
  note?: string;
  completed?: boolean;
  current?: boolean;
  rejected?: boolean;
}

interface Props {
  steps: TimelineStep[];
}

defineProps<Props>();
</script>

<template>
  <ol class="m-0 list-none p-0">
    <li
      v-for="(step, idx) in steps"
      :key="step.key"
      class="flex items-stretch gap-3"
    >
      <!-- Rail Column: always centered regardless of wrapping -->
      <div class="flex w-5 shrink-0 flex-col items-center">
        <div
          class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors duration-150"
          :class="[
            step.rejected
              ? 'border-2 border-danger-400 bg-danger-50 text-danger-700'
              : step.completed
              ? 'bg-success-600 text-white'
              : step.current
              ? 'bg-brand-600 ring-3 ring-brand-100 text-white'
              : 'bg-white border-2 border-ink-200',
          ]"
          aria-hidden="true"
        >
          <X v-if="step.rejected" :size="10" :stroke-width="2.75" />
          <Check v-else-if="step.completed" :size="10" :stroke-width="2.75" />
          <span v-else-if="step.current" class="h-1.5 w-1.5 rounded-full bg-white" />
        </div>
        <div
          v-if="idx < steps.length - 1"
          class="my-1 w-[1.5px] flex-1 min-h-4 rounded-full"
          :class="steps[idx + 1]?.rejected ? 'bg-danger-200' : step.completed ? 'bg-success-300' : 'bg-ink-200'"
          aria-hidden="true"
        />
      </div>

      <!-- Content Column -->
      <div class="min-w-0 flex-1" :class="idx < steps.length - 1 ? 'pb-4' : 'pb-0.5'">
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="text-[13px] leading-5"
            :class="[
              step.rejected
                ? 'font-semibold text-danger-700'
                : step.current
                ? 'font-semibold text-brand-700'
                : step.completed
                ? 'font-semibold text-ink-900'
                : 'font-medium text-ink-500',
            ]"
          >
            {{ step.label }}
          </span>

          <span
            v-if="step.current"
            class="inline-flex h-5 items-center rounded-[var(--radius-sm)] bg-brand-50 px-1.5 text-[11px] font-medium text-brand-700 whitespace-nowrap"
          >
            Hiện tại
          </span>
        </div>

        <div v-if="step.timestamp || step.actor" class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
          <span v-if="step.timestamp" class="font-num">{{ step.timestamp }}</span>
          <span v-if="step.timestamp && step.actor" aria-hidden="true">·</span>
          <span v-if="step.actor">{{ step.actor }}</span>
        </div>

        <p v-if="step.note" class="mt-0.5 text-xs leading-relaxed text-ink-500 text-pretty">
          {{ step.note }}
        </p>
      </div>
    </li>
  </ol>
</template>
