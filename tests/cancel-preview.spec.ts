import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// L02 (not merged until the backend review lands): the cancel preview is read strictly and shown in the
// server's words; unknown points never read as 0; a stale confirm reads the preview again.
const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: mockGet },
}));
import { cancelPreviewApi, isCancelPreviewStale, readCancelPreview, type CancelPreview } from '../src/api/cancel-preview.api';
import { useCancelPreview } from '../src/composables/useCancelPreview';
import CancelPreviewSummary from '../src/components/common/CancelPreviewSummary.vue';

const TOKEN = 'a'.repeat(64);
const rawPreview = (overrides: Record<string, unknown> = {}) => ({
  scope: 'order', orderId: 'o1', visitGroupId: null, actorRole: 'customer', allowed: true, blockedReason: null, status: 'accepted',
  technicianHolds: true, ordersAffected: 1, orders: [{ orderId: 'o1', status: 'accepted', activeAssignmentId: null }],
  penalty: {
    penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: 12,
    pointsBefore: 70, delta: -12, pointsAfter: 58, consequence: { kind: 'suspend', hours: 168, label: '7 ngày', target: 'booking' },
  },
  waivers: [{ code: 'DELAY_NOTICE_CANCEL', available: false, orderId: null }],
  priorityBoostIfOnBehalf: null, snapshot: null, previewToken: TOKEN, computedAt: '2026-12-24T01:00:00Z',
  ...overrides,
});

describe('reading the cancel preview', () => {
  it('keeps the server numbers, rule and consequence', () => {
    const preview = readCancelPreview(rawPreview())!;
    expect(preview.penalty).toEqual({
      penaltyKnown: true, applies: true, subject: 'customer', rule: 'CUSTOMER_CANCEL_HELD_ORDER', configuredPoints: 12,
      pointsBefore: 70, delta: -12, pointsAfter: 58, consequence: { kind: 'suspend', hours: 168, label: '7 ngày', target: 'booking' },
    });
    expect(preview.previewToken).toBe(TOKEN);
  });

  it('reads unknown or inconsistent points as unknown, never 0', () => {
    const unknown = readCancelPreview(rawPreview({ penalty: { penaltyKnown: false, applies: true, rule: 'TECHNICIAN_WITHDRAWAL', pointsBefore: null, delta: null, pointsAfter: null } }))!;
    expect(unknown.penalty).toMatchObject({ penaltyKnown: false, delta: null, pointsBefore: null, pointsAfter: null, consequence: null });
    const broken = readCancelPreview(rawPreview({ penalty: { penaltyKnown: true, applies: true, pointsBefore: 70, delta: 5, pointsAfter: 75 } }))!;
    expect(broken.penalty?.penaltyKnown).toBe(false);
    expect(broken.penalty?.delta).toBeNull();
  });

  it('refuses an answer without allowed or a valid token', () => {
    expect(readCancelPreview(rawPreview({ previewToken: 'short' }))).toBeNull();
    expect(readCancelPreview(rawPreview({ allowed: 'yes' }))).toBeNull();
    expect(readCancelPreview(null)).toBeNull();
  });

  it('knows a stale confirm by its 409 code only', () => {
    expect(isCancelPreviewStale({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } })).toBe(true);
    expect(isCancelPreviewStale({ response: { status: 409, data: { error: { code: 'CANCEL_PREVIEW_STALE' } } } })).toBe(true);
    expect(isCancelPreviewStale({ response: { status: 409, data: { code: 'CONFLICT' } } })).toBe(false);
    expect(isCancelPreviewStale({ response: { status: 422, data: { code: 'CANCEL_PREVIEW_STALE' } } })).toBe(false);
  });
});

