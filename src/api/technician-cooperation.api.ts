// V3 C05 (Backend hoang_sm_r2, docs/V3-C-HOP-TAC-KTV.md): the Service Manager's read of technicians who stopped
// cooperating, and the decision on their return request. Everything except the decision is read only.
import apiClient from './client';
import { readPage, type PageResult } from './paging';

export type CooperationState = 'EXITED' | 'RETURNED';
export type ReturnStatus = 'NONE' | 'REQUESTED' | 'NEEDS_INFO' | 'APPROVED' | 'REJECTED';
export type ReturnDecision = 'APPROVE' | 'REJECT' | 'NEEDS_INFO';
/** A value this build does not know is kept as it came, and shown neutrally. */
export type Known<T extends string> = T | (string & {});

export interface Obligations {
  activeOrders: number;
  activeWarranties: number;
  openClaims: number;
  observedAt: string | null;
}

export interface ExitReserve {
  state: Known<'NONE' | 'HELD' | 'RELEASED' | 'OWNER_REVIEW'>;
  amountVnd: number;
  live: boolean;
  quoteStatus: Known<'NOT_APPLIED' | 'QUOTED' | 'UNKNOWN'>;
  heldAt: string | null;
  releasedAt: string | null;
}

export interface CooperationListRow {
  technicianId: string;
  fullName: string;
  episodeId: string;
  receiptNo: string;
  confirmedAt: string;
  endedAt: string | null;
  reasonCode: string;
  obligationsAtConfirm: Obligations | null;
  obligationsClearedAt: string | null;
  returnRequestId: string | null;
  returnStatus: Known<ReturnStatus> | null;
  returnRequestedAt: string | null;
  returnVersion: number | null;
  reserveState: string | null;
  reserveAmountVnd: number | null;
}

export interface CooperationReturnRequest {
  id: string;
  episodeId: string;
  status: Known<Exclude<ReturnStatus, 'NONE'>>;
  /** The technician's own words. */
  reason: string;
  /** What the technician reads. */
  publicNote: string | null;
  /** Staff only. */
  internalNote: string | null;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
  /** Sent back as expectedVersion with a decision. */
  version: number;
}

export interface CooperationEpisode {
  episodeId: string;
  receiptNo: string;
  confirmedAt: string;
  reasonCode: string;
  reasonText: string | null;
  policyVersion: string;
  obligationsAtConfirm: Obligations | null;
  obligationsClearedAt: string | null;
  endedAt: string | null;
  reserve: ExitReserve | null;
  returnRequests: CooperationReturnRequest[];
}

export interface CooperationDetail {
  technicianId: string;
  fullName: string;
  state: Known<'ACTIVE' | 'EXITED'>;
  version: number;
  currentEpisodeId: string | null;
  /** null = could not be read, never "all done". */
  currentObligations: Obligations | null;
  episodes: CooperationEpisode[];
}

export interface CooperationListQuery {
  state?: CooperationState | '';
  returnStatus?: ReturnStatus | '';
  search?: string;
  page?: number;
  limit?: number;
}

export interface CooperationReadOptions {
  signal?: AbortSignal;
}

export interface ReturnDecisionBody {
  decision: ReturnDecision;
  publicNote?: string;
  internalNote?: string;
  expectedVersion: number;
  /** UUID v4, kept for a retry of the same decision. */
  commandId: string;
}

export class CooperationContractError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message: string): never => { throw new CooperationContractError(message); };
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const date = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
const count = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const requiredText = (value: unknown, message: string): string => text(value) ?? invalid(message);

function readObligations(raw: unknown): Obligations | null {
  if (!isRecord(raw)) return null;
  const activeOrders = count(raw.activeOrders);
  const activeWarranties = count(raw.activeWarranties);
  const openClaims = count(raw.openClaims);
  // A partial read is not "nothing left": it is shown as unknown.
  if (activeOrders === null || activeWarranties === null || openClaims === null) return null;
  return { activeOrders, activeWarranties, openClaims, observedAt: date(raw.observedAt) };
}

function readReserve(raw: unknown): ExitReserve | null {
  if (!isRecord(raw)) return null;
  return {
    state: text(raw.state) ?? 'NONE',
    amountVnd: count(raw.amountVnd) ?? 0,
    live: raw.live === true,
    quoteStatus: text(raw.quoteStatus) ?? 'UNKNOWN',
    heldAt: date(raw.heldAt),
    releasedAt: date(raw.releasedAt),
  };
}

function readReturnRequest(raw: unknown): CooperationReturnRequest {
  if (!isRecord(raw)) invalid('Backend returned an invalid return request.');
  const r = raw as Record<string, unknown>;
  const version = count(r.version);
  if (version === null) invalid('Backend returned a return request without a version.');
  return {
    id: requiredText(r.id, 'Backend returned a return request without an id.'),
    episodeId: requiredText(r.episodeId, 'Backend returned a return request without an episode.'),
    status: requiredText(r.status, 'Backend returned a return request without a status.'),
    reason: text(r.reason) ?? '',
    publicNote: text(r.publicNote),
    internalNote: text(r.internalNote),
    decidedBy: text(r.decidedBy),
    createdAt: date(r.createdAt) ?? invalid('Backend returned a return request without a date.'),
    decidedAt: date(r.decidedAt),
    version: version as number,
  };
}

