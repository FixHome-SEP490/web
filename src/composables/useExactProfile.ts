import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { getHttpStatus } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { CONSOLE_LOAD_ERROR } from '../components/console/console-ui';
import { userFacingError } from '../utils/user-facing-error';

/**
 * FH-05: one person's profile read by its exact id, whatever list, page or filter is on screen. The protected read is
 * the authority: another account, a hidden tab or a refused read drops everything shown, and returning to the tab
 * reads the profile again before showing it.
 */
export function useExactProfile<T extends { id: string }>(options: {
  id: () => string | null;
  read: (id: string, scope: { accessToken: string; signal: AbortSignal }) => Promise<T>;
  /** The server refused this account (401/403). */
  onDenied: () => void;
  /** The account changed: the profile must close. */
  onClose: () => void;
}) {
  const auth = useAuthStore();
  const principal = computed(() =>
    [auth.token ?? '', auth.user?.id ?? '', String(auth.userRole ?? ''), [...auth.permissions].sort().join(',')].join('|'));
  const detail = ref(null) as Ref<T | null>;
  const loading = ref(false);
  const error = ref('');
  /** Off while the tab is hidden: no personal data stays rendered. */
  const shown = ref(true);
  let run = 0;
  let controller: AbortController | null = null;

  function drop() {
    run += 1;
    controller?.abort();
    controller = null;
    detail.value = null;
    loading.value = false;
    error.value = '';
  }

  async function load() {
    const id = options.id();
    drop();
    if (!id) return;
    const accessToken = auth.token ?? '';
    if (!auth.hasPermission('user:read_all') || !accessToken) {
      error.value = 'Tài khoản của bạn chưa có quyền xem hồ sơ người dùng (user:read_all). Cần Admin cấp quyền này.';
      return;
    }
    const current = run;
    const own = new AbortController();
    controller = own;
    loading.value = true;
    try {
      const fresh = await options.read(id, { accessToken, signal: own.signal });
      if (current !== run) return;
      if (fresh.id !== id) throw new Error('Another profile was returned.');
      detail.value = fresh;
    } catch (reason) {
      if (current !== run) return;
      const status = getHttpStatus(reason) ?? 0;
      if (status === 401 || status === 403) {
        error.value = 'Bạn không có quyền xem hồ sơ này.';
        options.onDenied();
      } else if (status === 404) {
        error.value = 'Không tìm thấy hồ sơ này. Tài khoản có thể không còn hoặc đã đổi vai trò.';
      } else {
        error.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
      }
    } finally {
      if (current === run) loading.value = false;
    }
  }

  function onFocus() {
    // Focus and visibility arrive together: one read is enough.
    if (options.id() && !loading.value && shown.value) void load();
  }
  function onVisibility() {
    if (document.visibilityState === 'hidden') {
      drop();
      shown.value = false;
      return;
    }
    shown.value = true;
    onFocus();
  }

  watch(options.id, () => { void load(); }, { immediate: true });
  watch(principal, () => { drop(); options.onClose(); }, { flush: 'sync' });
  onMounted(() => {
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    drop();
  });

  return { detail, loading, error, shown, principal, reload: load };
}
