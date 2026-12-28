// Shared reads for pages that can safely display a previously authorized result.
// The console dashboard is intentionally verified by its page on every activation.
import type { QueryClient, QueryKey } from '@tanstack/vue-query';
import { toValue, type MaybeRefOrGetter } from 'vue';
import { bookingsApi } from '../api/bookings.api';
import { dashboardApi, type OperationalDashboard } from '../api/dashboard.api';
import { isHistoricalOrder, ordersApi, type ServiceOrderItem } from '../api/orders.api';
import { technicianCooperationSelfApi } from '../api/technician-cooperation.api';
import { technicianOnboardingApi } from '../api/technician-onboarding.api';
import { technicianProfileApi } from '../api/technician-profile.api';
import { walletApi } from '../api/wallet.api';
import { warrantyClaimsApi } from '../api/warranty-claims.api';
import { TECHNICIAN_TODO_STATUSES } from '../utils/warranty-claim';
import { queryKeys } from './query-keys';
import { useAuthStore } from '../stores/auth.store';

export interface ConsoleDashboardData {
  ops: OperationalDashboard;
}

const consoleDashboardKey = () => {
  const auth = useAuthStore();
  return [
    ...queryKeys.consoleDashboard,
    auth.user?.id ?? 'anonymous',
    auth.userRole ?? 'unknown',
    [...auth.permissions].sort(),
  ] as const;
};

export const sharedQueries = {
  /** Technician dashboard: the jobs that are not old orders of a previous technician. */
  technicianActiveJobs: {
    key: queryKeys.orders.technicianActive,
    fetch: async (): Promise<ServiceOrderItem[]> =>
      (await ordersApi.getTechnicianJobs()).filter((item): item is ServiceOrderItem => !isHistoricalOrder(item)),
  },
  technicianInvitations: {
    key: queryKeys.invitations.mine,
    fetch: () => bookingsApi.getMyInvitations(),
  },
  technicianWallet: {
    key: queryKeys.wallet.technician,
    fetch: () => walletApi.getMyWallet(),
  },
  technicianProfile: {
    key: queryKeys.technician.profile,
    fetch: () => technicianProfileApi.getMyProfile(),
  },
  technicianOnboarding: {
    key: queryKeys.technician.onboarding,
    fetch: () => technicianOnboardingApi.getStatus(),
  },
  technicianCooperation: {
    key: queryKeys.technician.cooperation,
    fetch: () => technicianCooperationSelfApi.getMine(),
  },
  /** Warranty claims the technician has to act on; the server filters one status at a time, only the totals are read. */
  technicianWarrantyTodoCount: {
    key: queryKeys.warranty.technicianTodoCount,
    fetch: async (): Promise<number> => {
      const pages = await Promise.all(
        TECHNICIAN_TODO_STATUSES.map((status) => warrantyClaimsApi.listMine({ page: 1, pageSize: 1, status })),
      );
      return pages.reduce((sum, page) => sum + page.total, 0);
    },
  },
  customerRecentOrders: {
    key: queryKeys.orders.customerRecent,
    fetch: () => ordersApi.getCustomerOrders(),
  },
  consoleDashboard: {
    key: consoleDashboardKey,
    fetch: async (): Promise<ConsoleDashboardData> => ({ ops: await dashboardApi.getOperational() }),
  },
} satisfies Record<string, { key: MaybeRefOrGetter<QueryKey>; fetch: () => Promise<unknown> }>;

type SharedQueryName = keyof typeof sharedQueries;

/** The main reads of each page a sidebar link opens. */
const ROUTE_QUERIES: Record<string, readonly SharedQueryName[]> = {
  '/tech': ['technicianActiveJobs', 'technicianInvitations', 'technicianWallet', 'technicianProfile'],
  '/tech/invitations': ['technicianInvitations', 'technicianProfile'],
  '/tech/wallet': ['technicianWallet'],
  '/tech/earnings': ['technicianWallet'],
  '/app': ['customerRecentOrders'],
};

/** Reads ahead what the page at `path` shows first (fresh data is not read again). */
export function prefetchRoute(client: QueryClient, path: string): void {
  for (const name of ROUTE_QUERIES[path] ?? []) {
    const query = sharedQueries[name] as { key: MaybeRefOrGetter<QueryKey>; fetch: () => Promise<unknown> };
    void client.prefetchQuery({ queryKey: toValue(query.key), queryFn: query.fetch });
  }
}
