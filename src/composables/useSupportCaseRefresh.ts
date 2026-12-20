import { onMounted, onScopeDispose, watch, type Ref } from 'vue';
import { chatSocketService } from '../services/chat-socket.service';

/** Coalesce advisory invalidations, never retry a mutation. Reads remain responsible for identity guards. */
export function useSupportCaseRefresh(options: {
  scope: Ref<string>;
  enabled: Ref<boolean>;
  accepts: (caseId: string) => boolean;
  refresh: (caseIds: ReadonlySet<string> | null) => Promise<unknown>;
}) {
  let disposed = false;
  let running = false;
  let dirty = false;
  let full = false;
  let ids = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  async function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (disposed || running || !dirty || !options.enabled.value || !visible()) return;
    running = true;
    const selected = full ? null : ids;
    dirty = false; full = false; ids = new Set();
    try { await options.refresh(selected); } catch { /* Readers own neutral error states. */ }
    finally {
      running = false;
      if (!disposed && dirty && !timer) timer = setTimeout(() => { void flush(); }, 150);
    }
  }
  function schedule(caseId?: string) {
    if (disposed) return;
    if (caseId) ids.add(caseId); else full = true;
    dirty = true;
    if (!timer && !running) timer = setTimeout(() => { void flush(); }, 150);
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
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
  });
  onScopeDispose(() => {
    disposed = true;
    unsubscribe();
    if (timer) clearTimeout(timer);
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  });
}
