import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';
import type { SkillEvidenceDetails } from './admin-skill-verifications.api';

// Duyệt danh tính → chọn xác minh trực tuyến hoặc hẹn lên trụ sở → duyệt hồ sơ (PO 09/11/2026). Hợp đồng bám theo backend `technician-office-visits`.

export type ReviewStage =
  | 'identity_review'
  | 'visit_required'
  | 'visit_scheduled'
  | 'visit_blocked'
  | 'profile_review'
  | 'approved'
  | 'identity_rejected'
  | 'profile_rejected';

/** V6: whole-queue counts; a stage left out of `stages` is 0. */
export type ProfileReviewSummary =
  | { state: 'ok'; total: number; stages: Partial<Record<ReviewStage, number>> }
  | { state: 'unavailable' };

/** How the current review attempt is verified: online, or after a meeting at the office. Unknown/absent keeps the legacy visit workflow. */
export type ReviewMode = 'online' | 'in_person';

export type OfficeVisitStatus = 'scheduled' | 'attended' | 'missed' | 'cancelled';

export interface VisitOffice {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  isActive: boolean;
  /** 1 = thứ hai … 7 = chủ nhật. */
  visitDays: number[];
  openTime: string;
  closeTime: string;
  lunchStart: string | null;
  lunchEnd: string | null;
  slotMinutes: number;
  slotCapacity: number;
}

export type VisitOfficeInput = Omit<VisitOffice, 'id'>;

export interface OfficeVisitRow {
  id: string;
  officeId: string;
  officeName: string;
  officeAddress: string;
  scheduledAt: string;
  status: OfficeVisitStatus;
  technicianId: string;
  technicianName: string;
  technicianPhone: string | null;
  note: string | null;
}

export interface ProfileReviewRow {
  technicianId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  identityVerifiedAt: string | null;
  stage: ReviewStage | null;
  visit: { id: string; status: OfficeVisitStatus; scheduledAt: string; officeName: string } | null;
  missedVisits: number;
  /** Absent against a backend that predates review modes; `null` means the mode is not chosen yet. */
  reviewMode?: ReviewMode | null;
}

export interface ProfileReviewSkill {
  id: string;
  serviceName: string;
  categoryId: string;
  categoryName: string;
  declaredLevel: string | null;
  level: string;
  verificationStatus: string;
  /** Only active skills belong to the current application and can be decided. */
  isActive?: boolean;
  /** Opaque version of this skill's evidence; send it back so a stale screen cannot overwrite a newer decision. */
  reviewVersion?: string | null;
}

/** One paper the technician sent, once per stored file, with the skills it covers. */
export interface ProfileReviewEvidence extends SkillEvidenceDetails {
  verificationId: string;
  documentId: string;
  fileName: string;
  mimeType: string;
  skillIds: string[];
}

export interface ProfileReviewDetail {
  technicianId: string;
  stage: ReviewStage | null;
  technician: { fullName: string; email: string; phoneNumber: string | null; citizenIdNumber: string | null };
  profile: {
    yearsExperience: number;
    bio: string | null;
    fullAddress: string | null;
    serviceRadiusKm: number;
    serviceAreas: { provinceCode: string; districtCode: string }[];
    rejectionReason: string | null;
  };
  skills: ProfileReviewSkill[];
  evidence: ProfileReviewEvidence[];
  verificationId: string | null;
  faceMatchScore: number | null;
  documents: { id: string; documentType: string; fileName: string }[];
  visits: {
    id: string;
    status: OfficeVisitStatus;
    scheduledAt: string;
    officeName: string;
    note: string | null;
    /** `false` = an appointment of an earlier attempt (history only). Absent against an older backend: treated as current. */
    isCurrentAttempt?: boolean;
  }[];
  /** Absent against a backend that predates review modes; `null` means the mode is not chosen yet. */
  reviewMode?: ReviewMode | null;
  /** Opaque token of the current review attempt; every decision sends it so a stale drawer is visible as a 409. */
  reviewToken?: string | null;
  /**
   * Release gate for the online workflow: only `true` lets a staff Service Manager start an online review.
   * Absent/false keeps the visit-only workflow so an incompatible applicant client cannot be stranded.
   */
  onlineReviewEnabled?: boolean;
  /** The declared years of experience are impossible next to the technician's current age. */
  experienceExceedsAge?: boolean;
  /** Stable backend codes of the profile requirements still missing before a final approval. */
  missingRequirements?: string[] | null;
}

