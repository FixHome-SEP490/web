// Service Manager operational directories (R3-32): read-only technicians,
// customers and one technician's schedule. The server masks phone and email
// and omits identity documents, addresses, coordinates, wallets and totals,
// so this module never asks for or renders them. There is no write here.
import apiClient, { staffKycRequestConfig } from './client';
import { readCountGroup, readPage, type PageResult } from './paging';

export type AccountStatus = 'active' | 'suspended' | 'locked' | 'pending_verification';
export type IdentityStatus = 'verified' | 'pending' | 'rejected' | 'none';
export type ReviewMode = 'online' | 'in_person';
export type TechnicianSort = 'name_asc' | 'rating_desc' | 'orders_desc' | 'created_desc';
export type CustomerSort = 'created_desc' | 'name_asc';
export type AvailabilityState = 'receiving' | 'paused' | 'off_hours' | 'time_off' | 'no_schedule';
export type AvailabilityCertainty = 'known' | 'unknown';
export type OfficeVisitStatus = 'scheduled' | 'attended' | 'missed' | 'cancelled';
export type SectionKey = 'orders' | 'bookings' | 'support' | 'warranty' | 'reputation' | 'kyc';
export type AvailableSections = Record<SectionKey, boolean>;

export interface Availability {
  state: AvailabilityState;
  receiving: boolean;
  until: string | null;
  nextStartAt: string | null;
  certainty: AvailabilityCertainty;
  isManualAvailable: boolean;
  workSuspendedUntil: string | null;
  /** No new jobs until then (an unjustified warranty decline); warranty claims still reach the technician. */
  newJobBannedUntil?: string | null;
}

export interface ServiceArea {
  provinceCode: string;
  provinceName: string;
  districtCode: string;
  districtName: string;
}

export interface CategoryRef {
  code: string;
  name: string;
}

export interface OfficeVisitRef {
  id: string;
  status: OfficeVisitStatus;
  scheduledAt: string;
  officeName: string;
  /** `false` = an earlier review attempt (history only); absent keeps the legacy read. */
  isCurrentAttempt?: boolean;
}

export interface DirectoryOrderRef {
  id: string;
  code: string | null;
  status: string;
  serviceName?: string | null;
  scheduledAt?: string | null;
  createdAt?: string | null;
}

export interface DirectoryBookingRef {
  id: string;
  code: string | null;
  status: string;
  serviceName?: string | null;
  scheduledAt?: string | null;
  createdAt?: string | null;
}

/**
 * L07(a): what a support case or warranty claim belongs to. `restricted`: it has a parent the viewer may not read,
 * and nothing about it is sent. `orderMissing` / `bookingMissing`: the reference is kept but the row is gone.
 */
export type DirectoryContextKind = 'order' | 'booking' | 'general' | 'restricted';
export interface DirectoryContext {
  kind: DirectoryContextKind;
  order: { id: string; code: string | null; status: string | null; serviceName: string | null } | null;
  booking: { id: string; status: string | null; serviceName: string | null } | null;
  orderMissing: boolean;
  bookingMissing: boolean;
}

export interface DirectorySupportRef {
  id: string;
  code: string | null;
  status: string;
  type?: string | null;
  createdAt?: string | null;
  reasonCode?: string | null;
  resolutionCode?: string | null;
  /** Absent on an older server. */
  context?: DirectoryContext | null;
}

export interface DirectoryWarrantyRef {
  id: string;
  code: string | null;
  status: string;
  scheduledAt?: string | null;
  createdAt?: string | null;
  context?: DirectoryContext | null;
}

export interface ReputationEventRef {
  kind: string;
  delta: number;
  pointsAfter?: number;
  reason: string;
  createdAt: string;
}

