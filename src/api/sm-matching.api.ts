// Service Manager read-only matching queue, unit detail and candidate
// diagnostics (R4-41). Every request is scoped to the captured staff token +
// AbortSignal (`staffKycRequestConfig`), responses pass through a bounded
// whitelist, and nullable derived counts/evidence never invent zero.
import apiClient, { staffKycRequestConfig } from './client';
import { readPage } from './paging';
import type { CandidateEmptyReason } from './bookings.api';
import { readTechnicianGuarantee, type TechnicianGuarantee } from '../utils/guarantee';

export type MatchingQueueBucket =
  | 'waiting'
  | 'active_matching'
  | 'exhausted'
  | 'closed_other'
  | 'overdue'
  | 'high_risk'
  | 'all';

export type MatchingBookingStatus =
  | 'submitted'
  | 'matching'
  | 'matched'
  | 'cancelled'
  | 'closed';

export type MatchingBookingMode = 'scheduled' | 'urgent';
export type MatchingUnitType = 'booking' | 'visit_group';
export type MatchingQueueSort = 'attention' | 'appointment_asc' | 'created_desc';

export type MatchingState =
  | 'uninvited'
  | 'pending_invite'
  | 'pending_expired_awaiting_sweep'
  | 'exhausted'
  | 'closed_unsent_timeout'
  | 'closed_withdrawn'
  | 'closed_released'
  | 'closed_unknown'
  | 'matched'
  | 'cancelled';

export type MatchingInvitationStatus =
  | 'standby'
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'cancelled';

export type ExhaustionReasonCode =
  | 'EXHAUSTED_SHORTLIST'
  | 'UNSENT_TIMEOUT'
  | 'OVERDUE_STALE_INVITES'
  | 'WITHDRAWAL_NO_REPLACEMENT'
  | 'OVERRUN_RELEASE'
  | 'STILL_ACTIVE'
  | 'CANCELLED'
  | 'MATCHED'
  | 'UNKNOWN_CLOSED';

export interface SmMatchingReadOptions {
  accessToken: string;
  signal: AbortSignal;
}

export interface MatchingInvitationSummary {
  totalInvites: number | null;
  declinedCount: number | null;
  expiredCount: number | null;
  cancelledCount: number | null;
  pendingCount: number | null;
  standbyCount: number | null;
  hasExpiredPending: boolean | null;
  currentPriorityOrder: number | null;
  currentExpiresAt: string | null;
}

export interface MatchingQueueCustomer {
  id: string;
  code: string | null;
  fullName: string;
  maskedPhone: string | null;
}

export interface MatchingQueueArea {
  provinceName: string | null;
  districtName: string | null;
}

export interface MatchingLinkedOrder {
  id: string;
  code: string | null;
  status: string;
}

export interface MatchingLinkedSupportCase {
  id: string;
  code: string | null;
  caseType: string | null;
  status: string;
  createdAt: string | null;
}

export interface MatchingQueueRow {
  unitId: string;
  unitType: MatchingUnitType;
  unitCode: string;
  leadBookingId: string;
  deviceCount: number | null;
  serviceNames: string[];
  bookingMode: MatchingBookingMode;
  slot: string | null;
  preferredStartAt: string | null;
  preferredEndAt: string | null;
  createdAt: string;
  bookingStatus: MatchingBookingStatus;
  effectiveStatus: string | null;
  isOverdueWindow: boolean | null;
  matchingState: MatchingState;
  invitationSummary: MatchingInvitationSummary | null;
  customer: MatchingQueueCustomer | null;
  area: MatchingQueueArea | null;
  linkedOrder: MatchingLinkedOrder | null;
  /** Part A: present (true) only when technicians see the "high risk" label for this unit's customer. */
  customerHighRisk?: true;
  /** Absent on an older backend. */
  guarantee?: TechnicianGuarantee;
  /** Part A: technicians who declined this unit; absent when the server did not count. */
  refusedCount?: number;
  /** Part A: invitations that ran out without an answer; absent when the server did not count. */
  expiredInviteCount?: number;
}

export interface MatchingUnitDevice {
  bookingId: string;
  sequence: number | null;
  serviceId: string | null;
  serviceName: string;
  bookingStatus: MatchingBookingStatus;
  linkedOrder: MatchingLinkedOrder | null;
}

