<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronRight, Package, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import MapTilerMap, { type MapMarker } from '../common/MapTilerMap.vue';
import WarrantyNextStep from '../WarrantyNextStep.vue';
import WarrantyPartRecordsModal from '../WarrantyPartRecordsModal.vue';
import { coverageKindLabel, describeCoverage, ordersApi, type WarrantyClaimView, type WarrantyCoverageRecord } from '../../api/orders.api';
import { warrantyClaimsApi, type WarrantyTrackingResponse } from '../../api/warranty-claims.api';
import { onWarrantyLocation, whileOffline } from '../../services/live-updates';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { formatDateTimeVN } from '../../utils/formatters';
import { partWarrantyLabel, partWarrantyStanding } from '../../utils/part-warranty';
import {
  claimDisplayMeta,
  claimToneToPillStatus,
  coverageStanding,
  customerInspectionLabels,
  customerNextStep,
  notCoveredReasonLabels,
  type InspectionResult,
  type NotCoveredReason,
} from '../../utils/warranty-claim';

const props = withDefaults(defineProps<{
  claim: WarrantyClaimView;
  coverageLabel?: string;
  hideHeader?: boolean;
  /** The warranty lines of the order: shows which are still covered and which the technician found faulty. */
  coverages?: WarrantyCoverageRecord[];
}>(), {
  hideHeader: false,
  coverages: () => [],
});

const emit = defineEmits<{ (e: 'updated', claim: WarrantyClaimView): void }>();

const MIN_NOTE = 10;

const meta = computed(() => claimDisplayMeta(props.claim));
const inspectionBadgeClasses = computed(() =>
  props.claim.inspection?.result === 'not_covered'
    ? 'border border-ink-200 bg-ink-100 text-ink-700'
    : 'border border-success-200 bg-success-50 text-success-700',
);
const nextStep = computed(() => customerNextStep(props.claim));

// Every line of the order with its standing, and the ones the technician found faulty (named only once a manager decided).
const lineRows = computed(() => props.coverages
  .filter((coverage) => coverage.status?.toUpperCase() !== 'VOIDED' || props.claim.coveredCoverageIds?.includes(coverage.id))
  .map((coverage) => ({
    id: coverage.id,
    kind: coverageKindLabel(describeCoverage(coverage).kind),
    name: describeCoverage(coverage).itemDescription,
    days: coverage.warrantyDaysSnapshot,
    standing: coverageStanding(coverage),
    faulty: !!props.claim.coveredCoverageIds?.includes(coverage.id),
  })));
const faultyRows = computed(() => lineRows.value.filter((row) => row.faulty));
// Parts of the job (installed at first or swapped during a warranty visit), looked up by id for names and promises.
const allParts = computed(() => [...(props.claim.originalPartRecords ?? []), ...(props.claim.replacedPartRecords ?? [])]);
const partById = (id: string) => allParts.value.find((part) => part.id === id);
// New claims: one entry per faulty line with its own reason and photos; older ones keep the separate blocks.
const lineFindingRows = computed(() => (props.claim.inspection?.lineFindings ?? [])
  .filter((finding) => !!finding && (finding.kind === 'labor' || finding.kind === 'part'))
  .map((finding) => {
    const row = finding.kind === 'labor' ? lineRows.value.find((line) => line.id === finding.id) : undefined;
    const part = finding.kind === 'part' ? partById(finding.id) : undefined;
    return {
      key: `${finding.kind}:${finding.id}`,
      kind: finding.kind,
      name: finding.kind === 'labor' ? row?.name ?? 'Hạng mục công' : part?.name ?? 'Linh kiện',
      standing: row?.standing ?? null,
      promise: part ? partWarrantyLabel({ ...part, source: part.source ?? '' }) : null,
      reason: finding.reason,
      photos: finding.evidenceRefs ?? [],
    };
  }));