export interface WeeklySchedule {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface TimeOffRef {
  id: string;
  startAt: string;
  endAt: string;
}

export interface TechnicianSkillRef {
  id: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  categoryCode: string;
  categoryName: string;
  level: string;
  verificationStatus: string;
  isActive: boolean;
}

export interface TechnicianProfileStatus {
  verificationStatus: string | null;
  onboardingStatus: string | null;
  reviewMode: ReviewMode | null;
  reviewStage: string | null;
}

export interface TechnicianDirectoryRow {
  id: string;
  code: string;
  fullName: string;
  maskedPhone: string | null;
  maskedEmail: string | null;
  accountStatus: AccountStatus;
  profileStatus: TechnicianProfileStatus;
  identityStatus: IdentityStatus;
  availability: Availability;
  serviceAreas: ServiceArea[];
  categories: CategoryRef[];
  currentOrder: DirectoryOrderRef | null;
  nextOfficeVisit: OfficeVisitRef | null;
  completedOrdersCount: number | null;
  averageRating: number | null;
  ratingCount: number;
  reliabilityScore: number | null;
  reputationPoints: number;
  createdAt: string;
}

/** Part B (BE 8403177): quotations in the last 30 days; absent when the server sent null or nothing usable. */
export interface TechnicianQuoteStats {
  quotations: number;
  refused: number;
  refusalRate: number | null;
}

export interface TechnicianDirectoryDetail extends TechnicianDirectoryRow {
  quoteStats30d?: TechnicianQuoteStats;
  yearsExperience: number | null;
  serviceRadiusKm: number | null;
  priorityBoostUntil: string | null;
  skills: TechnicianSkillRef[];
  schedules: WeeklySchedule[];
  upcomingTimeOff: TimeOffRef[];
  officeVisits: OfficeVisitRef[];
  orderCounts: Record<string, number> | null;
  recentOrders: DirectoryOrderRef[] | null;
  supportCases: DirectorySupportRef[] | null;
  warrantyClaims: DirectoryWarrantyRef[] | null;
  reputationEvents: ReputationEventRef[] | null;
  availableSections: AvailableSections;
}

export interface TechnicianSchedule {
  technicianId: string;
  timeZone: string;
  fromDate: string;
  toDateExclusive: string;
  availability: Availability;
  weeklySchedules: WeeklySchedule[];
  timeOffs: TimeOffRef[];
  officeVisits: OfficeVisitRef[];
  scheduledOrders: DirectoryOrderRef[] | null;
  warrantyVisits: DirectoryWarrantyRef[] | null;
  availableSections: AvailableSections;
}

export interface CustomerDirectoryRow {
  id: string;
  code: string;
  fullName: string;
  maskedPhone: string | null;
  maskedEmail: string | null;
  accountStatus: AccountStatus;
  bookingSuspendedUntil: string | null;
  identityStatus: IdentityStatus;
  reputationPoints: number;
  activeBookingsCount: number | null;
  activeOrdersCount: number | null;
  latestOrderAt: string | null;
  createdAt: string;
  /** Part A: present (true) only when technicians currently see the "high risk" label for this customer. */
  highRisk?: true;
}

export interface CustomerDirectoryDetail extends CustomerDirectoryRow {
  identityReviewedAt: string | null;
  recentBookings: DirectoryBookingRef[] | null;
  recentOrders: DirectoryOrderRef[] | null;
  supportCases: DirectorySupportRef[] | null;
  warrantyClaims: DirectoryWarrantyRef[] | null;
  availableSections: AvailableSections;
}

export interface TechnicianDirectoryQuery {
  search?: string;
  verificationStatus?: string;
  availability?: AvailabilityState | '';
  serviceCode?: string;
  provinceCode?: string;
  sort?: TechnicianSort;
  page?: number;
  pageSize?: number;
}

export interface CustomerDirectoryQuery {
  search?: string;
  status?: AccountStatus | '';
  identityStatus?: IdentityStatus | '';
  sort?: CustomerSort;
  page?: number;
  pageSize?: number;
}

/**
 * The staff token captured when the request starts plus its AbortSignal. Pinning
 * both keeps a late 401 from another account out of the shared refresh/logout
 * path: `staffKycRequestConfig` marks the call request-scoped so the client
 * rejects it locally instead of refreshing or invalidating the new session.
 */
export interface SmReadOptions {
  accessToken: string;
  signal: AbortSignal;
}

const ACCOUNT_STATUSES: readonly AccountStatus[] = ['active', 'suspended', 'locked', 'pending_verification'];
const IDENTITY_STATUSES: readonly IdentityStatus[] = ['verified', 'pending', 'rejected', 'none'];
const AVAILABILITY_STATES: readonly AvailabilityState[] = ['receiving', 'paused', 'off_hours', 'time_off', 'no_schedule'];
const OFFICE_VISIT_STATUSES: readonly OfficeVisitStatus[] = ['scheduled', 'attended', 'missed', 'cancelled'];
const SECTION_KEYS: readonly SectionKey[] = ['orders', 'bookings', 'support', 'warranty', 'reputation', 'kyc'];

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
  return typeof value === 'string' && value.trim() ? value : null;
}

function optionalNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function numberOr(value: unknown, fallback: number): number {
  return optionalNumber(value) ?? fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], message: string): T {
  const text = String(value ?? '').trim().toLowerCase();
  if (!allowed.includes(text as T)) invalid(message);
  return text as T;
}

function booleanOrFalse(value: unknown): boolean {
  return value === true;
}

/**
 * A section is available only when the server sends `true`; `false` and a
 * missing key both mean unavailable. An older payload that still carries rows
 * for a revoked section therefore stays hidden, and no deep link to it renders.
 */
function sections(value: unknown): AvailableSections {
  const source = isRecord(value) ? value : {};
  return Object.fromEntries(SECTION_KEYS.map((key) => [key, source[key] === true])) as AvailableSections;
}

function mapAvailability(value: unknown): Availability {
  const a = record(value, 'Backend returned an invalid technician availability.');
  const certainty = String(a.certainty ?? a.availabilityCertainty ?? '').trim().toLowerCase();
  return {
    state: oneOf(a.state, AVAILABILITY_STATES, 'Backend returned an unsupported availability state.'),
    receiving: booleanOrFalse(a.receiving),
    until: optionalString(a.until),
    nextStartAt: optionalString(a.nextStartAt),
    // An older or partial payload must never look like a verified availability.
    certainty: certainty === 'known' ? 'known' : 'unknown',
    isManualAvailable: booleanOrFalse(a.isManualAvailable),
    workSuspendedUntil: optionalString(a.workSuspendedUntil),
    newJobBannedUntil: optionalString(a.newJobBannedUntil),
  };
}

function mapServiceArea(value: unknown): ServiceArea {
  const area = record(value, 'Backend returned an invalid service area.');
  return {
    provinceCode: requiredString(area.provinceCode, 'Service area without a province code.'),
    provinceName: requiredString(area.provinceName, 'Service area without a province name.'),
    districtCode: requiredString(area.districtCode, 'Service area without a district code.'),
    districtName: requiredString(area.districtName, 'Service area without a district name.'),
  };
}

function mapCategory(value: unknown): CategoryRef {
  const category = record(value, 'Backend returned an invalid category.');
  return {
    code: requiredString(category.code, 'Category without a code.'),
    name: requiredString(category.name, 'Category without a name.'),
  };
}

function mapOrderRef(value: unknown): DirectoryOrderRef {
  const order = record(value, 'Backend returned an invalid order.');
  return {
    id: requiredString(order.id, 'Order without an id.'),
    code: optionalString(order.code),
    status: requiredString(order.status, 'Order without a status.'),
    serviceName: optionalString(order.serviceName),
    scheduledAt: optionalString(order.scheduledAt),
    createdAt: optionalString(order.createdAt),
  };
}

function mapBookingRef(value: unknown): DirectoryBookingRef {
  const booking = record(value, 'Backend returned an invalid booking.');
  return {
    id: requiredString(booking.id, 'Booking without an id.'),
    code: optionalString(booking.code),
    status: requiredString(booking.status, 'Booking without a status.'),
    serviceName: optionalString(booking.serviceName),
    scheduledAt: optionalString(booking.scheduledAt),
    createdAt: optionalString(booking.createdAt),
  };
}

const CONTEXT_KINDS: readonly DirectoryContextKind[] = ['order', 'booking', 'general', 'restricted'];

