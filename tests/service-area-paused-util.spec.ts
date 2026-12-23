// FINAL F05: a paused service area is recognised by its code only, and the server's message is shown as is.
import { describe, expect, it } from 'vitest';
import { serviceAreaPausedMessage } from '../src/utils/service-area-paused';

describe('serviceAreaPausedMessage', () => {
  it('reads the code at the top of the body or under error, and keeps the message', () => {
    expect(serviceAreaPausedMessage({ response: { status: 422, data: { code: 'SERVICE_AREA_PAUSED', message: 'Tạm dừng.' } } })).toBe('Tạm dừng.');
    expect(serviceAreaPausedMessage({ response: { status: 422, data: { error: { code: 'SERVICE_AREA_PAUSED', message: 'Tạm dừng 2.' } } } })).toBe('Tạm dừng 2.');
  });

  it('falls back to the agreed sentence without a message, and ignores other codes or plain errors', () => {
    expect(serviceAreaPausedMessage({ response: { status: 422, data: { code: 'SERVICE_AREA_PAUSED' } } })).toContain('tạm dừng nhận đơn sửa chữa mới');
    expect(serviceAreaPausedMessage({ response: { status: 422, data: { code: 'VALIDATION_FAILED', message: 'x' } } })).toBeNull();
    expect(serviceAreaPausedMessage(new Error('network'))).toBeNull();
    expect(serviceAreaPausedMessage(null)).toBeNull();
  });
});
