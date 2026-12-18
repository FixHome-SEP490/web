import type { ManagerOpenableCaseType, SupportCaseContactSource, SupportCaseStatus, SupportCaseType, SupportCaseSummary, TechnicianReportReasonCode } from '../../api/support-cases.api';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateTimeString } from '../../utils/vn-time';

/** The reason the technician picked when reporting; the queue shows it instead of one generic label for every report. */
export const technicianReportCodeLabels: Record<TechnicianReportReasonCode, string> = {
  skill_gap: 'Thiếu kỹ năng hoặc thao tác chưa đúng',
  device_too_old: 'Thiết bị đã quá cũ',
  severe_damage: 'Thiết bị hư hỏng nặng',
  no_compatible_part: 'Không có linh kiện phù hợp',
  manufacturer_warranty_or_workshop: 'Cần trung tâm hoặc bảo hành hãng',
  customer_absent: 'Khách không có mặt',
  customer_unreachable: 'Không liên lạc được khách',
  customer_cancelled: 'Khách đã hủy',
  dispute_or_other: 'Tranh chấp hoặc tình huống khác',
};

export const supportCaseTypeLabels: Record<SupportCaseType, string> = {
  matching_exhausted: 'Không ghép được thợ',
  arrival_abnormal: 'Bất thường khi đến nơi',
  technician_delay: 'Kỹ thuật viên đến trễ',
  cash_non_response: 'Không phản hồi tiền mặt',
  cash_mismatch: 'Lệch đối soát tiền mặt',
  cancellation_review: 'Rà soát huỷ đơn',
  parts_dispute: 'Tranh chấp phụ tùng',
  warranty_dispute: 'Tranh chấp bảo hành',
  mid_job_interruption: 'Gián đoạn giữa ca sửa',
  property_damage: 'Hư hại hoặc mất tài sản',
  quality: 'Chất lượng sửa chữa',
  pricing_dispute: 'Tranh chấp chi phí',
  conduct: 'Thái độ hoặc hành vi',
  other: 'Trường hợp khác',
  technician_replacement: 'Cần thay đổi thợ (ngoài kỹ năng)',
};

export const supportCaseStatusLabels: Record<SupportCaseStatus, string> = {
  open: 'Mở',
  in_review: 'Đang rà soát',
  resolved: 'Đã giải quyết',
  rejected: 'Đã từ chối',
};

export const resolutionCodeLabels: Record<string, string> = {
  no_action: 'Không cần xử lý thêm',
  warning_issued: 'Cảnh cáo',
  worker_reassigned: 'Đổi kỹ thuật viên',
  order_cancelled_no_fee: 'Hủy đơn không thu phí',
  price_adjusted: 'Điều chỉnh chi phí',
  refund_recorded: 'Ghi nhận hoàn tiền',
  refund_to_wallet: 'Hoàn tiền vào ví khách',
  escalate_admin: 'Chuyển quản trị viên',
  warranty_upheld: 'Giữ nguyên kết luận bảo hành',
  warranty_overturned: 'Đảo kết luận bảo hành',
};

export const RESOLUTION_CODES = Object.keys(resolutionCodeLabels);
export function supportExecutionLabel(row: SupportCaseSummary): string {
  switch (row.resolutionExecutionKind) {
    case 'NOT_RECORDED': return 'Chưa ghi nhận kết luận';
    case 'DECISION_RECORDED': return 'Chỉ ghi nhận kết luận';
    case 'DOMAIN_ACTION_EXECUTED': return 'Đã thực hiện thao tác nghiệp vụ';
    case 'ESCALATED_ADMIN': return 'Quản trị viên xem xét; quản lý dịch vụ tiếp tục phụ trách';
    default: return 'Chưa xác minh việc thực thi';
  }
}

/**
 * Cash disputes: the backend settles the cash (invoice paid, platform fee,
 * order completion) only for this exact code; any other code just closes the
 * case. Keep it a choice, never free text.
 */
export const CASH_CONFIRMED_BY_MANAGER = 'CASH_SETTLEMENT_CONFIRMED_BY_MANAGER';
export const cashResolutionCodeLabels: Record<string, string> = {
  [CASH_CONFIRMED_BY_MANAGER]: 'Xác nhận khách đã trả đủ tiền mặt theo hoá đơn',
  no_action: 'Đóng hồ sơ, không chốt tiền mặt',
};

