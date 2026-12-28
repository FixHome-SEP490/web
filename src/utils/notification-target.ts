import {
  resolveCustomerNotificationPath,
  resolveTechnicianSupportPath,
  staffHighRiskNotificationPath,
  staffSupportNotificationPath,
  type NotificationItem,
} from '../api/notifications.api';
import { conversationNotificationPath, isConversationNotification } from './conversation-notification-target';
import { warrantyClaimNotificationPath } from './warranty-notification-target';

/**
 * FH-P05: where a notification opens, for the bell and the notifications page alike.
 *
 * `referenceType` says which record `referenceId` names, so only a type known here may turn the id into an address. A
 * type nobody listed, or a notice without one, answers null and the caller keeps the list: its id is never read as an
 * order id.
 */
export async function resolveNotificationPath(item: NotificationItem, role: string): Promise<string | null> {
  switch (role) {
    case 'CUSTOMER': return resolveCustomerNotificationPath(item);
    case 'TECHNICIAN': return resolveTechnicianNotificationPath(item);
    case 'SERVICE_MANAGER':
    case 'ADMIN': return staffNotificationPath(item, role);
    default: return null;
  }
}

/** The list a role falls back to when a notice names nothing it can open. */
export function notificationFallbackPath(role: string): string {
  switch (role) {
    case 'CUSTOMER': return '/app/notifications';
    case 'TECHNICIAN': return '/tech/notifications';
    case 'SERVICE_MANAGER':
    case 'ADMIN': return '/console/orders';
    default: return '/403';
  }
}

const normalized = (value: string | null | undefined) => (value || '').trim().toUpperCase();

async function resolveTechnicianNotificationPath(item: NotificationItem): Promise<string | null> {
  const refType = normalized(item.referenceType);
  const type = normalized(item.type);
  // A support reference identifies a case, never an order, regardless of the event name. A case the technician can no
  // longer read answers null.
  if (refType === 'SUPPORT_CASE') return resolveTechnicianSupportPath(item);
  const claimPath = warrantyClaimNotificationPath(item, 'TECHNICIAN');
  if (claimPath) return claimPath;
  // A return decision carries the exit, never an order; REJECTED/NEEDS_INFO notices carry the manager's own note as
  // the message, so this goes before the message-text check below.
  if (refType === 'TECHNICIAN_COOPERATION' || type === 'TECHNICIAN_RETURN_DECIDED') return '/tech/cooperation';
  // Older warranty notices carry the order, not the claim: the warranty list is where the claim to act on is.
  if (type.startsWith('WARRANTY_')) return '/tech/warranty';
  // Visit and profile-review notices carry a visit, profile or verification id, never an order.
  if (['KYC_IDENTITY_APPROVED', 'OFFICE_VISIT_MISSED', 'OFFICE_VISIT_RESET', 'OFFICE_VISIT_REMINDER'].includes(type)) return '/tech/office-visit';
  if (['KYC_REJECTED', 'OFFICE_VISIT_BLOCKED', 'OFFICE_VISIT_ATTENDED', 'PROFILE_REJECTED'].includes(type)) return '/tech/onboarding';
  if (type.startsWith('SKILL_')) return '/tech/profile';
  // Balance limits, adjustments, the first top-up and a withdrawal paid or returned: a wallet, transaction or request id.
  if (['WALLET', 'WALLET_TRANSACTION', 'WITHDRAWAL_REQUEST'].includes(refType)) return '/tech/wallet';
  if (refType === 'REVIEW') return '/tech/profile?tab=reviews';
  if (isConversationNotification(item)) return conversationNotificationPath(item, '/tech');
  if (refType === 'BOOKING' || type.includes('INVITATION')) return '/tech/invitations';
  if (refType === 'VISIT_GROUP') return '/tech/jobs';
  // A cash notice of a single order carries the order id as a SOLO reference.
  if ((refType === 'SERVICE_ORDER' || refType === 'SOLO') && item.referenceId) return `/tech/jobs/${encodeURIComponent(item.referenceId)}`;
  return null;
}

function staffNotificationPath(item: NotificationItem, role: 'SERVICE_MANAGER' | 'ADMIN'): string | null {
  const refType = normalized(item.referenceType);
  const type = normalized(item.type);
  if (refType === 'SUPPORT_CASE') return staffSupportNotificationPath(item);
  const highRiskPath = staffHighRiskNotificationPath(item);
  if (highRiskPath) return highRiskPath;
  if (type.startsWith('WARRANTY_')) return '/console/warranty';
  if (type === 'OFFICE_VISIT_BOOKED') return '/console/office-visits';
  if (type === 'SKILL_VERIFICATION_RESUBMITTED') return '/console/admin/skill-verifications';
  if (type === 'TECHNICIAN_PROFILE_SUBMITTED') return '/console/technicians';
  if (type.startsWith('CHECKIN_FACE_')) return '/console/checkin-faces';
  if (role === 'SERVICE_MANAGER' && (type.includes('CANCEL') || type.includes('DISPUTE'))) return '/console/cancellations';
  if (refType === 'SERVICE_ORDER' && item.referenceId) return `/console/orders/${encodeURIComponent(item.referenceId)}`;
  return null;
}
