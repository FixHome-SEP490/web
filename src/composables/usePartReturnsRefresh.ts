import { onMounted, onUnmounted, watch, type Ref } from 'vue';
import { onResync } from '../services/live-updates';
import { eventsTouch, onAnyOrderChange } from '../services/order-change-bus';
import { chatSocketService } from '../services/chat-socket.service';

/** Notifications only trigger a bounded read; inactive tabs mark dirty until reactivated. */
export function usePartReturnsRefresh(refresh: () => Promise<void>, options?: { active?: Ref<boolean> }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let pendingDirty = false;

  const schedule = () => {
    if (disposed || document.visibilityState === 'hidden') return;
    if (options?.active && !options.active.value) {
      pendingDirty = true;
      return;
    }
    pendingDirty = false;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!disposed) void refresh(); }, 150);
  };

  if (options?.active) {
    watch(options.active, (isActive) => {
      if (isActive && pendingDirty) {
        schedule();
      }
    });
  }

  const stopResync = onResync(schedule);
  // A part received, prepared, delivered or returned on any order: counters follow without reload.
  const stopOrders = onAnyOrderChange(events => { if (eventsTouch(events, ['part'])) schedule(); });
  const stopNotifications = chatSocketService.subscribe({
    onNotificationNew: event => { if (event.type.toUpperCase() === 'PART_RETURN_DECLARED') schedule(); },
  });
  onMounted(() => {
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
  });
  onUnmounted(() => {
    disposed = true;
    clearTimeout(timer);
    stopResync();
    stopOrders();
    stopNotifications();
    window.removeEventListener('focus', schedule);
    document.removeEventListener('visibilitychange', schedule);
  });
}
