import type { TimelineStep } from '../components/FhTimeline.vue';
import type { WarrantyClaimView } from '../api/orders.api';
import { formatDateTimeVN } from './formatters';
import { chosenSessionLabel } from './warranty-schedule';

const AFTER_CONCLUSION = new Set(['in_progress', 'awaiting_customer', 'disputed', 'resolved', 'rejected']);

/**
 * What the customer follows on the warranty page, in the order it happens (the same chain the technician walks:
 * set out, arrive, before photos, conclusion, after photos, confirmation). The first step not done yet is the current one.
 */
export function warrantyTimelineSteps(claim: WarrantyClaimView): TimelineStep[] {
  const proof = claim.proof ?? null;
  const accepted = claim.status !== 'submitted';
  const rejected = claim.status === 'rejected';
  const closed = claim.status === 'resolved' || rejected;
  const rejectedEarly = rejected && !claim.inspection && !proof?.arrivedAt && !claim.visitCheckedInAt;
  const session = chosenSessionLabel(claim);
  const resolvedTimestamp = claim.resolvedAt ? formatDateTimeVN(claim.resolvedAt) : undefined;

  if (rejected) {
    const occurred: TimelineStep[] = [
      { key: 'submitted', label: 'Đã gửi yêu cầu bảo hành', timestamp: formatDateTimeVN(claim.submittedAt), completed: true },
    ];
    if (!rejectedEarly && (claim.inspection || proof?.enRouteAt || proof?.arrivedAt || claim.visitCheckedInAt || claim.inspectionScheduledAt)) {
      occurred.push({
        key: 'accepted',
        label: 'Kỹ thuật viên đã nhận lịch hẹn',
        note: session || claim.inspectionScheduledAt ? `Hẹn ${session || formatDateTimeVN(claim.inspectionScheduledAt!)}` : undefined,
        completed: true,
      });
    }
    if (proof?.enRouteAt) {
      occurred.push({
        key: 'en-route',
        label: 'Kỹ thuật viên đang trên đường đến',
        timestamp: formatDateTimeVN(proof.enRouteAt),
        completed: true,
      });
    }
    if (proof?.arrivedAt || (!proof && (claim.visitCheckedInAt || claim.inspection))) {
      occurred.push({
        key: 'arrived',
        label: 'Kỹ thuật viên đã đến nơi',
        timestamp: proof?.arrivedAt
          ? formatDateTimeVN(proof.arrivedAt)
          : claim.visitCheckedInAt
          ? formatDateTimeVN(claim.visitCheckedInAt)
          : undefined,
        note: proof?.arrivedAt && proof.distanceMeters !== null ? `Cách điểm hẹn khoảng ${Math.round(proof.distanceMeters / 10) * 10} m` : undefined,
        completed: true,
      });
    }
    if ((proof?.beforePhotos.length ?? 0) > 0) {
      occurred.push({ key: 'before', label: 'Ảnh hiện trường trước khi xử lý', completed: true });
    }
    if (claim.inspection) {
      occurred.push({ key: 'conclusion', label: 'Kết luận kiểm tra', completed: true });
    }
    occurred.push({ key: 'approval', label: 'Quản lý dịch vụ duyệt kết luận', completed: true });
    if ((proof?.afterPhotos.length ?? 0) > 0) {
      occurred.push({ key: 'after', label: 'Kỹ thuật viên đang bảo hành', note: 'Kèm ảnh sau khi bảo hành', completed: true });
    }
    occurred.push({
      key: 'done',
      label: 'Không được bảo hành',
      timestamp: resolvedTimestamp,
      completed: true,
      rejected: true,
    });
    return occurred.map((step) => ({ ...step, current: false }));
  }

  const steps: TimelineStep[] = [
    { key: 'submitted', label: 'Đã gửi yêu cầu bảo hành', timestamp: formatDateTimeVN(claim.submittedAt), completed: true },
    {
      key: 'accepted',
      label: accepted ? 'Kỹ thuật viên đã nhận lịch hẹn' : 'Chờ kỹ thuật viên nhận lịch hẹn',
      note: accepted && (session || claim.inspectionScheduledAt) ? `Hẹn ${session || formatDateTimeVN(claim.inspectionScheduledAt!)}` : undefined,
      completed: accepted,
    },
    { key: 'en-route', label: 'Kỹ thuật viên đang trên đường đến', timestamp: proof?.enRouteAt ? formatDateTimeVN(proof.enRouteAt) : undefined, completed: !!proof?.enRouteAt },
    {
      key: 'arrived',
      label: 'Kỹ thuật viên đã đến nơi',
      timestamp: proof?.arrivedAt ? formatDateTimeVN(proof.arrivedAt) : undefined,
      note: proof?.arrivedAt && proof.distanceMeters !== null ? `Cách điểm hẹn khoảng ${Math.round(proof.distanceMeters / 10) * 10} m` : undefined,
      completed: !!proof?.arrivedAt,
    },
    { key: 'before', label: 'Ảnh hiện trường trước khi xử lý', completed: (proof?.beforePhotos.length ?? 0) > 0 },
    { key: 'conclusion', label: 'Kết luận kiểm tra', completed: !!claim.inspection || AFTER_CONCLUSION.has(claim.status) },
    // The conclusion waits for the service manager (status "inspected"); only after approval does the technician work.
    { key: 'approval', label: 'Quản lý dịch vụ duyệt kết luận', completed: AFTER_CONCLUSION.has(claim.status) },
    { key: 'after', label: 'Kỹ thuật viên đang bảo hành', note: 'Kèm ảnh sau khi bảo hành', completed: (proof?.afterPhotos.length ?? 0) > 0 },
    { key: 'done', label: 'Hoàn tất bảo hành', timestamp: resolvedTimestamp, completed: claim.status === 'resolved' },
  ];
  // A visit without field proof (claims made before it, or with it switched off) has no on-the-way, photo or face
  // steps: showing them would never complete and would contradict what the technician sees.
  if (!proof) {
    const arrived = !!claim.visitCheckedInAt || AFTER_CONCLUSION.has(claim.status) || claim.status === 'inspected';
    const legacy = steps.filter((s) => ['submitted', 'accepted', 'conclusion', 'approval', 'done'].includes(s.key));
    legacy.splice(2, 0, { key: 'arrived', label: 'Kỹ thuật viên đã đến nơi', timestamp: claim.visitCheckedInAt ? formatDateTimeVN(claim.visitCheckedInAt) : undefined, completed: arrived });
    const open = closed ? -1 : legacy.findIndex((step) => !step.completed);
    return legacy.map((step, index) => ({ ...step, current: index === open }));
  }
  const firstOpen = closed ? -1 : steps.findIndex((step) => !step.completed);
  // Accepted but not set out yet: the customer is waiting on an accepted visit, not on a technician already moving.
  const waiting = proof && accepted && !proof.enRouteAt && claim.status === 'accepted';
  return steps.map((step, index) => ({ ...step, current: waiting ? step.key === 'accepted' : index === firstOpen }));
}
