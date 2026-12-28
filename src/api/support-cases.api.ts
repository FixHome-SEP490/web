import apiClient from './client';
import type { PaginationMeta } from '../types';
import { readGuarantee, type GuaranteeView } from '../utils/guarantee';
import { readCaseTarget, readGuaranteeReview, readQuoteDisputeDetail, type CaseTarget, type GuaranteeReview, type QuoteDisputeDetail } from './quote-dispute.api';

export type SupportCaseType =
  | 'matching_exhausted'
  | 'arrival_abnormal'
  | 'technician_delay'
  | 'cash_non_response'
  | 'cash_mismatch'
  | 'cancellation_review'
  | 'parts_dispute'
  | 'warranty_dispute'
  | 'mid_job_interruption'
  | 'property_damage'
  | 'quality'
  | 'pricing_dispute'
  /** A reported or refused quotation the manager concludes on. */
  | 'quote_dispute'
  | 'conduct'
  | 'other'
  | 'technician_replacement';

export type SupportCaseStatus = 'open' | 'in_review' | 'resolved' | 'rejected';
export type SupportCaseFinalStatus = 'resolved' | 'rejected';
export type SupportCaseRequestIntent = 'stop_or_replace';
export type ResolutionExecutionKind = 'NOT_RECORDED' | 'DECISION_RECORDED' | 'DOMAIN_ACTION_EXECUTED' | 'EXECUTION_NOT_VERIFIED' | 'ESCALATED_ADMIN';
export type TechnicianReportReasonClass = 'technician_skill_gap' | 'non_technician_exception';
export type TechnicianReportReasonCode =
  | 'skill_gap'
  | 'device_too_old'
  | 'severe_damage'
  | 'no_compatible_part'
  | 'manufacturer_warranty_or_workshop'
  | 'customer_absent'
  | 'customer_unreachable'
  | 'customer_cancelled'
  | 'dispute_or_other';
export type TechnicianResponsibility = 'pending' | 'technician_fault' | 'no_technician_fault' | 'inconclusive';
/** How a manager-opened case came in (B1). Null on cases opened by a customer, a technician or the system. */
export type SupportCaseContactSource = 'customer_call' | 'technician_call' | 'manager_initiated' | 'other';
export const SUPPORT_CASE_CONTACT_SOURCES: readonly SupportCaseContactSource[] = ['customer_call', 'technician_call', 'manager_initiated', 'other'];
/** Case types a manager may open from an order (B1). Types with their own workflow stay out. */
export const MANAGER_OPENABLE_CASE_TYPES = [
  'technician_replacement', 'arrival_abnormal', 'cancellation_review', 'parts_dispute', 'warranty_dispute', 'property_damage',
  'quality', 'pricing_dispute', 'conduct', 'other',
] as const satisfies readonly SupportCaseType[];
export type ManagerOpenableCaseType = (typeof MANAGER_OPENABLE_CASE_TYPES)[number];
/** Who a customer's or technician's case waits for (B2). */
export type MyCaseWaitingOn = 'fixhome' | 'customer' | 'technician' | 'none';
/** Phase 2 (contract SM-R2 giai đoạn 2 §0) adds CONFIRM_PROPOSAL, WAIT_FOR_TECHNICIAN, VIEW_NEW_ORDER. */
export type MyCaseNextStep = 'WAIT_FOR_REVIEW' | 'BEING_HANDLED' | 'CONFIRM_REBOOK' | 'VIEW_RESULT'
  | 'CONFIRM_PROPOSAL' | 'WAIT_FOR_TECHNICIAN' | 'VIEW_NEW_ORDER';

export interface TechnicianReportPayload {
  serviceOrderId: string;
  reasonClass: TechnicianReportReasonClass;
  reasonCode: TechnicianReportReasonCode;
  reason: string;
  evidenceRefs?: string[];
}

export interface TechnicianResponsibilityPayload {
  commandId: string;
  workflowVersion: number;
  decision: Exclude<TechnicianResponsibility, 'pending'>;
  reason: string;
  evidenceRefs?: string[];
}

export interface SupportCaseSummary {
  unreadMessageCount?: number;
  resolutionExecutionKind?: ResolutionExecutionKind;
  needsManualAction?: boolean;
  nextActor?: 'service_manager' | 'admin' | null;
  id: string;
  caseType: SupportCaseType;
  /** SM-03: what a quote dispute is about; missing on every other case. */
  target?: CaseTarget | null;
  status: SupportCaseStatus;
  bookingId?: string | null;
  serviceOrderId?: string | null;
  /** A03 (Backend bff54fe): the order's real code on Console reads; null without an order, missing on older servers. */
  serviceOrderCode?: string | null;
  customerId?: string | null;
  technicianId?: string | null;
  createdByUserId?: string | null;
  assignedManagerId?: string | null;
  reason: string;
  description?: string | null;
  resolutionCode?: string | null;
  resolutionReason?: string | null;
  evidenceRefs?: string[] | null;
  resolvedAt?: string | null;
  isUrgent?: boolean;
  respondBy?: string | null;
  holdCompletion?: boolean;
  requestIntent?: SupportCaseRequestIntent | null;
  workflowVersion?: number;
  reasonClass?: TechnicianReportReasonClass | null;
  reasonCode?: TechnicianReportReasonCode | null;
  responsibility?: TechnicianResponsibility | null;
  responsibilityCommandId?: string | null;
  responsibilityActorId?: string | null;
  responsibilityReason?: string | null;
  responsibilityEvidenceRefs?: string[] | null;
  responsibilityDecidedAt?: string | null;
  liableParty?: string | null;
  amount?: number | null;
  voucherGrossRefundVnd?: number | null;
  contactSource?: SupportCaseContactSource | null;
  /** N01/L03 on staff reads: GENERAL, HISTORICAL_APPEAL or ORDER; missing on an older server. */
  scope?: SupportCaseScope;
  /** N01: topic of a general case; null otherwise. */
  category?: SupportGeneralCategory | null;
  createdAt: string;
  updatedAt: string;
}

export interface MySupportCase {
  id: string;
  caseType: SupportCaseType;
  /** SM-03: what a quote dispute is about; null on every other case. */
  target?: CaseTarget | null;
  status: SupportCaseStatus;
  bookingId: string | null;
  serviceOrderId: string | null;
  reason: string;
  description: string | null;
  resolutionReason: string | null;
  resolutionCode: string | null;
  evidenceRefs: string[] | null;
  isUrgent: boolean;
  respondBy: string | null;
  holdCompletion: boolean;
  requestIntent: SupportCaseRequestIntent | null;
  responsibility?: TechnicianResponsibility | null;
  resolvedAt: string | null;
  /** From the server when it sends it (B2); otherwise derived from the status. */
  waitingOn: MyCaseWaitingOn;
  nextStep: MyCaseNextStep;
  /**
   * B02 (Backend d069f23): the booking whose interruption draft the customer opens. Only with CONFIRM_REBOOK and only
   * when the server could build that draft now; null otherwise and on older servers.
   */
  rebookBookingId: string | null;
  /** C06 (Backend f37a752): the server allows "Gửi yêu cầu tiếp nối" on this case. Missing means no. */
  canFollowUp: boolean;
  /** C06: the closed case this one follows up, when it is a follow-up. */
  parentCaseId: string | null;
  /** B01 (Backend 41d1b22), customer only: the rebook proposal still in force on this case. */
  rebookProposal: MyRebookProposal | null;
  /** B03: the new order, only when nextStep is VIEW_NEW_ORDER. */
  rebookServiceOrderId: string | null;
  /**
   * N01/L03 (Backend 123187d): GENERAL = asked with no order, HISTORICAL_APPEAL = a technician's appeal of a cancelled
   * order, ORDER = every order-flow case. Missing on an older server.
   */
  scope?: SupportCaseScope;
  /** N01: topic of a general case; null otherwise. */
  category?: SupportGeneralCategory | null;
  createdAt: string;
  updatedAt: string;
}

export const SUPPORT_CASE_SCOPES = ['ORDER', 'GENERAL', 'HISTORICAL_APPEAL'] as const;
export type SupportCaseScope = (typeof SUPPORT_CASE_SCOPES)[number];
export const SUPPORT_GENERAL_CATEGORIES = ['account_login', 'profile_kyc', 'app_issue', 'wallet_payment', 'booking_help', 'other'] as const;
export type SupportGeneralCategory = (typeof SUPPORT_GENERAL_CATEGORIES)[number];

/** N01 `POST /support/cases/general`: a case with no order; the message is also the first chat message. */
export interface CreateGeneralCasePayload {
  requestId: string;
  category: SupportGeneralCategory;
  message: string;
}

/** L03 `POST /support/cases/historical-appeals` (technician only). */
export interface CreateHistoricalAppealPayload {
  requestId: string;
  serviceOrderId: string;
  reason: string;
  /** 0 to 3 links from the media upload. Left out of the request when empty, so a server without the field still takes it. */
  evidenceRefs?: string[];
}

/**
 * N01 `GET /support/cases/mine/threads`: one of my cases on my own side, with its newest message and the number of
 * FixHome messages after my read cursor. Newest activity first. The server filters by scope only, never by status.
 */
export interface MySupportThread {
  caseId: string;
  caseType: SupportCaseType;
  /** SM-03: what a quote dispute is about; null on every other case. */
  target?: CaseTarget | null;
  scope: SupportCaseScope;
  category: SupportGeneralCategory | null;
  caseStatus: SupportCaseStatus;
  serviceOrderId: string | null;
  orderCode: string | null;
  bookingId: string | null;
  lastMessage: { id: string; preview: string; createdAt: string; mine: boolean; fromFixHome: boolean } | null;
  unreadCount: number;
  activityAt: string;
}

export interface MySupportThreadQuery {
  page?: number;
  limit?: number;
  scope?: SupportCaseScope;
}

export interface ScopedCaseResult {
  case: MySupportCase;
  /** L03: the open appeal of this order already existed and is returned instead. */
  reused: boolean;
  /** The same requestId and content was sent before (`meta.replayed`). */
  replayed: boolean;
}

export type RebookProposalStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED';

/** What the customer sees of a rebook proposal (never the manager's notes or the decline note). */
export interface MyRebookProposal {
  id: string;
  status: RebookProposalStatus;
  /** Sent back as expectedVersion with accept/decline. */
  version: number;
  publicReason: string;
  proposedAt: string;
  decidedAt: string | null;
  canAccept: boolean;
  canDecline: boolean;
  /**
   * V3 A01 (Backend 07ec0f7): the public reason the customer cannot agree right now (safety hold, technician or
   * manager change). Optional: an older server sends nothing, read as null. Declining stays independent.
   */
  acceptUnavailableReason: string | null;
}

/** The manager's view of the latest proposal of a case (an invalidated one is history). */
export interface WorkbenchRebookProposal {
  id: string;
  status: RebookProposalStatus | 'INVALIDATED';
  version: number;
  proposedAt: string;
  decidedAt: string | null;
  invalidatedReason: string | null;
  declineNote: string | null;
}

export type CloseRebookOutcome = 'REBOOKED' | 'NOT_REBOOKED';

