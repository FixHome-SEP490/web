<script setup lang="ts">
import { computed, nextTick, ref, shallowReactive, watch, type Ref } from 'vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import WarrantyLinePhotos from './WarrantyLinePhotos.vue';
import WarrantyPartReplacement from './WarrantyPartReplacement.vue';
import { warrantyClaimsApi, type StaffWarrantyClaim } from '../../api/warranty-claims.api';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { useEvidencePhotos } from '../../composables/useEvidencePhotos';
import { getBestPosition } from '../../utils/best-position';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import { upcomingSessions, type BookingSlot } from '../../utils/booking-session';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import { vnKeyAndClockToDate } from '../../utils/vn-time';
import {
  inspectionResultLabels,
  selectableInspectionLabels,
  notCoveredReasonLabels,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

export type WarrantyActionMode = 'accept' | 'reschedule' | 'propose' | 'complete';

const props = defineProps<{ claim: StaffWarrantyClaim | null; mode: WarrantyActionMode | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', claim: StaffWarrantyClaim): void; (e: 'changed', claim: StaffWarrantyClaim): void }>();

const MIN_TEXT = 10;
const evidence = useEvidencePhotos();

// The inspection time is a booking-style session (day + morning/afternoon/evening); the server stores its start,
// or "in a few minutes" when the session is already under way, so the time it sees is always in the future.
const SESSION_START_HOUR: Record<BookingSlot, number> = { morning: 8, afternoon: 13, evening: 18 };
const sessions = upcomingSessions(14);
const session = ref<{ date: string; slot: BookingSlot } | null>(null);
const scheduledAt = ref('');
watch(session, (picked) => {
  if (!picked) { scheduledAt.value = ''; return; }
  const start = vnKeyAndClockToDate(picked.date, SESSION_START_HOUR[picked.slot], 0).getTime();
  scheduledAt.value = new Date(Math.max(start, Date.now() + 10 * 60_000)).toISOString();
});
// The customer picks the session from the technician's free calendar; the technician only confirms it.
const customerSession = computed(() => (props.claim ? chosenSessionLabel(props.claim) : ''));
const note = ref('');
const result = ref<InspectionResult>('covered_workmanship');
const notCoveredReason = ref<NotCoveredReason>('other_component');
const findings = ref('');
// The warranty lines of the order the technician found faulty (the customer named none when filing). Kept as ticked
// while the conclusion is switched to "not covered" and back, so a line the technician unticked stays unticked.
const coveredIds = ref<string[]>([]);
// Installed parts of the original job the technician found faulty, next to the labour lines.
const faultyIds = ref<string[]>([]);
const submitting = ref(false);
const error = ref('');

// One form per warranty line (PO 23/12/2026). They are made when the modal opens and kept through a failed send and a
// tick/untick, so nothing the technician typed or uploaded is lost. `reason` is the reason for a faulty line at the
// conclusion and what was redone at completion.
interface LineForm { reason: Ref<string>; evidence: ReturnType<typeof useEvidencePhotos> }
const findingForms = shallowReactive<Record<string, LineForm>>({});
const completionForms = shallowReactive<Record<string, LineForm>>({});
// The row the server named when it refused the last send ("hạng mục công thứ 2"), shown on that row.
const serverRow = ref<{ id: string; text: string } | null>(null);
const confirming = ref(false);
// Closing with unsent input asks first, inside the modal.
const askingDiscard = ref(false);
function resetForms(forms: Record<string, LineForm>, ids: string[]) {
  for (const key of Object.keys(forms)) delete forms[key];
  for (const id of ids) forms[id] = { reason: ref(''), evidence: useEvidencePhotos(3) };
}
const LINE_MIN_REASON = 10;
const LINE_MIN_DONE = 5;

const open = computed(() => !!props.claim && !!props.mode);
const notCovered = computed(() => result.value === 'not_covered');
// The labour lines still in warranty. Faulty parts are named from the installed part records instead (installedParts).
const warrantyLines = computed(() => (props.claim?.order.warrantyLines ?? []).filter((line) => line.eligible && line.kind !== 'part'));
const useLines = computed(() => warrantyLines.value.length > 0);
// The server lists the warranty lines of the order; when none is a labour line still in warranty on the day the claim was
// filed, it refuses every covered conclusion (resolveCoveredLines: "Chọn ít nhất một hạng mục bảo hành còn hiệu lực."),
// so "covered" is not offered. An older answer without the list keeps the general form.
const noEligibleLine = computed(() => props.mode === 'propose' && Array.isArray(props.claim?.order.warrantyLines) && !useLines.value);
const coveredLines = computed(() => coveredIds.value.map((id) => warrantyLines.value.find((line) => line.id === id)).filter((line): line is NonNullable<typeof line> => !!line));
// A covered conclusion names each faulty labour line and part with its own reason; the general description is then not asked for.
const lineMode = computed(() => props.mode === 'propose' && useLines.value && !notCovered.value);
// Completion: every labour line named faulty at the conclusion records what was redone, with its own photos.
const doneLines = computed(() => (props.claim?.visit?.lineFindings ?? [])
  .filter((finding) => finding.kind === 'labor')
  .map((finding) => ({ id: finding.id, name: (props.claim?.order.warrantyLines ?? []).find((line) => line.id === finding.id)?.name ?? 'Hạng mục công' })));
const completionLineMode = computed(() => props.mode === 'complete' && doneLines.value.length > 0);
// A job with parts installed needs each part's seal and serial checked at every conclusion (the server refuses one
// without), the same check the app sends.
const installedParts = computed(() => (props.claim?.originalPartRecords ?? []).filter((part) => part.status === 'installed'));
const partCheckMode = computed(() => props.mode === 'propose' && installedParts.value.length > 0);
// The parts that can be ticked as faulty, and those ticked: each needs a reason and 1 to 3 photos, as on the app.
const pickableParts = computed(() => (lineMode.value ? installedParts.value : []));
const faultyParts = computed(() => faultyIds.value.map((id) => pickableParts.value.find((part) => part.id === id)).filter((part): part is InstalledPart => !!part));
const faultyKey = (id: string) => `faulty:${id}`;
// Every faulty row in the order it is sent: the server counts rows in that order when it refuses one.
const findingRows = computed(() => [
  ...coveredLines.value.map((line) => ({ key: line.id, kind: 'labor' as const, id: line.id, name: line.name })),
  ...faultyParts.value.map((part) => ({ key: faultyKey(part.id), kind: 'part' as const, id: part.id, name: part.name })),
]);
// Same rule as the app: any labour line means a workmanship fault, only parts means a part fault.
const sentResult = computed<InspectionResult>(() => (notCovered.value ? 'not_covered'
  : lineMode.value && !coveredLines.value.length && faultyParts.value.length ? 'covered_part' : 'covered_workmanship'));
const coveredLabel = computed(() => (installedParts.value.length && useLines.value ? 'Được bảo hành: lỗi do công hoặc linh kiện' : selectableInspectionLabels.covered_workmanship));
const partCostNote = computed(() => ((props.claim?.handoverCount ?? 0) >= 1
  ? 'FixHome trả công và linh kiện thay thế cho bạn theo giá thật có hóa đơn; khoản này trừ vào ví thợ đã làm đơn gốc trước, phần thiếu FixHome bù. Linh kiện bị lỗi phải ghi hồ sơ linh kiện mới trước khi báo hoàn tất.'
  : 'Công thay lại và linh kiện thay thế do bạn chịu, không tính tiền khách. Lỗi do nhà sản xuất thì bạn tự liên hệ nơi bán, FixHome không chịu trách nhiệm. Linh kiện bị lỗi phải ghi hồ sơ linh kiện mới trước khi báo hoàn tất.'));
const confirmNeeded = computed(() => lineMode.value || completionLineMode.value || partCheckMode.value);
type SealStatus = 'intact' | 'broken' | 'missing';
const SEAL_OPTIONS: { value: SealStatus; label: string }[] = [
  { value: 'intact', label: 'Còn nguyên' },
  { value: 'broken', label: 'Bị rách, bóc' },
  { value: 'missing', label: 'Không còn tem' },
];
const sealLabel = (value: SealStatus | '') => SEAL_OPTIONS.find((option) => option.value === value)?.label ?? '';
interface PartCheckForm { seal: Ref<SealStatus | ''>; serial: Ref<string>; photo: ReturnType<typeof useEvidencePhotos> }
const partForms = shallowReactive<Record<string, PartCheckForm>>({});
const partKey = (id: string) => `part:${id}`;
type InstalledPart = NonNullable<StaffWarrantyClaim['originalPartRecords']>[number];
// Same rule as the app: a torn or missing seal, or a serial that differs from the one recorded at installation.
function partMismatch(part: InstalledPart): boolean {
  const form = partForms[part.id];
  if (!form) return false;
  if (form.seal.value === 'broken' || form.seal.value === 'missing') return true;
  const seen = form.serial.value.trim();
  return !part.noSerial && !!part.serial && !!seen && seen.toUpperCase() !== part.serial.trim().toUpperCase();
}
const hasPartMismatch = computed(() => partCheckMode.value && installedParts.value.some(partMismatch));
const suggestionApplied = computed(() => notCovered.value && notCoveredReason.value === 'third_party_repair');
function applyMismatchSuggestion() {
  result.value = 'not_covered';
  notCoveredReason.value = 'third_party_repair';
}
// Completion waits until every part named faulty at the conclusion is "replaced": recording the new part turns the old
// record "replaced", and the server refuses the completion until then (assertFaultyPartsReplaced).
// The server lists only installed parts in originalPartRecords and the replaced ones in replacedPartRecords; an older
// answer without that list is read from the installed list alone (a faulty part no longer installed has been swapped).
const pendingFaultyParts = computed(() => {
  if (props.mode !== 'complete') return [];
  const installed = installedParts.value;
  const replaced = props.claim?.replacedPartRecords;
  const replacedIds = Array.isArray(replaced) ? new Set(replaced.map((part) => part.id)) : null;
  return (props.claim?.visit?.faultyPartIds ?? [])
    .filter((id) => (replacedIds ? !replacedIds.has(id) : installed.some((part) => part.id === id)))
    .map((id) => ({ id, name: installed.find((part) => part.id === id)?.name ?? 'Linh kiện lỗi' }));
});
const needsReplacement = computed(() => pendingFaultyParts.value.length > 0);
const replacing = ref(false);
const uploading = computed(() => evidence.uploading.value
  || Object.values(findingForms).some((form) => form.evidence.uploading.value)
  || Object.values(completionForms).some((form) => form.evidence.uploading.value)
  || Object.values(partForms).some((form) => form.photo.uploading.value));
const proofRequired = computed(() => !!props.claim?.visit?.proof?.proofRequired);
const proofBeforeCount = computed(() => props.claim?.visit?.proof?.beforeCount ?? 0);
const proofAfterCount = computed(() => props.claim?.visit?.proof?.afterCount ?? 0);
// "Not covered" ends the claim, so it always needs a photo of the reason, also on a visit with field proof.
const evidenceRequired = computed(() => notCovered.value);
const title = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu bảo hành',
      reschedule: 'Đổi lịch kiểm tra',
      propose: 'Gửi kết luận kiểm tra',
      complete: 'Báo đã bảo hành xong',
    })[props.mode ?? 'accept'],
);
const submitLabel = computed(
  () =>
    ({
      accept: 'Nhận yêu cầu',
      reschedule: 'Đổi lịch và báo khách',
      propose: 'Gửi kết luận',
      complete: 'Báo hoàn tất',
    })[props.mode ?? 'accept'],
);
// The shared photos: the reason of a not-covered conclusion (required), a covered conclusion without lines, and the
// optional after-repair photos of a completion without field proof. Those are kept next to the per-line photos, as on
// the app: the server stores them as the visit's after photos and the customer's warranty card shows them.
const showPhotos = computed(() => !needsReplacement.value && (
  (props.mode === 'propose' && (notCovered.value || (!proofRequired.value && !lineMode.value)))
  || (props.mode === 'complete' && !proofRequired.value)
));

