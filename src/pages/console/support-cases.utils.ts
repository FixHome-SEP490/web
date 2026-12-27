import { SUPPORT_CASE_SCOPES, SUPPORT_GENERAL_CATEGORIES } from '../../api/support-cases.api';
import type { ManagerOpenableCaseType, SupportCaseScope, SupportCaseContactSource, SupportCaseStatus, SupportCaseType, SupportCaseSummary, TechnicianReportReasonCode } from '../../api/support-cases.api';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateTimeString } from '../../utils/vn-time';
import { GENERAL_CATEGORY_LABELS } from '../../utils/my-support-case';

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
  quote_dispute: 'Tranh chấp báo giá',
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

/** Written only by the quote and guarantee decision; never offered in the general resolve picker above. */
export const guaranteeDecisionCodeLabels: Record<string, string> = {
  quote_reasonable: 'Báo giá hợp lý',
  quote_unreasonable: 'Báo giá không hợp lý',
  quote_revision_requested: 'Yêu cầu gửi báo giá mới',
  guarantee_released: 'Trả khoản đảm bảo cho khách',
  guarantee_retained: 'Giữ lại khoản đảm bảo',
};

/** D02: the Admin's conclusion on an escalated case, as the manager and the Admin read it. */
export const adminConclusionLabels: Record<string, string> = {
  SUPPORT_MANAGER_PLAN: 'Đồng ý hướng xử lý của quản lý',
  REJECT_REQUEST: 'Từ chối yêu cầu',
  NEED_MORE_INFO: 'Cần thêm thông tin',
};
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

/** D3: a refund proposal's state in plain words, and the pill it wears. */
export const refundProposalStatusLabels: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  EXECUTED: 'Đã thực hiện',
  REJECTED: 'Bị từ chối',
  WITHDRAWN: 'Đã rút',
  EXPIRED: 'Hết hạn',
  FAILED: 'Thất bại',
};
export const refundProposalPillStatus: Record<string, string> = {
  PENDING: 'PENDING', EXECUTED: 'SUCCESS', REJECTED: 'REJECTED', WITHDRAWN: 'INACTIVE', EXPIRED: 'INACTIVE', FAILED: 'FAILED',
};
/** The liable party in Vietnamese; an unknown or missing value never shows the raw code. */
export const refundLiablePartyLabel = (party: string | null | undefined): string =>
  (party ? liablePartyLabels[party] : undefined) ?? 'Chưa xác định';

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
  technician_replacement: 'Yêu cầu đổi kỹ thuật viên',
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

/**
 * The manager's note inside a case that is still open (escalation to an admin). Once the case is closed the same field is the
 * outcome the parties read, except a note that was only ever written for the admin.
 */
export function supportInternalNote(row: Pick<SupportCaseSummary, 'status' | 'resolutionCode' | 'resolutionReason'>): string | null {
  const note = row.resolutionReason?.trim();
  if (!note) return null;
  const open = row.status === 'open' || row.status === 'in_review';
  return open || row.resolutionCode === 'escalate_admin' || row.resolutionCode === 'admin_responded' ? note : null;
}

/** Who holds the case, without naming another manager (the list carries no name). */
export function supportOwnerLabel(row: Pick<SupportCaseSummary, 'assignedManagerId'>, viewerId: string | null | undefined): string {
  if (!row.assignedManagerId) return 'Chưa có người nhận';
  return row.assignedManagerId === viewerId ? 'Bạn phụ trách' : 'Quản lý khác phụ trách';
}

/** SM-04: who wrote the content of a case. A case a manager recorded or the system opened is never shown as the reporter's words. */
export function supportAuthorLabel(row: Pick<SupportCaseSummary, 'createdByUserId' | 'customerId' | 'technicianId' | 'contactSource'>
  & { quoteDispute?: unknown }): string {
  // The title of a disputed quotation is written by the system; both sides' own reasons are in the dispute itself.
  if (row.quoteDispute) return 'Nội dung yêu cầu';
  if (row.contactSource) return 'Quản lý ghi nhận';
  if (row.createdByUserId && row.createdByUserId === row.customerId) return 'Khách báo';
  if (row.createdByUserId && row.createdByUserId === row.technicianId) return 'Kỹ thuật viên báo';
  return row.createdByUserId ? 'Nội dung yêu cầu' : 'Hệ thống ghi nhận';
}

