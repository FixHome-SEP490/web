// V3 C05 (Backend hoang_sm_r2, docs/V3-C-HOP-TAC-KTV.md): the Service Manager's read of technicians who stopped
// cooperating, and the decision on their return request. Everything except the decision is read only.
// L06: below the staff part, the technician's own client (technicianCooperationSelfApi, /technicians/me/cooperation).
import apiClient from './client';
import { readCountGroup, readPage, type PageResult } from './paging';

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
  /** null: the server sent no usable state. Unknown, never "none". */
  state: Known<'NONE' | 'HELD' | 'RELEASED' | 'OWNER_REVIEW'> | null;
  /** null: unknown, never 0. */
  amountVnd: number | null;
  live: boolean;
  quoteStatus: Known<'NOT_APPLIED' | 'QUOTED' | 'UNKNOWN'>;
  heldAt: string | null;
  releasedAt: string | null;
  /** FINAL F11: the shared security hold this exit uses, null when none. */
  holdId: string | null;
  /** FINAL F11: held on the test ledger (fake money); null when the server did not say and no hold id proves it. */
  sandbox: boolean | null;
}

export type HoldPendingReason = 'ACTIVE_ORDERS' | 'ACTIVE_WARRANTIES' | 'OPEN_CLAIMS' | 'READ_FAILED';

/** FINAL F11: one security hold of a technician, shared by the exits listed in episodeIds. */
export interface SecurityHold {
  id: string;
  ledger: 'SANDBOX' | 'LIVE';
  state: 'HELD' | 'RELEASED';
  amountVnd: number;
  heldAt: string | null;
  releasedAt: string | null;
  /** Why it is still held at the last check; null when released or not checked yet. */
  pendingReason: HoldPendingReason | null;
  lastCheckedAt: string | null;
  reviewRequired: boolean;
  reviewReason: 'AMOUNT_BELOW_POLICY' | null;
  episodeIds: string[];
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
  /** FINAL F11: every security hold, newest first. An older server sends none. */
  securityHolds: SecurityHold[];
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
/** Kept exactly as sent (a policy version goes back to the server), but never blank. */
const verbatim = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null);
const oneOf = <T extends string>(value: unknown, values: readonly T[]): T | null =>
  (values.includes(value as T) ? (value as T) : null);

const QUOTE_STATUSES = ['NOT_APPLIED', 'QUOTED', 'UNKNOWN'] as const;
const PENDING_REASONS = ['ACTIVE_ORDERS', 'ACTIVE_WARRANTIES', 'OPEN_CLAIMS', 'READ_FAILED'] as const;

/**
 * `sandbox` as sent (Backend 0e3c637). Without it, only a test-ledger hold id proves the test ledger; live off alone
 * may just mean "not applied", so the answer is null (unknown): the screen then stays neutral, neither "sổ thử
 * nghiệm" nor "giữ trong ví" (SM UAT L06 review, 23/12/2026).
 */
function sandboxOf(raw: unknown, holdId: string | null = null, live = false): boolean | null {
  if (typeof raw === 'boolean') return raw;
  // FH-13: a hold in the live wallet has an id as well.
  return holdId && !live ? true : null;
}

