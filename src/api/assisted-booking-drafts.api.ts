// D2 (Backend cf443ad, contract "D2 · Bản nháp đặt lịch do SM soạn cho khách"): the service manager in charge of a
// support case prepares a booking request for its customer; only the customer's accept creates the booking. Reads are
// strict on ids, statuses and the quote fingerprint; anything else that is missing reads as null, never as a guess.
// Requests carry only the fields the contract accepts. Address text is shown on screen only, never put in a URL or a log.
import apiClient from './client';
import type { BookingDeviceAttributes } from './catalog-pricing.api';
import type { BookingMode, BookingSlot } from '../utils/booking-session';

export const ASSISTED_DRAFT_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED', 'INVALIDATED'] as const;
export type AssistedDraftStatus = (typeof ASSISTED_DRAFT_STATUSES)[number];
const SLOTS: readonly BookingSlot[] = ['morning', 'afternoon', 'evening'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NOTE_MAX = 500;
/** Limits of the booking request, as on the customer's own booking form. */
export const ASSISTED_CUSTOMER_NOTE_MAX = 1000;
export const ASSISTED_BRAND_MAX = 64;

export interface AssistedDraftAddress {
  id: string;
  label: string | null;
  text: string | null;
  isDefault: boolean;
  areaPaused: boolean;
}

export interface AssistedDraftContext {
  caseId: string;
  workflowVersion: number | null;
  addresses: AssistedDraftAddress[];
  pendingVisitQuotaOk: boolean;
  customerSuspended: boolean;
  visitGroupEnabled: boolean;
  ttlHours: number | null;
}

export interface AssistedQuoteLine {
  serviceId: string;
  serviceName: string;
  pricingMode: string;
  unitPriceVnd: number | null;
  quantity: number;
  variantCode: string | null;
  scope: string | null;
}

export interface AssistedQuote {
  lines: AssistedQuoteLine[];
  computedAt: string | null;
  fingerprint: string;
}

/** Session still valid, open area, pending-visit quota, booking not suspended. Not any technician's free time. */
export interface AssistedAvailability {
  slotValid: boolean;
  areaPaused: boolean;
  pendingVisitQuotaOk: boolean;
  customerSuspended: boolean;
}

/** A date and a session, or "Tới ngay" with neither: the same two arrivals as when customers book themselves. */
export type AssistedSchedule =
  | { mode: 'scheduled'; date: string; slot: BookingSlot }
  | { mode: 'urgent'; date?: undefined; slot?: undefined };

/** The single-device request (`kind: "booking"`) of a draft. */
export type AssistedBookingData = AssistedSchedule & {
  serviceId: string;
  addressId: string;
  quantity?: number;
  selectedVariantCode?: string;
  description?: string;
  /** Read by the technician ("Ghi chú cho thợ"); not the note FixHome writes to the customer. */
  customerNote?: string;
  deviceAttributes?: BookingDeviceAttributes;
  /** Only the customer adds these, while confirming; a service manager's request never carries them. */
  photoUploadIds?: string[];
};

export type AssistedRequest = { kind: 'booking'; data: AssistedBookingData };

export interface AssistedDraftCapabilities {
  canRevise: boolean;
  canWithdraw: boolean;
  canAccept: boolean;
  canDecline: boolean;
}

export interface AssistedDraft {
  id: string;
  caseId: string;
  status: AssistedDraftStatus;
  version: number;
  kind: 'booking' | 'visit_group' | null;
  /** Devices of a visit draft (request.data.items); null when not sent. */
  itemCount: number | null;
  mode: BookingMode;
  /** Both null for "Tới ngay". */
  date: string | null;
  slot: BookingSlot | null;
  /** The stored single-device request, to fill the form again on "Sửa"; null for a visit group or an unreadable one. */
  booking: AssistedBookingData | null;
  quote: AssistedQuote | null;
  contextNote: string | null;
  proposedBy: string | null;
  expiresAt: string | null;
  createdAt: string | null;
  decidedAt: string | null;
  declineNote: string | null;
  invalidatedReason: string | null;
  bookingId: string | null;
  visitGroupId: string | null;
  capabilities: AssistedDraftCapabilities;
}

export interface MyAssistedDraft extends AssistedDraft {
  address: Omit<AssistedDraftAddress, 'isDefault'> | null;
  proposedByName: string | null;
  /** Recomputed when read; null when the server could not price it now. */
  currentQuote: AssistedQuote | null;
  availability: AssistedAvailability | null;
  quoteChanged: boolean;
}

/** The draft as a support chat message carries it: what the card shows, without the address or the request. */
export interface AssistedDraftSummary {
  id: string;
  caseId: string;
  status: AssistedDraftStatus;
  version: number;
  kind: 'booking' | 'visit_group' | null;
  mode: BookingMode;
  /** Both null for "Tới ngay". */
  date: string | null;
  slot: BookingSlot | null;
  quote: AssistedQuote | null;
  contextNote: string | null;
  expiresAt: string | null;
  bookingId: string | null;
  visitGroupId: string | null;
}

export interface AssistedPreview {
  quote: AssistedQuote;
  availability: AssistedAvailability;
}

export interface AssistedReceipt {
  kind: string;
  draftId: string;
  caseId: string;
  status: AssistedDraftStatus | null;
  version: number | null;
  bookingId: string | null;
  visitGroupId: string | null;
  replayed: boolean;
}

/** What the customer, and only the customer, agrees to when confirming a draft. */
export interface AssistedConsent {
  guaranteeConsent?: { policyVersion: string };
  inspectionFeeConsent?: { policyVersion: string };
}

export class AssistedDraftContractError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message: string): never => { throw new AssistedDraftContractError(message); };
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const date = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
const bool = (value: unknown): boolean => value === true;
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
const oneOf = <T extends string>(value: unknown, choices: readonly T[]): T | null =>
  (typeof value === 'string' && (choices as readonly string[]).includes(value) ? value as T : null);

