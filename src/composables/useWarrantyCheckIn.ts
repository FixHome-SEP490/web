import { warrantyClaimsApi, type StaffWarrantyClaim } from '../api/warranty-claims.api';
import { getBestPosition } from '../utils/best-position';

/** The technician's position for a legacy check-in; without permission or a fix the server still accepts it. */
function currentPosition(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({});
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve({}),
      { timeout: 5000 },
    );
  });
}

export async function checkInClaim(claim: StaffWarrantyClaim): Promise<StaffWarrantyClaim> {
  if (claim.visit?.proof?.proofRequired) {
    const pos = await getBestPosition();
    return warrantyClaimsApi.checkIn(claim.id, {
      lat: pos.lat,
      lng: pos.lng,
      accuracyMeters: pos.accuracyMeters,
      deviceInfo: 'web',
    });
  }
  return warrantyClaimsApi.checkIn(claim.id, await currentPosition());
}

/** Background-free en-route ping every 20s while visible; cleans up on returned callback. */
export function startWarrantyLocationPing(claimId: string): () => void {
  let active = true;
  const ping = () => {
    if (!active || typeof navigator === 'undefined' || !navigator.geolocation) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!active) return;
        warrantyClaimsApi
          .updateLocation(claimId, {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
          })
          .catch(() => undefined);
      },
      () => undefined,
      { timeout: 10_000, enableHighAccuracy: true },
    );
  };
  ping();
  const timer = setInterval(ping, 20_000);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
