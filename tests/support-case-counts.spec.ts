import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { supportCasesApi, SupportCaseContractError } from '../src/api/support-cases.api';
import { encodeSupportQueueQuery } from '../src/pages/console/support-cases.utils';
import SupportQueuePage from '../src/pages/console/SupportQueuePage.vue';

const envelope = (data: unknown, meta?: unknown) => ({
  data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) },
});
const COUNTS = { total: 128, open: 12, inReview: 7, resolved: 100, rejected: 9, closed: 109 };
const listPage = envelope([], { page: 1, limit: 10, total: 0, totalPages: 0 });

function setManager(permissions = ['support:read_all', 'support:resolve']) {
  useAuthStore().setAuth('test-token', {
    id: 'sm-1', fullName: 'Fixture Manager', email: 'manager@example.test', status: 'ACTIVE',
    role: UserRole.SERVICE_MANAGER, permissions,
  });
}

const countCalls = () => apiClientMock.get.mock.calls.filter(call => call[0] === '/support/cases/counts');
const listCalls = () => apiClientMock.get.mock.calls.filter(call => call[0] === '/support/cases');

function routeGets(counts: () => Promise<unknown>) {
  apiClientMock.get.mockImplementation(async (path: string) => (path === '/support/cases/counts' ? counts() : listPage));
}

async function mountQueue(url = '/console/support') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/support', component: SupportQueuePage }] });
  await router.push(url);
  const wrapper = mount(SupportQueuePage, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  setManager();
});

describe('supportCasesApi.countCases', () => {
  it('sends the list filters without status, page, limit or sort and reads the six numbers', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope({ ...COUNTS, appliedScope: 'actionable' }));
    const result = await supportCasesApi.countCases({
      actionable: true, caseType: 'property_damage', search: 'gạch',
      // A caller passing list-only keys by mistake: they never reach the server.
      ...({ status: 'open', page: 3, limit: 10, sort: 'priority' } as object),
    });
    expect(apiClientMock.get).toHaveBeenCalledWith('/support/cases/counts', {
      params: { actionable: true, caseType: 'property_damage', search: 'gạch' },
    });
    expect(result).toEqual({ ...COUNTS, appliedScope: 'actionable' });
  });

  it('keeps a real zero and refuses a missing, negative or fractional number', async () => {
    apiClientMock.get.mockResolvedValueOnce(envelope({ total: 0, open: 0, inReview: 0, resolved: 0, rejected: 0, closed: 0 }));
    await expect(supportCasesApi.countCases()).resolves.toMatchObject({ total: 0, closed: 0, appliedScope: null });
    for (const bad of [{ ...COUNTS, open: undefined }, { ...COUNTS, open: -1 }, { ...COUNTS, inReview: 1.5 }, { ...COUNTS, closed: '109' }]) {
      apiClientMock.get.mockResolvedValueOnce(envelope(bad));
      await expect(supportCasesApi.countCases()).rejects.toBeInstanceOf(SupportCaseContractError);
    }
  });
});

