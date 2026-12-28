import { readAssistedDraftSummary, type AssistedDraftSummary } from './assisted-booking-drafts.api';
import apiClient, { getHttpStatus } from './client';
import { CHAT_IMAGE_MAX_BYTES, CHAT_IMAGE_TYPES } from './messaging.api';

/**
 * B7: text chat between the manager of a support case and each party of it. Separate from the booking chat
 * (messaging.api.ts): other routes, other socket events, no edit, delete or call. SM-04: one private photo per message.
 */
export type SupportChatChannel = 'customer' | 'technician';
export type SupportChatSenderRole = 'manager' | 'customer' | 'technician';
/** `technician_replaced` comes with phase 2; `other` is a reason this build does not know (still read-only). */
export type SupportChatReadOnlyReason = 'case_closed' | 'unclaimed' | 'not_your_case' | 'admin_read_only'
  | 'technician_replaced' | 'other';

export const SUPPORT_CHAT_MAX_LENGTH = 2000;
export const SUPPORT_CHAT_PAGE_SIZE = 30;

/** SM-04: photos only, as the server checks them. */
export const SUPPORT_CHAT_IMAGE_TYPES: readonly string[] = CHAT_IMAGE_TYPES;
export const SUPPORT_CHAT_IMAGE_REFUSED = 'Chỉ gửi được ảnh JPG, PNG hoặc WebP, tối đa 10 MB.';

/** Null when the photo can go, otherwise what to tell the person. */
export function supportChatImageProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!SUPPORT_CHAT_IMAGE_TYPES.includes((file.type || '').toLowerCase()) || !file.size) return SUPPORT_CHAT_IMAGE_REFUSED;
  return file.size > CHAT_IMAGE_MAX_BYTES ? 'Ảnh lớn hơn 10 MB, vui lòng chọn ảnh nhỏ hơn.' : null;
}

export interface SupportChatImageSend {
  file: File;
  clientMessageId: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface SupportChatMessage {
  id: string;
  caseId: string;
  channel: SupportChatChannel;
  senderRole: SupportChatSenderRole;
  /** Null on a manager's message read by a customer or technician. */
  senderId: string | null;
  /** "FixHome" on a manager's message read by a party; may be null for a deleted account. */
  senderName: string | null;
  mine: boolean;
  content: string;
  /** Only on the reader's own messages, and on staff room events. */
  clientMessageId: string | null;
  createdAt: string;
  /** The booking draft this message brought (absent on ordinary messages and on an older server). */
  assistedDraft?: AssistedDraftSummary;
  /** The photo sent as this message; the bytes come from `image` / `mineImage`. `content` then only names it. */
  attachment?: { kind: 'image'; mimeType: string };
}

export interface SupportChatChannelState {
  caseId: string;
  channel: SupportChatChannel;
  canSend: boolean;
  readOnlyReason: SupportChatReadOnlyReason | null;
  /** Staff only; always null for a customer or technician. */
  counterpart: { userId: string; fullName: string | null } | null;
  unreadCount: number;
  lastMessage: { id: string; senderRole: SupportChatSenderRole; preview: string; createdAt: string } | null;
  lastReadAt: string | null;
  counterpartLastReadAt: string | null;
  /** FINAL F06: the message each read mark stops at (null on older servers or a read without one). */
  lastReadMessageId: string | null;
  counterpartLastReadMessageId: string | null;
}

export interface SupportChatPage {
  data: SupportChatMessage[];
  /** Pass back as `before` for the next older page; null when there is none. */
  nextBefore: string | null;
}

export interface SupportChatSendResult {
  message: SupportChatMessage;
  duplicate: boolean;
}

export class SupportChatContractError extends Error {}

const CHANNELS: readonly SupportChatChannel[] = ['customer', 'technician'];
const SENDER_ROLES: readonly SupportChatSenderRole[] = ['manager', 'customer', 'technician'];
const READ_ONLY_REASONS: readonly SupportChatReadOnlyReason[] = ['case_closed', 'unclaimed', 'not_your_case', 'admin_read_only',
  'technician_replaced'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The body is sent only for a real message id, so the old "read up to now" call stays unchanged. */
function readBody(throughMessageId?: string | null): [] | [{ throughMessageId: string }] {
  return typeof throughMessageId === 'string' && UUID.test(throughMessageId) ? [{ throughMessageId }] : [];
}
const CLIENT_MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function invalid(message = 'Backend returned an invalid support chat response.'): never {
  throw new SupportChatContractError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) invalid();
  return value;
}

/** An id when the server sends a usable one; anything else reads as "no id" so the time fallback is used. */
function optionalId(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : text(value);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) invalid();
  return value as T;
}

