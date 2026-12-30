import apiClient, { getHttpStatus, staffKycRequestConfig, type StaffKycRequestScope } from './client';
import { readPage, type PageResult } from './paging';
import type { PaginationMeta } from '../types';
import type { WarrantyClaimView } from './orders.api';
import type {
  ClaimOutcome,
  DeclineReview,
  InspectionResult,
  NotCoveredReason,
  WarrantyClaimStatus,
  WarrantyNeedsActionReason,
} from '../utils/warranty-claim';

export interface WarrantyVisitProof {
  proofRequired: boolean;
  enRouteAt: string | null;
  departAvailableAt: string | null;
  arrivalVerifiedAt: string | null;
  arrivalResult: 'valid' | 'out_of_geofence' | 'low_accuracy' | 'failed' | null;
  distanceMeters: number | null;
  faceStatus: 'pending' | 'approved' | 'rejected' | null;
  /** Match with the registered face, 0-100; null when it was not compared (the single-photo upload). */
  faceSimilarity?: number | null;
  faceClearedAt: string | null;
  beforeCount: number;
  afterCount: number;
  completeDistanceMeters: number | null;
}

export interface WarrantyEvidenceItem {
  id: string;
  type: 'before' | 'after' | 'checkin_face';
  url: string;
  capturedAt: string;
  note: string | null;
}

export interface WarrantyFaceChallenge {
  challenge: 'turn_left' | 'turn_right' | 'look_up' | 'look_down' | null;
  token?: string;
  expiresAt?: string;
}

export interface WarrantyTrackingResponse {
  technicianLocation: { lat: number; lng: number; updatedAt: string | null } | null;
  destination: { lat: number; lng: number } | null;
}

export interface WarrantyVisitView {
  id: string;
  status: 'scheduled' | 'checked_in' | 'inspected' | 'completed' | 'cancelled' | string;
  scheduledAt: string | null;
  checkedInAt: string | null;
  proposedResult: InspectionResult | null;
  notCoveredReasonCode: NotCoveredReason | string | null;
  findings: string | null;
  evidenceRefs: string[] | null;
  /** Part lines of the original invoice the technician named as faulty (part fault only). */
  faultyInvoiceItemIds?: string[] | null;
  /** How many of each named line are faulty (line id → count); missing = the whole line. */
  faultyQuantities?: Record<string, number> | null;
  /** Part records of the original job the technician found faulty; each needs a new part recorded before completion. */
  faultyPartIds?: string[] | null;
  /** Reason and photos the technician gave for each faulty labour line and part; absent on older visits. */
  lineFindings?: { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }[] | null;
  /** What was redone for each faulty labour line, with photos; absent on older visits. */
  lineCompletions?: { id: string; notes: string; evidenceRefs: string[] }[] | null;
  reServiceNotes: string | null;
  reServiceEvidenceRefs: string[] | null;
  completedAt: string | null;
  proof?: WarrantyVisitProof | null;
}

