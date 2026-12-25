<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, Image, RefreshCw } from 'lucide-vue-next';
import FhMoney from '../FhMoney.vue';
import { partWarrantyLabel } from '../../utils/part-warranty';
import { smPartDeclarationsApi, type PartDeclarationView, type PartEvidenceView } from '../../api/sm-part-declarations.api';
import type { ConsolePartRecordSummary } from '../../api/orders.api';

const props = defineProps<{
  orderId: string;
  accessToken: string | null;
  sessionKey: string;
  canRead: boolean;
  summary?: ConsolePartRecordSummary;
}>();

const open = ref(false);
const loading = ref(false);
const loadError = ref(false);
const declarations = ref<PartDeclarationView[]>([]);
const failedPhotoIds = ref(new Set<string>());
let generation = 0;
let activeController: AbortController | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const FLAG_LABELS: Record<string, string> = {
  PARTS_RATIO_HIGH: 'Tỷ lệ giá tham chiếu cần rà soát',
  RECEIPT_MARKUP_HIGH: 'Giá tham chiếu và chứng từ cần rà soát',
  SERIAL_DUPLICATE: 'Mã sê-ri cần rà soát',
  CUSTOMER_PAID_MISMATCH: 'Số tiền khách báo cần rà soát',
};
const STATUS_LABELS: Record<string, string> = {
  declared: 'Đã khai báo', approved: 'Đã được duyệt', installed: 'Đã lắp', not_used: 'Không sử dụng',
};
const PHOTO_LABELS = { partOld: 'Linh kiện cũ', partNew: 'Linh kiện mới', partInstalled: 'Sau khi lắp', partReceipt: 'Chứng từ' } as const;

function clearTimer() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}

function clearEvidence() {
  declarations.value = [];
  failedPhotoIds.value = new Set();
}

function invalidate() {
  generation += 1;
  activeController?.abort();
  activeController = null;
  clearTimer();
  clearEvidence();
  loading.value = false;
  loadError.value = false;
}

function isCurrent(requestGeneration: number, orderId: string, sessionKey: string) {
  return open.value && props.canRead && !!props.accessToken
    && requestGeneration === generation && orderId === props.orderId && sessionKey === props.sessionKey;
}

async function loadDeclarations(scheduleRefresh = true) {
  if (!open.value || !props.canRead || !props.accessToken || !props.orderId) return;
  const requestGeneration = ++generation;
  const requestedOrderId = props.orderId;
  const requestedSession = props.sessionKey;
  activeController?.abort();
  clearTimer();
  clearEvidence();
  loadError.value = false;
  loading.value = true;
  const controller = new AbortController();
  activeController = controller;
  try {
    const rows = await smPartDeclarationsApi.list(requestedOrderId, { accessToken: props.accessToken, signal: controller.signal });
    if (!isCurrent(requestGeneration, requestedOrderId, requestedSession)) return;
    declarations.value = rows;
    if (scheduleRefresh) {
      // The backend signs each image for 300 seconds; renew with a 30 second safety margin.
      refreshTimer = setTimeout(() => { void loadDeclarations(); }, 270_000);
    }
  } catch {
    if (isCurrent(requestGeneration, requestedOrderId, requestedSession)) loadError.value = true;
  } finally {
    if (isCurrent(requestGeneration, requestedOrderId, requestedSession)) loading.value = false;
  }
}

function toggle() {
  if (!props.canRead) return;
  open.value = !open.value;
  if (open.value) void loadDeclarations();
  else invalidate();
}

function markPhotoFailed(id: string) {
  failedPhotoIds.value = new Set(failedPhotoIds.value).add(id);
}

function photoGroups(part: PartDeclarationView): Array<{ label: string; items: PartEvidenceView[] }> {
  return Object.entries(PHOTO_LABELS).map(([key, label]) => ({ label, items: part.photos[key as keyof typeof PHOTO_LABELS] }));
}

watch(() => [props.orderId, props.sessionKey, props.canRead, props.accessToken] as const, () => {
  open.value = false;
  invalidate();
});

onUnmounted(invalidate);
</script>

