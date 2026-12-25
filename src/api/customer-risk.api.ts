// Service Manager: why a customer carries the "high risk" label technicians see, and a time-boxed override.
// Contract (BE, agreed 24/12): GET /users/:id/risk, POST|DELETE /users/:id/risk/override, GET /users/:id/risk/history.
// `highRisk` is the value after any override; reasons are still returned while an override runs.
// Responses pass through a bounded whitelist: unknown reason codes are dropped, never shown raw.
import apiClient, { getHttpStatus, staffKycRequestConfig } from './client';
import { apiErrorCode } from '../utils/api-error-code';

export type CustomerRiskReasonCode =
  | 'INSPECTION_FEE_OVERDUE'
  | 'CANCEL_AFTER_ASSIGN'
  | 'LOW_REPUTATION'
  | 'SELF_CANCEL_STREAK';

export const CUSTOMER_RISK_REASON_CODES: readonly CustomerRiskReasonCode[] = [
  'INSPECTION_FEE_OVERDUE',
  'CANCEL_AFTER_ASSIGN',
  'LOW_REPUTATION',
  'SELF_CANCEL_STREAK',
];

export const CUSTOMER_RISK_OVERRIDE_DAYS = [7, 14, 30] as const;
export type CustomerRiskOverrideDays = (typeof CUSTOMER_RISK_OVERRIDE_DAYS)[number];
export const CUSTOMER_RISK_REASON_MIN = 10;
export const CUSTOMER_RISK_REASON_MAX = 500;

export interface CustomerRiskReason {
  code: CustomerRiskReasonCode;
  count: number | null;
  windowDays: number | null;
  points: number | null;
  refId: string | null;
}

export interface CustomerRiskOverride {
  until: string;
  reason: string;
  byName: string | null;
  at: string | null;
}

export interface CustomerRisk {
  highRisk: boolean;
  reasons: CustomerRiskReason[];
  override: CustomerRiskOverride | null;
}

export type CustomerRiskHistoryAction = 'override' | 'clear' | 'expired' | 'other';

export interface CustomerRiskHistoryItem {
  id: string;
  action: CustomerRiskHistoryAction;
  days: number | null;
  until: string | null;
  reason: string | null;
  byName: string | null;
  at: string | null;
}

export interface CustomerRiskReadOptions {
  accessToken: string;
  signal: AbortSignal;
}

/** How a refused write is said: 403 no permission, 409 the label changed meanwhile, anything else generic. */
export type CustomerRiskWriteFailure = 'forbidden' | 'conflict' | 'reused' | 'invalid' | 'failed';

export function customerRiskWriteFailure(reason: unknown): CustomerRiskWriteFailure {
  const status = getHttpStatus(reason);
  if (status === 403) return 'forbidden';
  // 409 CUSTOMER_RISK_REQUEST_REUSED: this requestId already went with another body; any other 409
  // (CUSTOMER_RISK_OVERRIDE_STATE_CHANGED) means the label changed meanwhile.
  if (status === 409) return apiErrorCode(reason) === 'CUSTOMER_RISK_REQUEST_REUSED' ? 'reused' : 'conflict';
  if (status === 400 || status === 422) return 'invalid';
  return 'failed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function body(payload: unknown): unknown {
  return isRecord(payload) && 'data' in payload ? payload.data : payload;
}

function text(value: unknown, max = 500): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function signedInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

function mapReason(value: unknown): CustomerRiskReason | null {
  if (!isRecord(value)) return null;
  const code = typeof value.code === 'string' ? value.code.trim().toUpperCase() : '';
  if (!(CUSTOMER_RISK_REASON_CODES as readonly string[]).includes(code)) return null;
  return {
    code: code as CustomerRiskReasonCode,
    count: count(value.count),
    windowDays: count(value.windowDays),
    points: signedInt(value.points),
    refId: text(value.refId, 96),
  };
}