/** Claim as seen by technicians and managers: adds order, customer, coverage and latest visit. */
export interface StaffWarrantyClaim extends WarrantyClaimView {
  order: {
    id: string;
    code: string;
    bookingId?: string;
    serviceName: string;
    addressSummary: string;
    customerName: string;
    /** Missing when the server no longer shares it with this reader (claim closed or handed to someone else). */
    customerPhone?: string | null;
    /** Part lines of the original invoice: the technician picks the faulty ones for a part fault. */
    partLines?: { id: string; name: string; quantity: number; partSource: string | null }[];
    /** Every warranty line of the order; the technician ticks the faulty ones, a manager can change them. */
    warrantyLines?: { id: string; kind: 'labor' | 'part'; name: string; invoiceItemId: string | null; quantity: number; warrantyDays: number; expiresAt: string; status: string; eligible: boolean }[];
  };
  /** Only claims filed before claims became order-level carry the line the customer picked. */
  coverage: { id: string; itemDescription: string; expiresAt: string } | null;
  /** The lines the technician found faulty at the inspection (empty until then). */
  coveredCoverages?: { id: string; itemDescription: string; expiresAt: string }[];
  visit: WarrantyVisitView | null;
  /** A decline or missed response waiting for a manager, or the verdict. */
  declineReview?: DeclineReview | null;
  declineReasonCode?: string | null;
  outcomeCode?: ClaimOutcome | null;
  /** Whole VND returned to the customer wallet when the item could not be fixed. */
  refundAmount?: number | null;
  noShowFlaggedAt?: string | null;
  /** The technician reported the item cannot be fixed: hand the claim to another technician before any refund. */
  unfixableReportedAt?: string | null;
  unfixableNote?: string | null;
  unfixableEvidenceRefs?: string[] | null;
  /** The claim waits for a manager now (server rule behind the "Cần SM xử lý" view, its count and the badge). */
  needsAction?: boolean;
  /** Why it waits (first matching server rule); null when nothing waits; absent on an older server. */
  needsActionReason?: WarrantyNeedsActionReason | null;
  /** When that wait began (ISO); null when nothing waits; absent on an older server. */
  needsActionSince?: string | null;
  /** What closing as "unfixed" would refund and cost (open claims after a handover, from the server). */
  refundPreview?: { paid: number; refunded: number; maxRefund: number; technicianDebitIfAll: number } | null;
  /** Whole VND charged to the technician who did the order when the claim ended unfixed. */
  technicianDebit?: number | null;
  /** What the technician wrote when reporting they cannot come. */
  declineNote?: string | null;
  /** Photos or documents the technician attached to the reason for not coming. */
  declineEvidenceRefs?: string[] | null;
  /** The technician holding the claim has a locked or inactive account: hand it over. */
  technicianLocked?: boolean;
  handoverCount?: number;
  /** A manager accepted the reason: the customer is choosing a new session with the same technician. */
  customerSlotRequired?: boolean;
  /** The technician reported they cannot come and a manager has not judged the reason yet. */
  unavailableReview?: boolean;
  /** A workmanship fault without parts, approved by the system instead of a manager. */
  autoApproved?: boolean;
  originalPartRecords?: {
    id: string; name: string; brandModel: string | null; quantity: number; status: string;
    serial: string | null; noSerial: boolean;
    source?: string; warrantyDays?: number | null;
  }[];
  /** Parts swapped during warranty visits (status replaced); originalPartRecords lists only the installed ones. Absent on an older server. */
  replacedPartRecords?: { id: string; name: string; status: string }[];
  partChecks?: { declarationId: string; sealStatus: 'intact' | 'broken' | 'missing'; observedSerial: string | null; serialMatches: boolean | null; photoRef: string }[] | null;
  partSuggestion?: { result: 'not_covered'; reasonCode: 'third_party_repair' } | null;
}

type Person = { id: string; fullName: string } | null;

/** One claim with everything a service manager needs to judge it. */
export interface WarrantyClaimDetail extends StaffWarrantyClaim {
  /** False when the server answered with the claim only (a backend without the detail block yet). */
  detailLoaded?: boolean;
  detail: {
    decision: {
      finalResult: InspectionResult | null;
      finalReasonCode: string | null;
      smOverrodeProposal: boolean;
      reviewedBy: Person;
      reviewedAt: string | null;
      customerRespondedAt: string | null;
      awaitingSince: string | null;
      escalatedSupportCaseId: string | null;
    };
    declined: { by: Person; at: string | null; reasonCode: string | null; note: string | null } | null;
    originalJob: {
      completedAt: string | null;
      paymentStatus: string;
      laborTotal: number;
      partsTotal: number;
      grandTotal: number;
      laborWarrantyDays: number | null;
      technicians: { id: string; fullName: string; assignedAt: string; isActive: boolean }[];
      lines: {
        id: string;
        type: string;
        description: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        warrantyDays: number;
        partSource: string | null;
        partWarrantyOption: string | null;
        covered: boolean;
        /** The technician named this line as faulty. */
        faulty?: boolean;
        faultyQuantity?: number;
      }[];
    };
    coverage: { id: string; startsAt: string; expiresAt: string; warrantyDays: number; status: string } | null;
    visits: (WarrantyVisitView & { technician: Person })[];
    otherClaims: { id: string; status: string; submittedAt: string; itemDescription: string }[];
  };
}

