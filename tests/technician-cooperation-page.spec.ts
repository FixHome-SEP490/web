import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import type { CooperationMine, ExitPreview, ExitReceipt } from '../src/api/technician-cooperation.api';

// L06 page (wireframe approved with 14 corrections, 23/12/2026): states W0–W9, every error.code, the reserve lines,
// confirm 200 with a failed read, the return request and the preview clock. Only the data layer is mocked.
const { api, ids, wallet } = vi.hoisted(() => ({
  wallet: vi.fn(),
  api: { getMine: vi.fn(), preview: vi.fn(), confirm: vi.fn(), receipt: vi.fn(), requestReturn: vi.fn() },
  ids: { n: 0 },
}));
vi.mock('../src/api/technician-cooperation.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/technician-cooperation.api')>()),
  technicianCooperationSelfApi: api,
  newCooperationRequestId: () => `req-${++ids.n}`,
}));
vi.mock('../src/api/wallet.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/wallet.api')>()),
  walletApi: { getMyWallet: wallet },
}));

import TechnicianCooperationPage from '../src/pages/technician/TechnicianCooperationPage.vue';
import { queryKeys } from '../src/lib/query-keys';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const EP = '11111111-1111-4111-8111-111111111111';
const EP_OLD = '66666666-6666-4666-8666-666666666666';
const PREVIEW = '22222222-2222-4222-8222-222222222222';
const HOLD = '55555555-5555-4555-8555-555555555555';
const RR = '44444444-4444-4444-8444-444444444444';
const terms = {
  version: 'v1', environmentLabel: 'Môi trường kiểm thử', title: 'Điều khoản dừng hợp tác',
  sections: [{ title: 'Ngừng nhận đơn mới', body: 'FixHome dừng gửi đơn mới.' }], confirmStatement: 'Tôi đã đọc và đồng ý điều khoản.',
};
const obligations = { activeOrders: 2, activeWarranties: 1, openClaims: 0, observedAt: null };
const receipt = (over: Partial<ExitReceipt> = {}): ExitReceipt => ({
  episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-23T03:30:00.000Z', reasonCode: 'TEMPORARY_BREAK', reasonText: null,
  policyVersion: 'v1', obligationsAtConfirm: obligations, obligationsClearedAt: null, endedAt: null,
  reserve: { state: 'HELD', amountVnd: 300000, live: false, quoteStatus: 'QUOTED', heldAt: null, releasedAt: null, holdId: HOLD, sandbox: true },
  ...over,
});
const active = (over: Partial<CooperationMine> = {}): CooperationMine => ({
  state: 'ACTIVE', version: 1, policyVersion: 'v1', terms, exitEnabled: true, canStartExit: true, canRequestReturn: false,
  currentReceipt: null, currentObligations: obligations, returnRequest: null, hasOpenReturnRequest: false,
  jobMinimumBalanceVnd: 200000, securityHold: null, pastReceipts: [], ...over,
});
const exited = (over: Partial<CooperationMine> = {}): CooperationMine => active({
  state: 'EXITED', version: 2, canStartExit: false, canRequestReturn: true, currentReceipt: receipt(),
  pastReceipts: [{ episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-23T03:30:00.000Z', endedAt: null }], ...over,
});
const preview = (over: Partial<ExitPreview> = {}): ExitPreview => ({
  previewId: PREVIEW, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), policyVersion: 'v1', terms,
  reasonCode: 'TEMPORARY_BREAK', reasonText: null, obligations,
  reserve: { status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: true, sharedHold: null }, ...over,
});
const conflict = (code: string, message = 'Câu của máy chủ.') => ({ response: { status: 409, data: { success: false, error: { code, message } } } });
const serverError = { response: { status: 500, data: {} } };

const RouterLink = defineComponent({
  props: { to: { type: String, required: true } },
  setup(props, { slots }) { return () => h('a', { href: props.to }, slots.default?.()); },
});

async function mountPage(): Promise<VueWrapper> {
  const wrapper = mount(TechnicianCooperationPage, { attachTo: document.body, global: { stubs: { 'router-link': RouterLink, RouterLink } } });
  await flushPromises();
  return wrapper;
}
const byTest = (wrapper: VueWrapper, id: string) => wrapper.find(`[data-testid="${id}"]`);
const click = async (wrapper: VueWrapper, id: string) => { await byTest(wrapper, id).trigger('click'); await flushPromises(); };

/** From W3 to a preview on screen (W4 with a result). */
async function toPreview(wrapper: VueWrapper, code = 'TEMPORARY_BREAK') {
  await click(wrapper, 'cooperation-start');
  await click(wrapper, `cooperation-reason-${code}`);
  await click(wrapper, 'cooperation-preview');
}
async function toStep2(wrapper: VueWrapper) {
  await toPreview(wrapper);
  await click(wrapper, 'cooperation-continue');
  await byTest(wrapper, 'cooperation-accept').setValue(true);
}

let wrapper: VueWrapper | null = null;
beforeEach(() => {
  vi.resetAllMocks();
  ids.n = 0;
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
});

describe('W0–W3: loading, error, closed and open', () => {
  it('W0 shows a skeleton while reading; W1 says it could not load and reads again on [Thử lại]', async () => {
    api.getMine.mockReturnValueOnce(new Promise(() => {}));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-loading').exists()).toBe(true);
    wrapper.unmount();

    api.getMine.mockRejectedValueOnce(serverError).mockResolvedValueOnce(active());
    wrapper = await mountPage();
    const error = byTest(wrapper, 'cooperation-load-error');
    expect(error.attributes('role')).toBe('alert');
    expect(error.text()).toContain('Không tải được trạng thái hợp tác. Vui lòng thử lại.');
    await error.find('button').trigger('click');
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-start').exists()).toBe(true);
  });

  it('W2: without canStartExit there is no stop button, only a grey note (even when exitEnabled)', async () => {
    api.getMine.mockResolvedValue(active({ canStartExit: false }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-disabled').text()).toBe('Chức năng dừng hợp tác hiện chưa mở.');
    expect(byTest(wrapper, 'cooperation-start').exists()).toBe(false);
  });

  it('W3: neutral sentence, the stop button and the "Tạm nghỉ" hint; money card with the threshold term', async () => {
    api.getMine.mockResolvedValue(active({ jobMinimumBalanceVnd: null }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-pill').text()).toBe('Đang hợp tác');
    expect(wrapper.text()).toContain('Việc nhận đơn vẫn theo điều kiện hồ sơ, ví và trạng thái nhận việc.');
    expect(wrapper.text()).toContain('Chỉ muốn nghỉ vài ngày? Dùng nút Tạm nghỉ ở đầu trang.');
    expect(byTest(wrapper, 'cooperation-money').text()).toContain('Ngưỡng nhận việc (ký quỹ)');
    expect(byTest(wrapper, 'cooperation-threshold').text()).toBe('Chưa đọc được');
    expect(byTest(wrapper, 'cooperation-past').exists()).toBe(false);
  });
});

describe('FH-13: a hold in the live wallet', () => {
  const hold = (over = {}) => ({ id: HOLD, ledger: 'LIVE' as const, state: 'HELD' as const, amountVnd: 100000, heldAt: null, releasedAt: null,
    pendingReason: 'ACTIVE_ORDERS' as const, lastCheckedAt: null, reviewRequired: false, reviewReason: null, episodeIds: [EP], ...over });

  it('shows the amount held, what can be withdrawn, why it is still held and that it is held once', async () => {
    api.getMine.mockResolvedValue(exited({ securityHold: hold(),
      currentReceipt: receipt({ reserve: { state: 'HELD', amountVnd: 100000, live: true, quoteStatus: 'QUOTED', heldAt: null, releasedAt: null, holdId: HOLD, sandbox: null } }) }));
    wallet.mockResolvedValue({ balance: 1200000, withdrawableBalance: 900000, securityHold: { heldVnd: 100000, withdrawableVnd: 900000 } });
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-hold').text()).toMatch(/100\.000.*Đang giữ trong ví/);
    expect(byTest(wrapper, 'cooperation-withdrawable').text()).toContain('900.000');
    expect(byTest(wrapper, 'cooperation-hold-reason').text()).toContain('còn 2 đơn đang làm');
    expect(byTest(wrapper, 'cooperation-hold-reason').text()).toContain('không giữ thêm');
    expect(wrapper.text()).not.toContain('sổ thử nghiệm');
  });

  it('a wallet that cannot be read says so; a test-ledger or released hold never reads the wallet', async () => {
    api.getMine.mockResolvedValue(exited({ securityHold: hold({ pendingReason: null }) }));
    wallet.mockRejectedValue(serverError);
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-withdrawable').text()).toBe('Chưa đọc được');
    wrapper.unmount();
    wallet.mockClear();
    api.getMine.mockResolvedValue(exited({ securityHold: hold({ ledger: 'SANDBOX' }) }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-hold-reason').exists()).toBe(false);
    expect(wallet).not.toHaveBeenCalled();
  });
});

describe('W4–W5: preview and confirm', () => {
  it('reason chips are a radiogroup with arrow keys; OTHER counts and sends the trimmed text', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ reasonCode: 'OTHER', reasonText: 'Về quê' }));
    wrapper = await mountPage();
    await click(wrapper, 'cooperation-start');
    expect(document.activeElement?.textContent).toContain('Bước 1/2');
    const group = wrapper.get('[role="radiogroup"]');
    const radios = group.findAll('[role="radio"]');
    expect(radios.map((r) => r.text())).toEqual(['Nghỉ tạm', 'Chuyển việc', 'Lý do khác']);
    await radios[0].trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(radios[1].attributes('aria-checked')).toBe('true');
    await radios[1].trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(radios[2].attributes('aria-checked')).toBe('true');
    await byTest(wrapper, 'cooperation-reason-text').setValue('  Về q  ');
    expect(wrapper.get('#cooperation-reason-count').text()).toBe('4/500');
    expect(byTest(wrapper, 'cooperation-preview').attributes('disabled')).toBeDefined();
    await byTest(wrapper, 'cooperation-reason-text').setValue('  Về quê chăm con  ');
    await click(wrapper, 'cooperation-preview');
    expect(api.preview).toHaveBeenCalledWith({ reasonCode: 'OTHER', reasonText: 'Về quê chăm con' });
    // The hold is read at the same time as the preview.
    expect(api.getMine).toHaveBeenCalledTimes(2);
  });

  it('shows what happens after confirming, the terms and the expiry time; Tiếp tục opens step 2', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ expiresAt: '2030-01-01T05:45:00.000Z' }));
    wrapper = await mountPage();
    await toPreview(wrapper);
    const result = byTest(wrapper, 'cooperation-preview-result').text();
    expect(result).toContain('Bạn không nhận đơn hoặc lời mời mới.');
    expect(result).toContain('Đơn đang làm: 2');
    expect(result).toContain('Không mất phí; không trừ vào số dư');
    expect(byTest(wrapper, 'cooperation-expiry').text()).toContain('12:45');
    expect(byTest(wrapper, 'cooperation-terms').text()).toContain('Phiên bản v1');
    expect(byTest(wrapper, 'cooperation-terms').text()).toContain('Môi trường kiểm thử');
    await click(wrapper, 'cooperation-continue');
    const step2 = byTest(wrapper, 'cooperation-step2');
    expect(step2.text()).toContain('Lý do: Nghỉ tạm');
    expect(step2.text()).toContain('Hiệu lực ngay khi bạn xác nhận; FixHome cấp mã biên nhận EXIT-… và thời điểm ghi nhận.');
    expect(document.activeElement?.textContent).toContain('Bước 2/2');
    expect(byTest(wrapper, 'cooperation-confirm').attributes('disabled')).toBeDefined();
    await byTest(wrapper, 'cooperation-accept').setValue(true);
    expect(byTest(wrapper, 'cooperation-confirm').attributes('disabled')).toBeUndefined();
  });

  it('terms that are not the accepted version lock Tiếp tục', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ terms: { ...terms, version: 'v0' } }));
    wrapper = await mountPage();
    await toPreview(wrapper);
    expect(byTest(wrapper, 'cooperation-terms-locked').text()).toContain('Chưa tải được điều khoản phiên bản v1, nên chưa thể xác nhận.');
    expect(byTest(wrapper, 'cooperation-continue').attributes('disabled')).toBeDefined();
  });

  it('a preview that fails (400/5xx) keeps the chosen reason and says so', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockRejectedValueOnce(serverError).mockRejectedValueOnce({ response: { status: 400, data: {} } });
    wrapper = await mountPage();
    await toPreview(wrapper, 'CHANGE_JOB');
    expect(byTest(wrapper, 'cooperation-preview-error').text()).toBe('Chưa tạo được bản xem trước. Vui lòng thử lại.');
    expect(byTest(wrapper, 'cooperation-reason-CHANGE_JOB').attributes('aria-checked')).toBe('true');
    await click(wrapper, 'cooperation-preview');
    expect(byTest(wrapper, 'cooperation-preview-error').exists()).toBe(true);
    expect(api.preview).toHaveBeenLastCalledWith({ reasonCode: 'CHANGE_JOB' });
  });

  it('the preview clock locks Tiếp tục and Xác nhận once expiresAt passes on the client', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-23T03:00:00.000Z'));
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ expiresAt: '2026-12-23T03:00:05.000Z' }));
    wrapper = await mountPage();
    await toPreview(wrapper);
    await click(wrapper, 'cooperation-continue');
    await byTest(wrapper, 'cooperation-accept').setValue(true);
    expect(byTest(wrapper, 'cooperation-confirm').attributes('disabled')).toBeUndefined();
    vi.advanceTimersByTime(6000);
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-expired').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-confirm').attributes('disabled')).toBeDefined();
    await click(wrapper, 'cooperation-back-to-preview');
    expect(byTest(wrapper, 'cooperation-continue').attributes('disabled')).toBeDefined();
    expect(byTest(wrapper, 'cooperation-repreview').exists()).toBe(true);
  });

  it('confirm sends the preview, its policy version and one request id, then shows the receipt (W8) with focus', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockResolvedValue(exited());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockResolvedValue({ receipt: receipt(), replayed: false });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(api.confirm).toHaveBeenCalledWith({ previewId: PREVIEW, acceptedPolicyVersion: 'v1', requestId: 'req-1' });
    expect(byTest(wrapper, 'cooperation-confirmed').text()).toBe('Đã ghi nhận bạn dừng hợp tác.');
    expect(byTest(wrapper, 'cooperation-pill').text()).toBe('Đã dừng hợp tác');
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000123');
    expect(document.activeElement?.textContent).toBe('Biên nhận dừng hợp tác');
    expect(api.getMine).toHaveBeenCalledTimes(3);
  });

  it('confirm 200 but the read after it fails: keeps the confirm receipt with a note and [Thử lại], never W3', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockRejectedValueOnce(serverError).mockResolvedValue(exited());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockResolvedValue({ receipt: receipt({ receiptNo: 'EXIT-2026-000999' }), replayed: false });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000999');
    expect(byTest(wrapper, 'cooperation-reread-failed').attributes('role')).toBe('alert');
    expect(byTest(wrapper, 'cooperation-start').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-pill').text()).toBe('Đã dừng hợp tác');
    await byTest(wrapper, 'cooperation-reread-failed').find('button').trigger('click');
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-reread-failed').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-return-form').exists()).toBe(true);
  });
});

