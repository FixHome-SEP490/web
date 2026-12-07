<script setup lang="ts">
import { computed, onMounted, ref, toRef, watch } from 'vue';
import { AlertTriangle, CheckCircle2, Clock, PackageCheck, Search, XCircle } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { FhButton, FhSkeleton, FhStatusPill } from '..';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleStatCard from './ConsoleStatCard.vue';
import PartReturnReviewModal from './PartReturnReviewModal.vue';
import { consoleField, consoleSearchField } from './console-ui';
import { useAuthStore } from '../../stores/auth';
import {
  isPartReturnsUnavailableError,
  partRequestsApi,
  type PartReturnConditionType,
  type PartReturnRequestRecord,
  type PartReturnRequestStatus,
  type PartReturnRequestSummaryMeta,
} from '../../api/part-requests.api';
import { warehousesApi, type Warehouse } from '../../api/warehouses.api';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });
const emit = defineEmits<{ (e: 'pending-count', count: number): void }>();

const auth = useAuthStore();
const isAdmin = computed(() => auth.hasRole('ADMIN'));
const canReview = computed(() => auth.hasRole('SERVICE_MANAGER'));
const isActive = toRef(props, 'active');

const hasLoaded = ref(false);
const loading = ref(true);
const refreshing = ref(false);
const loadError = ref(false);
const unavailable = ref(false);
const rows = ref<PartReturnRequestRecord[]>([]);
const warehouses = ref<Warehouse[]>([]);
const summary = ref<PartReturnRequestSummaryMeta>({
  pendingCount: 0,
  acceptedCount: 0,
  partiallyAcceptedCount: 0,
  rejectedCount: 0,
});
const total = ref(0);
const page = ref(1);
const pageSize = 20;

const statusFilter = ref<PartReturnRequestStatus | 'ALL'>('ALL');
const warehouseFilter = ref<string>('ALL');
const searchQuery = ref('');

const reviewOpen = ref(false);
const activeRequest = ref<PartReturnRequestRecord | null>(null);

const STATUS_META: Record<PartReturnRequestStatus, { label: string; pillStatus: string }> = {
  PENDING: { label: 'Chờ xác nhận', pillStatus: 'PENDING_APPROVAL' },
  ACCEPTED: { label: 'Nhận đủ', pillStatus: 'VERIFIED' },
  PARTIALLY_ACCEPTED: { label: 'Nhận một phần', pillStatus: 'PENDING_CONFIRMATION' },
  REJECTED: { label: 'Từ chối nhận', pillStatus: 'REJECTED' },
};

const CONDITION_LABEL: Record<PartReturnConditionType, string> = {
  GOOD: 'Nguyên vẹn',
  SCRATCHED: 'Trầy xước / bóc hộp',
  DAMAGED: 'Hư hỏng / lỗi',
};

let requestVersion = 0;
const loadRequests = async () => {
  const version = ++requestVersion;
  const isInitial = !hasLoaded.value;
  if (isInitial) {
    loading.value = true;
  } else {
    refreshing.value = true;
  }
  loadError.value = false;
  unavailable.value = false;
  try {
    const res = await partRequestsApi.getReturnRequests({
      status: statusFilter.value,
      warehouseId: isAdmin.value && warehouseFilter.value !== 'ALL' ? warehouseFilter.value : undefined,
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      pageSize,
    });
    if (version !== requestVersion) return;
    rows.value = res.data;
    total.value = res.total;
    summary.value = res.summary;
    hasLoaded.value = true;
    emit('pending-count', res.summary.pendingCount);
  } catch (err: unknown) {
    if (version !== requestVersion) return;
    if (!hasLoaded.value) rows.value = [];
    if (isPartReturnsUnavailableError(err)) unavailable.value = true;
    else if (!hasLoaded.value) loadError.value = true;
    else toast.error('Chưa làm mới được lịch sử hoàn trả linh kiện.');
  } finally {
    if (version === requestVersion) {
      loading.value = false;
      refreshing.value = false;
    }
  }
};

const toggleStatusFilter = (target: PartReturnRequestStatus) => {
  statusFilter.value = statusFilter.value === target ? 'ALL' : target;
};

const loadWarehouses = async () => {
  if (!isAdmin.value) return;
  try {
    warehouses.value = await warehousesApi.list();
  } catch {
    warehouses.value = [];
  }
};

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch([statusFilter, warehouseFilter], () => {
  page.value = 1;
  void loadRequests();
});
watch(searchQuery, () => {
  requestVersion++;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 1;
    void loadRequests();
  }, 250);
});

const openReviewModal = (row: PartReturnRequestRecord) => {
  activeRequest.value = row;
  reviewOpen.value = true;
};

const handleReviewed = async () => {
  reviewOpen.value = false;
  activeRequest.value = null;
  toast.success('Đã ghi nhận kết quả kiểm tra hoàn trả linh kiện.');
  await loadRequests();
};

onMounted(() => {
  void loadWarehouses();
  void loadRequests();
});

usePartReturnsRefresh(() => loadRequests(), { active: isActive });
</script>

