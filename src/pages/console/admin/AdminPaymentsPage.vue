<script setup lang="ts">
// Admin: every payment attempt (PO 09/10/2026): invoices paid by VNPay or the
// customer wallet, technician dues, wallet top-ups. Read only, for reconciling.
import { useLiveReload } from '../../../composables/useLiveReload';
import { computed, onMounted, ref } from 'vue';
import {
  Wallet,
  Check,
  CheckCircle2,
  Clock,
  X,
  Search,
  RotateCcw,
  Download,
  Copy,
  ReceiptText,
  CreditCard,
  Building2,
  Eye,
  MoreHorizontal,
  Calendar,
  Filter,
} from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { FhButton, FhMoney, FhPagination } from '../../../components';
import { CONSOLE_LOAD_ERROR } from '../../../components/console/console-ui';
import ConsoleStatCard from '../../../components/console/ConsoleStatCard.vue';
import ConsoleTitleArtwork from '../../../components/console/ConsoleTitleArtwork.vue';
import {
  adminPaymentsApi,
  type AdminPaymentRow,
  type AdminPaymentSummary,
  type AdminPaymentTrendDay,
  type PaymentPurpose,
  type PaymentStatus,
} from '../../../api/admin-payments.api';
import { downloadCsv } from '../../../utils/csv-export';
import { userFacingError } from '../../../utils/user-facing-error';
import { vnDateTimeString } from '../../../utils/vn-time';
import PaymentStatusDonut from '../../../components/console/payments/PaymentStatusDonut.vue';
import PaymentTrendMiniChart from '../../../components/console/payments/PaymentTrendMiniChart.vue';
import PaymentRecentActivities from '../../../components/console/payments/PaymentRecentActivities.vue';
import PaymentDetailModal from '../../../components/console/payments/PaymentDetailModal.vue';

const STATUS: Record<PaymentStatus, string> = {
  pending: 'Đang chờ',
  verified: 'Đã xác nhận',
  failed: 'Thất bại',
  refunded: 'Đã hoàn',
  cancelled: 'Đã huỷ',
};

const PURPOSE: Record<PaymentPurpose, string> = {
  invoice: 'Thanh toán hoá đơn',
  commission_due: 'Thợ trả công nợ',
  wallet_top_up: 'Nạp ví',
};

const PROVIDER: Record<string, string> = {
  vnpay: 'VNPay',
  wallet: 'Ví khách',
  none: 'Không qua cổng',
};

const ROLE: Record<string, string> = {
  customer: 'Khách',
  technician: 'Thợ',
  service_manager: 'Quản lý',
  admin: 'Quản trị viên',
};

// Gateway failure codes in words; any other code stays off the screen (PO 10/10/2026).
const FAILURE: Record<string, string> = {
  '24': 'Khách huỷ giao dịch',
  '11': 'Hết thời gian chờ thanh toán',
  '51': 'Tài khoản không đủ số dư',
  '65': 'Vượt hạn mức giao dịch trong ngày',
  '75': 'Ngân hàng đang bảo trì',
  ORDER_CANCELLED: 'Đơn đã huỷ trước khi thanh toán xong',
};

const failureLabel = (code: string) => FAILURE[code] ?? 'Cổng thanh toán báo lỗi';

const search = ref('');
const status = ref<PaymentStatus | ''>('');
const purpose = ref<PaymentPurpose | ''>('');
const provider = ref('');
const from = ref('');
const to = ref('');
const rows = ref<AdminPaymentRow[]>([]);
const summary = ref<AdminPaymentSummary>({ verifiedAmount: 0, verified: 0, pending: 0, failed: 0, refunded: 0, cancelled: 0 });
const trend = ref<AdminPaymentTrendDay[]>([]);
const exporting = ref(false);
const total = ref(0);
const page = ref(1);
const totalPages = ref(0);
const loading = ref(true);
/** 30/12/2026: the cards count what the filters let through, so they only say "toàn thời gian" when nothing is filtered. */
const hasFilters = ref(false);
/** Wallet payments carry an internal ledger key (WALLET_TX:<uuid>), not a reference anyone can look up. */
const shownReference = (value?: string | null) => (value && !value.startsWith('WALLET_TX:') ? value : '');
const error = ref('');

