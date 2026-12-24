import type { WorkCounter, WorkCounterKey } from '../../api/sm-console.api';
import { workBadge } from '../../composables/useWorkSummary';
import type { ConsoleNavGroup, ConsoleNavItem } from './console-navigation';

// V4 W1: three kinds of badge, each from its own counter (unread threads, profile reviews, return requests);
// never summed across kinds, hidden at 0 and never "0" when a counter failed.
// L09: `to` is the same list filtered to what the badge counts (the same predicate on the server).
// The warranty queue keeps its own "cần xử lý" filter in memory, so its badge opens the page as is.
export const BADGE_SOURCES: Record<string, { key: WorkCounterKey; noun: string; to?: string }> = {
  '/console/support': { key: 'unreadThreads', noun: 'hội thoại chưa đọc', to: '/console/support?tab=inbox&iunread=1' },
  '/console/admin/profile-reviews': { key: 'pendingProfileReviews', noun: 'hồ sơ chờ duyệt', to: '/console/admin/profile-reviews?card=WAITING_SKILL' },
  '/console/directory/technicians': { key: 'pendingReturns', noun: 'yêu cầu quay lại', to: '/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED' },
  '/console/warranty': { key: 'pendingWarrantyClaims', noun: 'yêu cầu bảo hành cần xử lý' },
};

export type BadgedNavItem = ConsoleNavItem & {
  badge?: string;
  badgeTone?: 'alert' | 'unknown';
  badgeLabel?: string;
  badgeTo?: string;
};

export function withWorkBadges(
  groups: ConsoleNavGroup[],
  available: boolean,
  counter: (key: WorkCounterKey) => WorkCounter | null,
): Array<{ group: string; items: BadgedNavItem[] }> {
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item): BadgedNavItem => {
      const source = BADGE_SOURCES[item.path];
      if (!source || !available) return item;
      const badge = workBadge(counter(source.key));
      if (!badge) return item;
      return {
        ...item,
        badge: badge.text,
        badgeTone: badge.tone,
        badgeLabel: `${badge.label} ${source.noun}`,
        // Only a real count leads to the filtered list; "!" (could not read) opens the page as is.
        ...(source.to && badge.tone === 'alert' ? { badgeTo: source.to } : {}),
      };
    }),
  }));
}