export interface MatchingExhaustionEvidence {
  isVerifiedExhausted: boolean | null;
  reasonCode: ExhaustionReasonCode | null;
  evidenceFlags: string[];
}

export interface MatchingInvitationTechnician {
  id: string;
  code: string | null;
  fullName: string;
}

export type MatchingInvitationSource = 'staff_manual' | 'customer_auto';

export interface MatchingUnitInvitation {
  id: string;
  groupId: string | null;
  priorityOrder: number | null;
  status: MatchingInvitationStatus;
  invitedAt: string | null;
  respondedAt: string | null;
  expiresAt: string | null;
  isExpiredAtRead: boolean | null;
  /** Additive R4.42: true when only the technician can accept (SM manual invitation). */
  manualAcceptOnly: boolean | null;
  /** Additive R4.42: derived from `manualAcceptOnly`/`source`, null when the server did not say. */
  source: MatchingInvitationSource | null;
  technician: MatchingInvitationTechnician | null;
}

/**
 * Additive R4.42 server answer for whether this actor may send a manual
 * invitation right now. Unknown reason codes are kept as text so the UI can fall
 * back truthfully instead of hiding the control silently.
 */
export interface MatchingDispatchCapability {
  allowed: boolean;
  reasonCode: string | null;
}

export interface MatchingUnitDetail extends MatchingQueueRow {
  devices: MatchingUnitDevice[];
  exhaustionEvidence: MatchingExhaustionEvidence | null;
  invitations: MatchingUnitInvitation[];
  linkedOrders: MatchingLinkedOrder[] | null;
  linkedSupportCases: MatchingLinkedSupportCase[] | null;
  dispatchCapability: MatchingDispatchCapability | null;
}

/** Body of a manual invitation command. `requestId` is the client-generated invitation ID. */
export interface SmSendInvitationInput {
  technicianId: string;
  reason: string;
  requestId: string;
}

/** Minimized, whitelisted server answer for a sent or replayed manual invitation. */
export interface SmSentInvitation {
  invitationId: string;
  groupId: string | null;
  unitId: string;
  status: MatchingInvitationStatus;
  expiresAt: string | null;
  technicianId: string;
}

export interface MatchingRejectionSummaryItem {
  code: string;
  count: number | null;
}

export interface MatchingCandidateRatingSummary {
  averageRating: number | null;
  ratingCount: number | null;
}

export interface MatchingDistanceBand {
  minKm: number;
  maxKm: number | null;
}

export interface MatchingDiagnosticCandidate {
  userId: string;
  code: string | null;
  fullName: string;
  distanceBand: MatchingDistanceBand | null;
  ratingSummary: MatchingCandidateRatingSummary | null;
  reliabilityScore: number | null;
  isAvailable: boolean | null;
}

export interface MatchingCandidateDiagnostics {
  emptyReason: CandidateEmptyReason | null;
  skilledCount: number | null;
  locationEligibleCount: number | null;
  eligibleCount: number | null;
  topRejectionSummary: MatchingRejectionSummaryItem[] | null;
  candidates: MatchingCandidateDiagnosticListItem[];
}

type MatchingCandidateDiagnosticListItem = MatchingDiagnosticCandidate;

export interface MatchingQueuePage {
  items: MatchingQueueRow[];
  total: number | null;
  page: number;
  pageSize: number;
}

export interface MatchingQueueQuery {
  bucket?: MatchingQueueBucket;
  status?: MatchingBookingStatus | '';
  bookingMode?: MatchingBookingMode | '';
  unitType?: MatchingUnitType | '';
  overdue?: boolean;
  search?: string;
  sort?: MatchingQueueSort;
  page?: number;
  pageSize?: number;
}

export const MATCHING_QUEUE_BUCKETS: readonly MatchingQueueBucket[] = [
  'waiting',
  'active_matching',
  'exhausted',
  'closed_other',
  'overdue',
  'high_risk',
  'all',
];

export const MATCHING_BOOKING_STATUSES: readonly MatchingBookingStatus[] = [
  'submitted',
  'matching',
  'matched',
  'cancelled',
  'closed',
];

export const MATCHING_BOOKING_MODES: readonly MatchingBookingMode[] = ['scheduled', 'urgent'];
export const MATCHING_UNIT_TYPES: readonly MatchingUnitType[] = ['booking', 'visit_group'];
export const MATCHING_QUEUE_SORTS: readonly MatchingQueueSort[] = [
  'attention',
  'appointment_asc',
  'created_desc',
];

