// PO 23/12/2026: admin screens that read their rows outside the query cache (payments, customer wallets,
// platform dues, payouts) follow the server as it changes: an order event of the given kinds, a wallet move
// or a resync after a dropped connection reads the page again, quietly, once per burst.
import { onUnmounted } from 'vue';
import type { BookingUpdatedEvent, OrderChangeKind } from '../services/chat-socket.service';
import { eventsTouch, onAnyOrderChange } from '../services/order-change-bus';
import { onAnyBookingChange, onPaymentChange, onResync, onWalletChange } from '../services/live-updates';

/** Events of one change arrive together; one read covers them. */
export const LIVE_RELOAD_DELAY_MS = 400;

export function useLiveReload(
  reload: () => void | Promise<void>,
  options: {
    orderKinds?: readonly OrderChangeKind[];
    wallets?: boolean;
    /** Admin payments (PO 23/12/2026): payment attempts, failed and pending included. */
    payments?: boolean;
    /** SM UAT L01: any booking change of a burst (true), or only those the screen shows (a filter). */
    bookings?: boolean | ((events: BookingUpdatedEvent[]) => boolean);
  } = {},
): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void reload();
    }, LIVE_RELOAD_DELAY_MS);
  };
  const kinds = options.orderKinds;
  const stops = [
    onResync(schedule),
    ...(kinds?.length ? [onAnyOrderChange((events) => { if (eventsTouch(events, kinds)) schedule(); })] : []),
    ...(options.wallets ? [onWalletChange(schedule)] : []),
    ...(options.payments ? [onPaymentChange(schedule)] : []),
    ...(options.bookings
      ? [onAnyBookingChange((events) => {
          const wanted = options.bookings;
          if (wanted === true || (typeof wanted === 'function' && wanted(events))) schedule();
        })]
      : []),
  ];
  onUnmounted(() => {
    if (timer) clearTimeout(timer);
    for (const stop of stops) stop();
  });
}
