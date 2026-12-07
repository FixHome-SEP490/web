import type { PartCustodyReturnRecord } from '../api/part-requests.api';

/**
 * What the ledger says: declared and not yet accepted. The manager can accept only this through accept-return;
 * a declaration request still waiting is reviewed on the requests tab.
 */
export function ledgerCustodyQuantities(record: PartCustodyReturnRecord) {
  const awaitingManager = Math.max(0, record.declaredQty - record.managerAcceptedQty);
  return {
    awaitingManager,
    remainingToDeclare: Math.max(0, record.outstandingQty - awaitingManager),
  };
}

/** Presentation for the technician: requests still waiting for the manager count as declared. Declaring does not end physical custody. */
export function partCustodyQuantities(record: PartCustodyReturnRecord) {
  const awaitingManager = ledgerCustodyQuantities(record).awaitingManager + (record.pendingRequestQty ?? 0);
  return {
    awaitingManager,
    remainingToDeclare: Math.max(0, record.outstandingQty - awaitingManager),
  };
}
