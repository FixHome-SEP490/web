// BUG DETECTOR No 313 (29/12): FixHome serves mainly Ho Chi Minh City; the service area page listed the
// Ha Noi wards first (code 01), so the SM of an HCM warehouse saw only Ha Noi on the first page.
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
import { DEFAULT_MAP_CENTER } from '../src/utils/default-map-center';

const hn = (i: number) => ({ id: `h${i}`, provinceCode: '01', provinceName: 'Thành phố Hà Nội', districtCode: `0000${i}`, districtName: `Phường Hà Nội ${i}`, isActive: true });
const hcm = { id: 's1', provinceCode: '79', provinceName: 'Thành phố Hồ Chí Minh', districtCode: '26734', districtName: 'Phường Sài Gòn', isActive: true };
const stubs = { teleport: true, RouterLink: true, 'router-link': true };

beforeEach(() => {
  vi.clearAllMocks();
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url === '/service-areas') return { data: { data: [...Array.from({ length: 25 }, (_, i) => hn(i)), hcm] } };
    return { data: { data: [] } };
  });
});

describe('ServiceAreasPage serves Ho Chi Minh City first', () => {
  it('lists HCM wards before Ha Noi wards on the first page', async () => {
    const w = mount(ServiceAreasPage, { global: { stubs } });
    await flushPromises();
    const text = w.text();
    expect(text).toContain('Phường Sài Gòn');
    expect(text.indexOf('Phường Sài Gòn')).toBeLessThan(text.indexOf('Phường Hà Nội 0'));
  });

  it('maps open on Ho Chi Minh City until an address is known', () => {
    expect(DEFAULT_MAP_CENTER).toEqual({ lat: 10.7769, lng: 106.7009 });
  });
});
