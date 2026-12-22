import { onMounted, onScopeDispose, watch, type Ref } from 'vue';
import { chatSocketService } from '../services/chat-socket.service';

/** Coalesce advisory invalidations, never retry a mutation. Reads remain responsible for identity guards. */
export function useSupportCaseRefresh(options: {
  scope: Ref<string>;
  enabled: Ref<boolean>;
  accepts: (caseId: string) => boolean;
  refresh: (caseIds: ReadonlySet<string> | null) => Promise<unknown>;
  /** Optional light periodic read, only while the page is visible (V3 A03 S03). */
  pollMs?: number;
}) {
  let disposed = false;
  let running = false;
  let dirty = false;
  let full = false;
  let ids = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  // With polling on, reads are at least this far apart, however many focus/visibility/event signals arrive.
  const minGapMs = options.pollMs && options.pollMs > 0 ? 5_000 : 0;
  let lastRun = Number.NEGATIVE_INFINITY;
  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  async function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (disposed || running || !dirty || !options.enabled.value || !visible()) return;
    running = true;
    lastRun = Date.now();
    const selected = full ? null : ids;
    dirty = false; full = false; ids = new Set();
    try { await options.refresh(selected); } catch { /* Readers own neutral error states. */ }
    finally {
      running = false;
      if (!disposed && dirty && !timer) timer = setTimeout(() => { void flush(); }, delay());
    }
  }
  function schedule(caseId?: string) {
    if (disposed) return;
    if (caseId) ids.add(caseId); else full = true;
    dirty = true;
    if (!timer && !running) timer = setTimeout(() => { void flush(); }, delay());
  }
  function delay() {
    return Math.max(150, minGapMs - (Date.now() - lastRun));
  }
  const resume = () => { if (visible()) schedule(); };
  const unsubscribe = chatSocketService.subscribe({
    onSupportCaseUpdated: event => {
      if (typeof event?.caseId === 'string' && options.accepts(event.caseId)) schedule(event.caseId);
    },
    onReady: resume,
    onRealtimeResync: resume,
  });
  watch(options.scope, () => { ids.clear(); full = false; dirty = false; });
  watch(options.enabled, enabled => { if (enabled && dirty) void flush(); });
  onMounted(() => {
    if (options.pollMs && options.pollMs > 0) poll = setInterval(resume, options.pollMs);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
  });
  onScopeDispose(() => {
    disposed = true;
    unsubscribe();
    if (timer) clearTimeout(timer);
    if (poll) clearInterval(poll);
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  });
}
