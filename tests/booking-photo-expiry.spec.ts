// Booking photo uploads expire on the server after 2 hours if not in a booking; web uploads them again before
// sending, as mobile does. NOT RUN in this change (static checks only).
import { describe, expect, it, vi } from 'vitest';
import { BOOKING_PHOTO_UPLOAD_TTL_MS, isBookingPhotoUploadExpired, renewExpiredBookingPhotos } from '../src/utils/booking-photo-expiry';

const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
const now = Date.parse('2026-12-18T10:00:00Z');

describe('booking photo upload expiry', () => {
  it('treats an upload as expired a little before the 2-hour server limit, and an unknown time as still valid', () => {
    expect(isBookingPhotoUploadExpired({ uploadId: 'u1', uploadExpiresAt: now + BOOKING_PHOTO_UPLOAD_TTL_MS, file }, now)).toBe(false);
    expect(isBookingPhotoUploadExpired({ uploadId: 'u1', uploadExpiresAt: now + 60_000, file }, now)).toBe(true);
    expect(isBookingPhotoUploadExpired({ uploadId: 'u1', uploadExpiresAt: null, file: null }, now)).toBe(false);
  });

  it('uploads expired photos again and reports the new ids; a photo without its file must be picked again', async () => {
    const photos = [
      { uploadId: 'old', uploadExpiresAt: now - 1, file },
      { uploadId: 'fresh', uploadExpiresAt: now + BOOKING_PHOTO_UPLOAD_TTL_MS, file },
      { uploadId: 'gone', uploadExpiresAt: now - 1, file: null },
    ];
    const upload = vi.fn(async () => ({ uploadId: 'new' }));
    const result = await renewExpiredBookingPhotos(photos, upload, now);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(photos[0].uploadId).toBe('new');
    expect(photos[1].uploadId).toBe('fresh');
    expect(result.renamed.get('old')).toBe('new');
    expect(result.missingFile).toBe(true);
  });
});