const dirty = computed(() => !!session.value
  || !!note.value.trim()
  || !!findings.value.trim()
  // Shared photos hidden by the current choice are not sent, so they do not count as unsent input.
  || (showPhotos.value && evidence.photos.value.length > 0)
  || [...Object.values(findingForms), ...Object.values(completionForms)].some((form) => !!form.reason.value.trim() || form.evidence.photos.value.length > 0)
  || Object.values(partForms).some((form) => !!form.seal.value || !!form.serial.value.trim() || form.photo.photos.value.length > 0));

watch(open, (isOpen) => {
  if (!isOpen) return;
  session.value = null;
  scheduledAt.value = '';
  note.value = '';
  result.value = noEligibleLine.value ? 'not_covered' : 'covered_workmanship';
  notCoveredReason.value = 'other_component';
  findings.value = '';
  // With installed parts the fault may be the work or a part, so nothing is ticked for the technician, as on the app.
  coveredIds.value = installedParts.value.length ? [] : warrantyLines.value.map((line) => line.id);
  faultyIds.value = [];
  replacing.value = false;
  error.value = '';
  serverRow.value = null;
  confirming.value = false;
  askingDiscard.value = false;
  resetForms(findingForms, [...warrantyLines.value.map((line) => line.id), ...installedParts.value.map((part) => faultyKey(part.id))]);
  resetForms(completionForms, doneLines.value.map((line) => line.id));
  for (const key of Object.keys(partForms)) delete partForms[key];
  for (const part of installedParts.value) partForms[part.id] = { seal: ref(''), serial: ref(''), photo: useEvidencePhotos(1) };
  evidence.reset();
}, { immediate: true });