export const CONTACT_PARTIES = ['customer', 'technician'] as const;
export type ContactParty = typeof CONTACT_PARTIES[number];
export const CONTACT_OUTCOMES = ['REACHED', 'NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'CALLBACK_REQUESTED'] as const;
export type ContactOutcome = typeof CONTACT_OUTCOMES[number];

/** C05 (Backend bf750fe): one call the case owner noted. Internal: the customer and the technician never see it. */
export interface SupportContactAttempt {
  id: string;
  party: ContactParty;
  outcome: ContactOutcome;
  callbackAt: string | null;
  note: string | null;
  /** User id of the manager who noted it. */
  recordedBy: string;
  recordedAt: string;
}

export const ADMIN_CONCLUSIONS = ['SUPPORT_MANAGER_PLAN', 'REJECT_REQUEST', 'NEED_MORE_INFO'] as const;
export type AdminConclusion = typeof ADMIN_CONCLUSIONS[number];

/** D02 (Backend dc52e63): the Admin's answer to the latest escalation. Internal to the manager and the Admin. */
export interface SupportAdminResponse {
  conclusion: AdminConclusion;
  note: string;
  respondedAt: string;
  adminName: string | null;
}

/** D01 (Backend 88d827f): the order's completion is held while this pause is in force. Internal to staff. */
export interface SupportSafetyPause {
  id: string;
  pausedAt: string;
  reason: string;
  pausedByName: string | null;
}

export interface RecordContactAttemptPayload {
  commandId: string;
  party: ContactParty;
  outcome: ContactOutcome;
  /** Required exactly with CALLBACK_REQUESTED: in the future, at most 14 days ahead (the server checks). */
  callbackAt?: string;
  note?: string;
}

export interface SupportCommandBase {
  /** UUID v4, one per command; the same id on a retry of the same content. */
  commandId: string;
  expectedVersion: number;
}

export interface MySupportCommandResult {
  receipt: SupportCommandReceipt;
  case: MySupportCase;
}

export interface OpenCaseFromOrderPayload {
  /** UUID v4 made once per form; resend the same id on a retry of the same content. */
  requestId: string;
  serviceOrderId: string;
  caseType: ManagerOpenableCaseType;
  contactSource: SupportCaseContactSource;
  reason: string;
  description?: string;
  isUrgent?: boolean;
}

export interface OpenCaseFromOrderResult {
  case: SupportCaseDetail;
  reused: boolean;
  reusedReason: 'request_replay' | 'open_case' | null;
}

export interface CreateSupportCasePayload {
  caseType: SupportCaseType;
  reason: string;
  description?: string;
  evidenceRefs?: string[];
  bookingId?: string;
  serviceOrderId?: string;
  isUrgent?: boolean;
}

export interface MySupportCaseQuery {
  page?: number;
  limit?: number;
  status?: SupportCaseStatus;
  serviceOrderId?: string;
  /** V3 (Backend 67641ac): the reader's own cases of one booking. An older server refuses the param (400). */
  bookingId?: string;
}

export interface SupportBookingContext {
  id: string;
  status: string;
  customerId: string;
  serviceId: string;
}

export interface SupportServiceOrderContext {
  id: string;
  code: string;
  status: string;
  paymentStatus: string;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
}

export interface SupportInvoiceContext {
  id: string;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  paymentStatus: string;
  issuedAt: string;
  paidAt?: string | null;
}

export interface SupportCashSettlementContext {
  id: string;
  status: string;
  declaredAmount: number;
  confirmedAmount?: number | null;
  declaredAt: string;
  confirmedAt?: string | null;
  technicianNotes?: string | null;
  receiptEvidenceUrl?: string | null;
}

/** What the technician reported about a late order. `currentOrderId` is the job they are still on, never a replacement order. */
export interface SupportTechnicianDelay {
  reasonCode: string | null;
  delayMinutes: number | null;
  noticedAt: string | null;
  decision: string | null;
  currentOrderId: string | null;
  currentOrderCode: string | null;
}

/** SM-06 (Backend b7546a7): who the case is about. Name, status and masked contact are null without user:read_all. */
export interface SupportCaseRequester {
  userId: string;
  role: 'customer' | 'technician' | string;
  fullName: string | null;
  status: string | null;
  emailMasked: string | null;
  phoneMasked: string | null;
}

export interface SupportCaseStaff { id: string; fullName: string | null }

/** SM-06: the latest escalation to an admin; the service manager stays in charge throughout. */
export interface SupportCaseEscalation {
  state: 'WAITING_ADMIN' | 'ANSWERED' | 'CLOSED';
  escalatedAt: string;
  escalatedBy: SupportCaseStaff | null;
  reason: string | null;
  evidenceRefs: string[];
  adminResponse: { conclusion: string; note: string; respondedAt: string; adminName: string | null } | null;
}

export interface SupportCaseDetail extends SupportCaseSummary {
  /** GET /support/cases/:id only. UAT 27/12: these were dropped here, so an admin saw neither the person nor the manager. */
  requester?: SupportCaseRequester | null;
  assignedManager?: SupportCaseStaff | null;
  escalation?: SupportCaseEscalation | null;
  technicianDelay?: SupportTechnicianDelay | null;
  booking?: SupportBookingContext | null;
  serviceOrder?: SupportServiceOrderContext | null;
  invoice?: SupportInvoiceContext | null;
  cashSettlement?: SupportCashSettlementContext | null;
  /** C06 (Backend cca89af): the closed case this one follows up. */
  parentCaseId?: string | null;
  /** C06: follow-up cases of this closed case, oldest first. Only on GET /support/cases/:id. */
  followUpCaseIds?: string[];
  /** quote_dispute cases: the quotation, both reasons and what the manager may conclude. */
  quoteDispute?: QuoteDisputeDetail | null;
  /** cancellation_review cases with a held guarantee. */
  guaranteeReview?: GuaranteeReview | null;
  guarantee?: GuaranteeView | null;
}

export interface FollowUpPayload {
  /** UUID v4, one per intent; the same id on a retry of the same content. */
  commandId: string;
  caseType: SupportCaseType;
  reason: string;
  description?: string;
}

export interface FollowUpResult {
  case: MySupportCase;
  /** The person already had a follow-up open for this case: that one is returned, nothing new was made. */
  reused: boolean;
  /** The server answered an earlier send of the same command. */
  replayed: boolean;
}

const NEXT_ACTIONS = ['CLAIM', 'REVIEW', 'CONTACT_CUSTOMER', 'CHECK_REPLACEMENT', 'ESCALATE',
  'ADMIN_REVIEW', 'TRACK_REBOOK', 'CLOSED', 'READ_ONLY',
  // Phase 2 rebook with the customer's consent (contract §1.5).
  'WAIT_CUSTOMER_DECISION', 'CONTACT_AFTER_DECLINE', 'FOLLOW_UP_REBOOK', 'CONFIRM_AND_CLOSE', 'ADMIN_RESPONDED'] as const;
const STOP_STATES = ['NONE', 'RECORDED', 'STOPPED', 'UNVERIFIED'] as const;
const REBOOK_STATES = ['NOT_APPLICABLE', 'AWAITING_CUSTOMER', 'CONFIRMED', 'UNAVAILABLE'] as const;

export interface SupportWorkbench {
  caseId: string;
  workflowVersion: number;
  assignedManagerId: string | null;
  ownerName: string | null;
  customerName: string | null;
  technicianName: string | null;
  serviceName: string | null;
  scheduledAt: string | null;
  etaUpdatedAt: string | null;
  etaSeconds: number | null;
  evidenceCount: number;
  stopState: typeof STOP_STATES[number];
  verifiedStop: boolean;
  nextAction: typeof NEXT_ACTIONS[number];
  reason: string;
  canEscalate: boolean;
  /** B01 (Backend 41d1b22). Missing on older servers: no proposal and no capability. */
  rebookProposal: WorkbenchRebookProposal | null;
  rebookServiceOrderId: string | null;
  canProposeRebook: boolean;
  canWithdrawProposal: boolean;
  canCloseRebook: boolean;
  canCloseAfterAdmin?: boolean;
  /** C05: the 20 latest calls, newest first. Missing on older servers: none. */
  contactAttempts: SupportContactAttempt[];
  /** C05: the earliest promised callback still in force; null once closed. */
  nextCallbackAt: string | null;
  /** C05: a reminder label only, nothing happens on its own. */
  callbackOverdue: boolean;
  /** D01: the safety pause in force on this case's order, or null. Missing on older servers: none. */
  safetyPause: SupportSafetyPause | null;
  canSafetyPause: boolean;
  canReleaseSafetyPause: boolean;
  /** D02: the Admin's answer to the latest escalation, or null. */
  adminResponse: SupportAdminResponse | null;
  rebook: {
    state: typeof REBOOK_STATES[number];
    targetServiceOrderId: string | null;
    bookingId: string | null;
    visitGroupId: string | null;
    status: string | null;
  };
}

/**
 * Phase 2 command receipt (contract SM-R2 giai đoạn 2 §0): `data = { receipt, case }`. `case` is the caller's own DTO
 * (workbench for staff, mine for the parties) and is read by the slice that sends the command. Slice-specific ids
 * (proposalId, pauseId, attemptId, …) stay in `extra` until that slice reads them.
 */
export interface SupportCommandReceipt {
  commandId: string;
  kind: string;
  caseId: string;
  outcome: string;
  caseVersion: number | null;
  at: string;
  /** The server answered an earlier send of the same command (`meta.replayed`). */
  replayed: boolean;
  extra: Record<string, unknown>;
}

export function normalizeSupportReceipt(payload: unknown, expectedCommandId: string, meta?: unknown): SupportCommandReceipt {
  const message = 'Backend returned an invalid command receipt.';
  if (!isRecord(payload) || !isRecord(payload.receipt)) invalid(message);
  const raw = payload.receipt;
  const { commandId, kind, caseId, outcome, caseVersion, at, ...extra } = raw;
  if (commandId !== expectedCommandId || typeof kind !== 'string' || !kind || typeof caseId !== 'string' || !caseId
    || typeof outcome !== 'string' || typeof at !== 'string' || Number.isNaN(Date.parse(at))) invalid(message);
  if (caseVersion !== undefined && caseVersion !== null
    && (typeof caseVersion !== 'number' || !Number.isSafeInteger(caseVersion) || caseVersion < 0)) invalid(message);
  return {
    commandId, kind, caseId, outcome, at,
    caseVersion: typeof caseVersion === 'number' ? caseVersion : null,
    replayed: isRecord(meta) && meta.replayed === true,
    extra,
  };
}

/** What the screen does after a phase 2 command failed (contract §0 error table). */
export type SupportCommandFailure =
  | 'version_changed' | 'not_owner' | 'unavailable' | 'command_reused'
  | 'forbidden' | 'not_found' | 'invalid' | 'retryable';

/**
 * Reads `response.data.error.code` (Backend f37a752; never the message or details). A 409 without a known code is treated as a
 * changed case. No answer or a server error may have been saved: the same command may be sent again by the person.
 */
export function supportCommandFailure(failure: unknown): SupportCommandFailure {
  const response = isRecord(failure) && isRecord(failure.response) ? failure.response : null;
  const status = response && typeof response.status === 'number' ? response.status : undefined;
  const data = response && isRecord(response.data) ? response.data : {};
  const code = isRecord(data.error) && typeof data.error.code === 'string' ? data.error.code : '';
  if (code === 'SUPPORT_CASE_VERSION_CHANGED') return 'version_changed';
  if (code === 'SUPPORT_CASE_NOT_OWNER') return 'not_owner';
  if (code === 'SUPPORT_ACTION_UNAVAILABLE') return 'unavailable';
  if (code === 'SUPPORT_COMMAND_REUSED') return 'command_reused';
  if (status === 409) return 'version_changed';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 400 || status === 422) return 'invalid';
  return 'retryable';
}

