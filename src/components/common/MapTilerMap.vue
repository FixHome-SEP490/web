<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useBundledMaplibreWorker } from '../../utils/maplibre-worker';

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  color?: string;
  draggable?: boolean;
}

/** A polyline drawn on the map; coords are [lng, lat]. */
export interface MapLine {
  id: string;
  coords: [number, number][];
  color?: string;
  width?: number;
  dashed?: boolean;
}

/** A circle of a real radius on the ground; center is [lng, lat]. */
export interface MapCircle {
  id: string;
  center: [number, number];
  radiusMeters: number;
  color?: string;
}

const props = withDefaults(defineProps<{
  center: { lat: number; lng: number };
  markers?: MapMarker[];
  lines?: MapLine[];
  circles?: MapCircle[];
  zoom?: number;
  clickToMove?: string; // marker id that a map click repositions
  heightClass?: string;
}>(), {
  markers: () => [],
  lines: () => [],
  circles: () => [],
  zoom: 15,
  clickToMove: undefined,
  heightClass: 'h-72',
});

const emit = defineEmits<{
  'marker-move': [id: string, lat: number, lng: number];
  /** The style loaded: lines and circles are on the map. */
  ready: [];
  /** No key, or the map could not start: callers can show their own text instead. */
  failed: [];
}>();

const mapsKey = import.meta.env.VITE_MAPTILER_KEY as string | undefined;
const containerRef = ref<HTMLDivElement | null>(null);
const mapError = ref(false);
let map: maplibregl.Map | null = null;
const markerInstances = new Map<string, maplibregl.Marker>();
let loaded = false;
/** Source ids drawn by syncShapes, so a removed line or circle is taken off the map. */
const shapeSources = new Set<string>();

function fail() {
  if (mapError.value) return;
  mapError.value = true;
  emit('failed');
}

const DEFAULT_SHAPE_COLOR = '#2563eb';

/** A 64-sided polygon approximating a circle of `radiusMeters` on the ground. */
function circleRing(center: [number, number], radiusMeters: number): [number, number][] {
  const [lng, lat] = center;
  const dLat = radiusMeters / 111_320;
  const dLng = radiusMeters / (111_320 * Math.max(Math.cos((lat * Math.PI) / 180), 1e-6));
  const ring: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const angle = (i / 64) * 2 * Math.PI;
    ring.push([lng + dLng * Math.sin(angle), lat + dLat * Math.cos(angle)]);
  }
  return ring;
}

type ShapeData = Parameters<maplibregl.GeoJSONSource['setData']>[0];
type PaintName = Parameters<maplibregl.Map['setPaintProperty']>[1];
type PaintValue = Parameters<maplibregl.Map['setPaintProperty']>[2];

function upsertSource(id: string, data: ShapeData) {
  if (!map) return;
  const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource(id, { type: 'geojson', data });
}

function setPaint(layerId: string, paint: Record<string, unknown>) {
  if (!map) return;
  for (const [key, value] of Object.entries(paint)) map.setPaintProperty(layerId, key as PaintName, value as PaintValue);
}

function syncShapes(lines: MapLine[], circles: MapCircle[]) {
  if (!map || !loaded) return;
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.coords.length < 2) continue;
    const id = `fh-line-${line.id}`;
    seen.add(id);
    upsertSource(id, { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.coords } });
    const paint: Record<string, unknown> = {
      'line-color': line.color || DEFAULT_SHAPE_COLOR,
      'line-width': line.width ?? 4,
      'line-opacity': 0.9,
    };
    if (line.dashed) paint['line-dasharray'] = [2, 2];
    if (map.getLayer(id)) {
      // null resets the dash to a solid line when `dashed` is switched off.
      setPaint(id, { 'line-dasharray': null, ...paint });
    } else {
      map.addLayer({
        id, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint,
      } as maplibregl.LayerSpecification);
    }
  }
  for (const circle of circles) {
    if (!(circle.radiusMeters > 0)) continue;
    const id = `fh-circle-${circle.id}`;
    seen.add(id);
    const color = circle.color || DEFAULT_SHAPE_COLOR;
    upsertSource(id, { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circleRing(circle.center, circle.radiusMeters)] } });
    if (map.getLayer(`${id}-fill`)) {
      setPaint(`${id}-fill`, { 'fill-color': color });
      setPaint(`${id}-outline`, { 'line-color': color });
    } else {
      map.addLayer({ id: `${id}-fill`, type: 'fill', source: id, paint: { 'fill-color': color, 'fill-opacity': 0.15 } });
      map.addLayer({ id: `${id}-outline`, type: 'line', source: id, paint: { 'line-color': color, 'line-width': 2, 'line-opacity': 0.8 } });
    }
  }
  for (const id of shapeSources) {
    if (seen.has(id)) continue;
    for (const layerId of [id, `${id}-fill`, `${id}-outline`]) if (map.getLayer(layerId)) map.removeLayer(layerId);
    if (map.getSource(id)) map.removeSource(id);
  }
  shapeSources.clear();
  for (const id of seen) shapeSources.add(id);
}

