import { computed, ref } from 'vue';
import { isCancelPreviewStale, type CancelPreview } from '../api/cancel-preview.api';

export type CancelPreviewState = 'idle' | 'loading' | 'ready' | 'failed';
/**
 * Why the last confirm was refused as stale: the preview changed; it read back the same (nothing to point at,
 * only ask again); or it could not be read again.
 */
export type CancelPreviewStale = 'changed' | 'unchanged' | 'reload_failed' | null;

/** Refusals the page trusts enough to lock the confirm; the server keeps the final say on every other one. */
const LOCKING = new Set(['ALREADY_CANCELLED', 'VISIT_ALREADY_CANCELLED', 'VISIT_GROUP_USE_VISIT_CANCEL', 'STAFF_UNDER_REPAIR_USE_RESOLVE',
  'CUSTOMER_UNDER_REPAIR', 'TECHNICIAN_ARRIVED', 'ONSITE_INTERRUPTION', 'STATE_NOT_CANCELLABLE', 'MULTIPLE_ACTIVE_ASSIGNMENTS']);

/**
 * L02: the cancel preview behind one cancel dialog. A failed preview leaves the dialog as it was before (no token,
 * confirm not locked). A 409 CANCEL_PREVIEW_STALE reads the preview again and asks for a new confirmation.
 * Only an allowed preview gives a token: the server refuses every confirm that carries the token of a refused
 * preview (review L02-1), so a refusal the page does not lock (MANAGER_REVIEW_REQUIRED, a reason it does not know)
 * is sent without one and the server decides as it did before previews.
 */
export function useCancelPreview(fetchPreview: () => Promise<CancelPreview>) {
  const preview = ref<CancelPreview | null>(null);
  const state = ref<CancelPreviewState>('idle');
  /** The last confirm was refused because the preview changed (null: it was not). */
  const stale = ref<CancelPreviewStale>(null);
  let generation = 0;

  async function load(): Promise<void> {
    const run = ++generation;
    state.value = 'loading';
    preview.value = null;
    try {
      const next = await fetchPreview();
      if (run !== generation) return;
      preview.value = next;
      state.value = 'ready';
    } catch {
      if (run !== generation) return;
      state.value = 'failed';
    }
  }

  /** Opening the dialog: a fresh preview, no stale notice. */
  function open(): Promise<void> {
    stale.value = null;
    return load();
  }

  function reset() {
    generation += 1;
    preview.value = null;
    state.value = 'idle';
    stale.value = null;
  }

  /** The token to send with the cancel, only from an allowed preview the user saw. */
  const token = computed(() => (state.value === 'ready' && preview.value?.allowed ? preview.value.previewToken : undefined));
  /** Confirm waits for the preview; a failed one does not lock it. */
  const pending = computed(() => state.value === 'loading');
  // After a stale confirm a refused preview always locks: the user saw a new reason, and the page never sends again
  // on its own (coordinator, L02 B, 24/12/2026). Before that only the refusals it trusts lock.
  const locked = computed(() => state.value === 'ready' && !!preview.value && !preview.value.allowed
    && (stale.value !== null || LOCKING.has(String(preview.value.blockedReason ?? ''))));

  /**
   * True when the error was a stale preview: the preview is read again and the dialog stays open. The notice says
   * "changed" only when the new preview differs from the one confirmed; a reload that fails says so instead.
   */
  async function handleStale(error: unknown): Promise<boolean> {
    if (!isCancelPreviewStale(error)) return false;
    const confirmed = token.value;
    await load();
    if (state.value === 'failed') stale.value = 'reload_failed';
    else stale.value = state.value === 'ready' && preview.value?.previewToken === confirmed ? 'unchanged' : 'changed';
    return true;
  }

  return { preview, state, stale, token, pending, locked, open, load, reset, handleStale };
}
