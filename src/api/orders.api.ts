// src/api/orders.api.ts
import apiClient, { staffKycRequestConfig } from './client';
import * as clientModule from './client';
import type { StaffKycRequestScope } from './client';
import { filterParams, readPage, type ListFilter, type PageResult } from './paging';
import type { WarrantyClaimStatus } from '../utils/warranty-claim';
import type { BookingSlot, SessionOption } from '../utils/booking-session';
import { readFailedWorkFinance } from './stopped-work-finance.api';
import { isOrderWorkStopped } from '../utils/order-work-stopped';
import { parseDayKey } from '../utils/vn-time';
import { readQuoteDeclined, readTechnicianOutcome, type QuoteDeclined, type TechnicianGuaranteeOutcome } from '../utils/guarantee';
import { readCancellation, type OrderCancellation } from '../utils/cancellation';
import {
  readAssignmentHistory,
  readCancellationCounts,
  readTechnicianAtCancel,
  type AssignmentHistory,
  type CancelActorKey,
  type CancellationCounts,
  type TechnicianAtCancel,
} from '../utils/cancellation-history';

export type ConsoleOrderBoardDateField = 'createdAt' | 'scheduledAt';

export type PartRecordFlag = 'PARTS_RATIO_HIGH' | 'RECEIPT_MARKUP_HIGH' | 'SERIAL_DUPLICATE' | 'CUSTOMER_PAID_MISMATCH';
export interface ConsolePartRecordSummary {
  customerReportedPaidVnd: number | null | undefined;
  flags: PartRecordFlag[] | undefined;
}

const PART_RECORD_FLAGS = new Set<PartRecordFlag>(['PARTS_RATIO_HIGH', 'RECEIPT_MARKUP_HIGH', 'SERIAL_DUPLICATE', 'CUSTOMER_PAID_MISMATCH']);

/** Read only the named staff-facing fields from the existing service-order response. */
export function readConsolePartRecordSummary(value: unknown): ConsolePartRecordSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const partRecord = (value as { partRecord?: unknown }).partRecord;
  if (!partRecord || typeof partRecord !== 'object' || Array.isArray(partRecord)) return undefined;
  const summary = partRecord as { customerReportedPaidVnd?: unknown; flags?: unknown };
  const amount = summary.customerReportedPaidVnd;
  const customerReportedPaidVnd = amount === null
    ? null
    : typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? amount : undefined;
  const flags = Array.isArray(summary.flags)
    ? summary.flags.filter((flag): flag is PartRecordFlag => PART_RECORD_FLAGS.has(flag as PartRecordFlag))
    : undefined;
  return { customerReportedPaidVnd, flags };
}

