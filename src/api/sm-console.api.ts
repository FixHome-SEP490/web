// V4 SM Console (Backend docs/V4-SM-CONSOLE-CONTRACT.md): the Service Manager's support inbox, the work summary of
// the landing page and the exact phone lookup on the staff order board. All three are reads.
import apiClient from './client';
import type { ConsoleOrderBoardFilter } from './orders.api';
import { SUPPORT_CASE_SCOPES, SUPPORT_GENERAL_CATEGORIES, type SupportCaseScope, type SupportGeneralCategory } from './support-cases.api';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

export class SmConsoleContractError extends Error {}
function invalid(message: string): never {
  throw new SmConsoleContractError(message);
}

/** The response interceptor's envelope: `{ success, data, meta }`. */
function readBody(body: unknown, message: string): { data: unknown; meta: unknown } {
  if (!isRecord(body) || body.success === false || !('data' in body)) invalid(message);
  return { data: body.data, meta: body.meta };
}

function readMeta(meta: unknown, requested: { page: number; limit: number }, rows: number) {
  const record = isRecord(meta) ? meta : {};
  const page = count(record.page) || requested.page;
  const limit = count(record.limit) || count(record.pageSize) || requested.limit;
  const total = count(record.total) ?? (page - 1) * limit + rows;
  const totalPages = count(record.totalPages) || Math.max(1, Math.ceil(total / Math.max(1, limit)));
  return { page, limit, total, totalPages };
}

// ---------------------------------------------------------------- B1 inbox

export const SUPPORT_INBOX_CHANNELS = ['customer', 'technician'] as const;
export type SupportInboxChannel = (typeof SUPPORT_INBOX_CHANNELS)[number];
export const SUPPORT_INBOX_ASSIGNEES = ['ALL', 'MINE', 'UNASSIGNED'] as const;
export type SupportInboxAssignee = (typeof SUPPORT_INBOX_ASSIGNEES)[number];
const CASE_STATUSES = ['open', 'in_review', 'resolved', 'rejected'] as const;
export type SupportInboxCaseStatus = (typeof CASE_STATUSES)[number];

export interface SupportInboxQuery {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
  assignee?: SupportInboxAssignee;
  channel?: SupportInboxChannel;
  status?: SupportInboxCaseStatus;
  /** Name (with user:read_all), exact order code, 8-character case code or full case id. Never a phone number. */
  q?: string;
}

export const SUPPORT_INBOX_TARGET_TYPES = ['INITIAL_QUOTATION', 'ADDITIONAL_COST'] as const;
export type SupportInboxTargetType = (typeof SUPPORT_INBOX_TARGET_TYPES)[number];
export const SUPPORT_INBOX_NEEDS = ['CLAIM', 'SM', 'ADMIN'] as const;
export type SupportInboxNeeds = (typeof SUPPORT_INBOX_NEEDS)[number];

export interface SupportInboxRow {
  caseId: string;
  channel: SupportInboxChannel;
  caseStatus: SupportInboxCaseStatus;
  /** Null when nobody holds the case. */
  assignment: { isMine: boolean; displayName: string | null } | null;
  context: { serviceOrderId: string | null; orderCode: string | null; bookingId: string | null; orderStatus: string | null;
    /** District and province, only for a reader of orders. */
    area?: string | null };
  counterpart: { displayName: string | null; role: SupportInboxChannel };
  lastMessage: { id: string; preview: string; createdAt: string; senderRole: string | null } | null;
  unreadCount: number;
  /** N01/L03 (Backend 123187d): what the case is about; missing on an older server. */
  subject?: { scope: SupportCaseScope; category: SupportGeneralCategory | null; caseType: string | null;
    /** SM-04: what a quote dispute is about; null on other cases and on an older server. */
    target?: { type: SupportInboxTargetType; id: string } | null;
    /** SM-04: the reporter's own words, never a manager's note. */
    reasonSnippet?: string | null };
  /** SM-04: who has to act; null when closed or waiting on the customer or a new technician. */
  needs?: SupportInboxNeeds | null;
  /** FH-02: when the case was opened; null on an older server. */
  openedAt: string | null;
  /** FH-02: nobody has written or taken this case yet. */
  isNew: boolean;
}

