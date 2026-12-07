<script setup lang="ts">
import { computed, onMounted, ref, toRef, watch } from 'vue';
import { AlertCircle, AlertTriangle, CheckCircle2, ImagePlus, Search, ShieldAlert, ShieldCheck, X } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { FhButton, FhSkeleton, FhStatusPill } from '..';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleStatCard from './ConsoleStatCard.vue';
import { consoleField, consoleSearchField } from './console-ui';
import { useAuthStore } from '../../stores/auth';
import { mediaApi } from '../../api/media.api';
import {
  createIdempotencyKey,
  isPartReturnsUnavailableError,
  partRequestsApi,
  type PartReturnViolationRecord,
} from '../../api/part-requests.api';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateTimeString } from '../../utils/vn-time';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });
const emit = defineEmits<{ (e: 'open-count', count: number): void }>();

const auth = useAuthStore();
const isAdmin = computed(() => auth.hasRole('ADMIN'));
const canResolve = computed(() => auth.hasRole('ADMIN') || auth.hasRole('SERVICE_MANAGER'));
const isActive = toRef(props, 'active');

const hasLoaded = ref(false);
const loading = ref(true);
const refreshing = ref(false);
const loadError = ref(false);
const unavailable = ref(false);
const rows = ref<PartReturnViolationRecord[]>([]);
const summary = ref({ openCount: 0, resolvedCount: 0, waivedCount: 0 });
const totalViolationsCount = computed(
  () => summary.value.openCount + summary.value.resolvedCount + summary.value.waivedCount,
);
const total = ref(0);
const page = ref(1);
const pageSize = 20;

const statusFilter = ref<'ALL' | 'OPEN' | 'RESOLVED' | 'WAIVED'>('ALL');
const searchQuery = ref('');

// Compensation / Resolve Modal
const modalOpen = ref(false);
const activeViolation = ref<PartReturnViolationRecord | null>(null);
const resolutionType = ref<'COMPENSATED_EXTERNAL' | 'WRITTEN_OFF' | 'WAIVED'>('COMPENSATED_EXTERNAL');
const reason = ref('');
const evidenceUrls = ref<string[]>([]);
const uploading = ref(false);
const submitting = ref(false);
const modalError = ref<string | null>(null);

const STATUS_META = {
  OPEN: { label: 'Đang vi phạm', pillStatus: 'REJECTED' },
  RESOLVED: { label: 'Đã xử lý', pillStatus: 'VERIFIED' },
  WAIVED: { label: 'Đã miễn trừ', pillStatus: 'PENDING_CONFIRMATION' },
};

const RESOLUTION_LABELS: Record<string, string> = {
  RETURNED: 'Hoàn trả đủ linh kiện',
  COMPENSATED_EXTERNAL: 'Bồi hoàn ngoài hệ thống',
  WRITTEN_OFF: 'Ghi nhận xử lý / miễn trừ',
};

let requestVersion = 0;
const loadViolations = async () => {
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
    const res = await partRequestsApi.getPartReturnViolations({
      status: statusFilter.value,
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      pageSize,
    });
    if (version !== requestVersion) return;
    rows.value = res.data;
    total.value = res.total;
    summary.value = res.summary;
    hasLoaded.value = true;
    emit('open-count', res.summary.openCount);
  } catch (err: unknown) {
    if (version !== requestVersion) return;
    if (!hasLoaded.value) rows.value = [];
    if (isPartReturnsUnavailableError(err)) unavailable.value = true;
    else if (!hasLoaded.value) loadError.value = true;
    else toast.error('Chưa làm mới được danh sách vi phạm.');
  } finally {
    if (version === requestVersion) {
      loading.value = false;
      refreshing.value = false;
    }
  }
};

const toggleStatusFilter = (target: 'ALL' | 'OPEN' | 'RESOLVED' | 'WAIVED') => {
  if (target === 'ALL') {
    statusFilter.value = 'ALL';
    return;
  }
  statusFilter.value = statusFilter.value === target ? 'ALL' : target;
};

let timer: ReturnType<typeof setTimeout> | null = null;
watch(statusFilter, () => {
  page.value = 1;
  void loadViolations();
});
watch(searchQuery, () => {
  requestVersion++;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    page.value = 1;
    void loadViolations();
  }, 250);
});

const openResolveModal = (row: PartReturnViolationRecord) => {
  activeViolation.value = row;
  resolutionType.value = 'COMPENSATED_EXTERNAL';
  reason.value = '';
  evidenceUrls.value = [];
  modalError.value = null;
  modalOpen.value = true;
};