describe('W6–W7 and error codes on confirm', () => {
  it('W6: no answer and the read shows no exit: one yellow box, one [Gửi lại] with the same request id', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ receipt: receipt(), replayed: true });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    const box = byTest(wrapper, 'cooperation-uncertain');
    expect(box.attributes('role')).toBe('alert');
    expect(box.text()).toContain('Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.');
    expect(box.findAll('button')).toHaveLength(1);
    expect(byTest(wrapper, 'cooperation-confirm').exists()).toBe(false);
    // Never sent again by itself.
    expect(api.confirm).toHaveBeenCalledTimes(1);
    await click(wrapper, 'cooperation-resend');
    expect(api.confirm).toHaveBeenCalledTimes(2);
    expect(api.confirm.mock.calls[1][0].requestId).toBe(api.confirm.mock.calls[0][0].requestId);
  });

  it('W6: no answer but the read shows the exit: straight to the receipt', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockResolvedValue(exited());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(serverError);
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-uncertain').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-confirmed').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000123');
  });

  it('W7 PREVIEW_STALE: back to step 1 with the reason kept, the preview and tick cleared, the server sentence shown', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(conflict('COOPERATION_PREVIEW_STALE', 'Điều khoản đã được cập nhật. Vui lòng đọc lại trước khi xác nhận.'));
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-step1').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-stale').attributes('role')).toBe('alert');
    expect(byTest(wrapper, 'cooperation-stale').text()).toBe('Điều khoản đã được cập nhật. Vui lòng đọc lại trước khi xác nhận.');
    expect(byTest(wrapper, 'cooperation-preview-result').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-reason-TEMPORARY_BREAK').attributes('aria-checked')).toBe('true');
    // A new preview gets a new request id.
    await click(wrapper, 'cooperation-preview');
    await click(wrapper, 'cooperation-continue');
    expect((byTest(wrapper, 'cooperation-accept').element as HTMLInputElement).checked).toBe(false);
  });

  it('EXIT_DISABLED reads again and shows W2', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockResolvedValue(active({ exitEnabled: false, canStartExit: false }));
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(conflict('COOPERATION_EXIT_DISABLED', 'Chức năng dừng hợp tác chưa mở.'));
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(api.getMine).toHaveBeenCalledTimes(3);
    expect(byTest(wrapper, 'cooperation-disabled').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('Chức năng dừng hợp tác chưa mở.');
  });

  it('ALREADY_EXITED reads again and shows W8', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockResolvedValue(exited());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(conflict('COOPERATION_ALREADY_EXITED'));
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000123');
    expect(byTest(wrapper, 'cooperation-step2').exists()).toBe(false);
  });

  it('COMMAND_REUSED drops the request id and reads again; the next press uses a new id', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(conflict('COOPERATION_COMMAND_REUSED')).mockResolvedValueOnce({ receipt: receipt(), replayed: false });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(api.getMine).toHaveBeenCalledTimes(3);
    expect(byTest(wrapper, 'cooperation-command-error').exists()).toBe(true);
    await click(wrapper, 'cooperation-confirm');
    expect(api.confirm.mock.calls[1][0].requestId).not.toBe(api.confirm.mock.calls[0][0].requestId);
  });

  it('VERSION_CHANGED on confirm reads again and says the information changed', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockRejectedValueOnce(conflict('COOPERATION_VERSION_CHANGED'));
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(api.getMine).toHaveBeenCalledTimes(3);
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('FixHome vừa cập nhật yêu cầu của bạn. Vui lòng xem trạng thái mới trước khi gửi.');
  });
});