const titleEl = ref<HTMLElement | null>(null);
const confirmTitleEl = ref<HTMLElement | null>(null);
const keepEditingButton = ref<InstanceType<typeof FhButton> | null>(null);
function focusLater(target: () => HTMLElement | null | undefined) {
  void nextTick(() => target()?.focus());
}

function close() {
  if (submitting.value || uploading.value || replacing.value) return;
  if (dirty.value) {
    askingDiscard.value = true;
    focusLater(() => keepEditingButton.value?.$el as HTMLElement | undefined);
    return;
  }
  emit('close');
}
function keepEditing() {
  askingDiscard.value = false;
  focusLater(() => titleEl.value);
}
function discardAndClose() {
  askingDiscard.value = false;
  emit('close');
}
function onEscape() {
  if (askingDiscard.value) { keepEditing(); return; }
  if (confirming.value && !submitting.value) { backToForm(); return; }
  close();
}

async function run(claim: StaffWarrantyClaim, mode: WarrantyActionMode): Promise<StaffWarrantyClaim> {
  const refs = evidence.photos.value.length ? { evidenceRefs: evidence.urls() } : {};
  if (mode === 'accept' || mode === 'reschedule') {
    const payload = customerSession.value ? {} : { scheduledAt: new Date(scheduledAt.value).toISOString() };
    return mode === 'accept' ? warrantyClaimsApi.accept(claim.id, payload) : warrantyClaimsApi.reschedule(claim.id, { scheduledAt: new Date(scheduledAt.value).toISOString() });
  }
  if (mode === 'propose') {
    return warrantyClaimsApi.propose(claim.id, {
      result: sentResult.value,
      ...(notCovered.value ? { notCoveredReasonCode: notCoveredReason.value } : {}),
      ...(coveredLines.value.length && !notCovered.value ? { coveredCoverageIds: coveredLines.value.map((line) => line.id) } : {}),
      ...(faultyParts.value.length ? { faultyPartIds: faultyParts.value.map((part) => part.id) } : {}),
      ...(lineMode.value
        ? { lineFindings: findingRows.value.map((row) => ({ kind: row.kind, id: row.id, reason: findingForms[row.key].reason.value.trim(), evidenceRefs: findingForms[row.key].evidence.urls() })) }
        : { findings: findings.value.trim() }),
      ...(partCheckMode.value
        ? {
            partChecks: installedParts.value.map((part) => {
              const form = partForms[part.id];
              const serial = form.serial.value.trim();
              return {
                declarationId: part.id,
                sealStatus: form.seal.value as SealStatus,
                ...(!part.noSerial && serial ? { observedSerial: serial } : {}),
                photoRef: form.photo.urls()[0],
              };
            }),
          }
        : {}),
      ...(showPhotos.value ? refs : {}),
    });
  }
  let gps: { lat?: number; lng?: number; accuracyMeters?: number } = {};
  if (proofRequired.value) {
    try {
      const pos = await getBestPosition({ maxWaitMs: 6000 });
      gps = { lat: pos.lat, lng: pos.lng, accuracyMeters: pos.accuracyMeters };
    } catch { /* Best-effort completion position; server records when provided. */ }
  }
  return warrantyClaimsApi.complete(claim.id, {
    ...(completionLineMode.value
      ? { lineCompletions: doneLines.value.map((line) => ({ id: line.id, notes: completionForms[line.id].reason.value.trim(), evidenceRefs: completionForms[line.id].evidence.urls() })) }
      : { notes: note.value.trim() }),
    ...(showPhotos.value ? refs : {}),
    ...gps,
  });
}