/**
 * V4 W3: title of a "dừng sửa / đổi thợ" case from its real source. "Khách yêu cầu" only when the customer opened it
 * in the app (created by the customer, no call recorded); a case the manager recorded is not the customer's request.
 */
export function stopOrReplaceTitle(row: Pick<SupportCaseSummary, 'createdByUserId' | 'customerId' | 'contactSource'>): string {
  if (!row.contactSource && row.createdByUserId && row.customerId && row.createdByUserId === row.customerId) {
    return 'Khách yêu cầu dừng sửa / Đổi thợ';
  }
  return 'Dừng sửa / Đổi kỹ thuật viên';
}

/**
 * FH-04: the case's name on every manager screen. A general case is named by the topic the person picked ("Đặt dịch vụ"),
 * never "Trường hợp khác"; an appeal of a cancelled order says so.
 */
export function supportCaseTitle(
  row: Pick<SupportCaseSummary, 'caseType' | 'target' | 'requestIntent' | 'scope' | 'category' | 'createdByUserId' | 'customerId' | 'contactSource'>,
): string {
  if (row.requestIntent === 'stop_or_replace') return stopOrReplaceTitle(row);
  if (row.scope === 'HISTORICAL_APPEAL') return SUPPORT_CASE_SCOPE_LABELS.HISTORICAL_APPEAL;
  if (row.category && row.category !== 'other') return GENERAL_CATEGORY_LABELS[row.category];
  if (row.scope === 'GENERAL' || row.category) return SUPPORT_CASE_SCOPE_LABELS.GENERAL;
  // SM-03: both are quote disputes; the words match the inbox row.
  if (row.target?.type === 'ADDITIONAL_COST') return 'Chi phí phát sinh';
  return supportCaseTypeLabels[row.caseType] ?? 'Yêu cầu hỗ trợ';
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

/**
 * Short code shown for a case (#8 first characters of its id). The copy button always copies the full id;
 * the server has no separate case code yet, so this is display only and is not searchable.
 */
export function supportCaseRef(id: string | null | undefined): string {
  const compact = String(id ?? '').replace(/-/g, '');
  return compact ? `#${compact.slice(0, 8).toUpperCase()}` : '';
}

export const SUPPORT_QUEUE_CASE_TYPES: readonly SupportCaseType[] = [
  'matching_exhausted',
  'arrival_abnormal',
  'technician_delay',
  'cash_non_response',
  'cash_mismatch',
  'cancellation_review',
  'parts_dispute',
  'warranty_dispute',
  'mid_job_interruption',
  'property_damage',
  'quality',
  'pricing_dispute',
  'quote_dispute',
  'conduct',
  'other',
  'technician_replacement',
];
export const SUPPORT_QUEUE_STATUSES: readonly SupportCaseStatus[] = ['open', 'in_review', 'resolved', 'rejected'];
/** The queue's status filter: one status, or "Đã đóng" (resolved and rejected together, statusGroup=closed). */
export type SupportQueueStatus = SupportCaseStatus | 'closed';
export const SUPPORT_CASE_SCOPE_LABELS: Record<SupportCaseScope, string> = {
  ORDER: 'Gắn đơn hoặc lịch',
  GENERAL: 'Hỗ trợ chung',
  HISTORICAL_APPEAL: 'Khiếu nại sau hủy',
};
export const SUPPORT_QUEUE_SCOPES = ['all', 'actionable', 'mine', 'unassigned', 'overdue'] as const;
const QUEUE_SEARCH_MAX = 100;
const QUEUE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function firstString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/**
 * The queue filters kept in the address bar, cleaned: unknown keys and values are dropped, defaults are left out.
 * Used both to read the queue's own query and to rebuild the way back from a case detail.
 */
export function normalizeSupportQueueQuery(query: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const scope = firstString(query.scope);
  if (scope && scope !== 'all' && (SUPPORT_QUEUE_SCOPES as readonly string[]).includes(scope)) out.scope = scope;
  const stop = firstString(query.stopOrReplace);
  const caseType = firstString(query.caseType);
  if (stop === '1' || stop === 'true') out.stopOrReplace = '1';
  else if (caseType && (SUPPORT_QUEUE_CASE_TYPES as readonly string[]).includes(caseType)) out.caseType = caseType;
  const status = firstString(query.status);
  if (status === 'closed' || (status && (SUPPORT_QUEUE_STATUSES as readonly string[]).includes(status))) out.status = status;
  // `scope` in the address is who holds the case, so the kind of case has its own key.
  const caseScope = firstString(query.caseScope);
  if (caseScope && (SUPPORT_CASE_SCOPES as readonly string[]).includes(caseScope)) out.caseScope = caseScope;
  const category = firstString(query.category);
  if (caseScope === 'GENERAL' && category && (SUPPORT_GENERAL_CATEGORIES as readonly string[]).includes(category)) out.category = category;
  const q = (firstString(query.q) ?? '').trim().slice(0, QUEUE_SEARCH_MAX);
  if (q) out.q = q;
  const page = Number(firstString(query.page));
  if (Number.isInteger(page) && page > 1) out.page = String(page);
  const orderId = (firstString(query.serviceOrderId) ?? '').trim();
  if (QUEUE_ID_PATTERN.test(orderId)) out.serviceOrderId = orderId;
  // V4 W2: the support page's tab (Hội thoại / Hồ sơ) and the inbox's own filters and open row, so going back from
  // a case lands on the same view. Ids and enums only; never message text.
  const tab = firstString(query.tab);
  if (tab === 'inbox' || tab === 'cases') out.tab = tab;
  const iq = (firstString(query.iq) ?? '').trim().slice(0, QUEUE_SEARCH_MAX);
  if (iq) out.iq = iq;
  if (firstString(query.iunread) === '1') out.iunread = '1';
  const assignee = firstString(query.iassignee);
  if (assignee === 'MINE' || assignee === 'UNASSIGNED') out.iassignee = assignee;
  const iside = firstString(query.iside);
  if (iside === 'customer' || iside === 'technician') out.iside = iside;
  const ipage = Number(firstString(query.ipage));
  if (Number.isInteger(ipage) && ipage > 1) out.ipage = String(ipage);
  const icase = (firstString(query.icase) ?? '').trim();
  const ichannel = firstString(query.ichannel);
  if (QUEUE_ID_PATTERN.test(icase) && (ichannel === 'customer' || ichannel === 'technician')) {
    out.icase = icase;
    out.ichannel = ichannel;
  }
  return out;
}

/** Value of `?queue=` carried to a case detail so "Yêu cầu hỗ trợ" goes back to the same filters and page. */
export function encodeSupportQueueQuery(query: Record<string, unknown>): string | undefined {
  const text = new URLSearchParams(normalizeSupportQueueQuery(query)).toString();
  return text || undefined;
}

/** Way back to the queue. Only the fixed queue path is ever used; the carried text only supplies cleaned filters. */
export function supportQueueLocation(raw: unknown): { path: string; query: Record<string, string> } {
  const text = firstString(raw);
  if (!text || text.length > 600) return { path: '/console/support', query: {} };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(text);
  } catch {
    return { path: '/console/support', query: {} };
  }
  return { path: '/console/support', query: normalizeSupportQueueQuery(Object.fromEntries(params.entries())) };
}

