<script setup lang="ts" generic="T extends string">
// FH-10: a row of count cards that filter the list below, on the shared ConsoleStatCard (the look of "Duyệt hồ sơ").
// Press a card to filter, press it again to go back to `clearTo` (the page's own default view).
import type { Component } from 'vue';
import ConsoleStatCard, { type ConsoleStatTone } from './ConsoleStatCard.vue';

export interface CountCard<K extends string = string> {
  key: K;
  label: string;
  /** null: the server did not give a number; it reads "—", never 0. */
  count: number | null;
  icon?: Component;
  tone?: ConsoleStatTone;
  sublabel?: string;
  testId?: string;
}

const props = withDefaults(defineProps<{
  cards: CountCard<T>[];
  /** null when the filters on screen match none of the cards. */
  modelValue: T | null;
  clearTo: T;
  /** What the group of cards filters, for a screen reader. */
  groupLabel: string;
  loading?: boolean;
}>(), { loading: false });
const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void;
  (e: 'retry'): void;
}>();

function pick(key: T) {
  const next = key === props.modelValue ? props.clearTo : key;
  if (next !== props.modelValue) emit('update:modelValue', next);
}
</script>

<template>
  <div class="space-y-2">
    <!-- Phone: up to four cards sit two by two; more scroll sideways, so the list stays near the top. -->
    <div
      role="group"
      :aria-label="groupLabel"
      class="gap-3"
      :class="cards.length > 4
        ? '-mx-1 flex snap-x overflow-x-auto overscroll-x-contain px-1 py-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none'
        : 'grid grid-cols-2 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none'"
    >
      <ConsoleStatCard
        v-for="card in cards"
        :key="card.key"
        interactive
        compact
        :active="card.key === modelValue"
        :loading="loading"
        :label="card.label"
        :value="card.count === null ? '—' : card.count.toLocaleString('vi-VN')"
        :sublabel="card.sublabel"
        :icon="card.icon"
        :tone="card.tone ?? 'neutral'"
        :title="card.label"
        :class="cards.length > 4 ? 'w-40 shrink-0 snap-start sm:w-full' : ''"
        :data-testid="card.testId ?? `count-card-${card.key}`"
        @click="pick(card.key)"
      />
    </div>
    <p v-if="!loading && cards.some((card) => card.count === null)" class="text-xs text-ink-600" role="status" data-testid="count-cards-failed">
      Chưa tải được một số con số. Danh sách bên dưới vẫn dùng được.
      <button type="button" class="ml-1 min-h-6 cursor-pointer font-medium text-brand-700 hover:underline" @click="emit('retry')">Tải lại số</button>
    </p>
  </div>
</template>
