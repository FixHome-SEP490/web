// NOT RUN: written with the customer check-in map; typechecked only, not executed in this change.
// PO 14/12/2026: after the technician checks in, the customer sees the valid zone around the address and where the
// check-in happened, with Mobile's wording; the line stays when the map cannot be shown.
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, onMounted } from 'vue';

vi.mock('../src/api/client', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
  getHttpStatus: () => undefined,
  registerAuthSessionInvalidator: vi.fn(),
}));
vi.mock('maplibre-gl', () => ({ Map: vi.fn(), Marker: vi.fn(), NavigationControl: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('../src/utils/maplibre-worker', () => ({ useBundledMaplibreWorker: vi.fn() }));

import ArrivalCheckInMap from '../src/components/customer/ArrivalCheckInMap.vue';
import { readArrivalCheckIn, type ArrivalCheckIn } from '../src/api/orders.api';

const destination = { lat: 10.01, lng: 106 };
const checkIn: ArrivalCheckIn = { lat: 10, lng: 106, accuracyMeters: 12, distanceMeters: 1120, checkedInAt: '2026-12-18T03:05:00.000Z' };

const MapStub = defineComponent({
  props: { circles: { type: Array, default: () => [] }, markers: { type: Array, default: () => [] } },
  setup(props) {
    return () => h('div', { 'data-testid': 'map-stub', 'data-circles': props.circles.length, 'data-markers': props.markers.length });
  },
});
const FailedMapStub = defineComponent({
  emits: ['failed'],
  setup(_props, { emit }) {
    onMounted(() => emit('failed'));
    return () => h('div', { 'data-testid': 'map-stub' });
  },
});

function render(props: Partial<{ destination: typeof destination | null; checkIn: ArrivalCheckIn; radiusMeters: number | null }> = {}, map: unknown = MapStub) {
  return mount(ArrivalCheckInMap, {
    props: { destination, checkIn, radiusMeters: 5000, ...props },
    global: { stubs: { MapTilerMap: map as never } },
  });
}
const line = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="arrival-checkin-line"]').text();

describe('ArrivalCheckInMap', () => {
  it('says how far from the address the technician checked in, and when', () => {
    expect(line(render())).toBe('Kỹ thuật viên check-in cách địa chỉ của bạn 1,1 km · 10:05');
  });

  it('measures the distance itself when the server sent none', () => {
    expect(line(render({ checkIn: { ...checkIn, distanceMeters: null } }))).toContain('cách địa chỉ của bạn 1,1 km');
  });

  it('draws the valid zone, both pins and the legend', () => {
    const wrapper = render();
    const map = wrapper.get('[data-testid="map-stub"]');
    expect(map.attributes('data-circles')).toBe('1');
    expect(map.attributes('data-markers')).toBe('2');
    expect(wrapper.text()).toContain('Địa chỉ sửa chữa');
    expect(wrapper.text()).toContain('Vị trí kỹ thuật viên');
    expect(wrapper.text()).toContain('Vùng hợp lệ (5,0 km)');
  });

  it('keeps the line and drops the map when the map fails', async () => {
    const wrapper = render({}, FailedMapStub);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="map-stub"]').exists()).toBe(false);
    expect(line(wrapper)).toBe('Kỹ thuật viên check-in cách địa chỉ của bạn 1,1 km · 10:05');
    expect(wrapper.text()).not.toContain('Vùng hợp lệ');
  });

  it('never renders blank without an address', () => {
    const wrapper = render({ destination: null, checkIn: { ...checkIn, distanceMeters: null } });
    expect(wrapper.find('[data-testid="map-stub"]').exists()).toBe(false);
    expect(line(wrapper)).toBe('Kỹ thuật viên đã check-in tại nhà bạn · 10:05');
  });
});

describe('readArrivalCheckIn', () => {
  it('reads the backend shape and drops what is not a point', () => {
    expect(readArrivalCheckIn({ lat: '10', lng: 106, accuracyMeters: 8, distanceMeters: null, checkedInAt: '2026-12-18T03:05:00.000Z' }))
      .toEqual({ lat: 10, lng: 106, accuracyMeters: 8, distanceMeters: null, checkedInAt: '2026-12-18T03:05:00.000Z' });
    expect(readArrivalCheckIn(null)).toBeNull();
    expect(readArrivalCheckIn({ lat: null, lng: 106 })).toBeNull();
  });
});
