import apiClient from './client';

/** One order completed in the period, with the platform's cut from its invoice (PO 23/12/2026). */
export interface AdminRevenueRow {
  orderId: string;
  code: string | null;
  completedAt: string | null;
  serviceName: string | null;
  customerName: string | null;
  technicianName: string | null;
  orderValue: number;
  laborTotal: number;
  partsTotal: number;
  commission: number;
  partsOpsFee: number;
  platformFee: number;
  technicianNet: number;
  paid: boolean;
  /** What the platform paid for the customer's voucher on this order (PO 26/12/2026); null on an older server. */
  voucherSubsidy: number | null;
  /** Fees less the voucher subsidy; null on an older server. */
  platformProfit: number | null;
  /**
   * Only on an inspection fee row (backend 2b5c87f): a cancelled order whose customer paid the inspection fee;
   * completedAt is when the fee was paid. Repair rows carry no kind.
   */
  kind?: 'INSPECTION';
}

/** Admin revenue row label of an inspection fee (cancelled order). */
export const INSPECTION_REVENUE_LABEL = 'Phí kiểm tra (đơn đã hủy)';

export interface AdminRevenueSummary {
  orders: number;
  paidOrders: number;
  orderValue: number;
  laborTotal: number;
  partsTotal: number;
  commission: number;
  partsOpsFee: number;
  platformFee: number;
  technicianNet: number;
  unpaidPlatformFee: number;
  /** The platform's part of kept booking guarantees; the server does not count it in `platformFee`. */
  guaranteePlatformShare: number;
  /**
   * PO 26/12/2026, null on an older server: the uncollected fees split into service fee and parts fee,
   * the orders whose fees are not collected, the vouchers the platform paid, and profit after them.
   */
  unpaidCommission: number | null;
  unpaidPartsOpsFee: number | null;
  unpaidOrders: number | null;
  voucherSubsidy: number | null;
  platformProfit: number | null;
}

export interface AdminRevenueTrendDay { day: string; orders: number; orderValue: number; platformFee: number }

export interface AdminRevenueResult {
  rows: AdminRevenueRow[];
  page: number;
  total: number;
  totalPages: number;
  from: string;
  to: string;
  summary: AdminRevenueSummary;
  trend: AdminRevenueTrendDay[];
  /** The server applied the "fees not collected" filter; false on an older server. */
  unpaidOnly: boolean;
}

export const EMPTY_REVENUE_SUMMARY: AdminRevenueSummary = {
  orders: 0, paidOrders: 0, orderValue: 0, laborTotal: 0, partsTotal: 0, commission: 0, partsOpsFee: 0, platformFee: 0, technicianNet: 0, unpaidPlatformFee: 0, guaranteePlatformShare: 0,
  unpaidCommission: null, unpaidPartsOpsFee: null, unpaidOrders: null, voucherSubsidy: null, platformProfit: null,
};

/** Summary fields a newer server adds; missing means "not available", never 0. */
const OPTIONAL_SUMMARY_KEYS = ['unpaidCommission', 'unpaidPartsOpsFee', 'unpaidOrders', 'voucherSubsidy', 'platformProfit'] as const;

type RevenueMeta = {
  page?: unknown; total?: unknown; totalPages?: unknown; from?: unknown; to?: unknown; unpaidOnly?: unknown;
  summary?: Record<string, unknown>; trend?: Array<Record<string, unknown> | null>;
};

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const optionalNum = (value: unknown) =>
  value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);

/** Admin: platform revenue of a Vietnam-day period, cards, per-day trend and orders from one query scope. */
export const adminRevenueApi = {
  async report(params: { from?: string; to?: string; page?: number; pageSize?: number; unpaid?: boolean }): Promise<AdminRevenueResult> {
    // `unpaid` (PO 26/12/2026) only goes out when on: rows whose fees are not collected yet.
    const { unpaid, ...rest } = params;
    const query = unpaid ? { ...rest, unpaid: true } : rest;
    const res = await apiClient.get<{ data: AdminRevenueRow[]; meta: RevenueMeta }>('/admin/revenue', { params: query });
    const meta = res.data.meta ?? {};
    const optional = new Set<string>(OPTIONAL_SUMMARY_KEYS);
    const summary = Object.fromEntries(
      Object.keys(EMPTY_REVENUE_SUMMARY).map((key) => [key, optional.has(key) ? optionalNum(meta.summary?.[key]) : num(meta.summary?.[key])]),
    ) as unknown as AdminRevenueSummary;
    return {
      rows: (res.data.data ?? []).map((r) => ({
        ...r,
        orderValue: num(r.orderValue), laborTotal: num(r.laborTotal), partsTotal: num(r.partsTotal), commission: num(r.commission),
        partsOpsFee: num(r.partsOpsFee), platformFee: num(r.platformFee), technicianNet: num(r.technicianNet), paid: r.paid === true,
        voucherSubsidy: optionalNum((r as { voucherSubsidy?: unknown }).voucherSubsidy),
        platformProfit: optionalNum((r as { platformProfit?: unknown }).platformProfit),
        kind: (r as { kind?: unknown }).kind === 'INSPECTION' ? 'INSPECTION' as const : undefined,
      })),
      page: num(meta.page) || 1,
      total: num(meta.total),
      totalPages: num(meta.totalPages),
      from: String(meta.from ?? params.from ?? ''),
      to: String(meta.to ?? params.to ?? ''),
      summary,
      trend: (Array.isArray(meta.trend) ? meta.trend : [])
        .filter((t): t is Record<string, unknown> & { day: string } => typeof t?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.day))
        .map((t) => ({ day: t.day, orders: num(t.orders), orderValue: num(t.orderValue), platformFee: num(t.platformFee) })),
      unpaidOnly: meta.unpaidOnly === true,
    };
  },
};