export interface SupportInboxPage {
  data: SupportInboxRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export const SUPPORT_INBOX_SEARCH_MAX = 100;

function inboxParams(query: SupportInboxQuery): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  if (query.page !== undefined) {
    if (!Number.isSafeInteger(query.page) || query.page < 1) invalid('Invalid inbox page.');
    params.page = query.page;
  }
  if (query.limit !== undefined) {
    if (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 50) invalid('Invalid inbox limit.');
    params.limit = query.limit;
  }
  if (query.unreadOnly) params.unreadOnly = 'true';
  if (query.assignee && query.assignee !== 'ALL') {
    if (!SUPPORT_INBOX_ASSIGNEES.includes(query.assignee)) invalid('Invalid inbox assignee.');
    params.assignee = query.assignee;
  }
  if (query.channel) {
    if (!SUPPORT_INBOX_CHANNELS.includes(query.channel)) invalid('Invalid inbox channel.');
    // The query takes the upper-case names; rows come back in lower case like the chat API.
    params.channel = query.channel.toUpperCase();
  }
  if (query.status) {
    if (!CASE_STATUSES.includes(query.status)) invalid('Invalid inbox status.');
    params.status = query.status;
  }
  const q = query.q?.trim().slice(0, SUPPORT_INBOX_SEARCH_MAX);
  if (q) params.q = q;
  return params;
}

function readInboxRow(raw: unknown): SupportInboxRow | null {
  if (!isRecord(raw)) return null;
  const caseId = text(raw.caseId);
  const channel = typeof raw.channel === 'string' ? raw.channel.toLowerCase() : '';
  const caseStatus = raw.caseStatus;
  if (!caseId || !SUPPORT_INBOX_CHANNELS.includes(channel as SupportInboxChannel)
    || !CASE_STATUSES.includes(caseStatus as SupportInboxCaseStatus)) return null;
  const assignment = isRecord(raw.assignment)
    ? { isMine: raw.assignment.isMine === true, displayName: text(raw.assignment.displayName) }
    : null;
  const context = isRecord(raw.context) ? raw.context : {};
  const counterpart = isRecord(raw.counterpart) ? raw.counterpart : {};
  const last = isRecord(raw.lastMessage) ? raw.lastMessage : null;
  const lastId = last ? text(last.id) : null;
  const lastAt = last ? text(last.createdAt) : null;
  return {
    caseId,
    channel: channel as SupportInboxChannel,
    caseStatus: caseStatus as SupportInboxCaseStatus,
    assignment,
    context: {
      serviceOrderId: text(context.serviceOrderId),
      orderCode: text(context.orderCode),
      bookingId: text(context.bookingId),
      orderStatus: text(context.orderStatus),
      area: text(context.area),
    },
    counterpart: { displayName: text(counterpart.displayName), role: channel as SupportInboxChannel },
    lastMessage: last && lastId && lastAt
      ? { id: lastId, preview: typeof last.preview === 'string' ? last.preview.slice(0, 120) : '', createdAt: lastAt, senderRole: text(last.senderRole) }
      : null,
    unreadCount: count(raw.unreadCount) ?? 0,
    openedAt: text(raw.openedAt),
    isNew: raw.isNew === true,
    ...readSubject(raw.subject),
    needs: (SUPPORT_INBOX_NEEDS as readonly unknown[]).includes(raw.needs) ? raw.needs as SupportInboxNeeds : null,
  };
}

function readSubject(raw: unknown): Pick<SupportInboxRow, 'subject'> {
  if (!isRecord(raw) || !(SUPPORT_CASE_SCOPES as readonly unknown[]).includes(raw.scope)) return {};
  const scope = raw.scope as SupportCaseScope;
  const category = scope === 'GENERAL' && (SUPPORT_GENERAL_CATEGORIES as readonly unknown[]).includes(raw.category)
    ? raw.category as SupportGeneralCategory : null;
  const target = isRecord(raw.target) ? raw.target : null;
  const targetId = target ? text(target.id) : null;
  return { subject: { scope, category, caseType: text(raw.caseType)?.toLowerCase() ?? null,
    target: target && targetId && (SUPPORT_INBOX_TARGET_TYPES as readonly unknown[]).includes(target.type)
      ? { type: target.type as SupportInboxTargetType, id: targetId } : null,
    reasonSnippet: text(raw.reasonSnippet) } };
}

