// V4 W1: the Service Manager's work counters (GET /support/cases/work-summary), read once for the whole console.
// The console layout drives the reads (focus, reconnect, support events and a light periodic read while visible);
// the landing page and the sidebar badges only read this shared state. Reading never claims or marks anything read.
import { computed, ref, shallowRef, watch } from 'vue';
import { smConsoleApi, type WorkCounter, type WorkCounterKey, type WorkSummary } from '../api/sm-console.api';
import { getHttpStatus } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { useSupportCaseRefresh } from './useSupportCaseRefresh';

export const WORK_SUMMARY_POLL_MS = 60_000;

const summary = shallowRef<WorkSummary | null>(null);
const loading = ref(false);
/** The whole read failed (not one counter): every counter shows "Chưa tải được", never 0. */
const failed = ref(false);
let generation = 0;
let controller: AbortController | null = null;
let owner = '';

function principalOf(auth: ReturnType<typeof useAuthStore>): string {
  return [auth.user?.id, auth.token, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|');
}

/** Only a Service Manager with support:read_all has a work summary; Admin gets 403 by design. */
function canRead(auth: ReturnType<typeof useAuthStore>): boolean {
  return !!auth.token && auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:read_all');
}

function clear() {
  generation += 1;
  controller?.abort();
  controller = null;
  summary.value = null;
  failed.value = false;
  loading.value = false;
}

async function refresh(auth: ReturnType<typeof useAuthStore>): Promise<void> {
  const principal = principalOf(auth);
  if (principal !== owner) {
    clear();
    owner = principal;
  }
  if (!canRead(auth)) return;
  const run = ++generation;
  controller?.abort();
  const own = new AbortController();
  controller = own;
  loading.value = true;
  try {
    const next = await smConsoleApi.workSummary({ signal: own.signal });
    if (run !== generation || principalOf(auth) !== principal) return;
    summary.value = next;
    failed.value = false;
  } catch (error) {
    if (run !== generation || own.signal.aborted) return;
    const status = getHttpStatus(error);
    // Lost access: drop what was read; anything else keeps the last counters with a failed flag only if none.
    if (status === 401 || status === 403) summary.value = null;
    failed.value = summary.value === null;
  } finally {
    if (run === generation) {
      loading.value = false;
      if (controller === own) controller = null;
    }
  }
}

/** Shared read-only view of the counters. */
export function useWorkSummary() {
  const auth = useAuthStore();
  const available = computed(() => canRead(auth));
  const counter = (key: WorkCounterKey): WorkCounter | null => {
    if (!available.value) return null;
    if (summary.value) return summary.value.counters[key];
    return failed.value ? { state: 'unavailable' } : null;
  };
  return {
    available,
    summary: computed(() => (available.value ? summary.value : null)),
    loading: computed(() => loading.value),
    failed: computed(() => available.value && failed.value),
    counter,
    refresh: () => refresh(auth),
  };
}

/**
 * Badge for a counter: hidden at 0, when hidden or not read yet; "99+" above 99. V6: a counter that could not be read
 * shows a neutral "!" read as "Chưa tải được số", so it is never mistaken for 0 nor for work waiting.
 */
export function workBadge(value: WorkCounter | null): { text: string; label: string; tone: 'alert' | 'unknown' } | null {
  if (value?.state === 'unavailable') return { text: '!', label: 'Chưa tải được số', tone: 'unknown' };
  if (!value || value.state !== 'ok' || value.count <= 0) return null;
  return { text: value.count > 99 ? '99+' : String(value.count), label: value.count > 99 ? 'hơn 99' : String(value.count), tone: 'alert' };
}

/** Called once by the console layout: reads on sign-in, focus, reconnect, support events and every minute. */
export function useWorkSummaryDriver() {
  const auth = useAuthStore();
  const principal = computed(() => principalOf(auth));
  watch(principal, () => { void refresh(auth); }, { immediate: true });
  useSupportCaseRefresh({
    scope: principal,
    enabled: computed(() => canRead(auth)),
    accepts: () => true,
    refresh: () => refresh(auth),
    pollMs: WORK_SUMMARY_POLL_MS,
  });
}

/** Tests only. */
export function resetWorkSummaryForTests() {
  clear();
  owner = '';
}
