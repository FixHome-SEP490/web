<script setup lang="ts">
import { computed, ref } from 'vue';
import { CheckCircle2 } from 'lucide-vue-next';
import { MapTilerMap, type MapMarker } from '..';
import type { MapCircle } from '../common/MapTilerMap.vue';
import type { ArrivalCheckIn } from '../../api/orders.api';
import { distanceMeters, formatDistance } from '../../utils/geo-route';
import { vnTimeString } from '../../utils/vn-time';

const props = defineProps<{
  /** The customer's address. */
  destination: { lat: number; lng: number } | null;
  checkIn: ArrivalCheckIn;
  /** The valid zone around the address in metres (Backend `geofenceRadiusMeters`). */
  radiusMeters?: number | null;
}>();

/** No map key or the map could not load: the check-in line stays on its own. */
const mapFailed = ref(false);

const meters = computed(() => props.checkIn.distanceMeters
  ?? (props.destination ? distanceMeters(props.checkIn, props.destination) : null));

/** Same wording as Mobile (customer side of `ArrivalCheckInMap`). */
const line = computed(() => {
  const time = props.checkIn.checkedInAt ? ` · ${vnTimeString(props.checkIn.checkedInAt, { hour: '2-digit', minute: '2-digit' })}` : '';
  return meters.value == null
    ? `Kỹ thuật viên đã check-in tại nhà bạn${time}`
    : `Kỹ thuật viên check-in cách địa chỉ của bạn ${formatDistance(meters.value)}${time}`;
});

const markers = computed<MapMarker[]>(() => [
  ...(props.destination ? [{ id: 'destination', lat: props.destination.lat, lng: props.destination.lng, color: '#1D4ED8' }] : []),
  { id: 'checkin', lat: props.checkIn.lat, lng: props.checkIn.lng, color: '#059669' },
]);

const circles = computed<MapCircle[]>(() => (props.destination && props.radiusMeters
  ? [{ id: 'checkin-zone', center: [props.destination.lng, props.destination.lat], radiusMeters: props.radiusMeters, color: '#059669' }]
  : []));

const center = computed(() => props.destination ?? { lat: props.checkIn.lat, lng: props.checkIn.lng });

/** The whole zone must fit in the map: roughly 1.2 × its diameter across ~300 px. */
const zoom = computed(() => {
  const span = Math.max((props.radiusMeters ?? 0) * 2.4, meters.value != null ? meters.value * 2.4 : 0, 600);
  return Math.max(8, Math.min(16, Math.log2((156543 * 300) / span)));
});

const showMap = computed(() => !!props.destination && !mapFailed.value);
</script>

<template>
  <section
    data-testid="arrival-checkin-map"
    aria-label="Vị trí check-in của kỹ thuật viên"
    class="rounded-2xl bg-white border border-ink-200/75 shadow-(--shadow-e1) p-4 sm:p-5 space-y-3 animate-slide-up-delay-1"
  >
    <p
      class="flex items-center gap-2 rounded-xl bg-success-50 px-3 py-2.5 text-sm font-semibold font-num text-success-700 text-pretty"
      data-testid="arrival-checkin-line"
    >
      <CheckCircle2 :size="16" :stroke-width="2" class="shrink-0" aria-hidden="true" />
      <span>{{ line }}</span>
    </p>

    <template v-if="showMap">
      <div class="rounded-xl overflow-hidden border border-ink-200/80">
        <MapTilerMap
          :center="center"
          :markers="markers"
          :circles="circles"
          :zoom="zoom"
          height-class="h-52"
          @failed="mapFailed = true"
        />
      </div>
      <div class="flex flex-wrap gap-3 text-xs text-ink-600 font-num" aria-hidden="true">
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2 w-2 rounded-full bg-brand-700" />
          Địa chỉ sửa chữa
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2 w-2 rounded-full bg-success-600" />
          Vị trí kỹ thuật viên
        </span>
        <span v-if="circles.length" class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full border-[1.5px] border-success-600 bg-success-600/15" />
          Vùng hợp lệ ({{ formatDistance(radiusMeters ?? 0) }})
        </span>
      </div>
    </template>
  </section>
</template>
