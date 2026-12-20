// NOT RUN: written with the live ETA feature; typechecked only, not executed in this change.
// PO 14/12/2026: the customer sees the ETA and the planned road while the technician is on the way,
// with the same wording as Mobile; the ETA text must stay even when the map cannot be shown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, onMounted } from 'vue';
import LiveArrivalCard from '../src/components/customer/LiveArrivalCard.vue';
import type { ServiceOrderItem } from '../src/api/orders.api';

// The no-key case mounts the real MapTilerMap; it must give up before touching maplibre.
vi.mock('maplibre-gl', () => ({ Map: vi.fn(), Marker: vi.fn(), NavigationControl: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('../src/utils/maplibre-worker', () => ({ useBundledMaplibreWorker: vi.fn() }));

const baseOrder = {
  id: 'order-1', code: 'FH-1', bookingId: 'booking-1', serviceName: 'Sửa máy lạnh', status: 'EN_ROUTE',
  customerName: 'Khách thử', customerPhone: '0900000000', addressSummary: '12 Đường Thử, Quận 1',
  scheduledAt: '2026-12-18T03:00:00.000Z', laborTotal: 0, partsTotal: 0, grandTotal: 0, paymentStatus: 'UNPAID',
  destination: { lat: 10.01, lng: 106 },
  technicianLocation: { lat: 10, lng: 106, updatedAt: '2026-12-18T03:00:00.000Z' },
} as ServiceOrderItem;

const MapStub = defineComponent({
  props: { lines: { type: Array, default: () => [] } },
  setup(props) {
    return () => h('div', { 'data-testid': 'map-stub', 'data-lines': props.lines.length });
  },
});
const FailedMapStub = defineComponent({
  emits: ['failed'],
  setup(_props, { emit }) {
    onMounted(() => emit('failed'));
    return () => h('div', { 'data-testid': 'map-stub' });
  },
});

function render(order: Partial<ServiceOrderItem>, map: unknown = MapStub) {
  return mount(LiveArrivalCard, {
    props: { order: { ...baseOrder, ...order }, markers: [] },
    global: { stubs: { MapTilerMap: map as never } },
  });
}
const headline = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="live-arrival-headline"]').text();

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('LiveArrivalCard headline', () => {
  it('shows the road ETA and remaining distance from MapTiler', () => {
    const wrapper = render({ eta: { seconds: 720, distanceMeters: 3420, source: 'maptiler', updatedAt: '2026-12-18T03:00:00.000Z' } });
    expect(headline(wrapper)).toBe('Còn khoảng 12 phút · 3,4 km');
  });

  it('says "Ước tính" when the ETA is only an estimate', () => {
    const wrapper = render({ eta: { seconds: 720, distanceMeters: 3420, source: 'estimate', updatedAt: '2026-12-18T03:00:00.000Z' } });
    expect(headline(wrapper)).toBe('Ước tính còn khoảng 12 phút · 3,4 km');
  });

  it('leaves the distance out when the server sent none', () => {
    const wrapper = render({ eta: { seconds: 3900, distanceMeters: null, source: 'maptiler', updatedAt: '2026-12-18T03:00:00.000Z' } });
    expect(headline(wrapper)).toBe('Còn khoảng 1 giờ 5 phút');
  });

  it('falls back to the straight-line distance without an ETA', () => {
    const wrapper = render({ eta: null });
    expect(headline(wrapper)).toBe('Cách địa chỉ khoảng 1,1 km (đường chim bay)');
  });

  it('waits for GPS when the technician position is unknown', () => {
    const wrapper = render({ technicianLocation: null, eta: null });
    expect(headline(wrapper)).toBe('Đang chờ tín hiệu GPS của kỹ thuật viên');
  });
});

describe('LiveArrivalCard route line', () => {
  it('draws the planned road and labels it in the legend', () => {
    const wrapper = render({ routeGeometry: 'spwpSkhoojEmEqDjBcClG}I\\c@' });
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-lines')).toBe('1');
    expect(wrapper.text()).toContain('Lộ trình dự kiến');
  });

  it('draws no line and no legend entry without a route', () => {
    const wrapper = render({ routeGeometry: null });
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-lines')).toBe('0');
    expect(wrapper.text()).not.toContain('Lộ trình dự kiến');
  });
});

describe('LiveArrivalCard without a map', () => {
  it('keeps the ETA text when the map fails to load', async () => {
    const wrapper = render({ eta: { seconds: 720, distanceMeters: 3420, source: 'maptiler', updatedAt: '2026-12-18T03:00:00.000Z' } }, FailedMapStub);
    await wrapper.vm.$nextTick();
    expect(headline(wrapper)).toBe('Còn khoảng 12 phút · 3,4 km');
    expect(wrapper.find('[data-testid="arrival-map-unavailable"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="map-stub"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="arrival-expand-map"]').exists()).toBe(false);
  });

  it('keeps the ETA text when no map key is configured', async () => {
    vi.stubEnv('VITE_MAPTILER_KEY', '');
    const wrapper = mount(LiveArrivalCard, {
      props: { order: { ...baseOrder, eta: { seconds: 720, distanceMeters: 3420, source: 'estimate', updatedAt: '2026-12-18T03:00:00.000Z' } }, markers: [] },
    });
    await wrapper.vm.$nextTick();
    expect(headline(wrapper)).toBe('Ước tính còn khoảng 12 phút · 3,4 km');
    expect(wrapper.find('[data-testid="arrival-map-unavailable"]').exists()).toBe(true);
  });
});