function caseId(id: string): string {
  if (typeof id !== 'string' || !UUID.test(id)) invalid('Invalid support case id.');
  return encodeURIComponent(id);
}

function channelOf(channel: SupportChatChannel): SupportChatChannel {
  return oneOf(channel, CHANNELS);
}

function envelope(payload: unknown): { data: unknown; meta: Record<string, unknown> } {
  if (!isRecord(payload) || payload.success !== true || !('data' in payload)) invalid();
  return { data: payload.data, meta: isRecord(payload.meta) ? payload.meta : {} };
}

export function normalizeSupportChatMessage(payload: unknown): SupportChatMessage {
  if (!isRecord(payload)) invalid();
  const assistedDraft = readAssistedDraftSummary(payload.assistedDraft);
  return {
    id: text(payload.id),
    caseId: text(payload.caseId),
    channel: oneOf(payload.channel, CHANNELS),
    senderRole: oneOf(payload.senderRole, SENDER_ROLES),
    senderId: nullableText(payload.senderId),
    senderName: nullableText(payload.senderName),
    mine: payload.mine === true,
    content: typeof payload.content === 'string' ? payload.content : invalid(),
    clientMessageId: nullableText(payload.clientMessageId),
    createdAt: text(payload.createdAt),
    ...(assistedDraft ? { assistedDraft } : {}),
    ...(isRecord(payload.attachment) && payload.attachment.kind === 'image'
      ? { attachment: { kind: 'image' as const, mimeType: typeof payload.attachment.mimeType === 'string' ? payload.attachment.mimeType : '' } } : {}),
  };
}

export function normalizeSupportChatChannel(payload: unknown): SupportChatChannelState {
  if (!isRecord(payload)) invalid();
  const counterpart = payload.counterpart;
  const last = payload.lastMessage;
  const unread = payload.unreadCount;
  // An unknown reason from a newer server still means read-only; it never breaks the thread.
  const readOnlyReason: SupportChatReadOnlyReason | null = payload.readOnlyReason === null || payload.readOnlyReason === undefined
    ? null : (READ_ONLY_REASONS as readonly unknown[]).includes(payload.readOnlyReason)
      ? payload.readOnlyReason as SupportChatReadOnlyReason : 'other';
  return {
    caseId: text(payload.caseId),
    channel: oneOf(payload.channel, CHANNELS),
    // A read-only reason always wins over a stray canSend.
    canSend: payload.canSend === true && readOnlyReason === null,
    readOnlyReason,
    counterpart: isRecord(counterpart)
      ? { userId: text(counterpart.userId), fullName: typeof counterpart.fullName === 'string' && counterpart.fullName.trim() ? counterpart.fullName : null }
      : null,
    unreadCount: typeof unread === 'number' && Number.isSafeInteger(unread) && unread > 0 ? unread : 0,
    lastMessage: isRecord(last)
      ? { id: text(last.id), senderRole: oneOf(last.senderRole, SENDER_ROLES), preview: typeof last.preview === 'string' ? last.preview : '', createdAt: text(last.createdAt) }
      : null,
    lastReadAt: nullableText(payload.lastReadAt),
    counterpartLastReadAt: nullableText(payload.counterpartLastReadAt),
    lastReadMessageId: optionalId(payload.lastReadMessageId),
    counterpartLastReadMessageId: optionalId(payload.counterpartLastReadMessageId),
  };
}