function unwrap(body: unknown, message: string): { data: unknown; meta: unknown } {
  if (!isRecord(body) || body.success !== true || !('data' in body)) invalid(message);
  const record = body as Record<string, unknown>;
  return { data: record.data, meta: record.meta };
}

function normalizeAddress(raw: unknown): AssistedDraftAddress | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return { id, label: str(raw.label), text: str(raw.text), isDefault: bool(raw.isDefault), areaPaused: bool(raw.areaPaused) };
}

export function normalizeQuote(raw: unknown): AssistedQuote | null {
  if (!isRecord(raw) || !Array.isArray(raw.lines) || typeof raw.fingerprint !== 'string' || !FINGERPRINT.test(raw.fingerprint)) return null;
  const lines: AssistedQuoteLine[] = [];
  for (const line of raw.lines) {
    if (!isRecord(line)) return null;
    const serviceId = str(line.serviceId);
    const quantity = count(line.quantity);
    if (!serviceId || !quantity) return null;
    lines.push({
      serviceId, quantity,
      serviceName: str(line.serviceName) ?? 'Dịch vụ',
      pricingMode: str(line.pricingMode) ?? '',
      unitPriceVnd: count(line.unitPriceVnd),
      variantCode: str(line.variantCode),
      scope: str(line.scope),
    });
  }
  return { lines, computedAt: date(raw.computedAt), fingerprint: raw.fingerprint };
}

function normalizeAvailability(raw: unknown): AssistedAvailability | null {
  if (!isRecord(raw)) return null;
  return {
    slotValid: bool(raw.slotValid), areaPaused: bool(raw.areaPaused),
    pendingVisitQuotaOk: bool(raw.pendingVisitQuotaOk), customerSuspended: bool(raw.customerSuspended),
  };
}

/** Only the facts the booking form knows, each with a value it can show; anything else is left out. */
function deviceFacts(raw: unknown): BookingDeviceAttributes | null {
  if (!isRecord(raw)) return null;
  const facts: BookingDeviceAttributes = {};
  const brand = typeof raw.brand === 'string' ? raw.brand.trim().slice(0, ASSISTED_BRAND_MAX) : '';
  if (brand) facts.brand = brand;
  const mounting = oneOf(raw.acMounting, ['wall', 'ceiling', 'floor'] as const);
  if (mounting) facts.acMounting = mounting;
  const horsepower = oneOf(raw.acHorsepower, ['up_to_1_5', '2_to_2_5'] as const);
  if (horsepower) facts.acHorsepower = horsepower;
  const style = oneOf(raw.washerLoadingStyle, ['top', 'front'] as const);
  if (style) facts.washerLoadingStyle = style;
  if (typeof raw.washerCapacityKg === 'number' && raw.washerCapacityKg > 0) facts.washerCapacityKg = raw.washerCapacityKg;
  if (typeof raw.washerHasDryer === 'boolean') facts.washerHasDryer = raw.washerHasDryer;
  return Object.keys(facts).length ? facts : null;
}