describe('cancel preview API', () => {
  beforeEach(() => mockGet.mockReset());

  it('asks the order and the visit endpoints', async () => {
    mockGet.mockResolvedValue({ data: { data: rawPreview() } });
    await cancelPreviewApi.order('o1');
    expect(mockGet).toHaveBeenLastCalledWith('/service-orders/o1/cancel-preview');
    await cancelPreviewApi.visit('g1');
    expect(mockGet).toHaveBeenLastCalledWith('/visit-groups/g1/cancel-preview');
    mockGet.mockResolvedValue({ data: { data: {} } });
    await expect(cancelPreviewApi.order('o1')).rejects.toThrow();
  });
});

describe('useCancelPreview', () => {
  it('waits while loading, gives the token when ready, and nothing when it failed', async () => {
    const preview = readCancelPreview(rawPreview())!;
    const fetcher = vi.fn<() => Promise<CancelPreview>>().mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error('x'));
    const state = useCancelPreview(fetcher);
    const opening = state.open();
    expect(state.pending.value).toBe(true);
    await opening;
    expect(state.token.value).toBe(TOKEN);
    await state.open();
    expect(state.state.value).toBe('failed');
    expect(state.token.value).toBeUndefined();
    expect(state.pending.value).toBe(false);
    expect(state.locked.value).toBe(false);
  });

  it('locks on refusals it trusts, reloads on a stale confirm and then locks any refusal (no resend loop)', async () => {
    const blocked = readCancelPreview(rawPreview({ allowed: false, blockedReason: 'MULTIPLE_ACTIVE_ASSIGNMENTS' }))!;
    const review = readCancelPreview(rawPreview({ allowed: false, blockedReason: 'MANAGER_REVIEW_REQUIRED', previewToken: 'b'.repeat(64) }))!;
    const fetcher = vi.fn<() => Promise<CancelPreview>>().mockResolvedValueOnce(blocked).mockResolvedValueOnce(review).mockResolvedValueOnce(review);
    const state = useCancelPreview(fetcher);
    await state.open();
    expect(state.locked.value).toBe(true);
    expect(await state.handleStale({ response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } })).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(state.stale.value).toBe('changed');
    // Coordinator 24/12: after a stale confirm a refused preview shows its reason and locks the confirm.
    expect(state.locked.value).toBe(true);
    expect(state.token.value).toBeUndefined();
    expect(await state.handleStale(new Error('other'))).toBe(false);
    // A fresh opening of the dialog drops the stale notice: an untrusted refusal goes back to the server's say.
    await state.open();
    expect(state.stale.value).toBeNull();
    expect(state.locked.value).toBe(false);
  });

  // Review L02-1: the server refuses every confirm carrying a refused preview's token (409 CANCEL_PREVIEW_STALE),
  // so a refusal the page does not lock must be sent without one, or the dialog loops for ever.
  it.each(['MANAGER_REVIEW_REQUIRED', 'SOMETHING_NEW'])('gives no token for a refused preview it does not lock (%s)', async (blockedReason) => {
    const state = useCancelPreview(async () => readCancelPreview(rawPreview({ allowed: false, blockedReason }))!);
    await state.open();
    expect(state.state.value).toBe('ready');
    expect(state.locked.value).toBe(false);
    expect(state.token.value).toBeUndefined();
  });

  it('says changed only when the reloaded preview differs, and says so when the reload fails', async () => {
    const first = readCancelPreview(rawPreview())!;
    const stale = { response: { status: 409, data: { code: 'CANCEL_PREVIEW_STALE' } } };
    const fetcher = vi.fn<() => Promise<CancelPreview>>()
      .mockResolvedValueOnce(first).mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new Error('offline'));
    const state = useCancelPreview(fetcher);
    await state.open();
    expect(await state.handleStale(stale)).toBe(true);
    expect(state.stale.value).toBe('unchanged');
    expect(await state.handleStale(stale)).toBe(true);
    expect(state.state.value).toBe('failed');
    expect(state.stale.value).toBe('reload_failed');
    expect(state.token.value).toBeUndefined();
  });
});

