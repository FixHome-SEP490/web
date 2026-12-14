import { describe, expect, it } from 'vitest';
import { projectTechnicianVisitDeviceStatus } from '../src/utils/technician-visit-device-status';

describe('technician visit device status', () => {
  it('uses a neutral label when an open child has no authorized detail', () => {
    expect(projectTechnicianVisitDeviceStatus('open', null)).toMatchObject({ label: 'Chưa cập nhật', outcome: false });
  });

  it('projects an official sent quotation before generic order progress', () => {
    expect(projectTechnicianVisitDeviceStatus('open', {
      status: 'EN_ROUTE',
      quotation: { status: 'SENT' },
    })).toMatchObject({ label: 'Chờ khách duyệt báo giá', tone: 'attention' });
  });

  it('shows a device of an arrived visit as waiting for its repair, not as travelling (bug 17)', () => {
    expect(projectTechnicianVisitDeviceStatus('open', { status: 'EN_ROUTE', arrivalVerified: true }).label).toBe('Đã đến, chờ sửa');
    expect(projectTechnicianVisitDeviceStatus('open', { status: 'EN_ROUTE', arrivalVerified: false }).label).toBe('Chưa cập nhật');
    expect(projectTechnicianVisitDeviceStatus('open', { status: 'UNDER_REPAIR', arrivalVerified: true }).label).toBe('Đang sửa');
  });

  it.each([
    ['succeeded', 'Đã sửa xong'],
    ['failed', 'Không sửa được'],
    ['quote_declined', 'Khách không duyệt báo giá'],
    ['cancelled', 'Đã huỷ'],
  ] as const)('keeps the group outcome %s visible over stale child data', (state, label) => {
    expect(projectTechnicianVisitDeviceStatus(state, { status: 'UNDER_REPAIR' })).toMatchObject({ label, outcome: true });
  });
});