/** An unknown kind reads as `restricted`: nothing about a parent is shown. */
function mapContext(value: unknown): DirectoryContext | null {
  if (!isRecord(value)) return null;
  const kind = CONTEXT_KINDS.includes(value.kind as DirectoryContextKind) ? value.kind as DirectoryContextKind : 'restricted';
  if (kind === 'restricted' || kind === 'general') {
    return { kind, order: null, booking: null, orderMissing: false, bookingMissing: false };
  }
  const order = isRecord(value.order) && optionalString(value.order.id)
    ? { id: String(value.order.id).trim(), code: optionalString(value.order.code), status: optionalString(value.order.status), serviceName: optionalString(value.order.serviceName) }
    : null;
  const booking = isRecord(value.booking) && optionalString(value.booking.id)
    ? { id: String(value.booking.id).trim(), status: optionalString(value.booking.status), serviceName: optionalString(value.booking.serviceName) }
    : null;
  return { kind, order, booking, orderMissing: value.orderMissing === true, bookingMissing: value.bookingMissing === true };
}

function mapSupportRef(value: unknown): DirectorySupportRef {
  const support = record(value, 'Backend returned an invalid support case.');
  return {
    id: requiredString(support.id, 'Support case without an id.'),
    code: optionalString(support.code),
    status: requiredString(support.status, 'Support case without a status.'),
    type: optionalString(support.type),
    createdAt: optionalString(support.createdAt),
    reasonCode: optionalString(support.reasonCode),
    resolutionCode: optionalString(support.resolutionCode),
    context: mapContext(support.context),
  };
}

function mapWarrantyRef(value: unknown): DirectoryWarrantyRef {
  const warranty = record(value, 'Backend returned an invalid warranty claim.');
  return {
    id: requiredString(warranty.id, 'Warranty claim without an id.'),
    code: optionalString(warranty.code),
    status: requiredString(warranty.status, 'Warranty claim without a status.'),
    scheduledAt: optionalString(warranty.scheduledAt),
    createdAt: optionalString(warranty.createdAt),
    context: mapContext(warranty.context),
  };
}

function mapReputationEvent(value: unknown): ReputationEventRef {
  const event = record(value, 'Backend returned an invalid reputation event.');
  return {
    kind: requiredString(event.kind, 'Reputation event without a kind.'),
    delta: numberOr(event.delta, 0),
    pointsAfter: optionalNumber(event.pointsAfter) ?? undefined,
    reason: requiredString(event.reason, 'Reputation event without a reason.'),
    createdAt: requiredString(event.createdAt, 'Reputation event without a date.'),
  };
}

function mapVisit(value: unknown): OfficeVisitRef {
  const visit = record(value, 'Backend returned an invalid office visit.');
  return {
    id: requiredString(visit.id, 'Office visit without an id.'),
    status: oneOf(visit.status, OFFICE_VISIT_STATUSES, 'Backend returned an unsupported office visit status.'),
    scheduledAt: requiredString(visit.scheduledAt, 'Office visit without a date.'),
    officeName: requiredString(visit.officeName, 'Office visit without an office.'),
    ...(typeof visit.isCurrentAttempt === 'boolean' ? { isCurrentAttempt: visit.isCurrentAttempt } : {}),
  };
}

function mapSchedule(value: unknown): WeeklySchedule {
  const slot = record(value, 'Backend returned an invalid weekly schedule.');
  return {
    dayOfWeek: numberOr(slot.dayOfWeek, 0),
    startTime: requiredString(slot.startTime, 'Weekly schedule without a start time.'),
    endTime: requiredString(slot.endTime, 'Weekly schedule without an end time.'),
  };
}

function mapTimeOff(value: unknown): TimeOffRef {
  const timeOff = record(value, 'Backend returned an invalid time off.');
  // The wire carries an internal free-text reason; it is dropped here so no
  // page can render it, even by accident.
  return {
    id: requiredString(timeOff.id, 'Time off without an id.'),
    startAt: requiredString(timeOff.startAt, 'Time off without a start date.'),
    endAt: requiredString(timeOff.endAt, 'Time off without an end date.'),
  };
}

