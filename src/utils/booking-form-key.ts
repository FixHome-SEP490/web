import type { LocationQuery, RouteLocationNormalizedLoaded } from 'vue-router';

/** Order detail captures orderId in its setup closures; a new route ID needs a fresh component. */
export function customerPageKey(
  route: Pick<RouteLocationNormalizedLoaded, 'name'> & Partial<Pick<RouteLocationNormalizedLoaded, 'params' | 'query'>>,
): string | undefined {
  if (route.name === 'customer-order-detail') {
    const id = route.params?.id;
    return typeof id === 'string' && id.trim() ? `customer-order:${id}` : undefined;
  }
  return bookingFormKey(route);
}


/** The two booking forms ("Đặt thợ ngay" and "Chẩn đoán bằng AI") share one page component. */
const BOOKING_FORMS = new Set(['new-booking', 'ai-booking']);

/**
 * A key for the customer area's router view: switching between the two booking forms must load
 * the other form, but Vue keeps the same component instance when only the route changes, so the
 * page stayed on the first form (PO 10/10/2026). A form filled from a FixHome draft is its own form too,
 * so what the customer typed for themselves never mixes with it. Other pages keep the default behaviour.
 */
export function bookingFormKey(
  route: Pick<RouteLocationNormalizedLoaded, 'name'> & Partial<Pick<RouteLocationNormalizedLoaded, 'query'>>,
): string | undefined {
  if (typeof route.name !== 'string' || !BOOKING_FORMS.has(route.name)) return undefined;
  const draftId = route.name === 'new-booking' ? assistedDraftIdOf(route.query) : '';
  return draftId ? `${route.name}:${draftId}` : route.name;
}

/** The draft a booking form is opened on (?assistedDraft=): only its id; everything else is read from the server. */
export function assistedDraftIdOf(query: LocationQuery | undefined): string {
  const raw = query?.assistedDraft;
  return typeof raw === 'string' ? raw.trim() : '';
}

/** Where "Đặt dịch vụ" on a draft leads. */
export const assistedDraftBookingPath = (draftId: string) => ({ path: '/app/bookings/new', query: { assistedDraft: draftId } });