export interface SupportCaseEvidenceLink {
  caseId: string;
  evidenceId: string;
  /** Private, about 5 minutes. Show it, then drop it. */
  url: string;
  mimeType: string;
}

export interface SupportCaseQuery {
  page?: number;
  limit?: number;
  caseType?: SupportCaseType;
  stopOrReplace?: boolean;
  unassigned?: boolean;
  overdue?: boolean;
  status?: SupportCaseStatus;
  /** resolved + rejected, as the "Đã đóng" card counts them. The server refuses it together with `status`. */
  statusGroup?: 'closed';
  /** Case scope: about an order, general help, or a technician's appeal of a cancelled order. */
  scope?: SupportCaseScope;
  /** Topic; only GENERAL cases carry one. */
  category?: SupportGeneralCategory;
  bookingId?: string;
  serviceOrderId?: string;
  assignedManagerId?: string;
  search?: string;
  /** A03: exact case id/order id, #8-hex case code, or order code. Filtered on the server before paging. */
  code?: string;
  sort?: 'newest' | 'priority';
  /** V4b B1c: "Đến lượt bạn" (SM with support:read_all + support:resolve). Sent only as `actionable=true`. */
  actionable?: boolean;
}

/** Hồ sơ tab cards (Backend 5c30b4b): counts for the same filters as the list; status, page, limit and sort are ignored. */
export interface SupportCaseCounts {
  total: number;
  open: number;
  inReview: number;
  resolved: number;
  rejected: number;
  /** resolved + rejected, as the server sent it. */
  closed: number;
  appliedScope: 'actionable' | null;
}

export type SupportCaseCountsQuery = Omit<SupportCaseQuery, 'status' | 'statusGroup' | 'page' | 'limit' | 'sort'>;

export interface SupportCaseResolvePayload {
  commandId?: string;
  expectedVersion?: number;
  finalStatus: SupportCaseFinalStatus;
  resolutionCode: string;
  reason: string;
  evidenceRefs?: string[];
  liableParty?: 'technician' | 'customer' | 'platform' | 'shared';
  amount?: number;
  /** Original-gross funding basis; amount remains customer NET. */
  grossRefundVnd?: number;
}

export type InterruptionAction = 'DIRECT_REASSIGN_SOLO' | 'CLOSE_FOR_REBOOK' | 'REJECT_REQUEST';
export interface InterruptionDecision {
  allowed: boolean;
  reasons: string[];
}
export interface ReplacementOptions {
  caseId: string;
  caseStatus: SupportCaseStatus;
  caseVersion: number;
  serviceOrderId: string;
  visitGroupId: string | null;
  requestIntent: SupportCaseRequestIntent | null;
  flags: {
    approvedQuote: boolean;
    openQuote: boolean;
    invoice: boolean;
    payment: boolean;
    voucher: boolean;
    incompleteSiblings: boolean;
    assignmentChanged: boolean;
    conflictingCase: boolean;
  };
  actions: Record<InterruptionAction, InterruptionDecision>;
}
export interface ResolveInterruptionPayload {
  commandId: string;
  expectedCaseVersion: number;
  action: InterruptionAction;
  reason: string;
  technicianId?: string;
}
export interface ResolveInterruptionResult {
  case: {
    id: string;
    status: SupportCaseStatus;
    workflowVersion: number;
    requestIntent: SupportCaseRequestIntent | null;
    resolutionCode: string | null;
    resolutionReason: string | null;
    serviceOrderId: string | null;
    holdCompletion: boolean;
  };
  order: { id: string; status: string };
  nextAction: 'none' | 'interruption_rebook';
}

export interface SupportCaseListResponse {
  data: SupportCaseSummary[];
  meta: PaginationMeta;
  /** V4b B1c: the server's echo that "Đến lượt bạn" was applied; null on every other list or an older server. */
  appliedScope: 'actionable' | null;
}

const CASE_TYPES: readonly SupportCaseType[] = [
  'matching_exhausted',
  'arrival_abnormal',
  'technician_delay',
  'cash_non_response',
  'cash_mismatch',
  'cancellation_review',
  'parts_dispute',
  'warranty_dispute',
  'mid_job_interruption',
  'property_damage',
  'quality',
  'pricing_dispute',
  'quote_dispute',
  'conduct',
  'other',
  'technician_replacement',
];

const CASE_STATUSES: readonly SupportCaseStatus[] = ['open', 'in_review', 'resolved', 'rejected'];
const TECHNICIAN_REPORT_CLASSES: readonly TechnicianReportReasonClass[] = ['technician_skill_gap', 'non_technician_exception'];
const TECHNICIAN_REPORT_CODES: readonly TechnicianReportReasonCode[] = [
  'skill_gap', 'device_too_old', 'severe_damage', 'no_compatible_part',
  'manufacturer_warranty_or_workshop', 'customer_absent', 'customer_unreachable', 'customer_cancelled', 'dispute_or_other',
];
const TECHNICIAN_RESPONSIBILITIES: readonly TechnicianResponsibility[] = [
  'pending', 'technician_fault', 'no_technician_fault', 'inconclusive',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class SupportCaseContractError extends Error {}

function invalid(message: string): never {
  throw new SupportCaseContractError(message);
}

function requiredString(value: unknown, message: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(message);
  return value.trim();
}

function optionalString(
  source: Record<string, unknown>,
  key: string,
  message: string,
): string | null | undefined {
  if (!(key in source) || source[key] === undefined) return undefined;
  if (source[key] === null) return null;
  return requiredString(source[key], message);
}

function finiteNumber(value: unknown, message: string): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(number)) invalid(message);
  return number;
}

function optionalNumber(
  source: Record<string, unknown>,
  key: string,
  message: string,
): number | null | undefined {
  if (!(key in source) || source[key] === undefined) return undefined;
  if (source[key] === null) return null;
  return finiteNumber(source[key], message);
}

function normalizeEvidenceRefs(
  source: Record<string, unknown>,
  message: string,
): string[] | null | undefined {
  if (!('evidenceRefs' in source) || source.evidenceRefs === undefined) return undefined;
  if (source.evidenceRefs === null) return null;
  if (
    !Array.isArray(source.evidenceRefs) ||
    source.evidenceRefs.length > 20 ||
    source.evidenceRefs.some((ref) => typeof ref !== 'string' || ref.length > 512)
  ) {
    invalid(message);
  }
  return source.evidenceRefs.map((ref) => String(ref));
}

function optionalEnum<T extends string>(
  source: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  message: string,
): T | null | undefined {
  if (!(key in source) || source[key] === undefined) return undefined;
  if (source[key] === null) return null;
  if (typeof source[key] !== 'string' || !allowed.includes(source[key] as T)) invalid(message);
  return source[key] as T;
}

function normalizeSummary(payload: unknown): SupportCaseSummary {
  if (!isRecord(payload)) invalid('Backend returned an invalid support case response.');

  const caseType = payload.caseType;
  const status = payload.status;
  if (!CASE_TYPES.includes(caseType as SupportCaseType)) {
    invalid('Backend returned an unsupported support case type.');
  }
  if (!CASE_STATUSES.includes(status as SupportCaseStatus)) {
    invalid('Backend returned an unsupported support case status.');
  }
  if (payload.requestIntent != null && payload.requestIntent !== 'stop_or_replace') {
    invalid('Backend returned an unsupported support case request intent.');
  }
  const workflowVersion = payload.workflowVersion;
  const executionKind = optionalEnum(payload, 'resolutionExecutionKind',
    ['NOT_RECORDED', 'DECISION_RECORDED', 'DOMAIN_ACTION_EXECUTED', 'EXECUTION_NOT_VERIFIED', 'ESCALATED_ADMIN'] as const,
    'Backend returned an invalid support execution state.');
  const hasExecution = 'resolutionExecutionKind' in payload || 'needsManualAction' in payload || 'nextActor' in payload;
  if (hasExecution && (!executionKind || typeof payload.needsManualAction !== 'boolean'
    || !['service_manager', 'admin', null].includes(payload.nextActor as string | null))) invalid('Backend returned invalid support execution metadata.');
  if (workflowVersion !== undefined && (!Number.isSafeInteger(workflowVersion) || (workflowVersion as number) < 0)) {
    invalid('Backend returned an invalid support case workflow version.');
  }
  const reasonClass = optionalEnum(payload, 'reasonClass', TECHNICIAN_REPORT_CLASSES, 'Backend returned an unsupported technician report class.');
  const reasonCode = optionalEnum(payload, 'reasonCode', TECHNICIAN_REPORT_CODES, 'Backend returned an unsupported technician report code.');
  // Backend persists 'pending_sm_review'; the Web UI labels its pending stage 'pending'.
  const responsibility = payload.responsibility === 'pending_sm_review'
    ? 'pending'
    : optionalEnum(payload, 'responsibility', TECHNICIAN_RESPONSIBILITIES, 'Backend returned an unsupported technician responsibility.');
  const responsibilityEvidenceRefs = normalizeEvidenceRefs(
    { evidenceRefs: payload.responsibilityEvidenceRefs },
    'Backend returned invalid responsibility evidence references.',
  );

  return {
    id: requiredString(payload.id, 'Backend returned an invalid support case response.'),
    caseType: caseType as SupportCaseType,
    ...targetOf(payload),
    status: status as SupportCaseStatus,
    ...(hasExecution ? { resolutionExecutionKind: executionKind!, needsManualAction: payload.needsManualAction as boolean,
      nextActor: payload.nextActor as SupportCaseSummary['nextActor'] } : {}),
    bookingId: optionalString(payload, 'bookingId', 'Backend returned an invalid support case response.'),
    serviceOrderId: optionalString(payload, 'serviceOrderId', 'Backend returned an invalid support case response.'),
    customerId: optionalString(payload, 'customerId', 'Backend returned an invalid support case response.'),
    technicianId: optionalString(payload, 'technicianId', 'Backend returned an invalid support case response.'),
    createdByUserId: optionalString(payload, 'createdByUserId', 'Backend returned an invalid support case response.'),
    assignedManagerId: optionalString(payload, 'assignedManagerId', 'Backend returned an invalid support case response.'),
    reason: requiredString(payload.reason, 'Backend returned an invalid support case response.'),
    description: optionalString(payload, 'description', 'Backend returned an invalid support case response.'),
    resolutionCode: optionalString(payload, 'resolutionCode', 'Backend returned an invalid support case response.'),
    resolutionReason: optionalString(payload, 'resolutionReason', 'Backend returned an invalid support case response.'),
    evidenceRefs: normalizeEvidenceRefs(
      payload,
      'Backend returned invalid support case evidence references.',
    ),
    resolvedAt: optionalString(payload, 'resolvedAt', 'Backend returned an invalid support case response.'),
    isUrgent: payload.isUrgent === true,
    respondBy: optionalString(payload, 'respondBy', 'Backend returned an invalid support case response.'),
    unreadMessageCount: typeof payload.unreadMessageCount === 'number' && Number.isSafeInteger(payload.unreadMessageCount) && payload.unreadMessageCount >= 0 ? payload.unreadMessageCount : undefined,
    holdCompletion: payload.holdCompletion === true,
    requestIntent: payload.requestIntent == null ? null : payload.requestIntent as SupportCaseRequestIntent,
    ...(workflowVersion !== undefined ? { workflowVersion: workflowVersion as number } : {}),
    reasonClass,
    reasonCode,
    responsibility,
    responsibilityCommandId: optionalString(payload, 'responsibilityCommandId', 'Backend returned an invalid support case response.'),
    responsibilityActorId: optionalString(payload, 'responsibilityActorId', 'Backend returned an invalid support case response.'),
    responsibilityReason: optionalString(payload, 'responsibilityReason', 'Backend returned an invalid support case response.'),
    responsibilityEvidenceRefs,
    responsibilityDecidedAt: optionalString(payload, 'responsibilityDecidedAt', 'Backend returned an invalid support case response.'),
    liableParty: optionalString(payload, 'liableParty', 'Backend returned an invalid support case response.'),
    amount: optionalNumber(payload, 'amount', 'Backend returned an invalid support case response.'),
    voucherGrossRefundVnd: optionalNumber(payload, 'voucherGrossRefundVnd', 'Invalid voucher refund source.'),
    contactSource: optionalEnum(payload, 'contactSource', SUPPORT_CASE_CONTACT_SOURCES, 'Backend returned an unsupported support case contact source.'),
    serviceOrderCode: typeof payload.serviceOrderCode === 'string' && payload.serviceOrderCode.trim() ? payload.serviceOrderCode.trim() : null,
    ...readScope(payload),
    createdAt: requiredString(payload.createdAt, 'Backend returned an invalid support case response.'),
    updatedAt: requiredString(payload.updatedAt, 'Backend returned an invalid support case response.'),
  };
}

