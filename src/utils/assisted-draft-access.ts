// "Soạn đơn hộ khách": where the button shows and why it cannot be used now. One rule for the case page and the
// support inbox; the server checks all of it again on every read and command.
import type { SupportCaseDetail } from '../api/support-cases.api';

/** The server asks for all four; the names are what an Admin looks for when granting them. */
export const DRAFT_PERMISSIONS = [
  ['booking:draft_assist', 'Soạn đơn hộ khách'],
  ['booking:read_all', 'Xem yêu cầu đặt lịch'],
  ['support:read_all', 'Xem yêu cầu hỗ trợ'],
  ['support:resolve', 'Xử lý yêu cầu hỗ trợ'],
] as const;

export interface DraftAssistViewer {
  userId: string | null | undefined;
  role: string | null | undefined;
  can: (permission: string) => boolean;
}

export interface DraftAssistAccess {
  /** The case has a customer chat a draft can go to: the button is there, usable or not. */
  visible: boolean;
  /** The form can be opened now. */
  ready: boolean;
  /** Nobody is in charge yet: claiming is the next thing to do. */
  unclaimed: boolean;
  /** Every reason it cannot be used now, in plain words. */
  reasons: string[];
}

const HIDDEN: DraftAssistAccess = { visible: false, ready: false, unclaimed: false, reasons: [] };

export function draftAssistAccess(
  row: Pick<SupportCaseDetail, 'status' | 'scope' | 'caseType' | 'customerId' | 'assignedManagerId'> | null | undefined,
  viewer: DraftAssistViewer,
): DraftAssistAccess {
  if (!row || viewer.role !== 'SERVICE_MANAGER' || !row.customerId
    || row.scope === 'HISTORICAL_APPEAL' || row.caseType === 'technician_delay') return HIDDEN;
  const blocked = (reasons: string[], unclaimed = false): DraftAssistAccess => ({ visible: true, ready: reasons.length === 0, unclaimed, reasons });
  if (row.status !== 'open' && row.status !== 'in_review') return blocked(['Yêu cầu đã đóng nên không soạn đơn được nữa.']);
  const unclaimed = !row.assignedManagerId;
  const reasons: string[] = [];
  if (unclaimed) reasons.push('Chưa có người phụ trách. Bấm "Nhận phụ trách" trước khi soạn đơn.');
  else if (row.assignedManagerId !== viewer.userId) reasons.push('Quản lý khác đang phụ trách. Chỉ người phụ trách soạn được đơn.');
  const missing = DRAFT_PERMISSIONS.filter(([code]) => !viewer.can(code));
  if (missing.length) reasons.push(`Tài khoản của bạn thiếu quyền: ${missing.map(([code, name]) => `${name} (${code})`).join(', ')}. Cần Admin cấp quyền.`);
  return blocked(reasons, unclaimed);
}
