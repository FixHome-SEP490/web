// src/api/notifications.api.ts
import { isHistoricalOrder, ordersApi } from './orders.api';
import { supportCasesApi } from './support-cases.api';
import { orderSupportPath } from '../utils/support-link';
import { conversationNotificationPath, isConversationNotification } from '../utils/conversation-notification-target';
import { warrantyClaimNotificationPath } from '../utils/warranty-notification-target';
import apiClient from './client';
import { readPage } from './paging';

export type NotificationSenderRole = 'TECHNICIAN' | 'SERVICE_MANAGER' | 'ADMIN' | 'SYSTEM';
export type NotificationSeverity = 'error' | 'warning' | 'success' | 'info';

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  referenceId?: string | null;
  referenceType?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationCategoryMeta {
  category: NotificationSenderRole;
  severity: NotificationSeverity;
  label: string;
  eventLabel: string;
  badgeClass: string;
  iconBgClass: string;
  iconColorClass: string;
  iconName: 'wrench' | 'shield' | 'sparkles' | 'bell' | 'dollar' | 'check' | 'x' | 'truck' | 'package' | 'clock' | 'alert';
}

export interface NotificationsListResponse {
  data: NotificationItem[];
  total: number;
}

export interface UnreadCountResponse {
  count: number;
}

/**
 * Icon tone follows the four `.fh-app` semantic tones so urgency reads at a glance:
 * red = error/alert, yellow = needs reader attention, green = success/completed,
 * blue = active update / general information.
 */
function toneOf(severity: NotificationSeverity): Pick<NotificationCategoryMeta, 'iconBgClass' | 'iconColorClass'> {
  switch (severity) {
    case 'error':
      return { iconBgClass: 'bg-danger-50', iconColorClass: 'text-danger-600' };
    case 'warning':
      return { iconBgClass: 'bg-warning-50', iconColorClass: 'text-warning-700' };
    case 'success':
      return { iconBgClass: 'bg-success-50', iconColorClass: 'text-success-600' };
    default:
      return { iconBgClass: 'bg-brand-50', iconColorClass: 'text-brand-600' };
  }
}

const GUARANTEE_NOTICES: Record<string, { label: string; severity: NotificationSeverity; icon: NotificationCategoryMeta['iconName']; manager?: boolean } | undefined> = {
  QUOTE_DISPUTE_OPENED: { label: 'Xem xét báo giá', severity: 'warning', icon: 'shield', manager: true },
  QUOTE_DISPUTE_DECIDED: { label: 'Kết luận báo giá', severity: 'info', icon: 'shield', manager: true },
  GUARANTEE_HELD: { label: 'Giữ khoản đảm bảo', severity: 'info', icon: 'dollar' },
  GUARANTEE_RELEASED: { label: 'Trả khoản đảm bảo', severity: 'success', icon: 'dollar' },
  GUARANTEE_RETAINED: { label: 'Giữ lại khoản đảm bảo', severity: 'warning', icon: 'dollar' },
  GUARANTEE_APPLIED: { label: 'Trừ đảm bảo vào hóa đơn', severity: 'info', icon: 'dollar' },
};

/**
 * Determine the visual sender category, severity and badge styling for a notification
 */
