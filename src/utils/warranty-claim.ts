import { formatCurrencyVND, formatDateTimeVN, formatDateVN } from './formatters';

export type WarrantyClaimStatus =
  | 'submitted'
  | 'accepted'
  | 'inspected'
  | 'in_progress'
  | 'awaiting_customer'
  | 'disputed'
  | 'resolved'
  | 'rejected';

export type ClaimTone = 'info' | 'warning' | 'repair' | 'success' | 'neutral';

/** One label/tone per claim status, shared by every screen that shows a claim. */
export const warrantyClaimStatusMeta: Record<WarrantyClaimStatus, { label: string; tone: ClaimTone }> = {
  submitted: { label: 'Đã gửi yêu cầu', tone: 'info' },
  accepted: { label: 'Kỹ thuật viên đã nhận', tone: 'info' },
  // Same label for everyone: the customer never sees the raw result before the manager approves it.
  inspected: { label: 'Chờ quản lý dịch vụ duyệt', tone: 'warning' },
  in_progress: { label: 'Đang bảo hành', tone: 'repair' },
  awaiting_customer: { label: 'Chờ khách hàng phản hồi', tone: 'warning' },
  disputed: { label: 'Đang xem xét phản đối', tone: 'info' },
  resolved: { label: 'Đã hoàn tất bảo hành', tone: 'success' },
  rejected: { label: 'Không được bảo hành', tone: 'neutral' },
};

export const warrantyClaimToneClasses: Record<ClaimTone, string> = {
  info: 'bg-info-50 text-info-600',
  warning: 'bg-warning-50 text-warning-600',
  repair: 'bg-brand-50 text-brand-700',
  success: 'bg-success-50 text-success-600',
  neutral: 'bg-ink-100 text-ink-600',
};

const claimTonePillMap: Record<ClaimTone, string> = {
  info: 'PENDING_CONFIRMATION',
  warning: 'PENDING_APPROVAL',
  repair: 'UNDER_REPAIR',
  success: 'COMPLETED',
  neutral: 'CANCELLED',
};

/** Map claim display tone to FhStatusPill status key so pills stay consistent across detail screens. */
export function claimToneToPillStatus(tone: ClaimTone): string {
  return claimTonePillMap[tone];
}

/** The claims a technician still has to act on: the "Cần xử lý" tab, the menu badge and the phone shortcut agree on it. */
export const TECHNICIAN_TODO_STATUSES: readonly WarrantyClaimStatus[] = ['submitted', 'accepted', 'in_progress'];

/** The technician's warranty list, opened on what needs doing when there is something to do. */
export function technicianWarrantyPath(todoCount: number): string {
  return todoCount > 0 ? '/tech/warranty?tab=todo' : '/tech/warranty';
}

const CLOSED_STATUSES: WarrantyClaimStatus[] = ['resolved', 'rejected'];

export function isKnownClaimStatus(value: string): value is WarrantyClaimStatus {
  return value in warrantyClaimStatusMeta;
}

export function isOpenClaim(status: string): boolean {
  return isKnownClaimStatus(status) && !CLOSED_STATUSES.includes(status);
}

export function claimStatusMeta(status: string): { label: string; tone: ClaimTone } {
  return isKnownClaimStatus(status)
    ? warrantyClaimStatusMeta[status]
    : { label: 'Trạng thái chưa xác định', tone: 'neutral' };
}

/** One label per claim: once the customer agreed, "waiting for the customer" would contradict the facts. */
export function claimDisplayMeta(claim: {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
}): { label: string; tone: ClaimTone } {
  if (claim.status === 'awaiting_customer' && claim.customerResponse === 'agreed') {
    return { label: 'Đã đồng ý, chờ quản lý dịch vụ đóng', tone: 'info' };
  }
  return claimStatusMeta(claim.status);
}

/**
 * The same states told from the technician's side: what the customer sees as "sent" is, for the
 * technician, a claim waiting for them to take it.
 */
