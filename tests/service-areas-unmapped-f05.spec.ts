// FINAL F05: the service area page lists areas whose code is not mapped to the current administrative list
// (pausing them has no effect), and says when that check is loading or failed instead of showing nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', async (original) => ({ ...(await original<typeof import('../src/api/client')>()), default: apiClientMock }));
vi.mock('../src/api/vietnam-provinces.api', () => ({ vietnamProvincesApi: { getProvinces: vi.fn().mockResolvedValue([]) } }));
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRoute: () => ({ query: {}, params: {} }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import ServiceAreasPage from '../src/pages/console/ServiceAreasPage.vue';

const mapped = { id: 'a1', provinceCode: '79', provinceName: 'TP. Hồ Chí Minh', districtCode: '26734', districtName: 'Phường Sài Gòn', isActive: true };
const old = { id: 'a2', provinceCode: '79', provinceName: 'TP. Hồ Chí Minh', districtCode: '760', districtName: 'Quận 1 (mã cũ)', isActive: false };
const stubs = { teleport: true, RouterLink: true, 'router-link': true };

function answer(unmapped: () => Promise<unknown>) {
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url === '/service-areas/unmapped') return unmapped();
    if (url === '/service-areas') return { data: { data: [mapped, old] } };
    return { data: { data: [] } };
  });
}

beforeEach(() => vi.clearAllMocks());

describe('ServiceAreasPage unmapped areas (F05)', () => {
  it('lists the unmapped areas with the warning and marks their rows', async () => {
    answer(async () => ({ data: { data: [old] } }));
    const w = mount(ServiceAreasPage, { global: { stubs } });
    await flushPromises();
    const panel = w.get('[data-testid="unmapped-list"]');
    expect(panel.text()).toContain('1 khu vực chưa ánh xạ');
    expect(panel.text()).toContain('chưa có hiệu lực');
    expect(panel.text()).toContain('Quận 1 (mã cũ)');
    expect(w.findAll('[data-testid="unmapped-tag"]')).toHaveLength(1);
    expect(w.text()).toContain('Tạm dừng (chưa hiệu lực)');
  });

  it('says the check failed (not "all mapped") and reads again on "Thử lại"', async () => {
    let fail = true;
    answer(async () => {
      if (fail) throw Object.assign(new Error('down'), { response: { status: 500 } });
      return { data: { data: [] } };
    });
    const w = mount(ServiceAreasPage, { global: { stubs } });
    await flushPromises();
    const error = w.get('[data-testid="unmapped-error"]');
    expect(w.find('[data-testid="unmapped-list"]').exists()).toBe(false);
    fail = false;
    await error.get('button').trigger('click');
    await flushPromises();
    expect(w.find('[data-testid="unmapped-error"]').exists()).toBe(false);
    expect(w.find('[data-testid="unmapped-list"]').exists()).toBe(false);
    expect(apiClientMock.get.mock.calls.filter(([url]) => url === '/service-areas/unmapped')).toHaveLength(2);
  });

  it('shows the check is still running', async () => {
    answer(() => new Promise(() => {}));
    const w = mount(ServiceAreasPage, { global: { stubs } });
    await flushPromises();
    expect(w.find('[data-testid="unmapped-loading"]').exists()).toBe(true);
  });

  it('warns in the pause confirmation that an unmapped area will not take effect', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/service-areas/unmapped') return { data: { data: [{ ...old, isActive: true }] } };
      if (url === '/service-areas') return { data: { data: [{ ...old, isActive: true }] } };
      return { data: { data: [] } };
    });
    const w = mount(ServiceAreasPage, { global: { stubs }, attachTo: document.body });
    await flushPromises();
    const item = w.findAll('button, [role="menuitem"]').find((b) => b.text().includes('Tạm dừng khu vực'));
    if (!item) {
      // The action sits in a "more" menu: open it first.
      await w.get('[aria-label="Thao tác khác với khu vực"]').trigger('click');
      await flushPromises();
    }
    await w.findAll('button, [role="menuitem"]').find((b) => b.text().includes('Tạm dừng khu vực'))!.trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('tạm dừng chưa có hiệu lực với đơn mới');
    w.unmount();
  });
});