describe('CancelPreviewSummary', () => {
  const show = (raw: unknown, audience: 'customer' | 'technician' | 'staff' = 'customer', state: 'ready' | 'loading' | 'failed' = 'ready') =>
    mount(CancelPreviewSummary, { props: { preview: readCancelPreview(raw), state, audience } });

  it('shows the points and the consequence the server computed', async () => {
    const wrapper = show(rawPreview());
    await flushPromises();
    expect(wrapper.get('[data-testid="cancel-preview-points"]').text()).toBe('Trừ 12 điểm uy tín: 70 → 58.');
    expect(wrapper.get('[data-testid="cancel-preview-consequence"]').text()).toBe('Tài khoản sẽ tạm khoá đặt lịch 7 ngày.');
    expect(wrapper.text()).toContain('Thợ đã nhận đơn này.');
    expect(wrapper.text()).toContain('Đang có thợ giữ đơn này.');
  });

  it('says the points are unknown instead of showing a number', () => {
    const wrapper = show(rawPreview({ penalty: { penaltyKnown: false, applies: true, rule: 'CUSTOMER_CANCEL_WAITING_REPLACEMENT' } }));
    expect(wrapper.get('[data-testid="cancel-preview-points"]').text()).toBe('Chưa xác định được số điểm uy tín bị trừ.');
    expect(wrapper.text()).toContain('Đơn đang chờ thợ thay thế.');
    expect(wrapper.text()).not.toMatch(/\d+ điểm/);
  });

  it('names the refusal, the delay-notice waiver and the staff Boost', () => {
    expect(show(rawPreview({ allowed: false, blockedReason: 'MULTIPLE_ACTIVE_ASSIGNMENTS' }), 'staff').get('[data-testid="cancel-preview-blocked"]').text())
      .toBe('Đơn đang có nhiều thợ cùng nhận, cần quản lý kiểm tra trước.');
    expect(show(rawPreview({ allowed: false, blockedReason: 'SOMETHING_NEW' })).get('[data-testid="cancel-preview-blocked"]').text())
      .toBe('Hiện chưa huỷ được đơn này.');
    expect(show(rawPreview({ waivers: [{ code: 'DELAY_NOTICE_CANCEL', available: true, orderId: 'o1' }] })).find('[data-testid="cancel-preview-waiver"]').exists()).toBe(true);
    const staff = show(rawPreview({
      actorRole: 'service_manager', priorityBoostIfOnBehalf: true,
      penalty: { penaltyKnown: true, applies: false, subject: null, rule: 'STAFF_CANCEL_NO_POINTS', configuredPoints: null, pointsBefore: null, delta: null, pointsAfter: null, consequence: null },
    }), 'staff');
    expect(staff.find('[data-testid="cancel-preview-boost"]').exists()).toBe(true);
    expect(staff.find('[data-testid="cancel-preview-points"]').exists()).toBe(false);
  });

  it('keeps the stale notice on screen when the reload failed', () => {
    const wrapper = mount(CancelPreviewSummary, { props: { preview: null, state: 'failed', stale: 'reload_failed', audience: 'customer' } });
    expect(wrapper.get('[data-testid="cancel-preview-stale"]').text()).toBe('Thông tin vừa thay đổi, chưa tải lại được. Vui lòng thử lại.');
    const same = mount(CancelPreviewSummary, { props: { preview: readCancelPreview(rawPreview()), state: 'ready', stale: 'unchanged', audience: 'customer' } });
    expect(same.get('[data-testid="cancel-preview-stale"]').text()).toBe('Chưa huỷ được. Vui lòng xác nhận lại.');
    expect(same.text()).not.toContain('vừa thay đổi');
  });

  it('shows nothing when the preview failed, a waiting line while loading', () => {
    expect(show(null, 'customer', 'failed').find('[data-testid="cancel-preview"]').exists()).toBe(false);
    expect(show(null, 'customer', 'loading').text()).toContain('Đang kiểm tra hệ quả của việc huỷ');
  });
});
