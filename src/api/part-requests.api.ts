// src/api/part-requests.api.ts
import apiClient, { getHttpStatus } from './client';

export type PartRequestStatus =
  | 'requested'
  | 'ready'
  | 'delivering'
  | 'received'
  | 'completed'
  | 'cancelled';

export type PartRequestType = 'pre_repair' | 'additional' | 'quotation' | 'warranty';
export type FaultyInspectionResult = 'manufacturer' | 'installation' | 'undetermined';

/** Where one warranty part line's faulty units are: counted in by the manager, sent to the manufacturer, judged by it. */
export type FaultyPartStatus = 'awaiting' | 'partial' | 'received' | 'sent_to_manufacturer' | 'manufacturer_accepted' | 'manufacturer_rejected';
export type FaultyManufacturerResult = 'accepted' | 'rejected';
export type FulfillmentMethod = 'pickup' | 'delivery';
export type PartUsageStatus = 'pending' | 'used' | 'returned';
export type PartSource = 'fixhome' | 'technician' | 'external';

export interface PartRequestItem {
  id: string;
  partRequestId: string;
  partCatalogId?: string | null;
  partSource: PartSource;
  partNameSnapshot: string;
  quantity: number;
  unitPriceSnapshot: number;
  usageStatus: PartUsageStatus;
  note?: string | null;
  /** Warranty requests only. */
  faultyStatus?: FaultyPartStatus | null;
  faultyReceivedQty?: number;
  faultyReceivedAt?: string | null;
  faultySentAt?: string | null;
  faultyResultNote?: string | null;
  faultyResultEvidence?: string[] | null;
  faultyResolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PartRequest {
  id: string;
  /** Sent with the manager's warehouse queue so the list needs no call per row (BUG DETECTOR 90). */
  warehouseAllocation?: WarehouseAllocation | null;
  serviceOrderId: string;
  technicianId: string;
  /** Warranty requests only: the claim the free part belongs to. */
  warrantyClaimId?: string | null;
  requestType: PartRequestType;
  fulfillmentMethod: FulfillmentMethod;
  status: PartRequestStatus;
  reason?: string | null;
  shippingFee: number;
  /** W3 paid delivery progress (latest warehouse delivery event); null off that path. */
  w3DeliveryStage?: string | null;
  /** Optional read-only delivery snapshot; absent fields remain LEGACY. */
  shippingPolicyVersion?: string | null;
  customerShippingShare?: number | null;
  technicianShippingShare?: number | null;
  /** Display only when supplied by an authoritative server read. */
  technicianNetLabor?: number | null;
  additionalCostId?: string | null;
  quotationId?: string | null;
  qrToken?: string | null;
  qrGeneratedAt?: string | null;
  receivedAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  preparedByUserId?: string | null;
  /** Warranty only: what the manager found on the faulty part; it decides who pays the new one. */
  faultyInspectionResult?: FaultyInspectionResult | null;
  faultyInspectionNote?: string | null;
  faultyInspectedAt?: string | null;
  /** The technician brings the faulty part back within a deadline after receiving the replacement. */
  faultyReturnDueAt?: string | null;
  faultyReturnedAt?: string | null;
  faultyReturnChargedAt?: string | null;
  chargeTechnician?: boolean;
  createdAt: string;
  updatedAt: string;
  items: PartRequestItem[];
}

export type WarehouseAllocationMode = 'warehouse' | 'legacy';
export type WarehouseAllocationStatus = 'manual_assistance' | 'stock_unavailable' | 'reserved' | 'ready' | 'handed_over' | 'received' | 'released' | null;
export interface WarehouseAllocation {
  partRequestId: string;
  mode: WarehouseAllocationMode;
  status: WarehouseAllocationStatus;
  warehouseId?: string | null;
  warehouseName?: string | null;
  warehouseAddress?: string | null;
  responsibleUserId?: string | null;
  estimatedStraightLineKm?: number | null;
  distanceReference?: 'booking_snapshot' | null;
  distanceNotVerified?: boolean;
  reviewRequired?: boolean;
  manualAssistanceReason?: string | null;
  stockUnavailable?: boolean;
  tokenExpiresAt?: string | null;
  tokenVersion?: number;
  handedOverAt?: string | null;
  receivedAt?: string | null;
}
/** One page of the list; statusCounts covers every status over the same filters (BUG DETECTOR 89). */
export interface PartRequestPage {
  data: PartRequest[];
  total: number;
  statusCounts: Record<string, number> | null;
}

export interface WarehouseAllocationCommandPayload { idempotencyKey: string }
export interface WarehouseQrResponse { allocation: WarehouseAllocation; qrToken: string | null }

export interface CreatePartRequestPayload {
  items: Array<{
    partCatalogId: string;
    quantity: number;
    note?: string;
  }>;
  fulfillmentMethod?: FulfillmentMethod;
  reason?: string;
}

export interface ReceivePartRequestPayload {
  qrToken: string;
}

export interface UpdateItemUsagePayload {
  usageStatus: 'used' | 'returned';
  /** Only for parts enrolled in custody with an exact ledger version. */
  usedQty?: number;
  expectedVersion?: number;
  idempotencyKey?: string;
}

export interface MarkReadyPayload {
  note?: string;
}

export interface MarkDeliveringPayload {
  shippingFee?: number;
  note?: string;
}

export interface QueryPartRequestsParams {
  status?: PartRequestStatus;
  requestType?: PartRequestType;
  fulfillmentMethod?: FulfillmentMethod;
  createdFrom?: string;
  createdTo?: string;
  search?: string;
  serviceOrderId?: string;
  technicianId?: string;
  page?: number;
  pageSize?: number;
}

/**
 * P1 parts custody (owner lock 19/10/2026): the return obligation of one
 * FixHome part line the technician received through QR handover.
 *
 * `outstandingQty` is what is still owed after the Service Manager physically
 * accepted everything received so far. A technician declaration only marks the
 * intent to hand parts back; the obligation ends when the manager accepts the
 * parts at the counter, never when the technician clicks.
 */
export interface PartCustodyReturnRecord {
  partRequestId: string;
  partRequestItemId: string;
  partNameSnapshot: string;
  issuedQty: number;
  usedQty: number;
  declaredQty: number;
  /** Quantity in declaration requests still waiting for the manager; not in the ledger until the manager reviews them. */
  pendingRequestQty?: number;
  managerAcceptedQty: number;
  outstandingQty: number;
  version: number;
  trackingOnly?: boolean;
  usageRecorded?: boolean;
  /** References the Backend may attach (P1 lock contract, still being wired). */
  id?: string;
  orderId?: string;
  technicianId?: string;
  technicianName?: string | null;
  /** The return goes back into a W2 warehouse's stock; the queue marks it for the whole page in one read. */
  warehouseAllocated?: boolean;
  discrepancies?: Array<{ declaredQty: number; observedQty: number; occurredAt: string }>;
  returnStatus?: string;
  returnDueQty?: number;
  returnedGoodQty?: number;
  returnedDamagedQty?: number;
  compensatedQty?: number;
  returnDueAt?: string | null;
  reminderSentAt?: string | null;
  isOverdue?: boolean;
  warehouseId?: string | null;
  warehouseName?: string | null;
  handedOverAt?: string;
  cohortActivatedAt?: string;
}

export type PartReturnRequestStatus = 'PENDING' | 'ACCEPTED' | 'PARTIALLY_ACCEPTED' | 'REJECTED';
export type PartReturnConditionType = 'GOOD' | 'SCRATCHED' | 'DAMAGED';

export interface PartReturnRequestRecord {
  id: string;
  custodyId: string;
  serviceOrderId: string;
  partRequestId: string;
  partRequestCode: string;
  partRequestItemId: string;
  warehouseId: string | null;
  warehouseName: string | null;
  technicianId: string;
  technicianName: string | null;
  technicianPhone: string | null;
  partNameSnapshot: string;
  issuedQty: number;
  usedQty: number;
  returnDueQty: number;
  declaredQty: number;
  acceptedQty: number;
  rejectedQty: number;
  status: PartReturnRequestStatus;
  condition: PartReturnConditionType | null;
  rejectionReason: string | null;
  technicianNote: string | null;
  reviewNote: string | null;
  evidenceUrls: string[];
  reviewedByUserId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  custodyOutstandingQty: number;
  custodyVersion: number;
  returnDueAt: string | null;
  isOverdue: boolean;
}

export interface PartReturnRequestSummaryMeta {
  pendingCount: number;
  acceptedCount: number;
  partiallyAcceptedCount: number;
  rejectedCount: number;
}

export interface PartReturnViolationRecord {
  id: string;
  custodyId: string;
  serviceOrderId: string;
  partRequestId: string;
  partRequestCode: string;
  partRequestItemId: string;
  warehouseId: string | null;
  warehouseName: string | null;
  technicianId: string;
  technicianName: string | null;
  technicianPhone: string | null;
  partNameSnapshot: string;
  outstandingQtySnapshot: number;
  currentOutstandingQty: number;
  issuedQty: number;
  usedQty: number;
  managerAcceptedQty: number;
  compensatedQty: number;
  custodyVersion: number;
  dueAt: string;
  status: 'OPEN' | 'RESOLVED' | 'WAIVED';
  resolutionType: 'RETURNED' | 'COMPENSATED_EXTERNAL' | 'WRITTEN_OFF' | null;
  resolvedAt: string | null;
  resolvedByUserId: string | null;
  resolvedByName: string | null;
  resolutionReason: string | null;
  evidenceUrls: string[];
  createdAt: string;
}

export interface TechnicianRestrictionStatus {
  restricted: boolean;
  canAcceptNewJobs: boolean;
  canWithdraw: boolean;
  activeOrdersAffected: boolean;
  walletAutoDeducted: boolean;
  blockReasons: string[];
  openViolationsCount: number;
  overdueCustodyCount: number;
  totalOutstandingQty: number;
  nextDueAt: string | null;
  openViolations: Array<{
    id: string;
    custodyId: string;
    partRequestId: string;
    partNameSnapshot: string;
    outstandingQtySnapshot: number;
    currentOutstandingQty: number;
    dueAt: string;
    createdAt: string;
  }>;
}

/** The three groups of the technician's return page (BUG DETECTOR 302, PO). */
export type MyReturnGroup = 'need_declare' | 'awaiting_manager' | 'completed';
export interface MyReturnGroupCount { qty: number; rows: number; orders: number }
export interface MyReturnsPage {
  records: PartCustodyReturnRecord[];
  /** Counters of every group from the server; null when the server does not send them. */
  counts: Record<MyReturnGroup | 'exception' | 'all', MyReturnGroupCount> | null;
}

/**
 * Group of one line, the same as the server's: outstanding needs declaring; declared or
 * partially received waits for the manager; nothing left (all used, or received) is completed.
 * A reported mismatch belongs to none of them.
 */
export function partReturnGroup(record: PartCustodyReturnRecord): MyReturnGroup | null {
  switch (record.returnStatus) {
    case 'outstanding': return 'need_declare';
    case 'declared': case 'partially_received': return 'awaiting_manager';
    case 'not_required': case 'received': return 'completed';
    case 'exception': return null;
  }
  if (record.discrepancies?.length && record.outstandingQty > 0) return null;
  if (record.outstandingQty <= 0) return 'completed';
  return record.declaredQty > 0 ? 'awaiting_manager' : 'need_declare';
}

const groupCount = (value: unknown): MyReturnGroupCount => {
  const v = (value ?? {}) as Record<string, unknown>;
  const n = (x: unknown) => (Number.isSafeInteger(Number(x)) && Number(x) >= 0 ? Number(x) : 0);
  return { qty: n(v.qty), rows: n(v.rows), orders: n(v.orders) };
};

export interface DeclareReturnPayload {
  quantity: number;
  expectedVersion: number;
  idempotencyKey: string;
}

export interface AcceptReturnPayload {
  quantity: number;
  expectedVersion: number;
  idempotencyKey: string;
}

/**
 * One key per user action, reused only when the same action is retried after a
 * failure; the Backend rejects a key reused with a different request.
 */
export function createIdempotencyKey(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${random}`;
}

/**
 * The return feature is gated: with the flag off the routes are absent (404),
 * the role may not read them (403) or the environment has not enabled them
 * (501), or activation is not yet available (503). Screens then hide the return UI and keep QR/usage working.
 */
export function isPartReturnsUnavailableError(err: unknown): boolean {
  const status = getHttpStatus(err);
  return status === 403 || status === 404 || status === 501 || status === 503;
}

/**
 * Read-only Service Manager review of FixHome parts handed over before custody
 * enrollment (Backend T3b). There is no custody ledger for these rows, so the
 * receipt state is UNKNOWN: never accepted, returned or outstanding quantities.
 */
export type LegacyManualReviewKind = 'legacy_manual_review';
export type LegacyManualReviewReceiptState = 'UNKNOWN';
export type LegacyReviewStatus = 'INVESTIGATING' | 'PHYSICALLY_VERIFIED' | 'DISCREPANCY_RECORDED';
export interface LegacyManualReviewCommand {
  commandId: string;
  expectedVersion: number;
  status: LegacyReviewStatus;
  reason: string;
  evidenceReferenceId?: string;
  observedQty?: number;
  correctsEventId?: string;
  correctionReason?: string;
}
export interface LegacyManualReviewEvent extends LegacyManualReviewCommand {
  id: string;
  version: number;
  actorUserId: string;
  actorRole: 'service_manager';
  occurredAt: string;
  orderId: string;
  technicianId: string;
  partRequestId: string;
  partRequestItemId: string;
}
export interface LegacyManualReviewView {
  receiptState: 'UNKNOWN';
  manualReviewState: 'UNKNOWN' | LegacyReviewStatus;
  lastManualReview: LegacyManualReviewEvent | null;
}

export interface LegacyManualReviewRecord {
  kind: LegacyManualReviewKind;
  receiptState: LegacyManualReviewReceiptState;
  orderId: string;
  partRequestId: string;
  partRequestItemId: string;
  technicianId: string;
  requestType: PartRequestType;
  requestStatus: PartRequestStatus;
  handedOverAt: string;
  partCatalogId: string | null;
  partNameSnapshot: string;
  issuedQty: number;
  /** Absent on the T3 read-only Backend: do not enable the T11 form there. */
  manualReviewState?: LegacyManualReviewView['manualReviewState'];
  lastManualReview?: LegacyManualReviewEvent | null;
}

export interface LegacyManualReviewPage {
  data: LegacyManualReviewRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LegacyManualReviewParams {
  page?: number;
  pageSize?: number;
}

const LEGACY_MANUAL_REVIEW_PATH = '/part-returns/legacy-manual-review';
const LEGACY_MAX_PAGE = 1_000_000;
const LEGACY_MAX_PAGE_SIZE = 100;
const LEGACY_MAX_ISSUED_QTY = 1_000_000;
const LEGACY_DEFAULT_PAGE_SIZE = 20;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Every type the Backend lists; a warranty line without custody is also verified by hand (BUG DETECTOR 92).
const PART_REQUEST_TYPES: readonly PartRequestType[] = ['pre_repair', 'additional', 'quotation', 'warranty'];
const PART_REQUEST_STATUSES: readonly PartRequestStatus[] = [
  'requested',
  'ready',
  'delivering',
  'received',
  'completed',
  'cancelled',
];

/** The response is not the T3b contract; the screen must show an error, never an invented row. */
export class LegacyManualReviewPayloadError extends Error {
  constructor() {
    super('Dữ liệu linh kiện lịch sử không hợp lệ.');
    this.name = 'LegacyManualReviewPayloadError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readCount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function readUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new LegacyManualReviewPayloadError();
  return value;
}

function readName(value: unknown): string {
  if (typeof value !== 'string') throw new LegacyManualReviewPayloadError();
  const name = value.trim();
  if (!name || name.length > 500) throw new LegacyManualReviewPayloadError();
  return name;
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new LegacyManualReviewPayloadError();
  return value as T;
}

function readHandedOverAt(value: unknown): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new LegacyManualReviewPayloadError();
  return value;
}

function readIssuedQty(value: unknown): number {
  const quantity = readCount(value);
  if (quantity === null || quantity < 1 || quantity > LEGACY_MAX_ISSUED_QTY) throw new LegacyManualReviewPayloadError();
  return quantity;
}

function readLegacyRecord(value: unknown): LegacyManualReviewRecord {
  if (!isRecord(value)) throw new LegacyManualReviewPayloadError();
  if (value.kind !== 'legacy_manual_review' || value.receiptState !== 'UNKNOWN') {
    throw new LegacyManualReviewPayloadError();
  }
  const row: LegacyManualReviewRecord = {
    kind: 'legacy_manual_review',
    receiptState: 'UNKNOWN',
    orderId: readUuid(value.orderId),
    partRequestId: readUuid(value.partRequestId),
    partRequestItemId: readUuid(value.partRequestItemId),
    technicianId: readUuid(value.technicianId),
    requestType: readEnum(value.requestType, PART_REQUEST_TYPES),
    requestStatus: readEnum(value.requestStatus, PART_REQUEST_STATUSES),
    handedOverAt: readHandedOverAt(value.handedOverAt),
    partCatalogId: value.partCatalogId === null ? null : readUuid(value.partCatalogId),
    partNameSnapshot: readName(value.partNameSnapshot),
    issuedQty: readIssuedQty(value.issuedQty),
  };
  if ('manualReviewState' in value || 'lastManualReview' in value) Object.assign(row, readLegacyReview(value, row));
  return row;
}

const REVIEW_STATUSES: readonly LegacyReviewStatus[] = ['INVESTIGATING', 'PHYSICALLY_VERIFIED', 'DISCREPANCY_RECORDED'];
const reviewText = (value: unknown): string => {
  if (typeof value !== 'string') throw new LegacyManualReviewPayloadError();
  const text = value.trim();
  if (text.length < 5 || text.length > 300 || !/^(?![\s\S]*(?:https?:\/\/|www\.|@|\+?\d[\d .()-]{8,}\d))[^\x00-\x1f\x7f]+$/i.test(text)) throw new LegacyManualReviewPayloadError();
  return text;
};
/** Mirrors DTO bounds for feedback only; the SM-only Backend remains authoritative. */
export function legacyReviewCommand(input: LegacyManualReviewCommand): LegacyManualReviewCommand {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) throw new LegacyManualReviewPayloadError();
  const command: LegacyManualReviewCommand = { commandId: readUuid(input.commandId).toLowerCase(),
    expectedVersion: input.expectedVersion, status: readEnum(input.status, REVIEW_STATUSES), reason: reviewText(input.reason) };
  if (input.evidenceReferenceId !== undefined) command.evidenceReferenceId = readUuid(input.evidenceReferenceId).toLowerCase();
  if (command.status === 'PHYSICALLY_VERIFIED' && !command.evidenceReferenceId) throw new LegacyManualReviewPayloadError();
  if (input.observedQty !== undefined) {
    if (!Number.isInteger(input.observedQty) || input.observedQty < 0 || input.observedQty > 100
      || !command.evidenceReferenceId || command.status === 'INVESTIGATING') throw new LegacyManualReviewPayloadError();
    command.observedQty = input.observedQty;
  }
  if (input.correctsEventId !== undefined || input.correctionReason !== undefined) {
    command.correctsEventId = readUuid(input.correctsEventId).toLowerCase();
    command.correctionReason = reviewText(input.correctionReason);
  }
  return command;
}
function readLegacyReview(value: unknown, source: LegacyManualReviewRecord): LegacyManualReviewView {
  if (!isRecord(value) || value.receiptState !== 'UNKNOWN') throw new LegacyManualReviewPayloadError();
  if (value.manualReviewState === 'UNKNOWN' && value.lastManualReview === null)
    return { receiptState: 'UNKNOWN', manualReviewState: 'UNKNOWN', lastManualReview: null };
  const state = readEnum(value.manualReviewState, REVIEW_STATUSES);
  const event = value.lastManualReview;
  if (!isRecord(event) || event.status !== state || event.actorRole !== 'service_manager'
    || !Number.isSafeInteger(event.version) || (event.version as number) < 1
    || event.expectedVersion !== (event.version as number) - 1
    || ['orderId', 'technicianId', 'partRequestId', 'partRequestItemId'].some(key => event[key] !== source[key as keyof LegacyManualReviewRecord])) throw new LegacyManualReviewPayloadError();
  const command = legacyReviewCommand(event as unknown as LegacyManualReviewCommand);
  return { receiptState: 'UNKNOWN', manualReviewState: state, lastManualReview: { ...command,
    id: readUuid(event.id), version: event.version as number, actorUserId: readUuid(event.actorUserId),
    actorRole: 'service_manager', occurredAt: readHandedOverAt(event.occurredAt),
    orderId: source.orderId, technicianId: source.technicianId, partRequestId: source.partRequestId, partRequestItemId: source.partRequestItemId } };
}

/** Bounded integers only, so no request value can change the fixed endpoint or inject a query. */
function safeLegacyPagination(params?: LegacyManualReviewParams): { page: number; pageSize: number } {
  const requestedPage = params?.page;
  const requestedPageSize = params?.pageSize;
  const page = typeof requestedPage === 'number' && Number.isSafeInteger(requestedPage) && requestedPage >= 1
    ? Math.min(requestedPage, LEGACY_MAX_PAGE)
    : 1;
  const pageSize = typeof requestedPageSize === 'number' && Number.isSafeInteger(requestedPageSize) && requestedPageSize >= 1
    ? Math.min(requestedPageSize, LEGACY_MAX_PAGE_SIZE)
    : LEGACY_DEFAULT_PAGE_SIZE;
  return { page, pageSize };
}

function parseLegacyPage(body: unknown, requested: { page: number; pageSize: number }): LegacyManualReviewPage {
  if (!isRecord(body) || !Array.isArray(body.data) || !isRecord(body.meta)) {
    throw new LegacyManualReviewPayloadError();
  }
  const total = readCount(body.meta.total);
  const page = readCount(body.meta.page);
  const pageSize = readCount(body.meta.pageSize);
  if (total === null || page === null || pageSize === null) throw new LegacyManualReviewPayloadError();
  if (page < 1 || page > LEGACY_MAX_PAGE || pageSize < 1 || pageSize > LEGACY_MAX_PAGE_SIZE) {
    throw new LegacyManualReviewPayloadError();
  }
  if (total < body.data.length) throw new LegacyManualReviewPayloadError();
  if (page !== requested.page || pageSize !== requested.pageSize) throw new LegacyManualReviewPayloadError();
  return {
    data: body.data.map(readLegacyRecord),
    total,
    page,
    pageSize,
  };
}

export const partRequestsApi = {
  async reviewLegacyItem(source: LegacyManualReviewRecord, input: LegacyManualReviewCommand): Promise<LegacyManualReviewView> {
    const command = legacyReviewCommand(input);
    const response = await apiClient.post<{ data: unknown }>(`${LEGACY_MANUAL_REVIEW_PATH}/${readUuid(source.partRequestItemId)}`, command);
    const result = readLegacyReview(response.data?.data, source);
    const event = result.lastManualReview;
    if (!event || Object.entries(command).some(([key, value]) => event[key as keyof LegacyManualReviewEvent] !== value)) throw new LegacyManualReviewPayloadError();
    return result;
  },
  async regenerateQr(requestId: string): Promise<PartRequest> {
    const response = await apiClient.patch<{ data: PartRequest }>(`/part-requests/${requestId}/qr`, {});
    return response.data.data;
  },
  /**
   * Flow 1: Technician creates a Pre-Repair Parts Request
   */
  async createPreRepair(
    orderId: string,
    payload: CreatePartRequestPayload,
  ): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(
      `/service-orders/${orderId}/part-requests`,
      payload,
    );
    return res.data.data;
  },

  /**
   * Get all parts requests for a Service Order
   */
  async getByOrderId(orderId: string): Promise<PartRequest[]> {
    const res = await apiClient.get<{ data: PartRequest[] }>(
      `/service-orders/${orderId}/part-requests`,
    );
    // A W3 delivery the technician has received stays 'requested' in storage; the backend reads it
    // as received for completion, so the order pages do the same (usage, completion, labels).
    return (res.data.data || []).map((request) => request.status === 'requested' && request.w3DeliveryStage === 'TECHNICIAN_RECEIVED'
      ? { ...request, status: 'received' as PartRequest['status'] } : request);
  },

  /**
   * Technician scans QR code to receive parts
   */
  async receiveByQr(
    requestId: string,
    payload: ReceivePartRequestPayload,
  ): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(
      `/part-requests/${requestId}/receive`,
      payload,
    );
    return res.data.data;
  },

  /**
   * Technician updates part item usage: USED or RETURNED
   */
  async updateItemUsage(
    requestId: string,
    itemId: string,
    payload: UpdateItemUsagePayload,
  ): Promise<PartRequestItem> {
    const res = await apiClient.patch<{ data: PartRequestItem }>(
      `/part-requests/${requestId}/items/${itemId}/usage`,
      payload,
    );
    return res.data.data;
  },

  /**
   * Cancel a parts request
   */
  async cancel(requestId: string, reason?: string): Promise<PartRequest> {
    const res = await apiClient.patch<{ data: PartRequest }>(
      `/part-requests/${requestId}/cancel`,
      { reason },
    );
    return res.data.data;
  },

  /**
   * SM / Admin: Query all parts requests with pagination & filters
   */
  async getAll(
    params?: QueryPartRequestsParams,
  ): Promise<PartRequestPage> {
    const res = await apiClient.get<{
      data: PartRequest[];
      meta: { total: number; statusCounts?: Record<string, number> };
    }>('/part-requests', { params });
    return {
      data: res.data.data || [],
      total: res.data.meta?.total || 0,
      statusCounts: res.data.meta?.statusCounts ?? null,
    };
  },

  /** SM: list requests assigned to the manager's warehouses by Backend ownership scope. */
  async getWarehouseTasks(
    params?: QueryPartRequestsParams,
  ): Promise<PartRequestPage> {
    const res = await apiClient.get<{
      success: true;
      data: PartRequest[];
      meta: { total: number; statusCounts?: Record<string, number> };
    }>('/part-requests/warehouse-tasks', { params });
    return {
      data: res.data.data,
      total: res.data.meta.total,
      statusCounts: res.data.meta.statusCounts ?? null,
    };
  },

  /**
   * Get single part request detail
   */
  async getById(requestId: string): Promise<PartRequest> {
    const res = await apiClient.get<{ data: PartRequest }>(
      `/part-requests/${requestId}`,
    );
    return res.data.data;
  },

  async getWarehouseAllocation(requestId: string): Promise<WarehouseAllocation> {
    const response = await apiClient.get<{ data: WarehouseAllocation }>(`/part-requests/${requestId}/warehouse-allocation`);
    return response.data.data;
  },

  async reserveWarehouse(requestId: string, payload: WarehouseAllocationCommandPayload): Promise<WarehouseAllocation> {
    const response = await apiClient.post<{ data: WarehouseAllocation }>(`/part-requests/${requestId}/warehouse-reserve`, payload);
    return response.data.data;
  },

  async prepareWarehouseQr(requestId: string, payload: WarehouseAllocationCommandPayload): Promise<WarehouseQrResponse> {
    const response = await apiClient.post<{ data: WarehouseQrResponse }>(`/part-requests/${requestId}/warehouse-qr`, payload);
    return response.data.data;
  },

  async confirmWarehouseHandover(requestId: string, payload: { qrToken: string; idempotencyKey: string }): Promise<WarehouseQrResponse> {
    const response = await apiClient.post<{ data: WarehouseQrResponse }>(`/part-requests/${requestId}/warehouse-handover`, payload);
    return response.data.data;
  },

  /** The technician reports the faulty part was brought back to the warehouse. */
  async returnFaultyPart(requestId: string, payload: { note?: string; evidenceRefs?: string[] } = {}): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(`/part-requests/${requestId}/faulty-return`, payload);
    return res.data.data;
  },

  /** SM counts faulty units in at the warehouse, per line; may be repeated for the rest. */
  async receiveFaultyParts(requestId: string, payload: { items: { itemId: string; quantity: number }[]; note?: string }): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(`/part-requests/${requestId}/faulty-receipt`, payload);
    return res.data.data;
  },

  /** SM sends counted-in lines to the manufacturer. */
  async sendFaultyToManufacturer(requestId: string, payload: { itemIds: string[] }): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(`/part-requests/${requestId}/faulty-shipment`, payload);
    return res.data.data;
  },

  /** SM records the manufacturer's verdict; a rejection makes the technician pay the received units. */
  async recordFaultyResult(
    requestId: string,
    payload: { itemIds: string[]; result: FaultyManufacturerResult; note?: string; evidenceRefs?: string[] },
  ): Promise<PartRequest> {
    const res = await apiClient.post<{ data: PartRequest }>(`/part-requests/${requestId}/faulty-result`, payload);
    return res.data.data;
  },

  /**
   * SM marks parts request READY (generates QR code token)
   */
  async markReady(
    requestId: string,
    payload?: MarkReadyPayload,
  ): Promise<PartRequest> {
    const res = await apiClient.patch<{ data: PartRequest }>(
      `/part-requests/${requestId}/ready`,
      payload || {},
    );
    return res.data.data;
  },

  /**
   * SM marks delivery parts DELIVERING
   */
  async markDelivering(
    requestId: string,
    payload?: MarkDeliveringPayload,
  ): Promise<PartRequest> {
    const res = await apiClient.patch<{ data: PartRequest }>(
      `/part-requests/${requestId}/delivering`,
      payload || {},
    );
    return res.data.data;
  },

  /**
   * P1: FixHome part-return obligations of one service order (technician owner
   * or Service Manager). Absent while the feature flag is off.
   */
  async getReturnsByOrderId(orderId: string): Promise<PartCustodyReturnRecord[]> {
    const res = await apiClient.get<{ data: PartCustodyReturnRecord[] }>(
      `/service-orders/${orderId}/part-returns`,
    );
    return res.data.data || [];
  },

  /**
   * Service Manager: the part-return rows of several orders in one read (one page of the
   * part-request list); every asked order is a key, empty when it has none.
   */
  async getReturnsByOrderIds(orderIds: string[]): Promise<Record<string, PartCustodyReturnRecord[]>> {
    const res = await apiClient.get<{ data: Record<string, PartCustodyReturnRecord[]> }>(
      '/part-returns/by-orders',
      { params: { orderIds: orderIds.join(',') } },
    );
    return res.data.data || {};
  },

  /**
   * P1: manager queue of technician declarations waiting for the physical
   * check at the counter; oldest first.
   */
  async getPendingReturns(): Promise<PartCustodyReturnRecord[]> {
    const res = await apiClient.get<{ data: PartCustodyReturnRecord[] }>(
      '/part-returns/pending',
    );
    return res.data.data || [];
  },

  /**
   * P1: Technician part-return obligations across all active custody records.
   * Capped at 100 rows on backend. Returns [] or throws if unavailable.
   */
  async getMyReturns(): Promise<PartCustodyReturnRecord[]> {
    return (await partRequestsApi.getMyReturnsSummary()).records;
  },

  /** Open obligations plus how many parts are already settled ("Đã hoàn tất"), in one call. */
  async getMyReturnsSummary(): Promise<{ records: PartCustodyReturnRecord[]; completedQty: number | null }> {
    const res = await apiClient.get<{ data: PartCustodyReturnRecord[]; meta?: { completedQty?: unknown } }>(
      '/part-returns/mine',
    );
    const completed = Number(res.data.meta?.completedQty);
    return {
      records: res.data.data || [],
      completedQty: Number.isSafeInteger(completed) && completed >= 0 ? completed : null,
    };
  },

  /** One group of the return page (or all lines), with every group's counters from the server. */
  async getMyReturnsPage(status: MyReturnGroup | 'all', page = 1, pageSize = 100): Promise<MyReturnsPage> {
    const res = await apiClient.get<{ data: PartCustodyReturnRecord[]; meta?: { groups?: Record<string, unknown> } }>(
      '/part-returns/mine',
      { params: { status, page, pageSize } },
    );
    const groups = res.data.meta?.groups;
    return {
      records: res.data.data || [],
      counts: groups && typeof groups === 'object'
        ? {
          need_declare: groupCount(groups.need_declare),
          awaiting_manager: groupCount(groups.awaiting_manager),
          completed: groupCount(groups.completed),
          exception: groupCount(groups.exception),
          all: groupCount(groups.all),
        }
        : null,
    };
  },

  /**
   * Service Manager only: legacy FixHome handovers without a custody ledger.
   * Read-only; every row is UNKNOWN, so no accept or discrepancy action exists.
   */
  async getLegacyManualReview(params?: LegacyManualReviewParams): Promise<LegacyManualReviewPage> {
    const safe = safeLegacyPagination(params);
    const res = await apiClient.get<unknown>(LEGACY_MANUAL_REVIEW_PATH, {
      params: { page: safe.page, pageSize: safe.pageSize },
    });
    return parseLegacyPage(res.data, safe);
  },

  /**
   * The technician declares unused quantity: one request the Service Manager reviews
   * (the same one every declaration makes). This is never a completed return.
   */
  async declareReturn(
    requestId: string,
    itemId: string,
    payload: DeclareReturnPayload,
  ): Promise<PartCustodyReturnRecord | null> {
    await apiClient.post('/part-returns/requests', {
      partRequestId: requestId,
      partRequestItemId: itemId,
      quantity: payload.quantity,
      idempotencyKey: payload.idempotencyKey,
    });
    return null;
  },

  /**
   * P1: the Service Manager records the quantity physically received. A
   * quantity smaller than declared leaves the remainder outstanding.
   */
  async acceptReturn(
    requestId: string,
    itemId: string,
    payload: AcceptReturnPayload,
  ): Promise<PartCustodyReturnRecord | null> {
    const res = await apiClient.post<{ data?: PartCustodyReturnRecord | null }>(
      `/part-requests/${requestId}/items/${itemId}/accept-return`,
      payload,
    );
    return res.data.data ?? null;
  },

  async getReturnRequests(params?: {
    status?: PartReturnRequestStatus | 'ALL';
    warehouseId?: string;
    orderId?: string;
    technicianId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ data: PartReturnRequestRecord[]; total: number; page: number; pageSize: number; summary: PartReturnRequestSummaryMeta }> {
    const res = await apiClient.get<{
      data: PartReturnRequestRecord[];
      meta?: { total?: number; page?: number; pageSize?: number; summary?: PartReturnRequestSummaryMeta };
    }>('/part-returns/requests', { params });
    return {
      data: res.data.data || [],
      total: Number(res.data.meta?.total ?? 0),
      page: Number(res.data.meta?.page ?? params?.page ?? 1),
      pageSize: Number(res.data.meta?.pageSize ?? params?.pageSize ?? 20),
      summary: res.data.meta?.summary ?? { pendingCount: 0, acceptedCount: 0, partiallyAcceptedCount: 0, rejectedCount: 0 },
    };
  },

  async submitReturnRequest(payload: {
    partRequestId: string;
    partRequestItemId: string;
    quantity: number;
    condition?: PartReturnConditionType;
    note?: string;
    evidenceUrls?: string[];
    idempotencyKey: string;
  }): Promise<PartReturnRequestRecord> {
    const res = await apiClient.post<{ data: PartReturnRequestRecord }>('/part-returns/requests', payload);
    return res.data.data;
  },

  async reviewReturnRequest(
    requestRowId: string,
    payload: {
      acceptedQty: number;
      condition?: PartReturnConditionType;
      rejectionReason?: string;
      reviewNote?: string;
      evidenceUrls?: string[];
    },
  ): Promise<PartReturnRequestRecord> {
    const res = await apiClient.post<{ data: PartReturnRequestRecord }>(
      `/part-returns/requests/${requestRowId}/review`,
      payload,
    );
    return res.data.data;
  },

  async getPartReturnViolations(params?: {
    status?: 'OPEN' | 'RESOLVED' | 'WAIVED' | 'ALL';
    technicianId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    data: PartReturnViolationRecord[];
    total: number;
    page: number;
    pageSize: number;
    summary: { openCount: number; resolvedCount: number; waivedCount: number };
  }> {
    const res = await apiClient.get<{
      data: PartReturnViolationRecord[];
      meta?: { total?: number; page?: number; pageSize?: number; summary?: { openCount: number; resolvedCount: number; waivedCount: number } };
    }>('/part-returns/violations', { params });
    return {
      data: res.data.data || [],
      total: Number(res.data.meta?.total ?? 0),
      page: Number(res.data.meta?.page ?? params?.page ?? 1),
      pageSize: Number(res.data.meta?.pageSize ?? params?.pageSize ?? 20),
      summary: res.data.meta?.summary ?? { openCount: 0, resolvedCount: 0, waivedCount: 0 },
    };
  },

  async resolvePartReturnViolation(
    violationId: string,
    payload: {
      resolutionType: 'COMPENSATED_EXTERNAL' | 'WRITTEN_OFF' | 'WAIVED';
      reason: string;
      evidenceUrls?: string[];
      idempotencyKey: string;
    },
  ): Promise<PartReturnViolationRecord> {
    const res = await apiClient.post<{ data: PartReturnViolationRecord }>(
      `/part-returns/violations/${violationId}/resolve`,
      payload,
    );
    return res.data.data;
  },

  async compensateCustody(
    requestId: string,
    itemId: string,
    payload: {
      quantity: number;
      expectedVersion: number;
      idempotencyKey: string;
      resolutionType: 'COMPENSATED_EXTERNAL' | 'WRITTEN_OFF';
      reason: string;
      evidenceUrls?: string[];
    },
  ): Promise<PartCustodyReturnRecord> {
    const res = await apiClient.post<{ data: PartCustodyReturnRecord }>(
      `/part-requests/${requestId}/items/${itemId}/compensate`,
      payload,
    );
    return res.data.data;
  },

  async getMyPartReturnRestrictions(): Promise<TechnicianRestrictionStatus> {
    const res = await apiClient.get<{ data: TechnicianRestrictionStatus }>('/part-returns/restrictions/me');
    return res.data.data;
  },
};