const MATCHING_STATES: readonly MatchingState[] = [
  'uninvited',
  'pending_invite',
  'pending_expired_awaiting_sweep',
  'exhausted',
  'closed_unsent_timeout',
  'closed_withdrawn',
  'closed_released',
  'closed_unknown',
  'matched',
  'cancelled',
];

const INVITATION_STATUSES: readonly MatchingInvitationStatus[] = [
  'standby',
  'pending',
  'accepted',
  'declined',
  'expired',
  'cancelled',
];

const EXHAUSTION_REASON_CODES: readonly ExhaustionReasonCode[] = [
  'EXHAUSTED_SHORTLIST',
  'UNSENT_TIMEOUT',
  'OVERDUE_STALE_INVITES',
  'WITHDRAWAL_NO_REPLACEMENT',
  'OVERRUN_RELEASE',
  'STILL_ACTIVE',
  'CANCELLED',
  'MATCHED',
  'UNKNOWN_CLOSED',
];

const CANDIDATE_EMPTY_REASONS: readonly CandidateEmptyReason[] = [
  'BOOKING_LOCATION_MISSING',
  'OUTSIDE_COVERAGE',
  'TIME_UNAVAILABLE',
  'UNAVAILABLE',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new Error(message);
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) invalid(message);
  return value;
}