export function getNotificationCategory(item: NotificationItem): NotificationCategoryMeta {
  const t = (item.type || '').toUpperCase();
  const title = (item.title || '').toLowerCase();
  const m = (item.message || '').toLowerCase();

  // Check-in face of a technician held for a service manager, and the manager's answer (PO 20/11/2026).
  if (t === 'CHECKIN_FACE_FLAGGED' || t === 'CHECKIN_FACE_REVIEW_REQUIRED' || t === 'CHECKIN_FACE_REVIEW_OVERDUE') {
    return {
      category: 'SERVICE_MANAGER', severity: 'warning', label: 'Quản lý dịch vụ',
      eventLabel: 'Xác nhận khuôn mặt',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('warning'), iconName: 'alert',
    };
  }
  if (t === 'CHECKIN_FACE_APPROVED' || t === 'CHECKIN_FACE_REJECTED') {
    const approved = t === 'CHECKIN_FACE_APPROVED';
    return {
      category: 'SERVICE_MANAGER', severity: approved ? 'success' : 'error', label: 'Quản lý dịch vụ',
      eventLabel: approved ? 'Đã xác nhận khuôn mặt' : 'Chụp lại khuôn mặt',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf(approved ? 'success' : 'error'), iconName: approved ? 'check' : 'x',
    };
  }
  if (t === 'ORDER_DEPARTURE_WARNING') {
    return {
      category: 'SYSTEM',
      severity: 'error',
      label: 'Thông báo',
      eventLabel: 'Chưa xuất phát',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('error'),
      iconName: 'alert',
    };
  }
  if (t === 'VISIT_DEPARTURE_NEEDS_REVIEW' || t === 'TECHNICIAN_DELAY_NOTICE' || t === 'TECHNICIAN_DELAY_REPORTED') {
    const visit = t === 'VISIT_DEPARTURE_NEEDS_REVIEW';
    return {
      category: visit ? 'SERVICE_MANAGER' : 'TECHNICIAN',
      severity: 'warning',
      label: visit ? 'Quản lý dịch vụ' : 'Kỹ thuật viên',
      eventLabel: visit ? 'Cần kiểm tra lượt sửa' : 'Kỹ thuật viên báo trễ',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('warning'),
      iconName: visit ? 'alert' : 'clock',
    };
  }
  // Travel reminders (same kinds as mobile). Checked by type before any title guess: the check-in reminder's title
  // ("Bạn đã đến nơi?") would otherwise read as "Kỹ thuật viên đã đến".
  if (t === 'TECHNICIAN_NEARBY') {
    return {
      category: 'TECHNICIAN', severity: 'info', label: 'Kỹ thuật viên', eventLabel: 'Kỹ thuật viên sắp đến',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200', ...toneOf('info'), iconName: 'truck',
    };
  }
  if (t === 'CHECKIN_REMINDER') {
    return {
      category: 'SYSTEM', severity: 'warning', label: 'Thông báo', eventLabel: 'Nhắc check-in',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200', ...toneOf('warning'), iconName: 'clock',
    };
  }
  // Every chosen technician declined or let the invitation lapse: the customer
  // has to pick others, so it needs the reader.
  if (t === 'BOOKING_MATCHING_EXHAUSTED') {
    return {
      category: 'SYSTEM',
      severity: 'warning',
      label: 'Thông báo',
      eventLabel: 'Chọn kỹ thuật viên khác',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('warning'),
      iconName: 'clock',
    };
  }

  // Quote review and booking guarantee: by type, before the title guesses below.
  const guaranteeKind = GUARANTEE_NOTICES[t];
  if (guaranteeKind) {
    return {
      category: guaranteeKind.manager ? 'SERVICE_MANAGER' : 'SYSTEM', severity: guaranteeKind.severity,
      label: guaranteeKind.manager ? 'Quản lý dịch vụ' : 'Thông báo', eventLabel: guaranteeKind.label,
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf(guaranteeKind.severity), iconName: guaranteeKind.icon,
    };
  }

  // 1. Admin / System announcements
  if (
    t.includes('ADMIN') ||
    t.includes('SYSTEM') ||
    t.includes('POLICY') ||
    t.includes('PROMOTION') ||
    title.includes('hệ thống') ||
    title.includes('admin') ||
    title.includes('ban quản trị')
  ) {
    return {
      category: 'ADMIN',
      severity: 'info',
      label: 'FixHome',
      eventLabel: 'FixHome',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('info'),
      iconName: 'sparkles',
    };
  }

  // 2. Service Manager (SM) triggers
  if (
    t.includes('SM') ||
    t.includes('MANAGER') ||
    t.includes('SUPPORT') ||
    title.includes('quản lý') ||
    title.includes('điều phối') ||
    title.includes('khiếu nại') ||
    m.includes('quản lý dịch vụ') ||
    m.includes('điều phối viên')
  ) {
    return {
      category: 'SERVICE_MANAGER',
      severity: t.includes('DISPUTE') || t.includes('CANCEL') ? 'error' : 'info',
      label: 'Quản lý dịch vụ',
      eventLabel: 'Quản lý dịch vụ',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf(t.includes('DISPUTE') || t.includes('CANCEL') ? 'error' : 'info'),
      iconName: 'shield',
    };
  }

  // 3. Technician triggers & event specifics
  if (
    t.includes('TECHNICIAN') ||
    t.includes('TECH') ||
    t.includes('QUOTATION') ||
    t.includes('COMPLETION') ||
    t.includes('ADDITIONAL_COST') ||
    title.includes('kỹ thuật viên') ||
    title.includes('thợ') ||
    title.includes('báo giá') ||
    title.includes('phí phát sinh') ||
    title.includes('chi phí') ||
    title.includes('nghiệm thu') ||
    m.includes('kỹ thuật viên') ||
    m.includes('thợ')
  ) {
    let iconName: NotificationCategoryMeta['iconName'] = 'wrench';
    let severity: NotificationSeverity = 'info';
    let eventLabel = 'Kỹ thuật viên';

    if (t.includes('ADDITIONAL_COST') || title.includes('phí phát sinh') || title.includes('chi phí')) {
      if (t === 'ADDITIONAL_COST_APPROVED' || (title.includes('duyệt') && title.includes('chi phí'))) {
        iconName = 'check';
        severity = 'success';
        eventLabel = 'Duyệt phát sinh';
      } else if (t === 'ADDITIONAL_COST_REJECTED' || (title.includes('từ chối') && title.includes('chi phí'))) {
        iconName = 'x';
        severity = 'error';
        eventLabel = 'Từ chối phát sinh';
      } else {
        iconName = 'dollar';
        severity = 'warning';
        eventLabel = 'Phí phát sinh';
      }
    } else if (t.includes('QUOTATION') || title.includes('báo giá')) {
      if (t === 'QUOTATION_APPROVED' || (title.includes('duyệt') && title.includes('báo giá'))) {
        iconName = 'check';
        severity = 'success';
        eventLabel = 'Duyệt báo giá';
      } else if (t === 'QUOTATION_REJECTED' || (title.includes('từ chối') && title.includes('báo giá'))) {
        iconName = 'x';
        severity = 'error';
        eventLabel = 'Từ chối báo giá';
      } else {
        iconName = 'dollar';
        severity = 'warning';
        eventLabel = 'Báo giá mới';
      }
    } else if (t === 'TECHNICIAN_ARRIVED' || title.includes('đã đến nơi') || title.includes('bắt đầu sửa chữa')) {
      iconName = 'check';
      severity = 'success';
      eventLabel = 'Kỹ thuật viên đã đến';
    } else if (t === 'TECHNICIAN_EN_ROUTE' || title.includes('đang di chuyển')) {
      iconName = 'truck';
      severity = 'info';
      eventLabel = 'Đang di chuyển';
    } else if (t === 'COMPLETION_REQUESTED' || title.includes('yêu cầu nghiệm thu')) {
      iconName = 'clock';
      severity = 'warning';
      eventLabel = 'Nghiệm thu';
    } else if (t === 'COMPLETION_CONFIRMED' || title.includes('đã nghiệm thu')) {
      iconName = 'sparkles';
      severity = 'success';
      eventLabel = 'Đã nghiệm thu';
    }

    return {
      category: 'TECHNICIAN',
      severity,
      label: 'Kỹ thuật viên',
      eventLabel,
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf(severity),
      iconName,
    };
  }

  // 4. Default / Order completed / Cancelled / Invitations
  if (t.includes('CANCEL') || title.includes('huỷ') || title.includes('hủy')) {
    return {
      category: 'SYSTEM',
      severity: 'error',
      label: 'Thông báo',
      eventLabel: 'Đã huỷ đơn',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('error'),
      iconName: 'x',
    };
  }
  if (t === 'ORDER_COMPLETED' || title.includes('hoàn thành')) {
    return {
      category: 'SYSTEM',
      severity: 'success',
      label: 'Thông báo',
      eventLabel: 'Hoàn thành',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('success'),
      iconName: 'check',
    };
  }
  if (t === 'BOOKING_INVITATION' || title.includes('thư mời') || title.includes('lời mời')) {
    return {
      category: 'SYSTEM',
      severity: 'info',
      label: 'Thông báo',
      eventLabel: 'Thư mời mới',
      badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
      ...toneOf('info'),
      iconName: 'bell',
    };
  }

  return {
    category: 'SYSTEM',
    severity: 'info',
    label: 'Thông báo',
    eventLabel: 'Hệ thống',
    badgeClass: 'bg-ink-100 text-ink-600 border-ink-200',
    ...toneOf('info'),
    iconName: 'bell',
  };
}

