// D4: a Service Manager reads one full phone number or email, one field at a time, with a reason the server records.
// Contract: POST /service-manager/customers|technicians/:id/contact-reveal {requestId, field, reason 10-300}
// answers {data: {field, value|null, revealedAt}}, for a SERVICE_MANAGER only; every answer adds an audit row, so nothing
// here sends twice by itself. The value is returned to the caller only: never cached, stored or logged.
import apiClient, { getHttpStatus, staffKycRequestConfig } from './client';
import { userFacingError } from '../utils/user-facing-error';

export type ContactRevealKind = 'customer' | 'technician';
export type ContactRevealField = 'phone' | 'email';
export const CONTACT_REVEAL_REASON_MIN = 10;
export const CONTACT_REVEAL_REASON_MAX = 300;
export const CONTACT_REVEAL_PERMISSION: Record<ContactRevealKind, string> = {
  customer: 'user:reveal_customer_contact',
  technician: 'user:reveal_technician_contact',
};

export interface ContactRevealInput {
  requestId: string;
  field: ContactRevealField;
  reason: string;
}

export async function revealContact(
  kind: ContactRevealKind,
  id: string,
  input: ContactRevealInput,
  scope: { accessToken: string; signal: AbortSignal },
): Promise<string | null> {
  if (!id.trim()) throw new Error('A person id is required.');
  const base = kind === 'customer' ? 'customers' : 'technicians';
  const response = await apiClient.post<unknown>(
    `/service-manager/${base}/${encodeURIComponent(id.trim())}/contact-reveal`,
    { requestId: input.requestId, field: input.field, reason: input.reason.trim() },
    staffKycRequestConfig(scope),
  );
  const data = (response.data as { data?: { field?: unknown; value?: unknown } } | null)?.data;
  // The message never carries the payload: it may hold the contact itself.
  if (data?.field === input.field && data.value === null) return null;
  if (data?.field !== input.field || typeof data.value !== 'string' || !data.value.trim() || data.value.length > 254) {
    throw new Error('Backend returned an invalid contact reveal.');
  }
  return data.value.trim();
}

/** No clear answer (network, 408, 429, 5xx): the same content is sent again with the same requestId. */
export function contactRevealRetryable(reason: unknown): boolean {
  const status = getHttpStatus(reason);
  return !status || status === 408 || status === 429 || status >= 500;
}

export function contactRevealErrorText(reason: unknown): string {
  const status = getHttpStatus(reason);
  if (status === 403) return 'Tài khoản của bạn không có quyền xem liên hệ đầy đủ.';
  if (status === 404) return 'Người này không còn thông tin liên hệ để xem.';
  if (status === 409) return 'Yêu cầu này đã được gửi trước đó. Bấm gửi lại để tạo yêu cầu mới.';
  if (status === 429) return 'Bạn đã xem liên hệ quá 10 lần trong 10 phút. Chờ vài phút rồi thử lại.';
  // 422 carries the server's own sentence, e.g. a phone number or email inside the reason.
  if (status === 400 || status === 422) return userFacingError(reason, 'Lý do chưa hợp lệ. Kiểm tra lại rồi gửi.');
  if (status === 503) return 'Chưa ghi được nhật ký nên chưa hiện liên hệ. Vui lòng thử lại.';
  return 'Chưa lấy được liên hệ. Thử lại.';
}
