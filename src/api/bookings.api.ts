// src/api/bookings.api.ts
import type { BookingMode, BookingSlot, SessionOption } from '../utils/booking-session';
import type { BookingDeviceAttributes } from './catalog-pricing.api';
import apiClient from './client';
import { filterParams, readPage, type ListFilter, type PageResult } from './paging';
import { readTechnicianGuarantee, type TechnicianGuarantee } from '../utils/guarantee';

export interface BookingItem {
  id: string;
  serviceOrderId?: string | null;
  customerId: string;
  serviceId: string;
  serviceName?: string;
  addressId: string;
  addressSummary?: string;
  description: string;
  preferredAt: string;
  preferredEndAt?: string;
  quantity?: number;
  urgency: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
  status: 'SUBMITTED' | 'MATCHING' | 'MATCHED' | 'CANCELLED' | 'CLOSED';
  createdAt: string;
  /** scheduled = one session of a day; urgent = come now (PO 08/10/2026). */
  bookingMode?: BookingMode;
  slot?: BookingSlot | null;
  /** What the customer wants the technician to know, apart from the problem. */
  customerNote?: string | null;
  /** Set only when the customer booked through the AI flow. */
  aiSummary?: AiBookingSummary | null;
  /** Device facts the customer gave, frozen at booking time (catalog V2). */
  deviceAttributesSnapshot?: BookingDeviceAttributes | null;
  /** The optional guarantee; read with readGuarantee. */
  guarantee?: unknown;
  /** Set when this booking is one device of a visit of several devices (PO 21/10/2026). */
  visitGroupId?: string | null;
  /** Times the arrival session was moved; one move per booking (PO 21/10/2026). */
  rescheduleCount?: number;
  /** The server's frozen price basis: one approved tier, or a nonbinding range. */
  catalogV2PricingSnapshot?: {
    selectedVariant?: { variantCode: string; scopeVi: string; laborPriceVnd: number } | null;
    priceRange?: { minLaborVnd: number; maxLaborVnd: number } | null;
  } | null;
  pricingModeSnapshot?: 'fixed_price' | 'inspection_required' | null;
  /** Postgres numeric: may arrive as a string. */
  fixedUnitPriceSnapshot?: number | string | null;
  mediaUrls?: string[];
  media?: BookingMedia[];
  invitations?: BookingInvitation[];
  diagnosis?: {
    possibleIssues: string[];
    possibleCauses: string[];
    suggestedPriceMin: number;
    suggestedPriceMax: number;
    confidence: number;
  };
}

export type BookingInvitationStatus = 'PENDING' | 'STANDBY' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';

/** Customer-safe invitation fields; the internal invitation-group marker is intentionally omitted. */
export interface BookingInvitation {
  id: string;
  bookingId: string;
  priorityOrder: number;
  status: BookingInvitationStatus;
  invitedAt: string;
  expiresAt: string | null;
  /** Who was invited, only on the customer's own booking; absent on an older server or when the account is gone. */
  technician?: InvitedTechnician;
}

export interface InvitedTechnician {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  ratingAverage: number | null;
  ratingCount: number;
  trades: string[];
}

/**
 * What the assistant concluded before the customer booked (frozen on the booking when it is created
 * from the AI flow). Shown to the assigned technician; null when the booking did not come from the AI.
 */
export interface AiBookingSummary {
  deviceName?: string | null;
  customerText?: string | null;
  suspectedFaults?: string[];
  suggestedActions?: string[];
  conclusion?: string | null;
  priceMin?: number | null;
  priceMax?: number | null;
  requiresAssessment?: boolean | null;
  recommendedServiceName?: string | null;
  photoCount?: number;
  /** What the customer already tried, ruled out or suspects, from the AI. */
  notes?: string[];
  recordedAt?: string;
}

export interface BookingMedia {
  id: string;
  url: string | null;
  isPrivate: boolean;
  legacyInsecure: boolean;
  mimeType: string;
  sizeBytes: number | null;
}

