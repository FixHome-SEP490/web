<script setup lang="ts">
/**
 * PO 14/12/2026: once the technician has checked in, the trip is kept: distance driven and time
 * from setting out (fixed by Backend from the recorded GPS points), with the path on a map.
 * A customer sees only the stretch near their address. The numbers stay if the map cannot load.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Info } from 'lucide-vue-next';
import { ordersApi, type OrderRoute, type ServiceOrderItem } from '../../api/orders.api';
import MapTilerMap, { type MapLine, type MapMarker } from './MapTilerMap.vue';
import { decodePolyline6, formatDistance, formatDuration } from '../../utils/geo-route';

const props = defineProps<{
  order: ServiceOrderItem;
  role: 'customer' | 'technician';
}>();

const summary = computed(() => props.order.travelSummary ?? null);
const route = ref<OrderRoute | null>(null);
const mapFailed = ref(false);
let seq = 0;

// Keyed on a string so a refreshed order object does not fetch the route again.
watch(
  () => (summary.value ? props.order.id : ''),
  async (orderId) => {
    const mine = ++seq;
    route.value = null;
    mapFailed.value = false;
    if (!orderId) return;
    try {
      const r = await ordersApi.getOrderRoute(orderId);
      if (mine === seq) route.value = r;
    } catch {
      // The distance and time rows still show.
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => { seq += 1; });

const traveled = computed(() => route.value?.points ?? []);
const planned = computed(() => (route.value?.plannedGeometry ? decodePolyline6(route.value.plannedGeometry) : []));
const destination = computed(() => {
  const d = props.order.destination;
  return d && Number.isFinite(d.lat) && Number.isFinite(d.lng) ? d : null;
});

const mapLines = computed<MapLine[]>(() => [
  ...(planned.value.length > 1
    ? [{ id: 'planned-route', coords: planned.value.map((p): [number, number] => [p.lng, p.lat]), color: '#1D4ED8', width: 4, dashed: true }]
    : []),
  ...(traveled.value.length > 1 ? [{ id: 'traveled-route', coords: traveled.value, color: '#059669', width: 5 }] : []),
]);
const mapMarkers = computed<MapMarker[]>(() =>
  destination.value ? [{ id: 'destination', lat: destination.value.lat, lng: destination.value.lng, color: '#1D4ED8' }] : []);
const mapCenter = computed(() => {
  const last = traveled.value[traveled.value.length - 1];
  if (last) return { lat: last[1], lng: last[0] };
  return destination.value;
});
const showMap = computed(() => !mapFailed.value && !!mapCenter.value && traveled.value.length > 1);
</script>

<template>
  <section
    v-if="summary"
    data-testid="travel-route-section"
    class="rounded-2xl bg-white border border-ink-200/75 shadow-(--shadow-e1) p-5 sm:p-6 space-y-3"
  >
    <h2 class="text-base font-semibold text-ink-900">Lộ trình di chuyển</h2>
    <dl class="rounded-xl bg-ink-50/80 p-3.5 space-y-2 text-sm">
      <div class="flex items-baseline justify-between gap-3">
        <dt class="text-ink-500">Quãng đường</dt>
        <dd class="font-num font-semibold text-ink-900" data-testid="travel-route-distance">{{ formatDistance(summary.distanceMeters) }}</dd>
      </div>
      <div class="flex items-baseline justify-between gap-3">
        <dt class="text-ink-500">Thời gian di chuyển</dt>
        <dd class="font-num font-semibold text-ink-900" data-testid="travel-route-duration">{{ formatDuration(summary.durationSeconds) }}</dd>
      </div>
    </dl>

    <div v-if="showMap && mapCenter" class="space-y-2" data-testid="travel-route-map">
      <MapTilerMap
        :center="mapCenter"
        :markers="mapMarkers"
        :lines="mapLines"
        :zoom="14"
        height-class="h-52 sm:h-60"
        @failed="mapFailed = true"
      />
      <div class="flex flex-wrap gap-3 text-xs text-ink-600" aria-hidden="true">
        <span class="inline-flex items-center gap-1.5">
          <span class="h-0.75 w-3.5 rounded-full bg-success-600" />
          Đoạn đường đã đi
        </span>
        <span v-if="planned.length > 1" class="inline-flex items-center gap-1.5">
          <span class="h-0.75 w-3.5 rounded-full bg-brand-700" />
          Lộ trình dự kiến
        </span>
        <span v-if="destination" class="inline-flex items-center gap-1.5">
          <span class="h-2 w-2 rounded-full bg-brand-700" />
          Địa chỉ sửa chữa
        </span>
      </div>
      <p
        v-if="role === 'customer'"
        class="flex items-center gap-1.5 rounded-lg bg-ink-50/80 px-2.5 py-2 text-xs text-ink-600"
        data-testid="travel-route-customer-note"
      >
        <Info :size="14" class="shrink-0" aria-hidden="true" />
        Chỉ hiển thị đoạn đường gần địa chỉ của bạn.
      </p>
    </div>
  </section>
</template>
