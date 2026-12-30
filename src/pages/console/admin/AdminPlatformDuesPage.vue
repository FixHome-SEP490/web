<script setup lang="ts">
// Admin, read only: what each completed order owes the platform. Due =
// commission (snapshot) + FixHome parts (snapshot, no commission on parts).
// PO 25/12/2026: FixHome no longer supplies parts. Old dues keep their parts amount (immutable): on screen it is a
// line under "Phải nộp" of those rows only (a column would come and go between pages).
// PO 26/12/2026: "Phải nộp" = service fee + parts fee frozen on the invoice; the list names the technician and shows
// the parts fee so the sum reads. The export drops the obsolete FixHome parts column and carries technician and
// parts fee instead.
import { useLiveReload } from '../../../composables/useLiveReload';
import { computed, onMounted, ref, watch } from 'vue';
import { Download, RotateCcw } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import ConsolePeriodFilter, { type PeriodRange } from '../../../components/console/ConsolePeriodFilter.vue';
import { downloadCsv, readAllPages } from '../../../utils/csv-export';
import { periodLabel } from '../../../utils/period-presets';
import { FhMoney, FhStatusPill } from '../../../components';
import ConsolePageHeader from '../../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../../components/console/ConsoleMenuItem.vue';
import ConsolePagination from '../../../components/console/ConsolePagination.vue';
import ConsoleTable, { type ConsoleColumn } from '../../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../../components/console/console-ui';
import { platformDuesApi, type PlatformDueRecord } from '../../../api/admin-platform-dues.api';
import { userFacingError } from '../../../utils/user-facing-error';
import { vnDateString } from '../../../utils/vn-time';

const columns: ConsoleColumn[] = [
  { key: 'order', label: 'Đơn' },
  { key: 'technician', label: 'Kỹ thuật viên', hideBelow: 'lg' },
  { key: 'labor', label: 'Tiền công', align: 'right', hideBelow: 'xl' },
  { key: 'commission', label: 'Phí dịch vụ', align: 'right', hideBelow: 'lg' },
  { key: 'partsFee', label: 'Phí linh kiện', align: 'right', hideBelow: 'lg' },
  { key: 'due', label: 'Phải nộp', align: 'right' },
  { key: 'status', label: 'Trạng thái' },
  { key: 'settledAt', label: 'Ngày nộp', hideBelow: 'xl' },
];

// Mirrors PlatformDueStatus in the backend.
const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Chưa nộp', tone: 'PENDING' },
  settled: { label: 'Đã nộp', tone: 'COMPLETED' },
  cancelled: { label: 'Đã huỷ', tone: 'CANCELLED' },
};
const statusOf = (value: string) => STATUS[String(value).toLowerCase()] ?? { label: 'Trạng thái chưa xác định', tone: 'CANCELLED' };

const statusFilter = ref('');
const period = ref<PeriodRange>({});
const exporting = ref(false);
const page = ref(1);
const pageSize = 10;
const total = ref(0);
const dues = ref<PlatformDueRecord[]>([]);
const loading = ref(true);
const error = ref('');
let latestRequest = 0;

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));

const loadDues = async (options?: { quiet?: boolean }) => {
  const quiet = options?.quiet === true;
  const requestId = ++latestRequest;
  if (!quiet) {
    loading.value = true;
    error.value = '';
  }
  try {
    const response = await platformDuesApi.listDues({
      page: page.value,
      limit: pageSize,
      status: statusFilter.value || undefined,
      ...period.value,
    });
    if (requestId !== latestRequest) return;
    dues.value = response.data;
    total.value = response.meta.total;
  } catch (reason) {
    if (requestId !== latestRequest) return;
    if (quiet) return;
    dues.value = [];
    total.value = 0;
    error.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (requestId === latestRequest) loading.value = false;
  }
};

onMounted(() => {
  void loadDues();
});
// A completed or settled order adds or clears a due here without reloading the page.
useLiveReload(() => loadDues({ quiet: true }), { orderKinds: ['status', 'invoice', 'cash'], wallets: true });

watch([statusFilter, period], () => {
  if (page.value !== 1) {
    page.value = 1;
  } else {
    void loadDues();
  }
});

watch(page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) void loadDues();
});