export interface CreateBookingDto {
  serviceId: string;
  addressId: string;
  description: string;
  /** A session of a day (date + slot) or "come now"; the server turns it into the arrival window. */
  mode: BookingMode;
  date?: string;
  slot?: BookingSlot;
  customerNote?: string;
  quantity?: number;
  urgency: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
  mediaUrls?: string[];
  photoUploadIds?: string[];
  /** Session id from the assistant; the technician receives a summary of it. */
  aiSessionId?: string;
  /**
   * P012: customer-reported Catalog V2 device facts. The server validates them
   * against the chosen service and derives the pricing snapshot itself; the
   * browser never computes or sends money.
   */
  deviceAttributes?: BookingDeviceAttributes;
  /**
   * P012: approved variant code, sent only after GET catalog-v2-pricing
   * confirmed it with FIXED_PRICE. The booking transaction re-validates it.
   */
  selectedVariantCode?: string;
  /** The inspection fee policy version the customer agreed to (GET /inspection-fee/policy). */
  inspectionFeeConsent?: { policyVersion: string };
  /** Optional guarantee the customer chose; left out, the booking is made as usual. */
  guaranteeConsent?: { policyVersion: string };
}

export interface MatchingExtensionResult {
  bookingId: string;
  invitationGroupId: string;
  expiresAt: string;
  extendedInvitationCount: number;
}

export type CandidateEmptyReason =
  | 'BOOKING_LOCATION_MISSING'
  | 'OUTSIDE_COVERAGE'
  | 'TIME_UNAVAILABLE'
  | 'UNAVAILABLE';

export interface CandidateSearchResult {
  candidates: TechnicianCandidate[];
  emptyReason: CandidateEmptyReason | null;
  /** The customer's own address, for the "technicians near you" map; only the single-booking route sends it. */
  customerLocation?: { lat: number; lng: number } | null;
}

export interface TechnicianCandidate {
  id: string;
  technicianId?: string;
  userId?: string;
  fullName: string;
  avatarUrl?: string;
  /** null until the technician has at least one review. */
  averageRating: number | null;
  ratingCount: number;
  initialRating?: number | null;
  yearsExperience: number;
  reliabilityScore: number | null;
  distanceKm?: number;
  isAvailable: boolean;
  listedLaborPrice?: number | null;
  typicalWarrantyDays?: number;
  bio?: string | null;
  completedOrdersCount?: number;
  completionRate?: number;
  /** Rounded to about 1 km, for the map of technicians near the customer; never the exact place. */
  approxLocation?: { lat: number; lng: number } | null;
  /** Travel time to the customer; only the five nearest candidates have one. */
  etaSeconds?: number | null;
}

// DiagnosisResult and diagnoseAI lived here and are gone. They described a
// reply the AI Service has never sent - possibleIssues, possibleCauses,
// suggestedPriceMin - so the call always failed to parse into them, and the
// catch returned a diagnosis written by hand: a named refrigerant, a named
// cause, and a price range, presented as the assistant's own work. Since the
// catch ran on every call, that invention was the only thing anyone ever saw.
// The assistant is reached through src/api/ai.api.ts, which speaks the shape
// the service actually returns and says so when it cannot be reached.

/** Technician preview before winning: never model it as a full customer Booking. */
export interface InvitationBookingPreview {
  id: string;
  serviceName: string;
  addressSummary: string; // Coarse district/province only; not a saved customer address.
  quantity: number;
  urgency: string;
  preferredStartAt: string | null;
  preferredEndAt: string | null;
  /** Session the technician commits to by accepting (PO 08/10/2026). */
  bookingMode?: BookingMode;
  slot?: BookingSlot | null;
  /**
   * PO 18/10/2026: what the technician needs to decide before accepting. The
   * customer's words, the assistant's summary, the private photos and videos, the
   * price basis and an estimated distance; never the address or the phone number.
   */
  description: string | null;
  aiSummary: AiBookingSummary | null;
  media: BookingMedia[];
  /** `fixed_price` (listed price) or `inspection_required` (quote after checking). */
  pricingMode: string | null;
  fixedUnitPrice: number | null;
  /** A coarse band, never an exact distance (it could locate the customer): {0,1}, {1,3} ... {40,null}. */
  distanceBand: { minKm: number; maxKm: number | null } | null;
}

export interface InvitationItem {
  id: string;
  bookingId: string;
  booking?: InvitationBookingPreview;
  /** Every device of a visit of several devices, taken together on Accept (PO 21/10/2026). */
  visitDevices?: Array<{ sequence: number; deviceLabel: string | null; booking: InvitationBookingPreview }>;
  priorityOrder: number;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
  invitedAt: string;
  expiresAt: string;
  /** Set only when the server flags the customer (user-approved 24/12/2026); absent means no label. */
  customerHighRisk?: true;
  /** Whether the customer has a guarantee held; absent on an older backend. */
  guarantee?: TechnicianGuarantee;
  /** The technician may call or message the customer before answering. */
  contactAvailable?: true;
}