function readBooking(raw: unknown): AssistedBookingData | null {
  if (!isRecord(raw) || raw.kind !== 'booking' || !isRecord(raw.data)) return null;
  const data = raw.data;
  const serviceId = str(data.serviceId);
  const addressId = str(data.addressId);
  const day = typeof data.date === 'string' && DAY.test(data.date) ? data.date : null;
  const slot = oneOf(data.slot, SLOTS);
  const schedule: AssistedSchedule | null = data.mode === 'urgent' ? { mode: 'urgent' }
    : day && slot ? { mode: 'scheduled', date: day, slot } : null;
  if (!serviceId || !addressId || !schedule) return null;
  const quantity = count(data.quantity);
  const facts = deviceFacts(data.deviceAttributes);
  return {
    serviceId, addressId, ...schedule,
    ...(quantity ? { quantity } : {}),
    ...(str(data.selectedVariantCode) ? { selectedVariantCode: data.selectedVariantCode as string } : {}),
    ...(typeof data.description === 'string' ? { description: data.description } : {}),
    ...(str(data.customerNote) ? { customerNote: data.customerNote as string } : {}),
    ...(facts ? { deviceAttributes: facts } : {}),
  };
}

/** The draft carried by a chat message or a draft event; null when absent or unreadable, so a thread never breaks. */
export function readAssistedDraftSummary(raw: unknown): AssistedDraftSummary | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const caseId = str(raw.caseId);
  const status = oneOf(raw.status, ASSISTED_DRAFT_STATUSES);
  const version = count(raw.version);
  if (!id || !caseId || !status || version === null) return null;
  const schedule = isRecord(raw.schedule) ? raw.schedule : {};
  return {
    id, caseId, status, version,
    kind: oneOf(raw.kind, ['booking', 'visit_group'] as const),
    mode: schedule.mode === 'urgent' ? 'urgent' : 'scheduled',
    date: typeof schedule.date === 'string' ? schedule.date : null,
    slot: oneOf(schedule.slot, SLOTS),
    quote: normalizeQuote(raw.quote),
    contextNote: str(raw.contextNote),
    expiresAt: date(raw.expiresAt),
    bookingId: str(raw.bookingId),
    visitGroupId: str(raw.visitGroupId),
  };
}

export function normalizeAssistedDraft(raw: unknown): AssistedDraft {
  const message = 'Backend returned an invalid assisted booking draft.';
  if (!isRecord(raw)) return invalid(message);
  const id = str(raw.id);
  const caseId = str(raw.caseId);
  const status = oneOf(raw.status, ASSISTED_DRAFT_STATUSES);
  const version = count(raw.version);
  if (!id || !caseId || !status || version === null) return invalid(message);
  const schedule = isRecord(raw.schedule) ? raw.schedule : {};
  const caps = isRecord(raw.capabilities) ? raw.capabilities : {};
  return {
    id, caseId, status, version,
    kind: oneOf(raw.kind, ['booking', 'visit_group'] as const),
    itemCount: isRecord(raw.request) && isRecord(raw.request.data) && Array.isArray(raw.request.data.items) ? raw.request.data.items.length : null,
    mode: schedule.mode === 'urgent' ? 'urgent' : 'scheduled',
    date: typeof schedule.date === 'string' ? schedule.date : null,
    slot: oneOf(schedule.slot, SLOTS),
    booking: readBooking(raw.request),
    quote: normalizeQuote(raw.quote),
    contextNote: str(raw.contextNote),
    proposedBy: str(raw.proposedBy),
    expiresAt: date(raw.expiresAt),
    createdAt: date(raw.createdAt),
    decidedAt: date(raw.decidedAt),
    declineNote: str(raw.declineNote),
    invalidatedReason: str(raw.invalidatedReason),
    bookingId: str(raw.bookingId),
    visitGroupId: str(raw.visitGroupId),
    capabilities: {
      canRevise: caps.canRevise === true, canWithdraw: caps.canWithdraw === true,
      canAccept: caps.canAccept === true, canDecline: caps.canDecline === true,
    },
  };
}

