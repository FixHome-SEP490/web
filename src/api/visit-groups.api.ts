// src/api/visit-groups.api.ts
// Up to five devices in one visit (PO 21/10/2026): one technician with every
// skill takes them all and the customer pays once for the devices repaired.
import type { BookingMode, BookingSlot, SessionOption } from '../utils/booking-session';
import type { BookingDeviceAttributes } from './catalog-pricing.api';
import type { BookingItem, CandidateEmptyReason, CandidateSearchResult, TechnicianCandidate } from './bookings.api';
import { CANDIDATES_TIMEOUT_MS, normalizeBooking, readCandidateSearch } from './bookings.api';
import { readPage, type PageResult } from './paging';
import apiClient from './client';

/** The most devices one visit takes; the form locks "Thêm thiết bị" at this count. */
export const VISIT_DEVICE_LIMIT = 5;

export interface VisitDeviceInput {
  serviceId: string;
  deviceLabel?: string;
  description?: string;
  deviceAttributes?: BookingDeviceAttributes;
  selectedVariantCode?: string;
  photoUploadIds?: string[];
}

export interface CreateVisitDto {
  addressId: string;
  mode: BookingMode;
  date?: string;
  slot?: BookingSlot;
  customerNote?: string;
  urgency?: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
  idempotencyKey: string;
  /** The assistant conversation that suggested the visit; its summary goes with the first device. */
  aiSessionId?: string;
  /** One consent for the whole visit; required when the fee is on and a device needs inspection. */
  inspectionFeeConsent?: { policyVersion: string };
  /** Optional guarantee, one for the whole visit. */
  guaranteeConsent?: { policyVersion: string };
  items: VisitDeviceInput[];
}

export interface VisitGroupConsultationDto {
  message: string;
  devices?: string[];
}

export interface VisitItem {
  id: string;
  sequence: number;
  serviceId: string;
  deviceLabel: string | null;
  booking: BookingItem | null;
}

export interface Visit {
  id: string;
  status: 'submitted' | 'cancelled';
  bookingMode: BookingMode;
  slot: BookingSlot | null;
  preferredStartAt: string;
  preferredEndAt: string;
  leadBookingId: string | null;
  items: VisitItem[];
  /** The optional guarantee of the visit; read with readGuarantee. */
  guarantee?: unknown;
}

/** A server-paged parent row for the customer or assigned technician lists. */
export interface VisitGroupPageItem {
  id: string;
  createdAt: string;
  bookingMode: BookingMode;
  slot: BookingSlot | null;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  status: VisitGroupReadStatus;
  items: VisitGroupPageDevice[];
}

/** A VisitGroup page row returned only by the authenticated technician assigned-page endpoint. */
export interface VisitGroupAssignedPageItem extends VisitGroupPageItem {
  /** Present only for the technician's active assignment; null means no authorized address was returned. */
  assignedAddressSummary?: string | null;
}

export interface VisitGroupPageDevice {
  itemId: string;
  sequence: number;
  bookingId: string;
  serviceId: string;
  deviceLabel: string | null;
  outcome: 'succeeded' | 'failed' | 'quote_declined' | null;
  bookingStatus: string;
  serviceName: string | null;
  orderId: string | null;
  orderCode: string | null;
  orderStatus: string | null;
  /** First valid check-in of the technician holding this order; null before arrival (bug 17). */
  arrivedAt?: string | null;
}

export type VisitGroupReadStatus =
  | 'submitted'
  | 'matching'
  | 'no_technician'
  | 'accepted'
  | 'en_route'
  | 'under_repair'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'quote_declined'
  | 'mixed';

export type VisitGroupTechnicianTab =
  | 'all'
  | 'in_progress'
  | 'accepted'
  | 'en_route'
  | 'under_repair'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'quote_declined'
  | 'mixed';

export interface VisitGroupsCustomerPageFilter {
  status?: VisitGroupReadStatus;
  q?: string;
}

export interface VisitGroupsAssignedPageFilter {
  tab?: VisitGroupTechnicianTab;
}

function pageParams(page: number, pageSize: number) {
  return { page, pageSize };
}

function customerPageParams(page: number, pageSize: number, filter: VisitGroupsCustomerPageFilter = {}) {
  const q = filter.q?.trim();
  return {
    ...pageParams(page, pageSize),
    ...(filter.status ? { status: filter.status } : {}),
    ...(q ? { q } : {}),
  };
}

