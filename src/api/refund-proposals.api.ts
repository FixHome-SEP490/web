// D3 (Backend 56203c5, contract "D3 · Hoàn tiền hai người"): one service manager proposes a wallet refund on a support
// case, an Admin approves (PO 24/12/2026) (the refund runs then) or rejects. Reads are strict: a row without its id, case or a known
// status is refused; any other field that is missing or of the wrong type reads as null, never as a guess.
import apiClient from './client';

export const REFUND_PROPOSAL_STATUSES = ['PENDING', 'EXECUTED', 'REJECTED', 'WITHDRAWN', 'EXPIRED', 'FAILED'] as const;
export type RefundProposalStatus = (typeof REFUND_PROPOSAL_STATUSES)[number];
export const REFUND_LIABLE_PARTIES = ['technician', 'customer', 'platform', 'shared'] as const;
export type RefundLiableParty = (typeof REFUND_LIABLE_PARTIES)[number];
/** Most rows the approver queue returns in one page (server cap). */
export const REFUND_QUEUE_MAX_LIMIT = 50;

export interface RefundProposalCapabilities {
  canWithdraw: boolean;
  canApprove: boolean;
  canReject: boolean;
}

export interface RefundProposal {
  id: string;
  caseId: string;
  status: RefundProposalStatus;
  amountVnd: number | null;
  grossRefundVnd: number | null;
  funded: boolean | null;
  liableParty: RefundLiableParty | null;
  reason: string | null;
  invoiceGrandTotalVnd: number | null;
  refundedBeforeVnd: number | null;
  remainingRefundableVnd: number | null;
  proposedBy: string | null;
  /** BE 4f747c7: display name only (no phone or email); null when the server did not send it. */
  proposedByName: string | null;
  proposedAt: string | null;
  expiresAt: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  failureCode: string | null;
  customerWalletTransactionId: string | null;
  /** Only what the server says this account may do; a missing flag is false. */
  capabilities: RefundProposalCapabilities;
}

/**
 * BE 4f747c7 `GET /support/cases/:id/refund-proposals/context`: what the propose form needs before any proposal. Read
 * only; the propose command checks everything again. No invoice: `invoiceId` null and every amount null.
 */
export interface RefundContext {
  invoiceId: string | null;
  invoicePaid: boolean;
  hasVoucher: boolean;
  invoiceGrandTotalVnd: number | null;
  refundedBeforeVnd: number | null;
  pendingProposedVnd: number | null;
  /** Null with a voucher (the gross limit applies instead). */
  remainingRefundableVnd: number | null;
  grossRefund: { originalGrossVnd: number | null; refundedGrossVnd: number | null; maxGrossRefundVnd: number | null } | null;
}

/** What the case page needs from its refund block: whether the list was read, a live proposal, any proposal at all. */
export interface RefundPanelState {
  known: boolean;
  live: boolean;
  any: boolean;
}

export interface RefundProposalPage {
  items: RefundProposal[];
  page: number;
  limit: number;
  /** Pending proposals across every page, only when the server sent it. */
  total: number | null;
}

export type RefundReceiptKind = 'REFUND_PROPOSED' | 'REFUND_EXECUTED' | 'REFUND_REJECTED' | 'REFUND_WITHDRAWN';

export interface RefundReceipt {
  kind: RefundReceiptKind;
  commandId: string;
  proposalId: string;
  caseId: string;
  status: RefundProposalStatus | null;
  amountVnd: number | null;
  customerWalletTransactionId: string | null;
  caseWorkflowVersion: number | null;
  at: string | null;
  replayed: boolean;
}

export interface ProposeRefundPayload {
  commandId: string;
  expectedVersion: number;
  amount: number;
  grossRefundVnd?: number;
  liableParty: RefundLiableParty;
  reason: string;
}

export class RefundProposalContractError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message: string): never => {
  throw new RefundProposalContractError(message);
};
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECEIPT_KINDS: readonly RefundReceiptKind[] = ['REFUND_PROPOSED', 'REFUND_EXECUTED', 'REFUND_REJECTED', 'REFUND_WITHDRAWN'];

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const date = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
const money = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
const oneOf = <T extends string>(value: unknown, choices: readonly T[]): T | null =>
  (typeof value === 'string' && (choices as readonly string[]).includes(value) ? (value as T) : null);

function unwrap(body: unknown, message: string): { data: unknown; meta: unknown } {
  if (!isRecord(body) || body.success !== true || !('data' in body)) invalid(message);
  const record = body as Record<string, unknown>;
  return { data: record.data, meta: record.meta };
}

