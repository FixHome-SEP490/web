import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// L06 coordinator point 14: after stopping cooperation the Jobs page has one line (role=status), shown only when the
// cooperation read succeeded. The layout hides its wallet notice in that state, so the two never stack.
const { mockGet, cooperation } = vi.hoisted(() => ({ mockGet: vi.fn(), cooperation: { getMine: vi.fn() } }));
vi.mock('../src/api/client', () => ({ default: { get: mockGet, post: vi.fn() } }));
vi.mock('../src/api/technician-cooperation.api', () => ({ technicianCooperationSelfApi: cooperation }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }), useRoute: () => ({ params: {}, query: {} }) }));
vi.mock('../src/stores/chat.store', () => ({
  useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn(), conversations: [] }),
}));

import TechnicianJobsPage from '../src/pages/technician/TechnicianJobsPage.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const stubs = { FhButton: true, FhCountdown: true, 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' } };

async function mountPage() {
  const wrapper = mount(TechnicianJobsPage, { global: { stubs } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  mockGet.mockReset();
  cooperation.getMine.mockReset();
  mockGet.mockResolvedValue({ data: { data: [] } });
});

describe('Jobs page: stopped-cooperation line', () => {
  it('shows one status line linking to the cooperation page when the read says EXITED', async () => {
    cooperation.getMine.mockResolvedValue({ state: 'EXITED' });
    const wrapper = await mountPage();
    const line = wrapper.get('[data-testid="jobs-cooperation-exited"]');
    expect(line.attributes('role')).toBe('status');
    expect(line.text()).toContain('Bạn đã dừng hợp tác: không nhận đơn mới, việc đã nhận vẫn làm tiếp.');
    expect(line.get('a').attributes('href')).toBe('/tech/cooperation');
    wrapper.unmount();
  });

  it('shows nothing while cooperating or when the read fails', async () => {
    cooperation.getMine.mockResolvedValue({ state: 'ACTIVE' });
    let wrapper = await mountPage();
    expect(wrapper.find('[data-testid="jobs-cooperation-exited"]').exists()).toBe(false);
    wrapper.unmount();

    installQueryClient(createTestQueryClient());
    cooperation.getMine.mockRejectedValue(new Error('Network Error'));
    wrapper = await mountPage();
    expect(wrapper.find('[data-testid="jobs-cooperation-exited"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