function page(payload: unknown): SupportChatPage {
  const { data, meta } = envelope(payload);
  if (!Array.isArray(data)) invalid();
  const next = meta.nextBefore;
  return { data: data.map(normalizeSupportChatMessage), nextBefore: typeof next === 'string' && UUID.test(next) ? next : null };
}

function sent(payload: unknown): SupportChatSendResult {
  const { data, meta } = envelope(payload);
  return { message: normalizeSupportChatMessage(data), duplicate: meta.duplicate === true };
}

function pageParams(options: { limit?: number; before?: string | null }): Record<string, unknown> {
  const params: Record<string, unknown> = { limit: options.limit ?? SUPPORT_CHAT_PAGE_SIZE };
  if (options.before) {
    if (!UUID.test(options.before)) invalid('Invalid support chat cursor.');
    params.before = options.before;
  }
  return params;
}

function sendBody(content: string, clientMessageId: string): { content: string; clientMessageId: string } {
  const trimmed = typeof content === 'string' ? content.trim() : '';
  if (!trimmed || trimmed.length > SUPPORT_CHAT_MAX_LENGTH || !CLIENT_MESSAGE_ID.test(clientMessageId)) {
    invalid('Invalid support chat message.');
  }
  return { content: trimmed, clientMessageId };
}

async function postImage(url: string, { file, clientMessageId, onProgress, signal }: SupportChatImageSend): Promise<SupportChatSendResult> {
  if (supportChatImageProblem(file) || !CLIENT_MESSAGE_ID.test(clientMessageId)) invalid('Invalid support chat photo.');
  const form = new FormData();
  form.append('clientMessageId', clientMessageId);
  form.append('file', file);
  const response = await apiClient.post<unknown>(url, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    // The caller watches for a stall instead: a slow but healthy upload is never cut off.
    timeout: 0,
    ...(signal ? { signal } : {}),
    onUploadProgress: (event: { loaded: number; total?: number }) => { if (event.total) onProgress?.(event.loaded / event.total); },
  });
  return sent(response.data);
}

/** The photo bytes through the authenticated route; there is no public link. */
async function readImage(url: string): Promise<Blob> {
  const response = await apiClient.get<Blob>(url, { responseType: 'blob', timeout: 120_000 });
  if (!(response.data instanceof Blob) || !SUPPORT_CHAT_IMAGE_TYPES.includes(response.data.type.split(';')[0]!.trim().toLowerCase())) {
    invalid('Backend returned an invalid support chat photo.');
  }
  return response.data;
}

function messageId(id: string): string {
  if (typeof id !== 'string' || !UUID.test(id)) invalid('Invalid support chat message id.');
  return encodeURIComponent(id);
}

/** Machine code of a failed support chat call, from the shared error envelope. */
export function supportChatErrorCode(error: unknown): string | null {
  const code = (error as { response?: { data?: { error?: { code?: unknown } } } } | null)?.response?.data?.error?.code;
  return typeof code === 'string' ? code : null;
}

export type SupportChatFailure = 'read_only' | 'rate_limited' | 'client_id_reused' | 'not_found' | 'forbidden' | 'unauthorized' | 'invalid' | 'network';

/** How the UI should react to a failed call. 403 SUPPORT_CHAT_READ_ONLY carries no reason: re-read the channel. */
export function supportChatFailure(error: unknown): SupportChatFailure {
  if (error instanceof SupportChatContractError) return 'invalid';
  const status = getHttpStatus(error);
  const code = supportChatErrorCode(error);
  if (status === 403 && code === 'SUPPORT_CHAT_READ_ONLY') return 'read_only';
  if (status === 429 || code === 'TOO_MANY_REQUESTS') return 'rate_limited';
  if (status === 409) return 'client_id_reused';
  if (status === 404) return 'not_found';
  if (status === 403) return 'forbidden';
  if (status === 401) return 'unauthorized';
  if (status === 400) return 'invalid';
  return 'network';
}