const MY_WAITING_ON: readonly MyCaseWaitingOn[] = ['fixhome', 'customer', 'technician', 'none'];
const MY_NEXT_STEPS: readonly MyCaseNextStep[] = ['WAIT_FOR_REVIEW', 'BEING_HANDLED', 'CONFIRM_REBOOK', 'VIEW_RESULT',
  'CONFIRM_PROPOSAL', 'WAIT_FOR_TECHNICIAN', 'VIEW_NEW_ORDER'];

/**
 * B2 progress. An older backend sends neither field: derive it from the status. CONFIRM_REBOOK needs the server's
 * rebook lookup, so it is never derived.
 */
function mineProgress(payload: unknown, status: SupportCaseStatus): { waitingOn: MyCaseWaitingOn; nextStep: MyCaseNextStep } {
  const source = isRecord(payload) ? payload : {};
  const waitingOn = source.waitingOn, nextStep = source.nextStep;
  if (MY_WAITING_ON.includes(waitingOn as MyCaseWaitingOn) && MY_NEXT_STEPS.includes(nextStep as MyCaseNextStep)) {
    return { waitingOn: waitingOn as MyCaseWaitingOn, nextStep: nextStep as MyCaseNextStep };
  }
  if (status === 'open') return { waitingOn: 'fixhome', nextStep: 'WAIT_FOR_REVIEW' };
  if (status === 'in_review') return { waitingOn: 'fixhome', nextStep: 'BEING_HANDLED' };
  return { waitingOn: 'none', nextStep: 'VIEW_RESULT' };
}

function readRebookBookingId(payload: unknown): string | null {
  if (!isRecord(payload) || payload.nextStep !== 'CONFIRM_REBOOK') return null;
  const value = payload.rebookBookingId;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROPOSAL_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED'] as const;
const validDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const versionOf = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A proposal this build cannot read is no proposal: no button is offered from a guess. */
function readMyRebookProposal(payload: unknown): MyRebookProposal | null {
  const raw = isRecord(payload) ? payload.rebookProposal : null;
  if (!isRecord(raw) || typeof raw.id !== 'string' || !SAFE_ID.test(raw.id)
    || !(PROPOSAL_STATUSES as readonly unknown[]).includes(raw.status) || !versionOf(raw.version)
    || typeof raw.publicReason !== 'string' || !validDate(raw.proposedAt)) return null;
  const pending = raw.status === 'PENDING';
  return {
    id: raw.id, status: raw.status as RebookProposalStatus, version: raw.version,
    publicReason: raw.publicReason.trim(), proposedAt: raw.proposedAt,
    decidedAt: validDate(raw.decidedAt) ? raw.decidedAt : null,
    canAccept: pending && raw.canAccept === true, canDecline: pending && raw.canDecline === true,
    acceptUnavailableReason: pending && raw.canAccept !== true && typeof raw.acceptUnavailableReason === 'string'
      && raw.acceptUnavailableReason.trim() ? raw.acceptUnavailableReason.trim().slice(0, 500) : null,
  };
}

function readWorkbenchRebookProposal(raw: unknown): WorkbenchRebookProposal | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !SAFE_ID.test(raw.id)
    || !([...PROPOSAL_STATUSES, 'INVALIDATED'] as readonly unknown[]).includes(raw.status)
    || !versionOf(raw.version) || !validDate(raw.proposedAt)) return null;
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
  return {
    id: raw.id, status: raw.status as WorkbenchRebookProposal['status'], version: raw.version, proposedAt: raw.proposedAt,
    decidedAt: validDate(raw.decidedAt) ? raw.decidedAt : null,
    invalidatedReason: text(raw.invalidatedReason), declineNote: text(raw.declineNote),
  };
}

/** Left out when there is none, so every other row stays as it was. */
function targetOf(payload: Record<string, unknown>): { target?: CaseTarget } {
  const target = readCaseTarget(payload.target);
  return target ? { target } : {};
}

function normalizeMine(payload: unknown): MySupportCase {
  const base = normalizeSummary(payload);
  const closed = base.status === 'resolved' || base.status === 'rejected';
  return {
    id: base.id,
    caseType: base.caseType,
    ...(base.target ? { target: base.target } : {}),
    status: base.status,
    bookingId: base.bookingId ?? null,
    serviceOrderId: base.serviceOrderId ?? null,
    reason: base.reason,
    description: base.description ?? null,
    // The manager's reasoning is shown to the parties only once the case is closed.
    resolutionReason: closed ? base.resolutionReason ?? null : null,
    resolutionCode: base.resolutionCode ?? null,
    evidenceRefs: base.evidenceRefs ?? null,
    isUrgent: base.isUrgent === true,
    respondBy: base.respondBy ?? null,
    holdCompletion: base.holdCompletion === true,
    requestIntent: base.requestIntent ?? null,
    responsibility: base.responsibility ?? null,
    resolvedAt: base.resolvedAt ?? null,
    ...mineProgress(payload, base.status),
    rebookBookingId: readRebookBookingId(payload),
    canFollowUp: isRecord(payload) && payload.canFollowUp === true,
    parentCaseId: isRecord(payload) && typeof payload.parentCaseId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(payload.parentCaseId)
      ? payload.parentCaseId : null,
    rebookProposal: readMyRebookProposal(payload),
    rebookServiceOrderId: isRecord(payload) && payload.nextStep === 'VIEW_NEW_ORDER'
      && typeof payload.rebookServiceOrderId === 'string' && SAFE_ID.test(payload.rebookServiceOrderId)
      ? payload.rebookServiceOrderId : null,
    ...readScope(payload),
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
  };
}

/** scope/category as the server sends them; an unknown value is dropped rather than guessed. */
function readScope(payload: unknown): Pick<MySupportCase, 'scope' | 'category'> {
  if (!isRecord(payload)) return {};
  const scope = (SUPPORT_CASE_SCOPES as readonly unknown[]).includes(payload.scope) ? payload.scope as SupportCaseScope : undefined;
  const category = (SUPPORT_GENERAL_CATEGORIES as readonly unknown[]).includes(payload.category)
    ? payload.category as SupportGeneralCategory : null;
  return scope ? { scope, category: scope === 'GENERAL' ? category : null } : {};
}

function normalizeThread(payload: unknown): MySupportThread {
  const message = 'Backend returned an invalid support thread row.';
  if (!isRecord(payload)) invalid(message);
  const caseId = requiredString(payload.caseId, message);
  if (!(CASE_TYPES as readonly unknown[]).includes(payload.caseType)) invalid(message);
  if (!(CASE_STATUSES as readonly unknown[]).includes(payload.caseStatus)) invalid(message);
  if (!(SUPPORT_CASE_SCOPES as readonly unknown[]).includes(payload.scope)) invalid(message);
  const scope = payload.scope as SupportCaseScope;
  const context = isRecord(payload.context) ? payload.context : {};
  const unread = payload.unreadCount;
  if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) invalid(message);
  const last = payload.lastMessage;
  let lastMessage: MySupportThread['lastMessage'] = null;
  if (isRecord(last)) {
    lastMessage = {
      id: requiredString(last.id, message),
      preview: typeof last.preview === 'string' ? last.preview : '',
      createdAt: requiredString(last.createdAt, message),
      mine: last.mine === true,
      fromFixHome: last.senderRole === 'manager',
    };
  } else if (last !== null && last !== undefined) invalid(message);
  const category = (SUPPORT_GENERAL_CATEGORIES as readonly unknown[]).includes(payload.category)
    ? payload.category as SupportGeneralCategory : null;
  return {
    caseId,
    caseType: payload.caseType as SupportCaseType,
    ...targetOf(payload),
    scope,
    category: scope === 'GENERAL' ? category : null,
    caseStatus: payload.caseStatus as SupportCaseStatus,
    serviceOrderId: optionalString(context, 'serviceOrderId', message) ?? null,
    orderCode: optionalString(context, 'orderCode', message) ?? null,
    bookingId: optionalString(context, 'bookingId', message) ?? null,
    lastMessage,
    unreadCount: unread,
    activityAt: requiredString(payload.activityAt, message),
  };
}

function scopedResult(payload: unknown, scope: SupportCaseScope, message: string): ScopedCaseResult {
  const envelope = unwrapEnvelope(payload, message);
  const row = normalizeMine(envelope.data);
  if (row.scope !== scope) invalid(message);
  return {
    case: row,
    reused: isRecord(envelope.data) && envelope.data.reused === true,
    replayed: isRecord(envelope.meta) && envelope.meta.replayed === true,
  };
}

function normalizeNullableContext<T>(
  source: Record<string, unknown>,
  key: string,
  normalize: (value: unknown) => T,
): T | null | undefined {
  if (!(key in source) || source[key] === undefined) return undefined;
  if (source[key] === null) return null;
  return normalize(source[key]);
}

function normalizeBookingContext(payload: unknown): SupportBookingContext {
  if (!isRecord(payload)) invalid('Backend returned an invalid support booking context.');
  return {
    id: requiredString(payload.id, 'Backend returned an invalid support booking context.'),
    status: requiredString(payload.status, 'Backend returned an invalid support booking context.'),
    customerId: requiredString(payload.customerId, 'Backend returned an invalid support booking context.'),
    serviceId: requiredString(payload.serviceId, 'Backend returned an invalid support booking context.'),
  };
}

