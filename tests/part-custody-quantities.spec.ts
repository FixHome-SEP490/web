import { describe, expect, it } from 'vitest';
import { ledgerCustodyQuantities, partCustodyQuantities } from '../src/utils/part-custody-quantities';
import type { PartCustodyReturnRecord } from '../src/api/part-requests.api';

const record = (patch: Partial<PartCustodyReturnRecord>): PartCustodyReturnRecord => ({
  partRequestId: 'pr', partRequestItemId: 'item', partNameSnapshot: 'Tụ', issuedQty: 4, usedQty: 2,
  declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 2, version: 1, ...patch,
});

describe('partCustodyQuantities', () => {
  it('counts a request still waiting for the manager as declared, so it is not declarable again', () => {
    expect(partCustodyQuantities(record({}))).toEqual({ awaitingManager: 0, remainingToDeclare: 2 });
    expect(partCustodyQuantities(record({ pendingRequestQty: 2 }))).toEqual({ awaitingManager: 2, remainingToDeclare: 0 });
  });

  it('adds ledger declarations and waiting requests', () => {
    expect(partCustodyQuantities(record({ declaredQty: 1, pendingRequestQty: 1 }))).toEqual({ awaitingManager: 2, remainingToDeclare: 0 });
  });


  it('keeps a waiting request out of the ledger numbers the manager accepts from', () => {
    expect(ledgerCustodyQuantities(record({ pendingRequestQty: 1 }))).toEqual({ awaitingManager: 0, remainingToDeclare: 2 });
    expect(ledgerCustodyQuantities(record({ declaredQty: 1, pendingRequestQty: 1 }))).toEqual({ awaitingManager: 1, remainingToDeclare: 1 });
  });
});