function mapSkill(value: unknown): TechnicianSkillRef {
  const skill = record(value, 'Backend returned an invalid skill.');
  return {
    id: requiredString(skill.id, 'Skill without an id.'),
    serviceId: requiredString(skill.serviceId, 'Skill without a service id.'),
    serviceCode: requiredString(skill.serviceCode, 'Skill without a service code.'),
    serviceName: requiredString(skill.serviceName, 'Skill without a service name.'),
    categoryCode: requiredString(skill.categoryCode, 'Skill without a category code.'),
    categoryName: requiredString(skill.categoryName, 'Skill without a category name.'),
    level: requiredString(skill.level, 'Skill without a level.'),
    verificationStatus: String(skill.verificationStatus ?? ''),
    isActive: skill.isActive !== false,
  };
}

function mapProfileStatus(value: unknown): TechnicianProfileStatus {
  const status = isRecord(value) ? value : {};
  const mode = String(status.reviewMode ?? '').trim().toLowerCase();
  return {
    verificationStatus: optionalString(status.verificationStatus),
    onboardingStatus: optionalString(status.onboardingStatus),
    reviewMode: mode === 'online' || mode === 'in_person' ? (mode as ReviewMode) : null,
    reviewStage: optionalString(status.reviewStage),
  };
}

function mapTechnicianRow(value: unknown): TechnicianDirectoryRow {
  const row = record(value, 'Backend returned an invalid technician.');
  return {
    id: requiredString(row.id, 'Technician without an id.'),
    code: requiredString(row.code, 'Technician without a code.'),
    fullName: requiredString(row.fullName, 'Technician without a name.'),
    maskedPhone: optionalString(row.maskedPhone),
    maskedEmail: optionalString(row.maskedEmail),
    accountStatus: oneOf(row.accountStatus, ACCOUNT_STATUSES, 'Backend returned an unsupported account status.'),
    profileStatus: mapProfileStatus(row.profileStatus),
    identityStatus: oneOf(row.identityStatus, IDENTITY_STATUSES, 'Backend returned an unsupported identity status.'),
    availability: mapAvailability(row.availability),
    serviceAreas: Array.isArray(row.serviceAreas) ? row.serviceAreas.map(mapServiceArea) : [],
    categories: Array.isArray(row.categories) ? row.categories.map(mapCategory) : [],
    currentOrder: row.currentOrder == null ? null : mapOrderRef(row.currentOrder),
    nextOfficeVisit: row.nextOfficeVisit == null ? null : mapVisit(row.nextOfficeVisit),
    completedOrdersCount: optionalNumber(row.completedOrdersCount),
    averageRating: optionalNumber(row.averageRating),
    ratingCount: numberOr(row.ratingCount, 0),
    reliabilityScore: optionalNumber(row.reliabilityScore),
    reputationPoints: numberOr(row.reputationPoints, 0),
    createdAt: requiredString(row.createdAt, 'Technician without a creation date.'),
  };
}

function mapOrderCounts(value: unknown): Record<string, number> | null {
  if (value == null) return null;
  if (!isRecord(value)) invalid('Backend returned invalid order counts.');
  return Object.fromEntries(Object.entries(value).map(([status, count]) => [status, numberOr(count, 0)]));
}

function mapTechnicianDetail(value: unknown): TechnicianDirectoryDetail {
  const detail = record(value, 'Backend returned an invalid technician detail.');
  return {
    ...mapTechnicianRow(detail),
    yearsExperience: optionalNumber(detail.yearsExperience),
    serviceRadiusKm: optionalNumber(detail.serviceRadiusKm),
    priorityBoostUntil: optionalString(detail.priorityBoostUntil),
    skills: Array.isArray(detail.skills) ? detail.skills.map(mapSkill) : [],
    schedules: Array.isArray(detail.schedules) ? detail.schedules.map(mapSchedule) : [],
    upcomingTimeOff: Array.isArray(detail.upcomingTimeOff) ? detail.upcomingTimeOff.map(mapTimeOff) : [],
    officeVisits: Array.isArray(detail.officeVisits) ? detail.officeVisits.map(mapVisit) : [],
    orderCounts: mapOrderCounts(detail.orderCounts),
    recentOrders: Array.isArray(detail.recentOrders) ? detail.recentOrders.map(mapOrderRef) : null,
    supportCases: Array.isArray(detail.supportCases) ? detail.supportCases.map(mapSupportRef) : null,
    warrantyClaims: Array.isArray(detail.warrantyClaims) ? detail.warrantyClaims.map(mapWarrantyRef) : null,
    reputationEvents: Array.isArray(detail.reputationEvents) ? detail.reputationEvents.map(mapReputationEvent) : null,
    availableSections: sections(detail.availableSections),
    ...quoteStatsField(detail.quoteStats30d),
  };
}

