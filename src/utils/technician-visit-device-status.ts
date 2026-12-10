import type { ServiceOrderItem } from '../api/orders.api';
import type { VisitDeviceState } from '../api/visit-groups.api';

export interface TechnicianVisitDeviceStatus {
  label: string;
  tone: 'neutral' | 'attention' | 'progress' | 'success' | 'danger';
  outcome: boolean;
}

type JobStatusSource = Pick<ServiceOrderItem, 'status' | 'quotation'> & Partial<Pick<ServiceOrderItem, 'arrivalVerified'>>;

const OUTCOME_LABELS: Record<Exclude<VisitDeviceState, 'open'>, Pick<TechnicianVisitDeviceStatus, 'label' | 'tone'>> = {
  succeeded: { label: 'Đã sửa xong', tone: 'success' },
  failed: { label: 'Không sửa được', tone: 'danger' },
  quote_declined: { label: 'Khách không duyệt báo giá', tone: 'attention' },
  cancelled: { label: 'Đã huỷ', tone: 'neutral' },
  interrupted: { label: 'Đã dừng sửa', tone: 'attention' },
};

/** Projects only states confirmed by this ServiceOrder's authorized detail reads. */
export function projectTechnicianVisitDeviceStatus(
  visitState: VisitDeviceState,
  job: JobStatusSource | null | undefined,
): TechnicianVisitDeviceStatus {
  if (visitState !== 'open') {
    return { ...OUTCOME_LABELS[visitState], outcome: true };
  }

  let label = 'Chưa cập nhật';
  let tone: TechnicianVisitDeviceStatus['tone'] = 'neutral';
  if (job && String(job.quotation?.status ?? '').toUpperCase() === 'SENT') {
    label = 'Chờ khách duyệt báo giá';
    tone = 'attention';
  } else if (job) {
    if (['UNDER_REPAIR', 'IN_PROGRESS'].includes(String(job.status).toUpperCase())) {
      label = 'Đang sửa';
      tone = 'progress';
    } else if (job.arrivalVerified && ['ACCEPTED', 'EN_ROUTE'].includes(String(job.status).toUpperCase())) {
      // One check-in covers the visit, this device waits for its own repair (bug 17).
      label = 'Đã đến, chờ sửa';
      tone = 'progress';
    }
  }

  return { label, tone, outcome: false };
}
