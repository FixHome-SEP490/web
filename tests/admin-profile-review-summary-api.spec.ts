import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: apiClientMock }));
import { adminOfficeVisitsApi } from '../src/api/admin-office-visits.api';

const ok = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });

// V6 WEB-02: whole-queue counts and the list for one stage.
describe('profile review summary api', () => {
  beforeEach(() => apiClientMock.get.mockReset());

  it('reads the counts; a stage left out is simply absent (0 for the page)', async () => {
    apiClientMock.get.mockResolvedValue(ok({ state: 'ok', total: 5300, stages: { profile_review: 40 } }));
    await expect(adminOfficeVisitsApi.reviewSummary()).resolves.toEqual({ state: 'ok', total: 5300, stages: { profile_review: 40 } });
    expect(apiClientMock.get).toHaveBeenCalledWith('/admin/technician-profile-reviews/summary');
  });

  it.each([
    [{ state: 'unavailable' }],
    [{ state: 'ok', total: -1, stages: {} }],
    [{ state: 'ok', total: 3, stages: { profile_review: 'many' } }],
    [null],
  ])('anything it cannot trust is unavailable, never a number: %j', async (data) => {
    apiClientMock.get.mockResolvedValue(ok(data));
    await expect(adminOfficeVisitsApi.reviewSummary()).resolves.toEqual({ state: 'unavailable' });
  });

  it('asks for one stage only when given; without it the call is unchanged', async () => {
    apiClientMock.get.mockResolvedValue(ok([]));
    await adminOfficeVisitsApi.listReviews({ stage: 'visit_scheduled' });
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/admin/technician-profile-reviews', { params: { stage: 'visit_scheduled' } });
    await adminOfficeVisitsApi.listReviews();
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/admin/technician-profile-reviews', undefined);
  });
});