function assignedPageParams(page: number, pageSize: number, filter: VisitGroupsAssignedPageFilter = {}) {
  return { ...pageParams(page, pageSize), ...(filter.tab ? { tab: filter.tab } : {}) };
}

export type VisitDeviceState = 'succeeded' | 'failed' | 'quote_declined' | 'cancelled' | 'interrupted' | 'open';

export interface VisitCheckout {
  visitGroupId: string;
  devices: Array<{
    sequence: number;
    deviceLabel: string | null;
    bookingId: string;
    serviceName: string | null;
    serviceOrderId: string | null;
    orderCode: string | null;
    state: VisitDeviceState;
    invoiceId: string | null;
    amount: number;
    paid: boolean;
    /** What the amount is: a repair invoice, the visit's one inspection fee, or nothing. */
    charge?: 'repair' | 'inspection' | 'none';
    financialFollowupRequired?: boolean;
    /** A stopped or failed device already booked again: no second rebook is offered. */
    rebooked?: boolean;
    /** The new visit (several devices booked together) or the single new booking. */
    rebookedTo?: { bookingId: string; visitGroupId: string | null };
  }>;
  total: number;
  waiting: number;
  ready: boolean;
  paid: boolean;
  pendingCash: { id: string; amount: number; declaredAt: string } | null;
  financialFollowupRequired?: boolean;
  /** The visit's one inspection fee; `total` already includes it when due. Read with readVisitInspectionFee. */
  inspectionFee?: unknown;
  /** Guarantee applied to the visit's bill and what is still to pay; read with invoiceGuaranteeLines. */
  guaranteeAppliedVnd?: unknown;
  amountDueVnd?: unknown;
}

const URGENCY = { LOW: 'low', NORMAL: 'medium', HIGH: 'high', EMERGENCY: 'critical' } as const;

function normalizeVisit(raw: Visit): Visit {
  return {
    ...raw,
    items: (raw.items ?? []).map((item) => ({
      ...item,
      booking: item.booking ? normalizeBooking(item.booking) : null,
    })),
  };
}

