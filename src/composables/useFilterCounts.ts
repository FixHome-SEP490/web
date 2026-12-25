import { computed, type Ref } from 'vue';
import type { QueryKey } from '@tanstack/vue-query';
import { getHttpStatus } from '../api/client';
import { useCachedQuery } from './useCachedQuery';

export interface FilterCountsOptions<K extends string> {
  /** Cache key: the list, the viewer and the filters the cards do not set themselves. */
  key: () => QueryKey;
  cards: readonly K[];
  /** Every card in one read, from the list's counts route. */
  read?: () => Promise<Record<K, number | null>>;
  /** Without a counts route: the total of one card (a one-row read of the list, its total only). */
  count?: (card: K) => Promise<number>;
  enabled?: () => boolean;
}

/**
 * FH-10: the numbers on the count cards of a list, always the server's totals for everything the viewer may read,
 * never the rows of the page on screen. A total that could not be read is null (shown as "—"), never 0. Old numbers
 * stay on screen while new ones are read, so the cards never change size. `supported` is false on a server without the
 * counts route (404, or 400 where the path reads as an id): the page then hides its cards.
 */
export function useFilterCounts<K extends string>(options: FilterCountsOptions<K>) {
  const cached = useCachedQuery<{ supported: boolean; values: Record<K, number | null> }>({
    key: options.key,
    enabled: () => options.enabled?.() ?? true,
    keepPreviousWhen: (previous) => {
      // Another search of the same list and viewer keeps its numbers meanwhile; another viewer does not.
      const next = options.key();
      return previous.length === next.length && previous.slice(0, -1).every((part, i) => JSON.stringify(part) === JSON.stringify(next[i]));
    },
    fetch: async () => {
      const none = Object.fromEntries(options.cards.map((card) => [card, null])) as Record<K, number | null>;
      if (options.read) {
        try {
          return { supported: true, values: await options.read() };
        } catch (reason) {
          const status = getHttpStatus(reason);
          return { supported: status !== 404 && status !== 400, values: none };
        }
      }
      const totals = await Promise.all(options.cards.map(async (card) => {
        try {
          const total = await options.count?.(card);
          return Number.isFinite(total) ? total! : null;
        } catch {
          return null;
        }
      }));
      return { supported: true, values: Object.fromEntries(options.cards.map((card, i) => [card, totals[i]])) as Record<K, number | null> };
    },
  });
  const answer = cached.query.data as Ref<{ supported: boolean; values: Record<K, number | null> } | undefined>;
  return {
    counts: computed(() => answer.value?.values ?? null),
    supported: computed(() => answer.value?.supported ?? true),
    loading: cached.loading,
    reload: cached.refetch,
  };
}
