import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';

// V4b W3: a support notification on a booking that has no order yet opens
// /app/bookings/:id?supportCaseId=…#order-support. The support card only mounts once
// the booking is read, so the router's own hash scroll misses it. The page must move
// focus to the card after the data arrives (even late), and never grab focus otherwise.
const { getBooking } = vi.hoisted(() => ({ getBooking: vi.fn() }));
const route = reactive({ params: { id: 'booking-id' }, query: {} as Record<string, string>, hash: '', fullPath: '/app/bookings/booking-id' });

vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getBooking } }));
vi.mock('../src/api/media.api', () => ({ mediaApi: { getBookingMediaContent: vi.fn() } }));
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import BookingDetailPage from '../src/pages/customer/BookingDetailPage.vue';

function booking() {
  return {
    id: 'booking-id', customerId: 'c1', serviceId: 's1', addressId: 'a1', serviceName: 'Vệ sinh điều hòa',
    addressSummary: 'Quận 1', description: 'Máy chảy nước', preferredAt: '2030-01-03T01:00:00.000Z',
    urgency: 'NORMAL', status: 'CANCELLED', createdAt: '2030-01-01T08:00:00.000Z', media: [],
  };
}

let wrapper: VueWrapper | null = null;
function render() {
  wrapper = mount(BookingDetailPage, {
    attachTo: document.body,
    global: { stubs: { FhDatePicker: true, FhTimeScrollPicker: true, RebookDialog: true, OrderComplaintPanel: true, PartySupportChat: true, CustomerCancelledRebookAction: true } },
  });
  return wrapper;
}

describe('BookingDetailPage support anchor', () => {
  beforeEach(() => {
    getBooking.mockReset();
    Object.assign(route, { query: {}, hash: '', fullPath: '/app/bookings/booking-id' });
  });
  afterEach(() => { wrapper?.unmount(); wrapper = null; });

  it('focuses the support card once the booking arrives late, when opened from a notification', async () => {
    Object.assign(route, { query: { supportCaseId: 'case-1' }, hash: '#order-support', fullPath: '/app/bookings/booking-id?supportCaseId=case-1#order-support' });
    let resolve!: (v: unknown) => void;
    getBooking.mockReturnValue(new Promise((r) => { resolve = r; }));
    render();
    await flushPromises();
    expect(document.getElementById('order-support')).toBeNull();

    resolve(booking());
    await flushPromises();
    await nextTick();
    const card = document.getElementById('order-support');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(card);
  });

  it('does not take focus when the page was not opened at the support anchor', async () => {
    getBooking.mockResolvedValue(booking());
    render();
    await flushPromises();
    await nextTick();
    expect(document.getElementById('order-support')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.getElementById('order-support'));
  });
});
