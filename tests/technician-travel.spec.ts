// NOT RUN: written with the technician travel feature (route preview, travel route, km per period); typechecked only, not executed in this change.
// PO 14/12/2026: the technician sees distance and time to the customer before leaving, both sides see the trip once checked in,
// and the earnings page says how far the technician drove in the period. Wording follows Mobile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, onMounted } from 'vue';

const { apiClient, getBestPosition, getMyEarnings, getMyWallet, push } = vi.hoisted(() => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
  getBestPosition: vi.fn(),
  getMyEarnings: vi.fn(),
  getMyWallet: vi.fn(),
  push: vi.fn(),
}));
vi.mock('../src/api/client', () => ({
  default: apiClient,
  staffKycRequestConfig: vi.fn(),
  getHttpStatus: () => undefined,
  registerAuthSessionInvalidator: vi.fn(),
}));
vi.mock('../src/utils/best-position', () => ({ getBestPosition }));
vi.mock('../src/api/technician-earnings.api', () => ({ technicianEarningsApi: { getMyEarnings } }));
vi.mock('../src/api/wallet.api', () => ({ walletApi: { getMyWallet } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('maplibre-gl', () => ({ Map: vi.fn(), Marker: vi.fn(), NavigationControl: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('../src/utils/maplibre-worker', () => ({ useBundledMaplibreWorker: vi.fn() }));

import {
  normalizeOrderRoute,
  normalizeRoutePreview,
  normalizeTravelStats,
  ordersApi,
  type ServiceOrderItem,
} from '../src/api/orders.api';
import RoutePreviewCard from '../src/components/technician/RoutePreviewCard.vue';
import TravelRouteSection from '../src/components/common/TravelRouteSection.vue';
import TechnicianEarningsPage from '../src/pages/technician/TechnicianEarningsPage.vue';

const MapStub = defineComponent({
  props: { lines: { type: Array, default: () => [] }, markers: { type: Array, default: () => [] } },
  setup(props) {
    return () => h('div', { 'data-testid': 'map-stub', 'data-lines': props.lines.length, 'data-markers': props.markers.length });
  },
});
const FailedMapStub = defineComponent({
  emits: ['failed'],
  setup(_props, { emit }) {
    onMounted(() => emit('failed'));
    return () => h('div', { 'data-testid': 'map-stub' });
  },
});

beforeEach(() => {
  apiClient.get.mockReset();
  apiClient.post.mockReset();
  getBestPosition.mockReset();
  getMyEarnings.mockReset();
  getMyWallet.mockReset();
  push.mockReset();
});

describe('travel api', () => {
  it('reads the route of an order and drops broken points', () => {
    expect(normalizeOrderRoute({
      points: [[106.7, 10.8], ['x', 10], [106.71], [106.72, 10.81]],
      plannedGeometry: '',
      travelSummary: { distanceMeters: 4200, durationSeconds: 900 },
    })).toEqual({
      points: [[106.7, 10.8], [106.72, 10.81]],
      plannedGeometry: null,
      travelSummary: { distanceMeters: 4200, durationSeconds: 900 },
    });
    expect(normalizeOrderRoute(null)).toEqual({ points: [], plannedGeometry: null, travelSummary: null });
    expect(normalizeOrderRoute({ travelSummary: { distanceMeters: 'a', durationSeconds: 1 } }).travelSummary).toBeNull();
  });

  it('reads a route preview, null without numbers, anything but maptiler as an estimate', () => {
    expect(normalizeRoutePreview({ distanceMeters: 3400, durationSeconds: 720, geometry: 'abc', source: 'maptiler' }))
      .toEqual({ distanceMeters: 3400, durationSeconds: 720, geometry: 'abc', source: 'maptiler' });
    expect(normalizeRoutePreview({ distanceMeters: 3400, durationSeconds: 720, geometry: null, source: 'other' }))
      .toMatchObject({ geometry: null, source: 'estimate' });
    expect(normalizeRoutePreview({ distanceMeters: 3400 })).toBeNull();
    expect(normalizeRoutePreview(undefined)).toBeNull();
  });

  it('reads travel stats as zeros when the server sent nothing usable', () => {
    expect(normalizeTravelStats({ trips: 3, distanceMeters: 12500, durationSeconds: 3600 })).toEqual({ trips: 3, distanceMeters: 12500, durationSeconds: 3600 });
    expect(normalizeTravelStats({ trips: 'x', distanceMeters: -5 })).toEqual({ trips: 0, distanceMeters: 0, durationSeconds: 0 });
  });

  it('calls the Backend paths', async () => {
    apiClient.get.mockResolvedValueOnce({ data: { data: { points: [], plannedGeometry: null, travelSummary: null } } });
    await ordersApi.getOrderRoute('o-1');
    expect(apiClient.get).toHaveBeenLastCalledWith('/service-orders/o-1/route');

    apiClient.post.mockResolvedValueOnce({ data: { data: { distanceMeters: 1, durationSeconds: 2, geometry: null, source: 'estimate' } } });
    await ordersApi.getRoutePreview('o-1', { lat: 10.8, lng: 106.7 });
    expect(apiClient.post).toHaveBeenLastCalledWith('/service-orders/o-1/route-preview', { lat: 10.8, lng: 106.7 });

    apiClient.get.mockResolvedValueOnce({ data: { data: { trips: 1, distanceMeters: 2, durationSeconds: 3 } } });
    await expect(ordersApi.getTravelStats({ from: '2026-10-01', to: '2026-10-31' })).resolves.toEqual({ trips: 1, distanceMeters: 2, durationSeconds: 3 });
    expect(apiClient.get).toHaveBeenLastCalledWith('/service-orders/my/travel-stats', { params: { from: '2026-10-01', to: '2026-10-31' } });
  });
});

describe('RoutePreviewCard', () => {
  const render = () => mount(RoutePreviewCard, {
    props: { orderId: 'o-1', mapsUrl: 'https://www.google.com/maps/dir/?api=1&destination=10.8,106.7', destination: { lat: 10.8, lng: 106.7 } },
    global: { stubs: { MapTilerMap: MapStub } },
  });

  it('does not ask for the position until the technician presses the button', async () => {
    getBestPosition.mockResolvedValue({ lat: 10.78, lng: 106.69, accuracyMeters: 20 });
    apiClient.post.mockResolvedValue({ data: { data: { distanceMeters: 3400, durationSeconds: 720, geometry: null, source: 'estimate' } } });
    const wrapper = render();
    await flushPromises();
    expect(getBestPosition).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Cho phép vị trí để xem khoảng cách và thời gian di chuyển.');

    await wrapper.get('[data-testid="route-preview-allow"]').trigger('click');
    await flushPromises();
    expect(getBestPosition).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith('/service-orders/o-1/route-preview', { lat: 10.78, lng: 106.69 });
    expect(wrapper.get('[data-testid="route-preview-badge"]').text()).toBe('Ước tính');
    expect(wrapper.get('[data-testid="route-preview-summary"]').text()).toBe('3,4 km · ước tính khoảng 12 phút');
    // An estimate has no road: one dashed straight line between the two pins.
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-lines')).toBe('1');
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-markers')).toBe('2');
  });

  it('calls a MapTiler road a suggested route', async () => {
    getBestPosition.mockResolvedValue({ lat: 10.78, lng: 106.69, accuracyMeters: 20 });
    apiClient.post.mockResolvedValue({ data: { data: { distanceMeters: 850, durationSeconds: 300, geometry: null, source: 'maptiler' } } });
    const wrapper = render();
    await wrapper.get('[data-testid="route-preview-allow"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="route-preview-badge"]').text()).toBe('Tuyến gợi ý');
    expect(wrapper.get('[data-testid="route-preview-summary"]').text()).toBe('850 m · khoảng 5 phút');
  });

  it('keeps only the Google Maps link when the position is refused', async () => {
    getBestPosition.mockRejectedValue(new Error('denied'));
    const wrapper = render();
    await wrapper.get('[data-testid="route-preview-allow"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="route-preview-card"]').exists()).toBe(false);
    const link = wrapper.get('[data-testid="route-preview-open-maps"]');
    expect(link.text()).toContain('Mở Google Maps chỉ đường');
    expect(link.attributes('href')).toContain('google.com/maps');
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('keeps only the Google Maps link when Backend cannot answer', async () => {
    getBestPosition.mockResolvedValue({ lat: 10.78, lng: 106.69, accuracyMeters: 20 });
    apiClient.post.mockRejectedValue({ response: { status: 422 } });
    const wrapper = render();
    await wrapper.get('[data-testid="route-preview-allow"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="route-preview-card"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="route-preview-open-maps"]').exists()).toBe(true);
  });
});

describe('TravelRouteSection', () => {
  const order = (extra: Partial<ServiceOrderItem> = {}) => ({
    id: 'o-1',
    destination: { lat: 10.8, lng: 106.7 },
    travelSummary: { distanceMeters: 4200, durationSeconds: 900 },
    ...extra,
  }) as ServiceOrderItem;

  it('shows distance and time, and the path for the customer with the privacy note', async () => {
    apiClient.get.mockResolvedValue({ data: { data: { points: [[106.69, 10.79], [106.7, 10.8]], plannedGeometry: null, travelSummary: null } } });
    const wrapper = mount(TravelRouteSection, { props: { order: order(), role: 'customer' }, global: { stubs: { MapTilerMap: MapStub } } });
    await flushPromises();
    expect(apiClient.get).toHaveBeenCalledWith('/service-orders/o-1/route');
    expect(wrapper.text()).toContain('Lộ trình di chuyển');
    expect(wrapper.get('[data-testid="travel-route-distance"]').text()).toBe('4,2 km');
    expect(wrapper.get('[data-testid="travel-route-duration"]').text()).toBe('15 phút');
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-lines')).toBe('1');
    expect(wrapper.text()).toContain('Chỉ hiển thị đoạn đường gần địa chỉ của bạn.');
  });

  it('keeps the text when the map cannot load', async () => {
    apiClient.get.mockResolvedValue({ data: { data: { points: [[106.69, 10.79], [106.7, 10.8]], plannedGeometry: null, travelSummary: null } } });
    const wrapper = mount(TravelRouteSection, { props: { order: order(), role: 'technician' }, global: { stubs: { MapTilerMap: FailedMapStub } } });
    await flushPromises();
    expect(wrapper.find('[data-testid="map-stub"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="travel-route-distance"]').text()).toBe('4,2 km');
    expect(wrapper.get('[data-testid="travel-route-duration"]').text()).toBe('15 phút');
  });

  it('keeps the text when the route cannot be read, and shows nothing without a trip', async () => {
    apiClient.get.mockRejectedValue(new Error('offline'));
    const wrapper = mount(TravelRouteSection, { props: { order: order(), role: 'technician' }, global: { stubs: { MapTilerMap: MapStub } } });
    await flushPromises();
    expect(wrapper.get('[data-testid="travel-route-distance"]').text()).toBe('4,2 km');

    apiClient.get.mockReset();
    const empty = mount(TravelRouteSection, { props: { order: order({ travelSummary: null }), role: 'customer' } });
    await flushPromises();
    expect(empty.find('[data-testid="travel-route-section"]').exists()).toBe(false);
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});

describe('Earnings travel line', () => {
  const summary = () => ({
    from: null, to: null, totalCompletedOrders: 0, totalGross: 0, totalCommission: 0, totalNet: 0, totalOrderValue: 0,
    paidOrders: 0, pendingDueCount: 0, pendingDueAmount: 0, rating: null, ratingCount: 0, reliability: null,
    commissionRatePercent: 10, payouts: [], page: 1, pageSize: 20, total: 0,
  });
  const travelCalls = () => apiClient.get.mock.calls.filter(([url]) => url === '/service-orders/my/travel-stats');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Sunday 11/10/2026 23:30 in Vietnam.
    vi.setSystemTime(new Date('2026-10-11T16:30:00Z'));
    getMyEarnings.mockResolvedValue(summary());
    getMyWallet.mockResolvedValue(null);
  });
  afterEach(() => vi.useRealTimers());

  it('says how far the technician drove in the month', async () => {
    apiClient.get.mockResolvedValue({ data: { data: { trips: 4, distanceMeters: 23400, durationSeconds: 5400 } } });
    const wrapper = mount(TechnicianEarningsPage);
    await flushPromises();
    expect(travelCalls()[0]?.[1]).toEqual({ params: { from: '2026-10-01', to: '2026-10-31' } });
    expect(wrapper.get('[data-testid="earnings-travel"]').text()).toBe('Đã di chuyển 23,4 km · 4 chuyến');
  });

  it('ignores an answer that arrives after the period changed', async () => {
    let answerMonth: (value: unknown) => void = () => {};
    apiClient.get.mockImplementation((_url: string, config?: { params?: { from?: string } }) => {
      if (config?.params?.from === '2026-10-01') return new Promise((resolve) => { answerMonth = resolve; });
      return Promise.resolve({ data: { data: { trips: 2, distanceMeters: 5000, durationSeconds: 1200 } } });
    });
    const wrapper = mount(TechnicianEarningsPage);
    await flushPromises();

    await wrapper.get('[data-testid="earnings-period-day"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="earnings-travel"]').text()).toBe('Đã di chuyển 5,0 km · 2 chuyến');
    // The month answer comes late: it must not replace today's line.
    answerMonth({ data: { data: { trips: 9, distanceMeters: 90000, durationSeconds: 1 } } });
    await flushPromises();
    expect(wrapper.get('[data-testid="earnings-travel"]').text()).toBe('Đã di chuyển 5,0 km · 2 chuyến');
  });

  it('hides the line on error and when nothing was driven', async () => {
    apiClient.get.mockRejectedValue(new Error('offline'));
    const failed = mount(TechnicianEarningsPage);
    await flushPromises();
    expect(failed.find('[data-testid="earnings-travel"]').exists()).toBe(false);

    apiClient.get.mockResolvedValue({ data: { data: { trips: 0, distanceMeters: 0, durationSeconds: 0 } } });
    const none = mount(TechnicianEarningsPage);
    await flushPromises();
    expect(none.find('[data-testid="earnings-travel"]').exists()).toBe(false);
  });
});