<template>
  <section class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs sm:p-6" data-testid="sm-part-declarations-panel">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2 text-ink-900">
        <Image :size="18" class="shrink-0 text-brand-600" aria-hidden="true" />
        <h3 class="font-bold text-base">Hồ sơ linh kiện</h3>
      </div>
      <button
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded-lg border border-ink-200 px-3 text-sm font-semibold text-ink-800 transition-colors hover:bg-ink-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="!canRead"
        :aria-expanded="open"
        @click="toggle"
      >
        {{ canRead ? (open ? 'Thu gọn' : 'Mở hồ sơ') : 'Không có quyền xem' }}
        <ChevronUp v-if="open" :size="16" aria-hidden="true" />
        <ChevronDown v-else :size="16" aria-hidden="true" />
      </button>
    </div>

    <div v-if="!canRead" class="mt-4 rounded-xl bg-ink-25 px-4 py-3 text-sm text-ink-600" role="status">Bạn không có quyền xem hồ sơ linh kiện của đơn này.</div>
    <div v-else-if="open" class="mt-4 space-y-4 border-t border-ink-100 pt-4">
      <div v-if="loading" class="text-sm text-ink-500" role="status" aria-live="polite">Đang tải hồ sơ linh kiện…</div>
      <div v-else-if="loadError" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-ink-25 px-4 py-3">
        <p class="text-sm text-ink-700">Chưa tải được hồ sơ linh kiện.</p>
        <button type="button" class="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="void loadDeclarations()">
          <RefreshCw :size="15" aria-hidden="true" /> Tải lại
        </button>
      </div>
      <template v-else>
        <dl class="grid gap-3 rounded-xl border border-ink-100 bg-ink-25/60 p-4 sm:grid-cols-2">
          <div>
            <dt class="text-xs font-medium text-ink-600">Số tiền khách báo đã trả trực tiếp (dữ liệu cũ, trước 21/12/2026)</dt>
            <dd class="mt-1 font-num text-sm font-semibold text-ink-900">
              <FhMoney v-if="summary?.customerReportedPaidVnd !== null && summary?.customerReportedPaidVnd !== undefined" :amount="summary.customerReportedPaidVnd" />
              <span v-else>{{ summary?.customerReportedPaidVnd === null ? 'Chưa ghi nhận' : 'Dữ liệu chưa có trong bản đọc' }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-ink-600">Cờ cần rà soát</dt>
            <dd class="mt-1 flex flex-wrap gap-2">
              <span v-for="flag in summary?.flags ?? []" :key="flag" class="rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700">{{ FLAG_LABELS[flag] ?? 'Cần rà soát' }}</span>
              <span v-if="summary?.flags?.length === 0" class="text-sm text-ink-500">Chưa có cờ cần rà soát.</span>
              <span v-else-if="summary?.flags === undefined" class="text-sm text-ink-500">Dữ liệu cờ chưa có trong bản đọc.</span>
            </dd>
          </div>
        </dl>

        <p class="text-xs text-ink-600">Giá linh kiện và số tiền khách báo là thông tin tham khảo ngoài tổng tiền nền tảng. Không cộng các giá trị trong mục này.</p>
        <p v-if="!declarations.length" class="rounded-xl border border-dashed border-ink-200 px-4 py-5 text-center text-sm text-ink-500">Chưa có bản ghi linh kiện.</p>
        <article v-for="part in declarations" :key="part.id" class="space-y-3 rounded-xl border border-ink-100 p-4" :data-testid="`part-declaration-${part.id}`">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <h4 class="font-semibold text-ink-900">{{ part.name }}<span v-if="part.brandModel" class="font-normal text-ink-600"> · {{ part.brandModel }}</span></h4>
              <p class="mt-1 text-xs text-ink-600">Số lượng: <span class="font-num">{{ part.quantity }}</span> · {{ STATUS_LABELS[part.status] }}</p>
            </div>
            <div class="text-right text-sm">
              <template v-if="part.source === 'customer_supplied'">
                <p class="font-semibold text-ink-900">Giá hiệu lực: <FhMoney :amount="0" /></p>
                <p v-if="part.referencePriceVnd !== 0" class="mt-1 max-w-64 text-xs text-ink-600">Dữ liệu cũ ghi nhận <FhMoney :amount="part.referencePriceVnd" />; không xem là khoản thu và không cộng vào tổng.</p>
                <p v-else class="mt-1 text-xs text-ink-600">Khách tự chuẩn bị linh kiện.</p>
              </template>
              <p v-else class="font-semibold text-ink-900">Giá tham chiếu: <FhMoney :amount="part.referencePriceVnd" /></p>
            </div>
          </div>

          <dl class="grid gap-2 border-t border-ink-100 pt-3 text-sm sm:grid-cols-2">
            <div><dt class="text-xs text-ink-600">Số tiền trên chứng từ</dt><dd class="mt-1 font-num font-medium text-ink-900"><FhMoney v-if="part.receiptAmountVnd !== null" :amount="part.receiptAmountVnd" /><span v-else>Chưa ghi nhận</span></dd></div>
            <div v-if="partWarrantyLabel(part)"><dt class="text-xs text-ink-600">Bảo hành của thợ</dt><dd class="mt-1 text-ink-900">{{ partWarrantyLabel(part) }}<span class="block text-xs text-ink-600">Cam kết của thợ để đối chiếu tranh chấp, FixHome chỉ bảo hành tiền công.</span></dd></div>
            <div><dt class="text-xs text-ink-600">Mã sê-ri</dt><dd class="mt-1 text-ink-900">{{ part.noSerial ? 'Không có mã sê-ri' : (part.serial || 'Chưa ghi nhận') }}</dd></div>
          </dl>

          <div v-for="group in photoGroups(part)" :key="group.label" class="space-y-2">
            <h5 class="text-xs font-semibold text-ink-700">{{ group.label }} ({{ group.items.length }})</h5>
            <div v-if="group.items.length" class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div v-for="photo in group.items" :key="photo.id" class="overflow-hidden rounded-lg border border-ink-100">
                <img :src="photo.mediaUrl" :alt="`${part.name} · ${group.label}`" referrerpolicy="no-referrer" class="aspect-square w-full object-cover" @error="markPhotoFailed(photo.id)" />
                <p class="px-2 py-1.5 text-xs text-ink-600">{{ failedPhotoIds.has(photo.id) ? 'Ảnh không tải được.' : group.label }}</p>
              </div>
            </div>
            <p v-else class="text-xs text-ink-500">Chưa có ảnh.</p>
          </div>

          <button v-if="failedPhotoIds.size" type="button" class="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="void loadDeclarations()">
            <RefreshCw :size="15" aria-hidden="true" /> Tải lại ảnh
          </button>
        </article>
      </template>
    </div>
  </section>
</template>