function readListRow(raw: unknown): CooperationListRow {
  if (!isRecord(raw)) invalid('Backend returned an invalid cooperation row.');
  const r = raw as Record<string, unknown>;
  return {
    technicianId: requiredText(r.technicianId, 'Backend returned a cooperation row without a technician.'),
    fullName: text(r.fullName) ?? '',
    episodeId: requiredText(r.episodeId, 'Backend returned a cooperation row without an episode.'),
    receiptNo: text(r.receiptNo) ?? '',
    confirmedAt: date(r.confirmedAt) ?? invalid('Backend returned a cooperation row without an exit date.'),
    endedAt: date(r.endedAt),
    reasonCode: text(r.reasonCode) ?? '',
    obligationsAtConfirm: readObligations(r.obligationsAtConfirm),
    obligationsClearedAt: date(r.obligationsClearedAt),
    returnRequestId: text(r.returnRequestId),
    returnStatus: text(r.returnStatus),
    returnRequestedAt: date(r.returnRequestedAt),
    returnVersion: count(r.returnVersion),
    reserveState: text(r.reserveState),
    reserveAmountVnd: count(r.reserveAmountVnd),
  };
}

function readDetail(raw: unknown): CooperationDetail {
  if (!isRecord(raw)) invalid('Backend returned an invalid cooperation detail.');
  const r = raw as Record<string, unknown>;
  const version = count(r.version);
  if (version === null) invalid('Backend returned a cooperation detail without a version.');
  const episodes = Array.isArray(r.episodes) ? r.episodes : invalid('Backend returned a cooperation detail without episodes.');
  return {
    technicianId: requiredText(r.technicianId, 'Backend returned a cooperation detail without a technician.'),
    fullName: text(r.fullName) ?? '',
    state: text(r.state) ?? 'ACTIVE',
    version: version as number,
    currentEpisodeId: text(r.currentEpisodeId),
    currentObligations: readObligations(r.currentObligations),
    episodes: (episodes as unknown[]).map((item) => {
      if (!isRecord(item)) invalid('Backend returned an invalid exit episode.');
      const e = item as Record<string, unknown>;
      return {
        episodeId: requiredText(e.episodeId, 'Backend returned an exit episode without an id.'),
        receiptNo: text(e.receiptNo) ?? '',
        confirmedAt: date(e.confirmedAt) ?? invalid('Backend returned an exit episode without a date.'),
        reasonCode: text(e.reasonCode) ?? '',
        reasonText: text(e.reasonText),
        policyVersion: text(e.policyVersion) ?? '',
        obligationsAtConfirm: readObligations(e.obligationsAtConfirm),
        obligationsClearedAt: date(e.obligationsClearedAt),
        endedAt: date(e.endedAt),
        reserve: readReserve(e.reserve),
        returnRequests: Array.isArray(e.returnRequests) ? e.returnRequests.map(readReturnRequest) : [],
      };
    }),
  };
}

/** `{ success, data, meta }` from the response interceptor, or the bare body. */
function entity(payload: unknown): unknown {
  return isRecord(payload) && 'data' in payload ? payload.data : payload;
}

export const technicianCooperationApi = {
  async list(query: CooperationListQuery = {}, options: CooperationReadOptions = {}): Promise<PageResult<CooperationListRow>> {
    const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 20) || 20));
    const params: Record<string, string | number> = { page, limit };
    if (query.state) params.state = query.state;
    if (query.returnStatus) params.returnStatus = query.returnStatus;
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    const response = await apiClient.get<unknown>('/service-manager/technician-cooperation', { params, signal: options.signal });
    return readPage(response.data, { page, pageSize: limit }, readListRow);
  },

  async detail(technicianId: string, options: CooperationReadOptions = {}): Promise<CooperationDetail> {
    const response = await apiClient.get<unknown>(
      `/service-manager/technician-cooperation/${encodeURIComponent(technicianId)}`, { signal: options.signal });
    return readDetail(entity(response.data));
  },

  async decide(requestId: string, body: ReturnDecisionBody): Promise<CooperationReturnRequest> {
    const payload: Record<string, unknown> = { decision: body.decision, expectedVersion: body.expectedVersion, commandId: body.commandId };
    const publicNote = body.publicNote?.trim();
    const internalNote = body.internalNote?.trim();
    if (publicNote) payload.publicNote = publicNote;
    if (internalNote) payload.internalNote = internalNote;
    const response = await apiClient.post<unknown>(
      `/service-manager/technician-cooperation/return-requests/${encodeURIComponent(requestId)}/decision`, payload);
    return readReturnRequest(entity(response.data));
  },
};

/** The decision error code, or null. */
export function cooperationErrorCode(error: unknown): string | null {
  const data = isRecord(error) && isRecord(error.response) ? error.response.data : null;
  const code = isRecord(data) && isRecord(data.error) ? data.error.code : null;
  return typeof code === 'string' ? code : null;
}
