import apiClient from './client';

export type PaymentStatus = 'pending' | 'verified' | 'failed' | 'refunded' | 'cancelled';
export type PaymentPurpose = 'invoice' | 'commission_due' | 'wallet_top_up';

export interface AdminPaymentRow {
  id: string;
  purpose: PaymentPurpose;
  amount: number;
  currency: string;
  mode: string;
  provider: string | null;
  status: PaymentStatus;
  providerReference: string | null;
  failureCode: string | null;
  requestedAt: string;
  verifiedAt: string | null;
  invoiceId: string | null;
  payerId: string;
  payerName: string;
  payerEmail: string;
  payerRole: string;
  orderId: string | null;
  orderCode: string | null;
}

export interface AdminPaymentFilters {
  search?: string;
  status?: PaymentStatus | '';
  purpose?: PaymentPurpose | '';
  provider?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminPaymentSummary {
  verifiedAmount: number;
  verified: number;
  pending: number;
  failed: number;
  refunded: number;
  cancelled: number;
}
/** Verified money of one Vietnam day (YYYY-MM-DD), same filters as the list. */
export interface AdminPaymentTrendDay { day: string; amount: number; count: number }
type Meta = { page: number; limit: number; total: number; totalPages: number; summary: AdminPaymentSummary; trend?: AdminPaymentTrendDay[] };

const EMPTY_SUMMARY: AdminPaymentSummary = { verifiedAmount: 0, verified: 0, pending: 0, failed: 0, refunded: 0, cancelled: 0 };

/** Admin: every payment attempt (PO 09/10/2026). Read only. */
export const adminPaymentsApi = {
  async list(filters: AdminPaymentFilters) {
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v !== undefined));
    const res = await apiClient.get<{ data: AdminPaymentRow[]; meta: Meta }>('/admin/payments', { params });
    const meta = res.data.meta ?? { page: 1, limit: 20, total: 0, totalPages: 0, summary: EMPTY_SUMMARY };
    return {
      data: (res.data.data ?? []).map((r) => ({ ...r, amount: Number(r.amount) })),
      meta: {
        ...meta,
        summary: { ...EMPTY_SUMMARY, ...meta.summary, verifiedAmount: Number(meta.summary?.verifiedAmount ?? 0) },
        trend: (Array.isArray(meta.trend) ? meta.trend : [])
          .filter((t) => typeof t?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.day))
          .map((t) => ({ day: t.day, amount: Number(t.amount) || 0, count: Number(t.count) || 0 })),
      },
    };
  },

  /** Every row matching the filters, 100 a request, for the CSV export (capped so a huge range cannot hang the tab). */
  async listAll(filters: Omit<AdminPaymentFilters, 'page' | 'pageSize'>, maxPages = 50) {
    const rows: AdminPaymentRow[] = [];
    let total = 0;
    for (let page = 1; page <= maxPages; page++) {
      const result = await this.list({ ...filters, page, pageSize: 100 });
      rows.push(...result.data);
      total = result.meta.total;
      if (page >= result.meta.totalPages || result.data.length === 0) break;
    }
    return { rows, total };
  },
};
