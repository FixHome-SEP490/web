// L06 (wireframe approved with corrections, 23/12/2026): what the technician's cooperation page says about money and
// errors. Pure functions so every case is tested without the page. Missing data reads as unknown, never as 0 or "done".
import {
  cooperationErrorCode,
  type ExitPreviewReserve,
  type ExitReasonCode,
  type ExitReceiptReserve,
  type Obligations,
  type SecurityHold,
} from '../api/technician-cooperation.api';
import { getHttpStatus } from '../api/client';
import { formatCurrencyVND } from './formatters';
import { vnDateTimeString } from './vn-time';

export const REASON_LABELS: Record<ExitReasonCode, string> = {
  TEMPORARY_BREAK: 'Nghỉ tạm',
  CHANGE_JOB: 'Chuyển việc',
  OTHER: 'Lý do khác',
};

export const NO_FEE_LINE = 'Không mất phí; không trừ vào số dư';
/** PO 26/12/2026: what an exit keeps back now that the security reserve is gone. */
export const MINIMUM_KEPT_LINE = 'Số dư tối thiểu để nhận việc ở lại trong ví tới khi các việc trên kết thúc, phần trên mức vẫn rút được';
export const LIVE_HOLD_LINE = 'Khoản bảo đảm tạm không rút được tới khi các việc trên kết thúc';
export const UNVERIFIED_RESERVE = 'Chưa xác minh — FixHome xem xét, không trừ hay ghi nợ';

const money = (amount: number) => formatCurrencyVND(amount);
const releasedLine = (releasedAt: string | null) => (releasedAt ? `Đã trả lại lúc ${vnDateTimeString(releasedAt)}` : 'Đã trả lại');

/**
 * The test-ledger label comes only from a hold id or a SANDBOX ledger (FINAL F11, coordinator point 2). FH-13: a hold in
 * the live wallet has a hold id too, so whatever says "live" (ledger, live, sandbox false) wins over the id.
 */
export function isTestLedger(source: { holdId?: string | null; ledger?: string | null; live?: boolean; sandbox?: boolean | null }): boolean {
  if (source.ledger === 'LIVE' || source.live === true || source.sandbox === false) return false;
  return (source.holdId ?? null) !== null || source.ledger === 'SANDBOX';
}

/** Same sentence as the mobile app (L06). */
const sharedHoldLine = (amount: number, sandbox: boolean) =>
  `Khoản bảo đảm: dùng lại khoản đang giữ ${money(amount)}${sandbox ? ' (sổ thử nghiệm, ví của bạn không bị trừ)' : ''}, giữ tới khi các việc trên kết thúc. Không giữ thêm.`;

/**
 * The reserve line of an exit preview.
 * 1. preview.reserve.sharedHold (Backend 47734de): "dùng lại khoản đang giữ…" with its own amount, never the quote's.
 * 2. Older server: the HELD hold read by getMine at the same time, when the quote is not live.
 * 3. Otherwise the quote: status first, then sufficient.
 */
export function previewReserveLine(reserve: ExitPreviewReserve, currentHold: SecurityHold | null): string {
  if (reserve.sharedHold) {
    // Real or test money is what the hold itself says, never `reserve.live`: live off can still share a LIVE hold.
    // An older server sends no ledger here: then the hold read with the page, same id.
    const ledger = reserve.sharedHold.ledger ?? (currentHold?.id === reserve.sharedHold.id ? currentHold.ledger : null);
    const sandbox = ledger === 'SANDBOX';
    return sharedHoldLine(reserve.sharedHold.amountVnd, sandbox);
  }
  if (currentHold?.state === 'HELD' && !reserve.live) return sharedHoldLine(currentHold.amountVnd, currentHold.ledger === 'SANDBOX');
  if (reserve.status === 'NOT_APPLIED') return 'Khoản bảo đảm: chưa áp dụng';
  if (reserve.status !== 'QUOTED' || reserve.sufficient !== true) return `Khoản bảo đảm ${money(reserve.amountVnd)} · ${UNVERIFIED_RESERVE}`;
  if (reserve.live) return `Khoản bảo đảm ${money(reserve.amountVnd)} · Sẽ giữ trong ví (tạm không rút được)`;
  // A quote has no hold id or ledger yet, so it never carries the test-ledger label (task item 3, coordinator point 2):
  // reserve.sandbox alone is not enough. The receipt and the hold, which have holdId/ledger, carry the label.
  return `Khoản bảo đảm ${money(reserve.amountVnd)}`;
}

/** Whether the preview means money held in the live wallet (adds the "tạm không rút được" sentence). */
export function previewHoldsLiveMoney(reserve: ExitPreviewReserve, currentHold: SecurityHold | null): boolean {
  if (reserve.sharedHold || (currentHold?.state === 'HELD' && !reserve.live)) return false;
  return reserve.status === 'QUOTED' && reserve.sufficient === true && reserve.live;
}

