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
export const LIVE_HOLD_LINE = 'Khoản bảo đảm tạm không rút được tới khi các việc trên kết thúc';
export const UNVERIFIED_RESERVE = 'Chưa xác minh — FixHome xem xét, không trừ hay ghi nợ';

const money = (amount: number) => formatCurrencyVND(amount);

/** The test-ledger label comes only from a hold id or a SANDBOX ledger (FINAL F11, coordinator point 2). */
export function isTestLedger(source: { holdId?: string | null; ledger?: string | null }): boolean {
  return (source.holdId ?? null) !== null || source.ledger === 'SANDBOX';
}

/**
 * The reserve line of an exit preview.
 * 1. preview.reserve.sharedHold (Backend 47734de): "Dùng chung…" with its own amount, never the quote's.
 * 2. Older server: the HELD hold read by getMine at the same time, when the quote is not live.
 * 3. Otherwise the quote: status first, then sufficient.
 */
export function previewReserveLine(reserve: ExitPreviewReserve, currentHold: SecurityHold | null): string {
  if (reserve.sharedHold) return `Dùng chung khoản bảo đảm đang giữ: ${money(reserve.sharedHold.amountVnd)}, không giữ thêm`;
  if (currentHold?.state === 'HELD' && !reserve.live) {
    return `Dùng chung khoản bảo đảm đang giữ: ${money(currentHold.amountVnd)}, không giữ thêm`;
  }
  if (reserve.status === 'NOT_APPLIED') return 'Khoản bảo đảm: chưa áp dụng';
  if (reserve.status !== 'QUOTED' || reserve.sufficient !== true) return `Khoản bảo đảm ${money(reserve.amountVnd)} · ${UNVERIFIED_RESERVE}`;
  if (reserve.live) return `Khoản bảo đảm ${money(reserve.amountVnd)} · Sẽ giữ trong ví (tạm không rút được)`;
  // A test quote has no hold yet: the server's own flag says it is the test ledger. Unknown (null) stays neutral.
  if (reserve.sandbox === true) return `Khoản bảo đảm ${money(reserve.amountVnd)} · Ghi trên sổ thử nghiệm, không phải tiền thật`;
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
      return reserve.releasedAt ? `Đã trả lại lúc ${vnDateTimeString(reserve.releasedAt)}` : 'Đã trả lại';
    case 'OWNER_REVIEW':
      return 'FixHome đang xem xét';
    case 'NONE':
      return reserve.quoteStatus === 'UNKNOWN' ? 'Chưa xác minh' : 'Chưa áp dụng';
    default:
      return 'Chưa xác minh';
  }
}

/** The security hold line of "Số tiền liên quan": the hold, else the current receipt's reserve, else nothing recorded. */
export function currentHoldLine(hold: SecurityHold | null, receiptReserve: ExitReceiptReserve | null): string {
  if (hold) {
    if (hold.state === 'RELEASED') return hold.releasedAt ? `Đã trả lại lúc ${vnDateTimeString(hold.releasedAt)}` : 'Đã trả lại';
    if (isTestLedger(hold)) return `${money(hold.amountVnd)} · Đang giữ trên sổ thử nghiệm, không phải tiền thật`;
    return `${money(hold.amountVnd)} · Đang giữ trong ví (tạm không rút được)`;
  }
  if (receiptReserve) return receiptReserveLine(receiptReserve);
  return 'Chưa có khoản bảo đảm nào được ghi nhận';
}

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

export const VERSION_CHANGED_TEXT = 'Thông tin đã thay đổi, vui lòng xem lại';
