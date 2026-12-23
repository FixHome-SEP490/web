// The business error code of a failed API call ({ code, message } or { error: { code } }), or null.
export function apiErrorCode(error: unknown): string | null {
  const data = (error as { response?: { data?: { code?: unknown; error?: { code?: unknown } } } } | null)?.response?.data;
  const code = data?.error?.code ?? data?.code;
  return typeof code === 'string' ? code : null;
}
