import type { NotificationItem } from '../api/notifications.api';

type ConversationNotice = Pick<NotificationItem, 'type' | 'message' | 'referenceType' | 'referenceId'>;

/**
 * A notice about a chat: a missed call (`CALL_MISSED`, reference `conversation`) or an older chat notice. The words are
 * a guess kept for notices without a reference: a reason typed by a person may say "tin nhắn" too.
 */
export function isConversationNotification(item: ConversationNotice): boolean {
  const refType = (item.referenceType || '').trim().toUpperCase();
  return refType === 'CONVERSATION' || (item.type || '').toUpperCase().includes('CHAT')
    || (!refType && !!item.message?.toLowerCase().includes('tin nhắn'));
}

/** The very conversation a notice names (`?id=`, read by MessagesPage); the chat list when it names none. */
export function conversationNotificationPath(item: ConversationNotice, base: '/app' | '/tech'): string {
  const id = (item.referenceId || '').trim();
  return (item.referenceType || '').trim().toUpperCase() === 'CONVERSATION' && /^[A-Za-z0-9_-]{1,64}$/.test(id)
    ? `${base}/messages?id=${encodeURIComponent(id)}` : `${base}/messages`;
}
