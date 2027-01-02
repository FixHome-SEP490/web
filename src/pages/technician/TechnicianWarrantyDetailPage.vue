<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, CalendarClock, Camera, Check, ChevronRight, ClipboardCheck, CircleCheck, MapPin, MapPinCheck, Navigation, Package, Trash2, User, X } from 'lucide-vue-next';
import { FhButton, FhSkeleton, FhStatusPill } from '../../components';
import TechnicianWarrantyActionModal, {
  type WarrantyActionMode,
} from '../../components/technician/TechnicianWarrantyActionModal.vue';
import TechnicianJobStepper, { type JobStepperStep } from '../../components/technician/TechnicianJobStepper.vue';
import CameraCapture from '../../components/technician/CameraCapture.vue';
import WarrantyContactActions from '../../components/technician/WarrantyContactActions.vue';
import TechnicianWarrantyReportModal, { type WarrantyReportMode } from '../../components/technician/TechnicianWarrantyReportModal.vue';
import WarrantyPartRecordsModal from '../../components/WarrantyPartRecordsModal.vue';
import { warrantyClaimsApi, type StaffWarrantyClaim, type WarrantyEvidenceItem, type WarrantyFaceChallenge } from '../../api/warranty-claims.api';
import { ordersApi, coverageKindLabel, describeCoverage, type WarrantyCoverageRecord } from '../../api/orders.api';
import { getHttpStatus } from '../../api/client';
import { getSupportErrorMessage } from '../console/support-cases.utils';
import { useCacheUpdates } from '../../composables/useCachedQuery';
import { checkInClaim, startWarrantyLocationPing } from '../../composables/useWarrantyCheckIn';
import { PositionUnavailableError } from '../../utils/best-position';
import { onOrderChange, onResync, whileOffline } from '../../services/live-updates';
import { affectedBy } from '../../lib/query-keys';
import { formatDateTimeVN } from '../../utils/formatters';
import { vnDateString } from '../../utils/vn-time';
import { canDepartNow } from '../../utils/booking-session';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import WarrantyNextStep from '../../components/WarrantyNextStep.vue';
import WarrantyPartReplacement from '../../components/technician/WarrantyPartReplacement.vue';
import { replaceableParts } from '../../utils/warranty-part-replacement';
import {
  claimToneToPillStatus,
  coverageStanding,
  technicianClaimDisplayMeta,
  technicianNextStep,
  inspectionResultLabels,
  notCoveredReasonLabels,
  proposeNotice,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

const route = useRoute();
const router = useRouter();
const cache = useCacheUpdates();

const claim = ref<StaffWarrantyClaim | null>(null);
const loading = ref(true);
const error = ref('');
const gone = ref(false);
const busy = ref(false);
const notice = ref<{ type: 'success' | 'error'; text: string } | null>(null);
const modalMode = ref<WarrantyActionMode | null>(null);
const previewPhoto = ref<{ url: string; label: string } | null>(null);
const reportMode = ref<WarrantyReportMode | null>(null);

const claimId = computed(() => String(route.params.id));
const meta = computed(() => (claim.value ? technicianClaimDisplayMeta(claim.value) : null));
const checkedIn = computed(() => claim.value?.visit?.status === 'checked_in');
const proof = computed(() => claim.value?.visit?.proof ?? null);
const proofRequired = computed(() => !!proof.value?.proofRequired);
const evidences = ref<WarrantyEvidenceItem[]>([]);
const orderCoverages = ref<WarrantyCoverageRecord[]>([]);
// A line is marked once the technician named it at the inspection; a claim filed before that change shows the line the customer picked.
const isFaultyLine = (coverageId: string) => (claim.value?.coveredCoverages?.length
  ? claim.value.coveredCoverages.some((line) => line.id === coverageId)
  : coverageId === claim.value?.coverage?.id);
const cameraOpen = ref<null | { kind: 'face-plain' | 'face-challenge' | 'before' | 'after'; title: string }>(null);
const cameraKey = ref(0);
const pendingFace = ref<{ challenge: WarrantyFaceChallenge; plainFile: File | null } | null>(null);
const CHALLENGE_TITLES: Record<string, string> = {
  turn_left: 'Bước 2: Quay mặt sang trái rồi chụp',
  turn_right: 'Bước 2: Quay mặt sang phải rồi chụp',
  look_up: 'Bước 2: Ngẩng mặt lên trên rồi chụp',
  look_down: 'Bước 2: Cúi mặt xuống dưới rồi chụp',
};
const stepperSteps = computed<JobStepperStep[]>(() => {
  const c = claim.value;
  if (!c) return [];
  const p = proof.value;
  const needsProof = !!p?.proofRequired;

  const stepLast = ['resolved', 'rejected'].includes(c.status);
  const stepAfter = stepLast || ['awaiting_customer', 'disputed'].includes(c.status);
  const stepWait = stepAfter || c.status === 'in_progress';
  const stepInspect = stepWait || c.status === 'inspected';
  const stepArrived = stepInspect || checkedIn.value;
  const stepEnRoute = stepArrived || !!p?.enRouteAt;
  // Accepted, but the technician cannot set out yet (it opens an hour before the appointment): still "accepted", not "on the way".
  const stepAccepted = stepEnRoute || (c.status !== 'submitted' && (!needsProof || departOpen.value));

  const arriveLabel = needsProof ? 'Đến nơi (GPS + khuôn mặt)' : 'Đến nơi';
  const inspectLabel = needsProof ? 'Ảnh trước và đề xuất kết luận' : 'Kiểm tra và đề xuất kết luận';
  const steps = [
    { n: 1, label: c.status === 'submitted' ? 'Nhận yêu cầu và hẹn lịch' : 'Đã nhận lịch hẹn', ready: stepAccepted },
    { n: 2, label: 'Di chuyển', ready: stepEnRoute },
    { n: 3, label: arriveLabel, ready: stepArrived },
    { n: 4, label: inspectLabel, ready: stepInspect },
    { n: 5, label: 'Chờ quản lý duyệt', ready: stepWait },
    { n: 6, label: 'Đang bảo hành và ảnh sau', ready: stepAfter },
    { n: 7, label: 'Khách xác nhận', ready: stepLast },
  ];
  let markedCurrent = false;
  return steps.map((s) => {
    if (s.ready) return { n: s.n, label: s.label, state: 'done' as const };
    if (!markedCurrent) { markedCurrent = true; return { n: s.n, label: s.label, state: 'current' as const }; }
    return { n: s.n, label: s.label, state: 'todo' as const };
  });
});
// Same rules as the app: "cannot fix" once inspected or re-servicing (once only); "cannot come" before setting out or checking in.
const canReportUnfixable = computed(() => !!claim.value && ['inspected', 'in_progress'].includes(claim.value.status) && !claim.value.unfixableReportedAt);
const canReportUnavailable = computed(() => {
  const c = claim.value;
  return !!c && ['submitted', 'accepted'].includes(c.status) && !c.unavailableReview && !c.customerSlotRequired
    && c.visit?.status !== 'checked_in' && !c.visit?.proof?.enRouteAt;
});
/** What the technician waits for once the claim left their hands (instead of a fixed "waiting for the customer"). */
const waitingText = computed(() => {
  const c = claim.value;
  if (!c) return '';
  if (c.status === 'awaiting_customer') {
    if (c.customerResponse === 'agreed') return 'Khách đã đồng ý. Đang chờ quản lý dịch vụ đóng yêu cầu.';
    return c.awaitingPrompt === 'conclusion' ? 'Quản lý đã chốt kết luận. Đang chờ khách phản hồi.' : 'Đã báo hoàn tất. Đang chờ khách xác nhận.';
  }
  return 'Đang chờ phản hồi.';
});
// Names for the lines and parts named in the conclusion: the order's warranty lines, then the coverages, then the part records.
// "Hồ sơ linh kiện" of the order: counted from the claim, the records load when it opens (same as the app).
const partRecordsOpen = ref(false);
const partRecordCounts = computed(() => {
  const unique = [...new Map([...(claim.value?.originalPartRecords ?? []), ...(claim.value?.replacedPartRecords ?? [])].map((part) => [part.id, part])).values()];
  const installed = unique.filter((part) => part.status === 'installed').length;
  const replaced = unique.filter((part) => part.status === 'replaced').length;
  const sub = [installed ? `${installed} đã lắp` : '', replaced ? `${replaced} đã thay` : ''].filter(Boolean).join(' · ');
  return { total: installed + replaced, sub };
});
const partsOfJob = computed(() => [...(claim.value?.originalPartRecords ?? []), ...(claim.value?.replacedPartRecords ?? [])]);
function laborLineName(id: string): string {
  return claim.value?.order.warrantyLines?.find((line) => line.id === id)?.name
    ?? (() => { const cov = orderCoverages.value.find((item) => item.id === id); return cov ? describeCoverage(cov).itemDescription : null; })()
    ?? claim.value?.coveredCoverages?.find((line) => line.id === id)?.itemDescription
    ?? 'Hạng mục công';
}
const sentFindings = computed(() => (claim.value?.visit?.lineFindings ?? []).map((finding) => ({
  key: `${finding.kind}:${finding.id}`,
  label: `${finding.kind === 'labor' ? 'Công' : 'Linh kiện'}: ${finding.kind === 'labor' ? laborLineName(finding.id) : partsOfJob.value.find((part) => part.id === finding.id)?.name ?? 'Linh kiện'}`,
  reason: finding.reason,
  photos: finding.evidenceRefs ?? [],
})));
const sentFaultyParts = computed(() => (claim.value?.visit?.faultyPartIds ?? []).map((id) => partsOfJob.value.find((part) => part.id === id)?.name ?? 'Linh kiện'));
const sentCompletions = computed(() => (claim.value?.visit?.lineCompletions ?? []).map((line) => ({
  id: line.id,
  label: `Công: ${laborLineName(line.id)}`,
  notes: line.notes,
  photos: line.evidenceRefs ?? [],
})));
const reportedDone = computed(() => !!claim.value?.visit?.reServiceNotes || !!claim.value?.visit?.reServiceEvidenceRefs?.length || sentCompletions.value.length > 0);
function onReportDone() {
  const mode = reportMode.value;
  reportMode.value = null;
  cache.markChanged(affectedBy.warrantyChange);
  notice.value = { type: 'success', text: mode === 'unfixable' ? 'Đã báo không khắc phục được. Quản lý dịch vụ sẽ xem xét.' : 'Đã gửi lý do cho quản lý dịch vụ.' };
  void reloadClaim().catch(() => undefined);
}
const beforeEvidences = computed(() => evidences.value.filter((e) => e.type === 'before'));
const afterEvidences = computed(() => evidences.value.filter((e) => e.type === 'after'));
const canCaptureBefore = computed(
  () =>
    claim.value?.status === 'accepted' &&
    (checkedIn.value || (!!proof.value?.arrivalVerifiedAt && !!proof.value?.faceClearedAt)),
);
const beforePhotoMissing = computed(() => Math.max(proof.value?.beforeCount ?? 0, beforeEvidences.value.length) < 1);
const afterPhotoMissing = computed(() => Math.max(proof.value?.afterCount ?? 0, afterEvidences.value.length) < 1);
// Like a booking, setting out opens an hour before the appointment; until then the button waits and says when.
const nowTick = ref(Date.now());
const nowTimer = setInterval(() => { nowTick.value = Date.now(); }, 30_000);
onBeforeUnmount(() => clearInterval(nowTimer));
const departOpen = computed(() => canDepartNow(proof.value?.departAvailableAt, nowTick.value));
const departHint = computed(() => (!departOpen.value && proof.value?.departAvailableAt ? `Được xuất phát từ ${formatDateTimeVN(proof.value.departAvailableAt)}.` : ''));

/** What to do right now at the visit; falls back to the generic next step outside the field-proof part. */
const nextStep = computed(() => {
  const c = claim.value;
  const p = proof.value;
  if (!c) return null;
  if (c.status !== 'accepted' || !p?.proofRequired) return technicianNextStep(c);
  const step = (title: string, text: string, tone: 'repair' | 'warning' = 'repair') => ({ title, text, tone, urgent: false });
  if (!p.enRouteAt) return step('Bắt đầu di chuyển', 'Bấm khi bạn xuất phát tới nhà khách. Khách sẽ thấy bạn đang đến trên bản đồ.');
  if (!p.arrivalVerifiedAt) {
    return p.arrivalResult === 'out_of_geofence' || p.arrivalResult === 'low_accuracy'
      ? step('Chưa xác nhận được vị trí', p.arrivalResult === 'low_accuracy' ? 'Tín hiệu GPS chưa đủ chính xác, hãy thử lại.' : `Chưa ở đúng địa chỉ${p.distanceMeters != null ? `, đang cách khoảng ${Math.round(p.distanceMeters)} m` : ''}.`, 'warning')
      : step('Xác nhận đã đến nơi', 'Đến đúng địa chỉ khách rồi bấm xác nhận. Hệ thống kiểm tra GPS của bạn so với địa chỉ.');
  }
  if (!checkedIn.value && !p.faceClearedAt) {
    if (p.faceStatus === 'pending') return step('Chờ quản lý xác nhận khuôn mặt', 'Ảnh khuôn mặt của bạn chưa khớp hoàn toàn ảnh đăng ký. Quản lý dịch vụ đang xem xét.');
    if (p.faceStatus === 'rejected') return step('Chụp lại khuôn mặt', 'Ảnh trước chưa được xác nhận. Hãy chụp lại trực tiếp, đủ sáng, bỏ khẩu trang và kính.', 'warning');
    return step('Chụp khuôn mặt xác minh', 'Đã xác nhận đúng địa chỉ. Chụp khuôn mặt (làm theo hướng dẫn trên camera) để tiếp tục.');
  }
  if (beforePhotoMissing.value) return step('Chụp ảnh hiện trường trước kiểm tra', 'Chụp ít nhất 1 ảnh tình trạng thiết bị trước khi kiểm tra để mở khóa bước gửi kết luận.');
  return step('Gửi kết luận kiểm tra', 'Đã đủ bằng chứng tại hiện trường. Mô tả kết quả kiểm tra rồi gửi cho quản lý duyệt.');
});
const hasMobilePrimaryAction = computed(() => {
  const c = claim.value;
  if (!c) return false;
  if (c.status === 'submitted' || c.status === 'in_progress') return true;
  if (c.status !== 'accepted') return false;
  if (proofRequired.value && proof.value) {
    if (!proof.value.enRouteAt) return true;
    if (!proof.value.arrivalVerifiedAt) return true;
    if (!checkedIn.value && !proof.value.faceClearedAt) return proof.value.faceStatus !== 'pending';
    return true;
  }
  return true;
});

async function loadEvidences() {
  if (!claim.value?.visit?.proof?.proofRequired) {
    evidences.value = [];
    return;
  }
  try {
    evidences.value = await warrantyClaimsApi.listEvidence(claimId.value);
  } catch {
    /* keep existing gallery if transient read fails */
  }
}
// Reads may answer out of order: an older one must not bring back what a newer one no longer holds.
let latestClaimRead = 0;
async function reloadClaim() {
  const read = ++latestClaimRead;
  const fresh = await warrantyClaimsApi.get(claimId.value).catch((reason: unknown) => {
    if (read === latestClaimRead) throw reason;
    return null;
  });
  if (!fresh || read !== latestClaimRead) return;
  claim.value = fresh;
  await loadEvidences();
}
const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2';

async function loadCoverages() {
  const orderId = claim.value?.order?.id;
  if (!orderId) {
    orderCoverages.value = [];
    return;
  }
  try {
    const rows = await ordersApi.getOrderWarranties(orderId);
    orderCoverages.value = Array.isArray(rows) ? rows : [];
  } catch {
    /* keep existing coverages if endpoint is unavailable */
  }
}

async function load() {
  loading.value = true;
  error.value = '';
  gone.value = false;
  try {
    claim.value = await warrantyClaimsApi.get(claimId.value);
    await Promise.all([loadEvidences(), loadCoverages()]);
  } catch (reason) {
    claim.value = null;
    if ([403, 404].includes(getHttpStatus(reason) ?? 0)) gone.value = true;
    else error.value = getSupportErrorMessage(reason, 'Không thể tải yêu cầu bảo hành. Vui lòng thử lại.');
  } finally {
    loading.value = false;
  }
}

// Only parts were named faulty: the server then covers every labour line of the order, none of which is the fault.
const partFaultOnly = computed(() => claim.value?.visit?.proposedResult === 'covered_part' && !!claim.value.visit.faultyPartIds?.length);
const canReplaceParts = computed(() => !!claim.value && replaceableParts(claim.value).length > 0);
/** A new part was recorded: the claim read again no longer lists the old one as installed. */
function onPartReplaced(updated: StaffWarrantyClaim) {
  cache.markChanged(affectedBy.warrantyChange);
  claim.value = updated;
  notice.value = { type: 'success', text: 'Đã ghi hồ sơ linh kiện mới.' };
}

function onDone(updated: StaffWarrantyClaim) {
  const mode = modalMode.value;
  modalMode.value = null;
  cache.markChanged(affectedBy.warrantyChange);
  if (updated.technician === null) {
    // Handed back to the manager: it no longer belongs to this technician.
    void router.replace({ name: 'tech-warranty' });
    return;
  }
  claim.value = updated;
  notice.value = {
    type: 'success',
    text:
      mode === 'propose'
        ? proposeNotice(updated)
        : 'Đã cập nhật yêu cầu bảo hành.',
  };
}

async function depart() {
  if (!claim.value || busy.value) return;
  busy.value = true;
  notice.value = null;
  try {
    await warrantyClaimsApi.depart(claim.value.id);
    cache.markChanged(affectedBy.warrantyChange);
    await reloadClaim();
    notice.value = { type: 'success', text: 'Đã báo khách bạn đang di chuyển.' };
  } catch (reason) {
    notice.value = { type: 'error', text: getSupportErrorMessage(reason, 'Chưa bắt đầu di chuyển được. Vui lòng thử lại.') };
  } finally {
    busy.value = false;
  }
}

async function checkIn() {
  if (!claim.value || busy.value) return;
  busy.value = true;
  notice.value = null;
  try {
    const updated = await checkInClaim(claim.value);
    cache.markChanged(affectedBy.warrantyChange);
    claim.value = updated;
    const updatedProof = updated.visit?.proof;
    if (updatedProof?.proofRequired && !updatedProof.arrivalVerifiedAt) {
      notice.value = {
        type: 'error',
        text:
          updatedProof.arrivalResult === 'low_accuracy'
            ? 'Tín hiệu GPS chưa đủ chính xác. Hãy bật định vị chính xác cao rồi thử lại.'
            : updatedProof.distanceMeters !== null
              ? `Vị trí hiện tại cách địa chỉ khách khoảng ${Math.round(updatedProof.distanceMeters)} m. Hãy đến gần hơn rồi thử lại.`
              : 'Bạn chưa ở trong phạm vi địa chỉ khách. Hãy đến gần hơn rồi thử lại.',
      };
    } else {
      notice.value = {
        type: 'success',
        text: updatedProof?.proofRequired ? 'Đã xác nhận GPS tại điểm hẹn. Tiếp theo hãy chụp khuôn mặt.' : 'Đã xác nhận bạn có mặt tại nơi kiểm tra.',
      };
    }
  } catch (reason) {
    notice.value = {
      type: 'error',
      text: reason instanceof PositionUnavailableError ? reason.message : getSupportErrorMessage(reason, 'Chưa xác nhận được kết quả. Vui lòng tải lại trước khi thực hiện lại.'),
    };
  } finally {
    busy.value = false;
  }
}

async function startFaceCapture() {
  if (!claim.value || busy.value) return;
  busy.value = true;
  notice.value = null;
  try {
    const challenge = await warrantyClaimsApi.getFaceChallenge(claim.value.id);
    pendingFace.value = { challenge, plainFile: null };
    cameraKey.value += 1;
    cameraOpen.value = { kind: 'face-plain', title: challenge.challenge ? 'Bước 1: Nhìn thẳng vào camera' : 'Chụp khuôn mặt check-in' };
  } catch (reason) {
    notice.value = { type: 'error', text: getSupportErrorMessage(reason, 'Không mở được camera xác minh khuôn mặt.') };
  } finally {
    busy.value = false;
  }
}

function openEvidenceCamera(kind: 'before' | 'after') {
  if (!claim.value || busy.value) return;
  notice.value = null;
  cameraKey.value += 1;
  cameraOpen.value = {
    kind,
    title: kind === 'before' ? 'Chụp ảnh hiện trường trước kiểm tra' : 'Chụp ảnh sau khi bảo hành',
  };
}

function closeCamera() {
  cameraOpen.value = null;
  pendingFace.value = null;
}

async function onCameraCapture(captured: File | File[]) {
  const file = Array.isArray(captured) ? captured[0] : captured;
  const current = cameraOpen.value;
  if (!claim.value || !current || !file) {
    closeCamera();
    return;
  }
  if (current.kind === 'face-plain' && pendingFace.value?.challenge.challenge) {
    const code = pendingFace.value.challenge.challenge;
    pendingFace.value = { ...pendingFace.value, plainFile: file };
    cameraKey.value += 1;
    cameraOpen.value = { kind: 'face-challenge', title: CHALLENGE_TITLES[code] ?? 'Làm theo hướng dẫn' };
    return;
  }
  const faceState = pendingFace.value;
  closeCamera();
  busy.value = true;
  notice.value = null;
  try {
    if (current.kind === 'face-plain') {
      const res = await warrantyClaimsApi.uploadFace(claim.value.id, file);
      notice.value = { type: 'success', text: res.reviewStatus === 'pending' ? 'Ảnh đang chờ Quản lý dịch vụ xét duyệt.' : 'Đã xác minh khuôn mặt thành công.' };
    } else if (current.kind === 'face-challenge' && faceState?.plainFile) {
      const res = await warrantyClaimsApi.uploadFace(claim.value.id, faceState.plainFile, {
        challengeFile: file,
        challengeToken: faceState.challenge.token,
      });
      notice.value = { type: 'success', text: res.reviewStatus === 'pending' ? 'Ảnh đang chờ Quản lý dịch vụ xét duyệt.' : 'Đã xác minh khuôn mặt thành công.' };
    } else if (current.kind === 'before' || current.kind === 'after') {
      await warrantyClaimsApi.uploadEvidence(claim.value.id, current.kind, file);
      notice.value = { type: 'success', text: current.kind === 'before' ? 'Đã lưu ảnh hiện trường trước kiểm tra.' : 'Đã lưu ảnh sau bảo hành.' };
    }
    cache.markChanged(affectedBy.warrantyChange);
    await reloadClaim();
  } catch (reason) {
    notice.value = { type: 'error', text: getSupportErrorMessage(reason, 'Tải ảnh thất bại. Vui lòng chụp lại.') };
  } finally {
    busy.value = false;
  }
}

async function removeEvidence(evidenceId: string) {
  if (!claim.value || busy.value) return;
  busy.value = true;
  notice.value = null;
  try {
    await warrantyClaimsApi.deleteEvidence(claim.value.id, evidenceId);
    cache.markChanged(affectedBy.warrantyChange);
    await reloadClaim();
  } catch (reason) {
    notice.value = { type: 'error', text: getSupportErrorMessage(reason, 'Không xóa được ảnh. Vui lòng thử lại.') };
  } finally {
    busy.value = false;
  }
}

onMounted(load);

// Real-time (PO 18/10/2026): the claim is read again quietly when its order changes, not while a command or the form is open.
async function reloadQuietly() {
  if (busy.value || loading.value || modalMode.value) return;
  try {
    await reloadClaim();
  } catch (reason) {
    // No longer theirs to read: the page must not keep the customer's details on screen.
    if ([403, 404].includes(getHttpStatus(reason) ?? 0)) {
      claim.value = null;
      gone.value = true;
    }
    /* anything else: the next event, reconnect or poll reads again */
  }
}
let stopLive: () => void = () => {};
watch(
  () => claim.value?.order.id,
  (orderId) => {
    stopLive();
    stopLive = orderId ? onOrderChange(orderId, () => void reloadQuietly()) : () => {};
  },
  { immediate: true },
);
const stopResync = onResync(() => void reloadQuietly());
const stopOffline = whileOffline(() => void reloadQuietly(), 30_000);
let stopPing: () => void = () => {};
watch(
  () => [claim.value?.id, proof.value?.proofRequired, proof.value?.enRouteAt, proof.value?.arrivalVerifiedAt] as const,
  ([id, req, enRoute, arrived]) => {
    stopPing();
    stopPing = id && req && enRoute && !arrived ? startWarrantyLocationPing(id) : () => {};
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  stopLive();
  stopResync();
  stopOffline();
  stopPing();
});
</script>

<template>
  <div class="w-full mx-auto space-y-5" :class="hasMobilePrimaryAction && !loading && !gone && !error ? 'pb-24 sm:pb-0' : ''">
    <router-link
      :to="{ name: 'tech-warranty' }"
      class="animate-slide-up inline-flex h-9 items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-ink-900 transition-colors duration-150 rounded-lg"
      :class="focusRing"
    >
      <ArrowLeft :size="16" aria-hidden="true" /> Bảo hành
    </router-link>

    <Transition name="fh-fade-slide">
      <p
        v-if="notice"
        :role="notice.type === 'success' ? 'status' : 'alert'"
        class="p-3.5 rounded-xl text-sm border"
        :class="notice.type === 'success' ? 'bg-success-50 border-success-200 text-success-800' : 'bg-danger-50 border-danger-200 text-danger-700'"
      >{{ notice.text }}</p>
    </Transition>

    <!-- Loading: 2-column shape mirroring Technician detail layout -->
    <div v-if="loading" class="space-y-4" aria-busy="true" aria-label="Đang tải yêu cầu bảo hành">
      <div class="rounded-2xl border border-ink-200 bg-white p-5 space-y-2.5">
        <FhSkeleton width="55%" height="26px" />
        <FhSkeleton width="35%" height="16px" />
      </div>
      <div class="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,.9fr)] lg:items-start">
        <div class="space-y-4">
          <div class="bg-white rounded-2xl border border-ink-200 p-5 sm:p-6 space-y-3">
            <FhSkeleton width="40%" height="18px" />
            <FhSkeleton height="16px" :count="3" />
          </div>
          <div class="bg-white rounded-2xl border border-ink-200 p-5 sm:p-6 space-y-3">
            <FhSkeleton width="35%" height="18px" />
            <FhSkeleton height="16px" :count="3" />
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-ink-200 p-5 space-y-3">
          <FhSkeleton width="60%" height="20px" />
          <FhSkeleton height="44px" width="100%" rounded="md" />
        </div>
      </div>
    </div>

    <div v-else-if="gone" class="animate-slide-up text-center py-14 px-6 bg-white rounded-2xl border border-ink-200 shadow-(--shadow-e1) space-y-3" data-testid="warranty-claim-gone">
      <h2 class="text-base font-semibold text-ink-900">Yêu cầu bảo hành này không còn thuộc về bạn</h2>
      <p class="text-sm text-ink-500">Có thể quản lý dịch vụ đã phân công lại.</p>
      <FhButton variant="secondary" size="sm" @click="router.replace({ name: 'tech-warranty' })">Về danh sách bảo hành</FhButton>
    </div>

    <div v-else-if="error" role="alert" class="animate-slide-up p-4 rounded-2xl bg-danger-50 border border-danger-200 text-sm text-danger-700 flex flex-wrap items-center justify-between gap-3">
      <span>{{ error }}</span>
      <FhButton variant="secondary" size="sm" class="h-10" @click="load">Thử lại</FhButton>
    </div>

    <article v-else-if="claim && meta" class="animate-slide-up-delay-1 space-y-5 text-sm" data-testid="warranty-claim-detail">
      <!-- Header Summary Card aligned with TechnicianJobDetailPage -->
      <header class="overflow-hidden rounded-2xl border border-ink-200/75 bg-white shadow-(--shadow-e1)">
        <div class="relative min-h-[6.5rem] overflow-hidden border-b border-ink-100/80 bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-4 sm:px-6 sm:py-5">
          <div
            class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-36 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
            aria-hidden="true"
          >
            <img
              :src="'/images/ui/warranty-shield.png'"
              alt=""
              data-testid="tech-warranty-detail-artwork"
              class="h-20 w-20 sm:h-24 sm:w-24 object-contain object-center p-1.5"
              loading="lazy"
            />
          </div>
          <div class="relative z-10 flex flex-wrap items-start justify-between gap-3 sm:pr-32">
            <div class="flex items-start gap-3.5 min-w-0 flex-1">
              <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-brand-50/70 border border-brand-100/80 flex items-center justify-center shrink-0 p-1.5 overflow-hidden">
                <img
                  :src="getServiceArtworkUrl({ name: claim.order.serviceName })"
                  :alt="claim.order.serviceName"
                  class="h-full w-full object-contain select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <div class="min-w-0 flex-1">
                <h1 class="font-bold text-xl sm:text-2xl text-ink-900 leading-snug text-balance">{{ claim.order.serviceName || 'Bảo hành dịch vụ' }}</h1>
                <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-500">
                  <router-link :to="`/tech/jobs/${claim.order.id}`" class="font-num font-medium text-ink-600 hover:text-brand-700 whitespace-nowrap rounded" :class="focusRing">#{{ claim.order.code }}</router-link>
                  <span aria-hidden="true">·</span>
                  <span>Gửi <span class="font-num whitespace-nowrap">{{ vnDateString(claim.submittedAt) }}</span></span>
                  <template v-if="chosenSessionLabel(claim) || claim.visit?.scheduledAt">
                    <span aria-hidden="true">·</span>
                    <span class="font-num font-medium text-brand-700 whitespace-nowrap">{{ chosenSessionLabel(claim) || formatDateTimeVN(claim.visit!.scheduledAt!) }}</span>
                  </template>
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <FhStatusPill :status="claimToneToPillStatus(meta.tone)" :label="meta.label" />
              <span v-if="claim.submittedAfterExpiry" class="inline-flex items-center h-[24px] px-2 rounded-[var(--radius-sm)] bg-warning-50 text-xs font-medium text-warning-800 whitespace-nowrap">Gửi sau hạn bảo hành</span>
            </div>
          </div>
        </div>

        <div class="px-5 py-3.5 sm:px-6 bg-white">
          <div class="flex flex-col sm:flex-row sm:items-center gap-x-5 gap-y-1.5 text-sm text-ink-700">
            <p class="flex items-center gap-1.5 font-medium text-ink-900">
              <User :size="15" class="shrink-0 text-ink-500" aria-hidden="true" />
              <span>{{ claim.order.customerName }}</span>
              <span v-if="claim.order.customerPhone" class="font-num text-ink-600 font-normal whitespace-nowrap">· {{ claim.order.customerPhone }}</span>
            </p>
            <p class="flex items-start gap-1.5 text-ink-600 min-w-0">
              <MapPin :size="15" class="shrink-0 text-ink-500 mt-0.5" aria-hidden="true" />
              <span class="text-pretty">{{ claim.order.addressSummary }}</span>
            </p>
          </div>
        </div>
      </header>

      <!-- 2-Column Workspace aligned with TechnicianJobDetailPage -->
      <section v-if="stepperSteps.length" class="bg-white rounded-2xl border border-ink-200/80 p-5 shadow-(--shadow-e1)" data-testid="warranty-proof-stepper">
        <TechnicianJobStepper :steps="stepperSteps" />
      </section>
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,.9fr)] gap-5 items-start">
        <!-- Left Main Details -->
        <div class="min-w-0 space-y-5">

          <!-- Yêu cầu của khách -->
          <section class="bg-white rounded-2xl border border-ink-200/80 p-5 sm:p-6 shadow-(--shadow-e1) space-y-3.5">
            <h2 class="text-base font-semibold text-ink-900">Yêu cầu của khách</h2>
            <p class="whitespace-pre-line rounded-xl bg-ink-50/80 border border-ink-200/70 p-4 text-ink-800 leading-relaxed text-pretty">{{ claim.description }}</p>
            <div v-if="claim.evidenceRefs?.length" class="flex flex-wrap gap-2.5 pt-1">
              <button
                v-for="(url, idx) in claim.evidenceRefs"
                :key="url"
                type="button"
                class="group w-20 h-20 rounded-xl overflow-hidden bg-ink-50"
                :class="focusRing"
                :aria-label="`Xem ảnh khách hàng gửi kèm ${idx + 1}`"
                @click="previewPhoto = { url, label: `Ảnh khách hàng gửi kèm (${idx + 1})` }"
              >
                <img :src="url" alt="Ảnh khách hàng gửi kèm" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
              </button>
            </div>
          </section>

          <!-- Camera-only field proof BEFORE / AFTER when proofRequired (kept at top when active so it stays easy to reach) -->
          <section
            v-if="proofRequired && (canCaptureBefore || checkedIn || claim.status === 'in_progress' || beforeEvidences.length || afterEvidences.length)"
            class="bg-white rounded-2xl border border-ink-200/80 p-5 sm:p-6 shadow-(--shadow-e1) space-y-4"
            data-testid="warranty-proof-evidence-card"
          >
            <h2 class="text-base font-semibold text-ink-900">Ảnh hiện trường (chụp trực tiếp)</h2>
            <div v-if="canCaptureBefore || checkedIn || beforeEvidences.length" class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-xs font-semibold text-ink-700">Ảnh trước kiểm tra ({{ beforeEvidences.length }})</p>
                <FhButton v-if="canCaptureBefore" variant="secondary" size="sm" :disabled="busy" @click="openEvidenceCamera('before')">
                  <Camera :size="15" aria-hidden="true" /> Chụp ảnh trước kiểm tra
                </FhButton>
              </div>
              <div v-if="beforeEvidences.length" class="flex flex-wrap gap-2.5">
                <div v-for="(item, idx) in beforeEvidences" :key="item.id" class="relative">
                  <button
                    type="button"
                    class="group block w-20 h-20 rounded-xl overflow-hidden bg-ink-50"
                    :class="focusRing"
                    :aria-label="`Xem ảnh trước kiểm tra ${idx + 1}`"
                    @click="previewPhoto = { url: item.url, label: `Ảnh trước kiểm tra (${idx + 1})` }"
                  >
                    <img :src="item.url" alt="Ảnh trước kiểm tra" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
                  </button>
                  <button
                    v-if="canCaptureBefore"
                    type="button"
                    aria-label="Xóa ảnh trước kiểm tra"
                    class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-danger-600 text-white flex items-center justify-center shadow"
                    :disabled="busy"
                    @click="removeEvidence(item.id)"
                  >
                    <Trash2 :size="12" />
                  </button>
                </div>
              </div>
              <p v-else class="text-xs text-warning-800">Chưa có ảnh trước kiểm tra. Hãy chụp ít nhất 1 ảnh bằng camera.</p>
            </div>
            <div v-if="claim.status === 'in_progress' || afterEvidences.length" class="space-y-2.5 border-t border-ink-100 pt-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-xs font-semibold text-ink-700">Ảnh sau khi bảo hành ({{ afterEvidences.length }})</p>
                <FhButton v-if="claim.status === 'in_progress'" variant="secondary" size="sm" :disabled="busy" @click="openEvidenceCamera('after')">
                  <Camera :size="15" aria-hidden="true" /> Chụp ảnh sau bảo hành
                </FhButton>
              </div>
              <div v-if="afterEvidences.length" class="flex flex-wrap gap-2.5">
                <div v-for="(item, idx) in afterEvidences" :key="item.id" class="relative">
                  <button
                    type="button"
                    class="group block w-20 h-20 rounded-xl overflow-hidden bg-ink-50"
                    :class="focusRing"
                    :aria-label="`Xem ảnh sau bảo hành ${idx + 1}`"
                    @click="previewPhoto = { url: item.url, label: `Ảnh sau khi bảo hành (${idx + 1})` }"
                  >
                    <img :src="item.url" alt="Ảnh sau khi bảo hành" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
                  </button>
                  <button
                    v-if="claim.status === 'in_progress'"
                    type="button"
                    aria-label="Xóa ảnh sau bảo hành"
                    class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-danger-600 text-white flex items-center justify-center shadow"
                    :disabled="busy"
                    @click="removeEvidence(item.id)"
                  >
                    <Trash2 :size="12" />
                  </button>
                </div>
              </div>
              <p v-else class="text-xs text-warning-800">Chưa có ảnh sau bảo hành. Cần chụp ít nhất 1 ảnh bằng camera trước khi hoàn tất.</p>
            </div>
          </section>

          <!-- Kết luận kiểm tra: what you proposed, the lines you found faulty, and the manager's answer -->
          <section v-if="claim.visit?.proposedResult || claim.resolutionNotes || reportedDone || claim.customerResponse" class="bg-white rounded-2xl border border-ink-200/80 p-5 sm:p-6 shadow-(--shadow-e1) space-y-4">
            <div v-if="claim.visit?.proposedResult" class="space-y-1.5">
              <h2 class="text-base font-semibold text-ink-900">Kết luận kiểm tra của bạn</h2>
              <p class="font-medium text-ink-900">{{ inspectionResultLabels[claim.visit.proposedResult as InspectionResult] }}</p>
              <p v-if="claim.autoApproved" class="text-xs text-ink-500">Hệ thống đã duyệt tự động: bạn sửa lại miễn phí cho khách.</p>
              <p v-if="claim.visit.notCoveredReasonCode" class="text-ink-700">
                Lý do: <span class="font-medium text-ink-900">{{ notCoveredReasonLabels[claim.visit.notCoveredReasonCode as NotCoveredReason] || claim.visit.notCoveredReasonCode }}</span>
              </p>
              <div v-if="claim.coveredCoverages?.length" class="space-y-1 pt-1" data-testid="warranty-covered-lines">
                <p class="text-xs font-semibold text-ink-600">{{ partFaultOnly ? 'Công được bảo hành' : 'Hạng mục bị lỗi' }}</p>
                <ul class="space-y-1">
                  <li v-for="line in claim.coveredCoverages" :key="line.id" class="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-ink-50/70 px-3 py-1.5 text-sm">
                    <span class="font-medium text-ink-900">{{ line.itemDescription }}</span>
                    <span class="font-num text-xs text-ink-600">Bảo hành đến {{ formatDateTimeVN(line.expiresAt) }}</span>
                  </li>
                </ul>
              </div>
              <p v-if="claim.visit.findings" class="text-ink-700 whitespace-pre-line pt-1"><span class="font-medium text-ink-900">Chẩn đoán:</span> {{ claim.visit.findings }}</p>
              <p v-if="sentFaultyParts.length" class="text-ink-800 pt-1" data-testid="warranty-sent-faulty-parts">Linh kiện lỗi: {{ sentFaultyParts.join(', ') }}</p>
              <ul v-if="sentFindings.length" class="space-y-2 pt-1" data-testid="warranty-sent-findings">
                <li v-for="row in sentFindings" :key="row.key" class="space-y-1 rounded-lg bg-ink-50/70 px-3 py-2">
                  <p class="text-sm font-semibold text-ink-900">{{ row.label }}</p>
                  <p class="whitespace-pre-line text-sm text-ink-700">{{ row.reason }}</p>
                  <div v-if="row.photos.length" class="flex flex-wrap gap-2 pt-0.5">
                    <button v-for="(url, idx) in row.photos" :key="url" type="button" class="group w-16 h-16 rounded-xl overflow-hidden bg-ink-50" :class="focusRing" :aria-label="`Xem ảnh bằng chứng ${row.label} ${idx + 1}`" @click="previewPhoto = { url, label: `Ảnh bằng chứng ${row.label} (${idx + 1})` }">
                      <img :src="url" alt="Ảnh bằng chứng" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10" />
                    </button>
                  </div>
                </li>
              </ul>
              <div v-if="claim.visit.evidenceRefs?.length" class="space-y-1 pt-1">
                <p class="text-xs font-semibold text-ink-600">Ảnh kiểm tra</p>
                <div class="flex flex-wrap gap-2">
                  <button v-for="(url, idx) in claim.visit.evidenceRefs" :key="url" type="button" class="group w-16 h-16 rounded-xl overflow-hidden bg-ink-50" :class="focusRing" :aria-label="`Xem ảnh kiểm tra ${idx + 1}`" @click="previewPhoto = { url, label: `Ảnh kiểm tra (${idx + 1})` }">
                    <img :src="url" alt="Ảnh kiểm tra" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10" />
                  </button>
                </div>
              </div>
            </div>

            <div v-if="reportedDone" class="space-y-2 pt-4 border-t border-ink-100" data-testid="warranty-reported-done">
              <h2 class="text-base font-semibold text-ink-900">Bạn đã báo bảo hành xong</h2>
              <template v-if="sentCompletions.length">
                <div v-for="row in sentCompletions" :key="row.id" class="space-y-1">
                  <p class="text-sm font-semibold text-ink-900">{{ row.label }}</p>
                  <p v-if="row.notes" class="whitespace-pre-line rounded-lg bg-ink-50/70 px-3 py-2 text-sm text-ink-700">{{ row.notes }}</p>
                  <div v-if="row.photos.length" class="flex flex-wrap gap-2">
                    <button v-for="(url, idx) in row.photos" :key="url" type="button" class="group w-16 h-16 rounded-xl overflow-hidden bg-ink-50" :class="focusRing" :aria-label="`Xem ảnh sau bảo hành ${row.label} ${idx + 1}`" @click="previewPhoto = { url, label: `Ảnh sau bảo hành ${row.label} (${idx + 1})` }">
                      <img :src="url" alt="Ảnh sau bảo hành" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10" />
                    </button>
                  </div>
                </div>
              </template>
              <p v-else-if="claim.visit?.reServiceNotes" class="whitespace-pre-line rounded-lg bg-ink-50/70 px-3 py-2 text-sm text-ink-700">{{ claim.visit.reServiceNotes }}</p>
              <div v-if="claim.visit?.reServiceEvidenceRefs?.length" class="flex flex-wrap gap-2">
                <button v-for="(url, idx) in claim.visit.reServiceEvidenceRefs" :key="url" type="button" class="group w-16 h-16 rounded-xl overflow-hidden bg-ink-50" :class="focusRing" :aria-label="`Xem ảnh sau bảo hành ${idx + 1}`" @click="previewPhoto = { url, label: `Ảnh sau bảo hành (${idx + 1})` }">
                  <img :src="url" alt="Ảnh sau bảo hành" class="w-full h-full object-cover outline outline-1 -outline-offset-1 outline-black/10" />
                </button>
              </div>
              <p v-if="claim.visit?.completedAt" class="text-xs text-ink-600">Hoàn tất lúc <span class="font-num font-medium text-ink-800">{{ formatDateTimeVN(claim.visit.completedAt) }}</span></p>
            </div>

            <div v-if="claim.customerResponse" class="space-y-1 pt-4 border-t border-ink-100" data-testid="warranty-customer-response">
              <h2 class="text-base font-semibold text-ink-900">Phản hồi của khách</h2>
              <p class="text-ink-700">{{ claim.customerResponse === 'agreed' ? 'Khách đồng ý với kết quả.' : 'Khách phản đối kết quả. Quản lý dịch vụ sẽ xem xét.' }}</p>
            </div>

            <div v-if="claim.resolutionNotes" class="space-y-1" :class="{ 'pt-4 border-t border-ink-100': claim.visit?.proposedResult || reportedDone || claim.customerResponse }">
              <h2 class="text-base font-semibold text-ink-900">Phản hồi của quản lý dịch vụ</h2>
              <p class="text-ink-700 leading-relaxed">{{ claim.resolutionNotes }}</p>
            </div>
          </section>

          <section v-if="canReplaceParts" class="bg-white rounded-2xl border border-ink-200/80 p-5 sm:p-6 shadow-(--shadow-e1) space-y-3" data-testid="warranty-replace-section">
            <h2 class="text-base font-semibold text-ink-900">Thay linh kiện</h2>
            <WarrantyPartReplacement :claim="claim" @changed="onPartReplaced" />
          </section>

          <!-- Bảo hành của đơn này: every line, still covered or not; the faulty ones the technician named are marked -->
          <section v-if="orderCoverages.length || claim.coverage || claim.coveredCoverages?.length" class="bg-white rounded-2xl border border-ink-200/80 p-5 sm:p-6 shadow-(--shadow-e1) space-y-3" data-testid="warranty-order-coverages">
            <h2 class="text-base font-semibold text-ink-900">Bảo hành của đơn này</h2>
            <p v-if="!claim.coveredCoverages?.length && !claim.coverage" class="text-xs text-ink-600">Khách chưa biết lỗi ở đâu. Bạn kiểm tra rồi xác định hạng mục bị lỗi khi gửi kết luận.</p>
            <p v-else-if="!claim.coveredCoverages?.length && claim.coverage" class="text-xs text-ink-600">Yêu cầu gửi trước đây, khách đã chọn: <span class="font-medium text-ink-900">{{ claim.coverage.itemDescription }}</span>. Bạn vẫn xác định hạng mục bị lỗi khi gửi kết luận.</p>
            <ul class="space-y-1.5 text-xs">
              <li
                v-for="cov in orderCoverages"
                :key="cov.id"
                class="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
                :class="isFaultyLine(cov.id) ? 'bg-brand-50/70 border border-brand-200/80' : 'bg-ink-50/70'"
              >
                <span class="flex flex-wrap items-center gap-1.5 font-medium text-ink-900">
                  <span v-if="coverageKindLabel(describeCoverage(cov).kind)" class="text-ink-500 font-normal">{{ coverageKindLabel(describeCoverage(cov).kind) }} ·</span>
                  <span>{{ describeCoverage(cov).itemDescription }}</span>
                  <span v-if="isFaultyLine(cov.id)" class="rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">{{ partFaultOnly ? 'Được bảo hành' : claim.coveredCoverages?.length ? 'Bị lỗi' : 'Khách chọn (cũ)' }}</span>
                </span>
                <span class="font-num" :class="coverageStanding(cov).active ? 'text-success-700' : 'text-ink-500'">
                  <template v-if="cov.warrantyDaysSnapshot">{{ cov.warrantyDaysSnapshot }} ngày · </template>{{ coverageStanding(cov).label }}
                </span>
              </li>
            </ul>
            <p v-if="claim.submittedAfterExpiry" class="rounded-xl bg-warning-50 border border-warning-200 px-3.5 py-2.5 text-xs text-warning-800">
              Gửi sau khi hết hạn bảo hành. Quản lý dịch vụ sẽ quyết định.
            </p>
          </section>
        </div>

        <!-- Right Sticky Action & Contact Column -->
        <aside class="min-w-0 space-y-5 lg:sticky lg:top-20">
          <!-- Primary Workflow Action + Contact -->
          <section class="bg-white rounded-2xl border border-ink-200/80 p-5 shadow-(--shadow-e1) space-y-4">
            <div
              v-if="['submitted', 'accepted', 'in_progress', 'inspected', 'awaiting_customer'].includes(claim.status)"
              class="space-y-3"
            >
              <WarrantyNextStep :step="nextStep ?? technicianNextStep(claim)" />
              <div v-if="claim.status === 'submitted'" class="hidden sm:flex flex-col gap-2">
                <FhButton variant="primary" size="md" block @click="modalMode = 'accept'"><Check :size="16" aria-hidden="true" /> Nhận yêu cầu</FhButton>
              </div>
              <div v-else-if="claim.status === 'accepted'" class="flex flex-col gap-2">
                <template v-if="proofRequired && proof">
                  <template v-if="!proof.enRouteAt">
                    <FhButton variant="primary" size="md" block class="hidden sm:inline-flex" :loading="busy" :disabled="busy || !departOpen" @click="depart"><Navigation :size="16" aria-hidden="true" /> Bắt đầu di chuyển</FhButton>
                    <p v-if="departHint" class="text-sm text-ink-600 text-center" data-testid="warranty-depart-hint">{{ departHint }}</p>
                    <FhButton v-if="!claim.preferredSlot" variant="secondary" size="md" block :disabled="busy" @click="modalMode = 'reschedule'"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch kiểm tra</FhButton>
                  </template>
                  <template v-else-if="!proof.arrivalVerifiedAt">
                    <FhButton variant="primary" size="md" block class="hidden sm:inline-flex" :loading="busy" :disabled="busy" @click="checkIn"><MapPinCheck :size="16" aria-hidden="true" /> Xác nhận đã đến nơi</FhButton>
                    <FhButton v-if="!claim.preferredSlot" variant="secondary" size="md" block :disabled="busy" @click="modalMode = 'reschedule'"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch kiểm tra</FhButton>
                  </template>
                  <template v-else-if="!checkedIn && !proof.faceClearedAt">
                    <span v-if="proof.faceStatus === 'pending'" class="sr-only" data-testid="warranty-face-pending">Ảnh khuôn mặt đang chờ Quản lý dịch vụ xét duyệt.</span>
                    <FhButton v-else variant="primary" size="md" block class="hidden sm:inline-flex" :loading="busy" :disabled="busy" @click="startFaceCapture"><Camera :size="16" aria-hidden="true" /> Chụp khuôn mặt xác minh</FhButton>
                  </template>
                  <template v-else>
                    <FhButton v-if="beforePhotoMissing" variant="primary" size="md" block class="hidden sm:inline-flex" :disabled="busy" @click="openEvidenceCamera('before')"><Camera :size="16" aria-hidden="true" /> Chụp ảnh trước kiểm tra</FhButton>
                    <FhButton :variant="beforePhotoMissing ? 'secondary' : 'primary'" size="md" block class="hidden sm:inline-flex" :disabled="busy || beforePhotoMissing" @click="modalMode = 'propose'"><ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra</FhButton>
                  </template>
                </template>
                <template v-else>
                  <FhButton v-if="!checkedIn" variant="primary" size="md" block class="hidden sm:inline-flex" :loading="busy" :disabled="busy" @click="checkIn"><MapPinCheck :size="16" aria-hidden="true" /> Đã đến nơi</FhButton>
                  <FhButton v-if="!checkedIn && !claim.preferredSlot" variant="secondary" size="md" block :disabled="busy" @click="modalMode = 'reschedule'"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch kiểm tra</FhButton>
                  <FhButton v-else variant="primary" size="md" block class="hidden sm:inline-flex" @click="modalMode = 'propose'"><ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra</FhButton>
                </template>
              </div>
              <template v-else-if="claim.status === 'in_progress'">
                <p v-if="proofRequired && afterPhotoMissing" class="rounded-xl bg-warning-50 border border-warning-200 px-3.5 py-2.5 text-warning-800">Chụp ít nhất 1 ảnh sau bảo hành bằng camera trước khi hoàn tất.</p>
                <FhButton v-if="proofRequired && afterPhotoMissing" variant="primary" size="md" block class="hidden sm:inline-flex" :disabled="busy" @click="openEvidenceCamera('after')"><Camera :size="16" aria-hidden="true" /> Chụp ảnh sau bảo hành</FhButton>
                <FhButton :variant="proofRequired && afterPhotoMissing ? 'secondary' : 'primary'" size="md" block class="hidden sm:inline-flex" :disabled="proofRequired && afterPhotoMissing" @click="modalMode = 'complete'"><CircleCheck :size="16" aria-hidden="true" /> Báo đã bảo hành xong</FhButton>
              </template>
              <p v-else-if="claim.status === 'inspected'" class="rounded-xl bg-ink-50 px-3.5 py-2.5 text-ink-700">Chờ quản lý duyệt kết luận</p>
              <p v-else class="rounded-xl bg-ink-50 px-3.5 py-2.5 text-ink-700" data-testid="warranty-waiting">{{ waitingText }}</p>
            </div>

            <div v-if="canReportUnfixable || canReportUnavailable" class="flex flex-col gap-2" data-testid="warranty-report-actions">
              <FhButton v-if="canReportUnfixable" variant="secondary" size="md" block :disabled="busy" data-testid="warranty-report-unfixable" @click="reportMode = 'unfixable'">Báo không khắc phục được</FhButton>
              <p v-if="canReportUnfixable" class="text-xs text-ink-500 text-center">Quản lý sẽ giao cho kỹ thuật viên khác.</p>
              <FhButton v-if="canReportUnavailable" variant="secondary" size="md" block :disabled="busy" data-testid="warranty-report-unavailable" @click="reportMode = 'unavailable'">Báo không đến được</FhButton>
              <p v-if="canReportUnavailable" class="text-xs text-ink-500 text-center">Gửi lý do cho quản lý dịch vụ.</p>
            </div>
            <p v-else-if="claim.unavailableReview" class="rounded-xl bg-warning-50 border border-warning-200 px-3.5 py-2.5 text-xs text-warning-800" data-testid="warranty-unavailable-pending">Đã gửi lý do không đến được. Đang chờ quản lý dịch vụ xem xét.</p>
            <p v-else-if="claim.unfixableReportedAt && ['inspected', 'in_progress'].includes(claim.status)" class="rounded-xl bg-warning-50 border border-warning-200 px-3.5 py-2.5 text-xs text-warning-800" data-testid="warranty-unfixable-pending">Đã báo không khắc phục được. Quản lý dịch vụ đang xem xét.</p>

            <div v-if="claim.order.customerPhone" class="pt-3 border-t border-ink-100 space-y-2.5">
              <h2 class="text-sm font-semibold text-ink-900">Liên hệ khách hàng</h2>
              <WarrantyContactActions :claim="claim" />
            </div>

            <button
              v-if="partRecordCounts.total"
              type="button"
              class="flex w-full items-center gap-3 rounded-xl border border-ink-100 bg-white px-3.5 py-3 text-left hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              data-testid="warranty-part-records-link"
              @click="partRecordsOpen = true"
            >
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700" aria-hidden="true"><Package :size="18" /></span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold text-ink-900">Hồ sơ linh kiện ({{ partRecordCounts.total }})</span>
                <span class="block text-xs text-ink-600">{{ partRecordCounts.sub }}</span>
              </span>
              <ChevronRight :size="16" class="shrink-0 text-ink-400" aria-hidden="true" />
            </button>
          </section>

        </aside>
      </div>
    </article>

    <!-- Mobile sticky primary action bar -->
    <div
      v-if="claim && !loading && !gone && !error && hasMobilePrimaryAction"
      class="sm:hidden fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] inset-x-0 z-30 border-t border-ink-200 bg-white/95 backdrop-blur-md px-4 py-3 shadow-(--shadow-e2)"
    >
      <FhButton v-if="claim.status === 'submitted'" variant="primary" size="lg" block @click="modalMode = 'accept'">
        <Check :size="16" aria-hidden="true" /> Nhận yêu cầu
      </FhButton>
      <template v-else-if="claim.status === 'accepted'">
        <template v-if="proofRequired && proof">
          <FhButton v-if="!proof.enRouteAt" variant="primary" size="lg" block :loading="busy" :disabled="busy || !departOpen" @click="depart">
            <Navigation :size="16" aria-hidden="true" /> Bắt đầu di chuyển
          </FhButton>
          <FhButton v-else-if="!proof.arrivalVerifiedAt" variant="primary" size="lg" block :loading="busy" :disabled="busy" @click="checkIn">
            <MapPinCheck :size="16" aria-hidden="true" /> Xác nhận đã đến nơi
          </FhButton>
          <FhButton v-else-if="!checkedIn && !proof.faceClearedAt && proof.faceStatus !== 'pending'" variant="primary" size="lg" block :loading="busy" :disabled="busy" @click="startFaceCapture">
            <Camera :size="16" aria-hidden="true" /> Chụp khuôn mặt xác minh
          </FhButton>
          <FhButton v-else-if="beforePhotoMissing" variant="primary" size="lg" block :disabled="busy" @click="openEvidenceCamera('before')">
            <Camera :size="16" aria-hidden="true" /> Chụp ảnh trước kiểm tra
          </FhButton>
          <FhButton v-else variant="primary" size="lg" block :disabled="busy" @click="modalMode = 'propose'">
            <ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra
          </FhButton>
        </template>
        <template v-else>
          <FhButton v-if="!checkedIn" variant="primary" size="lg" block :loading="busy" :disabled="busy" @click="checkIn">
            <MapPinCheck :size="16" aria-hidden="true" /> Đã đến nơi
          </FhButton>
          <FhButton v-else variant="primary" size="lg" block @click="modalMode = 'propose'">
            <ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra
          </FhButton>
        </template>
      </template>
      <template v-else-if="claim.status === 'in_progress'">
        <FhButton v-if="proofRequired && afterPhotoMissing" variant="primary" size="lg" block :disabled="busy" @click="openEvidenceCamera('after')">
          <Camera :size="16" aria-hidden="true" /> Chụp ảnh sau bảo hành
        </FhButton>
        <FhButton v-else variant="primary" size="lg" block @click="modalMode = 'complete'">
          <CircleCheck :size="16" aria-hidden="true" /> Báo đã bảo hành xong
        </FhButton>
      </template>
    </div>

    <TechnicianWarrantyActionModal :claim="claim" :mode="modalMode" @close="modalMode = null" @done="onDone" @changed="onPartReplaced" />
    <WarrantyPartRecordsModal v-if="claim" :order-id="claim.serviceOrderId" :open="partRecordsOpen" @close="partRecordsOpen = false" />
    <TechnicianWarrantyReportModal v-if="claim" :claim-id="claim.id" :mode="reportMode" @close="reportMode = null" @done="onReportDone" />
    <CameraCapture
      v-if="cameraOpen"
      :key="cameraKey"
      :mode="cameraOpen.kind.startsWith('face') ? 'face' : 'product'"
      :title="cameraOpen.title"
      @capture="onCameraCapture"
      @close="closeCamera"
    />

    <Teleport to="body">
      <div
        v-if="previewPhoto"
        class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 backdrop-blur-xs p-4"
        @click="previewPhoto = null"
        @keydown.esc="previewPhoto = null"
      >
        <div
          role="dialog"
          aria-modal="true"
          :aria-label="previewPhoto.label"
          class="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius-lg)] bg-white shadow-(--shadow-e3)"
          @click.stop
        >
          <div class="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
            <span class="text-sm font-semibold text-ink-900">{{ previewPhoto.label }}</span>
            <button
              type="button"
              class="flex h-11 w-11 items-center justify-center rounded-[var(--radius-sm)] text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-brand-600"
              aria-label="Đóng xem ảnh"
              @click="previewPhoto = null"
            >
              <X :size="20" aria-hidden="true" />
            </button>
          </div>
          <div class="flex min-h-64 max-h-[75vh] flex-1 items-center justify-center bg-ink-950 p-4">
            <img :src="previewPhoto.url" :alt="previewPhoto.label" class="max-h-[68vh] max-w-full rounded-lg object-contain" />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