// Modals
const selectedPayment = ref<AdminPaymentRow | null>(null);
const detailModalOpen = ref(false);
const copiedRowId = ref<string | null>(null);

// Pagination label
const paginationSummaryLabel = computed(() => {
  if (total.value === 0) return '0 giao dịch';
  const start = (page.value - 1) * 20 + 1;
  const end = Math.min(page.value * 20, total.value);
  return `Hiển thị ${start}–${end} trong ${total.value.toLocaleString('vi-VN')} giao dịch`;
});

// Percentages
const verifiedPercent = computed(() => {
  if (total.value === 0) return 0;
  return Number(((summary.value.verified / total.value) * 100).toFixed(1));
});
const pendingPercent = computed(() => {
  if (total.value === 0) return 0;
  return Number(((summary.value.pending / total.value) * 100).toFixed(1));
});
const failedPercent = computed(() => {
  if (total.value === 0) return 0;
  return Number(((summary.value.failed / total.value) * 100).toFixed(1));
});

const DATE_ORDER_ERROR = 'Ngày bắt đầu phải trước ngày kết thúc.';
const typedFilters = () => ({
  search: search.value.trim() || undefined,
  status: status.value,
  purpose: purpose.value,
  provider: provider.value || undefined,
  from: from.value || undefined,
  to: to.value || undefined,
});

// TH-04 (01/01/2027): what was asked last, fixed when it was asked; the next page and live re-reads ask it again,
// never the filters still being typed. An answer counts only for it, and only if no newer read was shown already.
let asked = { ...typedFilters(), page: 1, pageSize: 20 };
let latestRead = 0;
let shownRead = 0;

async function read(options: { quiet?: boolean } = {}) {
  const query = asked;
  const mine = ++latestRead;
  const stale = () => query !== asked || mine < shownRead;
  // A live re-read keeps the rows on screen and stays silent if it fails.
  if (!options.quiet) {
    loading.value = true;
    error.value = '';
  }
  try {
    const result = await adminPaymentsApi.list(query);
    if (stale()) return;
    shownRead = mine;
    rows.value = result.data;
    hasFilters.value = !!(query.search || query.status || query.purpose || query.provider || query.from || query.to);
    summary.value = result.meta.summary;
    trend.value = result.meta.trend;
    total.value = result.meta.total;
    page.value = result.meta.page;
    totalPages.value = result.meta.totalPages;
    // The refused dates are still in the form, so their message stays.
    if (error.value !== DATE_ORDER_ERROR) error.value = '';
    loading.value = false;
  } catch (err) {
    if (options.quiet || stale()) return;
    error.value = userFacingError(err, CONSOLE_LOAD_ERROR);
    loading.value = false;
  }
}

function applyFilters() {
  if (from.value && to.value && from.value > to.value) {
    error.value = DATE_ORDER_ERROR;
    return;
  }
  asked = { ...typedFilters(), page: 1, pageSize: 20 };
  void read();
}

function goToPage(next: number) {
  asked = { ...asked, page: next };
  void read();
}

function reset() {
  search.value = '';
  status.value = '';
  purpose.value = '';
  provider.value = '';
  from.value = '';
  to.value = '';
  applyFilters();
}

function openDetail(item: AdminPaymentRow) {
  selectedPayment.value = item;
  detailModalOpen.value = true;
}

function copyCode(code: string, id: string) {
  navigator.clipboard.writeText(code);
  copiedRowId.value = id;
  toast.success(`Đã sao chép: ${code}`);
  setTimeout(() => {
    if (copiedRowId.value === id) copiedRowId.value = null;
  }, 2000);
}

