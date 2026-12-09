// The backend refuses booking / accepting work until the phone number is verified (PHONE_NOT_VERIFIED).
export const PHONE_NOT_VERIFIED_EVENT = 'fixhome:phone-not-verified';

export function isPhoneNotVerified(error: unknown): boolean {
  const r = (error as { response?: { status?: number; data?: { code?: string; error?: { code?: string } } } } | null)?.response;
  return r?.status === 403 && (r.data?.error?.code ?? r.data?.code) === 'PHONE_NOT_VERIFIED';
}

/** Where the phone verification card lives for this role. */
export const phoneVerifyPath = (role?: string | null) => (role?.toUpperCase() === 'TECHNICIAN' ? '/tech/profile' : '/app/profile');
