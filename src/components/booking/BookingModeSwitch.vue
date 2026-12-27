<script setup lang="ts">
// "Hẹn lịch" or "Tới ngay": the one choice of arrival, on the booking form and on the service manager's draft form.
import type { BookingMode } from '../../utils/booking-session';

const mode = defineModel<BookingMode>({ required: true });
const OPTIONS: { value: BookingMode; label: string }[] = [
  { value: 'scheduled', label: 'Hẹn lịch' },
  { value: 'urgent', label: 'Tới ngay' },
];
</script>

<template>
  <div class="inline-flex rounded-xl bg-ink-100 p-1" role="radiogroup" aria-label="Kiểu đặt lịch">
    <button
      v-for="option in OPTIONS"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="mode === option.value"
      class="h-9 rounded-lg px-3.5 text-sm"
      :class="mode === option.value ? 'bg-white font-semibold text-ink-900 shadow-[var(--shadow-e1)]' : 'font-medium text-ink-600'"
      :data-testid="`mode-${option.value}`"
      @click="mode = option.value"
    >{{ option.label }}</button>
  </div>
</template>