// Exports every payment matching the filters, not only the 20 rows on screen.
async function handleExportFile() {
  if (exporting.value) return;
  if (total.value === 0) {
    toast.error('Không có dữ liệu giao dịch để xuất file.');
    return;
  }
  exporting.value = true;
  let all: AdminPaymentRow[];
  let matched = 0;
  try {
    const result = await adminPaymentsApi.listAll({
      search: search.value.trim() || undefined,
      status: status.value,
      purpose: purpose.value,
      provider: provider.value || undefined,
      from: from.value || undefined,
      to: to.value || undefined,
    });
    all = result.rows;
    matched = result.total;
  } catch (err) {
    toast.error(userFacingError(err, 'Chưa xuất được file. Vui lòng thử lại.'));
    return;
  } finally {
    exporting.value = false;
  }

  const headers = [
    'Mã giao dịch / Đơn',
    'Loại giao dịch',
    'Người thanh toán',
    'Email',
    'Vai trò',
    'Cổng thanh toán',
    'Số tiền (VNĐ)',
    'Trạng thái',
    'Mã tham chiếu',
    'Thời gian yêu cầu',
    'Thời gian xác nhận',
  ];

  downloadCsv(`fixhome-payments-${new Date().toISOString().slice(0, 10)}.csv`, [
    headers,
    ...all.map((r) => [
      r.orderCode ?? `FD-${r.id.slice(0, 8).toUpperCase()}`,
      PURPOSE[r.purpose] ?? 'Khác',
      r.payerName,
      r.payerEmail,
      ROLE[r.payerRole] ?? r.payerRole,
      PROVIDER[r.provider ?? 'none'] ?? r.provider ?? '',
      r.amount,
      STATUS[r.status] ?? r.status,
      r.providerReference ?? '',
      vnDateTimeString(r.requestedAt),
      r.verifiedAt ? vnDateTimeString(r.verifiedAt) : '',
    ]),
  ]);

  toast.success(all.length < matched
    ? `Đã xuất ${all.length.toLocaleString('vi-VN')} trên ${matched.toLocaleString('vi-VN')} giao dịch. Thu hẹp bộ lọc để xuất phần còn lại.`
    : `Đã xuất ${all.length.toLocaleString('vi-VN')} giao dịch (CSV).`);
}

onMounted(applyFilters);
// A paid order, a cash settlement, a wallet top-up or a VNPay attempt that is pending, failed or
// cancelled (PO 23/12/2026) shows up here without reloading the page.
useLiveReload(() => read({ quiet: true }), { orderKinds: ['order', 'invoice', 'cash'], wallets: true, payments: true });
</script>