export function emptyClaimDetail(): WarrantyClaimDetail['detail'] {
  return {
    decision: { finalResult: null, finalReasonCode: null, smOverrodeProposal: false, reviewedBy: null, reviewedAt: null, customerRespondedAt: null, awaitingSince: null, escalatedSupportCaseId: null },
    declined: null,
    originalJob: { completedAt: null, paymentStatus: 'unpaid', laborTotal: 0, partsTotal: 0, grandTotal: 0, laborWarrantyDays: null, technicians: [], lines: [] },
    coverage: null,
    visits: [],
    otherClaims: [],
  };
}

export interface ReplacementPart {
  partCatalogId: string;
  quantity: number;
}

/** A faulty labour line or part at the conclusion, with its own reason: 0 to 3 photos for labour, 1 to 3 for a part. */
export interface WarrantyLineFindingPayload { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }
/** What was redone for one faulty labour line, with 1 to 3 photos taken after. */
export interface WarrantyLineCompletionPayload { id: string; notes: string; evidenceRefs: string[] }
/** One installed part of the original job as the technician sees it now: seal, serial (when the part has one) and an uploaded photo. */
export interface WarrantyPartCheckPayload { declarationId: string; sealStatus: 'intact' | 'broken' | 'missing'; observedSerial?: string; photoRef: string }

export interface ProposeInspectionPayload {
  result: InspectionResult;
  notCoveredReasonCode?: NotCoveredReason;
  /** General finding. Left out when every faulty line carries its own reason (lineFindings). */
  findings?: string;
  /** The warranty (labour) lines found faulty; each needs one entry in lineFindings. */
  coveredCoverageIds?: string[];
  lineFindings?: WarrantyLineFindingPayload[];
  /** Required whenever the original job has installed parts: the seal and serial of each one, as seen now (any result). */
  partChecks?: WarrantyPartCheckPayload[];
  evidenceRefs?: string[];
  /** Installed part records of the original job found faulty (required for covered_part); each needs one entry in lineFindings. */
  faultyPartIds?: string[];
  /** Older form: part lines of the original invoice that are faulty. */
  faultyInvoiceItemIds?: string[];
  /** How many of each faulty line are faulty (1..quantity bought); omit for the whole line. */
  faultyQuantities?: Record<string, number>;
}

export type PartReplacementPhotoType = 'part_old' | 'part_new' | 'part_installed' | 'part_receipt';
type PartPhoto = { id: string; mediaUrl: string };
/** The record of a new part fitted during a warranty visit; unfinished until it is installed. */
export interface PartReplacementView {
  id: string;
  name: string;
  brandModel: string | null;
  status: string;
  serial: string | null;
  noSerial: boolean;
  noOldPart: boolean;
  noOldPartReason: string | null;
  oldPartDisposition: 'customer_kept' | 'technician_took' | null;
  receiptRequired: boolean;
  receiptAmountVnd: number | null;
  photos: { partOld: PartPhoto[]; partNew: PartPhoto[]; partInstalled: PartPhoto[]; partReceipt: PartPhoto[] };
}
export interface PartReplacementPatch {
  serial?: string | null;
  noSerial?: boolean;
  noOldPart?: boolean;
  noOldPartReason?: string | null;
  oldPartDisposition?: 'customer_kept' | 'technician_took' | null;
  receiptAmountVnd?: number | null;
}
const replacementUrl = (claimId: string, recordId?: string) =>
  `/warranty-claims/${encodeURIComponent(claimId)}/part-replacements${recordId ? `/${encodeURIComponent(recordId)}` : ''}`;