export function normalizeRefundProposal(raw: unknown): RefundProposal {
  const message = 'Backend returned an invalid refund proposal.';
  if (!isRecord(raw)) return invalid(message);
  const id = str(raw.id);
  const caseId = str(raw.caseId);
  const status = oneOf(raw.status, REFUND_PROPOSAL_STATUSES);
  if (!id || !caseId || !status) return invalid(message);
  const caps = isRecord(raw.capabilities) ? raw.capabilities : {};
  return {
    id, caseId, status,
    amountVnd: money(raw.amountVnd),
    grossRefundVnd: money(raw.grossRefundVnd),
    funded: typeof raw.funded === 'boolean' ? raw.funded : null,
    liableParty: oneOf(raw.liableParty, REFUND_LIABLE_PARTIES),
    reason: str(raw.reason),
    invoiceGrandTotalVnd: money(raw.invoiceGrandTotalVnd),
    refundedBeforeVnd: money(raw.refundedBeforeVnd),
    remainingRefundableVnd: money(raw.remainingRefundableVnd),
    proposedBy: str(raw.proposedBy),
    proposedByName: str(raw.proposedByName),
    proposedAt: date(raw.proposedAt),
    expiresAt: date(raw.expiresAt),
    decidedBy: str(raw.decidedBy),
    decidedByName: str(raw.decidedByName),
    decidedAt: date(raw.decidedAt),
    decisionNote: str(raw.decisionNote),
    failureCode: str(raw.failureCode),
    customerWalletTransactionId: str(raw.customerWalletTransactionId),
    capabilities: {
      canWithdraw: caps.canWithdraw === true,
      canApprove: caps.canApprove === true,
      canReject: caps.canReject === true,
    },
  };
}

export function normalizeRefundReceipt(body: unknown, expectedCommandId: string): RefundReceipt {
  const message = 'Backend returned an invalid refund receipt.';
  const { data, meta } = unwrap(body, message);
  const raw = isRecord(data) && isRecord(data.receipt) ? data.receipt : invalid(message);
  const kind = oneOf(raw.kind, RECEIPT_KINDS);
  const proposalId = str(raw.proposalId);
  const caseId = str(raw.caseId);
  if (raw.commandId !== expectedCommandId || !kind || !proposalId || !caseId) return invalid(message);
  const version = raw.caseWorkflowVersion;
  return {
    kind, commandId: expectedCommandId, proposalId, caseId,
    status: oneOf(raw.status, REFUND_PROPOSAL_STATUSES),
    amountVnd: money(raw.amountVnd),
    customerWalletTransactionId: str(raw.customerWalletTransactionId),
    caseWorkflowVersion: typeof version === 'number' && Number.isSafeInteger(version) && version >= 0 ? version : null,
    at: date(raw.at),
    replayed: isRecord(meta) && meta.replayed === true,
  };
}

/** What the screen does after a refund command failed (contract D3 error list). */
export type RefundCommandFailure =
  | 'stale' | 'execution_failed' | 'busy' | 'forbidden' | 'version_changed' | 'not_owner' | 'unavailable'
  | 'command_reused' | 'not_found' | 'invalid' | 'conflict' | 'retryable';

/** Reads `response.data.error.code` and the HTTP status, never the message. */
export function refundCommandFailure(failure: unknown): RefundCommandFailure {
  const response = isRecord(failure) && isRecord(failure.response) ? failure.response : null;
  const status = response && typeof response.status === 'number' ? response.status : undefined;
  const data = response && isRecord(response.data) ? response.data : {};
  const code = isRecord(data.error) && typeof data.error.code === 'string' ? data.error.code : '';
  if (code === 'REFUND_PROPOSAL_STALE') return 'stale';
  if (code === 'REFUND_EXECUTION_FAILED') return 'execution_failed';
  if (code === 'SUPPORT_CASE_VERSION_CHANGED') return 'version_changed';
  if (code === 'SUPPORT_CASE_NOT_OWNER') return 'not_owner';
  if (code === 'SUPPORT_ACTION_UNAVAILABLE') return 'unavailable';
  if (code === 'SUPPORT_COMMAND_REUSED') return 'command_reused';
  if (status === 503) return 'busy';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 400 || status === 422) return 'invalid';
  if (status === 409) return 'conflict';
  return 'retryable';
}

function assertId(value: string, label: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(`A ${label} id is required.`);
  return value.trim();
}

function assertCommandId(commandId: string): void {
  if (!UUID_V4.test(commandId)) invalid('A refund command needs a UUID v4 commandId.');
}

const casePath = (caseId: string) => `/support/cases/${encodeURIComponent(assertId(caseId, 'case'))}/refund-proposals`;
const proposalPath = (caseId: string, proposalId: string, action: 'approve' | 'reject' | 'withdraw') =>
  `${casePath(caseId)}/${encodeURIComponent(assertId(proposalId, 'proposal'))}/${action}`;