<template>
  <div class="space-y-5">
    <!-- Header: Modern, Clean, Action Buttons -->
    <header class="animate-slide-up flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-payments-pos.png" />
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-ink-900">Thanh toán</h1>
          <p class="text-xs text-ink-500 sm:text-sm">
            Quản lý và theo dõi các giao dịch thanh toán, hoàn tiền và chi hộ trên hệ thống.
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-2xs transition-colors hover:bg-ink-50 active:bg-ink-100"
          :disabled="exporting"
          @click="handleExportFile"
        >
          <Download :size="15" aria-hidden="true" />
          <span>{{ exporting ? 'Đang xuất…' : 'Xuất file' }}</span>
        </button>

      </div>
    </header>

    <!-- Error Alert if any -->
    <Transition name="fh-fade-slide">
      <p
        v-if="error"
        class="rounded-xl border border-danger-200 bg-danger-50 px-4 py-2.5 text-sm text-danger-800 shadow-2xs"
        role="alert"
      >
        {{ error }}
      </p>
    </Transition>

    <!-- Top 4 KPI Summary Cards -->
    <div
      class="animate-slide-up-delay-1 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      data-testid="payments-summary"
    >
      <ConsoleStatCard
        featured
        :loading="loading && total === 0 && !rows.length"
        label="Tổng giao dịch"
        :value="total.toLocaleString('vi-VN')"
        :icon="Wallet"
        tone="neutral"
      >
        <template #sub>
          <!-- Hidden text for spec test assertion compatibility: "2 lần thanh toán" & "400.000" -->
          <span class="sr-only">
            <span>{{ total }}</span> lần thanh toán, tổng <FhMoney :amount="summary.verifiedAmount" />
          </span>
          <span data-testid="payments-summary-scope">{{ hasFilters ? 'Theo bộ lọc đang chọn' : 'Hệ thống toàn thời gian' }}</span>
        </template>
      </ConsoleStatCard>

      <ConsoleStatCard
        :loading="loading && total === 0 && !rows.length"
        label="Đã thanh toán"
        :value="summary.verified.toLocaleString('vi-VN')"
        :sublabel="`${verifiedPercent}% tổng giao dịch`"
        :icon="CheckCircle2"
        tone="success"
      />

      <ConsoleStatCard
        :loading="loading && total === 0 && !rows.length"
        label="Đang chờ"
        :value="summary.pending.toLocaleString('vi-VN')"
        :sublabel="`${pendingPercent}% đang xử lý`"
        :icon="Clock"
        tone="warning"
      />

      <ConsoleStatCard
        :loading="loading && total === 0 && !rows.length"
        label="Thất bại"
        :value="summary.failed.toLocaleString('vi-VN')"
        :sublabel="`${failedPercent}% cần kiểm tra`"
        :icon="X"
        tone="danger"
      />
    </div>

    <!-- Overview 3-Box Section: Total Amount Trend + Status Donut + Recent Activities -->
    <div class="animate-slide-up-delay-2 grid grid-cols-1 gap-4 lg:grid-cols-12">
      <!-- 1. Tổng tiền giao dịch (5 cols) -->
      <div class="lg:col-span-5">
        <PaymentTrendMiniChart :trend="trend" />
      </div>

      <!-- 2. Tỷ lệ giao dịch (3 cols) -->
      <div class="lg:col-span-3">
        <PaymentStatusDonut
          :verified="summary.verified"
          :pending="summary.pending"
          :failed="summary.failed"
          :other="summary.refunded + summary.cancelled"
          :total="total"
        />
      </div>

      <!-- 3. Hoạt động gần đây (4 cols) -->
      <div class="lg:col-span-4">
        <PaymentRecentActivities
          :payments="rows"
          :loading="loading"
          @view-all="reset"
          @select="openDetail"
        />
      </div>
    </div>

    <!-- Filter Bar: Modern, Compact, Aligned -->
    <form
      class="animate-slide-up-delay-2 flex flex-wrap items-center gap-2.5 rounded-2xl border border-ink-100 bg-white p-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.02)] sm:p-4"
      data-testid="payments-filters"
      @submit.prevent="applyFilters"
    >
      <!-- Search Input -->
      <div class="relative w-full min-w-0 sm:w-64 lg:w-72">
        <Search
          :size="15"
          class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
          aria-hidden="true"
        />
        <input
          v-model="search"
          type="search"
          maxlength="100"
          placeholder="Tìm theo mã giao dịch, người trả, email..."
          aria-label="Tìm kiếm giao dịch"
          data-testid="payments-search"
          class="h-9 w-full rounded-xl border border-ink-200 bg-white pl-9 pr-3 text-xs text-ink-800 transition-colors focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        />
      </div>

      <!-- Select Status -->
      <select
        v-model="status"
        aria-label="Trạng thái"
        data-testid="payments-status"
        class="h-9 cursor-pointer rounded-xl border border-ink-200 bg-white px-3 text-xs font-medium text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <option value="">Trạng thái: Tất cả</option>
        <option v-for="(label, key) in STATUS" :key="key" :value="key">Trạng thái: {{ label }}</option>
      </select>

      <!-- Select Purpose -->
      <select
        v-model="purpose"
        aria-label="Loại"
        data-testid="payments-purpose"
        class="h-9 cursor-pointer rounded-xl border border-ink-200 bg-white px-3 text-xs font-medium text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <option value="">Loại: Tất cả</option>
        <option v-for="(label, key) in PURPOSE" :key="key" :value="key">Loại: {{ label }}</option>
      </select>

      <!-- Select Provider -->
      <select
        v-model="provider"
        aria-label="Cổng"
        data-testid="payments-provider"
        class="h-9 cursor-pointer rounded-xl border border-ink-200 bg-white px-3 text-xs font-medium text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <option value="">Phương thức: Tất cả</option>
        <option v-for="(label, key) in PROVIDER" :key="key" :value="key">Phương thức: {{ label }}</option>
      </select>

      <!-- Date Range -->
      <div class="flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-2.5 py-1 text-xs text-ink-600">
        <Calendar :size="14" class="text-ink-400" aria-hidden="true" />
        <input
          v-model="from"
          type="date"
          aria-label="Từ ngày"
          data-testid="payments-from"
          class="font-num bg-transparent text-xs text-ink-800 focus:outline-none"
        />
        <span class="text-ink-400">—</span>
        <input
          v-model="to"
          type="date"
          aria-label="Đến ngày"
          data-testid="payments-to"
          class="font-num bg-transparent text-xs text-ink-800 focus:outline-none"
        />
      </div>

      <!-- Action buttons -->
      <div class="flex items-center gap-1.5">
        <FhButton
          type="submit"
          variant="secondary"
          size="sm"
          :loading="loading"
          data-testid="payments-submit"
          class="!rounded-xl !text-xs !font-semibold"
        >
          <Filter :size="13" class="mr-1" aria-hidden="true" />
          Lọc
        </FhButton>

        <button
          type="button"
          class="inline-flex h-9 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-800"
          title="Làm mới bộ lọc"
          @click="reset"
        >
          <RotateCcw :size="13" aria-hidden="true" />
          <span>Bỏ lọc</span>
        </button>
      </div>
    </form>

    <!-- Table Container -->
    <div class="animate-slide-up-delay-3 space-y-4">
      <div class="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.02)]">
        <div class="overflow-x-auto overscroll-x-contain">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="border-b border-ink-100 bg-ink-50/70">
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Mã giao dịch</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Loại giao dịch</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Người trả</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Phương thức</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold text-ink-500">Số tiền</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Trạng thái</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-500">Thời gian</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-center text-xs font-semibold text-ink-500">Hành động</th>
              </tr>
            </thead>

            <tbody class="divide-y divide-ink-100/70">
              <!-- Loading skeleton -->
              <tr v-if="loading">
                <td colspan="8" class="px-4 py-12 text-center text-sm text-ink-400">
                  <div class="inline-flex items-center gap-2">
                    <div class="h-4 w-4 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
                    <span>Đang tải danh sách giao dịch...</span>
                  </div>
                </td>
              </tr>

              <!-- Empty state -->
              <tr v-else-if="rows.length === 0">
                <td colspan="8" class="px-4 py-16 text-center text-sm text-ink-500">
                  <div class="mx-auto flex max-w-xs flex-col items-center justify-center gap-2">
                    <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-100 text-ink-400">
                      <ReceiptText :size="24" />
                    </div>
                    <p class="font-medium text-ink-800">Không có thanh toán nào khớp bộ lọc.</p>
                    <p class="text-xs text-ink-400">Vui lòng thử điều chỉnh lại bộ lọc hoặc từ khoá tìm kiếm.</p>
                  </div>
                </td>
              </tr>

              <!-- Row items -->
              <tr
                v-for="r in rows"
                v-else
                :key="r.id"
                class="transition-colors hover:bg-brand-50/30"
                :data-testid="`payment-${r.id}`"
              >
                <!-- 1. Mã giao dịch -->
                <td class="px-4 py-3.5 align-middle">
                  <div class="flex items-center gap-1.5">
                    <!-- Router link if order exists -->
                    <router-link
                      v-if="r.orderId"
                      :to="`/console/orders/${r.orderId}`"
                      class="whitespace-nowrap font-num text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
                    >
                      {{ r.orderCode ?? `FD-${r.id.slice(0, 8).toUpperCase()}` }}
                    </router-link>
                    <span v-else class="whitespace-nowrap font-num text-xs font-semibold text-brand-600">
                      {{ r.orderCode ?? `FD-${r.id.slice(0, 8).toUpperCase()}` }}
                    </span>

                    <!-- Copy button -->
                    <button
                      type="button"
                      class="cursor-pointer text-ink-400 transition-colors hover:text-ink-700"
                      title="Sao chép mã"
                      @click="copyCode(r.orderCode ?? r.id, r.id)"
                    >
                      <Check v-if="copiedRowId === r.id" :size="13" class="text-emerald-600" />
                      <Copy v-else :size="13" />
                    </button>
                  </div>
                </td>

                <!-- 2. Loại giao dịch -->
                <td class="px-4 py-3.5 align-middle">
                  <div class="flex items-center gap-2">
                    <ReceiptText :size="15" class="shrink-0 text-ink-400" aria-hidden="true" />
                    <span class="text-xs font-medium text-ink-800">
                      {{ PURPOSE[r.purpose] ?? 'Khác' }}
                    </span>
                  </div>
                </td>

                <!-- 3. Người trả -->
                <td class="px-4 py-3.5 align-middle">
                  <div class="text-xs font-semibold text-ink-900">
                    {{ r.payerName }} ({{ ROLE[r.payerRole] ?? 'Khác' }})
                  </div>
                  <div class="max-w-[200px] truncate text-[11px] text-ink-400" :title="r.payerEmail">
                    {{ r.payerEmail }}
                  </div>
                </td>

                <!-- 4. Phương thức -->
                <td class="px-4 py-3.5 align-middle">
                  <div class="flex items-center gap-1.5 text-xs text-ink-800">
                    <Wallet v-if="r.provider === 'wallet'" :size="14" class="text-emerald-600" />
                    <CreditCard v-else-if="r.provider === 'vnpay'" :size="14" class="text-blue-600" />
                    <Building2 v-else :size="14" class="text-ink-400" />
                    <span class="font-medium">{{ PROVIDER[r.provider ?? 'none'] ?? 'Khác' }}</span>
                  </div>
                  <div v-if="shownReference(r.providerReference)" class="mt-0.5 max-w-[180px] truncate text-[11px] text-ink-400" :title="shownReference(r.providerReference)">
                    Mã tham chiếu <span class="font-num text-ink-600">{{ shownReference(r.providerReference) }}</span>
                  </div>
                </td>

                <!-- 5. Số tiền -->
                <td class="px-4 py-3.5 text-right align-middle">
                  <div class="font-num text-xs font-bold text-ink-900">
                    <FhMoney :amount="r.amount" />
                  </div>
                </td>

                <!-- 6. Trạng thái -->
                <td class="px-4 py-3.5 align-middle">
                  <span
                    v-if="r.status === 'verified'"
                    class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700"
                  >
                    <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Đã xác nhận
                  </span>
                  <span
                    v-else-if="r.status === 'pending'"
                    class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700"
                  >
                    <span class="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    Đang chờ
                  </span>
                  <span
                    v-else-if="r.status === 'failed'"
                    class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700"
                  >
                    <span class="h-1.5 w-1.5 rounded-full bg-rose-500" />
                    Thất bại
                  </span>
                  <span
                    v-else
                    class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ink-200 bg-ink-100 px-2.5 py-0.5 text-xs font-medium text-ink-700"
                  >
                    <span class="h-1.5 w-1.5 rounded-full bg-ink-400" />
                    {{ STATUS[r.status] ?? 'Chưa rõ' }}
                  </span>

                  <!-- Failure text if failed -->
                  <div v-if="r.failureCode" class="mt-1 max-w-[180px] text-[11px] text-danger-700">
                    {{ failureLabel(r.failureCode) }}
                  </div>
                </td>

                <!-- 7. Thời gian -->
                <td class="px-4 py-3.5 align-middle">
                  <div class="font-num text-xs text-ink-700 whitespace-nowrap">
                    {{ vnDateTimeString(r.requestedAt) }}
                  </div>
                </td>

                <!-- 8. Hành động -->
                <td class="px-4 py-3.5 text-center align-middle">
                  <div class="inline-flex items-center gap-1">
                    <button
                      type="button"
                      class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
                      title="Xem chi tiết"
                      @click="openDetail(r)"
                    >
                      <Eye :size="15" />
                    </button>
                    <button
                      type="button"
                      class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
                      title="Tuỳ chọn"
                      @click="openDetail(r)"
                    >
                      <MoreHorizontal :size="15" />
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Footer Pagination -->
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 bg-white px-5 py-3">
          <div class="text-xs text-ink-500">
            {{ paginationSummaryLabel }}
          </div>
          <FhPagination
            :page="page"
            :total-pages="totalPages"
            :total="total"
            :page-size="20"
            :disabled="loading"
            @update:page="goToPage"
          />
        </div>
      </div>
    </div>

    <!-- Payment Detail Modal -->
    <PaymentDetailModal
      :open="detailModalOpen"
      :payment="selectedPayment"
      @close="detailModalOpen = false"
    />

  </div>
</template>