type BackendBookingPreview = NonNullable<BackendInvitationPreview['booking']>;

interface BackendInvitationPreview {
  id: string;
  bookingId: string;
  priorityOrder: number;
  status: string;
  invitedAt: string;
  expiresAt: string;
  customerHighRisk?: unknown;
  guaranteeStatus?: unknown;
  guaranteeAmountVnd?: unknown;
  contactAvailable?: unknown;
  visitDevices?: Array<{ sequence: number; deviceLabel: string | null; booking: BackendBookingPreview }>;
  booking?: {
    id: string;
    province: string | null;
    district: string | null;
    serviceName: string | null;
    quantity: number;
    urgency: string;
    preferredStartAt: string | null;
    preferredEndAt: string | null;
    bookingMode?: BookingMode;
    slot?: BookingSlot | null;
    description?: string | null;
    aiSummary?: AiBookingSummary | null;
    media?: unknown;
    pricingMode?: string | null;
    fixedUnitPrice?: number | string | null;
    distanceBand?: { minKm?: unknown; maxKm?: unknown } | null;
    customerHighRisk?: unknown;
  };
}

function previewBand(value: { minKm?: unknown; maxKm?: unknown } | null | undefined): InvitationBookingPreview['distanceBand'] {
  if (!value || typeof value !== 'object') return null;
  const minKm = finiteOrNull(value.minKm);
  const maxKm = value.maxKm === null ? null : finiteOrNull(value.maxKm);
  if (minKm == null || minKm < 0 || (maxKm != null && maxKm <= minKm) || (value.maxKm !== null && maxKm == null)) return null;
  return { minKm, maxKm };
}

/** Media of an invitation preview, kept only when every field has the shape the viewer relies on. */
function previewMedia(value: unknown): BookingMedia[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is BookingMedia => !!item && typeof item === 'object'
    && typeof (item as BookingMedia).id === 'string' && (item as BookingMedia).id.trim().length > 0
    && typeof (item as BookingMedia).isPrivate === 'boolean'
    && typeof (item as BookingMedia).legacyInsecure === 'boolean'
    && typeof (item as BookingMedia).mimeType === 'string'
    && ((item as BookingMedia).url === null || typeof (item as BookingMedia).url === 'string')
    && (!(item as BookingMedia).isPrivate || (item as BookingMedia).url === null))
    .map((item) => ({ ...item, sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : null }));
}

const finiteOrNull = (value: unknown): number | null => {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

function normalizeInvitationPreview(invitation: BackendInvitationPreview): InvitationItem {
  const booking = invitation.booking;
  if (!invitation.expiresAt || !booking) {
    throw new Error('Unexpected API response: missing active invitation preview');
  }
  const guarantee = readTechnicianGuarantee(invitation) ?? readTechnicianGuarantee(booking);
  const devices = Array.isArray(invitation.visitDevices)
    ? invitation.visitDevices.filter((device) => device && device.booking && typeof device.sequence === 'number')
    : [];
  return {
    id: invitation.id,
    bookingId: invitation.bookingId,
    priorityOrder: invitation.priorityOrder,
    status: invitation.status.toUpperCase() as InvitationItem['status'],
    invitedAt: invitation.invitedAt,
    expiresAt: invitation.expiresAt,
    // Backend sends it on the invitation; the booking copy is also read, as the mobile app does.
    ...(invitation.customerHighRisk === true || booking.customerHighRisk === true ? { customerHighRisk: true as const } : {}),
    ...(guarantee ? { guarantee } : {}),
    ...(invitation.contactAvailable === true ? { contactAvailable: true as const } : {}),
    ...(devices.length > 1 ? { visitDevices: devices.map((device) => ({ sequence: device.sequence, deviceLabel: device.deviceLabel ?? null, booking: normalizeBookingPreview(device.booking) })) } : {}),
    booking: normalizeBookingPreview(booking),
  };
}

function normalizeBookingPreview(booking: BackendBookingPreview): InvitationBookingPreview {
  return {
    id: booking.id,
    serviceName: booking.serviceName ?? 'Dịch vụ sửa chữa',
    addressSummary: [booking.district, booking.province].filter(Boolean).join(', ') || 'Chưa có khu vực',
    quantity: booking.quantity,
    urgency: booking.urgency,
    preferredStartAt: booking.preferredStartAt,
    preferredEndAt: booking.preferredEndAt,
    bookingMode: booking.bookingMode,
    slot: booking.slot ?? null,
    description: typeof booking.description === 'string' && booking.description.trim() ? booking.description : null,
    aiSummary: booking.aiSummary && typeof booking.aiSummary === 'object' ? booking.aiSummary : null,
    media: previewMedia(booking.media),
    pricingMode: booking.pricingMode ?? null,
    fixedUnitPrice: finiteOrNull(booking.fixedUnitPrice),
    distanceBand: previewBand(booking.distanceBand),
  };
}

/** Anything unreadable leaves the invitation without a name; it never drops the invitation itself. */
function readInvitedTechnician(value: unknown): InvitedTechnician | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string' || typeof raw.fullName !== 'string') return null;
  return {
    id: raw.id,
    fullName: raw.fullName.trim(),
    avatarUrl: typeof raw.avatarUrl === 'string' && /^https?:\/\//i.test(raw.avatarUrl) ? raw.avatarUrl : null,
    ratingAverage: typeof raw.ratingAverage === 'number' && Number.isFinite(raw.ratingAverage) ? raw.ratingAverage : null,
    ratingCount: typeof raw.ratingCount === 'number' && raw.ratingCount > 0 ? Math.floor(raw.ratingCount) : 0,
    trades: Array.isArray(raw.trades) ? raw.trades.filter((trade): trade is string => typeof trade === 'string' && !!trade.trim()) : [],
  };
}