function normalizeMine(raw: unknown): MyAssistedDraft {
  const base = normalizeAssistedDraft(raw);
  const source = raw as Record<string, unknown>;
  const address = normalizeAddress(source.address);
  return {
    ...base,
    address: address ? { id: address.id, label: address.label, text: address.text, areaPaused: address.areaPaused } : null,
    proposedByName: str(source.proposedByName),
    currentQuote: normalizeQuote(source.currentQuote),
    availability: normalizeAvailability(source.availability),
    quoteChanged: source.quoteChanged === true,
  };
}

function normalizeReceipt(body: unknown): AssistedReceipt {
  const message = 'Backend returned an invalid assisted booking draft receipt.';
  const { data, meta } = unwrap(body, message);
  const receipt = isRecord(data) && isRecord(data.receipt) ? data.receipt : invalid(message);
  const draftId = str(receipt.draftId);
  const caseId = str(receipt.caseId);
  const kind = str(receipt.kind);
  if (!draftId || !caseId || !kind) return invalid(message);
  return {
    kind, draftId, caseId,
    status: oneOf(receipt.status, ASSISTED_DRAFT_STATUSES),
    version: count(receipt.version),
    bookingId: str(receipt.bookingId),
    visitGroupId: str(receipt.visitGroupId),
    replayed: (isRecord(meta) && meta.replayed === true) || (isRecord(data) && data.replayed === true),
  };
}

function assertUuidV4(value: string, label: string): void {
  if (!UUID_V4.test(value)) invalid(`${label} must be a UUID v4.`);
}

function assertFingerprint(value: string): void {
  if (!FINGERPRINT.test(value)) invalid('A quote fingerprint is required.');
}

function assertId(value: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid('An id is required.');
  return value.trim();
}

/** Only the fields the contract accepts, in a fixed shape. The customer's photos go with their confirmation alone. */
function requestBody(request: AssistedRequest, withPhotos = false): AssistedRequest {
  const data = request.data;
  const scheduleOk = data.mode === 'urgent' || (DAY.test(data.date) && SLOTS.includes(data.slot));
  if (!data.serviceId || !data.addressId || !scheduleOk) invalid('Invalid assisted booking request.');
  // "Tới ngay" never carries a day or a session: the server refuses the pair.
  const schedule: AssistedSchedule = data.mode === 'urgent' ? { mode: 'urgent' } : { mode: 'scheduled', date: data.date, slot: data.slot };
  const customerNote = data.customerNote?.trim() ?? '';
  if (customerNote.length > ASSISTED_CUSTOMER_NOTE_MAX) invalid('A customer note has at most 1000 characters.');
  const facts = deviceFacts(data.deviceAttributes);
  return {
    kind: 'booking',
    data: {
      serviceId: data.serviceId, addressId: data.addressId, ...schedule,
      ...(data.quantity && data.quantity > 1 ? { quantity: data.quantity } : {}),
      ...(data.selectedVariantCode ? { selectedVariantCode: data.selectedVariantCode } : {}),
      ...(data.description?.trim() ? { description: data.description.trim() } : {}),
      ...(customerNote ? { customerNote } : {}),
      ...(facts ? { deviceAttributes: facts } : {}),
      ...(withPhotos && data.photoUploadIds?.length ? { photoUploadIds: [...data.photoUploadIds] } : {}),
    },
  };
}

/** Two requests with the same content after trimming: nothing was edited. */
export function sameAssistedRequest(left: AssistedRequest, right: AssistedRequest): boolean {
  const key = (request: AssistedRequest) => {
    const { deviceAttributes, ...rest } = requestBody(request, true).data;
    return JSON.stringify([rest, Object.entries(deviceAttributes ?? {}).sort(([a], [b]) => a.localeCompare(b))]);
  };
  return key(left) === key(right);
}

function readPreview(body: unknown): AssistedPreview {
  const message = 'Backend returned an invalid assisted draft preview.';
  const { data } = unwrap(body, message);
  const quote = isRecord(data) ? normalizeQuote(data.quote) : null;
  const availability = isRecord(data) ? normalizeAvailability(data.availability) : null;
  if (!quote || !availability) return invalid(message);
  return { quote, availability };
}

function noteBody(note: string | undefined): { contextNote?: string } {
  const text = typeof note === 'string' ? note.trim() : '';
  if (text.length > NOTE_MAX) invalid('A note has at most 500 characters.');
  return text ? { contextNote: text } : {};
}