describe('reserve on the preview', () => {
  it('sharedHold wins: "dùng lại khoản đang giữ…" with its own amount, not the quote amount', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ reserve: { status: 'QUOTED', amountVnd: 900000, live: false, sufficient: true, sandbox: true, sharedHold: { id: HOLD, amountVnd: 300000 } } }));
    wrapper = await mountPage();
    await toPreview(wrapper);
    const text = byTest(wrapper, 'cooperation-preview-result').text();
    // reserve.sandbox alone does not add the test-ledger phrase: no hold was read with the page.
    expect(text).toContain('Khoản bảo đảm: dùng lại khoản đang giữ 300.000 ₫, giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    expect(text).not.toContain('900.000');
  });

  it('older server: the HELD hold from the getMine read at the same time (not the earlier one) is shared', async () => {
    const held = { id: HOLD, ledger: 'SANDBOX' as const, state: 'HELD' as const, amountVnd: 250000, heldAt: null, releasedAt: null,
      pendingReason: null, lastCheckedAt: null, reviewRequired: false, reviewReason: null, episodeIds: [] };
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active({ securityHold: held }));
    api.preview.mockResolvedValue(preview());
    wrapper = await mountPage();
    await toPreview(wrapper);
    expect(byTest(wrapper, 'cooperation-preview-result').text()).toContain('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫ (sổ thử nghiệm, ví của bạn không bị trừ), giữ tới khi các việc trên kết thúc. Không giữ thêm.');
  });

  it('a live quote adds the "tạm không rút được" sentence; an unknown sandbox stays neutral', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview
      .mockResolvedValueOnce(preview({ reserve: { status: 'QUOTED', amountVnd: 300000, live: true, sufficient: true, sandbox: false, sharedHold: null } }))
      .mockResolvedValueOnce(preview({ reserve: { status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: null, sharedHold: null } }));
    wrapper = await mountPage();
    await toPreview(wrapper);
    expect(byTest(wrapper, 'cooperation-preview-result').text()).toContain('tạm không rút được tới khi các việc trên kết thúc');
    await click(wrapper, 'cooperation-reason-CHANGE_JOB');
    await click(wrapper, 'cooperation-preview');
    const text = byTest(wrapper, 'cooperation-preview-result').text();
    expect(text).not.toContain('sổ thử nghiệm');
    expect(text).not.toContain('trong ví');
  });
});