export const refundProposalsApi = {
  /** The case's proposals, newest first. */
  async listForCase(caseId: string): Promise<RefundProposal[]> {
    const response = await apiClient.get<unknown>(casePath(caseId));
    const { data } = unwrap(response.data, 'Backend returned an invalid refund proposal list.');
    if (!Array.isArray(data)) return invalid('Backend returned an invalid refund proposal list.');
    return data.map(normalizeRefundProposal);
  },

  /** The propose form's invoice figures (voucher or not, what is still refundable). */
  async context(caseId: string): Promise<RefundContext> {
    const response = await apiClient.get<unknown>(`${casePath(caseId)}/context`);
    const { data } = unwrap(response.data, 'Backend returned an invalid refund context.');
    if (!isRecord(data)) return invalid('Backend returned an invalid refund context.');
    const gross = isRecord(data.grossRefund) ? data.grossRefund : null;
    return {
      invoiceId: str(data.invoiceId),
      invoicePaid: data.invoicePaid === true,
      hasVoucher: data.hasVoucher === true,
      invoiceGrandTotalVnd: money(data.invoiceGrandTotalVnd),
      refundedBeforeVnd: money(data.refundedBeforeVnd),
      pendingProposedVnd: money(data.pendingProposedVnd),
      remainingRefundableVnd: money(data.remainingRefundableVnd),
      grossRefund: gross ? {
        originalGrossVnd: money(gross.originalGrossVnd),
        refundedGrossVnd: money(gross.refundedGrossVnd),
        maxGrossRefundVnd: money(gross.maxGrossRefundVnd),
      } : null,
    };
  },

  /** The approver's queue: pending and still in time, oldest first. */
  async queue(query: { page?: number; limit?: number } = {}): Promise<RefundProposalPage> {
    const page = Number.isSafeInteger(query.page) && (query.page as number) >= 1 ? (query.page as number) : 1;
    const asked = Number.isSafeInteger(query.limit) && (query.limit as number) >= 1 ? (query.limit as number) : 20;
    const limit = Math.min(asked, REFUND_QUEUE_MAX_LIMIT);
    const response = await apiClient.get<unknown>('/support/refund-proposals', { params: { page, limit } });
    const { data, meta } = unwrap(response.data, 'Backend returned an invalid refund queue.');
    if (!Array.isArray(data)) return invalid('Backend returned an invalid refund queue.');
    const m = isRecord(meta) ? meta : {};
    const total = typeof m.total === 'number' && Number.isSafeInteger(m.total) && m.total >= 0 ? m.total : null;
    return {
      items: data.map(normalizeRefundProposal),
      page: typeof m.page === 'number' && Number.isSafeInteger(m.page) && m.page >= 1 ? m.page : page,
      limit: typeof m.limit === 'number' && Number.isSafeInteger(m.limit) && m.limit >= 1 ? m.limit : limit,
      total,
    };
  },

  async propose(caseId: string, payload: ProposeRefundPayload): Promise<RefundReceipt> {
    assertCommandId(payload.commandId);
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (!Number.isSafeInteger(payload.expectedVersion) || payload.expectedVersion < 0
      || !Number.isSafeInteger(payload.amount) || payload.amount < 0
      || (payload.grossRefundVnd !== undefined && (!Number.isSafeInteger(payload.grossRefundVnd) || payload.grossRefundVnd < 1))
      || !(REFUND_LIABLE_PARTIES as readonly string[]).includes(payload.liableParty)
      || reason.length < 10 || reason.length > 2000) {
      invalid('Invalid refund proposal payload.');
    }
    const body: Record<string, unknown> = {
      commandId: payload.commandId, expectedVersion: payload.expectedVersion, amount: payload.amount,
      liableParty: payload.liableParty, reason, evidenceRefs: [],
    };
    if (payload.grossRefundVnd !== undefined) body.grossRefundVnd = payload.grossRefundVnd;
    const response = await apiClient.post<unknown>(casePath(caseId), body);
    return normalizeRefundReceipt(response.data, payload.commandId);
  },

  async approve(caseId: string, proposalId: string, commandId: string): Promise<RefundReceipt> {
    assertCommandId(commandId);
    const response = await apiClient.post<unknown>(proposalPath(caseId, proposalId, 'approve'), { commandId });
    return normalizeRefundReceipt(response.data, commandId);
  },

  async reject(caseId: string, proposalId: string, commandId: string, note: string): Promise<RefundReceipt> {
    assertCommandId(commandId);
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length < 10 || text.length > 500) invalid('A rejection note needs 10 to 500 characters.');
    const response = await apiClient.post<unknown>(proposalPath(caseId, proposalId, 'reject'), { commandId, note: text });
    return normalizeRefundReceipt(response.data, commandId);
  },

  async withdraw(caseId: string, proposalId: string, commandId: string): Promise<RefundReceipt> {
    assertCommandId(commandId);
    const response = await apiClient.post<unknown>(proposalPath(caseId, proposalId, 'withdraw'), { commandId });
    return normalizeRefundReceipt(response.data, commandId);
  },
};

/** A proposal that still waits for a decision and has not passed its deadline (an unreadable deadline counts as live). */
export function isLivePendingRefund(row: Pick<RefundProposal, 'status' | 'expiresAt'>, now = Date.now()): boolean {
  if (row.status !== 'PENDING') return false;
  const deadline = row.expiresAt ? Date.parse(row.expiresAt) : NaN;
  return !Number.isFinite(deadline) || deadline > now;
}