function normalizeServiceOrderContext(payload: unknown): SupportServiceOrderContext {
  if (!isRecord(payload)) invalid('Backend returned an invalid support service order context.');
  return {
    id: requiredString(payload.id, 'Backend returned an invalid support service order context.'),
    code: requiredString(payload.code, 'Backend returned an invalid support service order context.'),
    status: requiredString(payload.status, 'Backend returned an invalid support service order context.'),
    paymentStatus: requiredString(
      payload.paymentStatus,
      'Backend returned an invalid support service order context.',
    ),
    laborTotal: finiteNumber(payload.laborTotal, 'Backend returned an invalid support service order context.'),
    partsTotal: finiteNumber(payload.partsTotal, 'Backend returned an invalid support service order context.'),
    grandTotal: finiteNumber(payload.grandTotal, 'Backend returned an invalid support service order context.'),
  };
}

function normalizeInvoiceContext(payload: unknown): SupportInvoiceContext {
  if (!isRecord(payload)) invalid('Backend returned an invalid support invoice context.');
  return {
    id: requiredString(payload.id, 'Backend returned an invalid support invoice context.'),
    laborTotal: finiteNumber(payload.laborTotal, 'Backend returned an invalid support invoice context.'),
    partsTotal: finiteNumber(payload.partsTotal, 'Backend returned an invalid support invoice context.'),
    grandTotal: finiteNumber(payload.grandTotal, 'Backend returned an invalid support invoice context.'),
    paymentStatus: requiredString(payload.paymentStatus, 'Backend returned an invalid support invoice context.'),
    issuedAt: requiredString(payload.issuedAt, 'Backend returned an invalid support invoice context.'),
    paidAt: optionalString(payload, 'paidAt', 'Backend returned an invalid support invoice context.'),
  };
}

function normalizeCashSettlementContext(payload: unknown): SupportCashSettlementContext {
  if (!isRecord(payload)) invalid('Backend returned an invalid support cash settlement context.');
  return {
    id: requiredString(payload.id, 'Backend returned an invalid support cash settlement context.'),
    status: requiredString(payload.status, 'Backend returned an invalid support cash settlement context.'),
    declaredAmount: finiteNumber(
      payload.declaredAmount,
      'Backend returned an invalid support cash settlement context.',
    ),
    confirmedAmount: optionalNumber(
      payload,
      'confirmedAmount',
      'Backend returned an invalid support cash settlement context.',
    ),
    declaredAt: requiredString(payload.declaredAt, 'Backend returned an invalid support cash settlement context.'),
    confirmedAt: optionalString(payload, 'confirmedAt', 'Backend returned an invalid support cash settlement context.'),
    technicianNotes: optionalString(
      payload,
      'technicianNotes',
      'Backend returned an invalid support cash settlement context.',
    ),
    receiptEvidenceUrl: optionalString(
      payload,
      'receiptEvidenceUrl',
      'Backend returned an invalid support cash settlement context.',
    ),
  };
}

function normalizeTechnicianDelay(payload: unknown): SupportTechnicianDelay {
  const message = 'Backend returned an invalid technician delay.';
  if (!isRecord(payload)) invalid(message);
  return {
    reasonCode: optionalString(payload, 'reasonCode', message) ?? null,
    delayMinutes: optionalNumber(payload, 'delayMinutes', message) ?? null,
    noticedAt: optionalString(payload, 'noticedAt', message) ?? null,
    decision: optionalString(payload, 'decision', message) ?? null,
    currentOrderId: optionalString(payload, 'currentOrderId', message) ?? null,
    currentOrderCode: optionalString(payload, 'currentOrderCode', message) ?? null,
  };
}

// Read-only context: anything malformed is left out (null), never a reason to refuse the whole case.
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
function readStaff(value: unknown): SupportCaseStaff | null {
  return isRecord(value) && typeof value.id === 'string' && SAFE_ID.test(value.id) ? { id: value.id, fullName: text(value.fullName) } : null;
}
function readRequester(value: unknown): SupportCaseRequester | null {
  if (!isRecord(value) || typeof value.userId !== 'string' || !SAFE_ID.test(value.userId) || !text(value.role)) return null;
  return { userId: value.userId, role: text(value.role)!, fullName: text(value.fullName), status: text(value.status),
    emailMasked: text(value.emailMasked), phoneMasked: text(value.phoneMasked) };
}
function readEscalation(value: unknown): SupportCaseEscalation | null {
  if (!isRecord(value) || !['WAITING_ADMIN', 'ANSWERED', 'CLOSED'].includes(String(value.state)) || !text(value.escalatedAt)) return null;
  const answer = isRecord(value.adminResponse) && text(value.adminResponse.conclusion) && text(value.adminResponse.respondedAt)
    ? { conclusion: text(value.adminResponse.conclusion)!, note: text(value.adminResponse.note) ?? '',
      respondedAt: text(value.adminResponse.respondedAt)!, adminName: text(value.adminResponse.adminName) } : null;
  return {
    state: value.state as SupportCaseEscalation['state'], escalatedAt: text(value.escalatedAt)!, escalatedBy: readStaff(value.escalatedBy),
    reason: text(value.reason), evidenceRefs: Array.isArray(value.evidenceRefs) ? value.evidenceRefs.filter((ref): ref is string => typeof ref === 'string') : [],
    adminResponse: answer,
  };
}

function normalizeDetail(payload: unknown): SupportCaseDetail {
  if (!isRecord(payload)) invalid('Backend returned an invalid support case response.');
  const summary = normalizeSummary(payload);
  return {
    ...summary,
    booking: normalizeNullableContext(payload, 'booking', normalizeBookingContext),
    serviceOrder: normalizeNullableContext(payload, 'serviceOrder', normalizeServiceOrderContext),
    invoice: normalizeNullableContext(payload, 'invoice', normalizeInvoiceContext),
    cashSettlement: normalizeNullableContext(payload, 'cashSettlement', normalizeCashSettlementContext),
    technicianDelay: normalizeNullableContext(payload, 'technicianDelay', normalizeTechnicianDelay),
    parentCaseId: typeof payload.parentCaseId === 'string' && SAFE_ID.test(payload.parentCaseId) ? payload.parentCaseId : null,
    ...(payload.quoteDispute == null ? {} : { quoteDispute: readQuoteDisputeDetail(payload.quoteDispute) }),
    ...(payload.guaranteeReview == null ? {} : { guaranteeReview: readGuaranteeReview(payload.guaranteeReview) }),
    ...(payload.guarantee == null ? {} : { guarantee: readGuarantee(payload.guarantee) }),
    followUpCaseIds: Array.isArray(payload.followUpCaseIds)
      ? payload.followUpCaseIds.filter((id): id is string => typeof id === 'string' && SAFE_ID.test(id)) : [],
    requester: readRequester(payload.requester),
    assignedManager: readStaff(payload.assignedManager),
    escalation: readEscalation(payload.escalation),
  };
}

// Read-only advisory data: never merge unrecognized contacts, links or command fields into the detail.
function normalizeWorkbench(payload: unknown, row: SupportCaseDetail): SupportWorkbench {
  const message = 'Invalid or outdated case workbench.';
  if (!isRecord(payload) || !isRecord(payload.rebook)
    || payload.caseId !== row.id || !Number.isSafeInteger(row.workflowVersion)
    || payload.workflowVersion !== row.workflowVersion || payload.assignedManagerId !== (row.assignedManagerId ?? null)
    || typeof payload.canEscalate !== 'boolean' || typeof payload.verifiedStop !== 'boolean'
    || typeof payload.evidenceCount !== 'number' || !Number.isSafeInteger(payload.evidenceCount) || payload.evidenceCount < 0) {
    invalid(message);
  }
  // A value this build does not know (a newer server) reads as READ_ONLY: no action is offered from a guess.
  const rawAction = payload.nextAction;
  const nextAction = typeof rawAction === 'string' && !(NEXT_ACTIONS as readonly string[]).includes(rawAction)
    ? 'READ_ONLY' as const : optionalEnum(payload, 'nextAction', NEXT_ACTIONS, message);
  const stopState = optionalEnum(payload, 'stopState', STOP_STATES, message);
  const state = optionalEnum(payload.rebook, 'state', REBOOK_STATES, message);
  const bookingId = optionalString(payload.rebook, 'bookingId', message) ?? null;
  const visitGroupId = optionalString(payload.rebook, 'visitGroupId', message) ?? null;
  const status = optionalString(payload.rebook, 'status', message) ?? null;
  const targetId = optionalString(payload.rebook, 'targetServiceOrderId', message);
  const targetServiceOrderId = state === 'CONFIRMED' && status === 'matched'
    && targetId && targetId !== row.serviceOrderId ? targetId : null;
  if (!nextAction || !state || !stopState || payload.verifiedStop !== (stopState === 'STOPPED')
    || (state === 'CONFIRMED' && (!bookingId || bookingId === row.bookingId || (visitGroupId && visitGroupId === row.bookingId)))
    || (state !== 'CONFIRMED' && (bookingId || visitGroupId || status))) invalid(message);
  const date = (key: string) => {
    const value = optionalString(payload, key, message);
    return value && Number.isFinite(Date.parse(value)) ? value : null;
  };
  return {
    caseId: row.id, workflowVersion: row.workflowVersion!, assignedManagerId: row.assignedManagerId ?? null,
    ownerName: optionalString(payload, 'ownerName', message) ?? null,
    customerName: optionalString(payload, 'customerName', message) ?? null,
    technicianName: optionalString(payload, 'technicianName', message) ?? null,
    serviceName: optionalString(payload, 'serviceName', message) ?? null,
    scheduledAt: date('scheduledAt'), etaUpdatedAt: date('etaUpdatedAt'),
    etaSeconds: typeof payload.etaSeconds === 'number' && Number.isSafeInteger(payload.etaSeconds)
      && payload.etaSeconds >= 0 ? payload.etaSeconds : null,
    evidenceCount: payload.evidenceCount, stopState, verifiedStop: payload.verifiedStop,
    nextAction, reason: requiredString(payload.reason, message), canEscalate: payload.canEscalate,
    ...workbenchRebookConsent(payload),
    ...workbenchContacts(payload),
    ...workbenchSafetyPause(payload),
    canCloseAfterAdmin: payload.canCloseAfterAdmin === true,
    adminResponse: readAdminResponse(payload.adminResponse),
    rebook: { state, bookingId, visitGroupId, status, targetServiceOrderId },
  };
}

/** B01: capabilities hold only with a proposal that fits them, so a half-read answer offers nothing. */
function workbenchRebookConsent(payload: Record<string, unknown>) {
  const proposal = readWorkbenchRebookProposal(payload.rebookProposal);
  const status = proposal?.status;
  const linkedOrder = typeof payload.rebookServiceOrderId === 'string' && SAFE_ID.test(payload.rebookServiceOrderId)
    ? payload.rebookServiceOrderId : null;
  return {
    rebookProposal: proposal,
    rebookServiceOrderId: linkedOrder,
    canProposeRebook: payload.canProposeRebook === true && (!proposal || status === 'INVALIDATED'),
    canWithdrawProposal: payload.canWithdrawProposal === true && status === 'PENDING',
    canCloseRebook: payload.canCloseRebook === true && ((status === 'ACCEPTED' && !!linkedOrder) || (status === 'DECLINED' && !linkedOrder)),
  };
}

