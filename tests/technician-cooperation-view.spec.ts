import { describe, expect, it } from 'vitest';
import type { ExitPreviewReserve, ExitReceiptReserve, SecurityHold } from '../src/api/technician-cooperation.api';
import {
  classifyCommandError,
  currentHoldLine,
  isTestLedger,
  obligationsLines,
  previewHoldsLiveMoney,
  previewReserveLine,
  receiptReserveLine,
} from '../src/utils/technician-cooperation-view';

// L06 coordinator point 2: every reserve case maps to one honest sentence; the test-ledger label comes only from a hold
// id or a SANDBOX ledger; sharedHold (Backend 47734de) wins over the quote; unknown never reads as 0 or "done".
const HOLD_ID = '55555555-5555-4555-8555-555555555555';
const quote = (over: Partial<ExitPreviewReserve> = {}): ExitPreviewReserve => ({
  status: 'QUOTED', amountVnd: 300000, live: false, sufficient: true, sandbox: null, sharedHold: null, ...over,
});
const hold = (over: Partial<SecurityHold> = {}): SecurityHold => ({
  id: HOLD_ID, ledger: 'SANDBOX', state: 'HELD', amountVnd: 250000, heldAt: null, releasedAt: null, pendingReason: null,
  lastCheckedAt: null, reviewRequired: false, reviewReason: null, episodeIds: [], ...over,
});
const receiptReserve = (over: Partial<ExitReceiptReserve> = {}): ExitReceiptReserve => ({
  state: 'HELD', amountVnd: 300000, live: false, quoteStatus: 'QUOTED', heldAt: null, releasedAt: null, holdId: null, sandbox: null, ...over,
});
const axiosError = (status: number, code?: string) => ({ response: { status, data: code ? { error: { code, message: 'x' } } : {} } });

describe('previewReserveLine', () => {
  it('uses reserve.sharedHold with its own amount, never the quote amount', () => {
    const line = previewReserveLine(quote({ amountVnd: 999000, sharedHold: { id: HOLD_ID, amountVnd: 250000 } }), null);
    expect(line).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫, giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    expect(line).not.toContain('999.000');
    // Same sentence as mobile; the test-ledger phrase only from the hold itself (same id, SANDBOX ledger).
    const shared = quote({ sandbox: true, sharedHold: { id: HOLD_ID, amountVnd: 250000 } });
    expect(previewReserveLine(shared, hold())).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫ (sổ thử nghiệm, ví của bạn không bị trừ), giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    expect(previewReserveLine(shared, hold({ ledger: 'LIVE' }))).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫, giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    expect(previewReserveLine(shared, hold({ id: 'another-hold' }))).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫, giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    // The ledger of the shared hold decides, whatever live or the page's hold say.
    expect(previewReserveLine(quote({ sharedHold: { id: HOLD_ID, amountVnd: 250000, ledger: 'LIVE' } }), hold())).not.toContain('thử nghiệm');
    expect(previewReserveLine(quote({ live: true, sharedHold: { id: HOLD_ID, amountVnd: 250000, ledger: 'SANDBOX' } }), null)).toContain('sổ thử nghiệm');
    expect(previewHoldsLiveMoney(quote({ live: true, sharedHold: { id: HOLD_ID, amountVnd: 1 } }), null)).toBe(false);
  });

  it('without sharedHold, falls back to a HELD hold read at the same time when the quote is not live', () => {
    expect(previewReserveLine(quote({ amountVnd: 999000 }), hold())).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫ (sổ thử nghiệm, ví của bạn không bị trừ), giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    expect(previewReserveLine(quote({ amountVnd: 999000 }), hold({ ledger: 'LIVE' }))).toBe('Khoản bảo đảm: dùng lại khoản đang giữ 250.000 ₫, giữ tới khi các việc trên kết thúc. Không giữ thêm.');
    // Live quote: the hold rule does not apply.
    expect(previewReserveLine(quote({ live: true }), hold())).toContain('Sẽ giữ trong ví');
    // A released hold is not shared.
    expect(previewReserveLine(quote(), hold({ state: 'RELEASED' }))).not.toContain('dùng lại');
  });

  it('maps NOT_APPLIED, QUOTED enough (live, sandbox, unknown), QUOTED short and UNKNOWN; status before sufficient', () => {
    expect(previewReserveLine(quote({ status: 'NOT_APPLIED', amountVnd: 0, sufficient: null }), null)).toBe('Khoản bảo đảm: chưa áp dụng');
    expect(previewReserveLine(quote({ live: true }), null)).toBe('Khoản bảo đảm 300.000 ₫ · Sẽ giữ trong ví (tạm không rút được)');
    // A quote has no hold id or ledger: sandbox true alone never gives the test-ledger label.
    expect(previewReserveLine(quote({ sandbox: true }), null)).toBe('Khoản bảo đảm 300.000 ₫');
    const neutral = previewReserveLine(quote({ sandbox: null }), null);
    expect(neutral).toBe('Khoản bảo đảm 300.000 ₫');
    expect(previewReserveLine(quote({ sandbox: false }), null)).toBe('Khoản bảo đảm 300.000 ₫');
    expect(previewReserveLine(quote({ sufficient: false }), null)).toContain('Chưa xác minh — FixHome xem xét, không trừ hay ghi nợ');
    expect(previewReserveLine(quote({ sufficient: null }), null)).toContain('Chưa xác minh');
    expect(previewReserveLine(quote({ status: 'UNKNOWN', sufficient: true }), null)).toContain('Chưa xác minh');
    expect(previewHoldsLiveMoney(quote({ live: true }), null)).toBe(true);
    expect(previewHoldsLiveMoney(quote({ live: true, sufficient: false }), null)).toBe(false);
    expect(previewHoldsLiveMoney(quote({ sandbox: true }), null)).toBe(false);
  });
});

