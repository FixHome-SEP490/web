/**
 * A booking photo upload that is not attached to a booking yet expires on the server after 2 hours
 * (backend `private-booking-photo-upload.service.ts`, `UPLOAD_TTL_MS`), as mobile assumes too. Before sending, a photo
 * whose upload is known to be past that time is uploaded again from its file; without the file, the customer picks it
 * again. A photo with no known upload time (restored from a server draft) is left as it is.
 */
export const BOOKING_PHOTO_UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
/** Renew a little before the server deadline, so a slow submit does not cross it. */
const RENEW_MARGIN_MS = 5 * 60 * 1000;

export interface ExpiringPhoto {
  uploadId: string | null;
  uploadExpiresAt?: number | null;
  file: File | null;
}

export function bookingPhotoUploadExpiry(uploadedAt = Date.now()): number {
  return uploadedAt + BOOKING_PHOTO_UPLOAD_TTL_MS;
}

export function isBookingPhotoUploadExpired(photo: ExpiringPhoto, now = Date.now()): boolean {
  return !!photo.uploadId && typeof photo.uploadExpiresAt === 'number' && photo.uploadExpiresAt - RENEW_MARGIN_MS <= now;
}

/**
 * Uploads again every expired photo that still has its file, in place. Returns the old→new upload ids (so saved
 * device inputs can follow) and whether a photo expired without a file to send again.
 */
export async function renewExpiredBookingPhotos<T extends ExpiringPhoto>(
  photos: T[],
  upload: (file: File) => Promise<{ uploadId: string }>,
  now = Date.now(),
): Promise<{ renamed: Map<string, string>; missingFile: boolean }> {
  const renamed = new Map<string, string>();
  let missingFile = false;
  for (const photo of photos) {
    if (!isBookingPhotoUploadExpired(photo, now)) continue;
    if (!photo.file) { missingFile = true; continue; }
    const { uploadId } = await upload(photo.file);
    if (photo.uploadId) renamed.set(photo.uploadId, uploadId);
    photo.uploadId = uploadId;
    photo.uploadExpiresAt = bookingPhotoUploadExpiry();
  }
  return { renamed, missingFile };
}