function syncMarkers(list: MapMarker[]) {
  if (!map) return;
  const seen = new Set<string>();
  for (const m of list) {
    seen.add(m.id);
    let instance = markerInstances.get(m.id);
    if (!instance) {
      instance = new maplibregl.Marker({ color: m.color || '#2563eb', draggable: !!m.draggable })
        .setLngLat([m.lng, m.lat])
        .addTo(map);
      if (m.draggable) {
        instance.on('dragend', () => {
          const pos = instance!.getLngLat();
          emit('marker-move', m.id, pos.lat, pos.lng);
        });
      }
      markerInstances.set(m.id, instance);
    } else {
      instance.setLngLat([m.lng, m.lat]);
    }
  }
  for (const [id, instance] of markerInstances) {
    if (!seen.has(id)) {
      instance.remove();
      markerInstances.delete(id);
    }
  }
}

function flyTo(lat: number, lng: number) {
  map?.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 16) });
}

/** The pin the user moves (or the first one), else the centre prop. */
function focusPoint(): { lat: number; lng: number } {
  const pin = props.markers.find((m) => m.id === props.clickToMove) ?? props.markers[0];
  return pin ? { lat: pin.lat, lng: pin.lng } : props.center;
}

/**
 * Re-measure the container and put the pin back in the middle. A map created
 * inside a hidden tab (0×0 container) keeps a wrong size and centre, so a click
 * then lands far from where it looks (PO 12/10/2026: the pin ended up at sea).
 */
function refresh() {
  if (!map) return;
  map.resize();
  const p = focusPoint();
  map.jumpTo({ center: [p.lng, p.lat], zoom: props.zoom });
}

defineExpose({ flyTo, refresh, failed: mapError });

let resizeObserver: ResizeObserver | null = null;
/** True while the container has no size; the next real size re-centres the map. */
let hidden = false;

const hasSize = (el: HTMLElement) => el.clientWidth > 0 && el.clientHeight > 0;

onMounted(() => {
  if (!mapsKey || !containerRef.value) {
    fail();
    return;
  }
  try {
    useBundledMaplibreWorker();
    map = new maplibregl.Map({
      container: containerRef.value,
      style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${mapsKey}`,
      center: [props.center.lng, props.center.lat],
      zoom: props.zoom,
      attributionControl: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    hidden = !hasSize(containerRef.value);
    map.on('load', () => {
      loaded = true;
      syncMarkers(props.markers);
      try {
        syncShapes(props.lines, props.circles);
      } catch {
        // A bad shape must not take the markers down with it.
      }
      map?.resize();
      emit('ready');
    });
    // A wrong key or no network fails the style request: nothing would ever draw.
    map.on('error', () => {
      if (loaded || !map || map.isStyleLoaded()) return;
      fail();
      // The container leaves the DOM with the failure note; free the dead map outside its own event.
      const dead = map;
      map = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      setTimeout(() => dead.remove(), 0);
    });
    if (typeof ResizeObserver !== 'undefined') {
      const el = containerRef.value;
      resizeObserver = new ResizeObserver(() => {
        if (!map) return;
        if (!hasSize(el)) {
          hidden = true;
          return;
        }
        if (hidden) {
          hidden = false;
          refresh();
        } else {
          map.resize();
        }
      });
      resizeObserver.observe(el);
    }
    if (props.clickToMove) {
      map.on('click', (e: maplibregl.MapMouseEvent) => {
        if (!props.clickToMove) return;
        emit('marker-move', props.clickToMove, e.lngLat.lat, e.lngLat.lng);
      });
    }
  } catch {
    fail();
  }
});

watch(() => props.markers, (list) => syncMarkers(list), { deep: true });
watch(() => [props.lines, props.circles] as const, ([lines, circles]) => {
  try {
    syncShapes(lines, circles);
  } catch {
    // Keep the map usable; the next change retries.
  }
}, { deep: true });
watch(() => props.center, (c) => { if (map) map.setCenter([c.lng, c.lat]); });

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  markerInstances.clear();
  shapeSources.clear();
  loaded = false;
  map?.remove();
  map = null;
});
</script>

<template>
  <div class="relative w-full rounded-2xl overflow-hidden border border-ink-200 bg-ink-50" :class="heightClass">
    <div v-if="mapError" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-4 text-ink-400">
      <span class="text-sm font-medium">Chưa cấu hình bản đồ</span>
      <span class="text-xs">Thiếu VITE_MAPTILER_KEY trong biến môi trường.</span>
    </div>
    <div v-else ref="containerRef" style="position: absolute; inset: 0;" />
  </div>
</template>
