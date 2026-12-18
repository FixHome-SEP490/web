import { nextTick, watch, type Ref } from 'vue';
import { useRoute } from 'vue-router';

import { ORDER_SUPPORT_HASH } from '../utils/support-link';

export { ORDER_SUPPORT_HASH, orderSupportPath, readSupportCaseIdQuery } from '../utils/support-link';

/**
 * A support notification opens the order page at "Hỗ trợ đơn này". The router's own hash scroll runs before the
 * order is loaded, so once the page has its data, bring the card into view and move focus to it, once per visit.
 */
export function useOrderSupportAnchor(ready: Ref<unknown>): void {
  const route = useRoute();
  let handledFor = '';
  watch(
    () => [route.fullPath, !!ready.value] as const,
    async ([path, loaded]) => {
      if (!loaded || route.hash !== ORDER_SUPPORT_HASH || handledFor === path) return;
      handledFor = path;
      await nextTick();
      const target = typeof document !== 'undefined' ? document.getElementById(ORDER_SUPPORT_HASH.slice(1)) : null;
      if (!target) return;
      const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      target.focus?.({ preventScroll: true });
    },
    { immediate: true },
  );
}

