import { describe, expect, it } from 'vitest';
import { pickReturnTarget, type PartReturnLineItem } from '../src/utils/order-part-returns';

const line = (id: string, patch: Partial<PartReturnLineItem>) => ({ id, maxAcceptQty: 0, outstandingQty: 0, pendingRequestQty: 0, ...patch }) as PartReturnLineItem;

describe('pickReturnTarget', () => {
  it('opens the line that can be accepted, else one still owed, and never a settled line', () => {
    const settled = line('settled', {});
    const owed = line('owed', { outstandingQty: 2 });
    const acceptable = line('acceptable', { maxAcceptQty: 1, outstandingQty: 1 });
    expect(pickReturnTarget([settled, owed, acceptable])?.id).toBe('acceptable');
    expect(pickReturnTarget([settled, owed])?.id).toBe('owed');
    expect(pickReturnTarget([settled])).toBeNull();
    // A line with a waiting declaration request is received through that request.
    expect(pickReturnTarget([settled, owed, line('waiting', { pendingRequestQty: 1, outstandingQty: 2 })])?.id).toBe('waiting');
  });
});