/** What a draft command failed with, read from the error code and status (never the message). */
export type AssistedDraftFailure =
  | { kind: 'quote_changed'; quote: AssistedQuote | null; version: number | null }
  | { kind: 'unavailable' | 'command_reused' | 'version_changed' | 'not_owner' | 'forbidden' | 'rate_limited' | 'not_found' | 'invalid' | 'area_paused' | 'busy' | 'conflict' | 'retryable' };

export function assistedDraftFailure(failure: unknown): AssistedDraftFailure {
  const response = isRecord(failure) && isRecord(failure.response) ? failure.response : null;
  const status = response && typeof response.status === 'number' ? response.status : undefined;
  const data = response && isRecord(response.data) ? response.data : {};
  const error = isRecord(data.error) ? data.error : {};
  const code = typeof error.code === 'string' ? error.code : '';
  if (code === 'ASSISTED_DRAFT_QUOTE_CHANGED') {
    const details = isRecord(error.details) ? error.details : {};
    return { kind: 'quote_changed', quote: normalizeQuote(details.quote), version: count(details.version) };
  }
  if (code === 'SUPPORT_ACTION_UNAVAILABLE') return { kind: 'unavailable' };
  if (code === 'SUPPORT_COMMAND_REUSED') return { kind: 'command_reused' };
  if (code === 'SUPPORT_CASE_VERSION_CHANGED') return { kind: 'version_changed' };
  if (code === 'SUPPORT_CASE_NOT_OWNER') return { kind: 'not_owner' };
  if (code === 'SERVICE_AREA_PAUSED') return { kind: 'area_paused' };
  if (status === 429) return { kind: 'rate_limited' };
  if (status === 401 || status === 403) return { kind: 'forbidden' };
  if (status === 404) return { kind: 'not_found' };
  if (status === 400 || status === 422) return { kind: 'invalid' };
  if (status === 503) return { kind: 'busy' };
  if (status === 409) return { kind: 'conflict' };
  return { kind: 'retryable' };
}