function normalizeBookingInvitations(value: unknown): BookingInvitation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const normalized: BookingInvitation[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return undefined;
    const raw = item as Record<string, unknown>;
    if (
      typeof raw.id !== 'string'
      || typeof raw.bookingId !== 'string'
      || typeof raw.priorityOrder !== 'number'
      || !Number.isFinite(raw.priorityOrder)
      || typeof raw.status !== 'string'
      || typeof raw.invitedAt !== 'string'
      || (raw.expiresAt !== null && typeof raw.expiresAt !== 'string')
    ) return undefined;
    const technician = readInvitedTechnician(raw.technician);
    normalized.push({
      id: raw.id,
      bookingId: raw.bookingId,
      priorityOrder: raw.priorityOrder,
      status: raw.status.toUpperCase() as BookingInvitationStatus,
      invitedAt: raw.invitedAt,
      expiresAt: raw.expiresAt,
      ...(technician ? { technician } : {}),
    });
  }
  return normalized;
}

export function normalizeBooking(booking: BookingItem & { serviceNameSnapshot?: string; addressTextSnapshot?: string; preferredStartAt?: string }): BookingItem {
  const normalized: BookingItem = { ...booking, serviceName: booking.serviceNameSnapshot ?? booking.serviceName,
    addressSummary: booking.addressTextSnapshot ?? booking.addressSummary,
    preferredAt: booking.preferredStartAt ?? booking.preferredAt,
    mediaUrls: booking.media ? booking.media.flatMap((media) => typeof media.url === 'string' ? [media.url] : []) : booking.mediaUrls,
    status: booking.status.toUpperCase() as BookingItem['status'] };
  if ('invitations' in booking) {
    normalized.invitations = normalizeBookingInvitations((booking as unknown as { invitations?: unknown }).invitations);
  }
  return normalized;
}

/**
 * Full Booking media is only safe to render after the Backend returned the
 * requested Booking identity and complete media metadata. Invitation previews
 * intentionally do not satisfy this contract.
 */
export function isFullBookingWithMedia(
  booking: BookingItem,
  expectedBookingId: string,
): booking is BookingItem & { media: BookingMedia[] } {
  if (!expectedBookingId.trim() || booking.id !== expectedBookingId || !Array.isArray(booking.media)) {
    return false;
  }

  return booking.media.every((media) => (
    typeof media.id === 'string'
      && media.id.trim().length > 0
      && (media.url === null || typeof media.url === 'string')
      && typeof media.isPrivate === 'boolean'
      && typeof media.legacyInsecure === 'boolean'
      && typeof media.mimeType === 'string'
      && media.mimeType.trim().length > 0
      && (media.sizeBytes === null
        || (typeof media.sizeBytes === 'number' && Number.isFinite(media.sizeBytes) && media.sizeBytes >= 0))
      && (!media.isPrivate || media.url === null)
  ));
}

/** How long the technician list may take before the page offers "Thử lại". */
export const CANDIDATES_TIMEOUT_MS = 60000;

const CANDIDATE_EMPTY_REASONS: CandidateEmptyReason[] = [
  'BOOKING_LOCATION_MISSING', 'OUTSIDE_COVERAGE', 'TIME_UNAVAILABLE', 'UNAVAILABLE',
];

