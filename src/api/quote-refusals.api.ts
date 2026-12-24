// Part B: technicians whose quotations customers refuse, over 7/30/90 days (SM and Admin, quote_report:read).
// Contract (BE 8403177): GET /service-manager/reports/quote-refusals?days&page&limit&flaggedOnly&provinceCode&search
// → {data:{rows, total, thresholds:{rate, minQuotations}, days}}. The server sorts; the page shows rows as sent.
// A row with a bad number keeps that number unknown (null) and is never shown as 0.
import apiClient from './client';

export const QUOTE_REFUSALS_PATH = '/service-manager/reports/quote-refusals';
export const QUOTE_REFUSAL_DAYS = [7, 30, 90] as const;
export type QuoteRefusalDays = (typeof QUOTE_REFUSAL_DAYS)[number];

export interface QuoteRefusalRow {
  technicianId: string;
  name: string;
  quotations: number | null;
  refused: number | null;
  /** 0..1, null when the server sent nothing usable. */
  refusalRate: number | null;
  inspectionFeesPaid: { count: number; amountVnd: number } | null;
  flagged: boolean;
}

export interface QuoteRefusalThresholds {
  /** 0..1 */
  rate: number;
  minQuotations: number;
}

export interface QuoteRefusalPage {
  rows: QuoteRefusalRow[];
  total: number;
  thresholds: QuoteRefusalThresholds | null;
  days: QuoteRefusalDays;
}

export interface QuoteRefusalQuery {
  days: QuoteRefusalDays;
  page: number;
  limit: number;
  flaggedOnly?: boolean;
  /** Province of the technician's service areas, as in the SM technician directory filter. */
  provinceCode?: string;
  search?: string;
}

export interface QuoteRefusalReadOptions {
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function ratio(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function mapRow(value: unknown): QuoteRefusalRow | null {
  if (!isRecord(value)) return null;
  const technicianId = typeof value.technicianId === 'string' ? value.technicianId.trim() : '';
  if (!technicianId) return null;
  const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 120) : 'Chưa rõ tên';
  const fees = isRecord(value.inspectionFeesPaid) ? value.inspectionFeesPaid : null;
  const feeCount = fees ? count(fees.count) : null;
  const feeAmount = fees ? count(fees.amountVnd) : null;
  return {
    technicianId,
    name,
    quotations: count(value.quotations),
    refused: count(value.refused),
    refusalRate: ratio(value.refusalRate),
    inspectionFeesPaid: feeCount !== null && feeAmount !== null ? { count: feeCount, amountVnd: feeAmount } : null,
    flagged: value.flagged === true,
  };
}

function mapThresholds(value: unknown): QuoteRefusalThresholds | null {
  if (!isRecord(value)) return null;
  const rate = ratio(value.rate);
  const minQuotations = count(value.minQuotations);
  return rate !== null && minQuotations !== null ? { rate, minQuotations } : null;
}

export function mapQuoteRefusalPage(payload: unknown, asked: QuoteRefusalDays): QuoteRefusalPage {
  const data = isRecord(payload) && 'data' in payload ? payload.data : payload;
  if (!isRecord(data) || !Array.isArray(data.rows)) throw new Error('Backend returned an invalid quote refusal report.');
  const total = count(data.total);
  const days = (QUOTE_REFUSAL_DAYS as readonly unknown[]).includes(data.days) ? (data.days as QuoteRefusalDays) : asked;
  const rows = data.rows.map(mapRow).filter((row): row is QuoteRefusalRow => row !== null);
  return { rows, total: total ?? rows.length, thresholds: mapThresholds(data.thresholds), days };
}

export const quoteRefusalsApi = {
  async list(query: QuoteRefusalQuery, options: QuoteRefusalReadOptions = {}): Promise<QuoteRefusalPage> {
    const days = (QUOTE_REFUSAL_DAYS as readonly number[]).includes(query.days) ? query.days : 30;
    const params: Record<string, string | number | boolean> = {
      days,
      page: Math.max(1, Math.trunc(query.page) || 1),
      limit: Math.min(100, Math.max(1, Math.trunc(query.limit) || 20)),
    };
    if (query.flaggedOnly === true) params.flaggedOnly = true;
    const provinceCode = query.provinceCode?.trim();
    if (provinceCode) params.provinceCode = provinceCode;
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    const response = await apiClient.get<unknown>(QUOTE_REFUSALS_PATH, { params, signal: options.signal });
    return mapQuoteRefusalPage(response.data, days);
  },
};