/** C05: rows this build cannot read are left out instead of failing the whole workbench. */
function workbenchContacts(payload: Record<string, unknown>) {
  const rows = Array.isArray(payload.contactAttempts) ? payload.contactAttempts : [];
  const contactAttempts: SupportContactAttempt[] = [];
  for (const raw of rows.slice(0, 20)) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !SAFE_ID.test(raw.id)
      || !(CONTACT_PARTIES as readonly unknown[]).includes(raw.party) || !(CONTACT_OUTCOMES as readonly unknown[]).includes(raw.outcome)
      || typeof raw.recordedBy !== 'string' || !validDate(raw.recordedAt)) continue;
    contactAttempts.push({
      id: raw.id, party: raw.party as ContactParty, outcome: raw.outcome as ContactOutcome,
      callbackAt: raw.outcome === 'CALLBACK_REQUESTED' && validDate(raw.callbackAt) ? raw.callbackAt : null,
      note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : null,
      recordedBy: raw.recordedBy, recordedAt: raw.recordedAt,
    });
  }
  const nextCallbackAt = validDate(payload.nextCallbackAt) ? payload.nextCallbackAt : null;
  return { contactAttempts, nextCallbackAt, callbackOverdue: !!nextCallbackAt && payload.callbackOverdue === true };
}

/** D02: an answer this build cannot read is left out rather than shown half. */
function readAdminResponse(raw: unknown): SupportAdminResponse | null {
  if (!isRecord(raw) || !(ADMIN_CONCLUSIONS as readonly unknown[]).includes(raw.conclusion)
    || typeof raw.note !== 'string' || !validDate(raw.respondedAt)) return null;
  return {
    conclusion: raw.conclusion as AdminConclusion, note: raw.note.trim(), respondedAt: raw.respondedAt,
    adminName: typeof raw.adminName === 'string' && raw.adminName.trim() ? raw.adminName.trim() : null,
  };
}

/** D01: a pause this build cannot read is treated as none, and then no release is offered either. */
function workbenchSafetyPause(payload: Record<string, unknown>) {
  const raw = payload.safetyPause;
  const safetyPause: SupportSafetyPause | null = isRecord(raw) && typeof raw.id === 'string' && SAFE_ID.test(raw.id)
    && validDate(raw.pausedAt) && typeof raw.reason === 'string'
    ? { id: raw.id, pausedAt: raw.pausedAt, reason: raw.reason.trim(),
      pausedByName: typeof raw.pausedByName === 'string' && raw.pausedByName.trim() ? raw.pausedByName.trim() : null }
    : null;
  return {
    safetyPause,
    canSafetyPause: payload.canSafetyPause === true && !safetyPause,
    canReleaseSafetyPause: payload.canReleaseSafetyPause === true && !!safetyPause,
  };
}

function assertCommandBase(command: SupportCommandBase): void {
  if (!isUuidV4(command?.commandId) || !versionOf(command.expectedVersion) || command.expectedVersion >= 2147483647) {
    invalid('Invalid support command.');
  }
}

function assertPublicText(value: unknown, min: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > 500) invalid('Invalid support command text.');
  return text;
}

async function postStaffCommand(path: string, body: SupportCommandBase & Record<string, unknown>): Promise<SupportCommandReceipt> {
  const response = await apiClient.post<unknown>(path, body);
  const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid command receipt.');
  return normalizeSupportReceipt(envelope.data, body.commandId, envelope.meta);
}

async function postMineCommand(path: string, caseId: string, body: SupportCommandBase & Record<string, unknown>): Promise<MySupportCommandResult> {
  const response = await apiClient.post<unknown>(path, body);
  const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid command receipt.');
  const receipt = normalizeSupportReceipt(envelope.data, body.commandId, envelope.meta);
  const row = normalizeMine((envelope.data as Record<string, unknown>).case);
  if (receipt.caseId !== caseId || row.id !== caseId) invalid('Backend returned a receipt for another case.');
  return { receipt, case: row };
}

function normalizeReplacementOptions(payload: unknown): ReplacementOptions {
  if (!isRecord(payload) || !isRecord(payload.flags) || !isRecord(payload.actions)
    || !CASE_STATUSES.includes(payload.caseStatus as SupportCaseStatus)
    || !Number.isSafeInteger(payload.caseVersion) || (payload.caseVersion as number) < 0
    || (payload.requestIntent != null && payload.requestIntent !== 'stop_or_replace')) {
    invalid('Backend returned invalid replacement options.');
  }
  const flags = payload.flags;
  const actions = payload.actions;
  const flagNames = [
    'approvedQuote', 'openQuote', 'invoice', 'payment', 'voucher',
    'incompleteSiblings', 'assignmentChanged', 'conflictingCase',
  ] as const;
  const actionNames: InterruptionAction[] = ['DIRECT_REASSIGN_SOLO', 'CLOSE_FOR_REBOOK', 'REJECT_REQUEST'];
  if (flagNames.some(name => typeof flags[name] !== 'boolean')) invalid('Backend returned invalid replacement flags.');
  for (const name of actionNames) {
    const action = actions[name];
    if (!isRecord(action) || typeof action.allowed !== 'boolean' || !Array.isArray(action.reasons)
      || action.reasons.some(reason => typeof reason !== 'string')) invalid('Backend returned invalid replacement actions.');
  }
  const visitGroupId = payload.visitGroupId;
  if (visitGroupId !== null && (typeof visitGroupId !== 'string' || !visitGroupId.trim())) invalid('Backend returned invalid replacement options.');
  return {
    caseId: requiredString(payload.caseId, 'Backend returned invalid replacement options.'),
    caseStatus: payload.caseStatus as SupportCaseStatus,
    caseVersion: payload.caseVersion as number,
    serviceOrderId: requiredString(payload.serviceOrderId, 'Backend returned invalid replacement options.'),
    visitGroupId: visitGroupId as string | null,
    requestIntent: payload.requestIntent == null ? null : payload.requestIntent as SupportCaseRequestIntent,
    flags: Object.fromEntries(flagNames.map(name => [name, flags[name]])) as ReplacementOptions['flags'],
    actions: Object.fromEntries(actionNames.map(name => [name, {
      allowed: (actions[name] as Record<string, unknown>).allowed,
      reasons: [...(actions[name] as { reasons: string[] }).reasons],
    }])) as Record<InterruptionAction, InterruptionDecision>,
  };
}

function normalizeInterruptionResult(payload: unknown): ResolveInterruptionResult {
  if (!isRecord(payload) || !isRecord(payload.case) || !isRecord(payload.order)
    || !['none', 'interruption_rebook'].includes(String(payload.nextAction))) {
    invalid('Backend returned an invalid interruption result.');
  }
  const casePayload = payload.case;
  const status = casePayload.status;
  const workflowVersion = casePayload.workflowVersion;
  const requestIntent = casePayload.requestIntent;
  if (!CASE_STATUSES.includes(status as SupportCaseStatus)
    || !Number.isSafeInteger(workflowVersion) || (workflowVersion as number) < 0
    || (requestIntent != null && requestIntent !== 'stop_or_replace')) {
    invalid('Backend returned an invalid interruption result.');
  }
  const caseResult = {
    id: requiredString(casePayload.id, 'Backend returned an invalid interruption result.'),
    status: status as SupportCaseStatus,
    workflowVersion: workflowVersion as number,
    requestIntent: requestIntent == null ? null : requestIntent as SupportCaseRequestIntent,
    resolutionCode: optionalString(casePayload, 'resolutionCode', 'Backend returned an invalid interruption result.') ?? null,
    resolutionReason: optionalString(casePayload, 'resolutionReason', 'Backend returned an invalid interruption result.') ?? null,
    serviceOrderId: optionalString(casePayload, 'serviceOrderId', 'Backend returned an invalid interruption result.') ?? null,
    holdCompletion: casePayload.holdCompletion === true,
  };
  const order = {
    id: requiredString(payload.order.id, 'Backend returned an invalid interruption result.'),
    status: requiredString(payload.order.status, 'Backend returned an invalid interruption result.'),
  };
  return { case: caseResult, order, nextAction: payload.nextAction as ResolveInterruptionResult['nextAction'] };
}

function unwrapEnvelope(payload: unknown, message: string): { data: unknown; meta?: unknown } {
  if (
    !isRecord(payload) ||
    payload.success !== true ||
    typeof payload.statusCode !== 'number' ||
    !Number.isInteger(payload.statusCode) ||
    typeof payload.message !== 'string' ||
    !('data' in payload)
  ) {
    invalid(message);
  }
  return { data: payload.data, meta: payload.meta };
}

function normalizePagination(payload: unknown): PaginationMeta {
  if (!isRecord(payload)) invalid('Backend returned an invalid support case pagination meta.');
  const page = payload.page;
  const limit = payload.limit;
  const total = payload.total;
  const totalPages = payload.totalPages;
  if (
    ![page, limit, total, totalPages].every((value) => typeof value === 'number' && Number.isInteger(value)) ||
    (page as number) < 1 ||
    (limit as number) < 1 ||
    (total as number) < 0 ||
    (totalPages as number) < 0
  ) {
    invalid('Backend returned an invalid support case pagination meta.');
  }
  return { page, limit, total, totalPages } as PaginationMeta;
}

function normalizeQuery(query: SupportCaseQuery): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const key of [
    'page',
    'limit',
    'caseType',
    'status',
    'scope',
    'category',
    'bookingId',
    'serviceOrderId',
    'assignedManagerId',
    'search',
    'code',
    'sort',
  ] as const) {
    const value = query[key];
    if (value !== undefined && value !== null && value !== '') params[key] = value;
  }
  if (query.statusGroup === 'closed' && params.status === undefined) params.statusGroup = 'closed';
  if (query.unassigned === true) params.unassigned = true;
  if (query.actionable === true) params.actionable = true;
  if (query.overdue === true) params.overdue = true;
  if (query.stopOrReplace === true) {
    params.stopOrReplace = true;
  }
  return params;
}

function assertId(id: string): string {
  return requiredString(id, 'A support case id is required.');
}

