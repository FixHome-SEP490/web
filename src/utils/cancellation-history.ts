// L02: which technician held an order when it was cancelled, and every technician who held it.
// Read strictly from the server: a missing or unknown value reads as "no history", never as a guess.

import { vnDateTimeString } from './vn-time';

export type AssignmentAtCancelStatus = 'recorded' | 'mismatch' | 'none_at_cancel' | 'not_recorded';

export interface TechnicianAtCancel {
  status: AssignmentAtCancelStatus;
  assignmentId: string | null;
  technicianId: string | null;
  technicianName: string | null;
  assignedAt: string | null;
  unassignedAt: string | null;
}

export type CancelActorKey = 'customer' | 'technician' | 'service_manager' | 'admin';
export const CANCEL_ACTORS: readonly CancelActorKey[] = ['customer', 'technician', 'service_manager', 'admin'];

/** Counted over the whole list before paging (GET /cancellations meta.counts). */
export interface CancellationCounts {
  all: number;
  byActor: Record<CancelActorKey, number>;
  boostReviewPending: number;
}

export interface AssignmentHistoryEntry {
  id: string;
  technicianId: string | null;
  technicianName: string | null;
  assignedAt: string | null;
  unassignedAt: string | null;
  isActive: boolean;
}

export interface AssignmentHistoryCancellation {
  id: string;
  actor: string | null;
  actorName: string | null;
  createdAt: string | null;
  assignmentAtCancel: TechnicianAtCancel;
}

export interface AssignmentHistory {
  currentAssignmentId: string | null;
  /** Oldest first by the time each technician took the order. */
  assignments: AssignmentHistoryEntry[];
  cancellations: AssignmentHistoryCancellation[];
}

const STATUSES = new Set<AssignmentAtCancelStatus>(['recorded', 'mismatch', 'none_at_cancel', 'not_recorded']);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** An ISO time the browser can read, else null. */
function time(value: unknown): string | null {
  const raw = text(value);
  return raw && !Number.isNaN(new Date(raw).getTime()) ? raw : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

const NOT_RECORDED: TechnicianAtCancel = {
  status: 'not_recorded', assignmentId: null, technicianId: null, technicianName: null, assignedAt: null, unassignedAt: null,
};

/** A row without a known status reads as "no history"; a "recorded" row without an assignment is not trusted either. */
export function readTechnicianAtCancel(value: unknown): TechnicianAtCancel {
  const row = record(value);
  const status = row?.status;
  if (!row || typeof status !== 'string' || !STATUSES.has(status as AssignmentAtCancelStatus)) return { ...NOT_RECORDED };
  const assignmentId = text(row.assignmentId);
  if (status === 'recorded' && !assignmentId) return { ...NOT_RECORDED };
  if (status !== 'recorded') {
    return { ...NOT_RECORDED, status: status as AssignmentAtCancelStatus, assignmentId: status === 'mismatch' ? assignmentId : null };
  }
  return {
    status: 'recorded',
    assignmentId,
    technicianId: text(row.technicianId),
    technicianName: text(row.technicianName),
    assignedAt: time(row.assignedAt),
    unassignedAt: time(row.unassignedAt),
  };
}

/** All counts or nothing: one missing number would make the others misleading. */
export function readCancellationCounts(value: unknown): CancellationCounts | null {
  const row = record(value);
  const byActor = record(row?.byActor);
  if (!row || !byActor) return null;
  const all = count(row.all);
  const boostReviewPending = count(row.boostReviewPending);
  const actors = CANCEL_ACTORS.map((actor) => count(byActor[actor]));
  if (all === null || boostReviewPending === null || actors.some((n) => n === null)) return null;
  return {
    all,
    boostReviewPending,
    byActor: Object.fromEntries(CANCEL_ACTORS.map((actor, i) => [actor, actors[i] as number])) as Record<CancelActorKey, number>,
  };
}

/** GET /service-orders/:id/assignment-history `data`. Rows without an id are dropped; null when the shape is wrong. */
export function readAssignmentHistory(value: unknown): AssignmentHistory | null {
  const row = record(value);
  if (!row || !Array.isArray(row.assignments)) return null;
  const assignments: AssignmentHistoryEntry[] = [];
  for (const item of row.assignments) {
    const a = record(item);
    const id = text(a?.id);
    if (!a || !id) continue;
    const technician = record(a.technician);
    assignments.push({
      id,
      technicianId: text(technician?.id),
      technicianName: text(technician?.fullName),
      assignedAt: time(a.assignedAt),
      unassignedAt: time(a.unassignedAt),
      isActive: a.isActive === true,
    });
  }
  // The server sends oldest first; sort again so a reordered answer still reads in time order (unknown times last).
  const order = assignments.map((a, index) => ({ a, index }));
  order.sort((x, y) => {
    const tx = x.a.assignedAt ? new Date(x.a.assignedAt).getTime() : Number.POSITIVE_INFINITY;
    const ty = y.a.assignedAt ? new Date(y.a.assignedAt).getTime() : Number.POSITIVE_INFINITY;
    return tx === ty ? x.index - y.index : tx - ty;
  });
  const cancellations: AssignmentHistoryCancellation[] = [];
  for (const item of Array.isArray(row.cancellations) ? row.cancellations : []) {
    const c = record(item);
    const id = text(c?.id);
    if (!c || !id) continue;
    cancellations.push({
      id,
      actor: text(c.actor)?.toLowerCase() ?? null,
      actorName: text(c.actorName),
      createdAt: time(c.createdAt),
      assignmentAtCancel: readTechnicianAtCancel(c.assignmentAtCancel),
    });
  }
  const current = text(row.currentAssignmentId);
  return {
    currentAssignmentId: current && assignments.some((a) => a.id === current) ? current : null,
    assignments: order.map(({ a }) => a),
    cancellations,
  };
}

export interface TechnicianAtCancelView {
  title: string;
  detail: string | null;
  tone: 'normal' | 'muted' | 'warning';
}

function shortTime(value: string): string {
  return vnDateTimeString(value, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}

/** "Nhận … · Rời …", only the parts the server knows. */
export function assignmentSpan(assignedAt: string | null, unassignedAt: string | null): string | null {
  const parts = [
    assignedAt ? `Nhận ${shortTime(assignedAt)}` : null,
    unassignedAt ? `Rời ${shortTime(unassignedAt)}` : null,
  ].filter((part): part is string => !!part);
  return parts.length ? parts.join(' · ') : null;
}

/** What the cancellations list and the order detail say for one cancellation. */
export function technicianAtCancelView(value: TechnicianAtCancel | null | undefined): TechnicianAtCancelView {
  switch (value?.status) {
    case 'recorded':
      return { title: value.technicianName ?? 'Chưa có tên thợ', detail: assignmentSpan(value.assignedAt, value.unassignedAt), tone: 'normal' };
    case 'mismatch':
      return { title: 'Dữ liệu thợ không khớp đơn', detail: 'Bản ghi lúc huỷ không khớp với lượt nhận nào của đơn này', tone: 'warning' };
    case 'none_at_cancel':
      return { title: 'Lúc huỷ không có thợ giữ đơn', detail: null, tone: 'muted' };
    default:
      return { title: 'Không có dữ liệu lịch sử', detail: null, tone: 'muted' };
  }
}