const technicianLabels: Partial<Record<WarrantyClaimStatus, { label: string; tone: ClaimTone }>> = {
  submitted: { label: 'Chờ bạn nhận', tone: 'warning' },
  accepted: { label: 'Bạn đã nhận', tone: 'info' },
  inspected: { label: 'Chờ quản lý dịch vụ duyệt', tone: 'warning' },
  awaiting_customer: { label: 'Chờ khách phản hồi', tone: 'warning' },
};

export function technicianClaimDisplayMeta(claim: {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
}): { label: string; tone: ClaimTone } {
  // An agreed claim keeps its own label: it waits for the manager, not for the customer.
  if (claim.status === 'awaiting_customer' && claim.customerResponse === 'agreed') return claimDisplayMeta(claim);
  return (isKnownClaimStatus(claim.status) && technicianLabels[claim.status]) || claimDisplayMeta(claim);
}

/**
 * Why a claim waits for a service manager, as the server decides it (first matching rule). The queue
 * view, the count on its card, the badge and the action button all use this one server rule.
 */
export type WarrantyNeedsActionReason =
  | 'disputed'
  | 'inspected'
  | 'no_show'
  | 'no_response'
  | 'declined'
  | 'unfixable'
  | 'no_technician'
  | 'technician_locked'
  | 'customer_agreed';

const NEEDS_ACTION_REASONS: readonly WarrantyNeedsActionReason[] = [
  'disputed', 'inspected', 'no_show', 'no_response', 'declined', 'unfixable', 'no_technician', 'technician_locked', 'customer_agreed',
];

export function isNeedsActionReason(value: unknown): value is WarrantyNeedsActionReason {
  return typeof value === 'string' && (NEEDS_ACTION_REASONS as readonly string[]).includes(value);
}

/** The technician's own reason for refusing, in a few words (the system flags no_response / no_show are not refusals). */
export const refusalReasonShortLabels: Record<string, string> = {
  busy: 'bận',
  sick: 'ốm',
  on_leave: 'nghỉ phép',
  out_of_area: 'ngoài khu vực',
  other: 'lý do khác',
};

/** What the manager is asked to do, by reason: the first words of the wait chip. */
export const needsActionWaitLabels: Record<WarrantyNeedsActionReason, string> = {
  disputed: 'Chờ xem xét phản đối',
  inspected: 'Chờ duyệt kết luận',
  no_show: 'Chờ xét thợ không đến',
  no_response: 'Chờ xét thợ không phản hồi',
  declined: 'Chờ xét thợ từ chối',
  unfixable: 'Chờ giao thợ khác',
  no_technician: 'Chờ giao kỹ thuật viên',
  technician_locked: 'Chờ giao lại kỹ thuật viên',
  customer_agreed: 'Chờ đóng yêu cầu',
};

type ManagerClaimLike = {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
  technician?: unknown;
  declineReview?: 'pending' | 'valid' | 'invalid' | null;
  declineReasonCode?: string | null;
  noShowFlaggedAt?: string | null;
  outcomeCode?: 'fixed' | 'unfixed' | 'rejected' | null;
  /** Absent on an older server; null when the server says nothing waits for a manager. */
  needsActionReason?: WarrantyNeedsActionReason | string | null;
  visit?: { status?: string | null } | null;
  visitCheckedInAt?: string | null;
};

/**
 * The reason a claim waits for a manager. A server that sends `needsActionReason` decides it; an older
 * one does not, so a pending decline review is read from its reason code: a technician's refusal
 * (busy, on leave...) is never told as "no response" (SM UAT L05).
 */
export function managerNeedsActionReason(claim: ManagerClaimLike): WarrantyNeedsActionReason | null {
  if (claim.needsActionReason !== undefined) return isNeedsActionReason(claim.needsActionReason) ? claim.needsActionReason : null;
  if (claim.declineReview !== 'pending') return null;
  if (claim.declineReasonCode === 'no_show' || (!claim.declineReasonCode && claim.noShowFlaggedAt)) return 'no_show';
  if (claim.declineReasonCode === 'no_response') return 'no_response';
  return 'declined';
}

