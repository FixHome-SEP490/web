import { onScopeDispose } from 'vue';

import { useAuthStore } from '../stores/auth';

/**
 * A notification click awaits (mark read, read the exact case) before it navigates. If another click, a sign-out,
 * an account switch or leaving the page happens meanwhile, the older click must not navigate.
 * `begin()` starts a click and returns `stillCurrent()`, true only while that click is the newest for the same account.
 */
export function useNotificationClickGuard(): () => () => boolean {
  const auth = useAuthStore();
  let generation = 0;
  const principal = () => [auth.user?.id ?? '', auth.token ?? '', auth.userRole ?? ''].join('|');
  onScopeDispose(() => { generation += 1; });
  return () => {
    const mine = ++generation;
    const who = principal();
    return () => mine === generation && who === principal();
  };
}
