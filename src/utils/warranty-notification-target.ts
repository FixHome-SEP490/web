import type { NotificationItem } from '../api/notifications.api';

/**
 * Where a notice about a warranty claim opens, for the bell and the notifications page alike.
 *
 * The reference type decides, never the event name: `WARRANTY_CLAIM` carries a claim id (every warranty event, and a
 * few others such as a reputation change), so it opens the claim. Null means the notice is not about a claim and the
 * caller keeps its own rule; older warranty notices carry a `SERVICE_ORDER` id and must not be read as a claim.
 */
export function warrantyClaimNotificationPath(
  item: Pick<NotificationItem, 'referenceId' | 'referenceType'>,
  role: 'CUSTOMER' | 'TECHNICIAN',
): string | null {
  if ((item.referenceType || '').trim().toUpperCase() !== 'WARRANTY_CLAIM') return null;
  const list = role === 'CUSTOMER' ? '/app/warranties' : '/tech/warranty';
  const id = (item.referenceId || '').trim();
  return id ? `${list}/${encodeURIComponent(id)}` : list;
}