async function post(claimId: string, action: string, body: object): Promise<StaffWarrantyClaim> {
  const res = await apiClient.post<{ data: StaffWarrantyClaim }>(
    `/warranty-claims/${encodeURIComponent(claimId)}/${action}`,
    body,
  );
  return res.data.data;
}

/** Why a technician cannot come to a warranty visit (same list as the app). */
export type WarrantyUnavailableReason = 'busy' | 'sick' | 'on_leave' | 'other';

export const warrantyClaimsApi = {
  /** One page of the claims assigned to me, optionally in one state. */
  async listMine(
    query: { page?: number; pageSize?: number; status?: WarrantyClaimStatus } = {},
  ): Promise<PageResult<StaffWarrantyClaim>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const res = await apiClient.get<unknown>('/warranty-claims/mine', {
      params: { page, pageSize, ...(query.status ? { status: query.status } : {}) },
    });
    return readPage(res.data, { page, pageSize });
  },

  /**
   * One of my claims. A claim handed back or taken by someone else answers 404, and so does a
   * backend without the single-claim route, so a 404 is double-checked against my own list.
   */
  async get(claimId: string): Promise<StaffWarrantyClaim> {
    try {
      const res = await apiClient.get<{ data: StaffWarrantyClaim }>(`/warranty-claims/${encodeURIComponent(claimId)}`);
      return res.data.data;
    } catch (reason) {
      if (getHttpStatus(reason) !== 404) throw reason;
      const pageSize = 100;
      for (let page = 1; page <= 5; page++) {
        const result = await warrantyClaimsApi.listMine({ page, pageSize });
        const found = result.items.find((claim) => claim.id === claimId);
        if (found) return found;
        if (page * pageSize >= result.total) break;
      }
      throw reason;
    }
  },

  /** The time is only sent for claims made before customers chose the session; otherwise their session is used. */
  accept: (claimId: string, payload: { scheduledAt?: string }) => post(claimId, 'accept', payload),

  /** Moves the inspection time until check-in; the customer is told. */
  reschedule: (claimId: string, payload: { scheduledAt: string }) => post(claimId, 'reschedule', payload),

  /** The technician cannot come (before setting out): a manager judges the reason. A repeat answers 409. */
  async reportUnavailable(claimId: string, payload: { reason: WarrantyUnavailableReason; note: string; evidenceRefs: string[] }): Promise<void> {
    await apiClient.post(`/warranty-claims/${encodeURIComponent(claimId)}/report-unavailable`, { reason: payload.reason, note: payload.note.trim(), evidenceRefs: payload.evidenceRefs });
  },

  /** The item cannot be fixed: a manager hands the claim to another technician before any refund. A repeat answers 409. */
  async reportUnfixable(claimId: string, payload: { note: string; evidenceRefs: string[] }): Promise<void> {
    await apiClient.post(`/warranty-claims/${encodeURIComponent(claimId)}/report-unfixable`, { note: payload.note.trim(), evidenceRefs: payload.evidenceRefs });
  },

  async depart(claimId: string): Promise<{ enRouteAt: string }> {
    const res = await apiClient.post<{ data: { enRouteAt: string } }>(
      `/warranty-claims/${encodeURIComponent(claimId)}/en-route`,
      {},
    );
    return res.data.data;
  },

  async updateLocation(claimId: string, payload: { lat: number; lng: number; accuracyMeters?: number }): Promise<void> {
    await apiClient.patch(`/warranty-claims/${encodeURIComponent(claimId)}/location`, payload);
  },

  checkIn: (claimId: string, payload: { lat?: number; lng?: number; accuracyMeters?: number; deviceInfo?: string }) =>
    post(claimId, 'check-in', payload),

  async getFaceChallenge(claimId: string): Promise<WarrantyFaceChallenge> {
    try {
      const res = await apiClient.get<{ data: WarrantyFaceChallenge }>(
        `/warranty-claims/${encodeURIComponent(claimId)}/checkin-face/challenge`,
      );
      return res.data?.data ?? { challenge: null };
    } catch {
      return { challenge: null };
    }
  },

  async uploadFace(
    claimId: string,
    file: File,
    options: { challengeFile?: File; challengeToken?: string; capturedAt?: string } = {},
  ): Promise<{ evidence: unknown; reviewStatus: 'pending' | null }> {
    const form = new FormData();
    form.append('file', file);
    if (options.challengeFile) form.append('challengeFile', options.challengeFile);
    if (options.challengeToken) form.append('challengeToken', options.challengeToken);
    if (options.capturedAt) form.append('capturedAt', options.capturedAt);
    const res = await apiClient.post<{ data: { evidence: unknown; reviewStatus: 'pending' | null } }>(
      `/warranty-claims/${encodeURIComponent(claimId)}/checkin-face`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60_000 },
    );
    return res.data.data;
  },

  async uploadEvidence(
    claimId: string,
    type: 'before' | 'after',
    file: File,
    options: { note?: string; capturedAt?: string } = {},
  ): Promise<unknown> {
    const form = new FormData();
    form.append('type', type);
    form.append('file', file);
    if (options.note) form.append('note', options.note);
    if (options.capturedAt) form.append('capturedAt', options.capturedAt);
    const res = await apiClient.post<{ data: unknown }>(
      `/warranty-claims/${encodeURIComponent(claimId)}/evidence`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60_000 },
    );
    return res.data.data;
  },

  async listEvidence(claimId: string): Promise<WarrantyEvidenceItem[]> {
    const res = await apiClient.get<{ data: WarrantyEvidenceItem[] }>(
      `/warranty-claims/${encodeURIComponent(claimId)}/evidence`,
    );
    return Array.isArray(res.data?.data) ? res.data.data : [];
  },

  async deleteEvidence(claimId: string, evidenceId: string): Promise<void> {
    await apiClient.delete(`/warranty-claims/${encodeURIComponent(claimId)}/evidence/${encodeURIComponent(evidenceId)}`);
  },

  async getTracking(claimId: string): Promise<WarrantyTrackingResponse> {
    const res = await apiClient.get<{ data: WarrantyTrackingResponse }>(
      `/warranty-claims/${encodeURIComponent(claimId)}/tracking`,
    );
    return res.data.data;
  },

  propose: (claimId: string, payload: ProposeInspectionPayload) => post(claimId, 'propose', payload),

  complete: (
    claimId: string,
    payload: { notes?: string; lineCompletions?: WarrantyLineCompletionPayload[]; evidenceRefs?: string[]; lat?: number; lng?: number; accuracyMeters?: number },
  ) => post(claimId, 'complete', payload),

  /** Opens the record of the new part; when one was left unfinished for the same old part, the server returns that one. */
  async startPartReplacement(
    claimId: string,
    payload: { replacesId: string; name: string; brandModel: string | null; referencePriceVnd?: number; warrantyDays?: number },
  ): Promise<PartReplacementView> {
    const res = await apiClient.post<{ data: PartReplacementView }>(replacementUrl(claimId), payload);
    return res.data.data;
  },

  async savePartReplacement(claimId: string, recordId: string, patch: PartReplacementPatch): Promise<void> {
    await apiClient.patch(replacementUrl(claimId, recordId), patch);
  },

  async uploadPartReplacementPhoto(claimId: string, recordId: string, type: PartReplacementPhotoType, file: File): Promise<PartReplacementView> {
    const form = new FormData();
    form.append('type', type);
    form.append('file', file);
    const res = await apiClient.post<{ data: PartReplacementView }>(
      `${replacementUrl(claimId, recordId)}/evidence`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60_000 },
    );
    return res.data.data;
  },

  async deletePartReplacementPhoto(claimId: string, recordId: string, evidenceId: string): Promise<PartReplacementView> {
    const res = await apiClient.delete<{ data: PartReplacementView }>(`${replacementUrl(claimId, recordId)}/evidence/${encodeURIComponent(evidenceId)}`);
    return res.data.data;
  },

  /** Finishes the record: the new part counts as installed and the old one turns "replaced". */
  async installPartReplacement(claimId: string, recordId: string, patch: PartReplacementPatch): Promise<void> {
    await apiClient.post(`${replacementUrl(claimId, recordId)}/install`, patch);
  },

  async discardPartReplacement(claimId: string, recordId: string): Promise<void> {
    await apiClient.delete(replacementUrl(claimId, recordId));
  },
};

