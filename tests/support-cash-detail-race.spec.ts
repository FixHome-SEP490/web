import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';

const getCase = vi.hoisted(() => vi.fn());
vi.mock('../src/api/support-cases.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/support-cases.api')>()),
  supportCasesApi: { getCase },
}));

import SupportCashDetailPage from '../src/pages/console/SupportCashDetailPage.vue';

const cashCase = (id: string, reason: string) => ({
  id, caseType: 'cash_mismatch', status: 'open', reason, createdAt: '2026-12-14T03:00:00Z', updatedAt: '2026-12-14T03:00:00Z',
});

describe('SupportCashDetailPage navigation', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    getCase.mockReset();
  });

  it('never lets a slower response for case A replace case B', async () => {
    let finishA!: (value: unknown) => void;
    getCase.mockImplementation((id: string) => id === 'case-a'
      ? new Promise(resolve => { finishA = resolve; })
      : Promise.resolve(cashCase('case-b', 'Lệch tiền đơn B')));
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support/:id/cash', component: SupportCashDetailPage },
      { path: '/console/support', component: { template: '<div />' } },
    ] });
    await router.push('/console/support/case-a/cash');
    const wrapper = mount({ template: '<router-view />' }, {
      global: { plugins: [router], stubs: { SupportCaseContext: { template: '<div data-testid="context" />' } } },
    });
    await router.isReady();
    await router.push('/console/support/case-b/cash');
    await flushPromises();
    finishA(cashCase('case-a', 'Lệch tiền đơn A'));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Lệch tiền đơn A');
    expect(wrapper.text()).toContain('Lệch tiền đơn B');
    expect(getCase.mock.calls.map(call => call[0])).toEqual(['case-a', 'case-b']);
    wrapper.unmount();
  });

  it('rejects a response that belongs to another case', async () => {
    getCase.mockResolvedValue(cashCase('case-x', 'Không thuộc hồ sơ này'));
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/console/support/:id/cash', component: SupportCashDetailPage },
      { path: '/console/support', component: { template: '<div />' } },
    ] });
    await router.push('/console/support/case-a/cash');
    const wrapper = mount({ template: '<router-view />' }, {
      global: { plugins: [router], stubs: { SupportCaseContext: { template: '<div />' } } },
    });
    await router.isReady();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Không thuộc hồ sơ này');
    wrapper.unmount();
  });
});