function assertResolvePayload(payload: SupportCaseResolvePayload): void {
  const keys = Object.keys(payload);
  if (
    keys.some((key) => !['finalStatus', 'resolutionCode', 'reason', 'evidenceRefs', 'liableParty', 'amount', 'grossRefundVnd', 'commandId', 'expectedVersion'].includes(key)) ||
    (payload.amount !== undefined && (!Number.isSafeInteger(payload.amount) || payload.amount < 0 || payload.amount > 2_000_000_000)) ||
    (payload.grossRefundVnd !== undefined && (!Number.isSafeInteger(payload.grossRefundVnd) || payload.grossRefundVnd <= 0 || payload.grossRefundVnd > 2_000_000_000 || payload.resolutionCode !== 'refund_to_wallet' || payload.finalStatus !== 'resolved')) ||
    !['resolved', 'rejected'].includes(payload.finalStatus) ||
    !payload.resolutionCode.trim() ||
    payload.resolutionCode.length > 128 ||
    payload.reason.trim().length < 10 ||
    payload.reason.length > 2000 ||
    (payload.evidenceRefs !== undefined &&
      (!Array.isArray(payload.evidenceRefs) ||
        payload.evidenceRefs.length > 20 ||
        payload.evidenceRefs.some((ref) => typeof ref !== 'string' || ref.length > 512)))
  ) {
    invalid('Invalid support case resolve payload.');
  }
  if (payload.resolutionCode === 'escalate_admin' && (!isUuidV4(payload.commandId)
    || !Number.isInteger(payload.expectedVersion) || (payload.expectedVersion ?? -1) < 0 || (payload.expectedVersion ?? 0) >= 2147483647
    || payload.finalStatus !== 'resolved' || payload.amount !== undefined || payload.liableParty !== undefined || payload.grossRefundVnd !== undefined
    || payload.evidenceRefs?.some(ref => !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(ref)))) invalid('Invalid support case escalation payload.');
}