/** Same as supportQueueLocation, as a link for components that take a plain path. */
export function supportQueueHref(raw: unknown): string {
  const { path, query } = supportQueueLocation(raw);
  const text = new URLSearchParams(query).toString();
  return text ? `${path}?${text}` : path;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CASE_CODE_PATTERN = /^#?[0-9a-f]{8}$/i;

/**
 * A03: one search box, two server filters. Text that looks like a code goes to `code` (full id, #8-hex case code,
 * or one word with a digit such as an order code); anything else searches reason, description and conclusion.
 */
export function supportQueueSearchParams(text: string): { code?: string; search?: string } {
  const value = text.trim();
  if (!value) return {};
  if (value.length <= 64 && (UUID_PATTERN.test(value) || CASE_CODE_PATTERN.test(value) || (!/\s/.test(value) && /\d/.test(value)))) {
    return { code: value };
  }
  return { search: value };
}

/** D3 approver queue: how long a proposal still waits before it expires, in hours and minutes. */
export function refundTimeLeft(expiresAt: string | null | undefined, now = Date.now()): string {
  const deadline = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(deadline)) return 'Chưa rõ hạn';
  const minutes = Math.floor((deadline - now) / 60_000);
  if (minutes <= 0) return 'Đã hết hạn';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `Còn ${rest} phút`;
  return rest ? `Còn ${hours} giờ ${rest} phút` : `Còn ${hours} giờ`;
}