// ---------------------------------------------------------------- B1b work summary

export const WORK_COUNTER_KEYS = ['unreadThreads', 'actionableCases', 'pendingProfileReviews', 'pendingReturns', 'pendingWarrantyClaims'] as const;
export type WorkCounterKey = (typeof WORK_COUNTER_KEYS)[number];
/** `unavailable`: the source failed, never shown as 0. `hidden`: the role cannot read that source. */
export type WorkCounter = { state: 'ok'; count: number } | { state: 'unavailable' } | { state: 'hidden' };

export const WORK_ITEM_KINDS = ['SUPPORT_CASE', 'PROFILE_REVIEW', 'RETURN_REQUEST'] as const;
export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];
export interface WorkItem {
  kind: WorkItemKind;
  refs: { caseId: string | null; serviceOrderId: string | null; technicianId: string | null; episodeId: string | null; returnRequestId: string | null };
  label: string;
  reason: string;
  dueAt: string | null;
  updatedAt: string | null;
}

export interface WorkSummary {
  counters: Record<WorkCounterKey, WorkCounter>;
  items: WorkItem[];
  generatedAt: string | null;
}

function readCounter(raw: unknown): WorkCounter {
  if (!isRecord(raw)) return { state: 'unavailable' };
  if (raw.state === 'hidden') return { state: 'hidden' };
  if (raw.state === 'ok') {
    const n = count(raw.count);
    return n === null ? { state: 'unavailable' } : { state: 'ok', count: n };
  }
  return { state: 'unavailable' };
}

function readWorkItem(raw: unknown): WorkItem | null {
  if (!isRecord(raw) || !WORK_ITEM_KINDS.includes(raw.kind as WorkItemKind)) return null;
  const refs = isRecord(raw.refs) ? raw.refs : {};
  const label = text(raw.label);
  if (!label) return null;
  const item: WorkItem = {
    kind: raw.kind as WorkItemKind,
    refs: {
      caseId: text(refs.caseId),
      serviceOrderId: text(refs.serviceOrderId),
      technicianId: text(refs.technicianId),
      episodeId: text(refs.episodeId),
      returnRequestId: text(refs.returnRequestId),
    },
    label,
    reason: text(raw.reason) ?? '',
    dueAt: text(raw.dueAt),
    updatedAt: text(raw.updatedAt),
  };
  // An item must point somewhere real; one without its id would open the wrong place.
  if (item.kind === 'SUPPORT_CASE' && !item.refs.caseId) return null;
  if (item.kind !== 'SUPPORT_CASE' && !item.refs.technicianId) return null;
  return item;
}

// ---------------------------------------------------------------- B2 phone lookup

export const PHONE_LOOKUP_MATCHES = ['BOTH', 'CUSTOMER', 'CURRENT_TECHNICIAN'] as const;
export type PhoneLookupMatch = (typeof PHONE_LOOKUP_MATCHES)[number];

export interface PhoneLookupRow {
  id: string;
  code: string | null;
  customerName: string | null;
  currentTechnicianName: string | null;
  status: string | null;
  scheduledAt: string | null;
  matchedRoles: Array<'CUSTOMER' | 'CURRENT_TECHNICIAN'>;
  maskedPhone: string | null;
}

export interface PhoneLookupPage {
  items: PhoneLookupRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** Digits of a whole Vietnamese number after removing spaces, dots, dashes, brackets and the 84 prefix. */
export function normalizeLookupPhone(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 32 || /[^\d\s.()+-]/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && !digits.startsWith('84')) return null;
  if (digits.startsWith('84')) digits = `0${digits.slice(2)}`;
  return /^0\d{9,10}$/.test(digits) ? digits : null;
}