function refusalLabel(code: string | null | undefined): string {
  const reason = code ? refusalReasonShortLabels[code] : undefined;
  return reason ? `Chờ xét thợ từ chối (${reason})` : 'Chờ xét thợ từ chối';
}

/** What a pending decline review judges: the technician's own refusal, a missed response or a no-show. */
export type DeclineReviewKind = 'declined' | 'no_response' | 'no_show';

/**
 * The same reason source as the queue: the server's `needsActionReason` when it names a decline review,
 * else the claim's own reason code. Only `no_response` is "không phản hồi"; busy, on leave, out of area...
 * are the technician refusing (SM UAT L05).
 */
export function declineReviewKind(claim: ManagerClaimLike): DeclineReviewKind {
  const reason = managerNeedsActionReason(claim);
  if (reason === 'declined' || reason === 'no_response' || reason === 'no_show') return reason;
  const code = claim.declineReasonCode;
  if (code === 'no_show' || (!code && claim.noShowFlaggedAt)) return 'no_show';
  if (code === 'no_response') return 'no_response';
  return 'declined';
}

/** What the system recorded when the technician did not refuse: no answer in time, or no arrival confirmed in time. */
export const systemFlagLabels: Record<string, string> = {
  no_response: 'Kỹ thuật viên không phản hồi yêu cầu đúng hạn',
  no_show: 'Kỹ thuật viên đã nhận nhưng chưa xác nhận đã đến đúng hạn',
};

/** The words every screen uses for one pending decline review: the button, the modal title and the banner. */
export function declineReviewCopy(claim: ManagerClaimLike): { kind: DeclineReviewKind; button: string; title: string; banner: string } {
  const kind = declineReviewKind(claim);
  if (kind === 'no_show') {
    return { kind, button: 'Xét không đến', title: 'Xét việc không đến kiểm tra', banner: 'Quản lý dịch vụ cần xét kỹ thuật viên không đến' };
  }
  if (kind === 'no_response') {
    return { kind, button: 'Xét không phản hồi', title: 'Xét việc không phản hồi', banner: 'Quản lý dịch vụ cần xét kỹ thuật viên không phản hồi' };
  }
  const reason = claim.declineReasonCode ? refusalReasonShortLabels[claim.declineReasonCode] : undefined;
  const suffix = reason ? ` (${reason})` : '';
  return {
    kind,
    button: 'Xét thợ từ chối',
    title: `Xét việc thợ từ chối${suffix}`,
    banner: `Quản lý dịch vụ cần xét kỹ thuật viên từ chối${suffix}`,
  };
}

/**
 * One label for the service manager: what the claim is waiting for, which is also what they can do
 * about it. "Sent" is the customer's word; for a manager it is waiting for a technician.
 */
