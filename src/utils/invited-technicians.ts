import type { BookingInvitation } from '../api/bookings.api';

/** What the customer is told about one technician they are waiting for (FH-08). Only an acceptance is an acceptance. */
export interface InvitedTechnicianRow {
  id: string;
  name: string;
  avatarUrl: string | null;
  ratingText: string;
  tradesText: string;
  status: 'waiting' | 'standby' | 'declined' | 'expired' | 'accepted' | 'ended';
  text: string;
  /** Set only while an answer can still come. */
  expiresAt: string | null;
}

const ANONYMOUS = 'kỹ thuật viên';
const isPast = (value: string | null, now: number) => !!value && Date.parse(value) <= now;

function statusOf(invitation: BookingInvitation, now: number): InvitedTechnicianRow['status'] {
  switch (invitation.status) {
    case 'PENDING': return isPast(invitation.expiresAt, now) ? 'expired' : 'waiting';
    case 'STANDBY': return 'standby';
    case 'DECLINED': return 'declined';
    case 'EXPIRED': return 'expired';
    case 'ACCEPTED': return 'accepted';
    default: return 'ended';
  }
}

const ORDER: Record<InvitedTechnicianRow['status'], number> = { waiting: 0, accepted: 1, standby: 2, declined: 3, expired: 3, ended: 4 };

/** The newest invitation of each technician, whoever sent it: live ones first, then recent answers. */
export function invitedTechnicianRows(invitations: readonly BookingInvitation[] | undefined, now = Date.now()): InvitedTechnicianRow[] {
  const newest = new Map<string, BookingInvitation>();
  for (const invitation of [...(invitations ?? [])].sort((a, b) => Date.parse(b.invitedAt) - Date.parse(a.invitedAt))) {
    const key = invitation.technician?.id ?? invitation.id;
    if (!newest.has(key)) newest.set(key, invitation);
  }
  return [...newest.values()]
    .map((invitation) => ({ invitation, status: statusOf(invitation, now) }))
    // A withdrawn invitation answers nothing the customer asks.
    .filter(({ status }) => status !== 'ended')
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.invitation.priorityOrder - b.invitation.priorityOrder)
    .slice(0, 4)
    .map(({ invitation, status }) => {
      const person = invitation.technician;
      const name = person?.fullName || '';
      const text = {
        waiting: `Đang chờ ${name || ANONYMOUS} xác nhận`,
        standby: 'Dự phòng, chưa được mời',
        declined: 'Đã từ chối lời mời',
        expired: 'Chưa trả lời kịp, lời mời đã hết hạn',
        accepted: 'Đã nhận lịch',
        ended: '',
      }[status];
      return {
        id: invitation.id,
        name: name || 'Kỹ thuật viên',
        avatarUrl: person?.avatarUrl ?? null,
        ratingText: person && person.ratingAverage !== null && person.ratingCount > 0
          ? `${person.ratingAverage.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} (${person.ratingCount} đánh giá)` : '',
        tradesText: person?.trades.slice(0, 3).join(', ') ?? '',
        status,
        text,
        expiresAt: status === 'waiting' ? invitation.expiresAt : null,
      };
    });
}

/** What happens next, in one sentence; empty once someone accepted or when nobody was invited. */
export function invitedNextStep(rows: readonly InvitedTechnicianRow[]): string {
  if (!rows.length || rows.some((row) => row.status === 'accepted')) return '';
  if (rows.some((row) => row.status === 'waiting')) {
    return rows.some((row) => row.status === 'standby')
      ? 'Nếu lời mời bị từ chối hoặc hết hạn, FixHome mời người dự phòng.'
      : 'Nếu lời mời bị từ chối hoặc hết hạn, bạn chọn kỹ thuật viên khác.';
  }
  return rows.some((row) => row.status === 'standby')
    ? 'FixHome đang chuyển lời mời sang người dự phòng.'
    : 'Chưa có kỹ thuật viên nhận lịch. Bạn chọn kỹ thuật viên khác nhé.';
}
