import { reactive } from 'vue';
import type { ReputationRow } from '../api/reputation.api';

/**
 * Frontend mirror of `backend/src/modules/reputation/reputation-rules.ts`.
 * Since 23/12/2026 the admin sets the three steps (reputation.penalty_* config); the backend
 * sends the steps in force with GET /reputation/stats and GET /reputation/me and the pages
 * hand them to setPenaltyRules. Until then the defaults below apply:
 *   <= 0   -> account locked permanently (always)
 *   <= 20  -> suspended 30 days
 *   < 40   -> suspended 7 days
 *   < 70   -> suspended 72 hours
 *   >= 70  -> no penalty (eligible)
 */
export const REPUTATION_START = 100;

export interface PenaltyRules {
  suspendBelow: number;
  suspendHours: number;
  longBelow: number;
  longHours: number;
  maxAtMost: number;
  maxHours: number;
}

export const DEFAULT_PENALTY_RULES: PenaltyRules = { suspendBelow: 70, suspendHours: 72, longBelow: 40, longHours: 168, maxAtMost: 20, maxHours: 720 };

const active = reactive<PenaltyRules>({ ...DEFAULT_PENALTY_RULES });

/** Takes the steps the backend sent; anything incomplete or out of order is ignored (the backend never sends that). */
export function setPenaltyRules(rules: Partial<PenaltyRules> | null | undefined): void {
  if (!rules) return;
  const next = { ...DEFAULT_PENALTY_RULES, ...rules };
  const ok = Object.values(next).every((v) => Number.isInteger(v))
    && next.suspendBelow <= REPUTATION_START && next.suspendBelow > next.longBelow && next.longBelow > next.maxAtMost && next.maxAtMost >= 1;
  if (ok) Object.assign(active, next);
}

export function penaltyRules(): PenaltyRules {
  return active;
}

/** Below this score a ban starts (70 by default). */
export function suspendThreshold(): number {
  return active.suspendBelow;
}

/** "72 giờ", "7 ngày": the same wording as the backend. */
export function banLabel(hours: number): string {
  return hours > 72 && hours % 24 === 0 ? `${hours / 24} ngày` : `${hours} giờ`;
}
export const REPUTATION_REASON_MIN = 5;
export const REPUTATION_REASON_MAX = 500;
export const REPUTATION_DELTA_MIN = 1;
export const REPUTATION_DELTA_MAX = 100;

export type ReputationPenalty =
  | { kind: 'none' }
  | { kind: 'suspend'; hours: number; label: string }
  | { kind: 'lock' };

export type ReputationTierTone = 'success' | 'warning' | 'danger';

export interface ReputationTierMeta {
  key: 'eligible' | 'watch' | 'low' | 'locked';
  label: string;
  tone: ReputationTierTone;
}

export function clampPoints(value: number): number {
  return Math.max(0, Math.min(REPUTATION_START, Math.round(value)));
}

export function penaltyFor(points: number, rules: PenaltyRules = active): ReputationPenalty {
  const step = (hours: number): ReputationPenalty => ({ kind: 'suspend', hours, label: banLabel(hours) });
  if (points <= 0) return { kind: 'lock' };
  if (points <= rules.maxAtMost) return step(rules.maxHours);
  if (points < rules.longBelow) return step(rules.longHours);
  if (points < rules.suspendBelow) return step(rules.suspendHours);
  return { kind: 'none' };
}

/**
 * Official rule-based classification strictly derived from `penaltyFor(points)`
 * and account lock state — no arbitrary client-invented tiers.
 */
export function reputationTierOf(row: Pick<ReputationRow, 'reputationPoints' | 'status'>): ReputationTierMeta {
  if (row.status === 'locked' || row.reputationPoints <= 0) {
    return { key: 'locked', label: 'Hết điểm / Khoá', tone: 'danger' };
  }
  if (row.reputationPoints < active.longBelow) {
    return { key: 'low', label: 'Điểm thấp', tone: 'danger' };
  }
  if (row.reputationPoints < active.suspendBelow) {
    return { key: 'watch', label: 'Cần theo dõi', tone: 'warning' };
  }
  return { key: 'eligible', label: 'Đạt ngưỡng', tone: 'success' };
}

/** Active suspension timestamp for the row's role, or null when none is running. */
export function activeBanUntil(row: Pick<ReputationRow, 'role' | 'bookingSuspendedUntil' | 'workSuspendedUntil'>): string | null {
  const until = row.role === 'customer' ? row.bookingSuspendedUntil : row.workSuspendedUntil;
  return until && new Date(until).getTime() > Date.now() ? until : null;
}