export function managerClaimDisplayMeta(claim: ManagerClaimLike): { label: string; tone: ClaimTone } {
  // A closed claim says how it ended, whatever was pending before.
  if (CLOSED_STATUSES.includes(claim.status as WarrantyClaimStatus)) {
    return claim.outcomeCode === 'unfixed' ? { label: 'Không khắc phục được, đã hoàn tiền', tone: 'neutral' } : claimDisplayMeta(claim);
  }
  const reason = managerNeedsActionReason(claim);
  switch (reason) {
    case 'declined': return { label: refusalLabel(claim.declineReasonCode), tone: 'warning' };
    case 'no_response': return { label: 'Chờ xét thợ không phản hồi', tone: 'warning' };
    case 'no_show': return { label: 'Chờ xét thợ không đến', tone: 'warning' };
    case 'customer_agreed': return { label: 'Khách đồng ý – chờ đóng', tone: 'warning' };
    case 'disputed': return { label: 'Khách phản đối – chờ xem xét', tone: 'warning' };
    case 'inspected': return { label: 'Chờ duyệt kết luận', tone: 'warning' };
    case 'unfixable': return { label: 'Thợ báo không sửa được – chờ giao thợ khác', tone: 'warning' };
    case 'no_technician': return { label: 'Chưa có kỹ thuật viên – chờ giao', tone: 'warning' };
    case 'technician_locked': return { label: 'Kỹ thuật viên bị khóa – chờ giao lại', tone: 'warning' };
    default: break;
  }
  if (claim.outcomeCode === 'unfixed') return { label: 'Không khắc phục được, đã hoàn tiền', tone: 'neutral' };
  // The server sent its rule and nothing waits for a manager: say where the claim is, never "chờ đóng".
  const serverDecided = claim.needsActionReason !== undefined;
  switch (claim.status) {
    case 'submitted': return claim.technician ? { label: 'Chờ kỹ thuật viên nhận', tone: 'info' } : { label: 'Kỹ thuật viên không còn hoạt động', tone: 'warning' };
    case 'accepted': {
      const checkedIn = claim.visit ? claim.visit.status === 'checked_in' : !!claim.visitCheckedInAt;
      return checkedIn ? { label: 'Đã đến nơi – đang kiểm tra', tone: 'info' } : { label: 'Kỹ thuật viên đã nhận', tone: 'info' };
    }
    case 'inspected': return { label: 'Chờ duyệt kết luận', tone: 'warning' };
    case 'awaiting_customer':
      if (claim.customerResponse === 'agreed') return serverDecided ? { label: 'Khách đã đồng ý', tone: 'info' } : { label: 'Khách đồng ý, chờ đóng', tone: 'info' };
      return { label: 'Chờ khách phản hồi', tone: 'warning' };
    case 'disputed': return { label: 'Khách phản đối, chờ xem xét', tone: 'warning' };
    default: return claimDisplayMeta(claim);
  }
}

/** "3 giờ", "2 ngày", "dưới 1 giờ": how long since a moment; '' when the moment is unknown. */
export function waitDurationLabel(since: string | null | undefined, now = Date.now()): string {
  const at = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(at)) return '';
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000));
  if (hours < 1) return 'dưới 1 giờ';
  return hours < 48 ? `${hours} giờ` : `${Math.floor(hours / 24)} ngày`;
}

/**
 * The wait chip of a claim that needs the manager, honest about its start: "Chờ xét thợ không đến · 3 giờ"
 * counts from when that wait began (server `needsActionSince`); an older server gives no such moment, so the
 * chip says it counts from the submission instead ("Gửi cách đây 5 giờ").
 */
export function managerWaitLabel(
  claim: ManagerClaimLike & { needsAction?: boolean; needsActionSince?: string | null; submittedAt?: string | null },
  now = Date.now(),
): string {
  if (!claim.needsAction) return '';
  const reason = managerNeedsActionReason(claim);
  const since = waitDurationLabel(claim.needsActionSince, now);
  // For these two the server has no moment the step began (a lock is not stamped on the claim), so it sends the submission.
  const fromSubmission = reason === 'no_technician' || reason === 'technician_locked';
  if (since) return reason ? `${needsActionWaitLabels[reason]} · ${fromSubmission ? `gửi cách đây ${since}` : since}` : `Chờ quản lý dịch vụ · ${since}`;
  const sinceSubmitted = waitDurationLabel(claim.submittedAt, now);
  return sinceSubmitted ? `Gửi cách đây ${sinceSubmitted}` : '';
}

export type InspectionResult = 'covered_workmanship' | 'covered_part' | 'not_covered';

/** What a technician chooses: covered or not. A covered conclusion is sent as `covered_part` when only parts were ticked as faulty, as on the app. */
export type SelectableInspectionResult = Exclude<InspectionResult, 'covered_part'>;

export const inspectionResultLabels: Record<InspectionResult, string> = {
  covered_workmanship: 'Được bảo hành: lỗi do công sửa chữa',
  covered_part: 'Được xử lý miễn phí: lỗi do linh kiện',
  not_covered: 'Không được bảo hành',
};

export const selectableInspectionLabels: Record<SelectableInspectionResult, string> = {
  covered_workmanship: inspectionResultLabels.covered_workmanship,
  not_covered: inspectionResultLabels.not_covered,
};

