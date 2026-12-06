import { describe, expect, it } from 'vitest';
import { getItemReturnState } from '../src/utils/order-part-returns';
import type { PartCustodyReturnRecord } from '../src/api/part-requests.api';

const record = (patch: Partial<PartCustodyReturnRecord>): PartCustodyReturnRecord => ({
  partRequestId: 'pr', partRequestItemId: 'item', partNameSnapshot: 'Bạc đạn', issuedQty: 4, usedQty: 2,
  declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 2, version: 1, usageRecorded: true, ...patch,
});

describe('getItemReturnState', () => {
  it('says what is owed once usage is recorded, and waits when a declaration request is open', () => {
    expect(getItemReturnState(record({})).statusLabel).toBe('Cần trả lại');
    expect(getItemReturnState(record({ usageRecorded: false })).statusLabel).toBe('Đang sử dụng');
    expect(getItemReturnState(record({ pendingRequestQty: 1 }))).toMatchObject({ statusLabel: 'Chờ hoàn trả', maxAcceptQty: 0 });
    expect(getItemReturnState(record({ declaredQty: 2 }))).toMatchObject({ statusLabel: 'Chờ hoàn trả', maxAcceptQty: 2 });
    expect(getItemReturnState(record({ outstandingQty: 0 })).statusLabel).toBe('Đã sử dụng');
  });
});