/**
 * Where a customer lands from a notification, or null when it points nowhere.
 * The reference type decides what the id names: only an order reference opens an order, and a type not listed here
 * opens nothing (FH-P05). A booking nobody accepted opens the technician list, so the customer can pick others.
 */
export function customerNotificationPath(item: NotificationItem): string | null {
  const claimPath = warrantyClaimNotificationPath(item, 'CUSTOMER');
  if (claimPath) return claimPath;
  const refType = (item.referenceType || '').trim().toUpperCase();
  // A support case id is not an order id; only its owner-scoped read can name the order.
  if (refType === 'SUPPORT_CASE') return null;
  // These ids name a check, a ledger entry or a withdrawal: the page reads the person's own records itself.
  if (refType === 'CUSTOMER_VERIFICATION') return '/app/kyc';
  if (refType === 'CUSTOMER_WALLET_TRANSACTION') return '/app/wallet';
  if (refType === 'CUSTOMER_WITHDRAWAL') return '/app/wallet?action=withdraw';
  if (isConversationNotification(item)) return conversationNotificationPath(item, '/app');
  if (!item.referenceId) return null;
  const type = (item.type || '').toUpperCase();
  const id = encodeURIComponent(item.referenceId);
  switch (refType) {
    case 'BOOKING':
      if (type === 'BOOKING_MATCHING_EXHAUSTED') return `/app/bookings/${id}/candidates`;
      // The technician could not make it (PO 20/10/2026): straight to choosing another one.
      if (type === 'TECHNICIAN_RELEASED') return `/app/bookings/${id}/candidates?released=1`;
      return `/app/bookings/${id}`;
    case 'VISIT_GROUP': return `/app/visits/${id}`;
    // A cash notice of a single order carries the order id as a SOLO reference.
    case 'SERVICE_ORDER':
    case 'SOLO': return `/app/orders/${id}`;
    default: return null;
  }
}

