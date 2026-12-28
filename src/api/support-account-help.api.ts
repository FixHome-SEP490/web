// FH-12: account help for the person of a support case (contract UAT 25/12, section 5). Only the service manager who owns
// the case, with support:resolve and user:read_all. Resetting a password starts the existing forgot-password flow: the code
// goes to that person only, and no answer here ever carries a code, a password or a full contact.
import apiClient, { getHttpStatus, staffKycRequestConfig, type StaffKycRequestScope } from './client';
import { userFacingError } from '../utils/user-facing-error';

export const ACCOUNT_HELP_PERMISSIONS = ['support:resolve', 'user:read_all'] as const;
/** UAT 27/12/2026: an admin on a case escalated to the admin. */
export const ADMIN_ACCOUNT_HELP_PERMISSIONS = ['support:admin_respond', 'user:read_all'] as const;
export const PROFILE_REASON_MIN = 10;
export const PROFILE_REASON_MAX = 300;
export const FULL_NAME_MIN = 2;
export const FULL_NAME_MAX = 200;

export type AccountHelpSignInMethod = 'password' | 'google';
export interface AccountHelpPerson {
  userId: string;
  role: string | null;
  fullName: string | null;
  emailMasked: string | null;
  phoneMasked: string | null;
  emailVerified: boolean | null;
  phoneVerified: boolean | null;
  status: string | null;
  /** null: the server did not say. */
  signInMethods: AccountHelpSignInMethod[] | null;
  identityStatus: string | null;
}
export interface AccountHelpHistoryItem {
  at: string;
  action: 'PASSWORD_RESET_SENT' | 'PROFILE_UPDATED' | null;
  byName: string | null;
  summary: string | null;
}
export interface AccountHelp {
  person: AccountHelpPerson;
  passwordReset: {
    available: boolean; reason: string | null; lastRequestedAt: string | null;
    /** Masked. */
    lastSentTo: string | null;
    /** SM-06: another email can only be asked for after this moment; null when it can be now. */
    retryAt: string | null;
  };
  profileUpdate: { available: boolean; reason: string | null; fields: string[] };
  /** null: the server sent no readable history, which is not the same as an empty one. */
  history: AccountHelpHistoryItem[] | null;
}
export interface PasswordResetReceipt { sentTo: string | null; requestedAt: string | null; retryAt: string | null }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
const date = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
/** A contact is shown only when it is really masked; anything else is dropped rather than leaked. */
const masked = (value: unknown): string | null => {
  const contact = text(value);
  return contact && /[*•]/.test(contact) ? contact : null;
};

function readHelp(payload: unknown): AccountHelp {
  const data = record(record(payload).data);
  const person = record(data.person);
  const userId = text(person.userId);
  // The message never carries the payload: it may hold personal data.
  if (!userId || !isRecord(data.actions)) throw new Error('Backend returned an invalid account help response.');
  const reset = record(data.actions.passwordReset);
  const profile = record(data.actions.profileUpdate);
  return {
    person: {
      userId,
      role: text(person.role)?.toLowerCase() ?? null,
      fullName: text(person.fullName),
      emailMasked: masked(person.emailMasked),
      phoneMasked: masked(person.phoneMasked),
      emailVerified: flag(person.emailVerified),
      phoneVerified: flag(person.phoneVerified),
      status: text(person.status)?.toLowerCase() ?? null,
      signInMethods: Array.isArray(person.signInMethods)
        ? person.signInMethods.filter((m): m is AccountHelpSignInMethod => m === 'password' || m === 'google') : null,
      identityStatus: text(person.identityStatus)?.toLowerCase() ?? null,
    },
    passwordReset: { available: reset.available === true, reason: text(reset.reason), lastRequestedAt: date(reset.lastRequestedAt),
      lastSentTo: masked(reset.lastSentTo), retryAt: date(reset.retryAt) },
    profileUpdate: {
      available: profile.available === true,
      reason: text(profile.reason),
      fields: Array.isArray(profile.fields) ? profile.fields.filter((f): f is string => typeof f === 'string') : [],
    },
    history: Array.isArray(data.history) ? data.history.flatMap((raw): AccountHelpHistoryItem[] => {
      const item = record(raw);
      const at = date(item.at);
      return at ? [{
        at,
        action: item.action === 'PASSWORD_RESET_SENT' || item.action === 'PROFILE_UPDATED' ? item.action : null,
        byName: text(item.byName),
        summary: text(item.summary),
      }] : [];
    }) : null,
  };
}

const base = (caseId: string) => {
  if (!caseId.trim()) throw new Error('A case id is required.');
  return `/support/cases/${encodeURIComponent(caseId.trim())}/account-help`;
};

export const supportAccountHelpApi = {
  async get(caseId: string, scope: StaffKycRequestScope): Promise<AccountHelp> {
    return readHelp((await apiClient.get<unknown>(base(caseId), staffKycRequestConfig(scope))).data);
  },

  async sendPasswordReset(caseId: string, requestId: string, scope: StaffKycRequestScope): Promise<PasswordResetReceipt> {
    const response = await apiClient.post<unknown>(`${base(caseId)}/password-reset`, { requestId }, staffKycRequestConfig(scope));
    const data = record(record(response.data).data);
    return { sentTo: masked(data.sentTo), requestedAt: date(data.requestedAt), retryAt: date(data.retryAt) };
  },

  async updateProfile(caseId: string, input: { requestId: string; fullName: string; reason: string }, scope: StaffKycRequestScope): Promise<AccountHelp> {
    return readHelp((await apiClient.patch<unknown>(`${base(caseId)}/profile`,
      { requestId: input.requestId, fullName: input.fullName.trim(), reason: input.reason.trim() }, staffKycRequestConfig(scope))).data);
  },
};

const errorCode = (error: unknown): string | null => text(record(record(record(record(error).response).data).error).code);

/** No clear answer: the action may have run, so the same content keeps its requestId. */
export function accountHelpUnclear(error: unknown): boolean {
  const status = getHttpStatus(error);
  return !status || status === 408 || status >= 500;
}

/** The server's own Vietnamese sentence, when it sent one. */
function serverSentence(error: unknown): string | null {
  const message = text(record(record(record(record(error).response).data).error).message);
  return message && /[à-ỹđ]/i.test(message) ? message : null;
}

export function accountHelpErrorText(error: unknown, action: 'load' | 'reset' | 'profile'): string {
  const status = getHttpStatus(error);
  if (status === 403 || errorCode(error) === 'SUPPORT_CASE_NOT_OWNER') return 'Bạn không có quyền hỗ trợ tài khoản ở hồ sơ này. Kiểm tra người phụ trách hồ sơ.';
  if (action === 'load') return status === 404 ? 'Hồ sơ này chưa có phần hỗ trợ tài khoản.' : 'Chưa tải được thông tin tài khoản.';
  // SM-06: 503 with a sentence is a clear answer: the mail server refused and nothing was recorded.
  const said = serverSentence(error);
  if (action === 'reset' && said && (status === 503 || status === 429)) return said;
  if (accountHelpUnclear(error)) return 'Chưa nhận được phản hồi. Tải lại và xem lịch sử trước khi gửi lại.';
  if (status === 429) return 'Đã gửi quá nhiều lần. Chờ ít phút rồi thử lại.';
  return userFacingError(error, action === 'reset' ? 'Chưa gửi được hướng dẫn. Tải lại rồi thử lại.' : 'Chưa cập nhật được thông tin. Tải lại rồi thử lại.');
}
