// NOT RUN: written with the candidate ETA and nearby map; typechecked only, not executed in this change.
// PO 14/12/2026, as on Mobile: each candidate of a one-device booking shows "khoảng X phút" when the server sent it,
// and a list/map toggle appears when some candidate has an approximate place. The list always works without the map.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, onMounted } from 'vue';

const { get, route } = vi.hoisted(() => ({
  get: vi.fn(),
  route: { params: { id: 'booking-1' }, query: {}, meta: { visit: false } },
}));
vi.mock('../src/api/client', () => ({
  default: { get, post: vi.fn() },
  getHttpStatus: () => undefined,
  registerAuthSessionInvalidator: vi.fn(),
}));
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock('maplibre-gl', () => ({ Map: vi.fn(), Marker: vi.fn(), NavigationControl: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('../src/utils/maplibre-worker', () => ({ useBundledMaplibreWorker: vi.fn() }));

import BookingCandidatesPage from '../src/pages/customer/BookingCandidatesPage.vue';
import { readCandidateSearch, type TechnicianCandidate } from '../src/api/bookings.api';

const candidate = (userId: string, extra: Partial<TechnicianCandidate> = {}) => ({
  id: userId, userId, fullName: `Thợ ${userId}`, averageRating: 4.8, ratingCount: 12, yearsExperience: 5,
  reliabilityScore: 90, isAvailable: true, ...extra,
});

const MapStub = defineComponent({
  props: { markers: { type: Array, default: () => [] } },
  setup(props) {
    return () => h('div', { 'data-testid': 'map-stub', 'data-markers': props.markers.length });
  },
});
const FailedMapStub = defineComponent({
  emits: ['failed'],
  setup(_props, { emit }) {
    onMounted(() => emit('failed'));
    return () => h('div', { 'data-testid': 'map-stub' });
  },
});

async function render(body: unknown, map: unknown = MapStub) {
  get.mockResolvedValue({ data: body });
  const wrapper = mount(BookingCandidatesPage, { global: { stubs: { MapTilerMap: map as never, TechnicianRadarLoader: true } } });
  await flushPromises();
  return wrapper;
}

const mappedBody = {
  data: [
    candidate('a', { approxLocation: { lat: 10.78, lng: 106.7 }, etaSeconds: 720 }),
    candidate('b', { approxLocation: { lat: 10.8, lng: 106.69 }, etaSeconds: null }),
  ],
  meta: { emptyReason: null, customerLocation: { lat: 10.776, lng: 106.701 } },
};

describe('candidate ETA and nearby map', () => {
  beforeEach(() => {
    get.mockReset();
    route.meta.visit = false;
  });

  it('shows "khoảng X phút" only on candidates the server timed', async () => {
    const wrapper = await render(mappedBody);
    const etas = wrapper.findAll('[data-testid="candidate-eta"]');
    expect(etas).toHaveLength(1);
    expect(etas[0].text()).toBe('khoảng 12 phút');
  });

  it('switches between the list and the map, and picks from the map', async () => {
    const wrapper = await render(mappedBody);
    expect(wrapper.get('[data-testid="candidates-toggle-list"]').text()).toBe('Danh sách (2)');
    await wrapper.get('[data-testid="candidates-toggle-map"]').trigger('click');
    expect(wrapper.find('[data-testid="nearby-technicians-map"]').exists()).toBe(true);
    // The customer's pin and one per candidate.
    expect(wrapper.get('[data-testid="map-stub"]').attributes('data-markers')).toBe('3');
    expect(wrapper.findAll('[data-testid="select-technician-btn"]')).toHaveLength(0);

    await wrapper.get('[data-testid="nearby-chip-a"]').trigger('click');
    expect(wrapper.get('[data-testid="nearby-focused-card"]').text()).toContain('4,8/5 · 12 lượt đánh giá · khoảng 12 phút · 5 năm kinh nghiệm');
    await wrapper.get('[data-testid="nearby-focused-pick"]').trigger('click');
    expect(wrapper.get('[data-testid="nearby-focused-pick"]').text()).toBe('Bỏ chọn');

    await wrapper.get('[data-testid="candidates-toggle-list"]').trigger('click');
    expect(wrapper.findAll('[data-testid="select-technician-btn"]')).toHaveLength(2);
  });

  it('falls back to the list with a note when the map fails', async () => {
    const wrapper = await render(mappedBody, FailedMapStub);
    await wrapper.get('[data-testid="candidates-toggle-map"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="nearby-technicians-map"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="candidates-toggle-map"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="nearby-map-unavailable"]').text()).toContain('Bạn vẫn chọn được thợ ở danh sách bên dưới.');
    expect(wrapper.findAll('[data-testid="select-technician-btn"]')).toHaveLength(2);
    expect(wrapper.get('[data-testid="candidate-eta"]').text()).toBe('khoảng 12 phút');
  });

  it('has no toggle when no candidate has a place', async () => {
    const wrapper = await render({ data: [candidate('a', { etaSeconds: 300 })], meta: { emptyReason: null } });
    expect(wrapper.find('[data-testid="candidates-toggle-map"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="candidate-eta"]').text()).toBe('khoảng 5 phút');
  });

  it('shows neither ETA nor map for a visit of several devices', async () => {
    route.meta.visit = true;
    const wrapper = await render(mappedBody);
    expect(wrapper.find('[data-testid="candidate-eta"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="candidates-toggle-map"]').exists()).toBe(false);
  });
});

describe('readCandidateSearch', () => {
  it('reads the customer location and drops malformed places and ETAs', () => {
    const result = readCandidateSearch({
      data: [candidate('a', { approxLocation: { lat: Number.NaN, lng: 1 }, etaSeconds: -5 })],
      meta: { emptyReason: null, customerLocation: { lat: 10, lng: 106 } },
    });
    expect(result.customerLocation).toEqual({ lat: 10, lng: 106 });
    expect(result.candidates[0].approxLocation).toBeNull();
    expect(result.candidates[0].etaSeconds).toBeNull();
    expect(readCandidateSearch({ data: [], meta: { customerLocation: 'x' } })).toEqual({ candidates: [], emptyReason: null });
  });
});