describe('receiptReserveLine', () => {
  it('maps HELD (test ledger, live, neutral), RELEASED, OWNER_REVIEW, NONE and unknown', () => {
    expect(receiptReserveLine(receiptReserve({ holdId: HOLD_ID, sandbox: true }))).toContain('sổ thử nghiệm');
    expect(receiptReserveLine(receiptReserve({ live: true }))).toBe('300.000 ₫ · Đang giữ trong ví (tạm không rút được)');
    // sandbox true alone, without a hold id, is not enough for the label.
    expect(receiptReserveLine(receiptReserve({ sandbox: true }))).toBe('300.000 ₫ · Đang giữ');
    expect(receiptReserveLine(receiptReserve({ sandbox: null }))).toBe('300.000 ₫ · Đang giữ');
    expect(receiptReserveLine(receiptReserve({ state: 'RELEASED', releasedAt: '2026-12-22T03:00:00.000Z' }))).toBe('Đã trả lại lúc 10:00 22/12/2026');
    expect(receiptReserveLine(receiptReserve({ state: 'RELEASED' }))).toBe('Đã trả lại');
    expect(receiptReserveLine(receiptReserve({ state: 'OWNER_REVIEW' }))).toBe('FixHome đang xem xét');
    expect(receiptReserveLine(receiptReserve({ state: 'NONE', amountVnd: 0, quoteStatus: 'NOT_APPLIED' }))).toBe('Chưa áp dụng');
    expect(receiptReserveLine(receiptReserve({ state: 'NONE', amountVnd: 0, quoteStatus: 'UNKNOWN' }))).toBe('Chưa xác minh');
    expect(receiptReserveLine(null)).toBe('Chưa xác minh');
  });
});

describe('currentHoldLine and the test-ledger label', () => {
  it('reads the hold first, then the receipt reserve (live, no hold), else nothing recorded', () => {
    expect(currentHoldLine(hold(), null)).toContain('sổ thử nghiệm');
    expect(currentHoldLine(hold({ ledger: 'LIVE' }), null)).toBe('250.000 ₫ · Đang giữ trong ví (tạm không rút được)');
    expect(currentHoldLine(hold({ state: 'RELEASED' }), null)).toBe('Đã trả lại');
    expect(currentHoldLine(null, receiptReserve({ live: true }))).toBe('300.000 ₫ · Đang giữ trong ví (tạm không rút được)');
    expect(currentHoldLine(null, null)).toBe('Chưa có khoản bảo đảm nào được ghi nhận');
  });

  it('an older RELEASED hold does not speak for a live HELD receipt; it does when the receipt points at it', () => {
    const released = hold({ state: 'RELEASED', releasedAt: '2026-12-22T03:00:00.000Z' });
    expect(currentHoldLine(released, receiptReserve({ live: true, holdId: null })))
      .toBe('300.000 ₫ · Đang giữ trong ví (tạm không rút được)');
    expect(currentHoldLine(released, receiptReserve({ holdId: HOLD_ID, state: 'RELEASED', releasedAt: null })))
      .toBe('Đã trả lại lúc 10:00 22/12/2026');
  });

  it('labels the test ledger only from a hold id or a SANDBOX ledger', () => {
    expect(isTestLedger({ holdId: HOLD_ID })).toBe(true);
    expect(isTestLedger({ ledger: 'SANDBOX' })).toBe(true);
    expect(isTestLedger({ holdId: null, ledger: 'LIVE' })).toBe(false);
    // FH-13: a live hold has an id as well.
    expect(isTestLedger({ holdId: HOLD_ID, live: true })).toBe(false);
    expect(isTestLedger({ holdId: HOLD_ID, sandbox: false })).toBe(false);
    expect(isTestLedger({})).toBe(false);
  });
});

describe('obligationsLines', () => {
  it('unknown is "could not read", never "nothing left"', () => {
    expect(obligationsLines(null)).toEqual(['Chưa đọc được việc còn lại']);
    expect(obligationsLines({ activeOrders: 0, activeWarranties: 2, openClaims: 1, observedAt: null })[0]).toBe('Không có đơn đang làm');
    expect(obligationsLines({ activeOrders: 3, activeWarranties: 0, openClaims: 0, observedAt: null })[0]).toContain('3');
  });
});

describe('classifyCommandError', () => {
  it('reads error.code first, not the 409 status', () => {
    expect(classifyCommandError(axiosError(409, 'COOPERATION_PREVIEW_STALE'))).toBe('previewStale');
    expect(classifyCommandError(axiosError(409, 'COOPERATION_EXIT_DISABLED'))).toBe('exitDisabled');
    expect(classifyCommandError(axiosError(409, 'COOPERATION_ALREADY_EXITED'))).toBe('alreadyExited');
    expect(classifyCommandError(axiosError(409, 'COOPERATION_COMMAND_REUSED'))).toBe('commandReused');
    expect(classifyCommandError(axiosError(409, 'COOPERATION_RETURN_OPEN'))).toBe('returnOpen');
    expect(classifyCommandError(axiosError(409, 'COOPERATION_VERSION_CHANGED'))).toBe('versionChanged');
    expect(classifyCommandError(axiosError(409, 'SOMETHING_ELSE'))).toBe('other');
  });

  it('no answer or a server fault is uncertain; 400 is invalid', () => {
    expect(classifyCommandError(new Error('Network Error'))).toBe('uncertain');
    expect(classifyCommandError(axiosError(502))).toBe('uncertain');
    expect(classifyCommandError(axiosError(400))).toBe('invalid');
    expect(classifyCommandError(axiosError(403))).toBe('other');
  });
});