/**
 * The body of a technician-candidates call made with diagnostics=1, for one booking or a whole
 * visit: the list in data, the coarse reason it is empty in meta.emptyReason. An unknown reason,
 * or one sent beside a non-empty list, is dropped. A booking also sends meta.customerLocation.
 */
export function readCandidateSearch(body: {
  data: TechnicianCandidate[];
  meta?: { emptyReason?: CandidateEmptyReason | null; customerLocation?: unknown };
}): CandidateSearchResult {
  const candidates = body.data.map(candidate => {
    // Backend shortlist accepts User IDs, never TechnicianProfile IDs.
    if (!candidate.userId?.trim()) throw new Error('Candidate missing technician User ID');
    const eta = candidate.etaSeconds;
    return {
      ...candidate,
      id: candidate.userId.trim(),
      approxLocation: readPoint(candidate.approxLocation),
      etaSeconds: typeof eta === 'number' && Number.isFinite(eta) && eta >= 0 ? eta : null,
    };
  });
  const reason = body.meta?.emptyReason;
  const customerLocation = readPoint(body.meta?.customerLocation);
  return {
    candidates,
    emptyReason: candidates.length === 0 && reason && CANDIDATE_EMPTY_REASONS.includes(reason) ? reason : null,
    ...(customerLocation ? { customerLocation } : {}),
  };
}

