import { isHistoricalOrder, type DelayReasonCode, type OverrunReleaseStatus, type ServiceOrderItem, type TechnicianOrderItem } from '../api/orders.api';
import { userFacingError } from './user-facing-error';

/** BE 20/10/2026, PO 31/10/2026: a technician still on another job tells the customer of the next order it will be late; the customer decides. Same rules as mobile. */
const BLOCK_TEXT: Record<string, string> = {
  NOT_ASSIGNED: 'Bạn không còn được giao đơn này.',
  ORDER_NOT_WAITING: 'Đơn này không còn ở trạng thái chờ thực hiện.',
  ALREADY_ARRIVED: 'Bạn đã check-in tại nhà khách nên không thể báo trễ đơn này.',
  NO_CURRENT_JOB: 'Bạn chưa có đơn nào đang làm dở.',
  NOT_STARTING_SOON: 'Đơn này chưa sắp tới giờ hẹn.',
};

export function overrunBlockText(block: string | null | undefined): string {
  return (block && BLOCK_TEXT[block]) || 'Đơn này chưa thể báo trễ.';
}

/** One row stands for every device of the visit. */
export const VISIT_LABEL = 'Lượt sửa nhiều thiết bị';

export const DELAY_REASONS: { code: DelayReasonCode; label: string }[] = [
  { code: 'new_fault_found', label: 'Phát sinh lỗi thêm' },
  { code: 'waiting_parts', label: 'Chờ linh kiện' },
  { code: 'repair_longer', label: 'Sửa lâu hơn dự kiến' },
  { code: 'other', label: 'Lý do khác' },
];
export const DELAY_MINUTES = [30, 60, 90, 120] as const;
export const DELAY_PHOTO_MAX = 3;
export const DELAY_REASON_MIN = 10;
export const DELAY_REASON_MAX = 2000;

export const delayReasonLabel = (code: DelayReasonCode | null | undefined) => DELAY_REASONS.find((r) => r.code === code)?.label ?? 'Lý do khác';

/** Only an active order still waiting for the technician can be reported late. */
export function isReleaseCandidate(job: TechnicianOrderItem): job is ServiceOrderItem {
  return !isHistoricalOrder(job) && ['ACCEPTED', 'EN_ROUTE'].includes(String(job.status).toUpperCase());
}

export interface ReleasableJob {
  job: ServiceOrderItem;
  status: OverrunReleaseStatus;
}

export interface ReleasableResult {
  items: ReleasableJob[];
  /** Orders whose eligibility could not be read; shown honestly instead of as "not eligible". */
  failed: number;
}

export async function loadReleasable(
  jobs: readonly TechnicianOrderItem[],
  getStatus: (orderId: string) => Promise<OverrunReleaseStatus>,
): Promise<ReleasableResult> {
  const candidates = jobs.filter(isReleaseCandidate);
  const settled = await Promise.allSettled(candidates.map((job) => getStatus(job.id)));
  const items: ReleasableJob[] = [];
  let failed = 0;
  settled.forEach((result, index) => {
    if (result.status === 'rejected') failed += 1;
    else if (result.value.eligible) items.push({ job: candidates[index], status: result.value });
  });
  return { items, failed };
}

/**
 * The upcoming work that runs late because of THIS job: Backend ties it to the job, a visit of several devices is one
 * row, and the visit being repaired now is never its own next order. The device already reported stands for its visit,
 * so the customer is asked once.
 */
export function nextJobsFor(items: readonly ReleasableJob[], current: { id: string; visitGroupId?: string | null } | null): ReleasableJob[] {
  if (!current) return [];
  const rows: ReleasableJob[] = [];
  const rowOfVisit = new Map<string, number>();
  for (const item of items) {
    if (item.status.currentOrderId !== current.id) continue;
    const visit = item.job.visitGroupId;
    if (!visit) { rows.push(item); continue; }
    if (visit === current.visitGroupId) continue;
    const at = rowOfVisit.get(visit);
    if (at === undefined) { rowOfVisit.set(visit, rows.length); rows.push(item); }
    else if (item.status.delayNotice && !rows[at].status.delayNotice) rows[at] = item;
  }
  return rows;
}

/** A device of a visit is reported late but never released alone; an older Backend does not send canRelease. */
export const mayRelease = (item: ReleasableJob) => item.status.canRelease ?? !item.job.visitGroupId;

export interface DelayDraft {
  orderId: string | null;
  reasonCode: DelayReasonCode | null;
  reason: string;
  photoCount: number;
  confirmed: boolean;
  minutes: number | null;
}

export type DelayField = 'order' | 'reasonCode' | 'reason' | 'minutes' | 'photos' | 'confirm';

/** What is still missing from a delay report, per field, so each message sits next to its field. Empty when complete. */
export function delayDraftErrors(draft: DelayDraft): Partial<Record<DelayField, string>> {
  const errors: Partial<Record<DelayField, string>> = {};
  const length = draft.reason.trim().length;
  if (!draft.orderId) errors.order = 'Chọn đơn kế tiếp.';
  if (!draft.reasonCode) errors.reasonCode = 'Chọn nhóm lý do.';
  if (length < DELAY_REASON_MIN || length > DELAY_REASON_MAX) errors.reason = `Mô tả từ ${DELAY_REASON_MIN} đến 2.000 ký tự.`;
  if (!(DELAY_MINUTES as readonly number[]).includes(draft.minutes ?? -1)) errors.minutes = 'Chọn số phút trễ dự kiến.';
  if (draft.photoCount < 1) errors.photos = 'Chụp ít nhất 1 ảnh bằng chứng của đơn đang sửa.';
  else if (draft.photoCount > DELAY_PHOTO_MAX) errors.photos = `Tối đa ${DELAY_PHOTO_MAX} ảnh.`;
  if (!draft.confirmed) errors.confirm = 'Hãy xác nhận thông tin là thật.';
  return errors;
}

export function delayReportErrorText(err: unknown): string {
  const block = (err as { response?: { data?: { error?: { details?: { block?: string } } } } })
    ?.response?.data?.error?.details?.block;
  return block ? overrunBlockText(block) : userFacingError(err, 'Chưa gửi được báo trễ. Vui lòng thử lại.');
}