// What is still missing, worked out as the technician types: the send button stays disabled until it is empty, the
// summary says why next to it, and each row says what it lacks.
type RowField = 'reason' | 'photo' | 'seal';
interface Check { message: string; rows: Record<string, { text: string; field: RowField }> }
function validate(mode: WarrantyActionMode | null): Check {
  const rows: Check['rows'] = {};
  const done = (message: string): Check => ({ message, rows });
  if (!mode) return done('');
  if ((mode === 'accept' || mode === 'reschedule') && !customerSession.value) {
    const at = Date.parse(scheduledAt.value);
    if (!Number.isFinite(at) || at <= Date.now()) return done('Vui lòng chọn lịch kiểm tra ở thời điểm sau hiện tại.');
  }
  if (mode === 'propose') {
    for (const part of partCheckMode.value ? installedParts.value : []) {
      const form = partForms[part.id];
      if (!form?.seal.value) rows[partKey(part.id)] = { text: 'Còn thiếu tình trạng tem của linh kiện này.', field: 'seal' };
      else if (!form.photo.photos.value.length) rows[partKey(part.id)] = { text: 'Còn thiếu 1 ảnh tem hiện tại của linh kiện này.', field: 'photo' };
    }
    const partMissing = Object.keys(rows).length > 0;
    if (lineMode.value) {
      for (const row of findingRows.value) {
        const form = findingForms[row.key];
        if ((form?.reason.value.trim().length ?? 0) < LINE_MIN_REASON) rows[row.key] = { text: `Còn thiếu lý do lỗi (ít nhất ${LINE_MIN_REASON} ký tự).`, field: 'reason' };
        else if (row.kind === 'part' && !form.evidence.photos.value.length) rows[row.key] = { text: 'Còn thiếu ảnh linh kiện lỗi (từ 1 đến 3 ảnh).', field: 'photo' };
      }
    }
    if (proofRequired.value && proofBeforeCount.value < 1) return done('Cần chụp ít nhất 1 ảnh hiện trường bằng camera trước khi gửi kết luận.');
    if (!notCovered.value && noEligibleLine.value) return done('Đơn này không còn hạng mục công nào được bảo hành, hãy chọn "Không được bảo hành".');
    if (partMissing) return done('Hãy chọn tình trạng tem và chụp ảnh tem cho từng linh kiện đã lắp.');
    if (lineMode.value && !findingRows.value.length) return done(pickableParts.value.length ? 'Chọn ít nhất một hạng mục công hoặc linh kiện bị lỗi.' : 'Chọn ít nhất một hạng mục bảo hành bị lỗi.');
    if (Object.keys(rows).length) return done(faultyParts.value.length ? 'Hãy ghi lý do cho từng hạng mục được đánh dấu lỗi, linh kiện lỗi cần thêm ảnh.' : 'Hãy ghi lý do cho từng hạng mục được đánh dấu lỗi.');
    if (!lineMode.value && findings.value.trim().length < MIN_TEXT) return done(`Vui lòng mô tả kết quả kiểm tra ít nhất ${MIN_TEXT} ký tự.`);
    if (evidenceRequired.value && !evidence.photos.value.length) return done('Cần ít nhất một ảnh làm bằng chứng khi kết luận không bảo hành.');
  }
  if (mode === 'complete') {
    for (const line of completionLineMode.value ? doneLines.value : []) {
      const form = completionForms[line.id];
      if ((form?.reason.value.trim().length ?? 0) < LINE_MIN_DONE) rows[line.id] = { text: `Còn thiếu việc đã làm lại (ít nhất ${LINE_MIN_DONE} ký tự).`, field: 'reason' };
      else if (!form.evidence.photos.value.length) rows[line.id] = { text: 'Còn thiếu ảnh sau bảo hành (từ 1 đến 3 ảnh).', field: 'photo' };
    }
    if (proofRequired.value && proofAfterCount.value < 1) return done('Cần chụp ít nhất 1 ảnh sau bảo hành bằng camera trước khi báo hoàn tất.');
    if (Object.keys(rows).length) return done('Hãy ghi việc đã làm và chụp ảnh sau bảo hành cho từng hạng mục.');
    if (!completionLineMode.value && note.value.trim().length < MIN_TEXT) return done(`Vui lòng mô tả việc đã làm ít nhất ${MIN_TEXT} ký tự.`);
  }
  return done('');
}
const check = computed(() => validate(props.mode));
const canSend = computed(() => !check.value.message && !submitting.value && !uploading.value && !needsReplacement.value);
const submitHint = computed(() => (uploading.value ? 'Đang tải ảnh lên, vui lòng chờ xong rồi gửi.' : check.value.message));

// Row messages: the server's refusal of that row first, else what the row still lacks. A field is marked invalid when the
// server refused its row, or when something was typed there that is not enough yet (an empty field only gets the hint).
const rowMsgId = (key: string) => `warranty-row-msg-${key.replace(/[^\w-]/g, '-')}`;
function rowMessage(key: string): { text: string; server: boolean } | null {
  if (serverRow.value?.id === key) return { text: serverRow.value.text, server: true };
  const issue = check.value.rows[key];
  return issue ? { text: issue.text, server: false } : null;
}
// A part row is marked once the technician has started it: the seal group when a photo or a serial is in but no seal is
// chosen, the photo picker when the seal is chosen but no photo is added. The serial has no check of its own (a blank one
// waits for the owner's decision), so it only carries the row's description.
function partStarted(id: string): boolean {
  const form = partForms[id];
  return !!form && (form.photo.photos.value.length > 0 || !!form.serial.value.trim());
}
function fieldInvalid(key: string, field: RowField, hasInput: boolean): boolean {
  if (serverRow.value?.id === key) return field === 'photo' ? /ảnh/i.test(serverRow.value.text) : field === 'reason' || field === 'seal';
  const issue = check.value.rows[key];
  return !!issue && issue.field === field && hasInput;
}

// What the technician is about to send, line by line, for the last look before it goes.
const summary = computed(() => {
  if (props.mode !== 'propose') {
    const lines = doneLines.value.map((line) => ({ id: line.id, name: line.name, text: completionForms[line.id]?.reason.value.trim() ?? '', photos: completionForms[line.id]?.evidence.photos.value.length ?? 0 }));
    const shared = showPhotos.value && evidence.photos.value.length
      ? [{ id: 'shared-after', name: 'Ảnh chung sau khi sửa', text: 'Khách xem được các ảnh này trong yêu cầu bảo hành.', photos: evidence.photos.value.length }]
      : [];
    return [...lines, ...shared];
  }
  const lines = lineMode.value
    ? findingRows.value.map((row) => ({ id: row.key, name: row.kind === 'part' ? `Linh kiện lỗi · ${row.name}` : row.name, text: findingForms[row.key]?.reason.value.trim() ?? '', photos: findingForms[row.key]?.evidence.photos.value.length ?? 0 }))
    : [];
  const parts = partCheckMode.value
    ? installedParts.value.map((part) => {
        const form = partForms[part.id];
        const serial = form?.serial.value.trim() ?? '';
        const serialText = part.noSerial ? 'Không có serial' : serial ? `Serial đang thấy: ${serial}` : 'Chưa ghi serial đang thấy';
        return {
          id: partKey(part.id),
          name: `Linh kiện · ${part.name}`,
          text: `Tem: ${sealLabel(form?.seal.value ?? '')} · ${serialText}${partMismatch(part) ? ' · Không khớp với lúc lắp' : ''}`,
          photos: form?.photo.photos.value.length ?? 0,
        };
      })
    : [];
  // Without per-line forms (a "not covered" conclusion, or no labour line), the general finding and its photos are sent.
  const general = lineMode.value
    ? []
    : [{ id: 'findings', name: 'Kết quả kiểm tra', text: findings.value.trim(), photos: showPhotos.value ? evidence.photos.value.length : 0 }];
  return [...general, ...lines, ...parts];
});
const resultSummary = computed(() => (notCovered.value
  ? `Không bảo hành · ${notCoveredReasonLabels[notCoveredReason.value]}`
  : inspectionResultLabels[sentResult.value]));

