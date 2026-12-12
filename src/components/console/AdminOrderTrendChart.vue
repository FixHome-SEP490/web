<script setup lang="ts">
import { computed, ref } from 'vue';
import { BarChart2, ChevronDown } from 'lucide-vue-next';
import type { OperationalDashboard } from '../../api/dashboard.api';
import { addDaysToKey } from '../../utils/vn-time';

const props = defineProps<{ orderTrend?: OperationalDashboard['orderTrend'] | null }>();
const selectedRange = defineModel<number>('selectedRange', { default: 7 });

interface ChartPoint {
  dateKey: string;
  displayDate: string;
  fullDate: string;
  count: number;
  x: number;
  y: number;
}

const width = 600;
const height = 220;
const padding = { top: 25, right: 30, bottom: 35, left: 45 };
const plotWidth = width - padding.left - padding.right;
const plotHeight = height - padding.top - padding.bottom;
const isDateKey = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const validSeries = computed(() => {
  const series = props.orderTrend;
  if (!series || series.timeZone !== 'Asia/Ho_Chi_Minh' || series.points.length !== 30) return null;
  if (!isDateKey(series.fromDate) || !isDateKey(series.toDateExclusive)) return null;
  for (let index = 0; index < series.points.length; index++) {
    const point = series.points[index];
    if (!isDateKey(point.date) || !Number.isInteger(point.count) || point.count < 0) return null;
    const expected = index === 0 ? series.fromDate : addDaysToKey(series.points[index - 1].date, 1);
    if (point.date !== expected) return null;
  }
  if (series.points[0].date !== series.fromDate) return null;
  if (addDaysToKey(series.points[29].date, 1) !== series.toDateExclusive) return null;
  return series;
});

const chartData = computed(() => {
  const series = validSeries.value;
  if (!series) return null;
  const selected = series.points.slice(-selectedRange.value);
  const maxVal = Math.max(...selected.map((point) => point.count), 0);
  let yMax = 10;
  if (maxVal > 40) yMax = Math.ceil(maxVal / 10) * 10;
  else if (maxVal > 25) yMax = 40;
  else if (maxVal > 15) yMax = 30;
  else if (maxVal > 5) yMax = 20;

  const yTicks = Array.from({ length: 6 }, (_, index) => {
    const value = Math.round((yMax / 5) * index);
    return { value, y: padding.top + plotHeight - (value / yMax) * plotHeight };
  });

  const points: ChartPoint[] = selected.map((point, index) => {
    const [year, month, day] = point.date.split('-');
    return {
      dateKey: point.date,
      displayDate: `${day}/${month}`,
      fullDate: `${day}/${month}/${year}`,
      count: point.count,
      x: padding.left + (index / (selected.length - 1 || 1)) * plotWidth,
      y: padding.top + plotHeight - (point.count / yMax) * plotHeight,
    };
  });
  return { points, yTicks, yMax, total: selected.reduce((sum, point) => sum + point.count, 0) };
});

function getBezierPath(points: ChartPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let path = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[index === 0 ? 0 : index - 1];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[index + 2 >= points.length ? index + 1 : index + 2];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return path;
}

const linePath = computed(() => getBezierPath(chartData.value?.points ?? []));
const areaPath = computed(() => {
  const points = chartData.value?.points ?? [];
  if (points.length === 0) return '';
  return `${linePath.value} L ${points[points.length - 1].x.toFixed(1)} ${padding.top + plotHeight} L ${points[0].x.toFixed(1)} ${padding.top + plotHeight} Z`;
});
const hoveredPoint = ref<ChartPoint | null>(null);
const showAxisLabel = (index: number) => selectedRange.value <= 14 || index % 5 === 0 || index === selectedRange.value - 1;
</script>

