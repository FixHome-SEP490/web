import apiClient from './client';

/** One completed order in the earnings list. */
export interface EarningsPayout {
  orderId: string;
  orderCode: string;
  /** dd/MM/yyyy in Vietnam time, as the server formats it. */
  date: string;
  completedAt: string | null;
  customer: string | null;
  serviceName: string | null;
  /** Revenue of the order for the technician: labour and parts, before fees (PO 26/12/2026). */
  gross: number;
  /** Service fee and parts fee together. */
  platformFee: number;
  /** What the technician keeps after the fees. */
  net: number;
  /** PO 26/12/2026, null on an older server: the split of `gross` and of `platformFee`. */
  laborTotal: number | null;
  partsTotal: number | null;
  serviceFee: number | null;
  partsFee: number | null;
  /** What the customer pays for the whole order. */
  orderValue: number;
  paid: boolean;
  status: string;
}

/** Bug 469: an inspection fee of a cancelled order, or the technician's share of a kept booking guarantee. */
export interface OtherEarning {
  kind: 'INSPECTION_FEE' | 'GUARANTEE_COMPENSATION';
  referenceId: string;
  orderCode: string | null;
  date: string | null;
  customer: string | null;
  serviceName: string | null;
  gross: number;
  platformFee: number;
  net: number;
}

/** `GET /technicians/me/earnings`: totals for the whole range, payouts for the requested page. */
export interface EarningsSummary {
  from: string | null;
  to: string | null;
  totalCompletedOrders: number;
  /** Revenue: labour and parts before fees. */
  totalGross: number;
  /** Service fee and parts fee together (the server keeps the old name). */
  totalCommission: number;
  totalNet: number;
  /** PO 26/12/2026, null on an older server: the split of `totalGross` and of `totalCommission`. */
  totalLabor: number | null;
  totalParts: number | null;
  totalServiceFee: number | null;
  totalPartsFee: number | null;
  totalOrderValue: number;
  paidOrders: number;
  pendingDueCount: number;
  pendingDueAmount: number;
  rating: number | null;
  ratingCount: number;
  reliability: number | null;
  commissionRatePercent: number | null;
  payouts: EarningsPayout[];
  /** Bug 469 (PO 30/12/2026), zero on an older server: money earned outside a completed order, its own lines. */
  inspectionFees: { count: number; gross: number; serviceFee: number; net: number };
  guaranteeCompensation: { count: number; amount: number };
  otherEarnings: OtherEarning[];
  page: number;
  pageSize: number;
  total: number;
}

export interface EarningsQuery {
  /** yyyy-MM-dd, Vietnam calendar day, inclusive; left out = from the start. */
  from?: string | null;
  /** yyyy-MM-dd, inclusive; left out = up to now. */
  to?: string | null;
  page: number;
  pageSize: number;
}

const money = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const orNull = (value: unknown) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

function normalizePayout(row: Record<string, unknown>): EarningsPayout {
  return {
    orderId: String(row.orderId ?? ''),
    orderCode: String(row.orderCode ?? ''),
    date: String(row.date ?? ''),
    completedAt: text(row.completedAt),
    customer: text(row.customer),
    serviceName: text(row.serviceName),
    gross: money(row.gross),
    platformFee: money(row.platformFee),
    net: money(row.net),
    laborTotal: orNull(row.laborTotal),
    partsTotal: orNull(row.partsTotal),
    serviceFee: orNull(row.serviceFee),
    partsFee: orNull(row.partsFee),
    orderValue: money(row.orderValue),
    paid: row.paid === true,
    status: String(row.status ?? ''),
  };
}

function normalizeOther(row: Record<string, unknown>): OtherEarning | null {
  if (row.kind !== 'INSPECTION_FEE' && row.kind !== 'GUARANTEE_COMPENSATION') return null;
  return {
    kind: row.kind,
    referenceId: String(row.referenceId ?? ''),
    orderCode: text(row.orderCode),
    date: text(row.date),
    customer: text(row.customer),
    serviceName: text(row.serviceName),
    gross: money(row.gross),
    platformFee: money(row.platformFee),
    net: money(row.net),
  };
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});

export const technicianEarningsApi = {
  async getMyEarnings(query: EarningsQuery): Promise<EarningsSummary> {
    const params: Record<string, string | number> = { page: query.page, pageSize: query.pageSize };
    if (query.from) params.from = query.from;
    if (query.to) params.to = query.to;
    const res = await apiClient.get<{ data: Record<string, unknown> }>('/technicians/me/earnings', { params });
    const data = res.data?.data ?? {};
    const payouts = Array.isArray(data.payouts) ? (data.payouts as Record<string, unknown>[]).map(normalizePayout) : [];
    const totalCompletedOrders = money(data.totalCompletedOrders);
    return {
      from: text(data.from),
      to: text(data.to),
      totalCompletedOrders,
      totalGross: money(data.totalGross),
      totalCommission: money(data.totalCommission),
      totalNet: money(data.totalNet),
      totalLabor: orNull(data.totalLabor),
      totalParts: orNull(data.totalParts),
      totalServiceFee: orNull(data.totalServiceFee),
      totalPartsFee: orNull(data.totalPartsFee),
      totalOrderValue: money(data.totalOrderValue),
      paidOrders: money(data.paidOrders),
      pendingDueCount: money(data.pendingDueCount),
      pendingDueAmount: money(data.pendingDueAmount),
      rating: orNull(data.rating),
      ratingCount: money(data.ratingCount),
      reliability: orNull(data.reliability),
      commissionRatePercent: orNull(data.commissionRatePercent),
      payouts,
      inspectionFees: {
        count: money(record(data.inspectionFees).count),
        gross: money(record(data.inspectionFees).gross),
        serviceFee: money(record(data.inspectionFees).serviceFee),
        net: money(record(data.inspectionFees).net),
      },
      guaranteeCompensation: { count: money(record(data.guaranteeCompensation).count), amount: money(record(data.guaranteeCompensation).amount) },
      otherEarnings: Array.isArray(data.otherEarnings)
        ? (data.otherEarnings as unknown[]).map((row) => normalizeOther(record(row))).filter((row): row is OtherEarning => row !== null)
        : [],
      page: money(data.page) || query.page,
      pageSize: money(data.pageSize) || query.pageSize,
      // The payouts list is the completed orders of the range.
      total: orNull(data.total) ?? totalCompletedOrders,
    };
  },
};