<template>
  <div class="space-y-5">
    <!-- Summary cards -->
    <section class="animate-slide-up-delay-1 grid grid-cols-2 gap-3.5 sm:grid-cols-4" aria-label="Thống kê yêu cầu hoàn trả">
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'PENDING'"
        :loading="loading && !hasLoaded"
        label="Chờ SM xác nhận"
        :value="summary.pendingCount"
        :icon="Clock"
        tone="warning"
        @click="toggleStatusFilter('PENDING')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'ACCEPTED'"
        :loading="loading && !hasLoaded"
        label="Đã nhận đủ"
        :value="summary.acceptedCount"
        :icon="CheckCircle2"
        tone="success"
        @click="toggleStatusFilter('ACCEPTED')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'PARTIALLY_ACCEPTED'"
        :loading="loading && !hasLoaded"
        label="Nhận một phần"
        :value="summary.partiallyAcceptedCount"
        :icon="PackageCheck"
        tone="info"
        @click="toggleStatusFilter('PARTIALLY_ACCEPTED')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'REJECTED'"
        :loading="loading && !hasLoaded"
        label="Từ chối nhận"
        :value="summary.rejectedCount"
        :icon="XCircle"
        tone="danger"
        @click="toggleStatusFilter('REJECTED')"
      />
    </section>

    <!-- Filters -->
    <div class="animate-slide-up-delay-2 flex flex-wrap items-center gap-3 rounded-xl border border-ink-200/90 bg-white p-3.5 shadow-(--shadow-e1)">
      <div class="relative min-w-[220px] flex-1">
        <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Tìm tên linh kiện, thợ, mã phiếu PR..."
          :class="consoleSearchField"
          aria-label="Tìm yêu cầu hoàn trả"
        />
      </div>
      <select v-model="statusFilter" :class="[consoleField, 'min-w-[170px]']" aria-label="Lọc trạng thái">
        <option value="ALL">Tất cả trạng thái</option>
        <option value="PENDING">Chờ xác nhận</option>
        <option value="ACCEPTED">Nhận đủ</option>
        <option value="PARTIALLY_ACCEPTED">Nhận một phần</option>
        <option value="REJECTED">Từ chối nhận</option>
      </select>
      <select
        v-if="isAdmin"
        v-model="warehouseFilter"
        :class="[consoleField, 'min-w-[180px]']"
        aria-label="Lọc theo kho"
      >
        <option value="ALL">Tất cả kho ({{ warehouses.length }})</option>
        <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
      </select>
      <FhButton variant="secondary" size="sm" :loading="refreshing" :disabled="loading" @click="loadRequests">
        Làm mới
      </FhButton>
    </div>

    <div v-if="unavailable" class="animate-slide-up-delay-3 rounded-xl border border-ink-200 bg-white p-8 text-center text-sm text-ink-600">
      Tính năng theo dõi hoàn trả linh kiện chưa được bật ở máy chủ.
    </div>

    <div v-else-if="loadError" class="animate-slide-up-delay-3 rounded-xl border border-danger-200 bg-danger-50/40 p-6 text-center">
      <AlertTriangle :size="24" class="mx-auto mb-2 text-danger-600" />
      <p class="text-sm font-medium text-danger-800">Không thể tải lịch sử hoàn trả linh kiện.</p>
      <FhButton variant="secondary" size="sm" class="mt-3" @click="loadRequests">Thử lại</FhButton>
    </div>

    <!-- Table -->
    <div
      v-else
      class="animate-slide-up-delay-3 overflow-hidden rounded-xl border border-ink-200/90 bg-white shadow-(--shadow-e1) transition-opacity duration-150"
      :class="{ 'opacity-65 pointer-events-none': refreshing }"
    >
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-ink-100 bg-ink-50/70 text-[11px] font-semibold uppercase tracking-wider text-ink-600">
            <tr>
              <th class="px-4 py-3">Phiếu / Linh kiện</th>
              <th class="px-3 py-3">Kỹ thuật viên / Kho</th>
              <th class="px-3 py-3 text-center">Số lượng</th>
              <th class="px-3 py-3">Tình trạng & Lý do</th>
              <th class="px-3 py-3">Trạng thái</th>
              <th class="px-3 py-3">Xác nhận bởi</th>
              <th v-if="canReview" class="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-ink-100">
            <template v-if="loading && !hasLoaded">
              <tr v-for="n in 4" :key="`rr-skel-${n}`" aria-busy="true">
                <td class="px-4 py-3.5 space-y-1.5">
                  <FhSkeleton width="84px" height="14px" />
                  <FhSkeleton width="136px" height="13px" />
                </td>
                <td class="px-3 py-3.5 space-y-1.5">
                  <FhSkeleton width="110px" height="14px" />
                  <FhSkeleton width="90px" height="12px" />
                </td>
                <td class="px-3 py-3.5">
                  <div class="mx-auto flex flex-col items-center gap-1.5">
                    <FhSkeleton width="108px" height="13px" />
                    <FhSkeleton width="88px" height="13px" />
                  </div>
                </td>
                <td class="px-3 py-3.5 space-y-1.5">
                  <FhSkeleton width="96px" height="13px" />
                  <FhSkeleton width="132px" height="12px" />
                </td>
                <td class="px-3 py-3.5"><FhSkeleton width="104px" height="22px" rounded="full" /></td>
                <td class="px-3 py-3.5 space-y-1.5">
                  <FhSkeleton width="92px" height="13px" />
                  <FhSkeleton width="76px" height="12px" />
                </td>
                <td v-if="canReview" class="px-4 py-3.5 text-right">
                  <FhSkeleton width="112px" height="30px" rounded="md" class="ml-auto" />
                </td>
              </tr>
            </template>
            <tr v-else-if="!rows.length">
              <td :colspan="canReview ? 7 : 6" class="px-5 py-12 text-center text-sm text-ink-500">
                Chưa có yêu cầu hoàn trả linh kiện nào phù hợp bộ lọc.
              </td>
            </tr>
            <tr v-for="row in rows" :key="row.id" class="hover:bg-ink-50/50">
              <td class="px-4 py-3 align-top">
                <div class="font-num font-semibold text-brand-700">{{ row.partRequestCode }}</div>
                <div class="mt-0.5 font-medium text-ink-900">{{ row.partNameSnapshot }}</div>
                <div class="mt-0.5 text-[11px] text-ink-500">Gửi lúc: {{ vnDateTimeString(row.createdAt) }}</div>
                <div v-if="row.isOverdue" class="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-danger-700">
                  <AlertTriangle :size="12" /> Đang quá hạn hoàn trả
                </div>
              </td>
              <td class="px-3 py-3 align-top">
                <div class="font-medium text-ink-900">{{ row.technicianName || 'Kỹ thuật viên' }}</div>
                <div v-if="row.technicianPhone" class="text-[11px] text-ink-500 font-num">{{ row.technicianPhone }}</div>
                <div class="mt-1 text-[11px] text-ink-600">{{ row.warehouseName || 'Chưa gắn kho' }}</div>
              </td>
              <td class="px-3 py-3 align-top text-center font-num">
                <div class="text-ink-700">Xuất {{ row.issuedQty }} · Dùng {{ row.usedQty }} · Trả {{ row.returnDueQty }}</div>
                <div class="mt-1 font-semibold text-ink-900">
                  Khai báo: {{ row.declaredQty }}
                  <span v-if="row.status !== 'PENDING'" class="text-success-700"> · Nhận: {{ row.acceptedQty }}</span>
                  <span v-if="row.rejectedQty > 0" class="text-danger-700"> · Từ chối: {{ row.rejectedQty }}</span>
                </div>
              </td>
              <td class="px-3 py-3 align-top max-w-[240px]">
                <div v-if="row.condition" class="font-medium text-ink-800">{{ CONDITION_LABEL[row.condition] }}</div>
                <div v-if="row.rejectionReason" class="mt-1 rounded bg-danger-50 px-2 py-1 text-[11px] text-danger-800">
                  Từ chối: {{ row.rejectionReason }}
                </div>
                <div v-if="row.technicianNote" class="mt-1 text-[11px] text-ink-500">Thợ ghi chú: {{ row.technicianNote }}</div>
                <div v-if="row.evidenceUrls?.length" class="mt-1.5 flex flex-wrap gap-1.5">
                  <a
                    v-for="(url, idx) in row.evidenceUrls"
                    :key="`${row.id}-ev-${idx}`"
                    :href="url"
                    target="_blank"
                    rel="noreferrer"
                    class="block h-9 w-9 overflow-hidden rounded border border-ink-200"
                  >
                    <img :src="url" alt="Ảnh minh chứng" class="h-full w-full object-cover" />
                  </a>
                </div>
              </td>
              <td class="px-3 py-3 align-top">
                <FhStatusPill :status="STATUS_META[row.status].pillStatus" :label="STATUS_META[row.status].label" />
              </td>
              <td class="px-3 py-3 align-top text-[11px] text-ink-600">
                <template v-if="row.reviewedAt">
                  <div class="font-medium text-ink-900">{{ row.reviewedByName || 'Quản lý dịch vụ' }}</div>
                  <div>{{ vnDateTimeString(row.reviewedAt) }}</div>
                </template>
                <span v-else class="text-ink-400">Chưa xác nhận</span>
              </td>
              <td v-if="canReview" class="px-4 py-3 align-top text-right">
                <FhButton
                  v-if="row.status === 'PENDING'"
                  variant="primary"
                  size="sm"
                  @click="openReviewModal(row)"
                >
                  Kiểm tra & xác nhận
                </FhButton>
                <span v-else class="text-[11px] text-ink-400">Đã xử lý</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <ConsolePagination
        v-if="total > pageSize"
        :page="page"
        :page-size="pageSize"
        :total="total"
        @update:page="(next) => { page = next; void loadRequests(); }"
      />
    </div>

    <PartReturnReviewModal
      :is-open="reviewOpen"
      :request-row="activeRequest"
      @close="reviewOpen = false"
      @reviewed="handleReviewed"
    />
  </div>
</template>
