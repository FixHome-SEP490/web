<script setup lang="ts">
// Period filter of the admin finance lists and their exports (PO 23/12/2026): "Mọi thời gian" keeps
// the list as it was; a preset or two custom days (Vietnam calendar) narrow it.
import { computed, ref, watch } from 'vue';
import { consoleField } from './console-ui';
import { PERIOD_OPTIONS, periodBounds, type PeriodPreset } from '../../utils/period-presets';

export interface PeriodRange { from?: string; to?: string }

const emit = defineEmits<{ change: [range: PeriodRange] }>();
const preset = ref<PeriodPreset | 'ALL' | 'CUSTOM'>('ALL');
const from = ref('');
const to = ref('');
const reversed = computed(() => Boolean(from.value && to.value && from.value > to.value));

function choose(value: PeriodPreset | 'ALL' | 'CUSTOM') {
  preset.value = value;
  if (value === 'ALL') {
    from.value = '';
    to.value = '';
  } else if (value !== 'CUSTOM') {
    const bounds = periodBounds(value);
    from.value = bounds.from;
    to.value = bounds.to;
  }
}

watch([from, to], () => {
  if (!reversed.value) emit('change', { from: from.value || undefined, to: to.value || undefined });
});
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="period-filter">
    <select :value="preset" :class="consoleField" aria-label="Kỳ" @change="choose(($event.target as HTMLSelectElement).value as PeriodPreset | 'ALL' | 'CUSTOM')">
      <option value="ALL">Mọi thời gian</option>
      <option v-for="option in PERIOD_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
      <option value="CUSTOM">Tuỳ chọn</option>
    </select>
    <template v-if="preset === 'CUSTOM'">
      <input v-model.lazy="from" type="date" :class="consoleField" aria-label="Từ ngày" />
      <input v-model.lazy="to" type="date" :class="consoleField" aria-label="Đến ngày" />
    </template>
    <p v-if="reversed" class="w-full text-sm text-danger-600" role="alert">Ngày bắt đầu phải trước hoặc trùng ngày kết thúc.</p>
  </div>
</template>
