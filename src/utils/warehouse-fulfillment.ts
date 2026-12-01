import type { WarehouseAllocation } from '../api/part-requests.api';

export function canAccessWarehouseConsole(role: string | null | undefined): boolean {
  return role === 'ADMIN' || role === 'SERVICE_MANAGER';
}

export function canAdministerWarehouse(role: string | null | undefined): boolean {
  return role === 'ADMIN';
}

export function canTechnicianAcknowledgeWarehousePickup(allocation: WarehouseAllocation | null | undefined): boolean {
  return allocation?.mode === 'warehouse' && allocation.status === 'handed_over';
}

export function canConfirmWarehouseHandover(
  role: string | null | undefined,
  userId: string | null | undefined,
  allocation: WarehouseAllocation | null | undefined,
): boolean {
  return role === 'SERVICE_MANAGER'
    && !!userId
    && allocation?.mode === 'warehouse'
    && allocation.status === 'ready'
    && allocation.responsibleUserId === userId;
}

/** Whether the request can still get a warehouse pickup or receipt code: not once it is closed or for warranty parts. */
export function warehouseQrOpen(status: string | null | undefined, requestType: string | null | undefined): boolean {
  const state = String(status ?? '').toLowerCase();
  return state !== 'cancelled' && state !== 'completed' && String(requestType ?? '').toLowerCase() !== 'warranty';
}

/** Human-readable straight-line ("đường chim bay") route estimate from Backend allocation snapshot. */
export function warehouseDistanceSummary(allocation: WarehouseAllocation | null | undefined): string | null {
  if (!allocation || allocation.mode !== 'warehouse') return null;
  const origin = typeof allocation.originToWarehouseKm === 'number' && Number.isFinite(allocation.originToWarehouseKm)
    ? allocation.originToWarehouseKm
    : null;
  const toCustomer = typeof allocation.warehouseToCustomerKm === 'number' && Number.isFinite(allocation.warehouseToCustomerKm)
    ? allocation.warehouseToCustomerKm
    : null;
  const total = typeof allocation.totalEstimatedKm === 'number' && Number.isFinite(allocation.totalEstimatedKm)
    ? allocation.totalEstimatedKm
    : null;

  switch (allocation.selectionMode) {
    case 'customer_round_trip':
      if (toCustomer !== null && total !== null) {
        return `Đang ở nhà khách · Nhà khách ↔ Kho ~${toCustomer.toFixed(1)} km · Tổng khứ hồi ~${total.toFixed(1)} km (ước tính đường chim bay; chưa xác minh đường đi/ETA)`;
      }
      break;
    case 'tech_gps_plus_customer':
      if (origin !== null && toCustomer !== null && total !== null) {
        return `Thợ → Kho ~${origin.toFixed(1)} km · Kho → Khách ~${toCustomer.toFixed(1)} km · Tổng ~${total.toFixed(1)} km (ước tính đường chim bay; chưa xác minh đường đi/ETA)`;
      }
      if (origin !== null) {
        return `Thợ → Kho ~${origin.toFixed(1)} km (ước tính đường chim bay; chưa xác minh đường đi/ETA)`;
      }
      break;
    case 'customer_only':
      if (toCustomer !== null) {
        return `Thiếu GPS thợ · Kho → Khách ~${toCustomer.toFixed(1)} km (ước tính đường chim bay; chưa xác minh đường đi/ETA)`;
      }
      break;
    case 'stable_fallback':
      return allocation.warehouseId
        ? 'Chưa có tọa độ đầy đủ để tính khoảng cách đường chim bay; đã chọn kho đủ hàng phù hợp.'
        : null;
    default:
      break;
  }

  if (allocation.distanceReference === 'booking_snapshot' && typeof allocation.estimatedStraightLineKm === 'number') {
    return `Khoảng cách đường thẳng ước tính từ vị trí đặt lịch: ~${allocation.estimatedStraightLineKm.toFixed(1)} km; chưa xác minh đường đi/ETA`;
  }
  if (typeof allocation.estimatedStraightLineKm === 'number') {
    return `Khoảng cách ước tính đường chim bay: ~${allocation.estimatedStraightLineKm.toFixed(1)} km (chưa xác minh đường đi/ETA)`;
  }
  return null;
}

export function warehouseQrAction(status: WarehouseAllocation['status']): 'prepare' | 'reissue' | null {
  if (status === 'reserved' || status === 'ready') return 'prepare';
  if (status === 'handed_over') return 'reissue';
  return null;
}

export function warehouseReturnAccepted(mode: string | null | undefined, managerAcceptedQty: number): boolean {
  return mode === 'warehouse' && Number.isInteger(managerAcceptedQty) && managerAcceptedQty > 0;
}

/** Which on-screen slot a token from the warehouse-qr endpoint belongs to: after handover it is the technician's receipt code, never a pickup code. */
export function warehouseIssuedTokenSlot(status: WarehouseAllocation['status'] | null | undefined): 'pickup' | 'receipt' {
  return status === 'handed_over' ? 'receipt' : 'pickup';
}
