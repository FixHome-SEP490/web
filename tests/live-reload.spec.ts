import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';

// PO 23/12/2026: admin finance screens read again, quietly and once per burst, when an order of the
// watched kinds changes, a wallet moves or the connection resyncs; nothing after they are closed.
const { walletListeners, resyncListeners, bookingListeners, paymentListeners } = vi.hoisted(() => ({
  walletListeners: new Set<() => void>(),
  resyncListeners: new Set<() => void>(),
  bookingListeners: new Set<(events: { bookingId: string; status: string }[]) => void>(),
  paymentListeners: new Set<() => void>(),
}));
vi.mock('../src/services/live-updates', () => ({
  onWalletChange: (l: () => void) => { walletListeners.add(l); return () => walletListeners.delete(l); },
  onResync: (l: () => void) => { resyncListeners.add(l); return () => resyncListeners.delete(l); },
  onAnyBookingChange: (l: (events: { bookingId: string; status: string }[]) => void) => { bookingListeners.add(l); return () => bookingListeners.delete(l); },
  onPaymentChange: (l: () => void) => { paymentListeners.add(l); return () => paymentListeners.delete(l); },
}));

import { LIVE_RELOAD_DELAY_MS, useLiveReload } from '../src/composables/useLiveReload';
import { publishOrderChanges } from '../src/services/order-change-bus';

const order = (kinds?: string[]) => ({ serviceOrderId: 'o1', bookingId: 'b1', status: 'completed', at: '', ...(kinds ? { kinds } : {}) }) as never;

function mountWith(options: Parameters<typeof useLiveReload>[1]) {
  const reload = vi.fn();
  const wrapper = mount(defineComponent({ setup() { useLiveReload(reload, options); return () => h('div'); } }));
  return { reload, wrapper };
}

describe('useLiveReload', () => {
  beforeEach(() => { vi.useFakeTimers(); walletListeners.clear(); resyncListeners.clear(); bookingListeners.clear(); paymentListeners.clear(); });
  afterEach(() => vi.useRealTimers());

  it('reads once for a burst of order changes of a watched kind, never for other kinds', () => {
    const { reload } = mountWith({ orderKinds: ['cash', 'invoice'] });
    publishOrderChanges([order(['evidence'])]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).not.toHaveBeenCalled();
    publishOrderChanges([order(['cash'])]);
    publishOrderChanges([order(['invoice']), order()]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('follows wallet moves only when asked, and always a resync', () => {
    const { reload } = mountWith({ wallets: true });
    for (const l of [...walletListeners]) l();
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    for (const l of [...resyncListeners]) l();
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(2);
    publishOrderChanges([order(['cash'])]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('follows payment attempts (pending, failed, cancelled) only when asked (PO 23/12/2026)', () => {
    const quiet = mountWith({ wallets: true });
    expect(paymentListeners.size).toBe(0);
    quiet.wrapper.unmount();
    const { reload, wrapper } = mountWith({ payments: true });
    for (const l of [...paymentListeners]) l();
    for (const l of [...paymentListeners]) l();
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    wrapper.unmount();
    expect(paymentListeners.size).toBe(0);
  });

  it('SM UAT L01: follows booking changes only when asked, all of them or only those the filter keeps', () => {
    const all = mountWith({ bookings: true });
    const some = mountWith({ bookings: (events) => events.some((e) => e.bookingId === 'b-shown') });
    const none = mountWith({});
    for (const l of [...bookingListeners]) l([{ bookingId: 'b-other', status: 'matching' }]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(all.reload).toHaveBeenCalledTimes(1);
    expect(some.reload).not.toHaveBeenCalled();
    expect(none.reload).not.toHaveBeenCalled();
    for (const l of [...bookingListeners]) l([{ bookingId: 'b-shown', status: 'matched' }]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(some.reload).toHaveBeenCalledTimes(1);
    all.wrapper.unmount();
    some.wrapper.unmount();
    expect(bookingListeners.size).toBe(0);
  });

  it('stops listening once the screen is closed', () => {
    const { reload, wrapper } = mountWith({ orderKinds: ['status'], wallets: true });
    wrapper.unmount();
    expect(walletListeners.size).toBe(0);
    expect(resyncListeners.size).toBe(0);
    publishOrderChanges([order(['status'])]);
    vi.advanceTimersByTime(LIVE_RELOAD_DELAY_MS);
    expect(reload).not.toHaveBeenCalled();
  });
});