function readPhoneRow(raw: unknown): PhoneLookupRow | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  const roles = Array.isArray(raw.matchedRoles)
    ? raw.matchedRoles.filter((role): role is 'CUSTOMER' | 'CURRENT_TECHNICIAN' => role === 'CUSTOMER' || role === 'CURRENT_TECHNICIAN')
    : [];
  return {
    id,
    code: text(raw.code),
    customerName: text(raw.customerName),
    currentTechnicianName: text(raw.currentTechnicianName),
    status: text(raw.status),
    scheduledAt: text(raw.scheduledAt),
    matchedRoles: roles,
    maskedPhone: text(raw.maskedPhone),
  };
}

export const smConsoleApi = {
  async inbox(query: SupportInboxQuery = {}, options: { signal?: AbortSignal } = {}): Promise<SupportInboxPage> {
    const params = inboxParams(query);
    const response = await apiClient.get<unknown>('/support/cases/inbox', { params, signal: options.signal });
    const { data, meta } = readBody(response.data, 'Backend returned an invalid inbox response.');
    if (!Array.isArray(data)) invalid('Backend returned an invalid inbox response.');
    const rows = data.map(readInboxRow).filter((row): row is SupportInboxRow => row !== null);
    return { data: rows, meta: readMeta(meta, { page: query.page ?? 1, limit: query.limit ?? 20 }, data.length) };
  },

  async workSummary(options: { signal?: AbortSignal } = {}): Promise<WorkSummary> {
    const response = await apiClient.get<unknown>('/support/cases/work-summary', { signal: options.signal });
    const { data } = readBody(response.data, 'Backend returned an invalid work summary.');
    if (!isRecord(data)) invalid('Backend returned an invalid work summary.');
    const counters = isRecord(data.counters) ? data.counters : {};
    return {
      counters: Object.fromEntries(WORK_COUNTER_KEYS.map((key) => [key, readCounter(counters[key])])) as Record<WorkCounterKey, WorkCounter>,
      items: Array.isArray(data.items)
        ? data.items.map(readWorkItem).filter((item): item is WorkItem => item !== null).slice(0, 12)
        : [],
      generatedAt: text(data.generatedAt),
    };
  },

  /**
   * Exact phone lookup. The number goes in the body only, never in the address, history or logs. The board filters
   * are the same as GET /service-orders/board; `search` is refused by the server and never sent.
   */
  async phoneLookup(
    phone: string,
    options: { match?: PhoneLookupMatch; page: number; pageSize: number; filter?: ConsoleOrderBoardFilter; signal?: AbortSignal },
  ): Promise<PhoneLookupPage> {
    const normalized = normalizeLookupPhone(phone);
    if (!normalized) invalid('Invalid phone number.');
    const match = options.match ?? 'BOTH';
    if (!PHONE_LOOKUP_MATCHES.includes(match)) invalid('Invalid phone match.');
    const body: Record<string, unknown> = { phone: normalized, match, page: options.page, pageSize: options.pageSize };
    const filter = options.filter ?? {};
    const states = (filter.statuses ?? []).map((s) => s.toLowerCase()).filter(Boolean);
    if (states.length > 1) body.statuses = states;
    else if (states.length === 1) body.status = states[0];
    else if (filter.status) body.status = filter.status.toLowerCase();
    if (filter.serviceId?.trim()) body.serviceId = filter.serviceId.trim();
    if (filter.dateFrom?.trim()) body.dateFrom = filter.dateFrom.trim();
    if (filter.dateTo?.trim()) body.dateTo = filter.dateTo.trim();
    if (filter.dateField && (filter.dateField === 'scheduledAt' || body.dateFrom || body.dateTo)) body.dateField = filter.dateField;
    const response = await apiClient.post<unknown>('/service-orders/board/phone-lookup', body, { signal: options.signal });
    const { data, meta } = readBody(response.data, 'Backend returned an invalid phone lookup response.');
    if (!Array.isArray(data)) invalid('Backend returned an invalid phone lookup response.');
    const items = data.map(readPhoneRow).filter((row): row is PhoneLookupRow => row !== null);
    const record = isRecord(meta) ? meta : {};
    return {
      items,
      total: count(record.total) ?? items.length,
      page: count(record.page) || options.page,
      pageSize: count(record.pageSize) || options.pageSize,
    };
  },
};
