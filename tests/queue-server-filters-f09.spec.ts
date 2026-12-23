import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { useAuthStore } from '../src/stores/auth';

// F09: the review queues search and filter on the server, so a match on any page is found; a late answer is dropped.
const { apiGet, listReviewsPage, reviewSummary, skillList } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  listReviewsPage: vi.fn(),
  reviewSummary: vi.fn(),
  skillList: vi.fn(),
}));

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return { ...actual, default: { get: apiGet } };
});

import { adminVerificationsApi } from '../src/api/admin-verifications.api';
import { adminCustomerVerificationsApi } from '../src/api/admin-customer-verifications.api';
import { adminOfficeVisitsApi, readProfileReviewList } from '../src/api/admin-office-visits.api';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('F09 · query parameters', () => {
  beforeEach(() => apiGet.mockReset());

  it('technician verifications send the trimmed search and the date range, nothing when empty', async () => {
    apiGet.mockResolvedValue({ data: { data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0 } } });
    await adminVerificationsApi.getVerifications({ page: 1, limit: 10, search: '  0901 ', dateFrom: '2026-12-22T17:00:00.000Z' });
    expect(apiGet.mock.calls[0][1].params).toMatchObject({ page: 1, limit: 10, search: '0901', dateFrom: '2026-12-22T17:00:00.000Z' });
    await adminVerificationsApi.getVerifications({ page: 1, limit: 10, search: '   ' });
    expect(apiGet.mock.calls[1][1].params.search).toBeUndefined();
    expect(apiGet.mock.calls[1][1].params.dateFrom).toBeUndefined();
  });

  it('customer verifications add dateFrom/dateTo to the existing search', async () => {
    apiGet.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    await adminCustomerVerificationsApi.list({ page: 2, limit: 20, search: 'an', dateFrom: 'A', dateTo: 'B' });
    expect(apiGet.mock.calls[0][1].params).toEqual({ page: 2, limit: 20, search: 'an', dateFrom: 'A', dateTo: 'B' });
  });

  it('profile reviews ask for a page and read the paged envelope; an old array stays the old list', async () => {
    apiGet.mockResolvedValue({ data: { success: true, data: [{ technicianId: 't1' }], meta: { total: 5000, page: 3, limit: 10, totalPages: 500, complete: false } } });
    const paged = await adminOfficeVisitsApi.listReviewsPage({ page: 3, limit: 10, stage: 'profile_review', search: ' nam ' });
    expect(apiGet.mock.calls[0][1].params).toEqual({ page: 3, limit: 10, stage: 'profile_review', search: 'nam' });
    expect(paged).toEqual({ paged: true, rows: [{ technicianId: 't1' }], total: 5000, page: 3, limit: 10, totalPages: 500, complete: false });
    expect(readProfileReviewList({ success: true, data: [{ technicianId: 't2' }] }, { page: 1, limit: 10 })).toEqual({ paged: false, rows: [{ technicianId: 't2' }] });
    expect(readProfileReviewList([{ technicianId: 't3' }], { page: 1, limit: 10 })).toEqual({ paged: false, rows: [{ technicianId: 't3' }] });
    expect(readProfileReviewList({ data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0, complete: true } }, { page: 1, limit: 10 }))
      .toMatchObject({ paged: true, total: 0, totalPages: 1 });
  });

  it('profile reviews send hasVisit as true or false only when the visit filter is set', async () => {
    apiGet.mockResolvedValue({ data: { data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0, complete: true } } });
    await adminOfficeVisitsApi.listReviewsPage({ page: 1, limit: 10, hasVisit: true });
    await adminOfficeVisitsApi.listReviewsPage({ page: 1, limit: 10, hasVisit: false });
    await adminOfficeVisitsApi.listReviewsPage({ page: 1, limit: 10 });
    expect(apiGet.mock.calls.map((c) => c[1].params.hasVisit)).toEqual(['true', 'false', undefined]);
  });
});

