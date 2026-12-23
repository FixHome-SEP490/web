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

/** One saved address a rebook draft offers (FINAL F05); areaPaused marks those a new order would be refused at. */
export interface DraftAddressOption {
  id: string;
  label: string | null;
  text: string;
  isDefault: boolean;
  areaPaused: boolean;
}

/** The draft's `addresses`, or null when the server does not send them (older servers): callers keep their old way. */
export function readDraftAddressOptions(value: unknown): DraftAddressOption[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const options: DraftAddressOption[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') return null;
    const { id, label, text, isDefault, areaPaused } = row as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || seen.has(id) || typeof text !== 'string'
      || (label !== null && label !== undefined && typeof label !== 'string')) return null;
    seen.add(id);
    options.push({ id, label: typeof label === 'string' ? label : null, text, isDefault: isDefault === true, areaPaused: areaPaused === true });
  }
  return options;
}
