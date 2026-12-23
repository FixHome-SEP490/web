// FINAL F05: a new repair order at an address whose service area is paused is refused with
// HTTP 422 { code: 'SERVICE_AREA_PAUSED', message }. Recognised by code only; the server's message is shown as is.
import { apiErrorCode } from './api-error-code';

export const SERVICE_AREA_PAUSED = 'SERVICE_AREA_PAUSED';
const FALLBACK = 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.';

/** The message to show when the order was refused for a paused service area, otherwise null. */
export function serviceAreaPausedMessage(error: unknown): string | null {
  if (apiErrorCode(error) !== SERVICE_AREA_PAUSED) return null;
  const data = (error as { response?: { data?: { message?: unknown; error?: { message?: unknown } } } }).response?.data;
  const message = data?.error?.message ?? data?.message;
  return typeof message === 'string' && message.trim() ? message : FALLBACK;
}
