// Technician delay report ("Báo trễ"), same rules as mobile DelayReportScreen. NOT RUN in this change (static checks only).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import apiClient from '../src/api/client';
import type { OverrunReleaseStatus, ServiceOrderItem } from '../src/api/orders.api';
import DelayReportDialog from '../src/components/technician/DelayReportDialog.vue';
import { delayDraftErrors, nextJobsFor, type ReleasableJob } from '../src/utils/technician-delay-report';

vi.mock('../src/api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }, staffKycRequestConfig: vi.fn() }));
enableAutoUnmount(afterEach);

const status = (over: Partial<OverrunReleaseStatus> = {}): OverrunReleaseStatus => ({
  eligible: true, canRelease: true, block: null, currentOrderCode: 'CUR', currentOrderId: 'cur', currentOrderStatus: 'UNDER_REPAIR',
  windowMinutes: 60, delayNotice: null, ...over,
});
const job = (id: string, visitGroupId: string | null = null) => ({ id, code: id.toUpperCase(), visitGroupId } as ServiceOrderItem);
const row = (id: string, visit: string | null = null, over: Partial<OverrunReleaseStatus> = {}): ReleasableJob => ({ job: job(id, visit), status: status(over) });

describe('nextJobsFor', () => {
  it('keeps only work tied to the current job and folds the devices of one visit into one row', () => {
    const rows = nextJobsFor([
      row('a'), row('b', 'v1'), row('c', 'v1'), row('d', null, { currentOrderId: 'other' }), row('e', 'vCur'),
    ], { id: 'cur', visitGroupId: 'vCur' });
    expect(rows.map((r) => r.job.id)).toEqual(['a', 'b']);
  });

  it('lets the already reported device stand for its visit', () => {
    const notice = { minutes: 30, noticedAt: '2026-12-18T02:00:00.000Z', decision: null, reasonCode: 'other' as const };
    const rows = nextJobsFor([row('b', 'v1'), row('c', 'v1', { delayNotice: notice })], { id: 'cur' });
    expect(rows.map((r) => r.job.id)).toEqual(['c']);
  });

  it('returns nothing without a current job', () => {
    expect(nextJobsFor([row('a')], null)).toEqual([]);
  });
});

describe('delayDraftErrors', () => {
  const ok = { orderId: 'a', reasonCode: 'other' as const, reason: 'x'.repeat(10), photoCount: 1, confirmed: true, minutes: 30 };
  it('accepts a complete draft at the bounds', () => {
    expect(delayDraftErrors(ok)).toEqual({});
    expect(delayDraftErrors({ ...ok, reason: 'x'.repeat(2000), photoCount: 3, minutes: 120 })).toEqual({});
  });
  it('flags each missing or out-of-range field', () => {
    expect(Object.keys(delayDraftErrors({ ...ok, reason: '  ' + 'x'.repeat(9) + '  ' }))).toEqual(['reason']);
    expect(Object.keys(delayDraftErrors({ ...ok, reason: 'x'.repeat(2001) }))).toEqual(['reason']);
    expect(Object.keys(delayDraftErrors({ ...ok, photoCount: 0 }))).toEqual(['photos']);
    expect(Object.keys(delayDraftErrors({ ...ok, photoCount: 4 }))).toEqual(['photos']);
    expect(Object.keys(delayDraftErrors({ ...ok, minutes: 45 }))).toEqual(['minutes']);
    expect(Object.keys(delayDraftErrors({ ...ok, orderId: null, reasonCode: null, confirmed: false })).sort()).toEqual(['confirm', 'order', 'reasonCode']);
  });
});

describe('DelayReportDialog', () => {
  const current = { id: 'cur', code: 'CUR', status: 'UNDER_REPAIR' as const, visitGroupId: null };
  // Shaped like a real /service-orders/my row: the order normalizer needs status and paymentStatus.
  const nextJob = { ...job('next'), status: 'ACCEPTED', paymentStatus: 'pending', scheduledAt: '2026-12-18T05:00:00.000Z', addressSummary: 'Q1' };

  beforeEach(() => {
    vi.resetAllMocks();
    globalThis.URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  function mockGet(over: Partial<OverrunReleaseStatus> = {}) {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/service-orders/my') return { data: { data: [nextJob] } };
      if (url === '/service-orders/next/overrun-release') return { data: { data: status(over) } };
      return { data: { data: [] } };
    });
  }

  async function fillAndPick(w: ReturnType<typeof mount>) {
    await w.get('[data-testid="delay-reason-waiting_parts"]').trigger('click');
    await w.get('[data-testid="delay-reason-text"]').setValue('Chờ linh kiện bo mạch về');
    await w.get('[data-testid="delay-minutes-60"]').trigger('click');
    const input = w.get('[data-testid="delay-photos"]');
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    await w.get('[data-testid="delay-confirm"]').setValue(true);
  }

  it('uploads the photos to the CURRENT order once, reuses them on retry, and posts the notice to the next order', async () => {
    mockGet();
    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url === '/service-orders/cur/evidence') return { data: { data: { id: 'ev1' } } };
      if (url === '/service-orders/next/delay-notice') {
        if (vi.mocked(apiClient.post).mock.calls.filter((c) => c[0] === url).length === 1) throw new Error('offline');
        return { data: { data: {} } };
      }
      throw new Error(`unexpected ${url}`);
    });
    const w = mount(DelayReportDialog, { props: { currentOrder: current }, global: { stubs: { teleport: true } } });
    await flushPromises();
    await fillAndPick(w);

    await w.get('[data-testid="delay-send-notice"]').trigger('click');
    await flushPromises();
    await w.get('[data-testid="delay-send-notice"]').trigger('click');
    await flushPromises();

    const calls = vi.mocked(apiClient.post).mock.calls;
    expect(calls.filter((c) => c[0] === '/service-orders/cur/evidence')).toHaveLength(1);
    const notices = calls.filter((c) => c[0] === '/service-orders/next/delay-notice');
    expect(notices).toHaveLength(2);
    expect(notices[1][1]).toEqual({ reasonCode: 'waiting_parts', reason: 'Chờ linh kiện bo mạch về', evidenceIds: ['ev1'], confirm: true, delayMinutes: 60 });
  });

  it('hides the release button when Backend says the order cannot be released', async () => {
    mockGet({ canRelease: false });
    const w = mount(DelayReportDialog, { props: { currentOrder: current }, global: { stubs: { teleport: true } } });
    await flushPromises();
    expect(w.find('[data-testid="delay-send-notice"]').exists()).toBe(true);
    expect(w.find('[data-testid="delay-release"]').exists()).toBe(false);
  });
});