/** The four server views of the manager queue, each with its own order (SM UAT L05). */
export type WarrantyQueueView = 'all' | 'needs_action' | 'following' | 'closed';
export const WARRANTY_QUEUE_VIEWS: readonly WarrantyQueueView[] = ['all', 'needs_action', 'following', 'closed'];

export interface WarrantyQueueQuery {
  page?: number;
  limit?: number;
  status?: WarrantyClaimStatus;
  technicianId?: string;
  /** Only claims whose refusal, missed response or no-show a manager still has to judge. */
  declineReview?: 'pending';
  /** Older form of `view: 'needs_action'`, still understood by the server. */
  needsAction?: boolean;
  /** all: newest first; needs_action: longest wait first; following: open, nothing for a manager; closed: last closed first. */
  view?: WarrantyQueueView;
  search?: string;
}

/** How many claims each view holds, counted in the same search and filters before paging (all = the other three). */
export type WarrantyQueueCounts = Record<WarrantyQueueView, number>;

/** `counts` is null when the server did not send them (an older backend): unknown, never 0. */
export type WarrantyQueueMeta = PaginationMeta & { counts: WarrantyQueueCounts | null };

function readQueueCounts(raw: unknown): WarrantyQueueCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const counts = {} as WarrantyQueueCounts;
  for (const view of WARRANTY_QUEUE_VIEWS) {
    const value = source[view];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null;
    counts[view] = value;
  }
  return counts;
}