export interface ConsoleOrderBoardFilter extends ListFilter {
  serviceId?: string | null;
  dateField?: ConsoleOrderBoardDateField | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

const BOARD_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidBoardDayKey(key: string): boolean {
  const parsed = parseDayKey(key);
  if (!parsed) return false;
  if (parsed.month < 1 || parsed.month > 12 || parsed.day < 1 || parsed.day > 31) return false;
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return utc.getUTCFullYear() === parsed.year && utc.getUTCMonth() === parsed.month - 1 && utc.getUTCDate() === parsed.day;
}

function buildBoardRequestConfig(scope: StaffKycRequestScope, params: Record<string, string | number>) {
  const helper = (clientModule as { staffKycRequestConfig?: typeof import('./client').staffKycRequestConfig }).staffKycRequestConfig;
  if (typeof helper === 'function') {
    return helper(scope, { params });
  }
  return {
    params,
    headers: { Authorization: `Bearer ${scope.accessToken}` },
    signal: scope.signal,
    staffKycScoped: true as const,
  };
}

export type CanonicalOrderStatus =
  | 'ACCEPTED'
  | 'EN_ROUTE'
  | 'UNDER_REPAIR'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'accepted'
  | 'en_route'
  | 'under_repair'
  | 'completed'
  | 'cancelled'
  | 'ARRIVED' // UI transitional alias
  | 'IN_PROGRESS'; // UI transitional alias

export interface HistoricalOrderItem {
  workStopped?: boolean;
  operationalDisposition?: 'STOPPED' | 'STOP_REQUIRES_REVIEW';
  id: string;
  code: string;
  status: CanonicalOrderStatus;
  createdAt: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
  historical: true;
  /** Who ended the order; the reason only for a system sentence or this technician's own words. */
  cancelledBy?: 'customer' | 'system' | 'technician' | 'service_manager' | 'admin' | null;
  cancelReason?: string | null;
  /** Who, why and the manager's quote decision; absent on an older server. */
  cancellation?: OrderCancellation;
  /** What the customer's guarantee brought this technician, once concluded. */
  guaranteeOutcome?: TechnicianGuaranteeOutcome;
  serviceName?: string | null;
  /** Only for the technician who quoted a visit whose inspection fee is due: where to collect it. */
  inspectionVisitGroupId?: string;
  /** The customer refused this technician's quote. */
  quoteDeclined?: QuoteDeclined;
}

export type TechnicianOrderItem = ServiceOrderItem | HistoricalOrderItem;

/** One finished or cancelled order, as the repair-history read model returns it. */
export interface RepairHistoryItem {
  orderId: string;
  bookingId: string;
  code: string;
  status: string;
  serviceName?: string | null;
  technicianName?: string | null;
  addressSummary?: string | null;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  completedAt?: string | null;
  cancelledAt?: string | null;
}
export const isHistoricalOrder = (order: TechnicianOrderItem): order is HistoricalOrderItem =>
  (order as HistoricalOrderItem).historical === true;
/**
 * The technician stepped off this order (withdrew, or was replaced) while it is still
 * open: its own status ("on the way") is someone else's now, so it is shown as left.
 */
export const isReleasedJob = (order: HistoricalOrderItem): boolean =>
  !['completed', 'cancelled'].includes(String(order.status).toLowerCase());
/** One line telling a technician why a historical order ended; null when nothing is known. */
export const historicalCancelNote = (order: HistoricalOrderItem): string | null => {
  switch (order.cancelledBy) {
    case 'system': return 'Hệ thống tự hủy vì bạn chưa bấm "Bắt đầu di chuyển" sau khi được nhắc.';
    case 'customer': return 'Khách hàng đã hủy đơn.';
    case 'service_manager': return 'Quản lý dịch vụ đã hủy đơn.';
    case 'admin': return 'Quản trị viên đã hủy đơn.';
    case 'technician': return order.cancelReason ? `Bạn đã rút khỏi đơn. Lý do: ${order.cancelReason}` : 'Bạn đã rút khỏi đơn.';
    default: return null;
  }
};
/** The pill for an order the technician no longer holds. */
export const historicalPill = (order: HistoricalOrderItem): { status: string; label: string } =>
  isOrderWorkStopped(order)
    ? { status: 'CANCELLED', label: 'Đã dừng công việc' }
    : isReleasedJob(order) ? { status: 'CANCELLED', label: 'Bạn đã rời đơn' } : { status: order.status, label: '' };
export interface FailedWorkFinance {
  version: 1;
  state: 'VERIFIED_WORK_STOPPED_UNBILLED' | 'FINANCIAL_REVIEW_REQUIRED';
  customerPayableVnd: null;
  newCollectionAllowed: false;
  historicalQuoteOnly: true;
  reviewRequired: true;
  refundState: 'NOT_DETERMINED';
  message: string;
}
export type DelayDecision = 'wait' | 'switch' | 'cancel';
export type DelayReasonCode = 'new_fault_found' | 'waiting_parts' | 'repair_longer' | 'other';
/** The technician reported this order late. `waitUntil` is set only once the customer agreed to wait, and may already be past. */
export interface DelayNoticeView {
  minutes: number;
  noticedAt: string;
  decision: DelayDecision | null;
  reasonCode: DelayReasonCode | null;
  waitUntil?: string | null;
}
/** `source: 'estimate'` is a straight-line guess used when MapTiler could not answer: show it as "khoảng". */
export interface OrderEta { seconds: number; distanceMeters: number | null; source: 'maptiler' | 'estimate'; updatedAt: string }
export interface TravelSummary { distanceMeters: number; durationSeconds: number }
/** `points` are [lng, lat]; a customer gets only the stretch near their address. */
export interface OrderRoute { points: [number, number][]; plannedGeometry: string | null; travelSummary: TravelSummary | null }
export interface RoutePreview { distanceMeters: number; durationSeconds: number; geometry: string | null; source: 'maptiler' | 'estimate' }
export interface TravelStats { trips: number; distanceMeters: number; durationSeconds: number }
/** Where the technician stood at the valid check-in; `distanceMeters` is the server's measure to the address, null when it had none. */
export interface ArrivalCheckIn { lat: number; lng: number; accuracyMeters: number | null; distanceMeters: number | null; checkedInAt: string | null }
export interface ServiceOrderItem {
  /** Only true shows the technician's high-risk label; anything else hides it (user-approved 24/12/2026). */
  customerHighRisk?: boolean;
  /** Customer: the optional guarantee; read with readGuarantee. */
  guarantee?: unknown;
  /** Technician: whether a guarantee is held; read with readTechnicianGuarantee. */
  guaranteeStatus?: unknown;
  guaranteeAmountVnd?: unknown;
  /** Technician: the customer refused the quote; read with readQuoteDeclined. */
  quoteDeclined?: unknown;
  /** Who cancelled, why and the manager's quote decision, as this reader may see it. */
  cancellation?: OrderCancellation;
  /** Only on the reported order, also inside a visit; null when an earlier technician sent it. */
  delayNotice?: DelayNoticeView | null;
  workStopped?: boolean;
  assignmentReleased?: boolean;
  operationalDisposition?: 'STOPPED';
  oldObligationsReviewRequired?: boolean;
  failedWorkFinance?: FailedWorkFinance;
  /** scheduled = one morning/afternoon/evening session; urgent = come now. */
  bookingMode?: 'scheduled' | 'urgent';
  slot?: BookingSlot | null;
  /** Note the customer left for the technician, apart from the problem description. */
  customerNote?: string | null;
  /** The technician may set out from this instant (one hour before the appointment). */
  departAvailableAt?: string | null;
  arrivalVerified?: boolean;
  beforeEvidenceCount?: number;
  afterEvidenceCount?: number;
  completionRequestedAt?: string;
  customerConfirmed?: boolean;
  pricingMode?: string;
  fixedUnitPrice?: number | null;
  quantity?: number;
  scopeDescription?: string;
  /** What the customer wrote when booking (the problem), as opposed to what the service covers. */
  bookingDescription?: string | null;
  /** Set when this order is one device of a visit of several devices, paid and cancelled with the visit (PO 21/10/2026). */
  visitGroupId?: string | null;
  id: string;
  code: string;
  bookingId: string;
  serviceName: string;
  status: CanonicalOrderStatus;
  customerName: string;
  customerPhone: string;
  addressSummary: string;
  scheduledAt: string;
  destination?: { lat: number; lng: number } | null;
  technicianLocation?: { lat: number; lng: number; updatedAt: string | null } | null;
  /** PO 14/12/2026: ETA while EN_ROUTE, from MapTiler or a straight-line estimate. */
  eta?: OrderEta | null;
  /** Planned road as a precision-6 polyline (decode with `decodePolyline6`); only while EN_ROUTE and only when MapTiler answered. */
  routeGeometry?: string | null;
  /** Fixed at the valid check-in: distance driven and time from setting out. */
  travelSummary?: TravelSummary | null;
  /** The valid check-in, once the technician has arrived. */
  arrivalCheckIn?: ArrivalCheckIn | null;
  /** Radius of the valid check-in zone around the address, in metres. */
  geofenceRadiusMeters?: number | null;
  technician?: {
    id: string;
    fullName: string;
    phoneNumber: string;
    avatarUrl?: string;
    /** null until the technician has at least one review. */
    averageRating: number | null;
  };
  laborTotal: number;
  /** Display only when supplied by an authoritative server read. */
  technicianNetLabor?: number | null;
  partsTotal: number;
  grandTotal: number;
  /** Labor warranty fixed when the technician took the order; null on older orders. */
  laborWarrantyDays?: number | null;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED' | 'unpaid' | 'paid' | 'refunded';
  createdAt: string;
  completedAt?: string | null;
  timeline?: {
    status: string;
    title: string;
    timestamp: string;
    actor: string;
  }[];
  quotation?: {
    id: string;
    status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'approved' | 'draft' | 'pending';
    laborTotal: number;
    partsTotal: number;
    /** The customer's or technician's report about this quote; read with readQuoteDispute. Absent on an older backend. */
    dispute?: unknown;
    items: {
      id?: string;
      type: 'LABOR' | 'PARTS';
      description: string;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
      warrantyDays?: number;
      warrantyDaysSnapshot?: number;
      partSource?: 'fixhome' | 'technician' | 'external' | null;
      partCatalogId?: string | null;
    }[];
  };
  cashSettlement?: {
    id: string;
    declaredAmount: number;
    confirmedAmount?: number;
    status: 'pending_confirmation' | 'confirmed' | 'disputed';
    technicianNotes?: string;
  };
}

export interface PublicTrackResult {
  code: string;
  status: CanonicalOrderStatus;
  serviceName?: string;
  technician?: { fullName: string; phoneNumber: string };
  destination?: { lat: number; lng: number } | null;
  technicianLocation?: { lat: number; lng: number; updatedAt: string | null } | null;
  timeline: { status: string; timestamp: string }[];
}

export interface AdditionalCostRecord {
  id: string;
  serviceOrderId: string;
  technicianId: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  reason: string;
  totalLaborDelta: number;
  totalPartsDelta: number;
  /** Display only when supplied by an authoritative server read. */
  technicianNetLabor?: number | null;
  expiresAt: string;
  decidedAt?: string | null;
  supersedesId?: string | null;
  evidenceUrls?: string[] | null;
  createdAt: string;
  /** The report about this cost; read with readQuoteDispute. Null when there is none, absent on an older backend. */
  dispute?: unknown;
  items: {
    id: string;
    type: 'LABOR' | 'PARTS_EQUIPMENT';
    description: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    partSource?: 'fixhome' | 'technician' | 'external' | null;
    partCatalogId?: string | null;
    partNameSnapshot?: string | null;
    /** Set by the server: `catalog` when the line is a FixHome listed service, `custom` when the technician typed the price. */
    priceSource?: ExtraCostPriceSource | null;
    serviceId?: string | null;
    variantCode?: string | null;
    /** What the listed price covers, frozen when the line was proposed. */
    scopeSnapshot?: string | null;
  }[];
}

export type ExtraCostPriceSource = 'catalog' | 'custom';

/** A FixHome listed service the technician may add as extra work (GET /service-orders/:id/extra-labor-options). */
export interface ExtraLaborOption {
  serviceId: string;
  serviceName: string;
  variantCode: string | null;
  scopeVi: string | null;
  laborPriceVnd: number;
  warrantyDays: number;
}

/** One extra-work line as the technician sends it. A line with `serviceId` is a listed service: the server sets its name and price. */
export interface ExtraCostItemPayload {
  description: string;
  quantity: number;
  unitPrice: number;
  warrantyDays?: number | null;
  serviceId?: string | null;
  variantCode?: string | null;
}

export interface CancellationRecord {
  id: string;
  serviceOrderId: string;
  actor: 'CUSTOMER' | 'TECHNICIAN' | 'customer' | 'technician';
  actorUserId: string;
  reason: string;
  stateAtCancel: string;
  strikeApplied: boolean;
  compensationStatus: string;
  reviewedByUserId?: string | null;
  createdAt: string;
  /** Carried by the review list so Service Managers need not read user records. */
  actorName?: string | null;
  actorRole?: string | null;
  orderCode?: string | null;
  /** Reputation points this cancellation cost whoever cancelled (negative), or null when it cost nothing. */
  reputationDelta?: number | null;
  /** The manager may still grant a Priority Boost for it (customer cancellation after check-in, not yet reviewed). */
  boostEligible?: boolean;
  /** L02: the technician who held the order at cancel, from the recorded assignment only (never guessed). */
  technicianAtCancel?: TechnicianAtCancel;
}

/** L02: the cancellations page's filters (its tabs). */
export interface CancellationListFilter {
  actor?: CancelActorKey | null;
  boostPending?: boolean;
}

export interface CancellationPage extends PageResult<CancellationRecord> {
  /** Whole-list counts for the tabs, or null when the server did not send all of them. */
  counts: CancellationCounts | null;
}

export interface WarrantyItem {
  id: string;
  orderCode: string;
  serviceName: string;
  itemDescription: string;
  startsAt: string;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'CLAIMED';
  technicianName: string;
}

/** labor = the technician's work, part = a part they fitted; null on coverages without an invoice line. */
export type CoverageKind = 'labor' | 'part' | null;

/** A coverage as GET /service-orders/:id/warranties returns it. */
export interface WarrantyCoverageRecord {
  id: string;
  invoiceItemId?: string | null;
  warrantyDaysSnapshot?: number;
  note?: string | null;
  startsAt: string;
  expiresAt: string;
  status: string;
  /** The invoice line it covers (backend 17/10/2026). */
  itemType?: 'labor' | 'parts_equipment' | null;
  itemDescription?: string | null;
}

/** What a coverage is for, in the customer's words: the invoice line, else the note. */
export function describeCoverage(coverage: Pick<WarrantyCoverageRecord, 'itemType' | 'itemDescription' | 'note'>): {
  itemDescription: string;
  kind: CoverageKind;
} {
  const kind: CoverageKind = coverage.itemType === 'labor' ? 'labor' : coverage.itemType === 'parts_equipment' ? 'part' : null;
  const name = coverage.itemDescription?.trim() || coverage.note?.trim();
  return { kind, itemDescription: name || (kind === 'part' ? 'Bảo hành linh kiện' : 'Bảo hành dịch vụ') };
}

/** The lines a claim covers, by name ("Công sửa, Bạc đạn quạt trần"); undefined while the technician has not named any. */
export function claimLineLabel(
  claim: Pick<WarrantyClaimView, 'warrantyCoverageId' | 'coveredCoverageIds'>,
  coverages: Pick<WarrantyCoverageRecord, 'id' | 'itemType' | 'itemDescription' | 'note'>[],
): string | undefined {
  const ids = claim.coveredCoverageIds?.length ? claim.coveredCoverageIds : claim.warrantyCoverageId ? [claim.warrantyCoverageId] : [];
  const names = ids
    .map((id) => coverages.find((coverage) => coverage.id === id))
    .filter((coverage): coverage is NonNullable<typeof coverage> => !!coverage)
    .map((coverage) => describeCoverage(coverage).itemDescription);
  return names.length ? names.join(', ') : undefined;
}

export const coverageKindLabel = (kind: CoverageKind | undefined): string =>
  kind === 'labor' ? 'Công sửa' : kind === 'part' ? 'Linh kiện' : '';

export interface OrderWarrantyItem {
  id: string;
  invoiceItemId?: string | null;
  warrantyDaysSnapshot: number;
  itemDescription: string;
  kind?: CoverageKind;
  startsAt: string;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED';
  /** Cancelled by the server: no claim can be filed on it. */
  voided?: boolean;
}

export interface OrderWarrantyGroup {
  orderId: string;
  orderCode: string;
  serviceName: string;
  technicianName: string;
  technicianPhone?: string;
  completedAt?: string;
  coverages: OrderWarrantyItem[];
  minStartsAt: string;
  maxExpiresAt: string;
  hasActiveCoverage: boolean;
  status: 'ACTIVE' | 'EXPIRED';
  claims: WarrantyClaimView[];
}

export interface WarrantyCustomerProof {
  enRouteAt: string | null;
  arrivedAt: string | null;
  distanceMeters: number | null;
  faceVerified: boolean;
  beforePhotos: string[];
  afterPhotos: string[];
}

export interface WarrantyClaimView {
  id: string;
  serviceOrderId: string;
  /** Only claims filed before claims became order-level carry a line; the technician names the faulty lines at the inspection. */
  warrantyCoverageId: string | null;
  /** The warranty lines the technician found faulty (empty until the inspection). */
  coveredCoverageIds?: string[];
  status: WarrantyClaimStatus | string;
  description: string;
  evidenceRefs: string[] | null;
  submittedAfterExpiry: boolean;
  customerResponse: 'agreed' | 'disputed' | null;
  awaitingPrompt: 'conclusion' | 'completion' | null;
  resolutionNotes: string | null;
  submittedAt: string;
  resolvedAt: string | null;
  technician: { id: string; fullName: string } | null;
  inspectionScheduledAt?: string | null;
  /** The approved inspection result, present once the service manager has decided. */
  inspection?: WarrantyInspectionResult | null;
  outcomeCode?: 'fixed' | 'unfixed' | 'rejected' | null;
  /** Whole VND returned to the wallet when the item could not be fixed. */
  refundAmount?: number | null;
  proof?: WarrantyCustomerProof | null;
  /** The visit session the customer picked from the technician's calendar; null on claims made before that. */
  preferredDate?: string | null;
  preferredSlot?: BookingSlot | null;
  rescheduleCount?: number;
  /** When the technician checked in; the only arrival signal of a visit without field proof. */
  visitCheckedInAt?: string | null;
  /** The customer may still move the visit (not yet on the way, within the allowed number of moves). */
  canReschedule?: boolean;
  /** Only on the single-claim read: the order the claim is about. */
  order?: { id: string; code: string; serviceName?: string } | null;
  /** Parts installed on the original job (the technician warrants them himself); absent on an older server. */
  originalPartRecords?: WarrantyClaimPartRecord[];
  /** Parts swapped during warranty visits, each linked to the part it replaced. */
  replacedPartRecords?: WarrantyClaimPartRecord[];
  /** Seal checks the technician made on installed parts at the inspection. */
  partChecks?: { declarationId: string; sealStatus: 'intact' | 'broken' | 'missing'; observedSerial?: string | null; serialMatches?: boolean | null; photoRef: string }[] | null;
}

/** The part record fields the customer's warranty view needs. */
export interface WarrantyClaimPartRecord {
  id: string;
  name: string;
  source?: string;
  status: string;
  warrantyDays?: number | null;
  installedAt?: string | null;
  warrantyClaimId?: string | null;
  replacesId?: string | null;
}

export interface WarrantyInspectionResult {
  result: string;
  reasonCode: string | null;
  findings: string | null;
  evidenceRefs: string[] | null;
  reServiceNotes: string | null;
  reServiceEvidenceRefs: string[] | null;
  faultyPartIds?: string[] | null;
  /** Reason and photos the technician gave for each faulty labour line and part; absent on older visits. */
  lineFindings?: { kind: 'labor' | 'part'; id: string; reason: string; evidenceRefs: string[] }[] | null;
  /**
   * What was redone on each faulty labour line, with its 1 to 3 after photos (id = the warranty coverage of
   * that line); null or absent on older visits and older servers.
   */
  lineCompletions?: WarrantyLineCompletion[] | null;
  checkedInAt: string | null;
  completedAt: string | null;
}

/** One faulty labour line after the technician redid it, as the customer reads it. */
export interface WarrantyLineCompletion {
  id: string;
  notes: string;
  evidenceRefs: string[];
}

export interface CreateWarrantyClaimPayload {
  description: string;
  evidenceRefs?: string[];
  preferredDate: string;
  preferredSlot: BookingSlot;
}

/** Evidence kinds as the backend stores them; `checkin_face` is the face photo taken at check-in. */
export type EvidenceType = 'before' | 'after' | 'additional' | 'checkin_face';
/** The same kinds as the web passes them when uploading. */
export const OVERRUN_REASONS = [
  { code: 'new_fault_found', label: 'Phát sinh lỗi thêm' },
  { code: 'waiting_parts', label: 'Chờ linh kiện' },
  { code: 'repair_longer', label: 'Sửa lâu hơn dự kiến' },
  { code: 'other', label: 'Lý do khác' },
] as const;
export type OverrunReasonCode = (typeof OVERRUN_REASONS)[number]['code'];
export interface OverrunReleaseReport { reasonCode: OverrunReasonCode; reason: string; evidenceIds: string[]; confirm: true }
/** DelayNoticeDto: the release report plus how late the technician expects to be. */
export interface DelayNoticePayload extends OverrunReleaseReport { delayMinutes: number }
/** The technician's own read of a delay notice also carries what they wrote and the photos they attached. */
export interface TechnicianDelayNoticeView extends DelayNoticeView { reason?: string | null; evidenceIds?: string[] }
export interface OverrunReleaseStatus {
  eligible: boolean;
  /** Null when an older Backend does not say; a device of a visit is never released alone. */
  canRelease: boolean | null;
  block: string | null;
  currentOrderCode: string | null;
  currentOrderId: string | null;
  currentOrderStatus: string | null;
  windowMinutes: number | null;
  delayNotice: TechnicianDelayNoticeView | null;
}
const DELAY_DECISIONS: readonly DelayDecision[] = ['wait', 'switch', 'cancel'];
const DELAY_REASON_CODES: readonly DelayReasonCode[] = ['new_fault_found', 'waiting_parts', 'repair_longer', 'other'];
function readTechnicianDelayNotice(value: unknown): TechnicianDelayNoticeView | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const minutes = Number(row.minutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return {
    minutes,
    noticedAt: typeof row.noticedAt === 'string' ? row.noticedAt : '',
    decision: DELAY_DECISIONS.includes(row.decision as DelayDecision) ? row.decision as DelayDecision : null,
    reasonCode: DELAY_REASON_CODES.includes(row.reasonCode as DelayReasonCode) ? row.reasonCode as DelayReasonCode : null,
    waitUntil: typeof row.waitUntil === 'string' ? row.waitUntil : null,
    reason: typeof row.reason === 'string' ? row.reason : null,
    evidenceIds: Array.isArray(row.evidenceIds) ? row.evidenceIds.filter((id): id is string => typeof id === 'string') : [],
  };
}

export interface ArrivalProof {
  checkIn: { result: 'valid' | 'out_of_geofence' | 'low_accuracy' | 'failed'; checkedInAt: string; distanceMeters: number | null; accuracyMeters: number } | null;
  face: { status: 'retake' | 'pending' | 'approved' | 'rejected'; similarity: number | null; note: string | null; at: string } | null;
}

export type EvidencePhase = 'BEFORE' | 'AFTER' | 'CHECKIN_FACE';

export interface OrderEvidenceRecord {
  id: string;
  type: EvidenceType;
  mediaUrl: string;
  note?: string | null;
  capturedAt?: string | null;
  createdAt?: string;
}

const EVIDENCE_TYPES: readonly EvidenceType[] = ['before', 'after', 'additional', 'checkin_face'];

/** `CHECKIN_FACE` -> `checkin_face`: the value sent in the multipart `type` field. */
export function evidencePhaseToType(phase: EvidencePhase): EvidenceType {
  return phase.toLowerCase() as EvidenceType;
}

/** `checkin_face` -> `CHECKIN_FACE`. */
export function evidenceTypeToPhase(type: EvidenceType): EvidencePhase | null {
  return type === 'additional' ? null : (type.toUpperCase() as EvidencePhase);
}

/** Reads a type from the backend in any case; an unknown one gives null. */
export function normalizeEvidenceType(value: unknown): EvidenceType | null {
  const lower = String(value ?? '').trim().toLowerCase();
  return (EVIDENCE_TYPES as readonly string[]).includes(lower) ? (lower as EvidenceType) : null;
}

export interface ApiResponse<T = unknown> {
  data?: T;
  message?: string;
  statusCode?: number;
}

export interface QuotationItemPayload {
  type: 'LABOR' | 'PARTS';
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal?: number;
  warrantyDays?: number;
  warrantyPolicy?: string;
  partSku?: string;
  partNameSnapshot?: string;
  partSource?: 'fixhome' | 'technician' | 'external';
  partCatalogId?: string;
  partWarrantyOption?: 'included' | 'no_warranty' | 'paid_warranty';
  warrantyFee?: number;
  warrantyTermDays?: number;
}


const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export function readOrderEta(value: unknown): OrderEta | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!finiteNumber(row.seconds)) return null;
  return {
    seconds: row.seconds,
    distanceMeters: finiteNumber(row.distanceMeters) ? row.distanceMeters : null,
    source: row.source === 'maptiler' ? 'maptiler' : 'estimate',
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
  };
}
function readTravelSummary(value: unknown): TravelSummary | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  return finiteNumber(row.distanceMeters) && finiteNumber(row.durationSeconds)
    ? { distanceMeters: row.distanceMeters, durationSeconds: row.durationSeconds } : null;
}
export function normalizeOrderRoute(value: unknown): OrderRoute {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    points: (Array.isArray(row.points) ? row.points : [])
      .filter((p): p is [number, number] => Array.isArray(p) && finiteNumber(p[0]) && finiteNumber(p[1]))
      .map(([lng, lat]) => [lng, lat] as [number, number]),
    plannedGeometry: typeof row.plannedGeometry === 'string' && row.plannedGeometry ? row.plannedGeometry : null,
    travelSummary: readTravelSummary(row.travelSummary),
  };
}
/** Null when the server answered without usable numbers: the card then keeps only the Maps link. */
export function normalizeRoutePreview(value: unknown): RoutePreview | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!finiteNumber(row.distanceMeters) || !finiteNumber(row.durationSeconds)) return null;
  return {
    distanceMeters: row.distanceMeters,
    durationSeconds: row.durationSeconds,
    geometry: typeof row.geometry === 'string' && row.geometry ? row.geometry : null,
    source: row.source === 'maptiler' ? 'maptiler' : 'estimate',
  };
}
export function normalizeTravelStats(value: unknown): TravelStats {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const count = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  return { trips: count(row.trips), distanceMeters: count(row.distanceMeters), durationSeconds: count(row.durationSeconds) };
}
export function readArrivalCheckIn(value: unknown): ArrivalCheckIn | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const lat = Number(row.lat), lng = Number(row.lng);
  if (row.lat == null || row.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    lat, lng,
    accuracyMeters: num(row.accuracyMeters),
    distanceMeters: num(row.distanceMeters),
    checkedInAt: typeof row.checkedInAt === 'string' && row.checkedInAt ? row.checkedInAt : null,
  };
}

