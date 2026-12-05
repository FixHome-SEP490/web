<script setup lang="ts">
/**
 * One measure per 5 minutes as thin bars (SEP-184). One series, so the title
 * names it and there is no legend; hovering a bar shows its time and value.
 */
import { computed, ref } from 'vue';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(
  defineProps<{
    title: string;
    points: Array<{ start: string; value: number }>;
    tone?: 'brand' | 'danger';
    unit?: string;
  }>(),
  { tone: 'brand', unit: 'lượt' },
);

const width = 600;
const height = 160;
const pad = { top: 12, right: 8, bottom: 22, left: 36 };
const plotW = width - pad.left - pad.right;
const plotH = height - pad.top - pad.bottom;

const niceMax = (n: number) => {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s * 4 >= n) ?? pow * 10;
  return step * 4;
};

const model = computed(() => {
  const values = props.points.map((p) => p.value);
  const max = niceMax(Math.max(0, ...values));
  const n = Math.max(1, props.points.length);
  const slot = plotW / n;
  const barW = Math.max(1, Math.min(10, slot - 2));
  const bars = props.points.map((p, i) => {
    const h = max ? (p.value / max) * plotH : 0;
    return { ...p, x: pad.left + i * slot + (slot - barW) / 2, slotX: pad.left + i * slot, slot, w: barW, h, y: pad.top + plotH - h };
  });
  const ticks = [0, 1, 2, 3, 4].map((i) => ({ value: (max / 4) * i, y: pad.top + plotH - (plotH / 4) * i }));
  const every = Math.max(1, Math.ceil(n / 6));
  const labels = bars
    .filter((_, i) => i % every === 0)
    .map((b) => ({ x: b.x + b.w / 2, text: vnDateTimeString(b.start, { hour: '2-digit', minute: '2-digit' }) }));
  const total = values.reduce((a, b) => a + b, 0);
  return { bars, ticks, labels, total };
});

const hover = ref<number | null>(null);
const hovered = computed(() => (hover.value === null ? null : model.value.bars[hover.value] ?? null));
const fill = computed(() => (props.tone === 'danger' ? 'var(--color-danger-500)' : 'var(--color-brand-500)'));
const fmt = (v: number) => new Intl.NumberFormat('vi-VN').format(Math.round(v));
</script>

<template>
  <figure class="rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-4 shadow-(--shadow-e1)">
    <figcaption class="mb-2 flex items-baseline justify-between gap-3">
      <span class="text-sm font-semibold text-ink-800">{{ title }}</span>
      <span class="whitespace-nowrap font-num text-xs text-ink-500">Tổng {{ fmt(model.total) }} {{ unit }}</span>
    </figcaption>
    <div class="relative">
      <svg :viewBox="`0 0 ${width} ${height}`" class="h-auto w-full" role="img" :aria-label="`${title}, tổng ${fmt(model.total)} ${unit}`" @mouseleave="hover = null">
        <g>
          <line v-for="t in model.ticks" :key="t.y" :x1="pad.left" :x2="width - pad.right" :y1="t.y" :y2="t.y" stroke="var(--color-ink-100)" stroke-width="1" />
          <text v-for="t in model.ticks" :key="`l${t.y}`" :x="pad.left - 6" :y="t.y + 3" text-anchor="end" class="fill-ink-400 font-num" font-size="10">{{ fmt(t.value) }}</text>
        </g>
        <g>
          <rect v-for="(b, i) in model.bars" :key="b.start" :x="b.x" :y="b.y" :width="b.w" :height="Math.max(0, b.h)" rx="2" :fill="fill" :opacity="hover === null || hover === i ? 1 : 0.45" />
          <rect v-for="(b, i) in model.bars" :key="`h${b.start}`" :x="b.slotX" :y="pad.top" :width="b.slot" :height="plotH" fill="transparent" @mouseenter="hover = i" />
        </g>
        <text v-for="l in model.labels" :key="l.x" :x="l.x" :y="height - 6" text-anchor="middle" class="fill-ink-400 font-num" font-size="10">{{ l.text }}</text>
      </svg>
      <div
        v-if="hovered"
        class="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-[var(--radius-sm)] border border-ink-200 bg-white px-2 py-1 text-xs text-ink-700 shadow-(--shadow-e2)"
        :style="{ left: `${((hovered.x + hovered.w / 2) / width) * 100}%` }"
      >
        <span class="font-num">{{ vnDateTimeString(new Date(hovered.start)) }}</span> · <b class="font-num text-ink-900">{{ fmt(hovered.value) }}</b> {{ unit }}
      </div>
    </div>
  </figure>
</template>