function quoteStatsField(value: unknown): { quoteStats30d?: TechnicianQuoteStats } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const stats = value as Record<string, unknown>;
  const whole = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null);
  const quotations = whole(stats.quotations);
  const refused = whole(stats.refused);
  if (quotations === null || refused === null) return {};
  const rate = typeof stats.refusalRate === 'number' && Number.isFinite(stats.refusalRate) && stats.refusalRate >= 0 && stats.refusalRate <= 1
    ? stats.refusalRate
    : null;
  return { quoteStats30d: { quotations, refused, refusalRate: rate } };
}

function mapCustomerRow(value: unknown): CustomerDirectoryRow {
  const row = record(value, 'Backend returned an invalid customer.');
  return {
    id: requiredString(row.id, 'Customer without an id.'),
    code: requiredString(row.code, 'Customer without a code.'),
    fullName: requiredString(row.fullName, 'Customer without a name.'),
    maskedPhone: optionalString(row.maskedPhone),
    maskedEmail: optionalString(row.maskedEmail),
    accountStatus: oneOf(row.accountStatus, ACCOUNT_STATUSES, 'Backend returned an unsupported account status.'),
    bookingSuspendedUntil: optionalString(row.bookingSuspendedUntil),
    identityStatus: oneOf(row.identityStatus, IDENTITY_STATUSES, 'Backend returned an unsupported identity status.'),
    reputationPoints: numberOr(row.reputationPoints, 0),
    activeBookingsCount: optionalNumber(row.activeBookingsCount),
    activeOrdersCount: optionalNumber(row.activeOrdersCount),
    latestOrderAt: optionalString(row.latestOrderAt),
    createdAt: requiredString(row.createdAt, 'Customer without a creation date.'),
    ...(row.highRisk === true ? { highRisk: true as const } : {}),
  };
}

function mapCustomerDetail(value: unknown): CustomerDirectoryDetail {
  const detail = record(value, 'Backend returned an invalid customer detail.');
  return {
    ...mapCustomerRow(detail),
    identityReviewedAt: optionalString(detail.identityReviewedAt),
    recentBookings: Array.isArray(detail.recentBookings) ? detail.recentBookings.map(mapBookingRef) : null,
    recentOrders: Array.isArray(detail.recentOrders) ? detail.recentOrders.map(mapOrderRef) : null,
    supportCases: Array.isArray(detail.supportCases) ? detail.supportCases.map(mapSupportRef) : null,
    warrantyClaims: Array.isArray(detail.warrantyClaims) ? detail.warrantyClaims.map(mapWarrantyRef) : null,
    availableSections: sections(detail.availableSections),
  };
}

function mapScheduleResponse(value: unknown): TechnicianSchedule {
  const schedule = record(value, 'Backend returned an invalid technician schedule.');
  return {
    technicianId: requiredString(schedule.technicianId, 'Schedule without a technician id.'),
    timeZone: requiredString(schedule.timeZone, 'Schedule without a time zone.'),
    fromDate: requiredString(schedule.fromDate, 'Schedule without a from date.'),
    toDateExclusive: requiredString(schedule.toDateExclusive, 'Schedule without a to date.'),
    availability: mapAvailability(schedule.availability),
    weeklySchedules: Array.isArray(schedule.weeklySchedules) ? schedule.weeklySchedules.map(mapSchedule) : [],
    timeOffs: Array.isArray(schedule.timeOffs) ? schedule.timeOffs.map(mapTimeOff) : [],
    officeVisits: Array.isArray(schedule.officeVisits) ? schedule.officeVisits.map(mapVisit) : [],
    scheduledOrders: Array.isArray(schedule.scheduledOrders) ? schedule.scheduledOrders.map(mapOrderRef) : null,
    warrantyVisits: Array.isArray(schedule.warrantyVisits) ? schedule.warrantyVisits.map(mapWarrantyRef) : null,
    availableSections: sections(schedule.availableSections),
  };
}