/** Resolves notification targets that need their server-owned parent reference. */
export async function resolveCustomerNotificationPath(item: NotificationItem): Promise<string | null> {
  if ((item.referenceType || '').toUpperCase() !== 'SUPPORT_CASE' || !item.referenceId) return customerNotificationPath(item);
  // D2: a booking draft FixHome prepared is answered on the case in the "Hỗ trợ FixHome" tab, whatever the case is about.
  if (isAssistedDraftNotification(item)) return mySupportTabPath('/app', item.referenceId);
  try {
    const found = await supportCasesApi.getMine(item.referenceId);
    if (found.id !== item.referenceId) return null;
    // Opens "Hỗ trợ đơn này" on the order at this exact case (A04, see useOrderSupportAnchor).
    if (found.serviceOrderId) return orderSupportPath(`/app/orders/${encodeURIComponent(found.serviceOrderId)}`, found.id);
    if (found.bookingId) return orderSupportPath(`/app/bookings/${encodeURIComponent(found.bookingId)}`, found.id);
    // N01: a case about no order opens in the "Hỗ trợ FixHome" tab of Messages.
    return mySupportTabPath('/app', found.id);
  } catch {
    return null;
  }
}

/** D2: ASSISTED_BOOKING_DRAFT_* notices (proposed, revised, withdrawn to the customer; accepted, declined to the manager). */
export function isAssistedDraftNotification(item: Pick<NotificationItem, 'type'>): boolean {
  return (item.type || '').toUpperCase().startsWith('ASSISTED_BOOKING_DRAFT_');
}

/**
 * Where a service manager or admin lands from a support-case notice: the case page, at the "Soạn đơn hộ khách" block
 * for the customer's answer to a booking draft (D2).
 */
export function staffSupportNotificationPath(item: Pick<NotificationItem, 'type' | 'referenceId'>): string {
  if (!item.referenceId) return '/console/support';
  const path = `/console/support/${encodeURIComponent(item.referenceId)}`;
  const type = (item.type || '').toUpperCase();
  return type === 'ASSISTED_BOOKING_DRAFT_ACCEPTED' || type === 'ASSISTED_BOOKING_DRAFT_DECLINED' ? `${path}#case-draft` : path;
}