export interface SkillDecision {
  skillId: string;
  level: string;
  approved: boolean;
  /** Why the skill is not confirmed (needed when `approved` is false); the technician reads it. */
  reason?: string;
  /** Version of the skill evidence this decision was based on, when the backend sends one. */
  expectedSkillReviewVersion?: string;
}

export interface ReviewModeInput {
  mode: ReviewMode;
  /** Internal only: why the profile needs a meeting at the office. Never shown to the technician. */
  reason?: string;
  expectedReviewToken: string;
}

export interface ReviewModeResult {
  technicianId: string;
  reviewMode: ReviewMode;
  stage: ReviewStage | null;
  reviewToken: string;
}

type ReviewMutationOptions = {
  /** Opaque token of the review attempt the caller saw; the backend rejects a stale one with 409. */
  expectedReviewToken?: string | null;
  scope?: StaffKycRequestScope;
};

export interface ProfileReviewPageQuery {
  page: number;
  limit: number;
  stage?: ReviewStage;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  /** F09: true = an office visit (scheduled or attended) of the current review; false = none. */
  hasVisit?: boolean;
}

export type ProfileReviewListResult =
  | { paged: true; rows: ProfileReviewRow[]; total: number; page: number; limit: number; totalPages: number; complete: boolean }
  | { paged: false; rows: ProfileReviewRow[] };

const countOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

/** F09: `{ data, meta }` is a server page; a bare array (or `{ data: [...] }` without meta) is the old list. */
export function readProfileReviewList(body: unknown, requested: { page: number; limit: number }): ProfileReviewListResult {
  if (Array.isArray(body)) return { paged: false, rows: body as ProfileReviewRow[] };
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const inner = record.data;
  if (Array.isArray(inner) && record.meta && typeof record.meta === 'object') {
    const meta = record.meta as Record<string, unknown>;
    const rows = inner as ProfileReviewRow[];
    const limit = countOf(meta.limit) || requested.limit;
    const page = countOf(meta.page) || requested.page;
    const total = countOf(meta.total) ?? (page - 1) * limit + rows.length;
    const totalPages = countOf(meta.totalPages) || Math.max(1, Math.ceil(total / limit));
    return { paged: true, rows, total, page, limit, totalPages, complete: meta.complete !== false };
  }
  if (Array.isArray(inner)) return { paged: false, rows: inner as ProfileReviewRow[] };
  if (inner && typeof inner === 'object') return readProfileReviewList(inner, requested);
  return { paged: false, rows: [] };
}

type Wrapped<T> = { data: T } | T;
const unwrap = <T>(body: Wrapped<T>): T => ((body as { data?: T })?.data !== undefined ? (body as { data: T }).data : (body as T));

