/** Hash of the "Hỗ trợ đơn này" card on the customer order page and the technician job page. */
export const ORDER_SUPPORT_HASH = '#order-support';

const SUPPORT_CASE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `?supportCaseId=` from a support link, or null when missing or not id-shaped. */
export function readSupportCaseIdQuery(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && SUPPORT_CASE_ID.test(raw) ? raw : null;
}

/** Link to the order page's support card, pointing at one exact case. */
export function orderSupportPath(base: string, caseId: string): string {
  return `${base}?supportCaseId=${encodeURIComponent(caseId)}${ORDER_SUPPORT_HASH}`;
}