describe('W8: after stopping', () => {
  it('shows the receipt, the remaining work honestly, the shortcuts and the test-ledger hold', async () => {
    api.getMine.mockResolvedValue(exited({ currentObligations: null }));
    wrapper = await mountPage();
    expect(wrapper.text()).toContain('Bạn không nhận đơn hoặc lời mời mới. Việc cũ và bảo hành của đơn cũ vẫn tiếp tục.');
    expect(byTest(wrapper, 'cooperation-receipt-reserve').text()).toContain('sổ thử nghiệm');
    expect(byTest(wrapper, 'cooperation-remaining').text()).toContain('Chưa đọc được việc còn lại');
    expect(byTest(wrapper, 'cooperation-remaining').findAll('a').map((a) => a.attributes('href'))).toEqual(['/tech/jobs', '/tech/warranty', '/tech/wallet']);
    expect(byTest(wrapper, 'cooperation-past').text()).toContain('20 lần dừng gần nhất (kể cả lần hiện tại)');
  });

  it('EXITED without a receipt says so instead of guessing', async () => {
    api.getMine.mockResolvedValue(exited({ currentReceipt: null }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-receipt-missing').text()).toBe('Chưa đọc được biên nhận của lần dừng này.');
  });

  it('W9: back to ACTIVE shows the return time from the latest past receipt and that old invitations do not come back', async () => {
    api.getMine.mockResolvedValue(active({ pastReceipts: [{ episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-20T03:00:00.000Z', endedAt: '2026-12-22T03:00:00.000Z' }] }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-returned').text()).toContain('Đã quay lại hợp tác lúc 10:00 22/12/2026');
    expect(byTest(wrapper, 'cooperation-returned').text()).toContain('Lời mời cũ không quay lại.');
  });

  it('past receipts open fresh; 404 says not found without retry; another failure offers [Thử lại]', async () => {
    api.getMine.mockResolvedValue(exited({ pastReceipts: [
      { episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-23T03:30:00.000Z', endedAt: null },
      { episodeId: EP_OLD, receiptNo: 'EXIT-2026-000001', confirmedAt: '2026-11-01T03:30:00.000Z', endedAt: '2026-11-10T03:30:00.000Z' },
    ] }));
    api.receipt.mockRejectedValueOnce({ response: { status: 404 } }).mockRejectedValueOnce(serverError).mockResolvedValueOnce(receipt({ episodeId: EP_OLD, reasonCode: 'CHANGE_JOB' }));
    wrapper = await mountPage();
    await click(wrapper, `cooperation-past-toggle-${EP}`);
    expect(byTest(wrapper, 'cooperation-past-missing').text()).toBe('Không tìm thấy biên nhận');
    expect(byTest(wrapper, 'cooperation-past-missing').find('button').exists()).toBe(false);
    await click(wrapper, `cooperation-past-toggle-${EP_OLD}`);
    expect(byTest(wrapper, 'cooperation-past-error').text()).toContain('Chưa tải được biên nhận này.');
    await byTest(wrapper, 'cooperation-past-error').find('button').trigger('click');
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-past-detail').text()).toContain('Chuyển việc');
    expect(api.receipt).toHaveBeenLastCalledWith(EP_OLD);
  });
});

describe('asking to come back', () => {
  const request = (over: Record<string, unknown> = {}) => ({
    id: RR, episodeId: EP, status: 'NEEDS_INFO' as const, reason: 'Tôi muốn quay lại làm việc từ tháng sau.', publicNote: 'Vui lòng gửi thêm lịch rảnh.',
    createdAt: '2026-12-22T01:00:00.000Z', decidedAt: '2026-12-22T02:00:00.000Z', version: 1, ...over,
  });

  it('the form shows only with canRequestReturn', async () => {
    api.getMine.mockResolvedValue(exited({ canRequestReturn: false }));
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-return-form').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-return-closed').exists()).toBe(true);
  });

  it('NEEDS_INFO fills in the old reason under "Cập nhật lý do (gửi lại toàn bộ nội dung)" and sends the L06b guard of what is shown', async () => {
    const mine = exited({ returnRequest: request(), hasOpenReturnRequest: true });
    api.getMine.mockResolvedValueOnce(mine).mockResolvedValueOnce(mine)
      .mockResolvedValue(exited({ returnRequest: request({ status: 'REQUESTED', version: 2 }), canRequestReturn: false }));
    api.requestReturn.mockResolvedValue({ request: request({ status: 'REQUESTED', version: 2 }), replayed: false });
    wrapper = await mountPage();
    expect(byTest(wrapper, 'cooperation-return-note').text()).toContain('Vui lòng gửi thêm lịch rảnh.');
    expect(wrapper.get('label[for="cooperation-return-reason"]').text()).toBe('Cập nhật lý do (gửi lại toàn bộ nội dung)');
    const box = byTest(wrapper, 'cooperation-return-reason');
    expect((box.element as HTMLTextAreaElement).value).toBe('Tôi muốn quay lại làm việc từ tháng sau.');
    await box.setValue('  Tôi muốn quay lại. Rảnh thứ 2 đến thứ 6.  ');
    await click(wrapper, 'cooperation-return-send');
    // L06b guard: the exit, the request and its version that were on screen.
    expect(api.requestReturn).toHaveBeenCalledWith({ reason: 'Tôi muốn quay lại. Rảnh thứ 2 đến thứ 6.', requestId: 'req-1',
      episodeId: EP, expectedVersion: 1, returnRequestId: RR });
    expect(byTest(wrapper, 'cooperation-return-waiting').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-notice').text()).toContain('Đã gửi yêu cầu quay lại.');
  });

  it('a request of an earlier exit sends only the current exit, never its id or version (as on mobile)', async () => {
    const old = request({ episodeId: '22222222-2222-4222-8222-222222222222', status: 'REJECTED', version: 4 });
    api.getMine.mockResolvedValue(exited({ returnRequest: old }));
    api.requestReturn.mockResolvedValue({ request: request({ status: 'REQUESTED', version: 1 }), replayed: false });
    wrapper = await mountPage();
    await byTest(wrapper, 'cooperation-return-reason').setValue('Tôi muốn quay lại làm việc sau lần ngừng này.');
    await click(wrapper, 'cooperation-return-send');
    expect(api.requestReturn).toHaveBeenCalledTimes(1);
    const sent = api.requestReturn.mock.calls[0][0];
    expect(sent.episodeId).toBe(EP);
    expect(sent.returnRequestId).toBeUndefined();
    expect(sent.expectedVersion).toBeUndefined();
  });

  it('a decision made while typing (fresh read differs) is not overwritten: no send, draft kept, notice', async () => {
    api.getMine.mockResolvedValueOnce(exited({ returnRequest: request() }))
      .mockResolvedValue(exited({ returnRequest: request({ status: 'REJECTED', version: 2, publicNote: 'Chưa đủ điều kiện.' }) }));
    wrapper = await mountPage();
    await byTest(wrapper, 'cooperation-return-reason').setValue('Nội dung mới đang viết dở cho FixHome.');
    await click(wrapper, 'cooperation-return-send');
    expect(api.requestReturn).not.toHaveBeenCalled();
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('FixHome vừa cập nhật yêu cầu của bạn. Vui lòng xem trạng thái mới trước khi gửi.');
    expect((byTest(wrapper, 'cooperation-return-reason').element as HTMLTextAreaElement).value).toBe('Nội dung mới đang viết dở cho FixHome.');
  });

  it('VERSION_CHANGED reads again, keeps the draft and says the information changed', async () => {
    api.getMine.mockResolvedValue(exited());
    api.requestReturn.mockRejectedValueOnce(conflict('COOPERATION_VERSION_CHANGED'));
    wrapper = await mountPage();
    await byTest(wrapper, 'cooperation-return-reason').setValue('Tôi đã sắp xếp xong việc nhà.');
    await click(wrapper, 'cooperation-return-send');
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('FixHome vừa cập nhật yêu cầu của bạn. Vui lòng xem trạng thái mới trước khi gửi.');
    expect((byTest(wrapper, 'cooperation-return-reason').element as HTMLTextAreaElement).value).toBe('Tôi đã sắp xếp xong việc nhà.');
    expect(api.getMine).toHaveBeenCalledTimes(3);
  });

  it('RETURN_OPEN reads the return card again', async () => {
    api.getMine.mockResolvedValueOnce(exited()).mockResolvedValueOnce(exited())
      .mockResolvedValue(exited({ returnRequest: request({ status: 'REQUESTED', publicNote: null }), canRequestReturn: false }));
    api.requestReturn.mockRejectedValueOnce(conflict('COOPERATION_RETURN_OPEN', 'Bạn đã gửi yêu cầu quay lại. Vui lòng chờ FixHome xem xét.'));
    wrapper = await mountPage();
    await byTest(wrapper, 'cooperation-return-reason').setValue('Tôi muốn quay lại làm việc.');
    await click(wrapper, 'cooperation-return-send');
    expect(byTest(wrapper, 'cooperation-return-waiting').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-notice').text()).toContain('Vui lòng chờ FixHome xem xét.');
  });

  it('COMMAND_REUSED drops the request id; a server fault keeps it for [Gửi lại] (user press only)', async () => {
    api.getMine.mockResolvedValue(exited());
    api.requestReturn
      .mockRejectedValueOnce(conflict('COOPERATION_COMMAND_REUSED'))
      .mockRejectedValueOnce(serverError)
      .mockResolvedValueOnce({ request: request({ status: 'REQUESTED' }), replayed: true });
    wrapper = await mountPage();
    await byTest(wrapper, 'cooperation-return-reason').setValue('Tôi muốn quay lại làm việc.');
    await click(wrapper, 'cooperation-return-send');
    expect(byTest(wrapper, 'cooperation-return-error').exists()).toBe(true);
    await click(wrapper, 'cooperation-return-send');
    const uncertain = byTest(wrapper, 'cooperation-return-uncertain');
    expect(uncertain.attributes('role')).toBe('alert');
    expect(uncertain.findAll('button')).toHaveLength(1);
    expect(api.requestReturn).toHaveBeenCalledTimes(2);
    await click(wrapper, 'cooperation-return-resend');
    const [first, second, third] = api.requestReturn.mock.calls.map((call) => call[0].requestId);
    // A first request: the guard carries only the exit, no request id or version.
    expect(api.requestReturn.mock.calls[0][0]).toMatchObject({ episodeId: EP });
    expect(api.requestReturn.mock.calls[0][0].expectedVersion).toBeUndefined();
    expect(api.requestReturn.mock.calls[0][0].returnRequestId).toBeUndefined();
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });
});

describe('review follow-ups (24/12)', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  it('confirm 200 while the read after it is still pending: the confirm receipt shows, never W3 from the cache', async () => {
    const queryClient = createTestQueryClient({ queries: { gcTime: Infinity } });
    installQueryClient(queryClient);
    const pending = deferred<CooperationMine>();
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockReturnValueOnce(pending.promise);
    api.preview.mockResolvedValue(preview());
    api.confirm.mockResolvedValue({ receipt: receipt({ receiptNo: 'EXIT-2026-000777' }), replayed: false });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-start').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-pill').text()).toBe('Đã dừng hợp tác');
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000777');
    expect(byTest(wrapper, 'cooperation-busy').text()).toBe('Đang tải lại…');
    // The header and the banners already read the stop from the shared cache.
    expect(queryClient.getQueryData<CooperationMine>(queryKeys.technician.cooperation)?.state).toBe('EXITED');
    pending.resolve(exited());
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000123');
    expect(byTest(wrapper, 'cooperation-return-form').exists()).toBe(true);
  });

  it('confirm 200 and the read after it fails: the shared cache still says stopped', async () => {
    const queryClient = createTestQueryClient({ queries: { gcTime: Infinity } });
    installQueryClient(queryClient);
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockRejectedValueOnce(serverError);
    api.preview.mockResolvedValue(preview());
    api.confirm.mockResolvedValue({ receipt: receipt(), replayed: false });
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-reread-failed').exists()).toBe(true);
    const cached = queryClient.getQueryData<CooperationMine>(queryKeys.technician.cooperation);
    expect(cached?.state).toBe('EXITED');
    expect(cached?.canStartExit).toBe(false);
    expect(cached?.currentReceipt?.receiptNo).toBe('EXIT-2026-000123');
  });

  it('W6 after the preview expired: [Gửi lại] still sends the same request id; PREVIEW_STALE leads to step 1', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-23T03:00:00.000Z'));
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview({ expiresAt: '2026-12-23T03:00:05.000Z' }));
    api.confirm.mockRejectedValueOnce(new Error('Network Error'))
      .mockRejectedValueOnce(conflict('COOPERATION_PREVIEW_STALE', 'Bản xem trước đã hết hạn. Vui lòng xem lại trước khi xác nhận.'));
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    expect(byTest(wrapper, 'cooperation-uncertain').exists()).toBe(true);
    vi.advanceTimersByTime(6000);
    await flushPromises();
    // No pointer to a button that is not there.
    expect(byTest(wrapper, 'cooperation-expired').exists()).toBe(false);
    await click(wrapper, 'cooperation-resend');
    expect(api.confirm).toHaveBeenCalledTimes(2);
    expect(api.confirm.mock.calls[1][0].requestId).toBe(api.confirm.mock.calls[0][0].requestId);
    expect(byTest(wrapper, 'cooperation-step1').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-stale').text()).toBe('Bản xem trước đã hết hạn. Vui lòng xem lại trước khi xác nhận.');
    expect(byTest(wrapper, 'cooperation-reason-TEMPORARY_BREAK').attributes('aria-checked')).toBe('true');
  });

  it('while a preview loads the reason is locked; a late answer after [Quay lại] is dropped', async () => {
    const first = deferred<ExitPreview>();
    api.getMine.mockResolvedValue(active());
    api.preview.mockReturnValueOnce(first.promise).mockResolvedValueOnce(preview({ reasonCode: 'CHANGE_JOB' }));
    wrapper = await mountPage();
    await click(wrapper, 'cooperation-start');
    await click(wrapper, 'cooperation-reason-TEMPORARY_BREAK');
    await byTest(wrapper, 'cooperation-preview').trigger('click');
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-busy').text()).toBe('Đang kiểm tra…');
    const chip = byTest(wrapper, 'cooperation-reason-CHANGE_JOB');
    expect(chip.attributes('aria-disabled')).toBe('true');
    await chip.trigger('click');
    await byTest(wrapper, 'cooperation-reason-TEMPORARY_BREAK').trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(byTest(wrapper, 'cooperation-reason-TEMPORARY_BREAK').attributes('aria-checked')).toBe('true');
    // Close the flow, then the old answer lands: nothing of it shows when the flow opens again.
    await wrapper.findAll('[data-testid="cooperation-step1"] button').find((b) => b.text() === 'Quay lại')!.trigger('click');
    await flushPromises();
    first.resolve(preview());
    await flushPromises();
    await click(wrapper, 'cooperation-start');
    expect(byTest(wrapper, 'cooperation-preview-result').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-continue').exists()).toBe(false);
    expect(wrapper.findAll('[role="radio"]').every((r) => r.attributes('aria-checked') === 'false')).toBe(true);
  });

  it('Home and End move the reason to the first and last chip', async () => {
    api.getMine.mockResolvedValue(active());
    wrapper = await mountPage();
    await click(wrapper, 'cooperation-start');
    const radios = wrapper.findAll('[role="radio"]');
    await radios[0].trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(radios[2].attributes('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radios[2].element);
    await radios[2].trigger('keydown', { key: 'Home' });
    await flushPromises();
    expect(radios[0].attributes('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radios[0].element);
  });

  it('preview EXIT_DISABLED always reads again: a parallel read that still allowed stopping does not leave W3', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active())
      .mockResolvedValue(active({ exitEnabled: false, canStartExit: false }));
    api.preview.mockRejectedValueOnce(conflict('COOPERATION_EXIT_DISABLED', 'Chức năng dừng hợp tác chưa mở.'));
    wrapper = await mountPage();
    await toPreview(wrapper);
    expect(api.getMine).toHaveBeenCalledTimes(3);
    expect(byTest(wrapper, 'cooperation-disabled').exists()).toBe(true);
    expect(byTest(wrapper, 'cooperation-start').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-step1').exists()).toBe(false);
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('Chức năng dừng hợp tác chưa mở.');
  });

  it('preview ALREADY_EXITED reads again and shows W8', async () => {
    api.getMine.mockResolvedValueOnce(active()).mockResolvedValueOnce(active()).mockResolvedValue(exited());
    api.preview.mockRejectedValueOnce(conflict('COOPERATION_ALREADY_EXITED', 'Bạn đã dừng hợp tác trước đó.'));
    wrapper = await mountPage();
    await toPreview(wrapper);
    expect(api.getMine).toHaveBeenCalledTimes(3);
    expect(byTest(wrapper, 'cooperation-receipt-no').text()).toBe('EXIT-2026-000123');
    expect(byTest(wrapper, 'cooperation-notice').text()).toBe('Bạn đã dừng hợp tác trước đó.');
  });

  it('a network error on the preview keeps the reason and says so', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockRejectedValueOnce(new Error('Network Error'));
    wrapper = await mountPage();
    await toPreview(wrapper, 'CHANGE_JOB');
    expect(byTest(wrapper, 'cooperation-preview-error').text()).toBe('Chưa tạo được bản xem trước. Vui lòng thử lại.');
    expect(byTest(wrapper, 'cooperation-reason-CHANGE_JOB').attributes('aria-checked')).toBe('true');
  });

  it('the busy region says "Đang gửi…" while confirm is pending', async () => {
    const pending = deferred<{ receipt: ExitReceipt; replayed: boolean }>();
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    api.confirm.mockReturnValueOnce(pending.promise);
    wrapper = await mountPage();
    await toStep2(wrapper);
    await click(wrapper, 'cooperation-confirm');
    const busy = byTest(wrapper, 'cooperation-busy');
    expect(busy.attributes('aria-live')).toBe('polite');
    expect(busy.text()).toBe('Đang gửi…');
  });

  it('a sandbox quote without a hold id or SANDBOX ledger stays neutral (no test-ledger label)', async () => {
    api.getMine.mockResolvedValue(active());
    api.preview.mockResolvedValue(preview());
    wrapper = await mountPage();
    await toPreview(wrapper);
    const text = byTest(wrapper, 'cooperation-preview-result').text();
    expect(text).toContain('Khoản bảo đảm 300.000 ₫');
    expect(text).not.toContain('sổ thử nghiệm');
  });
});
