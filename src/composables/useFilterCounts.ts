import { computed, type Ref } from 'vue';
import type { QueryKey } from '@tanstack/vue-query';
import { useCachedQuery } from './useCachedQuery';

export interface FilterCountsOptions<K extends string> {
  /** Cache key: the list, the viewer and the filters the cards do not set themselves. */
  key: () => QueryKey;
  cards: readonly K[];
  /** Total of one card as the server counts it (a one-row read of the list, its total only). */
  count: (card: K) => Promise<number>;
  enabled?: () => boolean;
}

/**
 * FH-10: the numbers on the count cards of a list, always the server's totals for everything the viewer may read,
 * never the rows of the page on screen. A total that could not be read is null (shown as "—"), never 0. Old numbers
 * stay on screen while new ones are read, so the cards never change size.
 */
export function useFilterCounts<K extends string>(options: FilterCountsOptions<K>) {
  const cached = useCachedQuery<Record<K, number | null>>({
    key: options.key,
    enabled: () => options.enabled?.() ?? true,
    keepPreviousWhen: (previous) => {
      // Another search of the same list and viewer keeps its numbers meanwhile; another viewer does not.
      const next = options.key();
      return previous.length === next.length && previous.slice(0, -1).every((part, i) => JSON.stringify(part) === JSON.stringify(next[i]));
    },
    fetch: async () => {
      const totals = await Promise.all(options.cards.map(async (card) => {
        try {
          const total = await options.count(card);
          return Number.isFinite(total) ? total : null;
        } catch {
          return null;
        }
      }));
      return Object.fromEntries(options.cards.map((card, i) => [card, totals[i]])) as Record<K, number | null>;
    },
  });
  const counts = cached.query.data as Ref<Record<K, number | null> | undefined>;
  return {
    counts: computed(() => counts.value ?? null),
    loading: cached.loading,
    reload: cached.refetch,
  };
}
