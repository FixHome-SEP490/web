<script setup lang="ts">
/**
 * PO 14/12/2026: before setting out, the technician sees the distance and time to the customer
 * (MapTiler through Backend) and can hand the drive to Google Maps. The browser is asked for the
 * position only when the technician presses the button; on any failure only the Maps link stays.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ExternalLink, Navigation } from 'lucide-vue-next';
import { ordersApi, type RoutePreview } from '../../api/orders.api';
import MapTilerMap, { type MapLine, type MapMarker } from '../common/MapTilerMap.vue';
import { getBestPosition } from '../../utils/best-position';
import { decodePolyline6, formatDistance, formatDuration, type LatLng } from '../../utils/geo-route';

const props = defineProps<{
  orderId: string;
  mapsUrl: string;
  destination?: LatLng | null;
}>();

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; from: LatLng; route: RoutePreview }
  | { kind: 'failed' };

const state = ref<State>({ kind: 'idle' });
const mapFailed = ref(false);
let seq = 0;

watch(() => props.orderId, () => {
  seq += 1;
  state.value = { kind: 'idle' };
  mapFailed.value = false;
});
onBeforeUnmount(() => { seq += 1; });

async function showRoute() {
  const mine = ++seq;
  state.value = { kind: 'loading' };
  mapFailed.value = false;
  try {
    const p = await getBestPosition({ goodEnoughMeters: 200, maxWaitMs: 8_000 });
    if (mine !== seq) return;
    const from = { lat: p.lat, lng: p.lng };
    const route = await ordersApi.getRoutePreview(props.orderId, from);
    if (mine !== seq) return;
    state.value = route ? { kind: 'ready', from, route } : { kind: 'failed' };
  } catch {
    if (mine === seq) state.value = { kind: 'failed' };
  }
}

const ready = computed(() => (state.value.kind === 'ready' ? state.value : null));
const isEstimate = computed(() => ready.value?.route.source === 'estimate');
const summaryText = computed(() => {
  const r = ready.value?.route;
  if (!r) return '';
  return `${formatDistance(r.distanceMeters)} · ${r.source === 'estimate' ? 'ước tính ' : ''}khoảng ${formatDuration(r.durationSeconds)}`;
});

const isLatLng = (p: LatLng | null | undefined): p is LatLng => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const mapMarkers = computed<MapMarker[]>(() => {
  if (!ready.value) return [];
  return [
    { id: 'technician', lat: ready.value.from.lat, lng: ready.value.from.lng, color: '#2563EB' },
    ...(isLatLng(props.destination) ? [{ id: 'destination', lat: props.destination.lat, lng: props.destination.lng, color: '#059669' }] : []),
  ];
});
const mapLines = computed<MapLine[]>(() => {
  if (!ready.value) return [];
  const road = ready.value.route.geometry ? decodePolyline6(ready.value.route.geometry) : [];
  if (road.length > 1) {
    return [{ id: 'route-preview', coords: road.map((p): [number, number] => [p.lng, p.lat]), color: '#1D4ED8', width: 5 }];
  }
  // An estimate has no road: a dashed straight line says only "this way".
  if (isLatLng(props.destination)) {
    return [{
      id: 'route-preview',
      coords: [[ready.value.from.lng, ready.value.from.lat], [props.destination.lng, props.destination.lat]],
      color: '#1D4ED8',
      width: 3,
      dashed: true,
    }];
  }
  return [];
});

const mapsLinkClass = 'h-11 w-full px-3.5 rounded-xl border border-brand-200 bg-brand-50/90 text-sm font-semibold text-brand-700 hover:bg-brand-100 active:scale-[0.98] transition-[background-color,transform] duration-150 inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600';
</script>

<template>
  <a
    v-if="state.kind === 'failed'"
    :href="mapsUrl"
    target="_blank"
    rel="noopener noreferrer"
    :class="mapsLinkClass"
    data-testid="route-preview-open-maps"
  >
    <ExternalLink :size="16" class="shrink-0" aria-hidden="true" /> Mở Google Maps chỉ đường
  </a>
  <section
    v-else
    data-testid="route-preview-card"
    aria-label="Đường đến nhà khách"
    class="rounded-xl border border-ink-200 bg-white p-3.5 space-y-3"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="h-8 w-8 shrink-0 rounded-lg bg-brand-50 text-brand-700 inline-flex items-center justify-center" aria-hidden="true">
          <Navigation :size="16" />
        </span>
        <h3 class="text-sm sm:text-base font-semibold text-ink-900 truncate">Đường đến nhà khách</h3>
      </div>
      <span
        v-if="ready"
        class="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold"
        :class="isEstimate ? 'bg-warning-50 text-warning-800' : 'bg-brand-50 text-brand-700'"
        data-testid="route-preview-badge"
      >
        {{ isEstimate ? 'Ước tính' : 'Tuyến gợi ý' }}
      </span>
    </div>

    <div
      v-if="state.kind === 'idle'"
      class="rounded-lg bg-brand-50/70 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
    >
      <p class="text-sm text-ink-600 text-pretty min-w-0 flex-[1_1_14rem]">Cho phép vị trí để xem khoảng cách và thời gian di chuyển.</p>
      <button
        type="button"
        class="h-9 px-3 rounded-lg bg-white border border-brand-200 text-sm font-semibold text-brand-700 hover:bg-brand-100 active:scale-[0.98] transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        data-testid="route-preview-allow"
        @click="showRoute"
      >
        Cho phép
      </button>
    </div>

    <p
      v-else-if="state.kind === 'loading'"
      class="flex items-center gap-2 text-sm text-ink-600"
      data-testid="route-preview-loading"
      aria-live="polite"
    >
      <span class="h-4 w-4 rounded-full border-2 border-brand-200 border-t-brand-600 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      Đang tính lộ trình…
    </p>

    <template v-else-if="ready">
      <p
        class="rounded-lg bg-brand-50/70 px-3 py-2.5 text-sm font-semibold font-num text-brand-700"
        data-testid="route-preview-summary"
        aria-live="polite"
      >
        {{ summaryText }}
      </p>
      <MapTilerMap
        v-if="!mapFailed && mapLines.length"
        :center="ready.from"
        :markers="mapMarkers"
        :lines="mapLines"
        :zoom="13"
        height-class="h-48 sm:h-56"
        @failed="mapFailed = true"
      />
    </template>

    <a
      :href="mapsUrl"
      target="_blank"
      rel="noopener noreferrer"
      :class="mapsLinkClass"
      data-testid="route-preview-open-maps"
    >
      <ExternalLink :size="16" class="shrink-0" aria-hidden="true" /> Mở Google Maps chỉ đường
    </a>
  </section>
</template>
