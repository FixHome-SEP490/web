import { isOrderWorkStopped } from './order-work-stopped';
import { isQuotationUnderReview } from './quotation-decision';

export interface CustomerOrderDisplayStatus {
  status: string;
  label: string;
}

export interface CustomerOrderDisplayInput {
  status?: string | null;
  workStopped?: boolean | null;
  operationalDisposition?: string | null;
  technician?: { id?: string | null } | null;
  arrivalVerified?: boolean | null;
  quotation?: { status?: string | null; dispute?: unknown } | null;
  completionRequestedAt?: string | null;
  customerConfirmed?: boolean | null;
  paymentStatus?: string | null;
}

const normalizeUpper = (value?: string | null): string => String(value ?? '').trim().toUpperCase();

/**
 * Derives the customer-facing display status and Vietnamese label from Backend
 * ServiceOrder fields without mutating or inventing Backend business states.
 */
export function getCustomerOrderDisplayStatus(
  order?: CustomerOrderDisplayInput | null,
): CustomerOrderDisplayStatus {
  if (!order) {
    return { status: 'UNKNOWN', label: 'Trạng thái chưa xác định' };
  }

  // 1. Stopped onsite work keeps historical status on Backend; surface it first.
  if (isOrderWorkStopped({
    workStopped: order.workStopped ?? undefined,
    operationalDisposition: order.operationalDisposition ?? undefined,
  })) {
    return { status: 'CANCELLED', label: 'Đã dừng công việc' };
  }

  const rawStatus = normalizeUpper(order.status);

  // 2. Terminal Backend statuses must never be overridden.
  if (rawStatus === 'COMPLETED') {
    return { status: 'COMPLETED', label: 'Hoàn thành' };
  }
  if (rawStatus === 'CANCELLED') {
    return { status: 'CANCELLED', label: 'Đã hủy' };
  }

  // Preserve awaiting-replacement state when technician stepped off before arriving.
  if ((rawStatus === 'ACCEPTED' || rawStatus === 'EN_ROUTE') && !order.technician) {
    return { status: 'PENDING', label: 'Đang tìm thợ thay thế' };
  }

  const quotationStatus = normalizeUpper(order.quotation?.status);
  const paymentStatus = normalizeUpper(order.paymentStatus);

  if (rawStatus === 'UNDER_REPAIR' || rawStatus === 'IN_PROGRESS') {
    if (order.completionRequestedAt) {
      // 3. Awaiting customer acceptance.
      if (!order.customerConfirmed) {
        return { status: 'PENDING_CONFIRMATION', label: 'Chờ nghiệm thu' };
      }
      // 4. Customer confirmed acceptance, awaiting payment.
      if (paymentStatus !== 'PAID') {
        return { status: 'PENDING_APPROVAL', label: 'Chờ thanh toán' };
      }
      // 4b. Customer confirmed and paid, waiting for Backend finalization to COMPLETED.
      return { status: 'PROCESSING', label: 'Đang hoàn tất' };
    }
    // 8. Actively under repair.
    return { status: 'UNDER_REPAIR', label: 'Đang sửa chữa' };
  }

  if (rawStatus === 'EN_ROUTE') {
    // 5. Latest quotation is actively SENT and waiting for customer decision.
    if (quotationStatus === 'SENT') {
      return { status: 'PENDING_APPROVAL', label: isQuotationUnderReview(order.quotation) ? 'Báo giá đang được xem xét' : 'Chờ duyệt báo giá' };
    }
    // 6. Technician arrived and verified check-in, no active SENT quotation.
    if (order.arrivalVerified) {
      return { status: 'EN_ROUTE', label: 'Đã đến nơi' };
    }
    // 7. En route to customer.
    return { status: 'EN_ROUTE', label: 'Đang di chuyển' };
  }

  // 9. Remaining known and unknown statuses.
  if (rawStatus === 'ACCEPTED') {
    return { status: 'ACCEPTED', label: 'Đã nhận đơn' };
  }

  return { status: rawStatus || 'UNKNOWN', label: 'Trạng thái chưa xác định' };
}