function requiredString(value: unknown, message: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(message);
  return value.trim();
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function optionalNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function optionalBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function oneOfLower<T extends string>(value: unknown, allowed: readonly T[], message: string): T {
  const text = String(value ?? '').trim().toLowerCase();
  if (!allowed.includes(text as T)) invalid(message);
  return text as T;
}

function oneOfUpper<T extends string>(value: unknown, allowed: readonly T[], message: string): T {
  const text = String(value ?? '').trim().toUpperCase();
  if (!allowed.includes(text as T)) invalid(message);
  return text as T;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    .map((entry) => entry.trim());
}

function sectionPermission(source: Record<string, unknown>, key: 'orders' | 'support'): boolean {
  if (!isRecord(source.availableSections)) return true;
  return source.availableSections[key] === true;
}

function mapLinkedOrder(value: unknown): MatchingLinkedOrder | null {
  if (!isRecord(value)) return null;
  const id = optionalString(value.id);
  const status = optionalString(value.status);
  if (!id || !status) return null;
  return {
    id,
    code: optionalString(value.code),
    status,
  };
}

function mapLinkedSupportCase(value: unknown): MatchingLinkedSupportCase | null {
  if (!isRecord(value)) return null;
  const id = optionalString(value.id);
  const status = optionalString(value.status);
  if (!id || !status) return null;
  return {
    id,
    code: optionalString(value.code),
    caseType: optionalString(value.caseType),
    status,
    createdAt: optionalString(value.createdAt),
  };
}

function mapInvitationSummary(value: unknown): MatchingInvitationSummary {
  const s = record(value, 'Backend returned an invalid invitation summary.');
  return {
    totalInvites: optionalNumber(s.totalInvites),
    declinedCount: optionalNumber(s.declinedCount),
    expiredCount: optionalNumber(s.expiredCount),
    cancelledCount: optionalNumber(s.cancelledCount),
    pendingCount: optionalNumber(s.pendingCount),
    standbyCount: optionalNumber(s.standbyCount),
    hasExpiredPending: optionalBoolean(s.hasExpiredPending),
    currentPriorityOrder: optionalNumber(s.currentPriorityOrder),
    currentExpiresAt: optionalString(s.currentExpiresAt),
  };
}

function mapQueueCustomer(value: unknown): MatchingQueueCustomer {
  const c = record(value, 'Backend returned an invalid customer summary.');
  // Never whitelist raw phone, email, address, coordinates, note or identity fields.
  return {
    id: requiredString(c.id, 'Customer summary without an id.'),
    code: optionalString(c.code),
    fullName: requiredString(c.fullName, 'Customer summary without a name.'),
    maskedPhone: optionalString(c.maskedPhone),
  };
}

function mapQueueArea(value: unknown): MatchingQueueArea {
  const a = record(value, 'Backend returned an invalid area summary.');
  return {
    provinceName: optionalString(a.provinceName),
    districtName: optionalString(a.districtName),
  };
}

function mapQueueRow(value: unknown): MatchingQueueRow {
  const row = record(value, 'Backend returned an invalid matching queue row.');
  const ordersAllowed = sectionPermission(row, 'orders');
  const guarantee = readTechnicianGuarantee(row);
  return {
    unitId: requiredString(row.unitId, 'Matching unit without a unitId.'),
    unitType: oneOfLower(row.unitType, MATCHING_UNIT_TYPES, 'Backend returned an unsupported matching unitType.'),
    unitCode: requiredString(row.unitCode, 'Matching unit without a unitCode.'),
    leadBookingId: requiredString(row.leadBookingId, 'Matching unit without a leadBookingId.'),
    deviceCount: optionalNumber(row.deviceCount),
    serviceNames: stringList(row.serviceNames),
    bookingMode: oneOfLower(row.bookingMode, MATCHING_BOOKING_MODES, 'Backend returned an unsupported bookingMode.'),
    slot: optionalString(row.slot),
    preferredStartAt: optionalString(row.preferredStartAt),
    preferredEndAt: optionalString(row.preferredEndAt),
    createdAt: requiredString(row.createdAt, 'Matching unit without a creation date.'),
    bookingStatus: oneOfLower(row.bookingStatus, MATCHING_BOOKING_STATUSES, 'Backend returned an unsupported bookingStatus.'),
    effectiveStatus: optionalString(row.effectiveStatus),
    isOverdueWindow: optionalBoolean(row.isOverdueWindow),
    matchingState: oneOfLower(row.matchingState, MATCHING_STATES, 'Backend returned an unsupported matchingState.'),
    invitationSummary: row.invitationSummary == null ? null : mapInvitationSummary(row.invitationSummary),
    customer: row.customer == null ? null : mapQueueCustomer(row.customer),
    area: row.area == null ? null : mapQueueArea(row.area),
    linkedOrder: ordersAllowed ? mapLinkedOrder(row.linkedOrder) : null,
    ...(row.customerHighRisk === true ? { customerHighRisk: true as const } : {}),
    ...(guarantee ? { guarantee } : {}),
    ...countField('refusedCount', row.refusedCount),
    ...countField('expiredInviteCount', row.expiredInviteCount),
  };
}

function countField<K extends 'refusedCount' | 'expiredInviteCount'>(key: K, value: unknown): Partial<Record<K, number>> {
  const n = optionalNumber(value);
  return n !== null && Number.isSafeInteger(n) && n >= 0 ? { [key]: n } as Partial<Record<K, number>> : {};
}

function mapUnitDevice(value: unknown, ordersAllowed: boolean): MatchingUnitDevice {
  const d = record(value, 'Backend returned an invalid unit device.');
  // Customer-provided free-form `deviceLabel` is intentionally dropped.
  return {
    bookingId: requiredString(d.bookingId, 'Device without a bookingId.'),
    sequence: optionalNumber(d.sequence),
    serviceId: optionalString(d.serviceId),
    serviceName: requiredString(d.serviceName, 'Device without a serviceName.'),
    bookingStatus: oneOfLower(d.bookingStatus, MATCHING_BOOKING_STATUSES, 'Backend returned an unsupported device bookingStatus.'),
    linkedOrder: ordersAllowed ? mapLinkedOrder(d.linkedOrder) : null,
  };
}

function mapExhaustionEvidence(value: unknown): MatchingExhaustionEvidence {
  const e = record(value, 'Backend returned an invalid exhaustion evidence payload.');
  return {
    isVerifiedExhausted: optionalBoolean(e.isVerifiedExhausted),
    reasonCode: e.reasonCode == null
      ? null
      : oneOfUpper(e.reasonCode, EXHAUSTION_REASON_CODES, 'Backend returned an unsupported exhaustion reasonCode.'),
    evidenceFlags: stringList(e.evidenceFlags),
  };
}

function mapInvitationTechnician(value: unknown): MatchingInvitationTechnician {
  const t = record(value, 'Backend returned an invalid invitation technician.');
  return {
    id: requiredString(t.id, 'Technician without an id.'),
    code: optionalString(t.code),
    fullName: requiredString(t.fullName, 'Technician without a name.'),
  };
}

function mapInvitationSource(value: Record<string, unknown>): MatchingInvitationSource | null {
  // `manualAcceptOnly` is authoritative; `source` is only a fallback for servers
  // that send one field but not the other. Both absent/unknown stays null.
  const manualAcceptOnly = optionalBoolean(value.manualAcceptOnly);
  const rawSource = optionalString(value.source);
  if (manualAcceptOnly === true || rawSource === 'staff_manual') return 'staff_manual';
  if (manualAcceptOnly === false || rawSource === 'customer_auto') return 'customer_auto';
  return null;
}

function mapUnitInvitation(value: unknown): MatchingUnitInvitation {
  const inv = record(value, 'Backend returned an invalid unit invitation.');
  return {
    id: requiredString(inv.id, 'Invitation without an id.'),
    groupId: optionalString(inv.groupId),
    priorityOrder: optionalNumber(inv.priorityOrder),
    status: oneOfLower(inv.status, INVITATION_STATUSES, 'Backend returned an unsupported invitation status.'),
    invitedAt: optionalString(inv.invitedAt),
    respondedAt: optionalString(inv.respondedAt),
    expiresAt: optionalString(inv.expiresAt),
    isExpiredAtRead: optionalBoolean(inv.isExpiredAtRead),
    manualAcceptOnly: optionalBoolean(inv.manualAcceptOnly),
    source: mapInvitationSource(inv),
    technician: inv.technician == null ? null : mapInvitationTechnician(inv.technician),
  };
}

function mapDispatchCapability(value: unknown): MatchingDispatchCapability {
  const capability = record(value, 'Backend returned an invalid dispatch capability.');
  // Fail closed: only an explicit `allowed: true` enables the write control, and
  // any non-empty reason code (known or future) is preserved without throwing.
  return {
    allowed: capability.allowed === true,
    reasonCode: optionalString(capability.reasonCode),
  };
}

function mapSentInvitation(value: unknown): SmSentInvitation {
  const sent = record(value, 'Backend returned an invalid sent invitation.');
  return {
    invitationId: requiredString(sent.invitationId, 'Sent invitation without an invitationId.'),
    groupId: optionalString(sent.groupId),
    unitId: requiredString(sent.unitId, 'Sent invitation without a unitId.'),
    status: oneOfLower(sent.status, INVITATION_STATUSES, 'Backend returned an unsupported sent invitation status.'),
    expiresAt: optionalString(sent.expiresAt),
    technicianId: requiredString(sent.technicianId, 'Sent invitation without a technicianId.'),
  };
}

function mapUnitDetail(value: unknown): MatchingUnitDetail {
  const detail = record(value, 'Backend returned an invalid matching unit detail.');
  const ordersAllowed = sectionPermission(detail, 'orders');
  const supportAllowed = sectionPermission(detail, 'support');
  // Free-form `description`, `customerNote`, address and GPS fields are intentionally excluded.
  return {
    ...mapQueueRow(detail),
    devices: Array.isArray(detail.devices) ? detail.devices.map((item) => mapUnitDevice(item, ordersAllowed)) : [],
    exhaustionEvidence: detail.exhaustionEvidence == null ? null : mapExhaustionEvidence(detail.exhaustionEvidence),
    invitations: Array.isArray(detail.invitations) ? detail.invitations.map(mapUnitInvitation) : [],
    linkedOrders: ordersAllowed && Array.isArray(detail.linkedOrders)
      ? detail.linkedOrders.map(mapLinkedOrder).filter((item): item is MatchingLinkedOrder => item !== null)
      : null,
    linkedSupportCases: supportAllowed && Array.isArray(detail.linkedSupportCases)
      ? detail.linkedSupportCases.map(mapLinkedSupportCase).filter((item): item is MatchingLinkedSupportCase => item !== null)
      : null,
    dispatchCapability: detail.dispatchCapability == null ? null : mapDispatchCapability(detail.dispatchCapability),
  };
}

function mapRejectionSummaryItem(value: unknown): MatchingRejectionSummaryItem {
  const item = record(value, 'Backend returned an invalid candidate rejection summary.');
  return {
    code: requiredString(item.code, 'Rejection summary without a code.'),
    count: optionalNumber(item.count),
  };
}

function mapRatingSummary(value: unknown): MatchingCandidateRatingSummary {
  const rating = record(value, 'Backend returned an invalid candidate rating summary.');
  return {
    averageRating: optionalNumber(rating.averageRating),
    ratingCount: optionalNumber(rating.ratingCount),
  };
}

function mapDistanceBand(value: unknown): MatchingDistanceBand | null {
  if (value == null) return null;
  const band = record(value, 'Backend returned an invalid candidate distanceBand.');
  const minKm = optionalNumber(band.minKm);
  const maxKm = band.maxKm == null ? null : optionalNumber(band.maxKm);
  if (minKm === null || minKm < 0) {
    invalid('Backend returned an invalid candidate distanceBand minKm.');
  }
  if (band.maxKm != null && (maxKm === null || maxKm <= minKm)) {
    invalid('Backend returned an invalid candidate distanceBand maxKm.');
  }
  return { minKm, maxKm };
}

function mapDiagnosticCandidate(value: unknown): MatchingDiagnosticCandidate {
  const c = record(value, 'Backend returned an invalid diagnostic candidate.');
  // Only coarse distanceBand ({ minKm, maxKm } upper bound exclusive) is retained;
  // exact coordinates, distanceKm, address and phone are dropped.
  return {
    userId: requiredString(c.userId, 'Diagnostic candidate without a userId.'),
    code: optionalString(c.code),
    fullName: requiredString(c.fullName, 'Diagnostic candidate without a fullName.'),
    distanceBand: mapDistanceBand(c.distanceBand),
    ratingSummary: c.ratingSummary == null ? null : mapRatingSummary(c.ratingSummary),
    reliabilityScore: optionalNumber(c.reliabilityScore),
    isAvailable: optionalBoolean(c.isAvailable),
  };
}

function mapCandidateDiagnostics(value: unknown): MatchingCandidateDiagnostics {
  const d = record(value, 'Backend returned an invalid candidate diagnostics payload.');
  const rawReason = optionalString(d.emptyReason);
  const emptyReason = rawReason
    ? oneOfUpper(rawReason, CANDIDATE_EMPTY_REASONS, 'Backend returned an unsupported candidate emptyReason.')
    : null;
  return {
    emptyReason,
    skilledCount: optionalNumber(d.skilledCount),
    locationEligibleCount: optionalNumber(d.locationEligibleCount),
    eligibleCount: optionalNumber(d.eligibleCount),
    topRejectionSummary: Array.isArray(d.topRejectionSummary)
      ? d.topRejectionSummary.map(mapRejectionSummaryItem)
      : null,
    candidates: Array.isArray(d.candidates) ? d.candidates.map(mapDiagnosticCandidate) : [],
  };
}

function listBody(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;
  const nested = payload.data;
  return isRecord(nested) && (Array.isArray(nested.data) || isRecord(nested.meta)) ? nested : payload;
}

function entityBody(payload: unknown): unknown {
  return isRecord(payload) && 'data' in payload ? payload.data : payload;
}

function explicitTotal(body: unknown): number | null {
  if (!isRecord(body)) return null;
  const meta = isRecord(body.meta) ? body.meta : body;
  const parsed = optionalNumber(meta.total ?? body.total);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function pageOf(page: number | undefined): number {
  const parsed = Math.trunc(page ?? 1) || 1;
  return Math.min(1_000_000, Math.max(1, parsed));
}

function sizeOf(pageSize: number | undefined): number {
  const parsed = Math.trunc(pageSize ?? 20) || 20;
  return Math.min(100, Math.max(1, parsed));
}

/** L07(c): units per bucket for the same filters as the queue; `null` for a bucket the server did not count. */
export interface MatchingQueueCounts {
  asOf: string | null;
  counts: Record<MatchingQueueBucket, number | null>;
}

export type MatchingQueueCountsQuery = Omit<MatchingQueueQuery, 'bucket' | 'sort' | 'page' | 'pageSize'>;

function mapQueueCounts(value: unknown): MatchingQueueCounts {
  const body = record(value, 'Backend returned invalid matching queue counts.');
  const counts = record(body.counts, 'Backend returned matching queue counts without counts.');
  return {
    asOf: optionalString(body.asOf),
    counts: Object.fromEntries(MATCHING_QUEUE_BUCKETS.map((key) => {
      const n = optionalNumber(counts[key]);
      return [key, n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null];
    })) as Record<MatchingQueueBucket, number | null>,
  };
}

export const smMatchingApi = {
  /** L07(c): never sends bucket, sort or paging (the server answers 400 to those). */
  async queueCounts(query: MatchingQueueCountsQuery, options: SmMatchingReadOptions): Promise<MatchingQueueCounts> {
    const params: Record<string, string | boolean> = {};
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    if (query.status && MATCHING_BOOKING_STATUSES.includes(query.status)) params.status = query.status;
    if (query.bookingMode && MATCHING_BOOKING_MODES.includes(query.bookingMode)) params.bookingMode = query.bookingMode;
    if (query.unitType && MATCHING_UNIT_TYPES.includes(query.unitType)) params.unitType = query.unitType;
    if (query.overdue === true) params.overdue = true;
    const response = await apiClient.get<unknown>(
      '/service-manager/matching/queue/counts',
      staffKycRequestConfig(options, { params }),
    );
    return mapQueueCounts(entityBody(response.data));
  },

  async listQueue(
    query: MatchingQueueQuery = {},
    options: SmMatchingReadOptions,
  ): Promise<MatchingQueuePage> {
    const page = pageOf(query.page);
    const pageSize = sizeOf(query.pageSize);
    const bucket = query.bucket && MATCHING_QUEUE_BUCKETS.includes(query.bucket)
      ? query.bucket
      : 'waiting';
    const sort = query.sort && MATCHING_QUEUE_SORTS.includes(query.sort)
      ? query.sort
      : 'attention';
    const params: Record<string, string | number | boolean> = {
      bucket,
      sort,
      page,
      pageSize,
    };
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    if (query.status && MATCHING_BOOKING_STATUSES.includes(query.status)) params.status = query.status;
    if (query.bookingMode && MATCHING_BOOKING_MODES.includes(query.bookingMode)) params.bookingMode = query.bookingMode;
    if (query.unitType && MATCHING_UNIT_TYPES.includes(query.unitType)) params.unitType = query.unitType;
    if (query.overdue === true) params.overdue = true;

    const response = await apiClient.get<unknown>(
      '/service-manager/matching/queue',
      staffKycRequestConfig(options, { params }),
    );
    const body = listBody(response.data);
    const paged = readPage(body, { page, pageSize }, mapQueueRow);
    return {
      items: paged.items,
      total: explicitTotal(body),
      page: paged.page,
      pageSize: paged.pageSize,
    };
  },

  async getUnitDetail(
    unitId: string,
    options: SmMatchingReadOptions,
  ): Promise<MatchingUnitDetail> {
    const cleanId = unitId.trim();
    if (!cleanId) invalid('Matching unit ID is required.');
    const response = await apiClient.get<unknown>(
      `/service-manager/matching/units/${encodeURIComponent(cleanId)}`,
      staffKycRequestConfig(options),
    );
    return mapUnitDetail(entityBody(response.data));
  },

  async getCandidateDiagnostics(
    unitId: string,
    options: SmMatchingReadOptions,
  ): Promise<MatchingCandidateDiagnostics> {
    const cleanId = unitId.trim();
    if (!cleanId) invalid('Matching unit ID is required.');
    const response = await apiClient.get<unknown>(
      `/service-manager/matching/units/${encodeURIComponent(cleanId)}/candidate-diagnostics`,
      staffKycRequestConfig(options),
    );
    return mapCandidateDiagnostics(entityBody(response.data));
  },

  /**
   * Send one SM manual invitation. The staff-scoped config pins the captured
   * token and AbortSignal, so a 401/403 is rejected locally instead of being
   * refreshed and retried (a write must never be replayed across sessions).
   */
  async sendInvitation(
    unitId: string,
    input: SmSendInvitationInput,
    options: SmMatchingReadOptions,
  ): Promise<SmSentInvitation> {
    const cleanId = unitId.trim();
    if (!cleanId) invalid('Matching unit ID is required.');
    const technicianId = input.technicianId.trim();
    if (!technicianId) invalid('Technician ID is required.');
    const requestId = input.requestId.trim();
    if (!requestId) invalid('Request ID is required.');
    const reason = input.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
      invalid('Invitation reason must be between 5 and 500 characters.');
    }
    const response = await apiClient.post<unknown>(
      `/service-manager/matching/units/${encodeURIComponent(cleanId)}/invitations`,
      { technicianId, reason, requestId },
      staffKycRequestConfig(options),
    );
    return mapSentInvitation(entityBody(response.data));
  },
};