export const assistedBookingDraftsApi = {
  // ------------------------------------------------------------- service manager (booking:draft_assist)
  async context(caseId: string): Promise<AssistedDraftContext> {
    const response = await apiClient.get<unknown>('/assisted-booking-drafts/context', { params: { caseId: assertId(caseId) } });
    const { data } = unwrap(response.data, 'Backend returned an invalid assisted draft context.');
    if (!isRecord(data) || !Array.isArray(data.addresses)) return invalid('Backend returned an invalid assisted draft context.');
    return {
      caseId: str(data.caseId) ?? caseId,
      workflowVersion: count(data.workflowVersion),
      addresses: data.addresses.map(normalizeAddress).filter((row): row is AssistedDraftAddress => row !== null),
      pendingVisitQuotaOk: bool(data.pendingVisitQuotaOk),
      customerSuspended: bool(data.customerSuspended),
      visitGroupEnabled: bool(data.visitGroupEnabled),
      ttlHours: count(data.ttlHours),
    };
  },

  /** The case's 20 newest drafts. */
  async listForCase(caseId: string): Promise<AssistedDraft[]> {
    const response = await apiClient.get<unknown>('/assisted-booking-drafts', { params: { caseId: assertId(caseId) } });
    const { data } = unwrap(response.data, 'Backend returned an invalid assisted draft list.');
    if (!Array.isArray(data)) return invalid('Backend returned an invalid assisted draft list.');
    return data.map(normalizeAssistedDraft);
  },

  /** Writes nothing: the quote and the checks a send would run now. */
  async preview(caseId: string, request: AssistedRequest): Promise<AssistedPreview> {
    const response = await apiClient.post<unknown>('/assisted-booking-drafts/preview', { caseId: assertId(caseId), request: requestBody(request) });
    return readPreview(response.data);
  },

  async propose(payload: { caseId: string; commandId: string; request: AssistedRequest; contextNote?: string; expectedQuoteFingerprint: string }): Promise<AssistedReceipt> {
    assertUuidV4(payload.commandId, 'commandId');
    assertFingerprint(payload.expectedQuoteFingerprint);
    const response = await apiClient.post<unknown>('/assisted-booking-drafts', {
      caseId: assertId(payload.caseId), commandId: payload.commandId, request: requestBody(payload.request),
      ...noteBody(payload.contextNote), expectedQuoteFingerprint: payload.expectedQuoteFingerprint,
    });
    return normalizeReceipt(response.data);
  },

  async revise(draftId: string, payload: { commandId: string; expectedVersion: number; request: AssistedRequest; contextNote?: string; expectedQuoteFingerprint: string }): Promise<AssistedReceipt> {
    assertUuidV4(payload.commandId, 'commandId');
    assertFingerprint(payload.expectedQuoteFingerprint);
    if (!Number.isSafeInteger(payload.expectedVersion) || payload.expectedVersion < 1) invalid('expectedVersion is required.');
    const response = await apiClient.patch<unknown>(`/assisted-booking-drafts/${encodeURIComponent(assertId(draftId))}`, {
      commandId: payload.commandId, expectedVersion: payload.expectedVersion, request: requestBody(payload.request),
      ...noteBody(payload.contextNote), expectedQuoteFingerprint: payload.expectedQuoteFingerprint,
    });
    return normalizeReceipt(response.data);
  },

  async withdraw(draftId: string, commandId: string): Promise<AssistedReceipt> {
    assertUuidV4(commandId, 'commandId');
    const response = await apiClient.post<unknown>(`/assisted-booking-drafts/${encodeURIComponent(assertId(draftId))}/withdraw`, { commandId });
    return normalizeReceipt(response.data);
  },

  // ------------------------------------------------------------- customer
  /** My drafts of one support case, newest first. */
  async listMine(caseId: string, limit = 5): Promise<AssistedDraft[]> {
    const response = await apiClient.get<unknown>('/assisted-booking-drafts/mine', { params: { caseId: assertId(caseId), page: 1, limit } });
    const { data } = unwrap(response.data, 'Backend returned an invalid assisted draft list.');
    if (!Array.isArray(data)) return invalid('Backend returned an invalid assisted draft list.');
    return data.map(normalizeAssistedDraft);
  },

  async getMine(draftId: string): Promise<MyAssistedDraft> {
    const response = await apiClient.get<unknown>(`/assisted-booking-drafts/mine/${encodeURIComponent(assertId(draftId))}`);
    const { data } = unwrap(response.data, 'Backend returned an invalid assisted draft.');
    return normalizeMine(data);
  },

  /** The price and the checks of the draft with the customer's changes; writes nothing. */
  async previewMine(draftId: string, request: AssistedRequest): Promise<AssistedPreview> {
    const response = await apiClient.post<unknown>(`/assisted-booking-drafts/mine/${encodeURIComponent(assertId(draftId))}/preview`, { request: requestBody(request) });
    return readPreview(response.data);
  },

  /**
   * `request` only when the customer changed something: without it the draft is confirmed as FixHome wrote it.
   * The two consents sit beside it, never inside, and only one is sent: with the guarantee no inspection fee applies.
   */
  async accept(draftId: string, payload: { operationKey: string; expectedVersion: number; quoteFingerprint: string; request?: AssistedRequest } & AssistedConsent): Promise<AssistedReceipt> {
    assertUuidV4(payload.operationKey, 'operationKey');
    assertFingerprint(payload.quoteFingerprint);
    const response = await apiClient.post<unknown>(`/assisted-booking-drafts/mine/${encodeURIComponent(assertId(draftId))}/accept`, {
      operationKey: payload.operationKey, expectedVersion: payload.expectedVersion, quoteFingerprint: payload.quoteFingerprint,
      ...(payload.request ? { request: requestBody(payload.request, true) } : {}),
      ...(payload.guaranteeConsent ? { guaranteeConsent: payload.guaranteeConsent }
        : payload.inspectionFeeConsent ? { inspectionFeeConsent: payload.inspectionFeeConsent } : {}),
    });
    return normalizeReceipt(response.data);
  },

  async decline(draftId: string, payload: { operationKey: string; expectedVersion: number; note?: string }): Promise<AssistedReceipt> {
    assertUuidV4(payload.operationKey, 'operationKey');
    const note = typeof payload.note === 'string' ? payload.note.trim() : '';
    if (note.length > NOTE_MAX) invalid('A note has at most 500 characters.');
    const response = await apiClient.post<unknown>(`/assisted-booking-drafts/mine/${encodeURIComponent(assertId(draftId))}/decline`, {
      operationKey: payload.operationKey, expectedVersion: payload.expectedVersion, ...(note ? { note } : {}),
    });
    return normalizeReceipt(response.data);
  },
};