export interface TechnicianWarrantyStat {
  technicianId: string;
  fullName: string;
  ordersWithWarranty: number;
  claims: number;
  /** Orders with at least one claim: the rate is claimedOrders / ordersWithWarranty, never above 100%. */
  claimedOrders?: number;
  claimRate: number | null;
  covered: number;
  notCovered: number;
  notCoveredRate: number | null;
  overridden: number;
  overriddenRate: number | null;
  disputed: number;
  disputedRate: number | null;
  declines: number;
  declineRate: number | null;
  lowSample: boolean;
}

const MANAGER_BASE = '/service-manager/warranty-claims';

async function managerPost(claimId: string, action: string, body: object, scope?: StaffKycRequestScope): Promise<StaffWarrantyClaim> {
  const res = await apiClient.post<{ data: StaffWarrantyClaim }>(
    `${MANAGER_BASE}/${encodeURIComponent(claimId)}/${action}`,
    body,
    scope ? staffKycRequestConfig(scope) : undefined,
  );
  return res.data.data;
}

export const warrantyManagerApi = {
  async listQueue(query: WarrantyQueueQuery = {}, scope?: StaffKycRequestScope): Promise<{ data: StaffWarrantyClaim[]; meta: WarrantyQueueMeta }> {
    const params: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '' && value !== false) params[key] = value;
    }
    if (typeof params.search === 'string') params.search = params.search.trim().slice(0, 100) || undefined;
    const config = { params };
    const res = await apiClient.get<{ data: StaffWarrantyClaim[]; meta: PaginationMeta & { counts?: unknown } }>(MANAGER_BASE, scope ? staffKycRequestConfig(scope, config) : config);
    const meta = res.data.meta;
    return { data: res.data.data, meta: { ...meta, counts: readQueueCounts(meta?.counts) } };
  },

  async technicianStats(windowDays = 90, scope?: StaffKycRequestScope): Promise<TechnicianWarrantyStat[]> {
    const config = { params: { windowDays } };
    const res = await apiClient.get<{ data: TechnicianWarrantyStat[] }>(`${MANAGER_BASE}/stats/technicians`, {
      ...config,
      ...(scope ? staffKycRequestConfig(scope) : {}),
    });
    return res.data.data;
  },

  async getDetail(claimId: string, scope?: StaffKycRequestScope): Promise<WarrantyClaimDetail> {
    const config = scope ? staffKycRequestConfig(scope) : undefined;
    const res = await apiClient.get<{ data: StaffWarrantyClaim & Partial<WarrantyClaimDetail> }>(`${MANAGER_BASE}/${encodeURIComponent(claimId)}`, config);
    const data = res.data.data;
    // A backend without the detail block still answers with the claim itself: show that, not a blank page.
    return { ...data, detail: data.detail ?? emptyClaimDetail(), detailLoaded: !!data.detail };
  },

  approve: (
    claimId: string,
    payload: {
      result?: InspectionResult;
      reasonCode?: NotCoveredReason;
      customerNote?: string;
      overrideReason?: string;
    },
    scope?: StaffKycRequestScope,
  ) => managerPost(claimId, 'approve', payload, scope),

  reject: (claimId: string, payload: { reasonCode: NotCoveredReason; customerNote: string }, scope?: StaffKycRequestScope) =>
    managerPost(claimId, 'reject', payload, scope),

  close: (claimId: string, payload: { outcome: 'resolved' | 'rejected' | 'unfixed'; note?: string; refundAmount?: number }, scope?: StaffKycRequestScope) =>
    managerPost(claimId, 'close', payload, scope),

  /** `technicianId` names whose reason is judged: a claim handed over can hold the one of an earlier technician. */
  reviewDecline: (claimId: string, payload: { valid: boolean; note: string; technicianId?: string }, scope?: StaffKycRequestScope) =>
    managerPost(claimId, 'review-decline', payload, scope),

  /** Technicians a claim can be handed to (verified, taking jobs, offering the service, wallet above the minimum). */
  /** FINAL F04: searched by name and paged ({ data, meta: { total, limit, offset } }, limit at most 200). */
  async eligibleTechnicians(
    claimId: string,
    scope?: StaffKycRequestScope,
    query: { search?: string; limit?: number; offset?: number } = {},
  ): Promise<{ items: { id: string; fullName: string; averageRating?: number | null; openClaims?: number }[]; total: number; limit: number; offset: number }> {
    const search = query.search?.trim();
    const params = { claimId, ...(search ? { search } : {}), ...(query.limit ? { limit: query.limit } : {}), ...(query.offset ? { offset: query.offset } : {}) };
    const res = await apiClient.get<{ data: { id: string; fullName: string; averageRating?: number | null; openClaims?: number }[]; meta?: { total?: number; limit?: number; offset?: number } }>(
      `${MANAGER_BASE}/eligible-technicians`, { ...(scope ? staffKycRequestConfig(scope) : {}), params },
    );
    const items = Array.isArray(res.data?.data) ? res.data.data : [];
    const meta = res.data?.meta;
    return {
      items,
      total: typeof meta?.total === 'number' ? meta.total : (query.offset ?? 0) + items.length,
      limit: typeof meta?.limit === 'number' ? meta.limit : query.limit ?? items.length,
      offset: typeof meta?.offset === 'number' ? meta.offset : query.offset ?? 0,
    };
  },

  assign: (claimId: string, payload: { technicianId: string }, scope?: StaffKycRequestScope) => managerPost(claimId, 'assign', payload, scope),

  async listEvidence(claimId: string, scope?: StaffKycRequestScope): Promise<WarrantyEvidenceItem[]> {
    const res = await apiClient.get<{ data: WarrantyEvidenceItem[] }>(
      `${MANAGER_BASE}/${encodeURIComponent(claimId)}/evidence`,
      scope ? staffKycRequestConfig(scope) : undefined,
    );
    return Array.isArray(res.data?.data) ? res.data.data : [];
  },
};