function normalizeOrder(order: ServiceOrderItem): ServiceOrderItem {
  const { customerHighRisk, cancellation: rawCancellation, ...rest } = order;
  const cancellation = readCancellation(rawCancellation);
  return { ...rest, ...(customerHighRisk === true ? { customerHighRisk: true } : {}),
    ...(cancellation ? { cancellation } : {}),
    status: order.status.toUpperCase() as CanonicalOrderStatus,
    ...(order.failedWorkFinance !== undefined ? { failedWorkFinance: readFailedWorkFinance(order.failedWorkFinance) } : {}),
    paymentStatus: order.paymentStatus.toUpperCase() as ServiceOrderItem['paymentStatus'],
    laborTotal: Number(order.laborTotal), partsTotal: Number(order.partsTotal), grandTotal: Number(order.grandTotal),
    laborWarrantyDays: order.laborWarrantyDays == null ? null : Number(order.laborWarrantyDays),
    eta: readOrderEta(order.eta),
    routeGeometry: typeof order.routeGeometry === 'string' && order.routeGeometry ? order.routeGeometry : null,
    travelSummary: readTravelSummary(order.travelSummary),
    arrivalCheckIn: readArrivalCheckIn(order.arrivalCheckIn),
    geofenceRadiusMeters: order.geofenceRadiusMeters != null && Number(order.geofenceRadiusMeters) > 0 ? Number(order.geofenceRadiusMeters) : null,
    quotation: order.quotation ? { ...order.quotation,
      items: order.quotation.items.map(item => ({ ...item,
        type: String(item.type).toLowerCase() === 'labor' ? 'LABOR' : 'PARTS',
        quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), lineTotal: Number(item.lineTotal),
        warrantyDays: item.warrantyDays ?? (item.warrantyDaysSnapshot != null ? Number(item.warrantyDaysSnapshot) : undefined),
      })),
    } : undefined,
  };
}