/** Shown to the technician after the conclusion is sent. BUG DETECTOR 157: a covered fault in time goes straight to re-service, without a manager. */
export function proposeNotice(claim: { status: string; visit?: { faultyPartIds?: string[] | null } | null }): string {
  if (claim.status !== 'in_progress') return 'Đã gửi kết luận. Quản lý dịch vụ sẽ duyệt trước khi thông báo cho khách hàng.';
  return claim.visit?.faultyPartIds?.length
    ? 'Đã ghi nhận kết luận được bảo hành. Bạn thay linh kiện và ghi hồ sơ linh kiện mới trước khi báo hoàn tất, yêu cầu này không cần quản lý dịch vụ duyệt.'
    : 'Đã ghi nhận lỗi do tay nghề. Bạn tiến hành sửa lại cho khách, yêu cầu này không cần quản lý dịch vụ duyệt.';
}

export type NotCoveredReason =
  | 'customer_misuse'
  | 'normal_wear'
  | 'other_component'
  | 'not_workmanship_related'
  | 'expired'
  | 'cannot_reproduce'
  | 'customer_unavailable'
  | 'third_party_repair'
  | 'force_majeure'
  | 'transport_damage'
  | 'other';

export const notCoveredReasonLabels: Record<NotCoveredReason, string> = {
  customer_misuse: 'Khách sử dụng sai cách',
  normal_wear: 'Hao mòn thông thường',
  other_component: 'Lỗi ở bộ phận khác, không phải linh kiện đã thay',
  not_workmanship_related: 'Không liên quan phần việc đã làm',
  expired: 'Đã hết hạn bảo hành',
  cannot_reproduce: 'Không tái hiện được lỗi',
  customer_unavailable: 'Khách vắng mặt hoặc không cho kiểm tra',
  third_party_repair: 'Người khác đã sửa hoặc vệ sinh sau đó',
  force_majeure: 'Thiên tai, cháy nổ, sét đánh',
  transport_damage: 'Hỏng khi vận chuyển',
  other: 'Lý do khác',
};

export type DeclineReason = 'busy' | 'sick' | 'on_leave' | 'out_of_area' | 'other';

export const declineReasonLabels: Record<DeclineReason, string> = {
  busy: 'Đang bận (quản lý dịch vụ xác nhận)',
  sick: 'Bị ốm (quản lý dịch vụ xác nhận)',
  on_leave: 'Đang nghỉ (hệ thống kiểm tra)',
  out_of_area: 'Ngoài khu vực nhận việc (hệ thống kiểm tra)',
  other: 'Lý do khác (quản lý dịch vụ xác nhận)',
};

export const invoiceLineTypeLabels: Record<string, string> = { labor: 'Tiền công', parts_equipment: 'Linh kiện, vật tư' };
export const paymentStatusLabels: Record<string, string> = { paid: 'Đã thanh toán', unpaid: 'Chưa thanh toán', refunded: 'Đã hoàn tiền' };
export const coverageStatusLabels: Record<string, string> = { active: 'Còn hạn', expired: 'Hết hạn', voided: 'Đã huỷ', pending: 'Chưa bắt đầu' };
export const visitStatusLabels: Record<string, string> = {
  scheduled: 'Đã hẹn', checked_in: 'Đã có mặt', inspected: 'Đã gửi kết luận', completed: 'Đã sửa xong', cancelled: 'Đã huỷ',
};

/**
 * A reason still to be judged of a technician who no longer holds the claim (A-NEW-03). The verdict only concerns that person and
 * the money advanced, so it stands beside the claim's own next step and is allowed after the claim closed. Null for the current
 * technician's own reason: while the claim is open it is the next step itself, once closed the server refuses to judge it.
 */
export function carriedDecline(claim: {
  technician?: { id: string } | null;
  declineReview?: string | null;
  handoverCount?: number | null;
  detail?: { declined?: { by: { id: string; fullName: string } | null } | null } | null;
}): { name: string } | null {
  const by = claim.detail?.declined?.by ?? null;
  if (claim.declineReview !== 'pending' || !by || !(claim.handoverCount ?? 0)) return null;
  return by.id !== claim.technician?.id ? { name: by.fullName } : null;
}