// The confirm step has its own buttons, and ignores the second click of a double click and any click in the first
// moment after it opens, so the click that opened it can never also send.
const CONFIRM_GUARD_MS = 400;
let confirmOpenedAt = 0;
function openConfirm() {
  error.value = '';
  confirming.value = true;
  confirmOpenedAt = performance.now();
  focusLater(() => confirmTitleEl.value);
}
// The confirm step puts "Sửa lại" where the form's send button was and "Xác nhận gửi" where "Đóng" was, so neither way
// does a button of another kind land under the pointer: "Gửi" opens the step with "Sửa lại" under it, and "Sửa lại"
// goes back with "Gửi" (which only opens the step again) under it, never "Đóng". The form's buttons also ignore clicks
// for the same short moment after going back, so the second click of a double click on "Sửa lại" does nothing.
let formShownAt = -Infinity;
function backToForm() {
  confirming.value = false;
  formShownAt = performance.now();
  focusLater(() => titleEl.value);
}
const confirmSettling = (event?: MouseEvent) => (event?.detail ?? 0) > 1 || performance.now() - confirmOpenedAt < CONFIRM_GUARD_MS;
function confirmSend(event?: MouseEvent) {
  if (confirmSettling(event)) return;
  void send();
}
// "Sửa lại" sits where "Gửi" was: the second click of the double click that opened the step must not bounce back.
function backFromFooter(event?: MouseEvent) {
  if (confirmSettling(event)) return;
  backToForm();
}
const formFooterSettling = () => performance.now() - formShownAt < CONFIRM_GUARD_MS;
function closeFromFooter() {
  if (formFooterSettling()) return;
  close();
}

function submit() {
  if (!props.claim || !props.mode || !canSend.value) return;
  if (formFooterSettling()) return;
  const invalid = validate(props.mode).message; // the time may have passed since the form was filled
  if (invalid) { error.value = invalid; return; }
  if (confirmNeeded.value) { openConfirm(); return; }
  void send();
}