const HISTORY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Only for the quoting technician of a visit whose inspection fee is due; never the plain visitGroupId. */
const inspectionVisitGroup = (value: unknown): { inspectionVisitGroupId: string } | Record<string, never> =>
  typeof value === 'string' && HISTORY_UUID.test(value) ? { inspectionVisitGroupId: value } : {};

/** Why an order left this technician: the same safe fields in the job list, the history list and the detail. */
function historicalCancellation(row: Record<string, unknown>): Pick<HistoricalOrderItem, 'cancelledBy' | 'cancelReason' | 'cancellation' | 'guaranteeOutcome' | 'serviceName'> {
  const cancellation = readCancellation(row.cancellation);
  const guaranteeOutcome = readTechnicianOutcome(row.guaranteeOutcome);
  return {
    ...(typeof row.cancelledBy === 'string' ? { cancelledBy: row.cancelledBy as HistoricalOrderItem['cancelledBy'] } : {}),
    ...(typeof row.cancelReason === 'string' && row.cancelReason ? { cancelReason: row.cancelReason.slice(0, 500) } : {}),
    ...(cancellation ? { cancellation } : {}),
    ...(guaranteeOutcome ? { guaranteeOutcome } : {}),
    ...(typeof row.serviceName === 'string' && row.serviceName ? { serviceName: row.serviceName.slice(0, 200) } : {}),
  };
}

function normalizeTechnicianOrder(order: TechnicianOrderItem): TechnicianOrderItem {
  if (isHistoricalOrder(order)) {
    const quoteDeclined = readQuoteDeclined((order as { quoteDeclined?: unknown }).quoteDeclined);
    // Fail closed: return only the history allowlist, even if an API adds fields unexpectedly.
    return {
      id: order.id, code: order.code,
      status: String(order.status).toUpperCase() as CanonicalOrderStatus,
      createdAt: order.createdAt, completedAt: order.completedAt ?? null,
      cancelledAt: order.cancelledAt ?? null, historical: true,
      ...(order.workStopped === true && order.operationalDisposition === 'STOPPED'
        ? { workStopped: true, operationalDisposition: 'STOPPED' as const } : {}),
      ...historicalCancellation(order as unknown as Record<string, unknown>),
      ...inspectionVisitGroup((order as { inspectionVisitGroupId?: unknown }).inspectionVisitGroupId),
      ...(quoteDeclined ? { quoteDeclined } : {}),
    };
  }
  return normalizeOrder(order);
}
/** Withdrawn history must never fall back to the live-order mapper. */
function readWithdrawnOrder(value: unknown): HistoricalOrderItem {
  const invalid = () => new Error('Chưa xác minh được lịch sử công việc. Vui lòng thử lại.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  const status = typeof row.status === 'string' ? row.status.toUpperCase() : '';
  if (row.historical !== true || typeof row.id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.id)
    || typeof row.code !== 'string' || !row.code.trim() || row.code.length > 128
    || !['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED'].includes(status)
    || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))
    || ['completedAt', 'cancelledAt'].some(key => row[key] != null && (typeof row[key] !== 'string' || !Number.isFinite(Date.parse(row[key]))))) throw invalid();
  const quoteDeclined = readQuoteDeclined(row.quoteDeclined);
  return {
    id: row.id, code: row.code, status: status as CanonicalOrderStatus, historical: true,
    createdAt: row.createdAt, completedAt: row.completedAt as string | null ?? null,
    cancelledAt: row.cancelledAt as string | null ?? null,
    ...(quoteDeclined ? { quoteDeclined } : {}),
    ...historicalCancellation(row),
    ...(row.workStopped === true && row.operationalDisposition === 'STOPPED'
      ? { workStopped: true, operationalDisposition: 'STOPPED' as const } : {}),
    ...inspectionVisitGroup(row.inspectionVisitGroupId),
  };
}
function normalizeAdditionalCost(rec: AdditionalCostRecord): AdditionalCostRecord {
  return {
    ...rec,
    status: String(rec.status).toUpperCase() as AdditionalCostRecord['status'],
    totalLaborDelta: Number(rec.totalLaborDelta),
    totalPartsDelta: Number(rec.totalPartsDelta),
    items: rec.items.map((item) => ({
      ...item,
      type: String(item.type).toLowerCase() === 'labor' ? 'LABOR' : 'PARTS_EQUIPMENT',
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      lineTotal: Number(item.lineTotal),
      partSource: item.partSource || null,
      partCatalogId: item.partCatalogId || null,
      partNameSnapshot: item.partNameSnapshot || null,
      priceSource: item.priceSource === 'catalog' || item.priceSource === 'custom' ? item.priceSource : null,
      serviceId: item.serviceId || null,
      variantCode: item.variantCode || null,
      scopeSnapshot: item.scopeSnapshot || null,
    })),
  };
}