const merged = computed(() => lineFindingRows.value.length > 0);
const faultyPartNames = computed(() => (props.claim.inspection?.faultyPartIds ?? []).map((id) => {
  const part = partById(id);
  const promise = part ? partWarrantyLabel({ ...part, source: part.source ?? '' }) : null;
  return `${part?.name ?? 'Linh kiện'}${promise ? ` (${promise})` : ''}`;
}));
const verdictLabel = computed(() => {
  const result = props.claim.inspection?.result;
  if (result === 'covered_workmanship' && faultyPartNames.value.length) return 'Được bảo hành miễn phí: lỗi do công sửa chữa và linh kiện';
  return customerInspectionLabels[result as InspectionResult] ?? 'Chưa xác định';
});
const partCheckRows = computed(() => (props.claim.partChecks ?? []).map((check) => ({
  id: check.declarationId,
  name: partById(check.declarationId)?.name ?? 'Linh kiện đã lắp',
  seal: check.sealStatus === 'intact' ? 'Tem còn nguyên' : check.sealStatus === 'broken' ? 'Tem bị rách, bóc' : 'Không còn tem',
  sealClass: check.sealStatus === 'intact' ? 'text-success-700' : check.sealStatus === 'broken' ? 'text-danger-700' : 'text-warning-700',
  photo: /^https?:\/\//i.test(check.photoRef) ? check.photoRef : null,
})));
// Parts swapped during this visit, and every installed part the technician warrants himself (FixHome warrants labour only).
const replacedNow = computed(() => (props.claim.replacedPartRecords ?? []).filter((part) => part.status === 'installed' && part.warrantyClaimId === props.claim.id));
const techPartRows = computed(() => allParts.value
  .filter((part, index, all) => part.status === 'installed' && part.source !== 'customer_supplied' && all.findIndex((other) => other.id === part.id) === index)
  .map((part) => ({
    id: part.id,
    name: part.name,
    days: part.warrantyDays ?? 0,
    standing: partWarrantyStanding(part),
    faulty: !!props.claim.inspection?.faultyPartIds?.some((id) => id === part.id || id === part.replacesId),
  })));
// What was redone on each faulty line with its after photos: the default per-line flow saves them here, not in the shared photos.
// "Hồ sơ linh kiện": counted from the claim, the records themselves load when it opens.
const partRecordsOpen = ref(false);
const partRecordCounts = computed(() => {
  const unique = [...new Map(allParts.value.map((part) => [part.id, part])).values()];
  const installed = unique.filter((part) => part.status === 'installed').length;
  const replaced = unique.filter((part) => part.status === 'replaced').length;
  const sub = [installed ? `${installed} đã lắp` : '', replaced ? `${replaced} đã thay` : ''].filter(Boolean).join(' · ');
  return { total: installed + replaced, sub };
});
const lineCompletionRows = computed(() => (props.claim.inspection?.lineCompletions ?? [])
  .filter((line) => !!line && (!!line.notes?.trim() || (line.evidenceRefs?.length ?? 0) > 0))
  .map((line, index) => {
    const coverage = props.coverages.find((item) => item.id === line.id);
    return {
      id: line.id,
      name: (coverage && describeCoverage(coverage).itemDescription) || `Hạng mục ${index + 1}`,
      notes: line.notes?.trim() ?? '',
      photos: line.evidenceRefs ?? [],
    };
  }));
// Without a general note the server stores the line notes joined as the shared note: say them once, per line.
const sharedNote = computed(() => {
  const note = props.claim.inspection?.reServiceNotes?.trim() ?? '';
  const joined = (props.claim.inspection?.lineCompletions ?? []).map((line) => line?.notes ?? '').join('\n').slice(0, 2000).trim();
  return note && note !== joined ? note : '';
});
const hasAfterService = computed(() => !!sharedNote.value
  || replacedNow.value.length > 0
  || !!props.claim.inspection?.reServiceEvidenceRefs?.length
  || lineCompletionRows.value.length > 0);
const waitingForMe = computed(
  () => props.claim.status === 'awaiting_customer' && !props.claim.customerResponse,
);
const agreed = computed(
  () => props.claim.status === 'awaiting_customer' && props.claim.customerResponse === 'agreed',
);