function isUuidV4(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function assertTechnicianReportPayload(payload: TechnicianReportPayload): void {
  const skillGap = payload.reasonClass === 'technician_skill_gap' && payload.reasonCode === 'skill_gap';
  const nonTechnicianCode = payload.reasonCode !== 'skill_gap' && TECHNICIAN_REPORT_CODES.includes(payload.reasonCode);
  const validClass = payload.reasonClass === 'non_technician_exception' && nonTechnicianCode;
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  const evidenceRefs = payload.evidenceRefs;
  if (typeof payload.serviceOrderId !== 'string' || !payload.serviceOrderId.trim() || (!skillGap && !validClass)
    || reason.length < 10 || reason.length > 2000
    || (evidenceRefs !== undefined && (!Array.isArray(evidenceRefs) || evidenceRefs.length > 20
      || evidenceRefs.some((ref) => typeof ref !== 'string' || ref.length > 512)))) {
    invalid('Invalid technician report payload.');
  }
}

function assertResponsibilityPayload(payload: TechnicianResponsibilityPayload): void {
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (!isUuidV4(payload.commandId) || !Number.isSafeInteger(payload.workflowVersion) || payload.workflowVersion < 0
    || !['technician_fault', 'no_technician_fault', 'inconclusive'].includes(payload.decision)
    || reason.length < 10 || reason.length > 2000
    || (payload.evidenceRefs !== undefined && (!Array.isArray(payload.evidenceRefs) || payload.evidenceRefs.length > 20
      || payload.evidenceRefs.some((ref) => typeof ref !== 'string' || ref.length > 512)))) {
    invalid('Invalid technician responsibility payload.');
  }
}

export const supportCasesApi = {
  async listCases(query: SupportCaseQuery = {}): Promise<SupportCaseListResponse> {
    const response = await apiClient.get<unknown>('/support/cases', { params: normalizeQuery(query) });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case list response.');
    if (!Array.isArray(envelope.data) || envelope.meta === undefined) {
      invalid('Backend returned an invalid support case list response.');
    }
    return {
      data: envelope.data.map(normalizeSummary),
      meta: normalizePagination(envelope.meta),
      appliedScope: isRecord(envelope.meta) && envelope.meta.appliedScope === 'actionable' ? 'actionable' : null,
    };
  },

  async countCases(query: SupportCaseCountsQuery = {}): Promise<SupportCaseCounts> {
    // The counts ignore status, page, limit and sort: never send them, even if a caller passes them.
    const params = normalizeQuery(query);
    for (const key of ['status', 'statusGroup', 'page', 'limit', 'sort']) delete params[key];
    const response = await apiClient.get<unknown>('/support/cases/counts', { params });
    const data = unwrapEnvelope(response.data, 'Backend returned an invalid support case counts response.').data;
    if (!isRecord(data)) invalid('Backend returned an invalid support case counts response.');
    const count = (key: string): number => {
      const value = data[key];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        invalid('Backend returned an invalid support case counts response.');
      }
      return value;
    };
    return {
      total: count('total'),
      open: count('open'),
      inReview: count('inReview'),
      resolved: count('resolved'),
      rejected: count('rejected'),
      closed: count('closed'),
      appliedScope: data.appliedScope === 'actionable' ? 'actionable' : null,
    };
  },

  async getCase(id: string): Promise<SupportCaseDetail> {
    const response = await apiClient.get<unknown>(`/support/cases/${encodeURIComponent(assertId(id))}`);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case detail response.');
    return normalizeDetail(envelope.data);
  },

  /**
   * A07 (Backend 9b4fe32): a short-lived private link to one evidence image of this case. The link is used once to
   * show the image and is never stored, cached or logged; ask again when it has expired or failed to load.
   */
  async getEvidence(caseId: string, evidenceId: string): Promise<SupportCaseEvidenceLink> {
    const id = assertId(caseId);
    const ref = assertId(evidenceId);
    const response = await apiClient.get<unknown>(`/support/cases/${encodeURIComponent(id)}/evidence/${encodeURIComponent(ref)}`);
    const data = unwrapEnvelope(response.data, 'Backend returned an invalid evidence response.').data;
    if (!isRecord(data) || data.caseId !== id || data.evidenceId !== ref || typeof data.url !== 'string') {
      invalid('Backend returned an invalid evidence response.');
    }
    let protocol = '';
    try {
      protocol = new URL(data.url).protocol;
    } catch {
      invalid('Backend returned an invalid evidence link.');
    }
    if (protocol !== 'https:' && protocol !== 'http:') invalid('Backend returned an invalid evidence link.');
    return {
      caseId: id,
      evidenceId: ref,
      url: data.url,
      mimeType: typeof data.mimeType === 'string' ? data.mimeType : '',
    };
  },

  async getWorkbench(row: SupportCaseDetail): Promise<SupportWorkbench> {
    const response = await apiClient.get<unknown>(`/support/cases/${encodeURIComponent(assertId(row.id))}/workbench`);
    return normalizeWorkbench(unwrapEnvelope(response.data, 'Invalid case workbench.').data, row);
  },

  /** B01: the case owner proposes a rebook to the customer; the order does not change until the customer agrees. */
  async proposeRebook(id: string, command: SupportCommandBase & { publicReason: string }): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    const publicReason = assertPublicText(command.publicReason, 10);
    return postStaffCommand(`/support/cases/${encodeURIComponent(assertId(id))}/rebook-proposals`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion, publicReason });
  },

  async withdrawRebookProposal(id: string, proposalId: string, command: SupportCommandBase): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    return postStaffCommand(
      `/support/cases/${encodeURIComponent(assertId(id))}/rebook-proposals/${encodeURIComponent(assertId(proposalId))}/withdraw`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion });
  },

  async closeRebook(id: string, command: SupportCommandBase & { outcome: CloseRebookOutcome; publicNote: string }): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    if (command.outcome !== 'REBOOKED' && command.outcome !== 'NOT_REBOOKED') invalid('Invalid close-rebook outcome.');
    const publicNote = assertPublicText(command.publicNote, 10);
    return postStaffCommand(`/support/cases/${encodeURIComponent(assertId(id))}/close-rebook`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion, outcome: command.outcome, publicNote });
  },

  /**
   * C05: the case owner notes one call. No expectedVersion: the case version does not move, so other open forms keep
   * working. The same commandId with the same content answers the first receipt.
   */
  async recordContactAttempt(id: string, payload: RecordContactAttemptPayload): Promise<SupportCommandReceipt> {
    const note = typeof payload?.note === 'string' ? payload.note.trim() : '';
    const callback = payload?.outcome === 'CALLBACK_REQUESTED';
    if (!isUuidV4(payload?.commandId) || !CONTACT_PARTIES.includes(payload.party) || !CONTACT_OUTCOMES.includes(payload.outcome)
      || note.length > 500 || (callback ? !validDate(payload.callbackAt) : payload.callbackAt !== undefined)) {
      invalid('Invalid contact attempt.');
    }
    const body = { commandId: payload.commandId, party: payload.party, outcome: payload.outcome,
      ...(callback ? { callbackAt: new Date(payload.callbackAt!).toISOString() } : {}), ...(note ? { note } : {}) };
    const response = await apiClient.post<unknown>(`/support/cases/${encodeURIComponent(assertId(id))}/contact-attempts`, body);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid command receipt.');
    return normalizeSupportReceipt(envelope.data, payload.commandId, envelope.meta);
  },

  /**
   * C06: a party of a closed case asks again about it. The new case points back with parentCaseId. With a follow-up
   * already open for this person, the server returns that one (`reused`) and makes nothing new.
   */
  async followUp(id: string, payload: FollowUpPayload): Promise<FollowUpResult> {
    const caseId = assertId(id);
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    const description = typeof payload?.description === 'string' ? payload.description.trim() : '';
    if (!isUuidV4(payload?.commandId) || typeof payload.caseType !== 'string' || !payload.caseType
      || reason.length < 10 || reason.length > 2000 || description.length > 5000) invalid('Invalid follow-up request.');
    const response = await apiClient.post<unknown>(`/support/cases/mine/${encodeURIComponent(caseId)}/follow-up`, {
      commandId: payload.commandId, caseType: payload.caseType, reason, ...(description ? { description } : {}),
    });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid follow-up response.');
    const row = normalizeMine(envelope.data);
    const reused = isRecord(envelope.data) && envelope.data.reused === true;
    // A new or reused follow-up always points back at this case.
    if (row.parentCaseId !== caseId) invalid('Backend returned a follow-up of another case.');
    return { case: row, reused, replayed: isRecord(envelope.meta) && envelope.meta.replayed === true };
  },

  /**
   * D01: hold the order's completion while something is checked. Nothing else changes: no cancel, no new technician,
   * no change to payments. Releasing does not complete the order by itself.
   */
  async safetyPause(id: string, command: SupportCommandBase & { reason: string }): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    const reason = assertPublicText(command.reason, 10);
    return postStaffCommand(`/support/cases/${encodeURIComponent(assertId(id))}/safety-pause`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion, reason });
  },

  async releaseSafetyPause(id: string, command: SupportCommandBase & { reason: string }): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    const reason = assertPublicText(command.reason, 10);
    return postStaffCommand(`/support/cases/${encodeURIComponent(assertId(id))}/safety-pause/release`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion, reason });
  },

  /**
   * D02: an Admin answers the manager's escalation on the same case. The case stays open with its owner; the answer
   * comes back as a receipt only, so the caller reads the case again.
   */
  async respondAsAdmin(id: string, command: SupportCommandBase & { conclusion: AdminConclusion; note: string }): Promise<SupportCommandReceipt> {
    assertCommandBase(command);
    const note = typeof command.note === 'string' ? command.note.trim() : '';
    if (!ADMIN_CONCLUSIONS.includes(command.conclusion) || note.length < 10 || note.length > 2000) invalid('Invalid admin response.');
    return postStaffCommand(`/support/cases/${encodeURIComponent(assertId(id))}/admin-response`,
      { commandId: command.commandId, expectedVersion: command.expectedVersion, conclusion: command.conclusion, note });
  },

  /** B01: expectedVersion is the proposal's version. */
  async acceptRebookProposal(id: string, proposalId: string, command: SupportCommandBase): Promise<MySupportCommandResult> {
    assertCommandBase(command);
    const caseId = assertId(id);
    return postMineCommand(
      `/support/cases/mine/${encodeURIComponent(caseId)}/rebook-proposals/${encodeURIComponent(assertId(proposalId))}/accept`,
      caseId, { commandId: command.commandId, expectedVersion: command.expectedVersion });
  },

  async declineRebookProposal(id: string, proposalId: string, command: SupportCommandBase & { note?: string }): Promise<MySupportCommandResult> {
    assertCommandBase(command);
    const caseId = assertId(id);
    const note = typeof command.note === 'string' ? command.note.trim() : '';
    if (note.length > 500) invalid('Invalid decline note.');
    return postMineCommand(
      `/support/cases/mine/${encodeURIComponent(caseId)}/rebook-proposals/${encodeURIComponent(assertId(proposalId))}/decline`,
      caseId, { commandId: command.commandId, expectedVersion: command.expectedVersion, ...(note ? { note } : {}) });
  },

  async replacementOptions(id: string): Promise<ReplacementOptions> {
    const caseId = assertId(id);
    const response = await apiClient.get<unknown>(`/support/cases/${encodeURIComponent(caseId)}/replacement-options`);
    const envelope = unwrapEnvelope(response.data, 'Backend returned invalid replacement options.');
    const result = normalizeReplacementOptions(envelope.data);
    if (result.caseId !== caseId) invalid('Backend returned replacement options for another case.');
    return result;
  },

  async resolveInterruption(id: string, payload: ResolveInterruptionPayload): Promise<ResolveInterruptionResult> {
    const caseId = assertId(id);
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
    const actions: InterruptionAction[] = ['DIRECT_REASSIGN_SOLO', 'CLOSE_FOR_REBOOK', 'REJECT_REQUEST'];
    if (!uuid(payload?.commandId) || !Number.isSafeInteger(payload.expectedCaseVersion) || payload.expectedCaseVersion < 0
      || !actions.includes(payload.action) || reason.length < 10 || reason.length > 2000
      || (payload.action === 'DIRECT_REASSIGN_SOLO' ? !uuid(payload.technicianId) : payload.technicianId !== undefined)) {
      invalid('Invalid interruption command.');
    }
    const command = { ...payload, reason };
    const response = await apiClient.post<unknown>(`/support/cases/${encodeURIComponent(caseId)}/resolve-interruption`, command);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid interruption result.');
    return normalizeInterruptionResult(envelope.data);
  },

  /** B1: a manager opens a case from an order, or gets back the one already open for the same order and type. */
  async openFromOrder(payload: OpenCaseFromOrderPayload): Promise<OpenCaseFromOrderResult> {
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    const description = typeof payload?.description === 'string' ? payload.description.trim() : '';
    if (!isUuidV4(payload?.requestId) || !isUuidV4(payload.serviceOrderId)
      || !MANAGER_OPENABLE_CASE_TYPES.includes(payload.caseType) || !SUPPORT_CASE_CONTACT_SOURCES.includes(payload.contactSource)
      || reason.length < 10 || reason.length > 2000 || description.length > 5000) {
      invalid('Invalid open-case-from-order payload.');
    }
    const command = {
      requestId: payload.requestId,
      serviceOrderId: payload.serviceOrderId,
      caseType: payload.caseType,
      contactSource: payload.contactSource,
      reason,
      ...(description ? { description } : {}),
      ...(payload.isUrgent ? { isUrgent: true } : {}),
    };
    const response = await apiClient.post<unknown>('/support/cases/from-order', command);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid open-case-from-order response.');
    const detail = normalizeDetail(envelope.data);
    if (detail.serviceOrderId !== payload.serviceOrderId) invalid('Backend returned a case for another order.');
    const raw = isRecord(envelope.data) ? envelope.data : {};
    // An older response without the flags is a fresh case (L1).
    const reused = raw.reused === true;
    const reusedReason = reused && (raw.reusedReason === 'request_replay' || raw.reusedReason === 'open_case') ? raw.reusedReason : null;
    return { case: detail, reused, reusedReason };
  },

  async createCase(payload: CreateSupportCasePayload): Promise<MySupportCase> {
    const response = await apiClient.post<unknown>('/support/cases', payload);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case create response.');
    return normalizeMine(envelope.data);
  },

  async createTechnicianReport(payload: TechnicianReportPayload): Promise<MySupportCase> {
    assertTechnicianReportPayload(payload);
    const command = { ...payload, reason: payload.reason.trim() };
    const response = await apiClient.post<unknown>('/support/cases/technician-report', command);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid technician report response.');
    return normalizeMine(envelope.data);
  },

  async decideTechnicianResponsibility(id: string, payload: TechnicianResponsibilityPayload): Promise<SupportCaseDetail> {
    assertResponsibilityPayload(payload);
    const command = { ...payload, reason: payload.reason.trim() };
    const response = await apiClient.post<unknown>(
      `/support/cases/${encodeURIComponent(assertId(id))}/responsibility`,
      command,
    );
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid technician responsibility response.');
    return normalizeDetail(envelope.data);
  },

  async requestStopOrReplace(orderId: string, reason: string): Promise<MySupportCase> {
    const id = assertId(orderId);
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < 10 || text.length > 2000) invalid('Invalid stop-or-replace request reason.');
    const response = await apiClient.post<unknown>(`/service-orders/${encodeURIComponent(id)}/stop-replace-request`, { reason: text });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid stop-or-replace request response.');
    const result = normalizeMine(envelope.data);
    if (result.serviceOrderId !== id || result.caseType !== 'mid_job_interruption'
      || result.requestIntent !== 'stop_or_replace' || !result.holdCompletion) {
      invalid('Backend returned an invalid stop-or-replace request result.');
    }
    return result;
  },

  async listMine(query: MySupportCaseQuery = {}): Promise<{ data: MySupportCase[]; meta: PaginationMeta }> {
    const params: Record<string, unknown> = {};
    for (const key of ['page', 'limit', 'status', 'serviceOrderId', 'bookingId'] as const) {
      const value = query[key];
      if (value !== undefined && value !== null && value !== '') params[key] = value;
    }
    const response = await apiClient.get<unknown>('/support/cases/mine', { params });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case list response.');
    if (!Array.isArray(envelope.data) || envelope.meta === undefined) {
      invalid('Backend returned an invalid support case list response.');
    }
    return { data: envelope.data.map(normalizeMine), meta: normalizePagination(envelope.meta) };
  },

  /** N01: a customer or technician asks FixHome for help with no order. Same requestId + same content = same case. */
  async createGeneral(payload: CreateGeneralCasePayload): Promise<ScopedCaseResult> {
    const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
    if (!isUuidV4(payload?.requestId) || !(SUPPORT_GENERAL_CATEGORIES as readonly string[]).includes(payload.category)
      || message.length < 10 || message.length > 2000) invalid('Invalid general support request.');
    const response = await apiClient.post<unknown>('/support/cases/general', {
      requestId: payload.requestId, category: payload.category, message,
    });
    return scopedResult(response.data, 'GENERAL', 'Backend returned an invalid general support case response.');
  },

  /** L03: a technician who no longer holds a cancelled order asks for its cancellation to be reviewed. */
  async createHistoricalAppeal(payload: CreateHistoricalAppealPayload): Promise<ScopedCaseResult> {
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    if (!isUuidV4(payload?.requestId) || reason.length < 10 || reason.length > 2000 || (payload.evidenceRefs?.length ?? 0) > 3) invalid('Invalid historical appeal.');
    const response = await apiClient.post<unknown>('/support/cases/historical-appeals', {
      requestId: payload.requestId, serviceOrderId: assertId(payload.serviceOrderId), reason,
      ...(payload.evidenceRefs?.length ? { evidenceRefs: [...payload.evidenceRefs] } : {}),
    });
    return scopedResult(response.data, 'HISTORICAL_APPEAL', 'Backend returned an invalid historical appeal response.');
  },

  /**
   * N01 `GET /support/cases/mine/threads` (no-store): my cases with the newest message and the unread count of each,
   * newest activity first, server paging (limit at most 50).
   */
  async listMineThreads(query: MySupportThreadQuery = {}): Promise<{ data: MySupportThread[]; meta: PaginationMeta & { unreadThreads: number } }> {
    const params: Record<string, unknown> = {};
    if (query.page !== undefined) params.page = query.page;
    if (query.limit !== undefined) params.limit = Math.min(query.limit, 50);
    if (query.scope) params.scope = query.scope;
    const response = await apiClient.get<unknown>('/support/cases/mine/threads', { params });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support thread list response.');
    if (!Array.isArray(envelope.data) || !isRecord(envelope.meta)) invalid('Backend returned an invalid support thread list response.');
    const unread = envelope.meta.unreadThreads;
    if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) {
      invalid('Backend returned an invalid support thread list response.');
    }
    return { data: envelope.data.map(normalizeThread), meta: { ...normalizePagination(envelope.meta), unreadThreads: unread } };
  },

  /**
   * N01 `GET /support/cases/mine/threads`: only `meta.unreadThreads` is read here, the number of my cases with a
   * message from FixHome I have not read yet.
   */
  async mineUnreadThreads(): Promise<number> {
    const response = await apiClient.get<unknown>('/support/cases/mine/threads', { params: { page: 1, limit: 1 } });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support thread list response.');
    const unread = isRecord(envelope.meta) ? envelope.meta.unreadThreads : undefined;
    if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) {
      invalid('Backend returned an invalid support thread list response.');
    }
    return unread;
  },

  async getMine(id: string): Promise<MySupportCase> {
    const response = await apiClient.get<unknown>(`/support/cases/mine/${encodeURIComponent(assertId(id))}`);
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case detail response.');
    return normalizeMine(envelope.data);
  },

  /**
   * "Nhận phụ trách". V4 B3: `expectedVersion` is the `workflowVersion` last read (0 is valid); the server takes the
   * case only when it still has that version, otherwise 409. Without it the call behaves as before.
   */
  async startReview(id: string, expectedVersion?: number): Promise<SupportCaseDetail> {
    const path = `/support/cases/${encodeURIComponent(assertId(id))}/review`;
    if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {
      invalid('Invalid support case workflow version.');
    }
    const response = expectedVersion === undefined
      ? await apiClient.post<unknown>(path)
      : await apiClient.post<unknown>(path, { expectedVersion });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case review response.');
    return normalizeDetail(envelope.data);
  },

  async setHold(id: string, hold: boolean, expectedVersion: number): Promise<SupportCaseDetail> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new SupportCaseContractError('Invalid support case workflow version.');
    }
    const response = await apiClient.post<unknown>(`/support/cases/${encodeURIComponent(assertId(id))}/hold`, {
      hold,
      expectedVersion,
    });
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case hold response.');
    return normalizeDetail(envelope.data);
  },

  async resolveCase(id: string, payload: SupportCaseResolvePayload): Promise<SupportCaseDetail> {
    assertResolvePayload(payload);
    const response = await apiClient.post<unknown>(
      `/support/cases/${encodeURIComponent(assertId(id))}/resolve`,
      payload,
    );
    const envelope = unwrapEnvelope(response.data, 'Backend returned an invalid support case resolve response.');
    return normalizeDetail(envelope.data);
  },
};