/** A decline or missed response a manager judges before it costs the technician reputation. */
export type DeclineReview = 'pending' | 'valid' | 'invalid';

export const declineReviewLabels: Record<DeclineReview, string> = {
  pending: 'Chờ quản lý dịch vụ xét',
  valid: 'Đã xét: hợp lệ',
  invalid: 'Đã xét: không hợp lệ',
};

export type ClaimOutcome = 'fixed' | 'unfixed' | 'rejected';

export const claimOutcomeLabels: Record<ClaimOutcome, string> = {
  fixed: 'Đã khắc phục',
  unfixed: 'Không khắc phục được, đã hoàn tiền',
  rejected: 'Không được bảo hành',
};

/** The inspection result in the customer's words (the labels above are the technician's and the manager's). */
export const customerInspectionLabels: Record<InspectionResult, string> = {
  covered_workmanship: 'Được bảo hành miễn phí: lỗi do công sửa chữa',
  covered_part: 'Được xử lý miễn phí: lỗi do linh kiện',
  not_covered: 'Không thuộc phạm vi bảo hành',
};

/** One warranty line's standing today: "Còn bảo hành đến 07/03/2027 (còn 90 ngày)", "Đã hết hạn", "Đã hủy bảo hành". */
export function coverageStanding(coverage: { status?: string | null; expiresAt: string }, now = Date.now()): { label: string; active: boolean } {
  const status = String(coverage.status ?? '').toLowerCase();
  if (status === 'voided') return { label: 'Đã hủy bảo hành', active: false };
  const until = Date.parse(coverage.expiresAt);
  if (status === 'expired' || !Number.isFinite(until) || until <= now) return { label: `Đã hết hạn (${formatDateVN(coverage.expiresAt)})`, active: false };
  const left = Math.max(1, Math.ceil((until - now) / 86_400_000));
  return { label: `Còn bảo hành đến ${formatDateVN(coverage.expiresAt)} (còn ${left} ngày)`, active: true };
}

export type NextStep = { title: string; text: string; tone: ClaimTone; urgent: boolean; done?: boolean };