/** A { lat, lng } with finite numbers, else null. */
function readPoint(value: unknown): { lat: number; lng: number } | null {
  if (!value || typeof value !== 'object') return null;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export const bookingsApi = {
  async createBooking(dto: CreateBookingDto): Promise<BookingItem> {
    const res = await apiClient.post<{ data: BookingItem }>('/bookings', {
      ...dto,
      urgency: ({ LOW: 'low', NORMAL: 'medium', HIGH: 'high', EMERGENCY: 'critical' })[dto.urgency],
    });
    return normalizeBooking(res.data.data);
  },

  async getMyBookings(): Promise<BookingItem[]> { const res = await apiClient.get<{data: BookingItem[]}>('/bookings/my'); return res.data.data.map(normalizeBooking); },

  /** One page of the customer's booking requests, newest first, by state(s) and server search. */
  async getMyBookingsPage(page: number, pageSize: number, filter: ListFilter = {}): Promise<PageResult<BookingItem>> {
    const res = await apiClient.get<unknown>('/bookings/my', { params: { page, pageSize, ...filterParams(filter) } });
    return readPage(res.data, { page, pageSize }, normalizeBooking);
  },

  async getBooking(id: string): Promise<BookingItem> { const res = await apiClient.get<{data: BookingItem}>(`/bookings/${id}`); return normalizeBooking(res.data.data); },

  async extendMatching(bookingId: string): Promise<MatchingExtensionResult> {
    const res = await apiClient.post<{ data: Partial<MatchingExtensionResult> }>(`/bookings/${bookingId}/matching/extend`);
    const data = res.data.data;
    if (
      !data
      || data.bookingId !== bookingId
      || typeof data.invitationGroupId !== 'string'
      || !data.invitationGroupId.trim()
      || typeof data.expiresAt !== 'string'
      || !Number.isFinite(Date.parse(data.expiresAt))
      || typeof data.extendedInvitationCount !== 'number'
      || !Number.isSafeInteger(data.extendedInvitationCount)
      || data.extendedInvitationCount < 1
    ) {
      throw new Error('Backend returned an invalid matching extension response');
    }
    return {
      bookingId: data.bookingId,
      invitationGroupId: data.invitationGroupId,
      expiresAt: data.expiresAt,
      extendedInvitationCount: data.extendedInvitationCount,
    };
  },

  /**
   * Moves a booking to another session; with a technician already on it, only a session they are free for.
   * To change only the description, send the booking's own window back: a session is resolved again by the server,
   * and an evening that has begun would then count as a move (invitations cancelled, the one move used up).
   */
  async updateBooking(id: string, dto: { description?: string } & ({ date: string; slot: BookingSlot } | { preferredStartAt: string; preferredEndAt: string })): Promise<BookingItem> {
    const res = await apiClient.patch<{ data: BookingItem }>(`/bookings/${id}/schedule`, 'slot' in dto ? { mode: 'scheduled', ...dto } : dto);
    return normalizeBooking(res.data.data);
  },

  /**
   * Sessions of the next days and whether the technician is free for each: the
   * one holding the order, or with previous the one of a finished booking.
   */
  async availableSessions(bookingId: string, previous = false): Promise<{ technicianId: string | null; sessions: SessionOption[] }> {
    const res = await apiClient.get<{ data: { technicianId: string | null; sessions: SessionOption[] } }>(
      `/bookings/${bookingId}/available-slots`,
      { params: { days: 14, ...(previous ? { previous: 1 } : {}) } },
    );
    return { technicianId: res.data.data?.technicianId ?? null, sessions: res.data.data?.sessions ?? [] };
  },

  /** New booking with the same service and address; the same technician is invited when free. */
  async rebook(bookingId: string, dto: { date: string; slot: BookingSlot; customerNote?: string }): Promise<{ booking: BookingItem; previousTechnicianInvited: boolean }> {
    const res = await apiClient.post<{ data: BookingItem & { previousTechnicianInvited?: boolean } }>(
      `/bookings/${bookingId}/rebook`,
      { mode: 'scheduled', ...dto },
    );
    const { previousTechnicianInvited, ...booking } = res.data.data;
    return { booking: normalizeBooking(booking), previousTechnicianInvited: previousTechnicianInvited === true };
  },

  async cancelBooking(id: string, reason: string): Promise<BookingItem> {
    const res = await apiClient.post<{ data: BookingItem }>(`/bookings/${id}/cancel`, { reason });
    return normalizeBooking(res.data.data);
  },



  async getCandidates(bookingId: string): Promise<TechnicianCandidate[]> {
    // Checking each technician takes a dozen database round trips; with a slow or busy database the list
    // can take longer than the 15s default, and the customer then saw "Không thể tải danh sách" (10/10/2026).
    const res = await apiClient.get<{ data: TechnicianCandidate[] }>(`/bookings/${bookingId}/technician-candidates`, { timeout: CANDIDATES_TIMEOUT_MS });
    return res.data.data.map(candidate => {
      // Backend shortlist accepts User IDs, never TechnicianProfile IDs.
      if (!candidate.userId?.trim()) throw new Error('Candidate missing technician User ID');
      return { ...candidate, id: candidate.userId.trim() };
    });
  },

  /** Opt-in diagnostics without changing the legacy array response consumed by Mobile. */
  async getCandidatesWithDiagnostics(bookingId: string): Promise<CandidateSearchResult> {
    // The reason comes in meta: the response envelope keeps only data, meta and message (bug 41).
    const res = await apiClient.get<{ data: TechnicianCandidate[]; meta?: { emptyReason?: CandidateEmptyReason | null; customerLocation?: unknown } }>(
      `/bookings/${bookingId}/technician-candidates?diagnostics=1`,
      { timeout: CANDIDATES_TIMEOUT_MS },
    );
    return readCandidateSearch(res.data);
  },

  async sendShortlist(bookingId: string, technicianIds: string[]): Promise<void> {
    await apiClient.post(`/bookings/${bookingId}/shortlist`, { technicianIds });
  },

  async getMyInvitations(): Promise<InvitationItem[]> {
    const res = await apiClient.get<{ data: BackendInvitationPreview[] }>('/invitations/my');
    return res.data.data.map(normalizeInvitationPreview);
  },

  async respondInvitation(invitationId: string, action: 'ACCEPT' | 'DECLINE'): Promise<{ serviceOrderId: string | null }> {
    const res = await apiClient.post<{ data: { serviceOrder?: { id?: string } } }>(
      `/invitations/${invitationId}/respond`, { action },
    );
    const id = res.data.data?.serviceOrder?.id?.trim() ?? '';
    if (action === 'ACCEPT' && !id) {
      throw new Error('Backend did not confirm the accepted ServiceOrder ID');
    }
    return { serviceOrderId: id || null };
  },

  // ── SM/Admin: staff board (read only; FixHome never assigns a technician) ──

  /**
   * Staff board, one page. `overdue` splits on whether the appointment has
   * passed; `sort: 'appointment'` lists the earliest appointment first.
   */
  async getStaffBookingsPage(
    page: number,
    pageSize: number,
    filter: ListFilter & { overdue?: boolean; sort?: 'created' | 'appointment' } = {},
  ): Promise<PageResult<BookingItem>> {
    const params: Record<string, string | number> = { page, pageSize, ...filterParams(filter) };
    if (filter.overdue !== undefined) params.overdue = String(filter.overdue);
    if (filter.sort) params.sort = filter.sort;
    const res = await apiClient.get<unknown>('/bookings', { params });
    return readPage(res.data, { page, pageSize }, normalizeBooking);
  },

};