async function send() {
  if (!props.claim || !props.mode || !canSend.value) return;
  // The server names the row it refused ("hạng mục công thứ 2", "linh kiện thứ 3"); the form keeps the order it was sent in.
  const sentOrder = lineMode.value ? findingRows.value.map((row) => row.key) : completionLineMode.value ? doneLines.value.map((line) => line.id) : [];
  submitting.value = true;
  error.value = '';
  serverRow.value = null;
  try {
    const updated = await run(props.claim, props.mode);
    confirming.value = false;
    emit('done', updated);
  } catch (reason) {
    const message = getSupportErrorMessage(
      reason,
      'Chưa xác nhận được kết quả. Vui lòng tải lại danh sách trước khi thực hiện lại.',
    );
    error.value = message;
    // Back on the form, whose "Đóng" now sits under the pointer: the same short guard as "Sửa lại" keeps a quick
    // second click from closing it.
    confirming.value = false;
    formShownAt = performance.now();
    const row = /(?:hạng mục công|linh kiện) thứ (\d+)/.exec(message);
    const rowId = row ? sentOrder[Number(row[1]) - 1] : undefined;
    if (rowId) serverRow.value = { id: rowId, text: message };
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Transition name="fh-modal">
    <div
      v-if="open && claim && mode"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-900/50 backdrop-blur-xs sm:p-4"
      @keydown.esc="onEscape"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="warranty-action-title"
        class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-(--shadow-e3) max-h-[90dvh] overflow-y-auto overscroll-contain"
      >
      <div class="flex items-center justify-between">
        <h3 id="warranty-action-title" ref="titleEl" tabindex="-1" class="text-base font-bold text-ink-900 focus:outline-none">{{ title }}</h3>
        <button type="button" class="w-9 h-9 -mr-1.5 rounded-xl text-ink-500 hover:bg-ink-100 hover:text-ink-700 flex items-center justify-center transition-colors" aria-label="Đóng" data-testid="warranty-action-x" @click="close">
          <X :size="18" />
        </button>
      </div>

      <p class="text-xs text-ink-600">
        Đơn <span class="font-mono font-bold text-brand-700">{{ claim.order.code }}</span> ·
        {{ claim.order.serviceName || 'Bảo hành dịch vụ' }}
      </p>

      <!-- The server refuses the completion until each faulty part has a new part recorded: that step comes first, here. -->
      <div v-if="needsReplacement" class="space-y-3" data-testid="warranty-part-pending">
        <p role="status" class="rounded-xl border border-warning-200 bg-warning-50 p-3 text-xs text-warning-900">
          Hãy ghi linh kiện mới thay cho: {{ pendingFaultyParts.map((part) => part.name).join(', ') }}. Ghi xong mới báo hoàn tất được.
        </p>
        <WarrantyPartReplacement :claim="claim" @changed="emit('changed', $event)" @busy="replacing = $event" />
      </div>

      <template v-if="!confirming && (mode === 'accept' || mode === 'reschedule')">
        <div v-if="customerSession" id="warranty-schedule" class="space-y-1" data-testid="warranty-customer-session">
          <p class="text-xs font-medium text-ink-700">Buổi khách đã chọn từ lịch của bạn</p>
          <p class="text-base font-semibold text-ink-900 font-num">{{ customerSession }}</p>
          <p class="text-xs text-ink-500">Buổi này do khách chọn từ lịch của bạn nên bạn không tự đổi được. Nếu cần dời, hãy nhắn tin hoặc gọi để khách tự đổi buổi.</p>
        </div>
        <div v-else id="warranty-schedule" class="space-y-1.5">
          <p class="text-xs font-medium text-ink-700">Buổi tới kiểm tra đã hẹn với khách (bắt buộc)</p>
          <BookingSessionPicker v-model="session" :sessions="sessions" compact />
          <p class="text-xs text-ink-500">Bạn hãy liên hệ khách hàng để thống nhất lịch. Bảo hành không thu phí công.</p>
        </div>
      </template>

      <template v-else-if="!confirming && mode === 'propose'">
        <section v-if="partCheckMode" class="space-y-2" data-testid="warranty-part-checks" aria-labelledby="warranty-part-checks-title">
          <div class="space-y-0.5">
            <p id="warranty-part-checks-title" class="text-xs font-semibold text-ink-900">Kiểm tra linh kiện đã lắp</p>
            <p class="text-xs text-ink-500">Đơn gốc có {{ installedParts.length }} linh kiện đã lắp. Kiểm tem, serial và chụp ảnh tem của từng linh kiện trước khi kết luận.</p>
          </div>
          <div v-if="hasPartMismatch" role="status" class="rounded-xl border border-warning-200 bg-warning-50 p-3 text-xs text-warning-900 space-y-2" data-testid="warranty-part-mismatch">
            <p>Tem hoặc serial không khớp với lúc lắp. Gợi ý: Không bảo hành, lý do "{{ notCoveredReasonLabels.third_party_repair }}".</p>
            <FhButton v-if="!suggestionApplied" variant="secondary" size="sm" data-testid="warranty-part-apply-suggestion" @click="applyMismatchSuggestion">Dùng gợi ý này</FhButton>
          </div>
          <div
            v-for="part in installedParts"
            :key="part.id"
            class="rounded-xl border p-3 space-y-2"
            :class="rowMessage(partKey(part.id))?.server ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`part-check-${part.id}`"
          >
            <div>
              <p class="text-xs font-semibold text-ink-900">{{ part.name }}</p>
              <p class="text-[11px] text-ink-500">
                {{ part.brandModel ? `${part.brandModel} · ` : '' }}SL {{ part.quantity }} · Serial gốc: {{ part.noSerial ? 'Không có serial' : (part.serial || 'Chưa ghi') }}
              </p>
            </div>
            <fieldset v-if="partForms[part.id]" class="space-y-1" :aria-describedby="rowMessage(partKey(part.id)) ? rowMsgId(partKey(part.id)) : undefined">
              <legend class="text-xs font-medium text-ink-700 mb-1">Tình trạng tem<span class="sr-only"> của {{ part.name }}</span></legend>
              <div class="flex flex-wrap gap-1.5">
                <label
                  v-for="option in SEAL_OPTIONS"
                  :key="option.value"
                  class="flex items-center gap-1.5 px-2.5 py-2 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
                  :class="partForms[part.id].seal.value === option.value ? 'border-brand-600 bg-brand-50' : ''"
                >
                  <input
                    v-model="partForms[part.id].seal.value"
                    type="radio"
                    :name="`seal-${part.id}`"
                    :value="option.value"
                    :aria-invalid="fieldInvalid(partKey(part.id), 'seal', partStarted(part.id))"
                    :data-testid="`part-${part.id}-seal-${option.value}`"
                  />
                  {{ option.label }}<span class="sr-only"> (tem của {{ part.name }})</span>
                </label>
              </div>
            </fieldset>
            <div v-if="partForms[part.id] && !part.noSerial" class="space-y-1">
              <label :for="`part-serial-${part.id}`" class="text-xs font-medium text-ink-700">Serial đang thấy<span class="sr-only"> của {{ part.name }}</span></label>
              <input
                :id="`part-serial-${part.id}`"
                v-model="partForms[part.id].serial.value"
                type="text"
                maxlength="120"
                autocapitalize="characters"
                placeholder="Nhập serial hiện tại trên linh kiện"
                class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
                :aria-describedby="rowMessage(partKey(part.id)) ? rowMsgId(partKey(part.id)) : undefined"
              />
            </div>
            <WarrantyLinePhotos
              v-if="partForms[part.id]"
              :evidence="partForms[part.id].photo"
              :line-name="part.name"
              hint="Ảnh tem hiện tại (bắt buộc, 1 ảnh)"
              :described-by="rowMessage(partKey(part.id)) ? rowMsgId(partKey(part.id)) : undefined"
              :invalid="fieldInvalid(partKey(part.id), 'photo', !!partForms[part.id].seal.value)"
              :disabled="submitting"
            />
            <p
              v-if="rowMessage(partKey(part.id))"
              :id="rowMsgId(partKey(part.id))"
              :role="rowMessage(partKey(part.id))?.server ? 'alert' : undefined"
              class="text-xs"
              :class="rowMessage(partKey(part.id))?.server ? 'text-danger-700' : 'text-ink-600'"
              :data-testid="`part-check-error-${part.id}`"
            >{{ rowMessage(partKey(part.id))?.text }}</p>
          </div>
        </section>
        <fieldset class="space-y-1.5" :aria-describedby="noEligibleLine ? 'warranty-no-eligible-line' : undefined">
          <legend class="text-xs font-medium text-ink-700 mb-1">Kết luận đề xuất</legend>
          <label
            v-for="(label, value) in selectableInspectionLabels"
            :key="value"
            class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs"
            :class="[result === value ? 'border-brand-600 bg-brand-50' : '', value === 'covered_workmanship' && noEligibleLine ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer']"
          >
            <input v-model="result" type="radio" name="warranty-result" :value="value" :disabled="value === 'covered_workmanship' && noEligibleLine" />
            {{ value === 'covered_workmanship' ? coveredLabel : label }}
          </label>
          <p v-if="noEligibleLine" id="warranty-no-eligible-line" class="text-xs text-ink-600" data-testid="warranty-no-eligible-line">
            Đơn gốc không còn hạng mục công nào trong hạn bảo hành vào ngày khách gửi yêu cầu, nên hệ thống không nhận kết luận "được bảo hành". Hãy chọn "Không được bảo hành" với lý do phù hợp, ví dụ "{{ notCoveredReasonLabels.expired }}".
          </p>
        </fieldset>
        <fieldset v-if="useLines && !notCovered" class="space-y-1.5" data-testid="covered-lines">
          <legend class="text-xs font-medium text-ink-700 mb-1">{{ pickableParts.length ? 'Công hoặc linh kiện nào bị lỗi?' : 'Hạng mục bảo hành nào bị lỗi?' }}</legend>
          <label
            v-for="line in warrantyLines"
            :key="line.id"
            class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
            :class="coveredIds.includes(line.id) ? 'border-brand-600 bg-brand-50' : ''"
          >
            <input v-model="coveredIds" type="checkbox" :value="line.id" />
            <span class="min-w-0 flex-1"><span class="mr-1 text-ink-500">Công sửa ·</span>{{ line.name }}</span>
          </label>
          <template v-if="pickableParts.length">
            <label
              v-for="part in pickableParts"
              :key="part.id"
              class="flex items-center gap-2 p-2.5 rounded-[var(--radius-sm)] border border-ink-300 text-xs cursor-pointer"
              :class="faultyIds.includes(part.id) ? 'border-brand-600 bg-brand-50' : ''"
            >
              <input v-model="faultyIds" type="checkbox" :value="part.id" :data-testid="`faulty-part-${part.id}`" />
              <span class="min-w-0 flex-1"><span class="mr-1 text-ink-500">Linh kiện ·</span>{{ part.name }}</span>
            </label>
            <p v-if="faultyParts.length" class="text-xs text-ink-600" data-testid="warranty-part-cost">{{ partCostNote }}</p>
          </template>
        </fieldset>
        <div v-if="lineMode" class="space-y-2" data-testid="finding-lines">
          <div
            v-for="row in findingRows"
            :key="row.key"
            class="rounded-xl border p-3 space-y-2"
            :class="rowMessage(row.key)?.server ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`finding-line-${row.key}`"
          >
            <p class="text-xs font-semibold text-ink-900"><span v-if="row.kind === 'part'" class="font-normal text-ink-500">Linh kiện · </span>{{ row.name }}</p>
            <div class="space-y-1">
              <div class="flex items-center justify-between">
                <label :for="`finding-reason-${row.key}`" class="text-xs font-medium text-ink-700">Lý do lỗi<span class="sr-only"> của {{ row.name }}</span> (tối thiểu {{ LINE_MIN_REASON }} ký tự)</label>
                <span class="text-[11px] font-num" :class="(findingForms[row.key]?.reason.value.trim().length ?? 0) < LINE_MIN_REASON ? 'text-ink-500' : 'text-success-700'">{{ findingForms[row.key]?.reason.value.trim().length ?? 0 }}/{{ LINE_MIN_REASON }}</span>
              </div>
              <textarea
                v-if="findingForms[row.key]"
                :id="`finding-reason-${row.key}`"
                v-model="findingForms[row.key].reason.value"
                rows="3"
                maxlength="2000"
                placeholder="Vì sao hạng mục này bị lỗi (vị trí, nguyên nhân bạn xác định)"
                class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
                :aria-invalid="fieldInvalid(row.key, 'reason', !!findingForms[row.key].reason.value.trim())"
                :aria-describedby="rowMessage(row.key) ? rowMsgId(row.key) : undefined"
              ></textarea>
            </div>
            <WarrantyLinePhotos
              v-if="findingForms[row.key]"
              :evidence="findingForms[row.key].evidence"
              :line-name="row.name"
              :hint="row.kind === 'part' ? 'Ảnh linh kiện lỗi (bắt buộc, từ 1 đến 3 ảnh)' : 'Ảnh bằng chứng (không bắt buộc, tối đa 3 ảnh)'"
              :described-by="rowMessage(row.key) ? rowMsgId(row.key) : undefined"
              :invalid="fieldInvalid(row.key, 'photo', !!findingForms[row.key].reason.value.trim())"
              :disabled="submitting"
            />
            <p
              v-if="rowMessage(row.key)"
              :id="rowMsgId(row.key)"
              :role="rowMessage(row.key)?.server ? 'alert' : undefined"
              class="text-xs"
              :class="rowMessage(row.key)?.server ? 'text-danger-700' : 'text-ink-600'"
              :data-testid="`finding-error-${row.key}`"
            >{{ rowMessage(row.key)?.text }}</p>
          </div>
        </div>
        <div v-if="notCovered" class="space-y-1">
          <label for="warranty-not-covered" class="text-xs font-medium text-ink-700">Lý do không bảo hành</label>
          <select
            id="warranty-not-covered"
            v-model="notCoveredReason"
            class="w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          >
            <option v-for="(label, value) in notCoveredReasonLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
        <div v-if="!lineMode" class="space-y-1">
          <label for="warranty-findings" class="text-xs font-medium text-ink-700">Kết quả kiểm tra</label>
          <textarea
            id="warranty-findings"
            v-model="findings"
            rows="4"
            maxlength="2000"
            placeholder="Mô tả tình trạng thực tế, vị trí lỗi và nguyên nhân bạn xác định"
            class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          ></textarea>
        </div>
        <p class="text-xs text-ink-500">{{ faultyParts.length ? 'Yêu cầu còn trong hạn được ghi nhận ngay, bạn sửa và thay linh kiện cho khách mà không cần quản lý dịch vụ duyệt.' : result === 'covered_workmanship' ? 'Lỗi do tay nghề được ghi nhận ngay, bạn sửa lại cho khách mà không cần quản lý dịch vụ duyệt.' : 'Kết luận chỉ là đề xuất. Quản lý dịch vụ sẽ duyệt trước khi thông báo cho khách hàng.' }}</p>
      </template>

      <template v-else-if="!confirming && !needsReplacement">
        <div v-if="completionLineMode" class="space-y-2" data-testid="completion-lines">
          <div
            v-for="line in doneLines"
            :key="line.id"
            class="rounded-xl border p-3 space-y-2"
            :class="rowMessage(line.id)?.server ? 'border-danger-300 bg-danger-50/40' : 'border-ink-200'"
            :data-testid="`completion-line-${line.id}`"
          >
            <p class="text-xs font-semibold text-ink-900">{{ line.name }}</p>
            <div class="space-y-1">
              <label :for="`completion-notes-${line.id}`" class="text-xs font-medium text-ink-700">Đã làm lại gì<span class="sr-only"> cho {{ line.name }}</span> (tối thiểu {{ LINE_MIN_DONE }} ký tự)</label>
              <textarea
                v-if="completionForms[line.id]"
                :id="`completion-notes-${line.id}`"
                v-model="completionForms[line.id].reason.value"
                rows="3"
                maxlength="2000"
                placeholder="Đã xử lý gì, thay gì cho hạng mục này"
                class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
                :aria-invalid="fieldInvalid(line.id, 'reason', !!completionForms[line.id].reason.value.trim())"
                :aria-describedby="rowMessage(line.id) ? rowMsgId(line.id) : undefined"
              ></textarea>
            </div>
            <WarrantyLinePhotos
              v-if="completionForms[line.id]"
              :evidence="completionForms[line.id].evidence"
              :line-name="line.name"
              hint="Ảnh sau bảo hành (bắt buộc, từ 1 đến 3 ảnh)"
              :described-by="rowMessage(line.id) ? rowMsgId(line.id) : undefined"
              :invalid="fieldInvalid(line.id, 'photo', !!completionForms[line.id].reason.value.trim())"
              :disabled="submitting"
            />
            <p
              v-if="rowMessage(line.id)"
              :id="rowMsgId(line.id)"
              :role="rowMessage(line.id)?.server ? 'alert' : undefined"
              class="text-xs"
              :class="rowMessage(line.id)?.server ? 'text-danger-700' : 'text-ink-600'"
              :data-testid="`completion-error-${line.id}`"
            >{{ rowMessage(line.id)?.text }}</p>
          </div>
        </div>
        <div v-else class="space-y-1">
          <label for="warranty-complete-notes" class="text-xs font-medium text-ink-700">Việc đã làm</label>
          <textarea
            id="warranty-complete-notes"
            v-model="note"
            rows="4"
            maxlength="2000"
            placeholder="Ghi chú hoàn tất (ít nhất 10 ký tự: đã làm gì, thay gì)"
            class="w-full p-2.5 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm"
          ></textarea>
        </div>
        <p class="text-xs text-ink-500">{{ completionLineMode
          ? (proofRequired
            ? 'Chỉ gửi khi đã sửa xong. Mỗi hạng mục cần ghi việc đã làm và có ảnh sau bảo hành riêng.'
            : 'Chỉ gửi khi đã sửa xong. Mỗi hạng mục cần ghi việc đã làm và có ảnh sau bảo hành riêng. Ảnh chung bên dưới không bắt buộc, khách xem được trong yêu cầu bảo hành.')
          : 'Chỉ gửi khi đã sửa xong. Ảnh sau khi sửa không bắt buộc, nhưng giúp tránh tranh cãi nếu khách phản đối.' }}</p>
      </template>

      <div v-else-if="confirming" data-testid="warranty-confirm" class="space-y-2">
        <p ref="confirmTitleEl" tabindex="-1" class="text-sm font-semibold text-ink-900 focus:outline-none">Kiểm tra lại trước khi gửi</p>
        <p class="text-xs text-ink-600">
          {{ mode === 'propose' && notCovered
            ? 'Kết luận "không bảo hành" là đề xuất: quản lý dịch vụ duyệt trước khi báo cho khách.'
            : mode === 'propose'
            ? 'Kết luận "được bảo hành" cho yêu cầu còn trong hạn được ghi nhận ngay, bạn sửa lại cho khách; yêu cầu quá hạn thì quản lý dịch vụ duyệt trước.'
            : 'Sau khi gửi, khách sẽ được nhờ xác nhận bảo hành đã hoàn tất.' }}
        </p>
        <p v-if="mode === 'propose'" class="text-xs text-ink-900" data-testid="confirm-result">Kết luận: <span class="font-semibold">{{ resultSummary }}</span></p>
        <ul class="space-y-2">
          <li v-for="item in summary" :key="item.id" class="rounded-xl border border-ink-200 p-3 text-xs space-y-0.5" :data-testid="`confirm-line-${item.id}`">
            <p class="font-semibold text-ink-900">{{ item.name }}</p>
            <p class="text-ink-700 break-words">{{ item.text }}</p>
            <p class="text-ink-500">{{ item.photos ? `${item.photos} ảnh đính kèm` : 'Không đính kèm ảnh' }}</p>
          </li>
        </ul>
      </div>

      <div v-if="showPhotos && !confirming" class="space-y-2" data-testid="warranty-photos">
        <span class="text-xs font-medium text-ink-700">
          {{ mode === 'complete' && completionLineMode ? 'Ảnh chung sau khi sửa' : 'Ảnh đính kèm' }} ({{ mode === 'propose' && evidenceRequired ? 'bắt buộc' : 'không bắt buộc' }}, tối đa {{ evidence.maxPhotos }} ảnh)
        </span>
        <div class="flex flex-wrap items-center gap-2">
          <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
            <img :src="photo.url" :alt="photo.name" class="w-20 h-20 object-cover rounded-xl border border-ink-200" />
            <button
              type="button"
              class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center disabled:opacity-50"
              :aria-label="`Bỏ ảnh ${photo.name}`"
              :disabled="evidence.uploading.value || submitting"
              @click="evidence.remove(index)"
            >
              <X :size="12" />
            </button>
          </div>
          <label
            v-if="evidence.photos.value.length < evidence.maxPhotos"
            class="inline-flex flex-col items-center justify-center w-20 h-20 rounded-xl border border-dashed border-ink-300 hover:border-brand-500 hover:bg-brand-50/30 text-ink-500 hover:text-brand-600 cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-brand-500"
            :class="{ 'opacity-60 pointer-events-none': evidence.uploading.value || submitting }"
          >
            <Camera :size="20" />
            <span class="text-xs mt-1">{{ evidence.uploading.value ? 'Đang tải…' : 'Thêm ảnh' }}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              class="sr-only"
              :disabled="evidence.uploading.value || submitting"
              :aria-label="mode === 'complete' ? 'Thêm ảnh sau khi sửa' : 'Thêm ảnh đính kèm'"
              @change="evidence.pick"
            />
          </label>
        </div>
      </div>

      <p v-if="error || evidence.error.value" role="alert" class="text-xs text-danger-700">
        {{ error || evidence.error.value }}
      </p>

      <p v-if="!confirming && !needsReplacement && !askingDiscard && submitHint" id="warranty-submit-hint" class="text-xs text-ink-600" data-testid="warranty-submit-hint">
        {{ submitHint }}
      </p>

      <!-- Each step has its own buttons; the safe choice always sits where the pointer was. -->
      <div v-if="askingDiscard" key="discard" role="group" aria-labelledby="warranty-discard-title" class="rounded-xl border border-warning-200 bg-warning-50 p-3 space-y-2" data-testid="warranty-discard-prompt">
        <p id="warranty-discard-title" class="text-sm font-semibold text-warning-900">Đóng mà chưa gửi?</p>
        <p class="text-xs text-warning-900">Nội dung và ảnh bạn đã nhập ở đây chưa được gửi và sẽ mất khi đóng.</p>
        <div class="flex gap-2">
          <FhButton ref="keepEditingButton" key="discard-keep" variant="secondary" size="sm" class="flex-1" data-testid="warranty-keep-editing" @click="keepEditing">Tiếp tục nhập</FhButton>
          <FhButton key="discard-close" variant="danger" size="sm" class="flex-1" data-testid="warranty-discard" @click="discardAndClose">Bỏ nội dung và đóng</FhButton>
        </div>
      </div>
      <div v-else-if="confirming" key="confirm-actions" class="flex gap-2 pt-2">
        <FhButton key="confirm-send" variant="primary" size="sm" class="flex-1" :loading="submitting" :disabled="submitting" data-testid="warranty-confirm-send" @click="confirmSend">
          {{ submitting ? 'Đang gửi yêu cầu…' : 'Xác nhận gửi' }}
        </FhButton>
        <FhButton key="confirm-back" variant="secondary" size="sm" class="flex-1" :disabled="submitting" data-testid="warranty-confirm-back" @click="backFromFooter">Sửa lại</FhButton>
      </div>
      <div v-else key="form-actions" class="flex gap-2 pt-2">
        <FhButton key="form-close" variant="ghost" size="sm" class="flex-1" :disabled="submitting || uploading || replacing" data-testid="warranty-close" @click="closeFromFooter">Đóng</FhButton>
        <FhButton
          v-if="!needsReplacement"
          key="form-submit"
          variant="primary"
          size="sm"
          class="flex-1"
          :loading="submitting"
          :disabled="!canSend"
          :aria-describedby="submitHint ? 'warranty-submit-hint' : undefined"
          data-testid="warranty-submit"
          @click="submit"
        >
          {{ submitting ? 'Đang gửi yêu cầu…' : submitLabel }}
        </FhButton>
      </div>
    </div>
  </div>
  </Transition>
</template>
