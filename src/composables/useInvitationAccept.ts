import { computed, ref, type Ref } from 'vue';
import type { InvitationItem } from '../api/bookings.api';

/** What the technician was told: a new risk, guarantee or invitation time is asked about again. */
const factsOf = (inv: InvitationItem): string =>
  [inv.id, inv.expiresAt, inv.customerHighRisk === true, inv.guarantee?.status, inv.guarantee?.amountVnd].join('|');

/**
 * The one step before a technician accepts, shared by every screen that can accept an invitation.
 * An older backend sends neither the guarantee nor contactAvailable: accepting stays one press, as before.
 */
export function useInvitationAccept(invitations: Readonly<Ref<InvitationItem[]>>) {
  const opened = ref<InvitationItem | null>(null);
  const confirmed = new Set<string>();
  const live = computed(() => (opened.value ? invitations.value.find((inv) => inv.id === opened.value!.id) ?? null : null));
  /** The current server copy while it is still in the list, else the last one shown. */
  const invitation = computed(() => live.value ?? opened.value);
  const gone = computed(() => !!opened.value && !live.value);

  /** True when the popup opened; false means the caller accepts at once. */
  function ask(inv: InvitationItem): boolean {
    if (!inv.guarantee && inv.contactAvailable !== true) return false;
    // Already confirmed with the same facts (the answer was lost, say): not asked twice.
    if (confirmed.has(factsOf(inv))) return false;
    opened.value = inv;
    return true;
  }
  /** "Nhận đơn" in the popup. */
  function confirm(inv: InvitationItem) {
    confirmed.add(factsOf(inv));
  }
  function close() {
    opened.value = null;
  }
  return { invitation, gone, ask, confirm, close };
}