const handleUploadFiles = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const files = input.files ? Array.from(input.files) : [];
  if (!files.length) return;
  uploading.value = true;
  modalError.value = null;
  try {
    for (const file of files.slice(0, Math.max(0, 10 - evidenceUrls.value.length))) {
      const uploaded = await mediaApi.upload(file);
      if (uploaded?.url) evidenceUrls.value.push(uploaded.url);
    }
  } catch (err: unknown) {
    modalError.value = userFacingError(err, 'Không thể tải ảnh minh chứng lên.');
  } finally {
    uploading.value = false;
    input.value = '';
  }
};

const handleSubmitResolve = async () => {
  if (!activeViolation.value || submitting.value || uploading.value) return;
  modalError.value = null;
  if (reason.value.trim().length < 5) {
    modalError.value = 'Vui lòng nhập lý do và chi tiết xử lý (tối thiểu 5 ký tự).';
    return;
  }

  submitting.value = true;
  try {
    await partRequestsApi.resolvePartReturnViolation(activeViolation.value.id, {
      resolutionType: resolutionType.value,
      reason: reason.value.trim(),
      evidenceUrls: evidenceUrls.value,
      idempotencyKey: createIdempotencyKey('resolve-viol'),
    });
    modalOpen.value = false;
    toast.success('Đã cập nhật xử lý vi phạm và lưu nhật ký kiểm toán.');
    await loadViolations();
  } catch (err: unknown) {
    modalError.value = userFacingError(err, 'Chưa thể cập nhật vi phạm. Vui lòng thử lại.');
  } finally {
    submitting.value = false;
  }
};

onMounted(() => void loadViolations());
usePartReturnsRefresh(() => loadViolations(), { active: isActive });
</script>

