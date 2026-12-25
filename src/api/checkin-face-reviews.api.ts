// Check-in faces that did not match the technician's registered face, waiting for a service manager (PO 20/11/2026).
import apiClient from './client';
import { readCountGroup, readPage, type PageResult } from './paging';

export type CheckinFaceReviewStatus = 'pending' | 'approved' | 'rejected';

export interface CheckinFaceReview {
  id: string;
  status: CheckinFaceReviewStatus;
  /** Match with the registered face, 0 to 100; null when it could not be compared. */
  similarity: number | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  orderId: string;
  orderCode: string;
  technicianId: string;
  technicianName: string;
  kind?: 'order' | 'warranty';
  warrantyClaimId?: string | null;
}

export interface CheckinFaceReviewDetail extends CheckinFaceReview {
  /** Retakes the technician made before this face was held for review. */
  retakeCount: number;
  /** Short-lived signed links; null when a photo could not be read. */
  checkinPhotoUrl: string | null;
  registeredPhotoUrl: string | null;
  /** FINAL F03 (server): 'missing' = no photo stored, 'unreadable' = stored but the link could not be signed. */
  checkinPhotoState?: CheckinFacePhotoState;
  registeredPhotoState?: CheckinFacePhotoState;
  missing?: ('checkin_photo_missing' | 'registered_photo_missing')[];
  /** False when the server will refuse approval (a photo is missing, or an old record without its evidence). */
  canApprove?: boolean;
}

export type CheckinFacePhotoState = 'ready' | 'missing' | 'unreadable';

/** `counts` covers every request whatever the status asked for; null from a server that does not send it. */
export interface CheckinFaceReviewPage extends PageResult<CheckinFaceReview> {
  counts: Record<CheckinFaceReviewStatus, number | null> | null;
}

const BASE = '/service-manager/checkin-face-reviews';

export const checkinFaceReviewsApi = {
  async list(status: CheckinFaceReviewStatus, page: number, pageSize: number): Promise<CheckinFaceReviewPage> {
    const res = await apiClient.get<{ meta?: { counts?: unknown } }>(BASE, { params: { status, page, limit: pageSize } });
    const counts = res.data?.meta?.counts;
    return {
      ...readPage<CheckinFaceReview>(res.data, { page, pageSize }),
      counts: counts ? readCountGroup(counts, ['pending', 'approved', 'rejected']) : null,
    };
  },

  async get(id: string): Promise<CheckinFaceReviewDetail> {
    const res = await apiClient.get<{ data: CheckinFaceReviewDetail }>(`${BASE}/${encodeURIComponent(id)}`);
    return res.data.data;
  },

  async review(id: string, body: { approve: boolean; note?: string }): Promise<void> {
    await apiClient.post(`${BASE}/${encodeURIComponent(id)}/review`, body);
  },
};