function mapOverride(value: unknown): CustomerRiskOverride | null {
  if (!isRecord(value)) return null;
  const until = text(value.until, 40);
  if (!until || Number.isNaN(Date.parse(until))) return null;
  return {
    until,
    reason: text(value.reason, CUSTOMER_RISK_REASON_MAX) ?? '',
    byName: text(value.byName, 120),
    at: text(value.at, 40),
  };
}

export function mapCustomerRisk(payload: unknown): CustomerRisk {
  const data = body(payload);
  if (!isRecord(data) || typeof data.highRisk !== 'boolean') {
    throw new Error('Backend returned an invalid customer risk.');
  }
  const reasons = Array.isArray(data.reasons)
    ? data.reasons.map(mapReason).filter((item): item is CustomerRiskReason => item !== null)
    : [];
  return { highRisk: data.highRisk, reasons, override: mapOverride(data.override) };
}

function historyAction(value: unknown): CustomerRiskHistoryAction {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  // BE (1510c6e) answers 'set' and 'revoke'; the other spellings are kept for safety.
  if (raw === 'SET' || raw === 'OVERRIDE' || raw === 'OVERRIDE_SET' || raw === 'OVERRIDDEN') return 'override';
  if (raw === 'REVOKE' || raw === 'REVOKED' || raw === 'CLEAR' || raw === 'OVERRIDE_CLEARED' || raw === 'RESTORE' || raw === 'RESTORED') return 'clear';
  if (raw === 'EXPIRED' || raw === 'OVERRIDE_EXPIRED') return 'expired';
  return 'other';
}

export function mapCustomerRiskHistory(payload: unknown): CustomerRiskHistoryItem[] {
  const data = body(payload);
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.items) ? data.items : null;
  if (!list) throw new Error('Backend returned an invalid customer risk history.');
  return list.flatMap((value, index) => {
    if (!isRecord(value)) return [];
    return [{
      id: text(value.id, 96) ?? `row-${index}`,
      action: historyAction(value.action ?? value.type),
      days: count(value.days),
      until: text(value.until, 40),
      reason: text(value.reason, CUSTOMER_RISK_REASON_MAX),
      byName: text(value.byName, 120),
      at: text(value.at ?? value.createdAt, 40),
    }];
  });
}

function riskPath(customerId: string, suffix = ''): string {
  const id = customerId.trim();
  if (!id) throw new Error('Customer id is required.');
  return `/users/${encodeURIComponent(id)}/risk${suffix}`;
}

export interface CustomerRiskOverrideInput {
  days: CustomerRiskOverrideDays;
  reason: string;
  requestId: string;
}

export interface CustomerRiskClearInput {
  reason: string;
  requestId: string;
}

export const customerRiskApi = {
  async get(customerId: string, options: CustomerRiskReadOptions): Promise<CustomerRisk> {
    const response = await apiClient.get<unknown>(riskPath(customerId), staffKycRequestConfig(options));
    return mapCustomerRisk(response.data);
  },

  async history(customerId: string, options: CustomerRiskReadOptions): Promise<CustomerRiskHistoryItem[]> {
    const response = await apiClient.get<unknown>(riskPath(customerId, '/history'), staffKycRequestConfig(options));
    return mapCustomerRiskHistory(response.data);
  },

  /** Hides the label from technicians for 7, 14 or 30 days. The caller reads the state again afterwards. */
  async override(customerId: string, input: CustomerRiskOverrideInput, options: CustomerRiskReadOptions): Promise<void> {
    await apiClient.post<unknown>(
      riskPath(customerId, '/override'),
      { days: input.days, reason: input.reason.trim(), requestId: input.requestId },
      staffKycRequestConfig(options),
    );
  },

  /** Ends an override early; the body travels with the DELETE as the contract asks. */
  async clearOverride(customerId: string, input: CustomerRiskClearInput, options: CustomerRiskReadOptions): Promise<void> {
    await apiClient.delete<unknown>(
      riskPath(customerId, '/override'),
      staffKycRequestConfig(options, { data: { reason: input.reason.trim(), requestId: input.requestId } }),
    );
  },
};
