import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';
import type { SkillEvidenceDetails } from './admin-skill-verifications.api';

// Duyệt danh tính → hẹn lên trụ sở → duyệt hồ sơ (PO 09/11/2026). Hợp đồng bám theo backend `technician-office-visits`.

export type ReviewStage =
  | 'identity_review'
  | 'visit_required'
  | 'visit_scheduled'
  | 'visit_blocked'
  | 'profile_review'
  | 'approved'
  | 'identity_rejected'
  | 'profile_rejected';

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
  }[];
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
}

type ReviewMutationOptions = {
  scope?: StaffKycRequestScope;
};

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

  async listReviews(): Promise<ProfileReviewRow[]> {
    return unwrap((await apiClient.get<Wrapped<ProfileReviewRow[]>>('/admin/technician-profile-reviews')).data);
  },
  async getReview(technicianId: string, scope?: StaffKycRequestScope): Promise<ProfileReviewDetail> {
    return unwrap((await apiClient.get<Wrapped<ProfileReviewDetail>>(
      `/admin/technician-profile-reviews/${technicianId}`,
      scope ? staffKycRequestConfig(scope) : undefined,
    )).data);
  },
  async approveReview(technicianId: string, skills: SkillDecision[], options: ReviewMutationOptions = {}): Promise<void> {
    const path = `/admin/technician-profile-reviews/${technicianId}/approve`;
    if (options.scope) await apiClient.patch(path, { skills }, staffKycRequestConfig(options.scope));
    else await apiClient.patch(path, { skills });
  },
  async reopenReview(technicianId: string, options: ReviewMutationOptions = {}): Promise<void> {
    const path = `/admin/technician-profile-reviews/${technicianId}/reopen`;
    if (options.scope) await apiClient.patch(path, undefined, staffKycRequestConfig(options.scope));
    else await apiClient.patch(path);
  },
  async rejectReview(technicianId: string, reason: string, options: ReviewMutationOptions = {}): Promise<void> {
    const path = `/admin/technician-profile-reviews/${technicianId}/reject`;
    if (options.scope) await apiClient.patch(path, { reason }, staffKycRequestConfig(options.scope));
    else await apiClient.patch(path, { reason });
  },
};