const completion = computed(() => props.claim.awaitingPrompt === 'completion');
const copy = computed(() =>
  completion.value
    ? {
        question: 'Kỹ thuật viên báo đã xử lý xong. Lỗi đã được khắc phục chưa?',
        agree: 'Đã khắc phục',
        dispute: 'Vẫn còn lỗi',
        reason: 'Lỗi còn lại như thế nào',
        agreed: 'Bạn đã xác nhận đã khắc phục. Quản lý dịch vụ sẽ xác nhận và đóng yêu cầu.',
        send: 'Gửi phản hồi',
      }
    : {
        question: 'Bạn có đồng ý với kết luận trên không?',
        agree: 'Đồng ý',
        dispute: 'Không đồng ý',
        reason: 'Lý do bạn không đồng ý',
        agreed: 'Bạn đã đồng ý với kết luận. Quản lý dịch vụ sẽ xác nhận và đóng yêu cầu.',
        send: 'Gửi phản đối',
      },
);

const disputing = ref(false);
const note = ref('');
const submitting = ref(false);
const error = ref('');
const lightboxPhoto = ref<{ url: string; label: string } | null>(null);

const proof = computed(() => props.claim.proof ?? null);
const trackingActive = computed(() => !!proof.value?.enRouteAt && !proof.value.arrivedAt);
const tracking = ref<WarrantyTrackingResponse | null>(null);
const trackingMarkers = computed<MapMarker[]>(() => {
  const markers: MapMarker[] = [];
  if (tracking.value?.technicianLocation) {
    markers.push({
      id: 'technician',
      lat: tracking.value.technicianLocation.lat,
      lng: tracking.value.technicianLocation.lng,
      color: '#16a34a',
    });
  }
  if (tracking.value?.destination) {
    markers.push({
      id: 'destination',
      lat: tracking.value.destination.lat,
      lng: tracking.value.destination.lng,
      color: '#2563eb',
    });
  }
  return markers;
});
const hasProofContent = computed(() => {
  const p = proof.value;
  return !!p && (!!p.enRouteAt || !!p.arrivedAt || p.faceVerified || p.beforePhotos.length > 0 || p.afterPhotos.length > 0);
});

// The technician's position arrives over the socket like an order's (no fixed polling); it is read once when the
// page opens, and every 15 s only while the socket is down.
let stopLocation: (() => void) | null = null;
let stopOffline: (() => void) | null = null;
function stopTracking() {
  stopLocation?.();
  stopOffline?.();
  stopLocation = stopOffline = null;
}
async function readTracking() {
  if (!trackingActive.value) return;
  try {
    tracking.value = await warrantyClaimsApi.getTracking(props.claim.id);
  } catch {
    /* the next position or the next offline tick retries silently */
  }
}
watch(
  [trackingActive, () => props.claim.id],
  ([active, claimId]) => {
    stopTracking();
    if (!active) {
      tracking.value = null;
      return;
    }
    void readTracking();
    stopLocation = onWarrantyLocation(claimId, (event) => {
      tracking.value = {
        technicianLocation: { lat: event.lat, lng: event.lng, updatedAt: event.updatedAt },
        destination: tracking.value?.destination ?? null,
      };
    });
    stopOffline = whileOffline(() => void readTracking(), 15_000);
  },
  { immediate: true },
);
onBeforeUnmount(stopTracking);

const canCancel = computed(() => props.claim.status === 'submitted'
  || (props.claim.status === 'accepted' && !props.claim.proof?.enRouteAt && !props.claim.visitCheckedInAt));
const confirmingCancel = ref(false);
async function cancelClaim() {
  if (submitting.value) return;
  submitting.value = true;
  error.value = '';
  try {
    emit('updated', await ordersApi.cancelWarrantyClaim(props.claim.serviceOrderId, props.claim.id));
    confirmingCancel.value = false;
  } catch (reason) {
    error.value = getSupportErrorMessage(reason, 'Chưa hủy được yêu cầu. Vui lòng tải lại trạng thái rồi thử lại.');
  } finally {
    submitting.value = false;
  }
}