<template>
  <div class="space-y-5">
    <section class="animate-slide-up-delay-1 grid grid-cols-2 gap-3.5 sm:grid-cols-4" aria-label="Thống kê vi phạm hoàn trả">
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'ALL'"
        :loading="loading && !hasLoaded"
        label="Tổng vi phạm"
        :value="totalViolationsCount"
        :icon="ShieldAlert"
        tone="neutral"
        @click="toggleStatusFilter('ALL')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'OPEN'"
        :loading="loading && !hasLoaded"
        label="Đang vi phạm"
        sublabel="Khóa nhận đơn & rút tiền"
        :value="summary.openCount"
        :icon="AlertTriangle"
        tone="danger"
        @click="toggleStatusFilter('OPEN')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'RESOLVED'"
        :loading="loading && !hasLoaded"
        label="Đã giải quyết"
        :value="summary.resolvedCount"
        :icon="CheckCircle2"
        tone="success"
        @click="toggleStatusFilter('RESOLVED')"
      />
      <ConsoleStatCard
        compact
        interactive
        :active="statusFilter === 'WAIVED'"
        :loading="loading && !hasLoaded"
        label="Admin miễn trừ"
        :value="summary.waivedCount"
        :icon="ShieldCheck"
        tone="info"
        @click="toggleStatusFilter('WAIVED')"
      />
    </section>

    <div class="animate-slide-up-delay-2 flex flex-wrap items-center gap-3 rounded-xl border border-ink-200/90 bg-white p-3.5 shadow-(--shadow-e1)">
      <div class="relative min-w-[220px] flex-1">
        <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Tìm theo tên kỹ thuật viên, SĐT, linh kiện, mã PR..."
          :class="consoleSearchField"
          aria-label="Tìm vi phạm hoàn trả"
        />
      </div>
      <select v-model="statusFilter" :class="[consoleField, 'min-w-[170px]']" aria-label="Lọc trạng thái vi phạm">
        <option value="ALL">Tất cả trạng thái</option>
        <option value="OPEN">Đang vi phạm</option>
        <option value="RESOLVED">Đã giải quyết</option>
        <option value="WAIVED">Đã miễn trừ</option>
      </select>
      <FhButton variant="secondary" size="sm" :loading="refreshing" :disabled="loading" @click="loadViolations">
        Làm mới
      </FhButton>
    </div>

    <div v-if="unavailable" class="animate-slide-up-delay-3 rounded-xl border border-ink-200 bg-white p-8 text-center text-sm text-ink-600">
      Chức năng theo dõi vi phạm hoàn trả linh kiện chưa được bật.
    </div>

    <div v-else-if="loadError" class="animate-slide-up-delay-3 rounded-xl border border-danger-200 bg-danger-50/40 p-6 text-center">
      <p class="text-sm font-medium text-danger-800">Không thể tải danh sách vi phạm.</p>
      <FhButton variant="secondary" size="sm" class="mt-3" @click="loadViolations">Thử lại</FhButton>
    </div>

    <div
      v-else
      class="animate-slide-up-delay-3 overflow-hidden rounded-xl border border-ink-200/90 bg-white shadow-(--shadow-e1) transition-opacity duration-150"
      :class="{ 'opacity-65 pointer-events-none': refreshing }"
    >
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-ink-100 bg-ink-50/70 text-[11px] font-semibold uppercase tracking-wider text-ink-600">
            <tr>
              <th class="px-4 py-3">Kỹ thuật viên</th>
              <th class="px-3 py-3">Linh kiện / Phiếu / Kho</th>
              <th class="px-3 py-3 text-center">Số lượng quá hạn</th>
              <th class="px-3 py-3">Hạn trả</th>
              <th class="px-3 py-3">Trạng thái & Kết quả xử lý</th>
              <th v-if="canResolve" class="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-ink-100">
            <template v-if="loading && !hasLoaded">
              <tr v-for="n in 4" :key="`v-skel-${n}`" aria-busy="true">
                <td class="px-4 py-3.5 space-y-1.5">
                  <FhSkeleton width="112px" height="14px" />
                  <FhSkeleton width="84px" height="12px" />
                </td>
                <td class="px-3 py-3.5 space-y-1.5">
                  <FhSkeleton width="86px" height="13px" />
                  <FhSkeleton width="136px" height="13px" />
                  <FhSkeleton width="90px" height="12px" />
                </td>
                <td class="px-3 py-3.5">
                  <FhSkeleton width="96px" height="14px" class="mx-auto" />
                </td>
                <td class="px-3 py-3.5"><FhSkeleton width="98px" height="13px" /></td>
                <td class="px-3 py-3.5 space-y-1.5">
                  <FhSkeleton width="96px" height="22px" rounded="full" />
                  <FhSkeleton width="128px" height="12px" />
                </td>
                <td v-if="canResolve" class="px-4 py-3.5 text-right">
                  <FhSkeleton width="108px" height="30px" rounded="md" class="ml-auto" />
                </td>
              </tr>
            </template>
            <tr v-else-if="!rows.length">
              <td :colspan="canResolve ? 6 : 5" class="px-5 py-12 text-center text-sm text-ink-500">
                Không có bản ghi vi phạm hoàn trả linh kiện nào.
              </td>
            </tr>
            <tr v-for="row in rows" :key="row.id" class="hover:bg-ink-50/50">
              <td class="px-4 py-3 align-top">
                <div class="font-medium text-ink-900">{{ row.technicianName || 'Kỹ thuật viên' }}</div>
                <div v-if="row.technicianPhone" class="text-[11px] text-ink-500 font-num">{{ row.technicianPhone }}</div>
              </td>
              <td class="px-3 py-3 align-top">
                <div class="font-num font-semibold text-brand-700">{{ row.partRequestCode }}</div>
                <div class="font-medium text-ink-900">{{ row.partNameSnapshot }}</div>
                <div class="text-[11px] text-ink-500">{{ row.warehouseName || 'Chưa gắn kho' }}</div>
              </td>
              <td class="px-3 py-3 align-top text-center font-num">
                <span class="font-bold text-danger-700">{{ row.currentOutstandingQty }}</span>
                <span class="text-ink-500"> / lúc quá hạn: {{ row.outstandingQtySnapshot }}</span>
              </td>
              <td class="px-3 py-3 align-top font-num text-[11px] text-ink-700">
                {{ vnDateTimeString(row.dueAt) }}
              </td>
              <td class="px-3 py-3 align-top max-w-[260px]">
                <FhStatusPill :status="STATUS_META[row.status].pillStatus" :label="STATUS_META[row.status].label" />
                <div v-if="row.resolutionType" class="mt-1 text-[11px] font-medium text-ink-800">
                  {{ RESOLUTION_LABELS[row.resolutionType] || row.resolutionType }}
                </div>
                <div v-if="row.resolutionReason" class="mt-0.5 text-[11px] text-ink-600">{{ row.resolutionReason }}</div>
                <div v-if="row.resolvedAt" class="mt-0.5 text-[11px] text-ink-500">
                  Bởi {{ row.resolvedByName || 'Hệ thống' }} · {{ vnDateTimeString(row.resolvedAt) }}
                </div>
                <div v-if="row.evidenceUrls?.length" class="mt-1.5 flex flex-wrap gap-1.5">
                  <a
                    v-for="(url, idx) in row.evidenceUrls"
                    :key="`${row.id}-ev-${idx}`"
                    :href="url"
                    target="_blank"
                    rel="noreferrer"
                    class="block h-8 w-8 overflow-hidden rounded border border-ink-200"
                  >
                    <img :src="url" alt="Bằng chứng bồi hoàn" class="h-full w-full object-cover" />
                  </a>
                </div>
              </td>
              <td v-if="canResolve" class="px-4 py-3 align-top text-right">
                <FhButton
                  v-if="row.status === 'OPEN'"
                  variant="secondary"
                  size="sm"
                  @click="openResolveModal(row)"
                >
                  Cập nhật bồi hoàn
                </FhButton>
                <span v-else class="text-[11px] text-ink-400">Lưu lịch sử</span>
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
        @update:page="(next) => { page = next; void loadViolations(); }"
      />
    </div>

    <!-- External Compensation / Resolution Modal -->
    <div
      v-if="modalOpen && activeViolation"
      class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="resolve-violation-title"
      @click.self="!submitting && (modalOpen = false)"
    >
      <div class="w-full max-w-lg overflow-hidden rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-xl">
        <div class="flex items-center justify-between border-b border-ink-100 bg-ink-50/70 px-5 py-4">
          <h3 id="resolve-violation-title" class="text-base font-semibold text-ink-900">
            Cập nhật bồi hoàn / giải quyết vi phạm
          </h3>
          <button type="button" class="text-ink-400 hover:text-ink-700 cursor-pointer" @click="modalOpen = false">
            <X :size="18" />
          </button>
        </div>

        <div class="space-y-4 p-5">
          <div class="rounded-lg border border-ink-200 bg-ink-50 p-3 text-xs text-ink-700">
            <div><strong class="text-ink-900">{{ activeViolation.partNameSnapshot }}</strong> ({{ activeViolation.partRequestCode }})</div>
            <div class="mt-1">Kỹ thuật viên: <strong>{{ activeViolation.technicianName || activeViolation.technicianId }}</strong></div>
            <div class="mt-1">Số lượng còn nghĩa vụ: <strong class="font-num text-danger-700">{{ activeViolation.currentOutstandingQty }}</strong></div>
          </div>

          <div>
            <label for="resolve-type" class="mb-1 block text-xs font-medium text-ink-700">Hình thức xử lý</label>
            <select id="resolve-type" v-model="resolutionType" class="min-h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900">
              <option value="COMPENSATED_EXTERNAL">Đã bồi hoàn ngoài hệ thống (tiền mặt / chuyển khoản)</option>
              <option value="WRITTEN_OFF">Xử lý mất / hủy nghĩa vụ theo quyết định nội bộ</option>
              <option v-if="isAdmin" value="WAIVED">Miễn trừ vi phạm (Chỉ Admin)</option>
            </select>
          </div>

          <div>
            <label for="resolve-reason" class="mb-1 block text-xs font-medium text-ink-700">
              Lý do & thông tin biên nhận <span class="text-danger-600">*</span>
            </label>
            <textarea
              id="resolve-reason"
              v-model="reason"
              rows="3"
              placeholder="Ghi rõ hình thức bồi hoàn ngoài hệ thống, mã giao dịch / biên bản, lý do..."
              class="w-full rounded-lg border border-ink-200 px-3 py-2 text-sm text-ink-900 focus:border-brand-500 focus:outline-none"
            />
          </div>

          <div>
            <div class="mb-1.5 flex items-center justify-between">
              <label class="text-xs font-medium text-ink-700">Ảnh biên nhận / bằng chứng</label>
              <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 hover:bg-ink-50">
                <ImagePlus :size="14" />
                <span>{{ uploading ? 'Đang tải...' : 'Tải ảnh' }}</span>
                <input type="file" accept="image/*" multiple class="hidden" :disabled="uploading" @change="handleUploadFiles" />
              </label>
            </div>
            <div v-if="evidenceUrls.length" class="flex flex-wrap gap-2">
              <img v-for="url in evidenceUrls" :key="url" :src="url" alt="Minh chứng" class="h-14 w-14 rounded border border-ink-200 object-cover" />
            </div>
          </div>

          <p class="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800">
            Hệ thống không tự động trừ tiền trong ví kỹ thuật viên và không xóa lịch sử vi phạm này.
          </p>

          <div v-if="modalError" role="alert" class="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-700">
            <AlertCircle :size="16" class="mt-0.5 shrink-0" />
            <span>{{ modalError }}</span>
          </div>
        </div>

        <div class="flex justify-end gap-2 border-t border-ink-100 bg-ink-50/40 px-5 py-3.5">
          <FhButton variant="secondary" size="md" :disabled="submitting" @click="modalOpen = false">Hủy</FhButton>
          <FhButton variant="primary" size="md" :loading="submitting" :disabled="uploading" @click="handleSubmitResolve">
            Lưu kết quả xử lý
          </FhButton>
        </div>
      </div>
    </div>
  </div>
</template>
