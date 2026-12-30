import { onScopeDispose } from 'vue';
import { chatSocketService } from '../services/chat-socket.service';
import { LIVE_DEBOUNCE_MS } from '../services/live-updates';

/**
 * Calls `refresh` once per burst when the unread counts of my own support cases may have changed: a new message, my
 * reading it (here or on another device), or a connection that came back. FixHome reading my message moves nothing.
 * The events only say "read again"; the counts are always the server's.
 */
export function useSupportChatChanges(refresh: () => void): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = null;
      refresh();
    }, LIVE_DEBOUNCE_MS);
  };
  const unsubscribe = chatSocketService.subscribe({
    onSupportChatMessage: schedule,
    onSupportChatRead: (event) => { if (event?.side === 'party') schedule(); },
    onReconnected: schedule,
    onRealtimeResync: schedule,
  });
  onScopeDispose(() => {
    unsubscribe();
    if (timer) clearTimeout(timer);
  });
}
