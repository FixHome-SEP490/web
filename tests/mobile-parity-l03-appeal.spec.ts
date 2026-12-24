import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// Mobile parity (24/12/2026): the jobs list links a cancelled old job straight to the L03 appeal, and the appeal
// form carries the same two notes as the mobile screen.
const { mockGet, push } = vi.hoisted(() => ({ mockGet: vi.fn(), push: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: { get: mockGet }, getHttpStatus: (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: {}, query: {} }), useRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }) }));
import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';
import TechnicianHistoricalAppeal from '../src/components/technician/TechnicianHistoricalAppeal.vue';

const old = (over: Record<string, unknown>) => ({
  id: 'old-1', code: 'SO-OLD', status: 'CANCELLED', historical: true,
  createdAt: '2030-01-01T00:00:00Z', completedAt: null, cancelledAt: '2030-01-02T00:00:00Z', ...over,
});

beforeEach(() => { mockGet.mockReset(); push.mockReset(); });
afterEach(() => { window.history.replaceState(null, '', '/'); document.body.innerHTML = ''; });

describe('jobs list: "Khiếu nại sau hủy ›" on a cancelled old job', () => {
  it('links only a cancelled old job, to the appeal on its summary', async () => {
    mockGet.mockResolvedValue({ data: { data: [old({}), old({ id: 'old-2', code: 'SO-DONE', status: 'COMPLETED', cancelledAt: null })] } });
    const wrapper = mount(TechnicianJobsPage, { global: { stubs: { FhButton: true, FhMoney: true, FhCostBreakdown: true } } });
    await flushPromises();
    const links = wrapper.findAll('[data-testid="technician-historical-appeal-link"]');
    expect(links).toHaveLength(1);
    const link = links[0];
    expect(link.text()).toBe('Khiếu nại sau hủy');
    expect(link.attributes('aria-label')).toBe('Khiếu nại sau hủy cho đơn SO-OLD');
    expect(link.attributes('href')).toBe('/tech/jobs/old-1#khieu-nai-sau-huy');
    await link.trigger('click');
    expect(push).toHaveBeenCalledWith({ path: '/tech/jobs/old-1', hash: '#khieu-nai-sau-huy' });
    wrapper.unmount();
  });
});

describe('appeal form: anchor and notes', () => {
  it('stays closed without the anchor', () => {
    const wrapper = mount(TechnicianHistoricalAppeal, { props: { orderId: 'old-1' }, attachTo: document.body });
    expect(wrapper.find('[data-testid="historical-appeal-form"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the form from the list anchor, with the notes mobile shows', async () => {
    window.history.replaceState(null, '', '/tech/jobs/old-1#khieu-nai-sau-huy');
    const wrapper = mount(TechnicianHistoricalAppeal, { props: { orderId: 'old-1' }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('section').attributes('id')).toBe('khieu-nai-sau-huy');
    const form = wrapper.get('[data-testid="historical-appeal-form"]');
    expect(document.activeElement).toBe(wrapper.get('[data-testid="historical-appeal-reason"]').element);
    expect(form.text()).toContain('Nội dung chỉ gửi tới FixHome, khách hàng không xem được.');
    expect(form.get('[data-testid="historical-appeal-one-open"]').text()).toBe('Mỗi đơn chỉ có một khiếu nại đang mở. Nếu bạn đã gửi trước đó, ứng dụng mở lại khiếu nại đó.');
    wrapper.unmount();
  });
});