/** The paged body may arrive bare or under the success envelope, with meta at either level. */
function listBody(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;
  const nested = payload.data;
  return isRecord(nested) && (Array.isArray(nested.data) || isRecord(nested.meta)) ? nested : payload;
}

/** Detail bodies arrive bare or as `{ data }`; a second envelope level is never expected. */
function entityBody(payload: unknown): unknown {
  return isRecord(payload) && 'data' in payload ? payload.data : payload;
}

function pageOf(page: number | undefined): number {
  return Math.max(1, Math.trunc(page ?? 1) || 1);
}

function sizeOf(pageSize: number | undefined): number {
  return Math.min(100, Math.max(1, Math.trunc(pageSize ?? 20) || 20));
}

function optionalParam(params: Record<string, string | number>, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim()) params[key] = value.trim();
  else if (typeof value === 'number' && Number.isFinite(value)) params[key] = value;
}

/** L07(b): an exact phone number or email, never both, never in the address. */
export type ContactLookupBody = { phone: string } | { email: string };
export type ContactLookupPage<T> = PageResult<T> & { match: 'phone' | 'email' | null };
export const CONTACT_LOOKUP_PAGE_SIZE_MAX = 50;

/** "a@b.vn" → email; anything else → phone (the server answers 400 to a partial number). */
export function contactLookupBody(text: string): ContactLookupBody {
  const value = text.trim();
  return value.includes('@') ? { email: value.slice(0, 254) } : { phone: value.slice(0, 32) };
}

async function contactLookup<T>(
  path: string,
  body: ContactLookupBody,
  query: { page?: number; pageSize?: number },
  options: SmReadOptions,
  mapRow: (value: unknown) => T,
): Promise<ContactLookupPage<T>> {
  const page = Math.min(1000, pageOf(query.page));
  const pageSize = Math.min(CONTACT_LOOKUP_PAGE_SIZE_MAX, sizeOf(query.pageSize));
  const payload = 'email' in body ? { email: body.email, page, pageSize } : { phone: body.phone, page, pageSize };
  const response = await apiClient.post<unknown>(path, payload, staffKycRequestConfig(options));
  const listed = listBody(response.data);
  const result = readPage(listed, { page, pageSize }, mapRow);
  const meta = isRecord(listed) && isRecord(listed.meta) ? listed.meta : {};
  return { ...result, match: meta.match === 'phone' || meta.match === 'email' ? meta.match : null };
}

const AVAILABILITY_COUNT_KEYS = ['all', 'receiving', 'paused', 'off_hours', 'time_off', 'no_schedule'] as const;
const VERIFICATION_COUNT_KEYS = ['all', 'pending', 'verified', 'rejected'] as const;
const CUSTOMER_STATUS_COUNT_KEYS = ['all', 'active', 'suspended', 'locked', 'pending_verification'] as const;

/** `data` of a directory counts route: the server counts every row the viewer may read. */
async function readCounts(url: string, search: string, options: SmReadOptions): Promise<Record<string, unknown>> {
  const params: Record<string, string | number> = {};
  optionalParam(params, 'search', search.trim().slice(0, 100));
  const response = await apiClient.get<unknown>(url, staffKycRequestConfig(options, { params }));
  const data = entityBody(response.data);
  return isRecord(data) ? data : invalid('Backend returned invalid counts.');
}