/**
 * Body for creating or revising extra work. Only labor lines: the backend refuses parts lines ("Chỉ báo giá tiền
 * công…"), parts are agreed directly with the technician outside FixHome.
 */
export function extraCostRequestBody(body: { reason: string; items: ExtraCostItemPayload[]; evidenceUrls?: string[] }): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    reason: body.reason.trim(),
    items: body.items.map((item) => {
      const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));
      if (item.serviceId) {
        // Listed service: the server takes name, price and warranty from the option and refuses a mismatch.
        return { type: 'labor', serviceId: item.serviceId, ...(item.variantCode ? { variantCode: item.variantCode } : {}), quantity };
      }
      return {
        type: 'labor',
        description: item.description.trim(),
        quantity,
        unitPrice: Math.max(0, Math.round(Number(item.unitPrice) || 0)),
        // Left out, the server uses the technician's default labor warranty.
        ...(item.warrantyDays != null ? { warrantyDays: Math.max(0, Math.round(Number(item.warrantyDays))) } : {}),
      };
    }),
  };
  if (body.evidenceUrls && body.evidenceUrls.length > 0) payload.evidenceUrls = body.evidenceUrls;
  return payload;
}

function normalizeExtraLaborOption(row: Record<string, unknown>): ExtraLaborOption | null {
  const serviceId = typeof row?.serviceId === 'string' ? row.serviceId : '';
  const serviceName = typeof row?.serviceName === 'string' ? row.serviceName : '';
  const price = Number(row?.laborPriceVnd);
  if (!serviceId || !serviceName || !Number.isFinite(price)) return null;
  return {
    serviceId,
    serviceName,
    variantCode: typeof row.variantCode === 'string' && row.variantCode ? row.variantCode : null,
    scopeVi: typeof row.scopeVi === 'string' && row.scopeVi ? row.scopeVi : null,
    laborPriceVnd: price,
    warrantyDays: Number.isFinite(Number(row.warrantyDays)) ? Number(row.warrantyDays) : 0,
  };
}

/** One completed order with its coverages and claims, as the warranties page shows it; null when it has no coverage. */
function warrantyGroup(order: ServiceOrderItem, coverages: WarrantyCoverageRecord[], claims: WarrantyClaimView[]): OrderWarrantyGroup | null {
  if (coverages.length === 0) return null;
  const now = new Date();
  const hasActive = coverages.some(
    (c) => new Date(c.expiresAt).getTime() > now.getTime() && c.status?.toUpperCase() === 'ACTIVE'
  );

  let maxExpires = coverages[0].expiresAt;
  let minStarts = coverages[0].startsAt;
  coverages.forEach((c) => {
    if (new Date(c.expiresAt).getTime() > new Date(maxExpires).getTime()) {
      maxExpires = c.expiresAt;
    }
    if (new Date(c.startsAt).getTime() < new Date(minStarts).getTime()) {
      minStarts = c.startsAt;
    }
  });

  return {
    orderId: order.id,
    orderCode: order.code,
    serviceName: order.serviceName,
    technicianName: order.technician?.fullName || 'Kỹ thuật viên FixHome',
    technicianPhone: order.technician?.phoneNumber,
    completedAt: order.completedAt ?? undefined,
    coverages: coverages.map((c) => ({
      id: c.id,
      invoiceItemId: c.invoiceItemId,
      warrantyDaysSnapshot: c.warrantyDaysSnapshot || 0,
      ...describeCoverage(c),
      startsAt: c.startsAt,
      expiresAt: c.expiresAt,
      voided: c.status?.toUpperCase() === 'VOIDED',
      status: (new Date(c.expiresAt).getTime() > now.getTime() && c.status?.toUpperCase() === 'ACTIVE' ? 'ACTIVE' : 'EXPIRED') as 'ACTIVE' | 'EXPIRED',
    })),
    minStartsAt: minStarts,
    maxExpiresAt: maxExpires,
    hasActiveCoverage: hasActive,
    status: hasActive ? 'ACTIVE' : 'EXPIRED',
    claims,
  };
}

/** One part of the order as "Hồ sơ linh kiện" shows it (same fields as the app's record). */
export interface PartRecordView {
  id: string;
  name: string;
  brandModel: string | null;
  quantity: number;
  source: string;
  status: string;
  note: string | null;
  warrantyDays: number | null;
  serial: string | null;
  noSerial: boolean;
  noOldPart: boolean;
  oldPartDisposition: 'customer_kept' | 'technician_took' | null;
  installedAt: string | null;
  warrantyClaimId: string | null;
  photos: { partOld: string[]; partNew: string[]; partInstalled: string[]; partReceipt: string[] };
}

function partText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function partPhotoUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const url = item && typeof item === 'object' ? (item as { mediaUrl?: unknown }).mediaUrl : null;
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? [url] : [];
  });
}

/** Reads one row of `/part-declarations`; a row without id or name is dropped. */
export function toPartRecordView(value: unknown): PartRecordView | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = partText(row.id);
  const name = partText(row.name);
  if (!id || !name) return null;
  const photos = (row.photos && typeof row.photos === 'object' ? row.photos : {}) as Record<string, unknown>;
  const disposition = row.oldPartDisposition === 'customer_kept' || row.oldPartDisposition === 'technician_took' ? row.oldPartDisposition : null;
  return {
    id,
    name,
    brandModel: partText(row.brandModel),
    quantity: typeof row.quantity === 'number' && row.quantity > 0 ? row.quantity : 1,
    source: partText(row.source) ?? '',
    status: partText(row.status) ?? '',
    note: partText(row.note),
    warrantyDays: typeof row.warrantyDays === 'number' && Number.isFinite(row.warrantyDays) ? row.warrantyDays : null,
    serial: partText(row.serial),
    noSerial: row.noSerial === true,
    noOldPart: row.noOldPart === true,
    oldPartDisposition: disposition,
    installedAt: partText(row.installedAt),
    warrantyClaimId: partText(row.warrantyClaimId),
    photos: {
      partOld: partPhotoUrls(photos.partOld),
      partNew: partPhotoUrls(photos.partNew),
      partInstalled: partPhotoUrls(photos.partInstalled),
      partReceipt: partPhotoUrls(photos.partReceipt),
    },
  };
}

