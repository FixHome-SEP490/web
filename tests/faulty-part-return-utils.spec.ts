import { describe, expect, it } from 'vitest';
import { buildFaultyHistory, faultyBucketOf, faultyMissingUnits, faultySteps, isFaultyOverdue } from '../src/utils/warranty-claim';
import type { PartRequest } from '../src/api/part-requests.api';

const req = (items: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
  ({ id: 'pr-1', items: items.map((i, n) => ({ id: `i-${n}`, partNameSnapshot: 'Bo mạch', quantity: 2, ...i })), ...extra }) as unknown as PartRequest;

describe('faulty part return helpers', () => {
  it('counts missing units only on lines still being counted in', () => {
    expect(faultyMissingUnits(req([{ faultyStatus: 'partial', faultyReceivedQty: 1 }, { faultyStatus: 'received', faultyReceivedQty: 2 }]))).toBe(1);
  });

  it('flags overdue only while units are missing', () => {
    const past = '2020-01-01T00:00:00Z';
    expect(isFaultyOverdue(req([{ faultyStatus: 'awaiting' }], { faultyReturnDueAt: past }))).toBe(true);
    expect(faultyBucketOf(req([{ faultyStatus: 'awaiting' }], { faultyReturnDueAt: past }))).toBe('overdue');
    expect(isFaultyOverdue(req([{ faultyStatus: 'received', faultyReceivedQty: 2 }], { faultyReturnDueAt: past }))).toBe(false);
  });

  it('marks the first unfinished step as current', () => {
    const steps = faultySteps(req([{ faultyStatus: 'received', faultyReceivedQty: 2 }]));
    expect(steps.map((s) => s.done)).toEqual([true, true, false, false]);
    expect(steps.findIndex((s) => s.current)).toBe(2);
  });

  it('sorts the history newest first and includes the wallet charge', () => {
    const history = buildFaultyHistory(req(
      [{ faultyStatus: 'received', faultyReceivedQty: 2, faultyReceivedAt: '2026-11-05T00:00:00Z' }],
      { faultyReturnedAt: '2026-11-04T00:00:00Z', faultyReturnChargedAt: '2026-11-10T00:00:00Z' },
    ));
    expect(history.map((h) => h.id)).toEqual(['charged', 'recv-i-0', 'returned']);
  });
});
