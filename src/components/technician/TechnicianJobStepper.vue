<script setup lang="ts">
import { computed } from 'vue';
import { Check } from 'lucide-vue-next';

export interface JobStepperStep {
  n: number;
  label: string;
  state: 'done' | 'current' | 'todo';
}

const props = withDefaults(
  defineProps<{
    steps: JobStepperStep[];
    compact?: boolean;
  }>(),
  {
    compact: false,
  },
);

const activeStep = computed(
  () => props.steps.find((step) => step.state === 'current') ?? props.steps[props.steps.length - 1],
);
const doneCount = computed(() => props.steps.filter((step) => step.state === 'done').length);
const allDone = computed(() => props.steps.length > 0 && doneCount.value === props.steps.length);
</script>

<template>
  <div class="space-y-2" aria-hidden="true">
    <div class="flex items-center justify-between gap-2 text-xs">
      <span class="font-semibold text-brand-700">
        {{ allDone ? 'Hoàn thành công việc' : `Bước ${activeStep?.n ?? 1}/${steps.length} · ${activeStep?.label ?? ''}` }}
      </span>
      <span class="font-num font-medium text-ink-500 whitespace-nowrap">
        {{ allDone ? `${steps.length}/${steps.length}` : `${activeStep?.n ?? 1}/${steps.length}` }}
      </span>
    </div>

    <div v-if="compact" class="flex items-center px-0.5">
      <template v-for="(step, idx) in steps" :key="step.n">
        <div
          class="shrink-0 w-5 h-5 text-[10px] rounded-full flex items-center justify-center font-num transition-[background-color,border-color,color,box-shadow] duration-200"
          :class="[
            step.state === 'done'
              ? 'bg-brand-600 text-white shadow-2xs'
              : step.state === 'current'
                ? 'bg-white border-2 border-brand-600 text-brand-700 font-bold ring-3 ring-brand-100'
                : 'bg-ink-100 border border-ink-200/80 text-ink-400 font-medium',
          ]"
        >
          <Check v-if="step.state === 'done'" :size="11" :stroke-width="2.75" />
          <span v-else>{{ step.n }}</span>
        </div>

        <div
          v-if="idx < steps.length - 1"
          class="h-0.5 flex-1 mx-1 rounded-full transition-colors duration-300"
          :class="step.state === 'done' ? 'bg-brand-600' : 'bg-ink-200/90'"
        />
      </template>
    </div>

    <ol v-else class="flex items-start pt-0.5">
      <li
        v-for="(step, idx) in steps"
        :key="step.n"
        class="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 px-1 text-center"
      >
        <span
          v-if="idx > 0"
          class="absolute right-1/2 top-3.5 h-0.5 w-full -translate-y-1/2 transition-colors duration-300"
          :class="steps[idx - 1]?.state === 'done' ? 'bg-brand-600' : 'bg-ink-200/90'"
          aria-hidden="true"
        />
        <div
          class="relative z-10 w-7 h-7 text-xs shrink-0 rounded-full flex items-center justify-center font-num transition-[background-color,border-color,color,box-shadow] duration-200"
          :class="[
            step.state === 'done'
              ? 'bg-brand-600 text-white shadow-2xs'
              : step.state === 'current'
                ? 'bg-white border-2 border-brand-600 text-brand-700 font-bold ring-3 ring-brand-100'
                : 'bg-ink-100 border border-ink-200/80 text-ink-400 font-medium',
          ]"
        >
          <Check v-if="step.state === 'done'" :size="13" :stroke-width="2.75" />
          <span v-else>{{ step.n }}</span>
        </div>

        <span
          class="hidden sm:block text-[11px] leading-tight text-pretty max-w-full"
          :class="[
            step.state === 'current'
              ? 'font-semibold text-brand-700'
              : step.state === 'done'
                ? 'font-medium text-ink-600'
                : 'text-ink-400',
          ]"
          :title="step.label"
        >
          {{ step.label }}
        </span>
      </li>
    </ol>
  </div>
</template>