/** A fresh id for one message; reused verbatim on every retry of that message. */
export function newClientMessageId(): string {
  return globalThis.crypto.randomUUID();
}

export const supportChatApi = {
  // ------------------------------------------------------------ manager / admin
  async channels(id: string): Promise<SupportChatChannelState[]> {
    const response = await apiClient.get<unknown>(`/support/cases/${caseId(id)}/chat`);
    const { data } = envelope(response.data);
    if (!Array.isArray(data)) invalid();
    return data.map(normalizeSupportChatChannel);
  },
  async messages(id: string, channel: SupportChatChannel, options: { limit?: number; before?: string | null } = {}): Promise<SupportChatPage> {
    const response = await apiClient.get<unknown>(`/support/cases/${caseId(id)}/chat/${channelOf(channel)}/messages`, { params: pageParams(options) });
    return page(response.data);
  },
  async send(id: string, channel: SupportChatChannel, content: string, clientMessageId: string): Promise<SupportChatSendResult> {
    const response = await apiClient.post<unknown>(`/support/cases/${caseId(id)}/chat/${channelOf(channel)}/messages`, sendBody(content, clientMessageId));
    return sent(response.data);
  },
  async sendImage(id: string, channel: SupportChatChannel, photo: SupportChatImageSend): Promise<SupportChatSendResult> {
    return postImage(`/support/cases/${caseId(id)}/chat/${channelOf(channel)}/attachments`, photo);
  },
  async image(id: string, channel: SupportChatChannel, message: string): Promise<Blob> {
    return readImage(`/support/cases/${caseId(id)}/chat/${channelOf(channel)}/messages/${messageId(message)}/attachment`);
  },
  /** V5: with `throughMessageId` the read mark moves only up to that message; a missing or bad id reads up to now. */
  async markRead(id: string, channel: SupportChatChannel, throughMessageId?: string | null): Promise<void> {
    await apiClient.post<unknown>(`/support/cases/${caseId(id)}/chat/${channelOf(channel)}/read`, ...readBody(throughMessageId));
  },

  // ------------------------------------------------------- customer / technician
  async mineChannel(id: string): Promise<SupportChatChannelState> {
    const response = await apiClient.get<unknown>(`/support/cases/mine/${caseId(id)}/chat`);
    return normalizeSupportChatChannel(envelope(response.data).data);
  },
  async mineMessages(id: string, options: { limit?: number; before?: string | null } = {}): Promise<SupportChatPage> {
    const response = await apiClient.get<unknown>(`/support/cases/mine/${caseId(id)}/chat/messages`, { params: pageParams(options) });
    return page(response.data);
  },
  async mineSend(id: string, content: string, clientMessageId: string): Promise<SupportChatSendResult> {
    const response = await apiClient.post<unknown>(`/support/cases/mine/${caseId(id)}/chat/messages`, sendBody(content, clientMessageId));
    return sent(response.data);
  },
  async mineSendImage(id: string, photo: SupportChatImageSend): Promise<SupportChatSendResult> {
    return postImage(`/support/cases/mine/${caseId(id)}/chat/attachments`, photo);
  },
  async mineImage(id: string, message: string): Promise<Blob> {
    return readImage(`/support/cases/mine/${caseId(id)}/chat/messages/${messageId(message)}/attachment`);
  },
  async mineMarkRead(id: string, throughMessageId?: string | null): Promise<void> {
    await apiClient.post<unknown>(`/support/cases/mine/${caseId(id)}/chat/read`, ...readBody(throughMessageId));
  },
};
