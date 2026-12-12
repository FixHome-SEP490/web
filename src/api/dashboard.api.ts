// src/api/dashboard.api.ts
import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';

export interface OperationalDashboard {
  ordersByStatus: { status: string; count: string }[];
  activeOrders: number;
  matchingBookings: number;
  pendingCancellations: number;
  /** "Cần thay đổi thợ" reports still waiting for a manager (PO 09/10/2026). */
  openReplacementCases?: number;
  /** All open / in-review support cases (complaints, stop/replace, incidents). */
  openSupportCases?: number;
  /** Orders the system cancelled in the last 7 days because the technician never set out. */
  noDepartureCancellations7d?: number;
  orderTrend?: {
    timeZone: 'Asia/Ho_Chi_Minh';
    fromDate: string;
    toDateExclusive: string;
    points: { date: string; count: number }[];
  };
  supportByStatus?: {
    open: number;
    inReview: number;
    replacementOpen: number;
    replacementInReview: number;
  };
  recentOrders?: DashboardRecentOrder[];
}

export interface DashboardRecentOrder {
  id: string;
  code: string | null;
  status: string;
  createdAt: string;
  scheduledAt: string | null;
  serviceName: string | null;
  customerName: string | null;
  technicianName: string | null;
}

export const dashboardApi = {
  async getOperational(scope?: StaffKycRequestScope): Promise<OperationalDashboard> {
    const res = await apiClient.get<{ data: OperationalDashboard }>(
      '/dashboard/operations',
      scope ? staffKycRequestConfig(scope) : undefined,
    );
    return res.data.data;
  },
};