/** What the customer should expect or do next, in one place for the card and the order summary. */
export function customerNextStep(claim: {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
  awaitingPrompt?: 'conclusion' | 'completion' | null;
  inspectionScheduledAt?: string | null;
  visitCheckedInAt?: string | null;
  outcomeCode?: ClaimOutcome | null;
  refundAmount?: number | null;
  customerSlotRequired?: boolean;
}): NextStep {
  const step = (title: string, text: string, tone: ClaimTone, urgent = false): NextStep => ({ title, text, tone, urgent });
  if (claim.customerSlotRequired && ['submitted', 'accepted'].includes(claim.status)) {
    return step('Hãy chọn buổi hẹn mới', 'Buổi hẹn trước không còn phù hợp. Bạn chọn buổi mới trong ứng dụng FixHome theo lịch của kỹ thuật viên phụ trách; yêu cầu tự đóng nếu quá hạn.', 'warning', true);
  }
  switch (claim.status) {
    case 'submitted':
      return step('Chờ kỹ thuật viên nhận', 'Kỹ thuật viên sẽ nhận yêu cầu và hẹn lịch kiểm tra với bạn.', 'info');
    case 'accepted':
      if (claim.visitCheckedInAt) return step('Kỹ thuật viên đã đến nơi', 'Kỹ thuật viên đang kiểm tra. Bạn sẽ nhận kết luận ngay khi kiểm tra xong.', 'info');
      return step(
        'Chờ kỹ thuật viên đến kiểm tra',
        claim.inspectionScheduledAt ? `Lịch kiểm tra: ${formatDateTimeVN(claim.inspectionScheduledAt)}.` : 'Kỹ thuật viên sẽ liên hệ để hẹn lịch.',
        'info',
      );
    case 'inspected':
      return step('Chờ quản lý dịch vụ duyệt kết luận', 'Bạn sẽ được báo khi có kết luận.', 'warning');
    case 'in_progress':
      return step('Kỹ thuật viên đang bảo hành', 'Bạn sẽ được hỏi xác nhận khi kỹ thuật viên báo xong.', 'repair');
    case 'awaiting_customer':
      if (claim.customerResponse === 'agreed') return step('Chờ quản lý dịch vụ đóng yêu cầu', 'Bạn đã xác nhận, không cần làm thêm.', 'info');
      return claim.awaitingPrompt === 'completion'
        ? step('Cần bạn xác nhận lỗi đã khắc phục chưa', 'Kỹ thuật viên báo đã xử lý xong. Hãy kiểm tra và phản hồi.', 'warning', true)
        : step('Cần bạn phản hồi kết luận', 'Hãy xem kết luận kiểm tra bên dưới rồi đồng ý hoặc phản đối.', 'warning', true);
    case 'disputed':
      return step('Đang xem xét phản đối của bạn', 'Quản lý dịch vụ sẽ liên hệ khi có hướng xử lý.', 'info');
    // A closed claim says how it ended, once: this banner is the result (there is no second "outcome" line).
    case 'resolved':
      return claim.outcomeCode === 'unfixed'
        ? { ...step('Chưa khắc phục được', claim.refundAmount ? `Đã hoàn ${formatCurrencyVND(claim.refundAmount)} vào ví FixHome của bạn.` : 'Quản lý dịch vụ đã hoàn tiền cho bạn.', 'warning'), done: true }
        : { ...step('Đã khắc phục xong', 'Yêu cầu bảo hành đã hoàn tất.', 'success'), done: true };
    case 'rejected':
      return { ...step('Không thuộc phạm vi bảo hành', 'Yêu cầu đã được đóng, xem lý do ở phần kết luận bên dưới.', 'neutral'), done: true };
    default:
      return step('Trạng thái chưa xác định', '', 'neutral');
  }
}

/** What the technician should do next, or who the claim is waiting for. */
export function technicianNextStep(claim: {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
  visit?: { scheduledAt?: string | null; status?: string } | null;
}): NextStep {
  const step = (title: string, text: string, tone: ClaimTone, urgent = false): NextStep => ({ title, text, tone, urgent });
  switch (claim.status) {
    case 'submitted':
      return step('Nhận yêu cầu và hẹn lịch kiểm tra', 'Khách đang chờ bạn nhận.', 'warning', true);
    case 'accepted': {
      const when = claim.visit?.scheduledAt ? formatDateTimeVN(claim.visit.scheduledAt) : '';
      return claim.visit?.status === 'checked_in'
        ? step('Gửi kết luận kiểm tra', 'Bạn đã có mặt. Ghi kết quả kiểm tra để quản lý dịch vụ duyệt.', 'info', true)
        : step('Đến kiểm tra đúng lịch', when ? `Lịch kiểm tra: ${when}.` : 'Chưa có lịch kiểm tra.', 'info', true);
    }
    case 'in_progress':
      return step('Báo đã bảo hành xong', 'Sửa lại cho khách rồi báo để khách xác nhận.', 'repair', true);
    case 'inspected':
      return step('Chờ quản lý dịch vụ duyệt', 'Bạn chưa cần làm gì.', 'neutral');
    case 'awaiting_customer':
      return claim.customerResponse === 'agreed'
        ? step('Chờ quản lý dịch vụ đóng', 'Khách đã đồng ý.', 'neutral')
        : step('Chờ khách phản hồi', 'Bạn chưa cần làm gì.', 'neutral');
    case 'disputed':
      return step('Khách phản đối, chờ quản lý xem xét', 'Bạn chưa cần làm gì.', 'neutral');
    case 'resolved':
    case 'rejected':
      return { ...step(technicianClaimDisplayMeta(claim).label, '', 'neutral'), done: true };
    default:
      return step(technicianClaimDisplayMeta(claim).label, '', 'neutral');
  }
}