describe('SupportQueuePage · Hồ sơ cards', () => {
  it('shows the four server numbers for the current filters with the scope line', async () => {
    routeGets(async () => envelope(COUNTS));
    const { wrapper } = await mountQueue('/console/support?scope=overdue&q=g%E1%BA%A1ch&status=open&page=2');
    expect(countCalls()).toEqual([['/support/cases/counts', { params: { overdue: true, search: 'gạch' } }]]);
    const card = (key: string) => wrapper.get(`[data-testid="support-card-${key}"]`);
    expect(card('total').text()).toContain('Tổng');
    expect(card('total').text()).toContain('128');
    expect(card('open').text()).toContain('12');
    expect(card('inReview').text()).toContain('7');
    expect(card('closed').text()).toContain('109');
    expect(card('open').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="support-cards-scope"]').text()).toContain('Theo bộ lọc đang chọn');
    wrapper.unmount();
  });

  it('never shows 0 when the counts read fails, and "Thử lại" reads again', async () => {
    let fail = true;
    routeGets(async () => {
      if (fail) throw new Error('offline');
      return envelope(COUNTS);
    });
    const { wrapper } = await mountQueue();
    const total = wrapper.get('[data-testid="support-card-total"]');
    expect(total.text()).toContain('Chưa tải được');
    expect(total.text()).toContain('—');
    expect(total.text()).not.toMatch(/\b0\b/);
    fail = false;
    await wrapper.get('[data-testid="support-cards-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="support-card-total"]').text()).toContain('128');
    expect(wrapper.find('[data-testid="support-cards-retry"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a card sets the status filter on page 1; status and page changes keep the cards', async () => {
    routeGets(async () => envelope(COUNTS));
    const { wrapper, router } = await mountQueue('/console/support?page=3');
    expect(countCalls()).toHaveLength(1);
    await wrapper.get('[data-testid="support-card-closed"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ status: 'closed' });
    expect(listCalls().at(-1)).toEqual(['/support/cases', { params: { page: 1, limit: 10, statusGroup: 'closed', sort: 'priority' } }]);
    expect(wrapper.get('[data-testid="support-card-closed"]').attributes('aria-pressed')).toBe('true');
    // One closed status alone is a smaller list than the card counts, so the card is not lit for it.
    await wrapper.findAll('select')[1].setValue('rejected');
    await flushPromises();
    expect(listCalls().at(-1)![1].params).toEqual({ page: 1, limit: 10, status: 'rejected', sort: 'priority' });
    expect(wrapper.get('[data-testid="support-card-closed"]').attributes('aria-pressed')).toBe('false');
    await wrapper.get('[data-testid="support-card-total"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({});
    expect(countCalls()).toHaveLength(1);
    wrapper.unmount();
  });

  it('a scope or type change reads the cards once more with the new filters', async () => {
    routeGets(async () => envelope(COUNTS));
    const { wrapper } = await mountQueue();
    await wrapper.get('[data-testid="support-scope-unassigned"]').trigger('click');
    await flushPromises();
    expect(countCalls()).toHaveLength(2);
    expect(countCalls().at(-1)).toEqual(['/support/cases/counts', { params: { unassigned: true } }]);
    wrapper.unmount();
  });

  it('filters by case scope and topic in the list and the cards, with its own address key', async () => {
    routeGets(async () => envelope(COUNTS));
    const { wrapper, router } = await mountQueue('/console/support?scope=mine');
    expect(wrapper.find('[data-testid="support-category"]').exists()).toBe(false);
    await wrapper.get('[data-testid="support-case-scope"]').setValue('GENERAL');
    await flushPromises();
    await wrapper.get('[data-testid="support-category"]').setValue('wallet_payment');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ scope: 'mine', caseScope: 'GENERAL', category: 'wallet_payment' });
    const shared = { assignedManagerId: 'sm-1', scope: 'GENERAL', category: 'wallet_payment' };
    expect(listCalls().at(-1)![1].params).toEqual({ ...shared, page: 1, limit: 10, sort: 'priority' });
    expect(countCalls().at(-1)![1].params).toEqual(shared);
    // Another scope has no topic: it is dropped, never sent along.
    await wrapper.get('[data-testid="support-case-scope"]').setValue('HISTORICAL_APPEAL');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ scope: 'mine', caseScope: 'HISTORICAL_APPEAL' });
    expect(listCalls().at(-1)![1].params).toEqual({ assignedManagerId: 'sm-1', scope: 'HISTORICAL_APPEAL', page: 1, limit: 10, sort: 'priority' });
    wrapper.unmount();
  });

  it('the way back from a case keeps the closed group, scope and topic, and drops unknown values', () => {
    expect(encodeSupportQueueQuery({ status: 'closed', caseScope: 'GENERAL', category: 'app_issue' })).toBe('status=closed&caseScope=GENERAL&category=app_issue');
    expect(encodeSupportQueueQuery({ status: 'x', caseScope: 'ORDER', category: 'app_issue' })).toBe('caseScope=ORDER');
    expect(encodeSupportQueueQuery({ caseScope: 'nope', category: 'app_issue' })).toBeUndefined();
  });

  it('"Đến lượt bạn" counts only when the server confirms the actionable scope', async () => {
    routeGets(async () => envelope(COUNTS));
    const { wrapper } = await mountQueue('/console/support?scope=actionable');
    expect(countCalls().at(-1)).toEqual(['/support/cases/counts', { params: { actionable: true } }]);
    expect(wrapper.get('[data-testid="support-card-total"]').text()).toContain('Chưa tải được');
    wrapper.unmount();

    vi.resetAllMocks();
    routeGets(async () => envelope({ ...COUNTS, appliedScope: 'actionable' }));
    const confirmed = await mountQueue('/console/support?scope=actionable');
    expect(confirmed.wrapper.get('[data-testid="support-card-total"]').text()).toContain('128');
    confirmed.wrapper.unmount();
  });

  it('a 403 on counts shows the failed state, not zeros', async () => {
    routeGets(async () => { throw Object.assign(new Error('forbidden'), { response: { status: 403 } }); });
    const { wrapper } = await mountQueue();
    for (const key of ['total', 'open', 'inReview', 'closed']) {
      expect(wrapper.get(`[data-testid="support-card-${key}"]`).text()).toContain('Chưa tải được');
    }
    wrapper.unmount();
  });
});
