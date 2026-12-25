import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';
import type { PaginationMeta } from '../types';

export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
type BackendVerificationStatus = 'pending' | 'approved' | 'verified' | 'rejected';

export interface VerificationDocument {
  id?: string;
  documentType: string;
  fileUrl: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export type SupplementalDocumentCategory = 'identity_support' | 'certificate' | 'experience' | 'meeting_record' | 'other';
export type SupplementalDocumentMimeType = 'image/jpeg' | 'image/png' | 'application/pdf';

/** Staff-only evidence appended to the technician's existing verification dossier. */
export interface StaffSupplementalDocumentDto {
  id: string;
  verificationId: string;
  source: 'SM_SUPPLEMENT';
  category: SupplementalDocumentCategory;
  fileName: string;
  fileSize: number;
  mimeType: SupplementalDocumentMimeType;
  createdAt: string;
  uploaderDisplayName: string;
  internalNote?: string;
}

export interface StaffSupplementalDocumentPage {
  data: StaffSupplementalDocumentDto[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface UploadStaffSupplementalDocumentInput {
  file: File;
  category: SupplementalDocumentCategory;
  internalNote?: string;
  requestId: string;
  onProgress?: (percent: number) => void;
}

export interface VerificationTechnician {
  id: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  citizenIdNumber?: string | null;
  avatarUrl?: string | null;
}

export interface VerificationProfileSkill {
  name: string;
  level: string;
}

export interface VerificationProfile {
  yearsExperience: number;
  bio?: string | null;
  serviceRadiusKm: number;
  fullAddress?: string | null;
  skills: VerificationProfileSkill[];
  /** Độ tương thích khuôn mặt CCCD với ảnh chân dung (0-100), null nếu không so khớp. */
  faceMatchScore?: number | null;
  serviceAreas: string[];
}

export interface TechnicianVerification {
  id: string;
  technicianId: string;
  status: VerificationStatus;
  submittedAt: string;
  reviewedAt?: string | null;
  reviewedById?: string | null;
  rejectionReason?: string | null;
  documents: VerificationDocument[];
  technician?: VerificationTechnician | null;
  technicianProfile?: VerificationProfile | null;
  
  // Flattened for UI compatibility
  identityCardNumber?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  yearsExperience?: number | null;
  skills?: VerificationProfileSkill[];
  faceMatchScore?: number | null;
  bio?: string | null;
  address?: string | null;
  serviceRadiusKm?: number | null;
  serviceAreas?: string[];
}

export interface VerificationQuery {
  page?: number;
  limit?: number;
  status?: VerificationStatus;
  /** F09: name (accents ignored), email or phone; ≤100 characters. */
  search?: string;
  /** F09: ISO instants, submitted_at >= dateFrom and < dateTo. */
  dateFrom?: string;
  dateTo?: string;
}

export interface VerificationsResponse {
  data: TechnicianVerification[];
  meta: PaginationMeta;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SUPPLEMENTAL_CATEGORIES: SupplementalDocumentCategory[] = [
  'identity_support',
  'certificate',
  'experience',
  'meeting_record',
  'other',
];
const SUPPLEMENTAL_MIME_TYPES: SupplementalDocumentMimeType[] = ['image/jpeg', 'image/png', 'application/pdf'];

function normalizeSupplementalDocument(payload: unknown): StaffSupplementalDocumentDto {
  if (!isRecord(payload)) throw new Error('Backend returned an invalid supplemental document.');
  const document = payload;
  if (
    document.source !== 'SM_SUPPLEMENT' ||
    typeof document.id !== 'string' || !document.id ||
    typeof document.verificationId !== 'string' || !document.verificationId ||
    typeof document.category !== 'string' || !SUPPLEMENTAL_CATEGORIES.includes(document.category as SupplementalDocumentCategory) ||
    typeof document.fileName !== 'string' || !document.fileName ||
    typeof document.fileSize !== 'number' || !Number.isSafeInteger(document.fileSize) || document.fileSize < 0 ||
    typeof document.mimeType !== 'string' || !SUPPLEMENTAL_MIME_TYPES.includes(document.mimeType as SupplementalDocumentMimeType) ||
    typeof document.createdAt !== 'string' || Number.isNaN(Date.parse(document.createdAt)) ||
    typeof document.uploaderDisplayName !== 'string'
  ) {
    throw new Error('Backend returned an invalid supplemental document.');
  }
  if (document.internalNote != null && typeof document.internalNote !== 'string') {
    throw new Error('Backend returned an invalid supplemental document.');
  }
  return {
    id: document.id,
    verificationId: document.verificationId,
    source: 'SM_SUPPLEMENT',
    category: document.category as SupplementalDocumentCategory,
    fileName: document.fileName,
    fileSize: document.fileSize,
    mimeType: document.mimeType as SupplementalDocumentMimeType,
    createdAt: document.createdAt,
    uploaderDisplayName: document.uploaderDisplayName,
    ...(typeof document.internalNote === 'string' ? { internalNote: document.internalNote } : {}),
  };
}

function unwrapSupplementalDocuments(payload: unknown, verificationId: string): StaffSupplementalDocumentPage {
  const outer = isRecord(payload) ? payload : {};
  const candidate = isRecord(outer.data) ? outer.data : outer;
  const rows = candidate.data;
  const meta = candidate.meta;
  if (!Array.isArray(rows) || !isRecord(meta)) {
    throw new Error('Backend returned an invalid supplemental document response.');
  }
  const page = Number(meta.page);
  const limit = Number(meta.limit);
  const total = Number(meta.total);
  const totalPages = Number(meta.totalPages);
  if (
    !Number.isSafeInteger(page) || page < 1 ||
    !Number.isSafeInteger(limit) || limit < 1 ||
    !Number.isSafeInteger(total) || total < 0 ||
    !Number.isSafeInteger(totalPages) || totalPages < 0
  ) {
    throw new Error('Backend returned an invalid supplemental document response.');
  }
  const data = rows.map(normalizeSupplementalDocument);
  if (data.some((document) => document.verificationId !== verificationId)) {
    throw new Error('Backend returned an invalid supplemental document response.');
  }
  return { data, meta: { page, limit, total, totalPages } };
}

function unwrapSupplementalDocument(payload: unknown, verificationId: string): StaffSupplementalDocumentDto {
  const outer = isRecord(payload) ? payload : {};
  const candidate = isRecord(outer.data) ? outer.data : payload;
  const document = normalizeSupplementalDocument(candidate);
  if (document.verificationId !== verificationId) {
    throw new Error('Backend returned an invalid supplemental document.');
  }
  return document;
}

function normalizeStatus(value: unknown): VerificationStatus {
  switch (String(value ?? '').toUpperCase()) {
    case 'PENDING':
      return 'PENDING';
    case 'APPROVED':
    case 'VERIFIED':
      return 'VERIFIED';
    case 'REJECTED':
      return 'REJECTED';
    default:
      throw new Error('Backend returned an unsupported verification status.');
  }
}

function toBackendStatus(status: VerificationStatus): BackendVerificationStatus {
  // W-8: the server's VerificationStatus is pending | verified | rejected.
  if (status === 'VERIFIED') return 'verified';
  return status.toLowerCase() as BackendVerificationStatus;
}

function normalizeDocument(payload: unknown): VerificationDocument {
  const document = isRecord(payload) ? payload : {};
  return {
    id: document.id == null ? undefined : String(document.id),
    documentType: String(document.documentType ?? 'other'),
    fileUrl: String(document.fileUrl ?? ''),
    fileName: String(document.fileName ?? ''),
    fileSize: Number(document.fileSize ?? 0),
    mimeType: String(document.mimeType ?? ''),
  };
}

function normalizeTechnician(payload: unknown): VerificationTechnician | null {
  if (!isRecord(payload)) return null;
  const t = payload as Record<string, unknown>;
  return {
    id: String(t.id ?? ''),
    fullName: String(t.fullName ?? ''),
    email: String(t.email ?? ''),
    phoneNumber: t.phoneNumber == null ? null : String(t.phoneNumber),
    dateOfBirth: t.dateOfBirth == null ? null : String(t.dateOfBirth),
    gender: t.gender == null ? null : String(t.gender),
    citizenIdNumber: t.citizenIdNumber == null ? null : String(t.citizenIdNumber),
    avatarUrl: t.avatarUrl == null ? null : String(t.avatarUrl),
  };
}

function normalizeVerification(payload: unknown): TechnicianVerification {
  const verification = isRecord(payload) ? payload : {};
  const t = isRecord(verification.technician) ? verification.technician : {};
  const tp = isRecord(verification.technicianProfile) ? verification.technicianProfile : {};
  
  return {
    id: String(verification.id ?? ''),
    technicianId: String(verification.technicianId ?? ''),
    status: normalizeStatus(verification.status),
    submittedAt: String(verification.submittedAt ?? ''),
    reviewedAt: verification.reviewedAt == null ? null : String(verification.reviewedAt),
    reviewedById: verification.reviewedById == null ? null : String(verification.reviewedById),
    rejectionReason:
      verification.rejectionReason == null ? null : String(verification.rejectionReason),
    documents: Array.isArray(verification.documents)
      ? verification.documents.map(normalizeDocument)
      : [],
    technician: normalizeTechnician(verification.technician),
    
    // Flattened profile data for UI compatibility
    identityCardNumber: t.citizenIdNumber != null ? String(t.citizenIdNumber) : null,
    dateOfBirth: t.dateOfBirth != null ? String(t.dateOfBirth) : null,
    gender: t.gender != null ? String(t.gender) : null,
    yearsExperience: tp.yearsExperience != null ? Number(tp.yearsExperience) : null,
    skills: Array.isArray(tp.skills) ? (tp.skills as VerificationProfileSkill[]) : [],
    faceMatchScore: verification.faceMatchScore == null ? null : Number(verification.faceMatchScore),
    bio: tp.bio != null ? String(tp.bio) : null,
    address: tp.fullAddress != null ? String(tp.fullAddress) : null,
    serviceRadiusKm: tp.serviceRadiusKm != null ? Number(tp.serviceRadiusKm) : null,
    serviceAreas: Array.isArray(tp.serviceAreas) ? (tp.serviceAreas as string[]) : [],
  };
}

function unwrapVerifications(payload: unknown): VerificationsResponse {
  const outer = isRecord(payload) ? payload : {};
  const candidate = Array.isArray(payload) ? payload : outer.data;
  const dataSource = Array.isArray(candidate)
    ? candidate
    : isRecord(candidate) && Array.isArray(candidate.data)
      ? candidate.data
      : null;
  if (!dataSource) throw new Error('Backend returned an invalid verification list response.');
  const metaSource =
    isRecord(candidate) && isRecord(candidate.meta) ? candidate.meta : outer.meta;
  const dataLength = dataSource.length;
  const meta: PaginationMeta = {
    page: Number(metaSource && isRecord(metaSource) ? metaSource.page : 1) || 1,
    limit: Number(metaSource && isRecord(metaSource) ? metaSource.limit : dataLength) || dataLength,
    total: Number(metaSource && isRecord(metaSource) ? metaSource.total : dataLength) || 0,
    totalPages:
      Number(metaSource && isRecord(metaSource) ? metaSource.totalPages : 1) || 1,
  };
  return { data: dataSource.map(normalizeVerification), meta };
}

function unwrapVerification(payload: unknown): TechnicianVerification {
  const outer = isRecord(payload) ? payload : {};
  return normalizeVerification(
    outer.data && isRecord(outer.data) ? outer.data : payload,
  );
}

export const adminVerificationsApi = {
  async getVerifications(query: VerificationQuery = {}): Promise<VerificationsResponse> {
    const params = {
      ...query,
      status: query.status ? toBackendStatus(query.status) : undefined,
      search: query.search?.trim() || undefined,
      dateFrom: query.dateFrom || undefined,
      dateTo: query.dateTo || undefined,
    };
    const response = await apiClient.get<unknown>('/admin/technician-verifications', { params });
    return unwrapVerifications(response.data);
  },

  async getVerification(id: string, scope: StaffKycRequestScope): Promise<TechnicianVerification> {
    const response = await apiClient.get<unknown>(`/admin/technician-verifications/${id}`, staffKycRequestConfig(scope));
    return unwrapVerification(response.data);
  },

  async getDocumentAccess(verificationId: string, documentId: string, scope: StaffKycRequestScope): Promise<string> {
    const response = await apiClient.get<{ signedUrl?: string; data?: { signedUrl?: string } }>(
      `/admin/technician-verifications/${verificationId}/documents/${documentId}/access`,
      staffKycRequestConfig(scope),
    );
    const url = response.data.signedUrl ?? response.data.data?.signedUrl;
    if (!url) throw new Error('Backend did not return a signed document URL.');
    return url;
  },

  async listSupplementalDocuments(
    verificationId: string,
    params: { page: number; limit: number },
    scope: StaffKycRequestScope,
  ): Promise<StaffSupplementalDocumentPage> {
    const response = await apiClient.get<unknown>(
      `/admin/technician-verifications/${verificationId}/supplemental-documents`,
      staffKycRequestConfig(scope, { params }),
    );
    return unwrapSupplementalDocuments(response.data, verificationId);
  },

  async uploadSupplementalDocument(
    verificationId: string,
    input: UploadStaffSupplementalDocumentInput,
    scope: StaffKycRequestScope,
  ): Promise<StaffSupplementalDocumentDto> {
    const body = new FormData();
    body.append('file', input.file);
    body.append('requestId', input.requestId);
    body.append('category', input.category);
    if (input.internalNote?.trim()) body.append('internalNote', input.internalNote.trim());
    const response = await apiClient.post<unknown>(
      `/admin/technician-verifications/${verificationId}/supplemental-documents`,
      body,
      staffKycRequestConfig(scope, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60_000,
        onUploadProgress: (event) => {
          if (event.total && event.total > 0) input.onProgress?.(Math.round((event.loaded / event.total) * 100));
        },
      }),
    );
    return unwrapSupplementalDocument(response.data, verificationId);
  },

  async getSupplementalDocumentContent(verificationId: string, documentId: string, scope: StaffKycRequestScope): Promise<Blob> {
    const response = await apiClient.get<Blob>(
      `/admin/technician-verifications/${verificationId}/supplemental-documents/${documentId}/content`,
      staffKycRequestConfig(scope, { responseType: 'blob' }),
    );
    if (!(response.data instanceof Blob)) throw new Error('Backend returned invalid document content.');
    return response.data;
  },

  async approveVerification(id: string): Promise<TechnicianVerification> {
    const response = await apiClient.patch<unknown>(
      `/admin/technician-verifications/${id}/approve`,
    );
    return unwrapVerification(response.data);
  },

  async rejectVerification(id: string, rejectionReason: string): Promise<TechnicianVerification> {
    const response = await apiClient.patch<unknown>(
      `/admin/technician-verifications/${id}/reject`,
      { rejectionReason },
    );
    return unwrapVerification(response.data);
  },
};