async function respond(decision: 'agree' | 'dispute') {
  if (submitting.value) return;
  if (decision === 'dispute' && note.value.trim().length < MIN_NOTE) {
    error.value = `Vui lòng mô tả lý do ít nhất ${MIN_NOTE} ký tự.`;
    return;
  }
  submitting.value = true;
  error.value = '';
  try {
    const updated = await ordersApi.respondWarrantyClaim(props.claim.serviceOrderId, props.claim.id, {
      decision,
      ...(decision === 'dispute' ? { note: note.value.trim() } : {}),
    });
    disputing.value = false;
    note.value = '';
    emit('updated', updated);
  } catch (reason) {
    error.value = getSupportErrorMessage(
      reason,
      'Chưa xác nhận được kết quả. Vui lòng tải lại trạng thái trước khi thực hiện lại.',
    );
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div
    class="rounded-2xl border border-ink-200/80 bg-white p-4 sm:p-5 shadow-(--shadow-e1) space-y-4 text-sm"
  >
    <div v-if="!hideHeader" class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-ink-100">
      <span class="text-sm font-semibold text-ink-900">{{ coverageLabel || 'Yêu cầu bảo hành' }}</span>
      <FhStatusPill :status="claimToneToPillStatus(meta.tone)" :label="meta.label" />
    </div>

    <WarrantyNextStep :step="nextStep" />

    <div class="space-y-2">
      <h3 class="text-sm font-semibold text-ink-900">Sự cố bạn báo</h3>
      <p class="rounded-xl border border-ink-200/60 bg-ink-25/80 px-3.5 py-3 text-sm text-ink-800 whitespace-pre-line leading-relaxed text-pretty">{{ claim.description }}</p>
      <div v-if="claim.evidenceRefs?.length" class="flex flex-wrap gap-2 pt-0.5">
        <button
          v-for="(url, idx) in claim.evidenceRefs"
          :key="url"
          type="button"
          class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-ink-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          :aria-label="`Xem ảnh đính kèm ${idx + 1}`"
          @click="lightboxPhoto = { url, label: `Ảnh khách hàng đính kèm (${idx + 1})` }"
        >
          <img
            :src="url"
            alt="Ảnh đính kèm yêu cầu bảo hành"
            class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none"
          />
        </button>
      </div>
    </div>

    <p v-if="claim.submittedAfterExpiry" class="text-xs text-ink-600">
      Yêu cầu được gửi sau khi hạng mục hết hạn bảo hành, quản lý dịch vụ sẽ xem xét.
    </p>
    <div v-if="claim.resolutionNotes" class="border-t border-ink-100 pt-3.5 space-y-1">
      <p class="text-xs font-semibold text-ink-600">Phản hồi từ quản lý dịch vụ</p>
      <p class="text-sm leading-relaxed text-ink-800 text-pretty">{{ claim.resolutionNotes }}</p>
    </div>

    <!-- Kết luận kiểm tra: only after a manager decided. What the technician concluded, which lines are faulty, why. -->
    <section v-if="claim.inspection" class="space-y-3 rounded-xl border border-ink-200/80 bg-ink-25/60 p-4" data-testid="claim-inspection">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm font-semibold text-ink-900">Kết luận kiểm tra</h3>
        <span class="inline-flex items-center rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold" :class="inspectionBadgeClasses">
          {{ verdictLabel }}
        </span>
      </div>
      <div v-if="partCheckRows.length" class="space-y-1.5" data-testid="claim-part-checks">
        <p class="text-xs font-semibold text-ink-600">Kiểm tra linh kiện</p>
        <ul class="space-y-1.5">
          <li v-for="row in partCheckRows" :key="row.id" class="flex items-center justify-between gap-3 rounded-lg border border-ink-200/70 bg-white px-3 py-2">
            <span class="min-w-0 text-sm">
              <span class="block font-medium text-ink-900">{{ row.name }}</span>
              <span class="block text-xs text-ink-600">Tình trạng: <span class="font-semibold" :class="row.sealClass">{{ row.seal }}</span></span>
              <span v-if="!row.photo" class="block text-xs text-ink-500">Đã đính kèm ảnh tem kiểm tra</span>
            </span>
            <button
              v-if="row.photo"
              type="button"
              class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 shrink-0"
              :aria-label="`Phóng to ảnh tem ${row.name}`"
              @click="lightboxPhoto = { url: row.photo!, label: `Ảnh tem ${row.name}` }"
            >
              <img :src="row.photo" :alt="`Ảnh tem ${row.name}`" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
            </button>
          </li>
        </ul>
      </div>
      <p v-if="claim.inspection.result === 'not_covered' && claim.inspection.reasonCode" class="text-sm text-ink-700">
        <span class="font-medium text-ink-900">Lý do:</span>
        {{ notCoveredReasonLabels[claim.inspection.reasonCode as NotCoveredReason] ?? 'Lý do khác' }}
      </p>
      <div v-if="!merged && faultyRows.length" class="space-y-1.5" data-testid="claim-faulty-lines">
        <p class="text-xs font-semibold text-ink-600">{{ claim.inspection.result === 'covered_part' ? 'Công được bảo hành' : 'Hạng mục bị lỗi' }}</p>
        <ul class="space-y-1.5">
          <li v-for="row in faultyRows" :key="row.id" class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg border border-ink-200/70 bg-white px-3 py-2 text-sm">
            <span class="font-medium text-ink-900"><span v-if="row.kind" class="mr-1.5 text-xs font-normal text-ink-500">{{ row.kind }} ·</span>{{ row.name }}</span>
            <span class="text-xs" :class="row.standing.active ? 'text-success-700' : 'text-ink-500'">{{ row.standing.label }}</span>
          </li>
        </ul>
      </div>
      <div v-if="!merged && faultyPartNames.length" class="space-y-1 rounded-lg border border-ink-200/70 bg-white px-3 py-2" data-testid="claim-faulty-parts">
        <p class="text-xs font-semibold text-ink-600">Linh kiện bị lỗi</p>
        <p class="text-sm text-ink-900">{{ faultyPartNames.join(', ') }}</p>
        <p class="text-xs text-ink-500">Bạn không phải trả thêm khi thợ xử lý lại.</p>
      </div>
      <div v-if="merged" class="space-y-2" data-testid="claim-line-findings">
        <p class="text-xs font-semibold text-ink-600">Hạng mục bị lỗi</p>
        <ul class="space-y-2">
          <li v-for="row in lineFindingRows" :key="row.key" class="space-y-2 rounded-lg border border-ink-200/70 bg-white px-3 py-2.5" data-testid="claim-line-finding">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span class="text-sm font-medium text-ink-900">
                {{ row.name }}
                <span class="ml-1.5 rounded-full border border-ink-200 px-2 py-0.5 text-[11px] font-medium text-ink-600">{{ row.kind === 'labor' ? 'Công sửa' : 'Linh kiện' }}</span>
              </span>
              <span v-if="row.standing" class="text-xs" :class="row.standing.active ? 'text-success-700' : 'text-ink-500'">{{ row.standing.label }}</span>
              <span v-else-if="row.promise" class="text-xs text-ink-500">{{ row.promise }}</span>
            </div>
            <div class="space-y-1.5 border-t border-ink-100 pt-2">
              <p class="text-xs font-semibold text-ink-600">Lý do</p>
              <p class="whitespace-pre-line text-sm text-ink-800">{{ row.reason }}</p>
              <div v-if="row.photos.length" class="flex flex-wrap gap-2">
                <button
                  v-for="(url, idx) in row.photos"
                  :key="url"
                  type="button"
                  class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                  :aria-label="`Xem ảnh ${row.name} ${idx + 1}`"
                  @click="lightboxPhoto = { url, label: `Ảnh ${row.name} (${idx + 1})` }"
                >
                  <img :src="url" :alt="`Ảnh ${row.name}`" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
                </button>
              </div>
            </div>
          </li>
        </ul>
        <p v-if="lineFindingRows.some((row) => row.kind === 'part')" class="text-xs text-ink-500">Bạn không phải trả thêm khi thợ xử lý lại.</p>
      </div>
      <p v-if="!merged && claim.inspection.findings" class="whitespace-pre-line text-sm text-ink-700">
        <span class="font-medium text-ink-900">Chẩn đoán:</span> {{ claim.inspection.findings }}
      </p>
      <div v-if="claim.inspection.evidenceRefs?.length" class="space-y-1.5">
        <p class="text-xs font-medium text-ink-600">Ảnh kiểm tra</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="(url, idx) in claim.inspection.evidenceRefs"
            :key="url"
            type="button"
            class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            :aria-label="`Xem ảnh kiểm tra ${idx + 1}`"
            @click="lightboxPhoto = { url, label: `Ảnh kiểm tra (${idx + 1})` }"
          >
            <img :src="url" alt="Ảnh kiểm tra" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
          </button>
        </div>
      </div>
    </section>

    <!-- Sau khi xử lý: what the technician did and the photos of the result -->
    <section v-if="hasAfterService" class="space-y-2.5 rounded-xl border border-ink-200/80 bg-ink-25/60 p-4" data-testid="claim-after-service">
      <h3 class="text-sm font-semibold text-ink-900">Sau khi xử lý</h3>
      <p v-if="replacedNow.length" class="text-sm text-ink-800" data-testid="claim-replaced-parts">Đã thay linh kiện: {{ replacedNow.map((part) => part.name).join(', ') }}</p>
      <ul v-if="lineCompletionRows.length" class="space-y-2" data-testid="claim-line-completions">
        <li
          v-for="(row, rowIdx) in lineCompletionRows"
          :key="`${row.id}-${rowIdx}`"
          class="space-y-1.5 rounded-lg border border-ink-200/70 bg-white px-3 py-2.5"
          data-testid="claim-line-completion"
        >
          <p class="text-sm font-medium text-ink-900">{{ row.name }}</p>
          <p v-if="row.notes" class="whitespace-pre-line text-sm text-ink-700">{{ row.notes }}</p>
          <div v-if="row.photos.length" class="flex flex-wrap gap-2">
            <button
              v-for="(url, idx) in row.photos"
              :key="url"
              type="button"
              class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              :aria-label="`Xem ảnh sau xử lý ${row.name} ${idx + 1}`"
              @click="lightboxPhoto = { url, label: `Ảnh sau xử lý ${row.name} (${idx + 1})` }"
            >
              <img :src="url" :alt="`Ảnh sau xử lý ${row.name}`" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
            </button>
          </div>
        </li>
      </ul>
      <p v-if="sharedNote" class="whitespace-pre-line text-sm text-ink-700">{{ sharedNote }}</p>
      <div v-if="claim.inspection?.reServiceEvidenceRefs?.length" class="flex flex-wrap gap-2">
        <button
          v-for="(url, idx) in claim.inspection.reServiceEvidenceRefs"
          :key="url"
          type="button"
          class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          :aria-label="`Xem ảnh sau xử lý ${idx + 1}`"
          @click="lightboxPhoto = { url, label: `Ảnh sau xử lý (${idx + 1})` }"
        >
          <img :src="url" alt="Ảnh sau xử lý" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
        </button>
      </div>
    </section>

    <!-- Bảo hành của đơn này: every line, still covered or not -->
    <section v-if="lineRows.length || techPartRows.length" class="space-y-2" data-testid="claim-order-lines">
      <h3 class="text-sm font-semibold text-ink-900">Bảo hành của đơn này</h3>
      <ul v-if="lineRows.length" class="space-y-1.5">
        <li
          v-for="row in lineRows"
          :key="row.id"
          class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg px-3 py-2 text-sm"
          :class="row.faulty ? 'border border-brand-200/80 bg-brand-50/60' : 'bg-ink-25/80'"
        >
          <span class="font-medium text-ink-900">
            <span v-if="row.kind" class="mr-1.5 text-xs font-normal text-ink-500">{{ row.kind }} ·</span>{{ row.name }}
            <span v-if="row.faulty" class="ml-1.5 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">Bị lỗi</span>
          </span>
          <span class="text-xs font-num" :class="row.standing.active ? 'text-success-700' : 'text-ink-500'">
            <template v-if="row.days">{{ row.days }} ngày · </template>{{ row.standing.label }}
          </span>
        </li>
      </ul>
      <div v-if="techPartRows.length" class="space-y-1.5" data-testid="claim-tech-parts">
        <p class="text-xs font-semibold text-ink-600">Linh kiện (thợ bảo hành riêng)</p>
        <ul class="space-y-1.5">
          <li
            v-for="row in techPartRows"
            :key="row.id"
            class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg px-3 py-2 text-sm"
            :class="row.faulty ? 'border border-brand-200/80 bg-brand-50/60' : 'bg-ink-25/80'"
          >
            <span class="font-medium text-ink-900">
              <span class="mr-1.5 text-xs font-normal text-ink-500">Linh kiện ·</span>{{ row.name }}
              <span v-if="row.faulty" class="ml-1.5 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">Bị lỗi</span>
            </span>
            <span class="text-xs" :class="row.standing.active ? 'text-success-700' : 'text-ink-500'">{{ row.standing.label }}</span>
          </li>
        </ul>
        <p class="text-xs text-ink-500">Linh kiện do thợ bảo hành riêng. FixHome ghi lại để theo dõi.</p>
      </div>
    </section>

    <button
      v-if="partRecordCounts.total"
      type="button"
      class="flex w-full items-center gap-3 rounded-xl border border-ink-100 bg-white px-3.5 py-3 text-left hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      data-testid="claim-part-records-link"
      @click="partRecordsOpen = true"
    >
      <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700" aria-hidden="true"><Package :size="18" /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold text-ink-900">Hồ sơ linh kiện ({{ partRecordCounts.total }})</span>
        <span class="block text-xs text-ink-600">{{ partRecordCounts.sub }}</span>
      </span>
      <ChevronRight :size="16" class="shrink-0 text-ink-400" aria-hidden="true" />
    </button>
    <WarrantyPartRecordsModal :order-id="claim.serviceOrderId" :open="partRecordsOpen" @close="partRecordsOpen = false" />

    <section
      v-if="hasProofContent && proof"
      class="border-t border-ink-100 pt-4 space-y-2.5"
      data-testid="warranty-customer-proof"
    >
      <h3 class="text-sm font-semibold text-ink-900">Minh chứng tại hiện trường</h3>
      <ul class="space-y-1 text-xs text-ink-600">
        <li v-if="proof.enRouteAt">Di chuyển lúc <span class="font-num font-medium text-ink-800">{{ formatDateTimeVN(proof.enRouteAt) }}</span></li>
        <li v-if="proof.arrivedAt">
          Đến nơi lúc <span class="font-num font-medium text-ink-800">{{ formatDateTimeVN(proof.arrivedAt) }}</span>
          <template v-if="proof.distanceMeters !== null"> (cách điểm hẹn {{ Math.round(proof.distanceMeters) }} m)</template>
        </li>
        <li v-if="proof.faceVerified" class="text-ink-800 font-medium">Đã xác minh khuôn mặt kỹ thuật viên</li>
      </ul>
      <div v-if="trackingActive && tracking?.technicianLocation" class="overflow-hidden rounded-xl border border-ink-200" data-testid="warranty-tracking-map">
        <MapTilerMap :center="tracking.technicianLocation" :markers="trackingMarkers" height-class="h-44 sm:h-52" />
      </div>
      <div v-if="proof.beforePhotos.length" class="space-y-1.5">
        <p class="text-xs font-medium text-ink-600">Ảnh hiện trường trước sửa</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="(url, idx) in proof.beforePhotos"
            :key="url"
            type="button"
            class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            :aria-label="`Xem ảnh hiện trường trước sửa ${idx + 1}`"
            @click="lightboxPhoto = { url, label: `Ảnh hiện trường trước sửa (${idx + 1})` }"
          >
            <img :src="url" alt="Ảnh hiện trường trước sửa" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
          </button>
        </div>
      </div>
      <div v-if="proof.afterPhotos.length" class="space-y-1.5">
        <p class="text-xs font-medium text-ink-600">Ảnh sau khi bảo hành</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="(url, idx) in proof.afterPhotos"
            :key="url"
            type="button"
            class="group relative h-16 w-16 sm:h-18 sm:w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            :aria-label="`Xem ảnh sau khi bảo hành ${idx + 1}`"
            @click="lightboxPhoto = { url, label: `Ảnh sau khi bảo hành (${idx + 1})` }"
          >
            <img :src="url" alt="Ảnh sau khi bảo hành" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none" />
          </button>
        </div>
      </div>
    </section>

    <div v-if="canCancel" class="space-y-2" data-testid="claim-cancel">
      <FhButton v-if="!confirmingCancel" variant="secondary" size="md" :disabled="submitting" @click="confirmingCancel = true">Hủy yêu cầu</FhButton>
      <div v-else class="rounded-xl border border-ink-200 bg-ink-25/80 p-3 space-y-2">
        <p class="text-sm text-ink-800">Bạn muốn hủy yêu cầu này? Kỹ thuật viên sẽ được báo và buổi hẹn được nhả.</p>
        <div class="flex gap-2">
          <FhButton variant="primary" size="md" :loading="submitting" :disabled="submitting" data-testid="claim-cancel-confirm" @click="cancelClaim">Xác nhận hủy</FhButton>
          <FhButton variant="secondary" size="md" :disabled="submitting" @click="confirmingCancel = false">Giữ lại</FhButton>
        </div>
      </div>
      <p v-if="error && !waitingForMe" class="text-sm text-danger-700" role="alert">{{ error }}</p>
    </div>

    <!-- Single warm focus surface only when customer action is requested -->
    <div v-if="waitingForMe" class="rounded-xl border border-warning-200 bg-warning-50/55 p-4 space-y-3" data-testid="claim-decision">
      <template v-if="!disputing">
        <p class="text-sm font-semibold text-ink-900 text-pretty">{{ copy.question }}</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <FhButton variant="primary" size="md" block :disabled="submitting" :loading="submitting" @click="respond('agree')">
            {{ copy.agree }}
          </FhButton>
          <FhButton variant="secondary" size="md" block :disabled="submitting" @click="disputing = true">
            {{ copy.dispute }}
          </FhButton>
        </div>
      </template>
      <template v-else>
        <label :for="`dispute-${claim.id}`" class="block text-sm font-semibold text-ink-900">{{ copy.reason }}</label>
        <textarea
          :id="`dispute-${claim.id}`"
          v-model="note"
          rows="3"
          maxlength="2000"
          class="w-full p-3 bg-white border border-ink-300 rounded-xl text-sm text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:border-brand-600"
        ></textarea>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <FhButton variant="secondary" size="md" block :disabled="submitting" @click="disputing = false">Quay lại</FhButton>
          <FhButton variant="primary" size="md" block :loading="submitting" :disabled="submitting" @click="respond('dispute')">
            {{ submitting ? 'Đang gửi yêu cầu…' : copy.send }}
          </FhButton>
        </div>
      </template>
      <p v-if="error" role="alert" class="text-sm text-danger-700">{{ error }}</p>
    </div>

    <p v-if="!hideHeader" class="text-xs text-ink-500">
      Gửi lúc {{ formatDateTimeVN(claim.submittedAt) }}
      <template v-if="claim.resolvedAt"> · Hoàn tất lúc {{ formatDateTimeVN(claim.resolvedAt) }}</template>
      <template v-if="claim.technician"> · Kỹ thuật viên: {{ claim.technician.fullName }}</template>
    </p>

    <p v-if="agreed" role="status" class="rounded-xl border border-ink-200 bg-ink-50 px-3.5 py-2.5 text-sm text-ink-700">{{ copy.agreed }}</p>

    <Teleport to="body">
      <div
        v-if="lightboxPhoto"
        class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 backdrop-blur-xs p-4"
        @click="lightboxPhoto = null"
        @keydown.esc="lightboxPhoto = null"
      >
        <div
          role="dialog"
          aria-modal="true"
          :aria-label="lightboxPhoto.label"
          class="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius-lg)] bg-white shadow-(--shadow-e3)"
          @click.stop
        >
          <div class="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
            <span class="text-sm font-semibold text-ink-900">{{ lightboxPhoto.label }}</span>
            <button
              type="button"
              class="flex h-11 w-11 items-center justify-center rounded-[var(--radius-sm)] text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-brand-600"
              aria-label="Đóng xem ảnh"
              @click="lightboxPhoto = null"
            >
              <X :size="20" aria-hidden="true" />
            </button>
          </div>
          <div class="flex min-h-64 max-h-[75vh] flex-1 items-center justify-center bg-ink-950 p-4">
            <img :src="lightboxPhoto.url" :alt="lightboxPhoto.label" class="max-h-[68vh] max-w-full rounded-lg object-contain" />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
