import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { isOnVnDay, matchesVnDatePreset, vnPresetStart } from '../src/utils/vn-date-filter';

// 2026-12-23 00:30 in Vietnam = 2026-12-22 17:30 UTC.
const now = new Date('2026-12-22T17:30:00Z');

describe('F09 date filters count Vietnam calendar days', () => {
  it('TODAY starts at 00:00 Vietnam time, not the machine day', () => {
    expect(vnPresetStart('TODAY', now)?.toISOString()).toBe('2026-12-22T17:00:00.000Z');
    expect(matchesVnDatePreset('2026-12-22T17:10:00Z', 'TODAY', now)).toBe(true);
    expect(matchesVnDatePreset('2026-12-22T16:59:00Z', 'TODAY', now)).toBe(false);
  });

  it('7 days, 30 days and this month use Vietnam day boundaries', () => {
    expect(vnPresetStart('7_DAYS', now)?.toISOString()).toBe('2026-12-15T17:00:00.000Z');
    expect(vnPresetStart('30_DAYS', now)?.toISOString()).toBe('2026-11-22T17:00:00.000Z');
    expect(vnPresetStart('THIS_MONTH', now)?.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(matchesVnDatePreset('2026-11-30T17:05:00Z', 'THIS_MONTH', now)).toBe(true);
    expect(matchesVnDatePreset('2026-11-30T16:55:00Z', 'THIS_MONTH', now)).toBe(false);
  });

  it('ALL, missing and unreadable dates pass the preset filter', () => {
    expect(matchesVnDatePreset('2020-01-01T00:00:00Z', 'ALL', now)).toBe(true);
    expect(matchesVnDatePreset(null, 'TODAY', now)).toBe(true);
    expect(matchesVnDatePreset('not-a-date', 'TODAY', now)).toBe(true);
  });

  it('a picked day matches by the Vietnam date of the timestamp', () => {
    expect(isOnVnDay('2026-12-22T18:00:00Z', '2026-12-23')).toBe(true);
    expect(isOnVnDay('2026-12-22T16:00:00Z', '2026-12-23')).toBe(false);
    expect(isOnVnDay(null, '2026-12-23')).toBe(false);
  });
});

describe('F09 · page-only filter note', () => {
  it('the skill queue says the search covers only the page on screen when there are more pages', async () => {
    vi.resetModules();
    const row = { id: 'A', technicianSkillId: 'ts-A', serviceName: 'Điện', status: 'PENDING', submittedAt: '2026-12-20T00:00:00Z', reviewedAt: null, rejectionReason: null, attemptNumber: 1, previousRejectionReason: null, documents: [], technician: { fullName: 'Thợ A', email: 'a@example.test' } };
    const api = { list: vi.fn().mockResolvedValue({ data: [row], meta: { total: 25, page: 1, limit: 10, totalPages: 3 } }), get: vi.fn(), getDocumentAccess: vi.fn(), approve: vi.fn(), reject: vi.fn() };
    vi.doMock('../src/api/admin-skill-verifications.api', () => ({ adminSkillVerificationsApi: api }));
    const Page = (await import('../src/pages/console/admin/AdminSkillVerificationsPage.vue')).default;
    setActivePinia(createPinia());
    const w = mount(Page, { global: { stubs: { Teleport: true, SkillVerificationDrawer: true } } });
    await flushPromises();
    expect(w.find('[data-testid="filter-page-only-note"]').exists()).toBe(false);
    await w.get('input[type="search"], input[placeholder]').setValue('Thợ');
    expect(w.find('[data-testid="filter-page-only-note"]').exists()).toBe(true);
    vi.doUnmock('../src/api/admin-skill-verifications.api');
  });
});