/** Without a known id, ledger, state and amount the hold is dropped, never guessed. */
function readSecurityHold(raw: unknown): SecurityHold | null {
  if (!isRecord(raw)) return null;
  const id = uuid(raw.id);
  const ledger = oneOf(raw.ledger, ['SANDBOX', 'LIVE'] as const);
  const state = oneOf(raw.state, ['HELD', 'RELEASED'] as const);
  const amountVnd = count(raw.amountVnd);
  if (!id || !ledger || !state || amountVnd === null) return null;
  return {
    id, ledger, state, amountVnd,
    heldAt: date(raw.heldAt),
    releasedAt: date(raw.releasedAt),
    // A released hold has nothing pending, whatever an older row still says.
    pendingReason: state === 'HELD' ? oneOf(raw.pendingReason, PENDING_REASONS) : null,
    lastCheckedAt: date(raw.lastCheckedAt),
    reviewRequired: raw.reviewRequired === true,
    reviewReason: oneOf(raw.reviewReason, ['AMOUNT_BELOW_POLICY'] as const),
    episodeIds: Array.isArray(raw.episodeIds) ? raw.episodeIds.flatMap((item) => { const v = uuid(item); return v ? [v] : []; }) : [],
  };
}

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
  const live = raw.live === true;
  return {
    // A missing state or amount is unknown: never "NONE" or 0.
    state: text(raw.state),
    amountVnd: count(raw.amountVnd),
    live,
    quoteStatus: text(raw.quoteStatus) ?? 'UNKNOWN',
    heldAt: date(raw.heldAt),
    releasedAt: date(raw.releasedAt),
    holdId: uuid(raw.holdId),
    sandbox: sandboxOf(raw.sandbox, uuid(raw.holdId), live),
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
    securityHolds: Array.isArray(r.securityHolds)
      ? r.securityHolds.flatMap((item) => { const hold = readSecurityHold(item); return hold ? [hold] : []; })
      : [],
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

  /** FH-10: numbers of the filter cards for one search, over every page. */
  async counts(search = '') {
    const text = search.trim().slice(0, 100);
    const response = await apiClient.get<unknown>('/service-manager/technician-cooperation/counts', { params: text ? { search: text } : {} });
    const data = entity(response.data);
    const group = (key: string) => (isRecord(data) ? data[key] : null);
    return {
      state: readCountGroup(group('state'), ['all', 'EXITED', 'RETURNED']),
      returnStatus: readCountGroup(group('returnStatus'), ['all', 'NONE', 'REQUESTED', 'NEEDS_INFO', 'APPROVED', 'REJECTED']),
    };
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

/** The server's own sentence for a cooperation error (data.error.message), or null when it sent none. */
export function cooperationErrorMessage(error: unknown): string | null {
  const data = isRecord(error) && isRecord(error.response) ? error.response.data : null;
  const message = isRecord(data) && isRecord(data.error) ? data.error.message : null;
  return typeof message === 'string' && message.trim() ? message.trim() : null;
}

// ── L06: the technician's own side (TECHNICIAN role, /technicians/me/cooperation) ──────────────────────────────────
// Stop in two steps (preview, then confirm with a server receipt) and ask to come back. The server decides every right
// and condition; the client reads its capability flags. Data in the wrong shape is dropped as unknown, never guessed.

export const EXIT_REASON_CODES = ['TEMPORARY_BREAK', 'CHANGE_JOB', 'OTHER'] as const;
export type ExitReasonCode = typeof EXIT_REASON_CODES[number];
export type SelfCooperationState = 'ACTIVE' | 'EXITED';
export type ReserveState = 'NONE' | 'HELD' | 'RELEASED' | 'OWNER_REVIEW';
export type ReserveQuoteStatus = typeof QUOTE_STATUSES[number];
export type SelfReturnStatus = Exclude<ReturnStatus, 'NONE'>;

/** Versioned exit terms, shown as the server sends them. */
export interface CooperationTerms {
  version: string;
  /** Set on a test version, e.g. "Môi trường kiểm thử". */
  environmentLabel: string | null;
  title: string;
  sections: { title: string; body: string }[];
  /** The sentence the technician ticks before confirming. */
  confirmStatement: string;
}

export interface ExitReceiptReserve {
  state: ReserveState;
  amountVnd: number;
  live: boolean;
  quoteStatus: ReserveQuoteStatus;
  heldAt: string | null;
  releasedAt: string | null;
  holdId: string | null;
  /** Test ledger (fake money); null when unknown (show neutral). */
  sandbox: boolean | null;
}

export interface ExitReceipt {
  episodeId: string;
  receiptNo: string;
  confirmedAt: string;
  reasonCode: ExitReasonCode | null;
  reasonText: string | null;
  policyVersion: string;
  /** null: unknown, never "nothing left". */
  obligationsAtConfirm: Obligations | null;
  obligationsClearedAt: string | null;
  endedAt: string | null;
  /** null: no reserve, or one the server sent without a known state and amount. */
  reserve: ExitReceiptReserve | null;
}

/** The technician's view of a return request (no internal note). */
export interface ReturnRequestView {
  id: string;
  episodeId: string;
  status: SelfReturnStatus;
  reason: string;
  /** What FixHome wrote back. */
  publicNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  version: number;
}

export interface PastReceipt {
  episodeId: string;
  receiptNo: string;
  confirmedAt: string;
  endedAt: string | null;
}

export interface CooperationMine {
  state: SelfCooperationState;
  /** null: unknown. */
  version: number | null;
  policyVersion: string;
  /** null: no usable terms, so the UI keeps confirming locked. */
  terms: CooperationTerms | null;
  exitEnabled: boolean;
  /** Only true when the server says so and the state allows it. */
  canStartExit: boolean;
  canRequestReturn: boolean;
  currentReceipt: ExitReceipt | null;
  /** null: could not be read, never "all done". */
  currentObligations: Obligations | null;
  returnRequest: ReturnRequestView | null;
  hasOpenReturnRequest: boolean;
  /** Balance needed to take jobs (not the security hold). null: unknown, never 0. */
  jobMinimumBalanceVnd: number | null;
  /** The HELD hold, else the latest one; null when none or unreadable. */
  securityHold: SecurityHold | null;
  pastReceipts: PastReceipt[];
}

export const OBLIGATION_KINDS = ['ORDER', 'CLAIM', 'WARRANTY'] as const;
export type ObligationKind = typeof OBLIGATION_KINDS[number];

/** SM-07: one old job, warranty or open claim. The server decides whether it can be opened and whether it can be acted on. */
export interface ObligationItem {
  kind: ObligationKind;
  orderId: string;
  orderCode: string | null;
  claimId: string | null;
  status: string;
  /** The appointment (ORDER, own CLAIM) or the last warranty day (WARRANTY); null when there is none. */
  dueAt: string | null;
  coverages: { id: string; label: string; status: string; expiresAt: string | null }[];
  canOpen: boolean;
  readOnly: boolean;
  blockedReason: string | null;
}

export interface ObligationPage extends PageResult<ObligationItem> {
  /** Read by the server at the same moment as the rows. */
  counts: Obligations;
  /** The server's own confirmation that nothing is left ("Đã thanh lý"); null until then. */
  clearedAt: string | null;
}

export interface ExitPreviewReserve {
  status: ReserveQuoteStatus;
  amountVnd: number;
  live: boolean;
  /** Whether the wallet covers it; null when not quoted. */
  sufficient: boolean | null;
  /** Test ledger quote; null when an older server did not send it (show neutral). */
  sandbox: boolean | null;
  /**
   * L06 (Backend 47734de): the HELD hold this exit would share instead of holding anything new. null when none, when an
   * older server did not send it, or when it came in the wrong shape.
   */
  sharedHold: { id: string; amountVnd: number; /** Real or test money; absent on an older server. */ ledger?: 'LIVE' | 'SANDBOX' } | null;
}

export interface ExitPreview {
  previewId: string;
  expiresAt: string;
  /** Sent back unchanged as acceptedPolicyVersion. */
  policyVersion: string;
  terms: CooperationTerms | null;
  reasonCode: ExitReasonCode;
  reasonText: string | null;
  /** null: unknown, never "nothing left". */
  obligations: Obligations | null;
  reserve: ExitPreviewReserve;
}

export interface ExitPreviewInput {
  reasonCode: ExitReasonCode;
  /** Required (5–500 characters) for OTHER; sent only when not blank. */
  reasonText?: string;
}

export interface ExitConfirmInput {
  previewId: string;
  acceptedPolicyVersion: string;
  /** UUID v4, one per press; a retry of the same press reuses it. */
  requestId: string;
}

export interface ReturnRequestInput {
  /** 10–2000 characters. */
  reason: string;
  /** UUID v4, one per press; a retry of the same press reuses it. */
  requestId: string;
  /** L06b guard: the exit shown (currentReceipt.episodeId). Left out when unknown, never sent as null. */
  episodeId?: string;
  /** L06b guard: the version of the return request shown. Left out on a first request. */
  expectedVersion?: number;
  /** L06b guard: the id of the return request shown (versions restart at 0 per request). Left out on a first request. */
  returnRequestId?: string;
}

const SELF_BASE = '/technicians/me/cooperation';
const RESERVE_STATES = ['NONE', 'HELD', 'RELEASED', 'OWNER_REVIEW'] as const;
const SELF_RETURN_STATUSES = ['REQUESTED', 'NEEDS_INFO', 'APPROVED', 'REJECTED'] as const;

/** UUID v4 for requestId: one per user action, reused only to retry that same action. */
export function newCooperationRequestId(): string {
  return globalThis.crypto.randomUUID();
}

/** Terms are usable only when whole: a missing version, title, section or confirm sentence means none. */
function readTerms(raw: unknown): CooperationTerms | null {
  if (!isRecord(raw) || !Array.isArray(raw.sections) || !raw.sections.length) return null;
  const version = verbatim(raw.version);
  const title = verbatim(raw.title);
  const confirmStatement = verbatim(raw.confirmStatement);
  if (!version || !title || !confirmStatement) return null;
  const sections: CooperationTerms['sections'] = [];
  for (const item of raw.sections) {
    const sectionTitle = isRecord(item) ? verbatim(item.title) : null;
    const body = isRecord(item) ? verbatim(item.body) : null;
    // One broken section: what is on screen would not be the version accepted.
    if (!sectionTitle || !body) return null;
    sections.push({ title: sectionTitle, body });
  }
  return { version, environmentLabel: verbatim(raw.environmentLabel), title, sections, confirmStatement };
}

function readReceiptReserve(raw: unknown): ExitReceiptReserve | null {
  if (!isRecord(raw)) return null;
  const state = oneOf(raw.state, RESERVE_STATES);
  const amountVnd = count(raw.amountVnd);
  if (!state || amountVnd === null) return null;
  const live = raw.live === true;
  const status = oneOf(raw.quoteStatus, QUOTE_STATUSES);
  return {
    state, amountVnd, live,
    quoteStatus: status ?? 'UNKNOWN',
    heldAt: date(raw.heldAt),
    releasedAt: date(raw.releasedAt),
    holdId: uuid(raw.holdId),
    sandbox: sandboxOf(raw.sandbox, uuid(raw.holdId), live),
  };
}

function readReceipt(raw: unknown): ExitReceipt | null {
  if (!isRecord(raw)) return null;
  const episodeId = uuid(raw.episodeId);
  const receiptNo = verbatim(raw.receiptNo);
  const confirmedAt = date(raw.confirmedAt);
  if (!episodeId || !receiptNo || !confirmedAt) return null;
  return {
    episodeId, receiptNo, confirmedAt,
    reasonCode: oneOf(raw.reasonCode, EXIT_REASON_CODES),
    reasonText: verbatim(raw.reasonText),
    policyVersion: verbatim(raw.policyVersion) ?? '',
    obligationsAtConfirm: readObligations(raw.obligationsAtConfirm),
    obligationsClearedAt: date(raw.obligationsClearedAt),
    endedAt: date(raw.endedAt),
    reserve: readReceiptReserve(raw.reserve),
  };
}

function readReturnView(raw: unknown): ReturnRequestView | null {
  if (!isRecord(raw)) return null;
  const id = uuid(raw.id);
  const episodeId = uuid(raw.episodeId);
  const status = oneOf(raw.status, SELF_RETURN_STATUSES);
  const version = count(raw.version);
  const createdAt = date(raw.createdAt);
  if (!id || !episodeId || !status || version === null || !createdAt) return null;
  return {
    id, episodeId, status,
    reason: typeof raw.reason === 'string' ? raw.reason : '',
    publicNote: verbatim(raw.publicNote),
    createdAt,
    decidedAt: date(raw.decidedAt),
    version,
  };
}

function readMine(raw: unknown): CooperationMine {
  if (!isRecord(raw)) invalid('Backend returned an invalid cooperation state.');
  const r = raw as Record<string, unknown>;
  const state = oneOf(r.state, ['ACTIVE', 'EXITED'] as const) ?? invalid('Backend returned an invalid cooperation state.');
  return {
    state,
    version: count(r.version),
    policyVersion: verbatim(r.policyVersion) ?? '',
    terms: readTerms(r.terms),
    exitEnabled: r.exitEnabled === true,
    // An action opens only when the server says so and the state matches.
    canStartExit: r.canStartExit === true && state === 'ACTIVE',
    canRequestReturn: r.canRequestReturn === true && state === 'EXITED',
    currentReceipt: readReceipt(r.currentReceipt),
    currentObligations: readObligations(r.currentObligations),
    returnRequest: readReturnView(r.returnRequest),
    hasOpenReturnRequest: r.hasOpenReturnRequest === true,
    jobMinimumBalanceVnd: count(r.jobMinimumBalanceVnd),
    securityHold: readSecurityHold(r.securityHold),
    pastReceipts: Array.isArray(r.pastReceipts) ? r.pastReceipts.flatMap((item): PastReceipt[] => {
      if (!isRecord(item)) return [];
      const episodeId = uuid(item.episodeId);
      const receiptNo = verbatim(item.receiptNo);
      const confirmedAt = date(item.confirmedAt);
      return episodeId && receiptNo && confirmedAt ? [{ episodeId, receiptNo, confirmedAt, endedAt: date(item.endedAt) }] : [];
    }) : [],
  };
}

function readPreview(raw: unknown): ExitPreview {
  const message = 'Backend returned an invalid exit preview.';
  if (!isRecord(raw) || !isRecord(raw.reserve)) invalid(message);
  const r = raw as Record<string, unknown>;
  const q = r.reserve as Record<string, unknown>;
  const previewId = uuid(r.previewId);
  const expiresAt = date(r.expiresAt);
  const policyVersion = verbatim(r.policyVersion);
  const reasonCode = oneOf(r.reasonCode, EXIT_REASON_CODES);
  const status = oneOf(q.status, QUOTE_STATUSES);
  const amountVnd = count(q.amountVnd);
  // Confirming binds to this preview: without these the technician cannot see what they accept.
  if (!previewId || !expiresAt || !policyVersion || !reasonCode || !status || amountVnd === null) invalid(message);
  const live = q.live === true;
  return {
    previewId: previewId as string,
    expiresAt: expiresAt as string,
    policyVersion: policyVersion as string,
    terms: readTerms(r.terms),
    reasonCode: reasonCode as ExitReasonCode,
    reasonText: verbatim(r.reasonText),
    obligations: readObligations(r.obligations),
    reserve: {
      status: status as ReserveQuoteStatus,
      amountVnd: amountVnd as number,
      live,
      sufficient: typeof q.sufficient === 'boolean' ? q.sufficient : null,
      sandbox: sandboxOf(q.sandbox),
      sharedHold: readSharedHold(q.sharedHold),
    },
  };
}

function readObligationItem(raw: unknown): ObligationItem {
  const r = isRecord(raw) ? raw : invalid('Backend returned an invalid obligation.');
  const kind = oneOf(r.kind, OBLIGATION_KINDS) ?? invalid('Backend returned an unknown obligation.');
  return {
    kind,
    orderId: requiredText(r.orderId, 'Backend returned an obligation without an order.'),
    orderCode: text(r.orderCode),
    claimId: uuid(r.claimId),
    status: text(r.status) ?? '',
    dueAt: date(r.dueAt),
    coverages: Array.isArray(r.coverages) ? r.coverages.filter(isRecord).map((c, index) => ({
      id: text(c.id) ?? String(index), label: text(c.label) ?? 'Bảo hành dịch vụ', status: text(c.status) ?? '', expiresAt: date(c.expiresAt) })) : [],
    canOpen: r.canOpen === true,
    // Only an explicit false gives back the right to act.
    readOnly: r.readOnly !== false,
    blockedReason: text(r.blockedReason),
  };
}

/** A shared hold is usable only with a known id and amount; anything else is none (null), never a guess. */
function readSharedHold(raw: unknown): ExitPreviewReserve['sharedHold'] {
  if (!isRecord(raw)) return null;
  const id = uuid(raw.id);
  const amountVnd = typeof raw.amountVnd === 'number' ? count(raw.amountVnd) : null;
  const ledger = oneOf(raw.ledger, ['LIVE', 'SANDBOX'] as const);
  return id && amountVnd !== null ? { id, amountVnd, ...(ledger ? { ledger } : {}) } : null;
}

/** A replayed command (same requestId) says so in meta. */
const replayedOf = (payload: unknown): boolean => isRecord(payload) && isRecord(payload.meta) && payload.meta.replayed === true;

/**
 * Errors: read the code with cooperationErrorCode. 409: COOPERATION_EXIT_DISABLED, COOPERATION_ALREADY_EXITED,
 * COOPERATION_PREVIEW_STALE, COOPERATION_COMMAND_REUSED, COOPERATION_RETURN_OPEN.
 */
export const technicianCooperationSelfApi = {
  /** State, receipt, return request and capabilities. A plain client read every time, never the query cache. */
  async getMine(options: CooperationReadOptions = {}): Promise<CooperationMine> {
    const response = await apiClient.get<unknown>(SELF_BASE, { signal: options.signal });
    return readMine(entity(response.data));
  },

  /** SM-07: the obligations themselves. A body without readable rows or counts is an error, never an empty list. */
  async obligations(query: { kind?: ObligationKind | null; page?: number; limit?: number } = {}, options: CooperationReadOptions = {}): Promise<ObligationPage> {
    const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
    const limit = Math.min(50, Math.max(1, Math.trunc(query.limit ?? 10) || 10));
    const response = await apiClient.get<unknown>(`${SELF_BASE}/obligations`, {
      params: { page, limit, ...(query.kind ? { kind: query.kind } : {}) }, signal: options.signal });
    const body = isRecord(response.data) ? response.data : {};
    const meta = isRecord(body.meta) ? body.meta : {};
    const counts = readObligations(meta.obligations);
    if (!Array.isArray(body.data) || !counts) throw new CooperationContractError('Backend returned an invalid obligations page.');
    return { ...readPage(body, { page, pageSize: limit }, readObligationItem), counts, clearedAt: date(meta.obligationsClearedAt) };
  },

  /** Step 1: what stopping now means. No effect; expires on the server. */
  async preview(input: ExitPreviewInput): Promise<ExitPreview> {
    const body: Record<string, unknown> = { reasonCode: input.reasonCode };
    const reasonText = input.reasonText?.trim();
    // The server rejects unknown fields and a blank reasonText.
    if (reasonText) body.reasonText = reasonText;
    const response = await apiClient.post<unknown>(`${SELF_BASE}/exit-preview`, body);
    return readPreview(entity(response.data));
  },

  /** Step 2: confirm and get the receipt. The same requestId returns the same receipt (replayed). */
  async confirm(input: ExitConfirmInput): Promise<{ receipt: ExitReceipt; replayed: boolean }> {
    const response = await apiClient.post<unknown>(`${SELF_BASE}/exit-confirm`, {
      previewId: input.previewId, acceptedPolicyVersion: input.acceptedPolicyVersion, requestId: input.requestId });
    const receipt = readReceipt(entity(response.data)) ?? invalid('Backend returned an invalid exit receipt.');
    return { receipt, replayed: replayedOf(response.data) };
  },

  async receipt(episodeId: string, options: CooperationReadOptions = {}): Promise<ExitReceipt> {
    const response = await apiClient.get<unknown>(`${SELF_BASE}/receipts/${encodeURIComponent(episodeId)}`, { signal: options.signal });
    const receipt = readReceipt(entity(response.data)) ?? invalid('Backend returned an invalid exit receipt.');
    // Another exit's receipt must never be shown as the one asked for.
    if (receipt.episodeId.toLowerCase() !== episodeId.toLowerCase()) invalid('Backend returned a receipt for another exit.');
    return receipt;
  },

  /** Ask to come back; answering NEEDS_INFO sends again. The same requestId returns the same request (replayed). */
  async requestReturn(input: ReturnRequestInput): Promise<{ request: ReturnRequestView; replayed: boolean }> {
    const body: Record<string, unknown> = { reason: input.reason.trim(), requestId: input.requestId };
    // L06b guard (backend 4eeb595/84e9499): a mismatch is refused with 409 COOPERATION_VERSION_CHANGED and nothing is
    // written. A missing value leaves its key out: the server never gets null.
    if (typeof input.episodeId === 'string' && input.episodeId) body.episodeId = input.episodeId;
    if (Number.isInteger(input.expectedVersion) && (input.expectedVersion as number) >= 0) body.expectedVersion = input.expectedVersion;
    if (typeof input.returnRequestId === 'string' && input.returnRequestId) body.returnRequestId = input.returnRequestId;
    const response = await apiClient.post<unknown>(`${SELF_BASE}/return-requests`, body);
    const request = readReturnView(entity(response.data)) ?? invalid('Backend returned an invalid return request.');
    return { request, replayed: replayedOf(response.data) };
  },
};