/**
 * Part A: BOOKING_HIGH_RISK_UNMATCHED (referenceId = bookingId) opens the matching queue on the "Khách rủi ro cao"
 * bucket with that booking's unit open. Null for any other notice.
 */
export function staffHighRiskNotificationPath(item: Pick<NotificationItem, 'type' | 'referenceId'>): string | null {
  if ((item.type || '').toUpperCase() !== 'BOOKING_HIGH_RISK_UNMATCHED') return null;
  const id = (item.referenceId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(id)) return '/console/matching?bucket=high_risk';
  return `/console/matching?bucket=high_risk&unitId=${encodeURIComponent(id)}`;
}

/** N01: one case in the "Hỗ trợ FixHome" tab of the Messages page. */
function mySupportTabPath(base: '/app' | '/tech', caseId: string): string {
  return `${base}/messages?tab=support&caseId=${encodeURIComponent(caseId)}`;
}

/**
 * A technician's support notification opens the job at "Hỗ trợ đơn này" while they still hold it. A case about no job,
 * or about a job someone else took over (FH-P06), opens in the "Hỗ trợ FixHome" tab: the case stays theirs to read
 * (GET /support/cases/mine/:id), the job does not. Null when the case itself cannot be read (404/403): the caller keeps
 * the list.
 */
export async function resolveTechnicianSupportPath(item: NotificationItem): Promise<string | null> {
  if ((item.referenceType || '').trim().toUpperCase() !== 'SUPPORT_CASE' || !item.referenceId) return null;
  try {
    const found = await supportCasesApi.getMine(item.referenceId);
    if (found.id !== item.referenceId) return null;
    if (!found.serviceOrderId || !(await holdsJob(found.serviceOrderId))) return mySupportTabPath('/tech', found.id);
    return orderSupportPath(`/tech/jobs/${encodeURIComponent(found.serviceOrderId)}`, found.id);
  } catch {
    return null;
  }
}

/** The server answers the full order only to the technician holding it; a former one gets a summary or a refusal. */
async function holdsJob(orderId: string): Promise<boolean> {
  try {
    return !isHistoricalOrder(await ordersApi.getTechnicianOrder(orderId));
  } catch {
    return false;
  }
}

export interface NotificationApiEnvelope<T> {
  success?: boolean;
  statusCode?: number;
  message?: string;
  data?: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
  total?: number;
  count?: number;
}

export const notificationsApi = {
  /** One page of my notifications, newest first; the total comes from `meta.total`. */
  async getMyNotifications(page = 1, limit = 20): Promise<NotificationsListResponse> {
    const res = await apiClient.get<unknown>('/notifications', {
      params: { page, limit },
    });
    const result = readPage<NotificationItem>(res.data, { page, pageSize: limit });
    return { data: result.items, total: result.total };
  },

  async getUnreadCount(): Promise<number> {
    const res = await apiClient.get<NotificationApiEnvelope<{ count: number } | number> | { count: number } | number>('/notifications/unread-count');
    const raw = res.data;
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'object' && raw !== null) {
      if ('count' in raw && typeof raw.count === 'number') return raw.count;
      if ('data' in raw) {
        if (typeof raw.data === 'number') return raw.data;
        if (typeof raw.data === 'object' && raw.data !== null && 'count' in raw.data && typeof raw.data.count === 'number') {
          return raw.data.count;
        }
      }
    }
    return 0;
  },

  async markAsRead(id: string): Promise<NotificationItem> {
    const res = await apiClient.patch<NotificationApiEnvelope<NotificationItem> | NotificationItem>(`/notifications/${id}/read`);
    const body = res.data;
    if (typeof body === 'object' && body !== null && 'data' in body && body.data) {
      return body.data as NotificationItem;
    }
    return body as NotificationItem;
  },

  async markAllAsRead(): Promise<{ affected: number }> {
    const res = await apiClient.patch<NotificationApiEnvelope<{ affected: number }> | { affected: number }>('/notifications/read-all');
    const body = res.data;
    if (typeof body === 'object' && body !== null && 'data' in body && body.data) {
      return body.data as { affected: number };
    }
    return body as { affected: number };
  },
};
