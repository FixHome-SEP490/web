import { computed, ref } from 'vue';
import { isCancelPreviewStale, type CancelPreview } from '../api/cancel-preview.api';

export type CancelPreviewState = 'idle' | 'loading' | 'ready' | 'failed';

/** Refusals the page trusts enough to lock the confirm; the server keeps the final say on every other one. */
const LOCKING = new Set(['ALREADY_CANCELLED', 'VISIT_ALREADY_CANCELLED', 'VISIT_GROUP_USE_VISIT_CANCEL', 'STAFF_UNDER_REPAIR_USE_RESOLVE',
  'CUSTOMER_UNDER_REPAIR', 'TECHNICIAN_ARRIVED', 'ONSITE_INTERRUPTION', 'STATE_NOT_CANCELLABLE', 'MULTIPLE_ACTIVE_ASSIGNMENTS']);

/**
 * L02: the cancel preview behind one cancel dialog. A failed preview leaves the dialog as it was before (no token,
 * confirm not locked). A 409 CANCEL_PREVIEW_STALE reads the preview again and asks for a new confirmation.
 */
export function useCancelPreview(fetchPreview: () => Promise<CancelPreview>) {
  const preview = ref<CancelPreview | null>(null);
  const state = ref<CancelPreviewState>('idle');
  /** The last confirm was refused because the preview changed. */
  const stale = ref(false);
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
    stale.value = false;
    return load();
  }

  function reset() {
    generation += 1;
    preview.value = null;
    state.value = 'idle';
    stale.value = false;
  }

  /** The token to send with the cancel, only from a preview the user saw. */
  const token = computed(() => (state.value === 'ready' ? preview.value?.previewToken : undefined));
  /** Confirm waits for the preview; a failed one does not lock it. */
  const pending = computed(() => state.value === 'loading');
  const locked = computed(() => state.value === 'ready' && !!preview.value && !preview.value.allowed
    && LOCKING.has(String(preview.value.blockedReason ?? '')));

  /** True when the error was a stale preview: the preview is read again and the dialog stays open. */
  async function handleStale(error: unknown): Promise<boolean> {
    if (!isCancelPreviewStale(error)) return false;
    await load();
    stale.value = true;
    return true;
  }

  return { preview, state, stale, token, pending, locked, open, load, reset, handleStale };
}