<template>
  <div class="flex flex-col rounded-2xl border border-ink-100 bg-white p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] transition-shadow hover:shadow-[0_4px_16px_rgba(0,0,0,0.06)]">
    <div class="flex flex-wrap items-center justify-between gap-3 pb-3">
      <div class="flex items-center gap-2">
        <BarChart2 :size="18" :stroke-width="2" class="text-brand-600" aria-hidden="true" />
        <h2 class="text-base font-bold text-ink-900">Biến động đơn dịch vụ</h2>
      </div>
      <div class="relative inline-flex items-center">
        <select
          v-model.number="selectedRange"
          class="appearance-none rounded-lg border border-ink-200 bg-white py-1.5 pl-3 pr-8 text-xs font-medium text-ink-700 shadow-2xs transition-colors hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          aria-label="Chọn khoảng thời gian thống kê"
        >
          <option :value="7">7 ngày gần nhất</option>
          <option :value="14">14 ngày gần nhất</option>
          <option :value="30">30 ngày gần nhất</option>
        </select>
        <ChevronDown :size="14" :stroke-width="2" class="pointer-events-none absolute right-2.5 text-ink-400" aria-hidden="true" />
      </div>
    </div>

    <p v-if="chartData" class="mb-1 text-xs text-ink-600" data-testid="trend-total">
      {{ chartData.total }} đơn trong {{ selectedRange }} ngày
    </p>
    <div v-if="!chartData" class="flex min-h-48 items-center justify-center text-sm text-ink-500" data-testid="trend-unavailable">
      Chưa có dữ liệu biến động đơn hàng.
    </div>
    <div v-else class="relative flex-1 pt-2">
      <svg :viewBox="`0 0 ${width} ${height}`" class="h-auto w-full overflow-visible" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Biểu đồ số đơn theo ngày, múi giờ Việt Nam">
        <defs>
          <linearGradient id="orderTrendAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.32" />
            <stop offset="100%" stop-color="#3b82f6" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <g stroke="#f1f5f9" stroke-width="1">
          <line v-for="tick in chartData.yTicks" :key="`grid-${tick.value}`" :x1="padding.left" :y1="tick.y" :x2="width - padding.right" :y2="tick.y" />
        </g>
        <g class="select-none text-[11px] font-num" fill="#94a3b8" text-anchor="end">
          <text v-for="tick in chartData.yTicks" :key="`label-${tick.value}`" :x="padding.left - 10" :y="tick.y + 4">{{ tick.value }}</text>
        </g>
        <path v-if="areaPath" :d="areaPath" fill="url(#orderTrendAreaGrad)" />
        <path v-if="linePath" :d="linePath" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        <line v-if="hoveredPoint" :x1="hoveredPoint.x" :y1="padding.top" :x2="hoveredPoint.x" :y2="padding.top + plotHeight" stroke="#93c5fd" stroke-width="1.5" stroke-dasharray="3 3" />
        <g class="data-points">
          <g v-for="pt in chartData.points" :key="`point-${pt.dateKey}`" data-testid="trend-point" class="cursor-pointer" @mouseenter="hoveredPoint = pt" @mouseleave="hoveredPoint = null">
            <circle :cx="pt.x" :cy="pt.y" r="14" fill="transparent" />
            <circle v-if="hoveredPoint?.dateKey === pt.dateKey" :cx="pt.x" :cy="pt.y" r="7" fill="#bfdbfe" opacity="0.8" />
            <circle :cx="pt.x" :cy="pt.y" :r="hoveredPoint?.dateKey === pt.dateKey ? 5 : 4" fill="#ffffff" stroke="#2563eb" stroke-width="2.5" />
          </g>
        </g>
        <g class="select-none text-[11px] font-num" fill="#64748b" text-anchor="middle">
          <text v-for="(pt, index) in chartData.points" v-show="showAxisLabel(index)" :key="`x-label-${pt.dateKey}`" :x="pt.x" :y="height - 10" :class="{ 'font-bold fill-blue-600': hoveredPoint?.dateKey === pt.dateKey }">{{ pt.displayDate }}</text>
        </g>
      </svg>
      <div v-if="hoveredPoint" class="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs text-white shadow-lg backdrop-blur-xs transition-transform duration-75" :style="{ left: `${(hoveredPoint.x / width) * 100}%`, top: `${(hoveredPoint.y / height) * 100 - 4}%` }">
        <div class="font-medium text-slate-300">{{ hoveredPoint.fullDate }}</div>
        <div class="font-bold text-white font-num">{{ hoveredPoint.count }} đơn</div>
      </div>
    </div>
  </div>
</template>
