import { describe, expect, it } from 'vitest';
import { normalizeBooking, type BookingInvitation, type BookingInvitationStatus } from '../src/api/bookings.api';
import { invitedNextStep, invitedTechnicianRows } from '../src/utils/invited-technicians';

// FH-08: whom the customer waits for, from server data only; nobody is "assigned" before accepting.
const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const row = (id: string, status: BookingInvitationStatus, over: Partial<BookingInvitation> = {}): BookingInvitation => ({
  id: `i-${id}`, bookingId: 'b', priorityOrder: 1, status, invitedAt: at(-10), expiresAt: status === 'STANDBY' ? null : at(5),
  technician: { id, fullName: `Thợ ${id}`, avatarUrl: null, ratingAverage: null, ratingCount: 0, trades: [] }, ...over,
});
const read = (...rows: BookingInvitation[]) => invitedTechnicianRows(rows, NOW);

describe('invited technicians', () => {
  it('waiting comes first with its time, the backup is not invited yet, and the next step says so', () => {
    const rows = read(row('B', 'STANDBY', { priorityOrder: 2 }), row('A', 'PENDING'));
    expect(rows.map((item) => [item.status, item.text, item.expiresAt])).toEqual([
      ['waiting', 'Đang chờ Thợ A xác nhận', at(5)], ['standby', 'Dự phòng, chưa được mời', null],
    ]);
    expect(invitedNextStep(rows)).toContain('mời người dự phòng');
  });

  it('an invitation past its time reads as expired even before the server settles it', () => {
    const rows = read(row('A', 'PENDING', { expiresAt: at(-1) }));
    expect(rows[0]).toMatchObject({ status: 'expired', expiresAt: null });
    expect(invitedNextStep(rows)).toContain('Chưa có kỹ thuật viên nhận lịch');
  });

  it('keeps the newest invitation of each technician, drops withdrawn ones, and says nothing more after an acceptance', () => {
    expect(read(row('A', 'EXPIRED', { id: 'old', invitedAt: at(-60) }), row('A', 'PENDING'), row('C', 'CANCELLED')).map((item) => item.id)).toEqual(['i-A']);
    expect(invitedNextStep(read(row('A', 'ACCEPTED')))).toBe('');
    expect(read()).toEqual([]);
  });

  it('reads the technician tolerantly: a missing one leaves the invitation without a name', () => {
    const wire = (technician?: unknown) => normalizeBooking({ id: 'b', status: 'matching', invitations: [
      { id: 'i', bookingId: 'b', priorityOrder: 1, status: 'pending', invitedAt: at(-1), expiresAt: at(5), ...(technician === undefined ? {} : { technician }) },
    ] } as never).invitations!;
    for (const missing of [undefined, null, 'x', { id: 't' }]) {
      expect(wire(missing)[0]).not.toHaveProperty('technician');
      expect(invitedTechnicianRows(wire(missing), NOW)[0].text).toBe('Đang chờ kỹ thuật viên xác nhận');
    }
    expect(wire({ id: 't', fullName: 'Thợ', avatarUrl: 'javascript:x', phone: '090' })[0].technician)
      .toEqual({ id: 't', fullName: 'Thợ', avatarUrl: null, ratingAverage: null, ratingCount: 0, trades: [] });
  });
});