describe('F09 · profile review page with server pages', () => {
  beforeEach(() => {
    vi.resetModules();
    listReviewsPage.mockReset();
    reviewSummary.mockReset().mockResolvedValue({ state: 'ok', total: 450, stages: { profile_review: 450 } });
    vi.doMock('../src/api/admin-office-visits.api', () => ({ adminOfficeVisitsApi: { listReviewsPage, reviewSummary, getReview: vi.fn() } }));
    vi.doMock('../src/api/admin-verifications.api', () => ({ adminVerificationsApi: { getVerifications: vi.fn(), getDocumentAccess: vi.fn() } }));
    vi.doMock('../src/api/admin-skill-verifications.api', () => ({ adminSkillVerificationsApi: { list: skillList, getDocumentAccess: vi.fn() } }));
  });

  const row = (id: string) => ({ technicianId: id, fullName: `Thợ ${id}`, email: `${id}@example.test`, phoneNumber: '0900000000', identityVerifiedAt: '2026-12-20T03:00:00Z', stage: 'profile_review', visit: null, reviewMode: null, reviewToken: 'r' });
  const page = (n: number, total = 450, complete = false) => ({ paged: true, rows: [row(`p${n}`)], total, page: n, limit: 10, totalPages: Math.ceil(total / 10), complete });

  async function mountPage() {
    const Page = (await import('../src/pages/console/admin/AdminProfileReviewsPage.vue')).default;
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'admin-1', fullName: 'Admin', email: 'a@example.test', role: 'admin', status: 'ACTIVE' } as never);
    return mount(Page, { global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } } });
  }

  it('moves past the old 200 rows page by page, says "≥" when the server could not count all, drops no cap banner', async () => {
    listReviewsPage.mockImplementation((q: { page: number }) => Promise.resolve(page(q.page)));
    const w = await mountPage();
    await flushPromises();
    expect(listReviewsPage).toHaveBeenLastCalledWith({ page: 1, limit: 10 });
    expect(w.text()).toContain('≥ 450');
    expect(w.text()).not.toContain('200 hồ sơ');
    await w.get('button[aria-label="Trang sau"]').trigger('click');
    await flushPromises();
    expect(listReviewsPage).toHaveBeenLastCalledWith({ page: 2, limit: 10 });
    expect(w.text()).toContain('Thợ p2');
  });

  it('the visit filter is asked of the server from page 1', async () => {
    listReviewsPage.mockImplementation((q: { page: number }) => Promise.resolve(page(q.page)));
    const w = await mountPage();
    await flushPromises();
    await w.get('button[aria-label="Trang sau"]').trigger('click');
    await flushPromises();
    await w.get('select[aria-label="Bộ lọc lịch hẹn"]').setValue('NO_VISIT');
    await flushPromises();
    expect(listReviewsPage).toHaveBeenLastCalledWith({ page: 1, limit: 10, hasVisit: false });
    await w.get('select[aria-label="Bộ lọc lịch hẹn"]').setValue('HAS_VISIT');
    await flushPromises();
    expect(listReviewsPage).toHaveBeenLastCalledWith({ page: 1, limit: 10, hasVisit: true });
  });

  it('the search goes to the server after a pause, from page 1, and a late answer for the old search is dropped', async () => {
    let resolveOld: (v: unknown) => void = () => {};
    listReviewsPage.mockImplementation((q: { page: number; search?: string }) => {
      if (q.search === 'nam') return Promise.resolve({ ...page(1, 1, true), rows: [row('match')] });
      if (q.page === 2) return new Promise((resolve) => { resolveOld = resolve; });
      return Promise.resolve(page(q.page));
    });
    const w = await mountPage();
    await flushPromises();
    await w.get('button[aria-label="Trang sau"]').trigger('click');
    await w.get('input[type="search"], input[placeholder*="Tìm"]').setValue('nam');
    await wait(350);
    await flushPromises();
    expect(listReviewsPage).toHaveBeenLastCalledWith({ page: 1, limit: 10, search: 'nam' });
    resolveOld(page(2));
    await flushPromises();
    expect(w.text()).toContain('Thợ match');
    expect(w.text()).not.toContain('Thợ p2');
  });
});

describe('F09 · skill queue', () => {
  it('the search and the picked day are asked of the server; no page-only note', async () => {
    vi.resetModules();
    skillList.mockReset().mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0 } });
    vi.doMock('../src/api/admin-skill-verifications.api', () => ({ adminSkillVerificationsApi: { list: skillList, get: vi.fn(), getDocumentAccess: vi.fn(), approve: vi.fn(), reject: vi.fn() } }));
    const Page = (await import('../src/pages/console/admin/AdminSkillVerificationsPage.vue')).default;
    setActivePinia(createPinia());
    const w = mount(Page, { global: { stubs: { Teleport: true, SkillVerificationDrawer: true } } });
    await flushPromises();
    await w.get('input[placeholder="Tìm tên, email, số điện thoại"]').setValue('  0901 ');
    await wait(350);
    await flushPromises();
    expect(skillList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, search: '0901' }));
    await w.get('input[type="date"]').setValue('2026-12-23');
    await flushPromises();
    expect(skillList).toHaveBeenLastCalledWith(expect.objectContaining({ dateFrom: '2026-12-22T17:00:00.000Z', dateTo: '2026-12-23T17:00:00.000Z' }));
    expect(w.find('[data-testid="filter-page-only-note"]').exists()).toBe(false);
  });
});