export const smDirectoryApi = {
  contactLookupCustomers(body: ContactLookupBody, query: { page?: number; pageSize?: number }, options: SmReadOptions) {
    return contactLookup('/service-manager/customers/contact-lookup', body, query, options, mapCustomerRow);
  },

  contactLookupTechnicians(body: ContactLookupBody, query: { page?: number; pageSize?: number }, options: SmReadOptions) {
    return contactLookup('/service-manager/technicians/contact-lookup', body, query, options, mapTechnicianRow);
  },

  async listTechnicians(
    query: TechnicianDirectoryQuery = {},
    options: SmReadOptions,
  ): Promise<PageResult<TechnicianDirectoryRow>> {
    const page = pageOf(query.page);
    const pageSize = sizeOf(query.pageSize);
    const params: Record<string, string | number> = { page, pageSize };
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    optionalParam(params, 'verificationStatus', query.verificationStatus);
    optionalParam(params, 'availability', query.availability);
    optionalParam(params, 'serviceCode', query.serviceCode);
    optionalParam(params, 'provinceCode', query.provinceCode);
    if (query.sort) params.sort = query.sort;
    const response = await apiClient.get<unknown>(
      '/service-manager/technicians',
      staffKycRequestConfig(options, { params }),
    );
    return readPage(listBody(response.data), { page, pageSize }, mapTechnicianRow);
  },

  /** FH-10: numbers of the filter cards for one search, over every page. */
  async technicianCounts(search: string, options: SmReadOptions) {
    const data = await readCounts('/service-manager/technicians/counts', search, options);
    return {
      availability: readCountGroup(data.availability, AVAILABILITY_COUNT_KEYS),
      verificationStatus: readCountGroup(data.verificationStatus, VERIFICATION_COUNT_KEYS),
    };
  },

  async customerCounts(search: string, options: SmReadOptions) {
    const data = await readCounts('/service-manager/customers/counts', search, options);
    return { status: readCountGroup(data.status, CUSTOMER_STATUS_COUNT_KEYS) };
  },

  async getTechnician(id: string, options: SmReadOptions): Promise<TechnicianDirectoryDetail> {
    const response = await apiClient.get<unknown>(
      `/service-manager/technicians/${encodeURIComponent(id)}`,
      staffKycRequestConfig(options),
    );
    return mapTechnicianDetail(entityBody(response.data));
  },

  async getTechnicianSchedule(
    id: string,
    query: { fromDate: string; days?: number },
    options: SmReadOptions,
  ): Promise<TechnicianSchedule> {
    const fromDate = query.fromDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) invalid('A Vietnam calendar date is required.');
    const requestedDays = query.days;
    const days = typeof requestedDays === 'number' && Number.isFinite(requestedDays)
      ? Math.min(14, Math.max(1, Math.trunc(requestedDays)))
      : 7;
    const response = await apiClient.get<unknown>(
      `/service-manager/technicians/${encodeURIComponent(id)}/schedule`,
      staffKycRequestConfig(options, { params: { fromDate, days } }),
    );
    return mapScheduleResponse(entityBody(response.data));
  },

  async listCustomers(
    query: CustomerDirectoryQuery = {},
    options: SmReadOptions,
  ): Promise<PageResult<CustomerDirectoryRow>> {
    const page = pageOf(query.page);
    const pageSize = sizeOf(query.pageSize);
    const params: Record<string, string | number> = { page, pageSize };
    const search = query.search?.trim().slice(0, 100);
    if (search) params.search = search;
    if (query.status) params.status = query.status;
    if (query.identityStatus) params.identityStatus = query.identityStatus;
    if (query.sort) params.sort = query.sort;
    const response = await apiClient.get<unknown>(
      '/service-manager/customers',
      staffKycRequestConfig(options, { params }),
    );
    return readPage(listBody(response.data), { page, pageSize }, mapCustomerRow);
  },

  async getCustomer(id: string, options: SmReadOptions): Promise<CustomerDirectoryDetail> {
    const response = await apiClient.get<unknown>(
      `/service-manager/customers/${encodeURIComponent(id)}`,
      staffKycRequestConfig(options),
    );
    return mapCustomerDetail(entityBody(response.data));
  },
};