// Money goes back into the customer's wallet only for a faulty part or a warranty failure (PO 09/10/2026).
export const REFUND_CASE_TYPES: readonly SupportCaseType[] = ['parts_dispute', 'warranty_dispute'];

const delayReasonLabels: Record<string, string> = {
  new_fault_found: 'Phát hiện thêm lỗi', waiting_parts: 'Chờ linh kiện', repair_longer: 'Sửa lâu hơn dự kiến', other: 'Lý do khác',
};
export const delayReasonLabel = (code: string | null): string => (code ? delayReasonLabels[code] ?? 'Lý do khác' : 'Chưa ghi lý do');

/** The customer's own answer. Agreeing to wait never means the technician has arrived. */
export function delayDecisionLabel(decision: string | null): string {
  switch (decision) {
    case null: return 'Chưa trả lời';
    case 'wait': return 'Đồng ý chờ';
    case 'switch': return 'Muốn đổi kỹ thuật viên';
    case 'cancel': return 'Huỷ đơn';
    default: return 'Chưa xác định';
  }
}

export const liablePartyLabels: Record<string, string> = {
  technician: 'Kỹ thuật viên',
  customer: 'Khách hàng',
  platform: 'Nền tảng',
  shared: 'Chia sẻ trách nhiệm',
};

/** A case still waiting for the manager after the promised response time. */
export function isResponseOverdue(
  status: SupportCaseStatus,
  respondBy: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!respondBy || (status !== 'open' && status !== 'in_review')) return false;
  const deadline = new Date(respondBy).getTime();
  return !Number.isNaN(deadline) && deadline < now.getTime();
}

/**
 * Who the case waits for, read only from fields the list already returns. It never claims a customer or a
 * technician is the one to act: the list carries no such signal (the case detail's workbench does).
 */
/** B1: case types a manager may open from an order, in the manager's words. */
export const MANAGER_CASE_TYPE_LABELS: Record<ManagerOpenableCaseType, string> = {
  arrival_abnormal: 'Thợ đến không đúng hẹn',
  cancellation_review: 'Xem lại việc huỷ đơn',
  parts_dispute: 'Tranh chấp linh kiện',
  warranty_dispute: 'Tranh chấp bảo hành',
  property_damage: 'Hư hại tài sản',
  quality: 'Chất lượng sửa chữa',
  pricing_dispute: 'Tranh chấp giá',
  conduct: 'Thái độ, ứng xử',
  other: 'Khác',
};

/** B1: how a manager-opened case came in. */
export const CONTACT_SOURCE_LABELS: Record<SupportCaseContactSource, string> = {
  customer_call: 'Khách gọi',
  technician_call: 'Thợ gọi',
  manager_initiated: 'Quản lý tự phát hiện',
  other: 'Khác',
};

export function supportWaitingLabel(row: Pick<SupportCaseSummary, 'status' | 'assignedManagerId' | 'nextActor' | 'resolutionExecutionKind' | 'caseType'>, viewerId: string | null | undefined): string {
  if (row.status === 'resolved' || row.status === 'rejected') return 'Đã đóng';
  if (row.nextActor === 'admin' || row.resolutionExecutionKind === 'ESCALATED_ADMIN') return 'Chờ quản trị viên';
  if (row.caseType === 'technician_delay') return 'Theo dõi báo trễ, chỉ xem';
  if (!row.assignedManagerId) return 'Chờ quản lý nhận';
  return row.assignedManagerId === viewerId ? 'Chờ bạn xử lý' : 'Quản lý khác đang xử lý';
}

/** Who holds the case, without naming another manager (the list carries no name). */
export function supportOwnerLabel(row: Pick<SupportCaseSummary, 'assignedManagerId'>, viewerId: string | null | undefined): string {
  if (!row.assignedManagerId) return 'Chưa có người nhận';
  return row.assignedManagerId === viewerId ? 'Bạn phụ trách' : 'Quản lý khác phụ trách';
}

export function isCashCase(caseType: SupportCaseType): boolean {
  return caseType === 'cash_non_response' || caseType === 'cash_mismatch';
}

export function formatSupportDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : vnDateTimeString(date);
}

export function getSupportErrorMessage(reason: unknown, fallback: string): string {
  return userFacingError(reason, fallback);
}

export function isSafeEvidenceLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