/** Every due of the filters (status, period), for Excel (PO 23/12/2026). */
async function exportFile() {
  if (exporting.value) return;
  if (total.value === 0) {
    toast.error('Không có công nợ phù hợp để xuất file.');
    return;
  }
  exporting.value = true;
  try {
    const { rows, total: matched } = await readAllPages(async (p) => {
      const result = await platformDuesApi.listDues({ page: p, limit: 100, status: statusFilter.value || undefined, ...period.value });
      return { rows: result.data, total: result.meta.total, totalPages: result.meta.totalPages || Math.ceil(result.meta.total / 100) };
    }, 50);
    const shown = period.value.from || period.value.to ? periodLabel(period.value.from ?? '…', period.value.to ?? '…') : 'Mọi thời gian';
    const sum = (pick: (r: PlatformDueRecord) => number) => rows.reduce((acc, r) => acc + Number(pick(r) || 0), 0);
    downloadCsv(`fixhome-cong-no-nen-tang-${period.value.from ?? 'all'}_${period.value.to ?? 'all'}.csv`, [
      ['FixHome - Công nợ nền tảng', `Kỳ: ${shown}`, `Trạng thái: ${statusFilter.value ? statusOf(statusFilter.value).label : 'Tất cả'}`],
      [],
      ['Mã đơn', 'Kỹ thuật viên', 'Tiền công (VNĐ)', 'Tỷ lệ phí dịch vụ', 'Phí dịch vụ (VNĐ)', 'Phí linh kiện (VNĐ)', 'Phải nộp (VNĐ)', 'Trạng thái', 'Ngày nộp'],
      ...rows.map((r) => [r.orderCode ?? r.serviceOrderId, technicianLabel(r), r.laborTotalSnapshot, ratePercent(r.commissionRateSnapshot), r.commissionAmountSnapshot, r.partsFeeSnapshot ?? '', r.dueAmount, statusOf(r.status).label, formatDate(r.settledAt)]),
      [`Tổng ${rows.length} công nợ`, '', sum((r) => r.laborTotalSnapshot), '', sum((r) => r.commissionAmountSnapshot), sum((r) => r.partsFeeSnapshot ?? 0), sum((r) => r.dueAmount), '', ''],
    ]);
    toast.success(rows.length < matched ? `Đã xuất ${rows.length} trên ${matched} công nợ. Thu hẹp kỳ để xuất phần còn lại.` : `Đã xuất ${rows.length} công nợ (CSV).`);
  } catch (reason) {
    toast.error(userFacingError(reason, 'Chưa xuất được file. Vui lòng thử lại.'));
  } finally {
    exporting.value = false;
  }
}

const technicianLabel = (r: PlatformDueRecord) => r.technicianName ?? 'Chưa rõ';

/** The snapshot rate is a fraction (0.1 = 10%). */
const ratePercent = (rate: number) => `${(Number(rate) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;

const formatDate = (value: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : vnDateString(date);
};
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Công nợ nền tảng"
      artwork-src="/images/ui/console-platform-dues.png"
      :count="loading || error ? null : total"
    >
      <template #actions>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-2xs transition-colors hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="exporting || loading || Boolean(error)"
          data-testid="dues-export"
          @click="exportFile"
        >
          <Download :size="15" aria-hidden="true" />
          <span>{{ exporting ? 'Đang xuất…' : 'Xuất file' }}</span>
        </button>
        <ConsoleMoreMenu>
          <ConsoleMenuItem :disabled="loading" @click="loadDues()">Làm mới</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </template>
    </ConsolePageHeader>

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)">
      <select v-model="statusFilter" :class="consoleField" aria-label="Trạng thái">
        <option value="">Tất cả trạng thái</option>
        <option v-for="(item, key) in STATUS" :key="key" :value="key">{{ item.label }}</option>
      </select>
      <ConsolePeriodFilter @change="period = $event" />
      <button
        v-if="statusFilter"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
        @click="statusFilter = ''"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Đặt lại
      </button>
    </div>

    <div class="animate-slide-up-delay-2 space-y-5">
      <ConsoleLoadError v-if="error" :message="error" @retry="loadDues()" />
      <ConsoleTable
        v-else
        :columns="columns"
        :rows="dues"
        :loading="loading"
        empty-text="Không có công nợ phù hợp."
      >
        <template #cell-order="{ row }">
          <router-link :to="`/console/orders/${row.serviceOrderId}`" class="whitespace-nowrap font-num font-medium text-brand-700 hover:underline">{{ row.orderCode || 'Xem đơn' }}</router-link>
        </template>
        <template #cell-technician="{ row }">
          <span class="block max-w-36 truncate 2xl:max-w-48" :title="technicianLabel(row)" :class="row.technicianName ? '' : 'text-ink-500'">{{ technicianLabel(row) }}</span>
        </template>
        <template #cell-labor="{ row }"><FhMoney :amount="row.laborTotalSnapshot" /></template>
        <template #cell-commission="{ row }">
          <FhMoney :amount="row.commissionAmountSnapshot" />
          <div class="whitespace-nowrap font-num text-xs text-ink-500">{{ ratePercent(row.commissionRateSnapshot) }}</div>
        </template>
        <template #cell-partsFee="{ row }">
          <FhMoney v-if="typeof row.partsFeeSnapshot === 'number'" :amount="row.partsFeeSnapshot" />
          <span v-else class="text-ink-400">—</span>
        </template>
        <template #cell-due="{ row }">
          <FhMoney :amount="row.dueAmount" />
          <div v-if="Number(row.fixHomePartsTotalSnapshot || 0) > 0" class="whitespace-nowrap text-xs text-ink-500" data-testid="due-fixhome-parts">
            gồm linh kiện FixHome <FhMoney :amount="row.fixHomePartsTotalSnapshot" />
          </div>
        </template>
        <template #cell-status="{ row }">
          <FhStatusPill :status="statusOf(row.status).tone" :label="statusOf(row.status).label" />
        </template>
        <template #cell-settledAt="{ row }">
          <span class="whitespace-nowrap font-num text-ink-600">{{ formatDate(row.settledAt) }}</span>
        </template>
      </ConsoleTable>

      <ConsolePagination v-model:page="page" :total-pages="totalPages" :disabled="loading" />
    </div>
  </div>
</template>
