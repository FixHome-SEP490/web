<script setup lang="ts">
import { computed, ref } from 'vue';
import { Info, MapPin } from 'lucide-vue-next';
import { FhButton, MapTilerMap, type MapMarker } from '..';
import type { TechnicianCandidate } from '../../api/bookings.api';
import { formatDuration } from '../../utils/geo-route';
import { hasRating, ratingLabel } from '../../utils/formatters';

type Point = { lat: number; lng: number };

const props = defineProps<{
  candidates: TechnicianCandidate[];
  /** The customer's own address; the map still works without it. */
  customerLocation: Point | null;
  /** Candidate ids the customer picked, in priority order. */
  selectedIds: string[];
}>();

const emit = defineEmits<{
  (e: 'pick', id: string): void;
  (e: 'open-details', candidate: TechnicianCandidate): void;
  /** No map key or the map could not load: the page goes back to the list. */
  (e: 'failed'): void;
}>();

const focusedId = ref<string | null>(null);

const mappable = computed(() => props.candidates.filter((c): c is TechnicianCandidate & { approxLocation: Point } => !!c.approxLocation));
const focused = computed(() => mappable.value.find(c => c.id === focusedId.value) ?? null);
const focusedPriority = computed(() => (focused.value ? props.selectedIds.indexOf(focused.value.id) + 1 : 0));

/** Mobile's `ratingSummary` wording, from the web's rating helpers. */
const ratingText = (c: TechnicianCandidate) => (hasRating(c.averageRating, c.ratingCount, c.initialRating)
  ? `${ratingLabel(c.averageRating, c.ratingCount, c.initialRating)}/5 · ${Number(c.ratingCount)} lượt đánh giá`
  : ratingLabel(c.averageRating, c.ratingCount, c.initialRating));
const etaText = (c: TechnicianCandidate) => (c.etaSeconds != null ? `khoảng ${formatDuration(c.etaSeconds)}` : null);

const markers = computed<MapMarker[]>(() => [
  ...(props.customerLocation ? [{ id: 'customer', lat: props.customerLocation.lat, lng: props.customerLocation.lng, color: '#1D4ED8' }] : []),
  ...mappable.value.map(c => ({
    id: `tech-${c.id}`,
    lat: c.approxLocation.lat,
    lng: c.approxLocation.lng,
    color: props.selectedIds.includes(c.id) ? '#059669' : c.id === focusedId.value ? '#2563EB' : '#94A3B8',
  })),
]);

const points = computed<Point[]>(() => [...mappable.value.map(c => c.approxLocation), ...(props.customerLocation ? [props.customerLocation] : [])]);
const center = computed(() => {
  const lats = points.value.map(p => p.lat), lngs = points.value.map(p => p.lng);
  return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
});
/** Every pin in view: the widest span plus a margin, across roughly 320 px. */
const zoom = computed(() => {
  const lats = points.value.map(p => p.lat), lngs = points.value.map(p => p.lng);
  const spanDeg = Math.max(0.02, Math.max(...lats) - Math.min(...lats) + 0.02, Math.max(...lngs) - Math.min(...lngs) + 0.02);
  return Math.max(6, Math.min(15, Math.log2((360 * 320) / (256 * spanDeg))));
});

const focusMeta = computed(() => {
  const c = focused.value;
  if (!c) return '';
  return [ratingText(c), etaText(c),
    c.yearsExperience > 0 ? `${c.yearsExperience} năm kinh nghiệm` : null].filter(Boolean).join(' · ');
});
</script>

<template>
  <section
    v-if="mappable.length"
    data-testid="nearby-technicians-map"
    aria-label="Thợ gần địa chỉ của bạn"
    class="rounded-2xl border border-ink-200/90 bg-white p-3.5 sm:p-4 space-y-3"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center shrink-0" aria-hidden="true">
          <MapPin :size="16" />
        </span>
        <h2 class="font-bold text-sm sm:text-base text-ink-900 truncate">Thợ gần địa chỉ của bạn</h2>
      </div>
      <span
        class="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold font-num"
        :class="selectedIds.length ? 'bg-success-50 text-success-700' : 'bg-brand-50 text-brand-700'"
      >
        {{ selectedIds.length ? `Đã chọn ${selectedIds.length}/2` : `${mappable.length} thợ` }}
      </span>
    </div>

    <div class="rounded-xl overflow-hidden border border-ink-200/80">
      <MapTilerMap :center="center" :zoom="zoom" :markers="markers" height-class="h-64 sm:h-80" @failed="emit('failed')" />
    </div>

    <div class="flex flex-wrap gap-3 text-xs text-ink-600" aria-hidden="true">
      <span v-if="customerLocation" class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-brand-700" />Địa chỉ của bạn</span>
      <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-ink-400" />Thợ khả dụng</span>
      <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-success-600" />Đã chọn</span>
    </div>

    <!-- Map pins cannot be clicked here: the same technicians are listed under the map to focus one. -->
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Thợ trên bản đồ">
      <button
        v-for="c in mappable"
        :key="c.id"
        type="button"
        :data-testid="`nearby-chip-${c.id}`"
        :aria-pressed="c.id === focusedId"
        class="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs font-medium font-num cursor-pointer transition-colors"
        :class="selectedIds.includes(c.id)
          ? 'border-success-300 bg-success-50 text-success-800'
          : c.id === focusedId ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-300'"
        @click="focusedId = c.id"
      >
        <span class="truncate max-w-[10rem]">{{ c.fullName || 'Kỹ thuật viên' }}</span>
        <span v-if="etaText(c)" class="text-ink-500">· {{ etaText(c) }}</span>
        <span v-if="selectedIds.includes(c.id)">· ưu tiên {{ selectedIds.indexOf(c.id) + 1 }}</span>
      </button>
    </div>

    <div v-if="focused" data-testid="nearby-focused-card" class="rounded-xl bg-brand-50/70 p-3 space-y-1">
      <p class="font-bold text-sm text-ink-900">{{ focused.fullName || 'Kỹ thuật viên' }}</p>
      <p class="text-xs text-ink-600 font-num">{{ focusMeta }}</p>
      <div class="flex gap-2 pt-1.5">
        <FhButton variant="secondary" size="sm" class="flex-1 justify-center" data-testid="nearby-focused-details" @click="emit('open-details', focused)">
          Xem hồ sơ
        </FhButton>
        <FhButton variant="primary" size="sm" class="flex-1 justify-center" data-testid="nearby-focused-pick" @click="emit('pick', focused.id)">
          {{ focusedPriority ? 'Bỏ chọn' : 'Chọn thợ này' }}
        </FhButton>
      </div>
    </div>

    <p class="flex items-center gap-1.5 rounded-lg bg-ink-50 px-2.5 py-2 text-xs text-ink-600">
      <Info :size="14" class="shrink-0" aria-hidden="true" />
      <span>Vị trí thợ chỉ hiển thị khoảng ±1 km. Chọn tên thợ dưới bản đồ để xem.</span>
    </p>
  </section>
</template>