export const ordersApi = {
  // ── Queries ──

  async getCustomerOrders(): Promise<ServiceOrderItem[]> { const res = await apiClient.get<{data: ServiceOrderItem[]}>('/service-orders/my'); return res.data.data.map(normalizeOrder); },

  /** One page of the customer's orders, newest first, by state(s) and server search. */
  async getMyOrdersPage(page: number, pageSize: number, filter: ListFilter = {}): Promise<PageResult<ServiceOrderItem>> {
    const res = await apiClient.get<unknown>('/service-orders/my', { params: { page, pageSize, ...filterParams(filter) } });
    return readPage(res.data, { page, pageSize }, normalizeOrder);
  },

  /** Completed and cancelled orders of the signed-in user, newest first. */
  async getRepairHistory(
    page = 1,
    pageSize = 20,
    status?: 'completed' | 'cancelled',
    search?: string,
    excludeVisitGroups = false,
  ): Promise<{ data: RepairHistoryItem[]; total: number }> {
    const res = await apiClient.get<unknown>('/repair-history', {
      params: { page, pageSize, ...filterParams({ status, search, excludeVisitGroups }) },
    });
    const money = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    const result = readPage(res.data, { page, pageSize }, (row: RepairHistoryItem) => ({
      ...row,
      laborTotal: money(row.laborTotal),
      partsTotal: money(row.partsTotal),
      grandTotal: money(row.grandTotal),
    }));
    return { data: result.items, total: result.total };
  },

  async getTechnicianJobs(): Promise<TechnicianOrderItem[]> { const res = await apiClient.get<{data: TechnicianOrderItem[]}>('/service-orders/my'); return res.data.data.map(normalizeTechnicianOrder); },

  /** One page of the technician's jobs (old orders come back as short summaries). */
  async getTechnicianJobsPage(page: number, pageSize: number, filter: ListFilter = {}): Promise<PageResult<TechnicianOrderItem>> {
    const res = await apiClient.get<unknown>('/service-orders/my', { params: { page, pageSize, ...filterParams(filter) } });
    return readPage(res.data, { page, pageSize }, normalizeTechnicianOrder);
  },

  /** Includes former assignments in groups; no active filters or customer fields. */
  async getTechnicianHistoryPage(page: number, pageSize: number): Promise<PageResult<HistoricalOrderItem>> {
    const res = await apiClient.get<unknown>('/service-orders/my', { params: { page, pageSize, history: 'withdrawn' } });
    const body = res.data;
    if (!body || typeof body !== 'object' || !('data' in body) || !Array.isArray(body.data)) {
      throw new Error('Chưa xác minh được lịch sử công việc. Vui lòng thử lại.');
    }
    return readPage(body, { page, pageSize }, readWithdrawnOrder);
  },

  async getTechnicianOrder(id: string): Promise<TechnicianOrderItem> {
    const res = await apiClient.get<{ data: TechnicianOrderItem }>('/service-orders/' + encodeURIComponent(id));
    return normalizeTechnicianOrder(res.data.data);
  },

  async getConsoleOrders(statusFilter?: string, pageSize = 100): Promise<ServiceOrderItem[]> { const res = await apiClient.get<{data: ServiceOrderItem[]}>('/service-orders', {params:{status:statusFilter?.toLowerCase() || undefined, pageSize}}); return res.data.data.map(normalizeOrder); },

  /** Staff board, one page; `search` matches order code, customer and service name. */
  async getConsoleOrdersPage(page: number, pageSize: number, filter: ListFilter = {}): Promise<PageResult<ServiceOrderItem>> {
    const res = await apiClient.get<unknown>('/service-orders', { params: { page, pageSize, ...filterParams(filter) } });
    return readPage(res.data, { page, pageSize }, normalizeOrder);
  },

  /** R5-51 opt-in staff board read: server-filtered by service/ICT dates, session-pinned and abortable. */
  async getConsoleOrdersBoardPage(
    page: number,
    pageSize: number,
    filter: ConsoleOrderBoardFilter = {},
    scope?: StaffKycRequestScope,
  ): Promise<PageResult<ServiceOrderItem>> {
    const params: Record<string, string | number> = {
      page,
      pageSize,
      ...filterParams(filter),
    };
    const serviceId = filter.serviceId?.trim();
    if (serviceId) {
      if (!BOARD_UUID_RE.test(serviceId)) {
        throw new Error('Dịch vụ được chọn không hợp lệ.');
      }
      params.serviceId = serviceId;
    }
    const dateFrom = filter.dateFrom?.trim();
    if (dateFrom) {
      if (!isValidBoardDayKey(dateFrom)) {
        throw new Error('Từ ngày không hợp lệ.');
      }
      params.dateFrom = dateFrom;
    }
    const dateTo = filter.dateTo?.trim();
    if (dateTo) {
      if (!isValidBoardDayKey(dateTo)) {
        throw new Error('Đến ngày không hợp lệ.');
      }
      params.dateTo = dateTo;
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new Error('Từ ngày không được lớn hơn đến ngày.');
    }
    if (filter.dateField !== undefined && filter.dateField !== null) {
      if (filter.dateField !== 'createdAt' && filter.dateField !== 'scheduledAt') {
        throw new Error('Mốc thời gian lọc không hợp lệ.');
      }
      if (filter.dateField === 'scheduledAt' || dateFrom || dateTo) {
        params.dateField = filter.dateField;
      }
    }
    if (scope !== undefined) {
      if (!scope.accessToken) {
        throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      }
      const res = await apiClient.get<unknown>('/service-orders/board', buildBoardRequestConfig(scope, params));
      return readPage(res.data, { page, pageSize }, normalizeOrder);
    }
    const res = await apiClient.get<unknown>('/service-orders/board', { params });
    return readPage(res.data, { page, pageSize }, normalizeOrder);
  },

  async getOrder(id: string): Promise<ServiceOrderItem> { const res = await apiClient.get<{data: ServiceOrderItem}>(`/service-orders/${id}`); return normalizeOrder(res.data.data); },

  async trackOrder(orderCode: string, phone: string): Promise<PublicTrackResult> {
    const res = await apiClient.post<{ data: PublicTrackResult }>('/service-orders/public/track', { orderCode, phone });
    return { ...res.data.data, status: res.data.data.status.toUpperCase() as CanonicalOrderStatus };
  },

  // ── Spec v1.2: Order Execution & Lifecycle Transitions ──

  async enRoute(orderId: string): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/en-route`);
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async checkIn(
    orderId: string,
    coords: { lat: number; lng: number; accuracyMeters: number },
  ): Promise<Record<string, unknown>> {
    // The real accuracy of the fix is sent as measured; the server judges it.
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/check-in`, {
      lat: coords.lat,
      lng: coords.lng,
      accuracyMeters: coords.accuracyMeters,
    });
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async startRepair(orderId: string): Promise<Record<string, unknown>> { const res = await apiClient.post<{data: Record<string,unknown>}>(`/service-orders/${orderId}/start-repair`); return res.data.data; },

  async updateLocation(
    orderId: string,
    coords: { lat: number; lng: number; accuracyMeters?: number },
  ): Promise<{ lat: number; lng: number; updatedAt: string }> {
    const res = await apiClient.patch<ApiResponse<{ lat: number; lng: number; updatedAt: string }>>(`/service-orders/${orderId}/location`, coords);
    return (res.data?.data || res.data) as { lat: number; lng: number; updatedAt: string };
  },

  async uploadEvidence(
    orderId: string,
    body: { phase: EvidencePhase; file: File; caption?: string; deferAutoStart?: boolean },
  ): Promise<Record<string, unknown>> {
    const form = new FormData();
    form.append('file', body.file);
    form.append('type', evidencePhaseToType(body.phase));
    if (body.caption) form.append('note', body.caption);
    if (body.deferAutoStart !== undefined) form.append('deferAutoStart', String(body.deferAutoStart));
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/evidence`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  /**
   * An extra-work photo: stored as ADDITIONAL evidence of this order. The extra-work request accepts only photos of
   * this order uploaded by this technician, so the public /media/upload must not be used for it.
   */
  async uploadEvidenceAdditional(orderId: string, file: File): Promise<{ id: string }> {
    const form = new FormData();
    form.append('file', file);
    form.append('type', 'additional');
    const res = await apiClient.post<ApiResponse<{ id?: string }>>(`/service-orders/${orderId}/evidence`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    const id = (res.data?.data as { id?: string } | undefined)?.id;
    if (typeof id !== 'string' || !id) throw new Error('Không nhận được mã ảnh vừa tải lên.');
    return { id };
  },

  async getEvidence(orderId: string, scope?: StaffKycRequestScope): Promise<OrderEvidenceRecord[]> {
    const config = scope ? staffKycRequestConfig(scope) : undefined;
    const res = await apiClient.get<ApiResponse<OrderEvidenceRecord[]>>(`/service-orders/${orderId}/evidence`, config);
    const rows = (res.data?.data || res.data || []) as OrderEvidenceRecord[];
    if (!Array.isArray(rows)) return [];
    // Types come back lower case; anything unknown is left out rather than shown under a wrong label.
    return rows.flatMap((row) => {
      const type = normalizeEvidenceType(row?.type);
      return type ? [{ ...row, type }] : [];
    });
  },

  async deleteEvidence(orderId: string, evidenceId: string): Promise<void> {
    await apiClient.delete(`/service-orders/${orderId}/evidence/${evidenceId}`);
  },


  async completeRepair(
    orderId: string,
    body?: { completionNote?: string },
  ): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/request-completion`, body || {});
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async confirmCompletion(
    orderId: string,
    body?: { feedback?: string; rating?: number; signatureUrl?: string },
  ): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(
      `/service-orders/${orderId}/confirm-completion`,
      body || {},
    );
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  /** Whether the technician, still on another job, may release this upcoming order without losing points (PO 20/10/2026). */
  async overrunReleaseStatus(orderId: string): Promise<OverrunReleaseStatus> {
    const res = await apiClient.get<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/overrun-release`);
    const data = (res.data?.data || {}) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
    // `eligible` also covers reporting a delay; a device of a visit can be reported late but not released alone.
    return {
      eligible: data.eligible === true,
      canRelease: typeof data.canRelease === 'boolean' ? data.canRelease : null,
      block: text(data.block),
      currentOrderCode: text(data.currentOrderCode),
      currentOrderId: text(data.currentOrderId),
      currentOrderStatus: text(data.currentOrderStatus),
      windowMinutes: typeof data.windowMinutes === 'number' && Number.isFinite(data.windowMinutes) ? data.windowMinutes : null,
      delayNotice: readTechnicianDelayNotice(data.delayNotice),
    };
  },

  /** BE 31/10/2026: tell the customer of the upcoming order it will start late; the customer waits, picks another technician or cancels. */
  async sendDelayNotice(nextOrderId: string, body: DelayNoticePayload): Promise<void> {
    await apiClient.post(`/service-orders/${nextOrderId}/delay-notice`, body);
  },

  /** The server needs a reason, 1 to 3 photos of the job still under repair and a confirmation (DelayReportDto). */
  async releaseForOverrun(orderId: string, body: OverrunReleaseReport): Promise<void> {
    await apiClient.post(`/service-orders/${orderId}/overrun-release`, body);
  },

  /**
   * The customer's answer to a delay notice; costs no fee and no points. On a device of a visit, `wait` postpones
   * and `cancel` cancels the whole visit, and `switch` is refused.
   */
  async decideDelay(orderId: string, decision: DelayDecision): Promise<void> {
    await apiClient.post(`/service-orders/${orderId}/delay-decision`, { decision });
  },

  /** `onBehalfOfCustomer`: a Service Manager cancels because the customer called in (PO 09/12/2026). */
  async cancelOrder(orderId: string, reason: string, options?: {
    onBehalfOfCustomer?: boolean;
    /** Staff only: the assignment and status the manager confirmed. `null` means the order showed no technician. */
    expectedAssignmentId?: string | null;
    expectedStatus?: string;
    /** L02: the token of the cancel preview the user confirmed; a changed preview is refused with 409 CANCEL_PREVIEW_STALE. */
    previewToken?: string;
  }): Promise<Record<string, unknown>> {
    const body = {
      reason,
      ...(options?.previewToken ? { previewToken: options.previewToken } : {}),
      ...(options?.onBehalfOfCustomer ? { onBehalfOfCustomer: true } : {}),
      ...(options?.expectedAssignmentId !== undefined ? { expectedAssignmentId: options.expectedAssignmentId } : {}),
      ...(options?.expectedStatus ? { expectedStatus: options.expectedStatus.toLowerCase() } : {}),
    };
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/service-orders/${orderId}/cancel`, body);
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  // ── Quotations ──

  async submitQuotation(orderId: string, items: QuotationItemPayload[]): Promise<Record<string, unknown>> { const res = await apiClient.post<{data: Record<string,unknown>}>(`/service-orders/${orderId}/quotations`, {items: items.map(item => ({...item, type: item.type === 'LABOR' ? 'labor' : 'parts_equipment'}))}); return res.data.data; },

  async approveQuotation(quotationId: string): Promise<Record<string, unknown>> { const res = await apiClient.post<{data: Record<string,unknown>}>(`/quotations/${quotationId}/decision`, {action:'APPROVE'}); return res.data.data; },

  async rejectQuotation(quotationId: string, _label?: string, options: { inspectionFeeAcknowledged?: boolean; reason?: string } = {}): Promise<Record<string, unknown>> {
    // Only what the customer typed is sent; the page's own label never goes out as their reason.
    const note = options.reason?.trim().slice(0, 300);
    // The acknowledgement is sent only when the customer ticked it (booking agreed to the inspection fee).
    const body = { action: 'REJECT', ...(options.inspectionFeeAcknowledged ? { inspectionFeeAcknowledged: true } : {}), ...(note ? { reason: note } : {}) };
    const res = await apiClient.post<{data: Record<string,unknown>}>(`/quotations/${quotationId}/decision`, body);
    return res.data.data;
  },

  /** Points driven (thinned), planned road while EN_ROUTE and the trip summary; a customer gets only the stretch near the address. */
  async getOrderRoute(orderId: string): Promise<OrderRoute> {
    const res = await apiClient.get<{ data: unknown }>(`/service-orders/${encodeURIComponent(orderId)}/route`);
    return normalizeOrderRoute(res.data?.data);
  },

  /** Technician, ACCEPTED or EN_ROUTE: road, distance and time from `from` to the customer's address. */
  async getRoutePreview(orderId: string, from: { lat: number; lng: number }): Promise<RoutePreview | null> {
    const res = await apiClient.post<{ data: unknown }>(`/service-orders/${encodeURIComponent(orderId)}/route-preview`, { lat: from.lat, lng: from.lng });
    return normalizeRoutePreview(res.data?.data);
  },

  /** Technician: trips and distance driven in a period of Vietnam dates (YYYY-MM-DD, both included). */
  async getTravelStats(period: { from: string; to: string }): Promise<TravelStats> {
    const res = await apiClient.get<{ data: unknown }>('/service-orders/my/travel-stats', { params: { from: period.from, to: period.to } });
    return normalizeTravelStats(res.data?.data);
  },

  // ── Chi phí phát sinh (Additional Cost) ──

  /** Manager read: GPS check-in and face match of the technician on the order. */
  async getArrivalProof(orderId: string): Promise<ArrivalProof> {
    const res = await apiClient.get<{ data: ArrivalProof }>(`/service-orders/${orderId}/arrival-proof`);
    return res.data.data;
  },

  async getAdditionalCosts(orderId: string): Promise<AdditionalCostRecord[]> {
    const res = await apiClient.get<{ data: AdditionalCostRecord[] }>(`/service-orders/${orderId}/additional-costs`);
    return res.data.data.map(normalizeAdditionalCost);
  },

  /** Listed services this technician may add as extra work on the order (verified skills only). */
  async getExtraLaborOptions(orderId: string): Promise<ExtraLaborOption[]> {
    const res = await apiClient.get<{ data: Record<string, unknown>[] }>(`/service-orders/${orderId}/extra-labor-options`);
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    return rows.flatMap((row) => { const option = normalizeExtraLaborOption(row); return option ? [option] : []; });
  },

  async createAdditionalCost(
    orderId: string,
    body: { reason: string; items: ExtraCostItemPayload[]; evidenceUrls?: string[] },
  ): Promise<AdditionalCostRecord> {
    const res = await apiClient.post<{ data: AdditionalCostRecord }>(`/service-orders/${orderId}/additional-costs`, extraCostRequestBody(body));
    return normalizeAdditionalCost(res.data.data);
  },

  async decideAdditionalCost(id: string, action: 'APPROVE' | 'REJECT'): Promise<AdditionalCostRecord> {
    const res = await apiClient.post<{ data: AdditionalCostRecord }>(`/additional-costs/${id}/decision`, { action });
    return normalizeAdditionalCost(res.data.data);
  },

  async reviseAdditionalCost(
    id: string,
    body: { reason: string; items: ExtraCostItemPayload[]; evidenceUrls?: string[] },
  ): Promise<AdditionalCostRecord> {
    const res = await apiClient.post<{ data: AdditionalCostRecord }>(`/additional-costs/${id}/revise`, extraCostRequestBody(body));
    return normalizeAdditionalCost(res.data.data);
  },


  // ── Spec v1.2: Cash Settlement Dual-Confirmation ──

  async declareCashSettlement(
    orderId: string,
    body: { declaredAmount: number; technicianNotes?: string; receiptEvidenceUrl?: string },
  ): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(
      `/service-orders/${orderId}/cash-settlement/declare`,
      body,
    );
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async confirmCashSettlement(
    orderId: string,
    body: { agreed: boolean; disputeReason?: string; confirmedAmount?: number },
  ): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(
      `/service-orders/${orderId}/cash-settlement/confirm`,
      body,
    );
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async getCashSettlement(orderId: string): Promise<Record<string, unknown> | null> { const res = await apiClient.get<{data: Record<string,unknown> | null}>(`/service-orders/${orderId}/cash-settlement`); return res.data.data; },

  // ── Invoice & Warranties ──

  async getPartDeclarations(orderId: string): Promise<{ id: string; name: string; quantity: number; source: string; status: string; warrantyDays?: number | null }[]> {
    const res = await apiClient.get<{ data: { id: string; name: string; quantity: number; source: string; status: string; warrantyDays?: number | null }[] }>(`/service-orders/${orderId}/part-declarations`);
    return Array.isArray(res.data.data) ? res.data.data : [];
  },
  /** The order's part records with serial and photos, read-only: "Hồ sơ linh kiện" opened from a warranty claim (customer and technician). */
  async getPartRecords(orderId: string): Promise<PartRecordView[]> {
    const res = await apiClient.get<{ data: unknown }>(`/service-orders/${orderId}/part-declarations`);
    return Array.isArray(res.data?.data) ? res.data.data.flatMap((row) => { const part = toPartRecordView(row); return part ? [part] : []; }) : [];
  },
  async getInvoice(orderId: string): Promise<Record<string, unknown>> { const res = await apiClient.get<{data: Record<string,unknown>}>(`/service-orders/${orderId}/invoice`); return res.data.data; },

  async payInvoice(invoiceId: string): Promise<Record<string, unknown>> {
    const res = await apiClient.post<ApiResponse<Record<string, unknown>>>(`/invoices/${invoiceId}/pay`, { idempotencyKey: crypto.randomUUID() });
    return (res.data?.data || res.data || {}) as Record<string, unknown>;
  },

  async createVnpayUrl(invoiceId: string): Promise<string> {
    const res = await apiClient.post<ApiResponse<{ paymentUrl: string }>>(`/invoices/${invoiceId}/vnpay-url`);
    const paymentUrl = (res.data?.data as { paymentUrl?: string } | undefined)?.paymentUrl;
    if (!paymentUrl) throw new Error('Không nhận được liên kết thanh toán VNPay.');
    return paymentUrl;
  },

  async completeNoCharge(invoiceId: string): Promise<void> {
    const res = await apiClient.post<ApiResponse<{ invoiceId: string; paymentStatus: string; settlementMethod: string }>>(`/invoices/${invoiceId}/no-charge`, {});
    const result = res.data?.data;
    if (result?.invoiceId !== invoiceId || result.paymentStatus?.toLowerCase() !== 'paid' || result.settlementMethod !== 'NO_CHARGE') {
      throw new Error('Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái đơn trước khi thử lại.');
    }
  },

  async getWarranties(): Promise<WarrantyItem[]> {
    const orders = await this.getCustomerOrders();
    const lists = await Promise.all(orders.map(async order => {
      const res = await apiClient.get<{data: WarrantyCoverageRecord[]}>(`/service-orders/${order.id}/warranties`);
      return res.data.data.map(w => ({...w, orderCode:order.code, serviceName:order.serviceName, itemDescription:describeCoverage(w).itemDescription, technicianName:order.technician?.fullName || '', status:w.status.toUpperCase() as WarrantyItem['status']}));
    })); return lists.flat();
  },

  async getOrderWarranties(orderId: string): Promise<WarrantyCoverageRecord[]> {
    const res = await apiClient.get<{ data: WarrantyCoverageRecord[] }>(`/service-orders/${orderId}/warranties`);
    return res.data?.data || [];
  },

  async getOrderWarrantyClaims(orderId: string): Promise<WarrantyClaimView[]> {
    const res = await apiClient.get<{ data: WarrantyClaimView[] }>(`/service-orders/${orderId}/warranty-claims`);
    return res.data?.data || [];
  },

  /**
   * One page of the customer's completed orders with their warranties: the
   * orders come from `/service-orders/my?status=completed`, then only those
   * orders' warranties and claims are read. An order without coverage is left
   * out of the page; `total` still counts completed orders, so paging is exact.
   */
  async getOrderWarrantiesPage(page: number, pageSize: number): Promise<PageResult<OrderWarrantyGroup>> {
    const orders = await this.getMyOrdersPage(page, pageSize, { status: 'completed' });
    if (!orders.items.length) return { ...orders, items: [] };
    let groups: (OrderWarrantyGroup | null)[];
    try {
      // One read for the whole page (it used to be two per order, 12/11/2026).
      const res = await apiClient.get<{ data: { orderId: string; coverages: WarrantyCoverageRecord[]; claims: WarrantyClaimView[] }[] }>(
        '/warranties/mine',
        { params: { orderIds: orders.items.map((order) => order.id).join(',') } },
      );
      const byOrder = new Map((res.data?.data || []).map((row) => [row.orderId.toLowerCase(), row]));
      groups = orders.items.map((order) => {
        const row = byOrder.get(String(order.id).toLowerCase());
        return row ? warrantyGroup(order, row.coverages || [], row.claims || []) : null;
      });
    } catch {
      // A server without the page read, or a page it refuses: read order by order as before.
      groups = await Promise.all(
        orders.items.map(async (order): Promise<OrderWarrantyGroup | null> => {
          try {
            const res = await apiClient.get<{ data: WarrantyCoverageRecord[] }>(`/service-orders/${order.id}/warranties`);
            const coverages = res.data?.data || [];
            if (coverages.length === 0) return null;
            let claims: WarrantyClaimView[] = [];
            try {
              claims = await this.getOrderWarrantyClaims(order.id);
            } catch {
              // a claims fetch error must not hide the warranty itself
            }
            return warrantyGroup(order, coverages, claims);
          } catch {
            // one order that cannot be read does not hide the others
            return null;
          }
        })
      );
    }

    return { ...orders, items: groups.filter((group): group is OrderWarrantyGroup => group !== null) };
  },

  async retryCompletion(orderId: string): Promise<{ completed: boolean; status: string }> {
    const res = await apiClient.post<{ data: { completed: boolean; status: string } }>(
      `/service-orders/${orderId}/retry-completion`,
    );
    return res.data.data;
  },

  async getWarrantyClaim(claimId: string): Promise<WarrantyClaimView> {
    const res = await apiClient.get<{ data: WarrantyClaimView }>(`/customer/warranty-claims/${encodeURIComponent(claimId)}`);
    return res.data.data;
  },

  /** Free and busy sessions of the technician who did the job (the same calendar shape as a booking's). */
  async getWarrantySlots(orderId: string, excludeClaimId?: string): Promise<{ technicianId: string | null; sessions: SessionOption[] }> {
    const res = await apiClient.get<{ data: { technicianId: string | null; sessions: SessionOption[] } }>(
      `/service-orders/${orderId}/warranty-claims/available-slots`,
      { params: { days: 14, ...(excludeClaimId ? { excludeClaimId } : {}) } },
    );
    return res.data.data;
  },

  async rescheduleWarrantyClaim(claimId: string, payload: { date: string; slot: BookingSlot }): Promise<WarrantyClaimView> {
    const res = await apiClient.post<{ data: WarrantyClaimView }>(`/customer/warranty-claims/${encodeURIComponent(claimId)}/reschedule`, payload);
    return res.data.data;
  },

  async createWarrantyClaim(orderId: string, payload: CreateWarrantyClaimPayload): Promise<WarrantyClaimView> {
    const res = await apiClient.post<{ data: WarrantyClaimView }>(
      `/service-orders/${orderId}/warranty-claims`,
      payload,
    );
    return res.data.data;
  },

  /** The customer withdraws a claim until the technician sets out. */
  async cancelWarrantyClaim(orderId: string, claimId: string): Promise<WarrantyClaimView> {
    const res = await apiClient.post<{ data: WarrantyClaimView }>(`/service-orders/${orderId}/warranty-claims/${claimId}/cancel`, {});
    return res.data.data;
  },

  async respondWarrantyClaim(
    orderId: string,
    claimId: string,
    payload: { decision: 'agree' | 'dispute'; note?: string },
  ): Promise<WarrantyClaimView> {
    const res = await apiClient.post<{ data: WarrantyClaimView }>(
      `/service-orders/${orderId}/warranty-claims/${claimId}/respond`,
      payload,
    );
    return res.data.data;
  },

  // ── SM/Admin: Cancellations & Strikes ──

  async getCancellationsPage(page: number, pageSize: number, filter: CancellationListFilter = {}): Promise<CancellationPage> {
    const params: Record<string, string | number> = { page, pageSize };
    if (filter.actor) params.actor = filter.actor;
    if (filter.boostPending) params.boostPending = 'true';
    const res = await apiClient.get<unknown>('/cancellations', { params });
    const result = readPage<CancellationRecord, CancellationRecord>(res.data, { page, pageSize }, (row) => ({
      ...row,
      technicianAtCancel: readTechnicianAtCancel((row as { technicianAtCancel?: unknown } | null)?.technicianAtCancel),
    }));
    const body = res.data as { meta?: { counts?: unknown } } | null;
    return { ...result, counts: readCancellationCounts(body?.meta?.counts) };
  },

  /** L02, SM/Admin with order:read_related: every technician who held the order and the one each cancellation ended. */
  async getAssignmentHistory(orderId: string, scope?: StaffKycRequestScope): Promise<AssignmentHistory> {
    const url = `/service-orders/${encodeURIComponent(orderId)}/assignment-history`;
    const res = scope
      ? await apiClient.get<{ data?: unknown }>(url, staffKycRequestConfig(scope))
      : await apiClient.get<{ data?: unknown }>(url);
    const history = readAssignmentHistory(res.data?.data);
    if (!history) throw new Error('Lịch sử thợ không đọc được.');
    return history;
  },

  async reviewCancellation(
    id: string,
    // Violations are no longer confirmed by hand: cancelling costs reputation points by itself (PO 09/10/2026).
    body: { grantPriorityBoost?: boolean },
  ): Promise<CancellationRecord> {
    const res = await apiClient.post<{ data: CancellationRecord }>(`/cancellations/${id}/review`, body);
    return res.data.data;
  },
};