export const adminOfficeVisitsApi = {
  async listOffices(): Promise<VisitOffice[]> {
    return unwrap((await apiClient.get<Wrapped<VisitOffice[]>>('/admin/visit-offices')).data);
  },
  async createOffice(input: Partial<VisitOfficeInput>): Promise<VisitOffice> {
    return unwrap((await apiClient.post<Wrapped<VisitOffice>>('/admin/visit-offices', input)).data);
  },
  async updateOffice(id: string, input: Partial<VisitOfficeInput>): Promise<VisitOffice> {
    return unwrap((await apiClient.patch<Wrapped<VisitOffice>>(`/admin/visit-offices/${id}`, input)).data);
  },

  async listVisits(params: { status?: OfficeVisitStatus; officeId?: string; date?: string } = {}): Promise<OfficeVisitRow[]> {
    return unwrap((await apiClient.get<Wrapped<OfficeVisitRow[]>>('/admin/technician-office-visits', { params })).data);
  },
  async markAttended(id: string, note?: string): Promise<void> {
    await apiClient.patch(`/admin/technician-office-visits/${id}/attended`, { note });
  },
  async markMissed(id: string, note?: string): Promise<{ missedVisits: number; blocked: boolean }> {
    return unwrap((await apiClient.patch<Wrapped<{ missedVisits: number; blocked: boolean }>>(`/admin/technician-office-visits/${id}/missed`, { note })).data);
  },
  async resetMissed(technicianId: string): Promise<void> {
    await apiClient.post(`/admin/technician-office-visits/technicians/${technicianId}/reset`);
  },

  /** Without a stage: the first 200 of the queue. V6: with a stage, the server pages the whole queue for that stage (≤200). */
  async listReviews(query: { stage?: ReviewStage } = {}): Promise<ProfileReviewRow[]> {
    const config = query.stage ? { params: { stage: query.stage } } : undefined;
    return unwrap((await apiClient.get<Wrapped<ProfileReviewRow[]>>('/admin/technician-profile-reviews', config)).data);
  },
  /**
   * F09: one page of the whole queue, filtered by the server (stage, search, identity_verified_at range).
   * A server without paging still answers the old array: it is returned as `{ paged: false, rows }`.
   */
  async listReviewsPage(query: ProfileReviewPageQuery): Promise<ProfileReviewListResult> {
    const params: Record<string, string | number> = { page: query.page, limit: query.limit };
    if (query.stage) params.stage = query.stage;
    const search = query.search?.trim();
    if (search) params.search = search;
    if (query.dateFrom) params.dateFrom = query.dateFrom;
    if (query.dateTo) params.dateTo = query.dateTo;
    if (query.hasVisit !== undefined) params.hasVisit = query.hasVisit ? 'true' : 'false';
    return readProfileReviewList((await apiClient.get<unknown>('/admin/technician-profile-reviews', { params })).data, query);
  },
  /** V6: counts over the whole queue, by the same stage as each row. `unavailable` (too large to count) is never 0. */
  async reviewSummary(): Promise<ProfileReviewSummary> {
    const raw = unwrap((await apiClient.get<Wrapped<unknown>>('/admin/technician-profile-reviews/summary')).data) as Record<string, unknown> | null;
    if (!raw || raw.state !== 'ok') return { state: 'unavailable' };
    const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);
    const total = count(raw.total);
    if (total === null) return { state: 'unavailable' };
    const stages: Partial<Record<ReviewStage, number>> = {};
    if (raw.stages && typeof raw.stages === 'object') {
      for (const [key, value] of Object.entries(raw.stages as Record<string, unknown>)) {
        const n = count(value);
        if (n === null) return { state: 'unavailable' };
        stages[key as ReviewStage] = n;
      }
    }
    return { state: 'ok', total, stages };
  },
  async getReview(technicianId: string, scope?: StaffKycRequestScope): Promise<ProfileReviewDetail> {
    return unwrap((await apiClient.get<Wrapped<ProfileReviewDetail>>(
      `/admin/technician-profile-reviews/${technicianId}`,
      scope ? staffKycRequestConfig(scope) : undefined,
    )).data);
  },
  async approveReview(technicianId: string, skills: SkillDecision[], options: ReviewMutationOptions = {}): Promise<void> {
    const body: { skills: SkillDecision[]; expectedReviewToken?: string } = { skills };
    if (options.expectedReviewToken) body.expectedReviewToken = options.expectedReviewToken;
    await apiClient.patch(
      `/admin/technician-profile-reviews/${technicianId}/approve`,
      body,
      options.scope ? staffKycRequestConfig(options.scope) : undefined,
    );
  },
  async reopenReview(technicianId: string, options: ReviewMutationOptions = {}): Promise<void> {
    const body: { expectedReviewToken?: string } = {};
    if (options.expectedReviewToken) body.expectedReviewToken = options.expectedReviewToken;
    await apiClient.patch(
      `/admin/technician-profile-reviews/${technicianId}/reopen`,
      body,
      options.scope ? staffKycRequestConfig(options.scope) : undefined,
    );
  },
  async rejectReview(technicianId: string, reason: string, options: ReviewMutationOptions = {}): Promise<void> {
    const body: { reason: string; expectedReviewToken?: string } = { reason };
    if (options.expectedReviewToken) body.expectedReviewToken = options.expectedReviewToken;
    await apiClient.patch(
      `/admin/technician-profile-reviews/${technicianId}/reject`,
      body,
      options.scope ? staffKycRequestConfig(options.scope) : undefined,
    );
  },
  async setReviewMode(technicianId: string, input: ReviewModeInput, scope?: StaffKycRequestScope): Promise<ReviewModeResult> {
    return unwrap((await apiClient.patch<Wrapped<ReviewModeResult>>(
      `/admin/technician-profile-reviews/${technicianId}/review-mode`,
      input,
      scope ? staffKycRequestConfig(scope) : undefined,
    )).data);
  },
};