export const visitGroupsApi = {
  /** Whether several devices may be booked now, and the limit. */
  async contact(): Promise<{ enabled: boolean; deviceLimit: number; hotline: string | null }> {
    const res = await apiClient.get<{ data: { enabled?: boolean; deviceLimit?: number; hotline?: string | null } }>('/visit-groups/contact');
    const hotline = typeof res.data.data?.hotline === 'string' ? res.data.data.hotline.trim() : '';
    return {
      enabled: res.data.data?.enabled === true,
      deviceLimit: Number.isInteger(res.data.data?.deviceLimit) && Number(res.data.data?.deviceLimit) >= 1
        && Number(res.data.data?.deviceLimit) <= VISIT_DEVICE_LIMIT ? Number(res.data.data?.deviceLimit) : 3,
      hotline: hotline || null,
    };
  },

  async consultation(dto: VisitGroupConsultationDto): Promise<void> {
    await apiClient.post('/visit-groups/consultation', dto);
  },

  async create(dto: CreateVisitDto): Promise<Visit> {
    const res = await apiClient.post<{ data: Visit }>('/visit-groups', { ...dto, ...(dto.urgency ? { urgency: URGENCY[dto.urgency] } : {}) });
    return normalizeVisit(res.data.data);
  },

  async get(id: string): Promise<Visit> {
    const res = await apiClient.get<{ data: Visit }>(`/visit-groups/${id}`);
    return normalizeVisit(res.data.data);
  },

  /** Customer-owned visits. Filtering, search and totals stay on the server. */
  async minePage(page: number, pageSize: number, filter: VisitGroupsCustomerPageFilter = {}): Promise<PageResult<VisitGroupPageItem>> {
    const res = await apiClient.get<unknown>('/visit-groups/my-page', { params: customerPageParams(page, pageSize, filter) });
    return readPage(res.data, { page, pageSize });
  },

  /** Visits assigned to the signed-in technician; the response contains only authorized orders. */
  async assignedPage(page: number, pageSize: number, filter: VisitGroupsAssignedPageFilter = {}): Promise<PageResult<VisitGroupAssignedPageItem>> {
    const res = await apiClient.get<unknown>('/visit-groups/assigned-page', { params: assignedPageParams(page, pageSize, filter) });
    return readPage(res.data, { page, pageSize });
  },

  async candidates(id: string): Promise<TechnicianCandidate[]> {
    const res = await apiClient.get<{ data: TechnicianCandidate[] }>(`/visit-groups/${id}/technician-candidates`, { timeout: CANDIDATES_TIMEOUT_MS });
    return res.data.data.map((candidate) => {
      if (!candidate.userId?.trim()) throw new Error('Candidate missing technician User ID');
      return { ...candidate, id: candidate.userId.trim() };
    });
  },

  /** The same list with the reason it is empty, read like a single booking's (bug 41). */
  async candidatesWithDiagnostics(id: string): Promise<CandidateSearchResult> {
    const res = await apiClient.get<{ data: TechnicianCandidate[]; meta?: { emptyReason?: CandidateEmptyReason | null } }>(
      `/visit-groups/${id}/technician-candidates?diagnostics=1`,
      { timeout: CANDIDATES_TIMEOUT_MS },
    );
    return readCandidateSearch(res.data);
  },

  async shortlist(id: string, technicianIds: string[]): Promise<void> {
    await apiClient.post(`/visit-groups/${id}/shortlist`, { technicianIds });
  },

  async extendMatching(id: string): Promise<void> {
    await apiClient.post(`/visit-groups/${id}/matching/extend`);
  },

  async reschedule(id: string, dto: { date: string; slot: BookingSlot }): Promise<Visit> {
    const res = await apiClient.post<{ data: Visit }>(`/visit-groups/${id}/reschedule`, { mode: 'scheduled', ...dto });
    return normalizeVisit(res.data.data);
  },

  /** Sessions the technician holding the visit is free for (through its lead booking). */
  async availableSessions(leadBookingId: string): Promise<SessionOption[]> {
    const res = await apiClient.get<{ data: { sessions?: SessionOption[] } }>(`/bookings/${leadBookingId}/available-slots`, { params: { days: 14 } });
    return res.data.data?.sessions ?? [];
  },

  /** Customer only. L02: `previewToken` from the visit cancel preview; a changed preview is refused with 409 CANCEL_PREVIEW_STALE. */
  async cancel(id: string, reason: string, previewToken?: string): Promise<Visit> {
    const res = await apiClient.post<{ data: Visit }>(`/visit-groups/${id}/cancel`, previewToken ? { reason, previewToken } : { reason });
    return normalizeVisit(res.data.data);
  },

  async withdraw(id: string, reason: string): Promise<void> {
    await apiClient.post(`/visit-groups/${id}/withdraw`, { reason });
  },

  async checkout(id: string): Promise<VisitCheckout> {
    const res = await apiClient.get<{ data: VisitCheckout }>(`/visit-groups/${id}/checkout`);
    return res.data.data;
  },

  async payWithWallet(id: string): Promise<{ amount: number; balance: number }> {
    const res = await apiClient.post<{ data: { amount: number; balance: number } }>(`/visit-groups/${id}/checkout/wallet`);
    return res.data.data;
  },

  async vnpayUrl(id: string): Promise<string> {
    const res = await apiClient.post<{ data: { paymentUrl?: string } }>(`/visit-groups/${id}/checkout/vnpay`);
    const url = res.data.data?.paymentUrl;
    if (!url) throw new Error('Backend did not return a VNPay URL');
    return url;
  },

  async declareCash(id: string, declaredAmount: number): Promise<void> {
    await apiClient.post(`/visit-groups/${id}/checkout/cash/declare`, { declaredAmount });
  },

  async confirmCash(id: string, agreed: boolean, disputeReason?: string): Promise<void> {
    await apiClient.post(`/visit-groups/${id}/checkout/cash/confirm`, agreed ? { agreed } : { agreed, disputeReason });
  },
};

/** Why an approved device of a visit could not be made to work; the technician taps one. */
export const REPAIR_FAILURE_REASONS = [
  { code: 'no_part', label: 'Không có linh kiện thay thế phù hợp' },
  { code: 'beyond_repair', label: 'Máy hỏng nặng, không sửa được' },
  { code: 'needs_workshop', label: 'Cần mang về xưởng để sửa' },
  { code: 'other', label: 'Lý do khác' },
] as const;
export type RepairFailureReason = (typeof REPAIR_FAILURE_REASONS)[number]['code'];

/**
 * "Không sửa được": the device ends at 0 đồng, no points are taken, the
 * customer is told and the managers get a case.
 */
export async function reportRepairFailed(orderId: string, body: { reason: RepairFailureReason; note?: string }): Promise<void> {
  await apiClient.post(`/service-orders/${orderId}/repair-failed`, body);
}