/** The reserve of a receipt (confirm answer, current or past receipt). */
export function receiptReserveLine(reserve: ExitReceiptReserve | null): string {
  if (!reserve) return 'Chưa xác minh';
  switch (reserve.state) {
    case 'HELD':
      if (isTestLedger(reserve)) return `${money(reserve.amountVnd)} · Đang giữ trên sổ thử nghiệm, không phải tiền thật`;
      if (reserve.live) return `${money(reserve.amountVnd)} · Đang giữ trong ví (tạm không rút được)`;
      return `${money(reserve.amountVnd)} · Đang giữ`;
    case 'RELEASED':
      return releasedLine(reserve.releasedAt);
    case 'OWNER_REVIEW':
      return 'FixHome đang xem xét';
    case 'NONE':
      return reserve.quoteStatus === 'UNKNOWN' ? 'Chưa xác minh' : 'Chưa áp dụng';
    default:
      return 'Chưa xác minh';
  }
}

/**
 * The security hold line of "Số tiền liên quan".
 * getMine returns the HELD hold, else the latest one, which may be an older RELEASED hold. A RELEASED hold speaks for the
 * current receipt only when that receipt points at it (holdId); otherwise the receipt's own reserve wins (e.g. live).
 */
export function currentHoldLine(hold: SecurityHold | null, receiptReserve: ExitReceiptReserve | null): string {
  if (hold?.state === 'HELD') {
    if (isTestLedger(hold)) return `${money(hold.amountVnd)} · Đang giữ trên sổ thử nghiệm, không phải tiền thật`;
    return `${money(hold.amountVnd)} · Đang giữ trong ví (tạm không rút được)`;
  }
  if (receiptReserve) {
    if (hold && receiptReserve.holdId === hold.id) return releasedLine(hold.releasedAt);
    return receiptReserveLine(receiptReserve);
  }
  if (hold) return releasedLine(hold.releasedAt);
  return 'Chưa có khoản bảo đảm nào được ghi nhận';
}

/** Why a live hold is still there; the numbers only when they were read (null is unknown, never "none"). */
export function holdReasonLine(hold: SecurityHold, obligations: Obligations | null): string {
  const left = (count: number | undefined, what: string) => `Còn giữ vì bạn còn ${count ? `${count} ` : ''}${what}.`;
  switch (hold.pendingReason) {
    case 'ACTIVE_ORDERS': return left(obligations?.activeOrders, 'đơn đang làm');
    case 'ACTIVE_WARRANTIES': return left(obligations?.activeWarranties, 'bảo hành còn hiệu lực');
    case 'OPEN_CLAIMS': return left(obligations?.openClaims, 'yêu cầu bảo hành đang mở');
    case 'READ_FAILED': return 'FixHome chưa kiểm tra được việc còn lại và sẽ kiểm tra lại. Khoản này vẫn là của bạn.';
    default: return 'Còn giữ tới khi các đơn, bảo hành và yêu cầu bảo hành của bạn kết thúc.';
  }
}

export const SHARED_HOLD_LINE = 'Khoản này chỉ giữ một lần. Dừng hợp tác lần nữa hoặc quay lại không giữ thêm.';

/** Remaining work; null is "could not read", never "nothing left". */
export function obligationsLines(value: Obligations | null): string[] {
  if (!value) return ['Chưa đọc được việc còn lại'];
  return [
    value.activeOrders > 0 ? `Đơn đang làm: ${value.activeOrders} (vẫn làm tiếp như bình thường)` : 'Không có đơn đang làm',
    `Bảo hành còn hiệu lực: ${value.activeWarranties}, yêu cầu bảo hành đang mở: ${value.openClaims}`,
  ];
}

export const COOPERATION_CODES = {
  previewStale: 'COOPERATION_PREVIEW_STALE',
  exitDisabled: 'COOPERATION_EXIT_DISABLED',
  alreadyExited: 'COOPERATION_ALREADY_EXITED',
  commandReused: 'COOPERATION_COMMAND_REUSED',
  returnOpen: 'COOPERATION_RETURN_OPEN',
  versionChanged: 'COOPERATION_VERSION_CHANGED',
} as const;

export type CommandOutcome =
  | 'previewStale' | 'exitDisabled' | 'alreadyExited' | 'commandReused' | 'returnOpen' | 'versionChanged'
  /** No answer or a server fault: the command may have gone through. Read again, never send again by itself. */
  | 'uncertain'
  | 'invalid'
  | 'other';

/** What a failed command means, by error.code first (every cooperation conflict is a 409), then by transport. */
export function classifyCommandError(error: unknown): CommandOutcome {
  const code = cooperationErrorCode(error);
  const match = (Object.keys(COOPERATION_CODES) as Array<keyof typeof COOPERATION_CODES>).find((key) => COOPERATION_CODES[key] === code);
  if (match) return match;
  const status = getHttpStatus(error);
  if (status === undefined || status >= 500) return 'uncertain';
  if (status === 400) return 'invalid';
  return 'other';
}

export const VERSION_CHANGED_TEXT = 'FixHome vừa cập nhật yêu cầu của bạn. Vui lòng xem trạng thái mới trước khi gửi.';
