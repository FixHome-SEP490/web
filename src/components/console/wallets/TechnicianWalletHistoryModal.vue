<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import {
  X,
  Wallet,
  ArrowUp,
  ArrowDown,
} from 'lucide-vue-next';
import { FhSkeleton } from '../../../components';
import ConsolePagination from '../ConsolePagination.vue';
import ConsoleLoadError from '../ConsoleLoadError.vue';
import FhButton from '../../FhButton.vue';
import { consoleField, consoleLabel } from '../console-ui';
import type { WalletLedgerSummary, WalletSummary, WalletTransaction, WithdrawalReqStatus } from '../../../api/wallet.api';
import { formatCurrencyVND, formatDateTimeVN, formatDateVN, formatWalletTxType } from '../../../utils/formatters';
import {
  EMPTY_LEDGER_PICK,
  ORDER_CODE_MAX,
  hasLedgerPick,
  ledgerPickProblem,
  type WalletLedgerPick,
} from '../../../utils/wallet-ledger-filters';

interface Props {
  open: boolean;
  technician: {
    id: string;
    name: string;
    accountNumber?: string | null;
  } | null;
  /** F01: this technician's wallet as read now; 'loading' or 'error' never shows a number. */
  wallet?: WalletSummary | 'loading' | 'error' | null;
  transactions: WalletTransaction[];
  loading?: boolean;
  error?: boolean;
  /** L08-1: server paging. total is the server's count for the list, null when it is not known. */
  page?: number;
  pageSize?: number;
  total?: number | null;
  totalPages?: number | null;
  /** L08-2: the transaction type the list is filtered on; 'ALL' is no filter. */
  txType?: string;
  /** L08-9: the viewer may open the order and its invoice (order:read_related and invoice:read_related). */
  canOpenOrder?: boolean;
  /** L08: the dates (Vietnam days, both included) and order the list is read with. */
  pick?: WalletLedgerPick;
  /** L08: a plain Vietnamese reason for a refused read; '' shows the generic message. */
  errorMessage?: string;
  /** L08: period totals of the list on screen. */
  ledgerSummary?: WalletLedgerSummary | 'loading' | 'error' | null;
}

const props = withDefaults(defineProps<Props>(), {
  wallet: null,
  loading: false,
  error: false,
  page: 1,
  pageSize: 20,
  total: null,
  totalPages: null,
  txType: 'ALL',
  canOpenOrder: false,
  pick: () => ({ ...EMPTY_LEDGER_PICK }),
  errorMessage: '',
  ledgerSummary: null,
});
/** Only a wallet read for the technician on screen counts. */
const walletRead = computed<WalletSummary | null>(() =>
  props.wallet && typeof props.wallet === 'object' && props.wallet.technicianId === props.technician?.id ? props.wallet : null);

/** A figure the server did not send as a usable number is unknown, never 0. */
function known(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const summaryItems = computed(() => {
  const w = walletRead.value;
  if (!w) return [];
  return [
    { key: 'balance', label: 'Số dư', value: known(w.balance), testId: 'tx-wallet-balance' },
    { key: 'available', label: 'Khả dụng', value: known(w.availableBalance), testId: 'tx-wallet-available' },
    { key: 'withdrawable', label: 'Có thể rút', value: known(w.withdrawableBalance), testId: 'tx-wallet-withdrawable' },
    { key: 'minimum', label: 'Ký quỹ tối thiểu', value: known(w.minimumBalance), testId: 'tx-wallet-minimum' },
    { key: 'pending', label: 'Lệnh rút đang chờ xử lý', value: known(w.pendingWithdrawal), testId: 'tx-wallet-pending' },
    { key: 'processing', label: 'Đang chuyển về ngân hàng', value: known(w.processingWithdrawal), testId: 'tx-wallet-processing' },
    { key: 'reserve', label: 'Khoản bảo đảm đang giữ', value: known(w.securityReserveHeld), testId: 'tx-wallet-reserve' },
  ];
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'update:page', value: number): void;
  (e: 'update:txType', value: string): void;
  (e: 'update:pick', value: WalletLedgerPick): void;
}>();

/** L08: what is typed stays a draft until "Áp dụng"; the applied pick comes back from the page. */
const draft = ref<WalletLedgerPick>({ ...EMPTY_LEDGER_PICK });
const draftProblem = ref<string | null>(null);
watch(() => props.pick, (pick) => {
  draft.value = { ...pick };
  draftProblem.value = null;
}, { immediate: true, deep: true });
const pickApplied = computed(() => hasLedgerPick(props.pick));

function applyPick() {
  const next: WalletLedgerPick = {
    dateFrom: draft.value.dateFrom,
    dateTo: draft.value.dateTo,
    // Filtering by order needs order and invoice reading; without them the field is not offered.
    order: props.canOpenOrder ? draft.value.order.trim() : '',
  };
  draftProblem.value = ledgerPickProblem(next);
  if (draftProblem.value) return;
  emit('update:pick', next);
}

function clearPick() {
  draftProblem.value = null;
  emit('update:pick', { ...EMPTY_LEDGER_PICK });
}

/** A figure the server is not sure of is null: "Chưa có dữ liệu", never 0. */
const ledgerRead = computed<WalletLedgerSummary | null>(() => {
  const s = props.ledgerSummary;
  return s && typeof s === 'object' && s.technicianId === props.technician?.id ? s : null;
});

/** dateTo is exclusive: the last day shown is the one before it. */
function periodText(s: WalletLedgerSummary): string {
  const fromMs = s.period?.dateFrom ? Date.parse(s.period.dateFrom) : NaN;
  const toMs = s.period?.dateTo ? Date.parse(s.period.dateTo) : NaN;
  const from = Number.isFinite(fromMs) ? formatDateVN(fromMs) : null;
  const to = Number.isFinite(toMs) ? formatDateVN(toMs - 1) : null;
  if (from && to) return `${from} – ${to}`;
  if (from) return `Từ ${from} đến nay`;
  if (to) return `Đến hết ${to}`;
  return 'Toàn bộ lịch sử ví';
}

const periodItems = computed(() => {
  const s = ledgerRead.value;
  if (!s) return [];
  const p = s.period ?? ({} as Partial<WalletLedgerSummary['period']>);
  return [
    { key: 'opening', label: 'Số dư đầu kỳ', value: known(p.openingBalance), money: true },
    { key: 'credits', label: 'Tổng tiền vào', value: known(p.credits), money: true },
    { key: 'debits', label: 'Tổng tiền ra', value: known(p.debits), money: true },
    { key: 'net', label: 'Chênh lệch', value: known(p.net), money: true, signed: true },
    { key: 'closing', label: 'Số dư cuối kỳ', value: known(p.closingBalance), money: true },
    { key: 'count', label: 'Số giao dịch trong kỳ', value: known(p.count), money: false },
  ];
});

const filteredItems = computed(() => {
  const f = ledgerRead.value?.filtered;
  if (!f) return [];
  return [
    { key: 'count', label: 'Số giao dịch', value: known(f.count), money: false },
    { key: 'credits', label: 'Tiền vào', value: known(f.credits), money: true },
    { key: 'debits', label: 'Tiền ra', value: known(f.debits), money: true },
    { key: 'net', label: 'Chênh lệch', value: known(f.net), money: true, signed: true },
  ];
});

function figureText(item: { value: number | null; money: boolean; signed?: boolean }): string {
  if (item.value === null) return 'Chưa có dữ liệu';
  if (!item.money) return String(item.value);
  const sign = item.signed && item.value > 0 ? '+' : item.signed && item.value < 0 ? '-' : '';
  return `${sign}${formatCurrencyVND(Math.abs(item.value))}`;
}

const ledgerInconsistent = computed(() => ledgerRead.value?.integrity === 'LEDGER_INCONSISTENT');
const balanceBeforeLedger = computed(() => known(ledgerRead.value?.balanceBeforeLedger));

/** The types the server filters on (same chips as the technician's own wallet page). */
const TX_FILTERS = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'ONLINE_EARNING', label: 'Thu nhập online' },
  { id: 'PLATFORM_FEE', label: 'Phí nền tảng' },
  { id: 'TOP_UP', label: 'Nạp tiền' },
  { id: 'WITHDRAW', label: 'Rút tiền' },
  { id: 'WITHDRAW_REFUND', label: 'Hoàn tiền rút' },
  { id: 'ADJUSTMENT', label: 'Điều chỉnh' },
] as const;
const filterLabel = computed(() =>
  props.txType === 'ALL' ? null : TX_FILTERS.find((f) => f.id === props.txType)?.label ?? null);
const totalLabel = computed(() => {
  if (hasLedgerPick(props.pick)) return filterLabel.value ? `Số giao dịch loại «${filterLabel.value}» khớp bộ lọc` : 'Số giao dịch khớp bộ lọc';
  return filterLabel.value ? `Số giao dịch loại «${filterLabel.value}»` : 'Tổng số giao dịch';
});

/**
 * L08-10: where a line comes from, read only from its stored reference type (the description is never parsed).
 * Unknown types show nothing rather than a guess.
 */
const SOURCE_LABELS: Record<string, string> = {
  SERVICE_ORDER: 'Đơn sửa chữa',
  WARRANTY_CLAIM: 'Bảo hành',
  VOUCHER_FUNDING: 'Voucher',
  VOUCHER_REFUND: 'Voucher',
  WITHDRAWAL_REQUEST: 'Yêu cầu rút tiền',
};

/** L08: the withdrawal's state now, as the server reports it. A ledger line itself stays "Đã ghi sổ". */
const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalReqStatus, string> = {
  PENDING: 'chờ xử lý',
  PROCESSING: 'đang chuyển về ngân hàng',
  SUCCESS: 'đã chuyển khoản',
  REJECTED: 'bị từ chối',
  FAILED: 'chuyển không được',
};

// Map transaction details to clear Vietnamese user-friendly format
function txDetails(tx: WalletTransaction) {
  const meta = formatWalletTxType(tx.type, tx);
  const isCredit = meta.isCredit;

  let title = meta.label;
  if (tx.type === 'ONLINE_EARNING') {
    title = 'Thu nhập ròng (Đơn online)';
  } else if (tx.type === 'PLATFORM_FEE') {
    title = 'Khấu trừ phí nền tảng (Đơn offline)';
  } else if (tx.type === 'ADJUSTMENT') {
    // Who made an adjustment is not stored on the line, so it is never credited to anyone.
    title = isCredit ? 'Điều chỉnh tăng số dư' : 'Điều chỉnh giảm số dư';
  } else if (tx.type === 'WITHDRAW') {
    title = 'Rút tiền về ngân hàng';
  } else if (tx.type === 'TOP_UP') {
    title = 'Nạp tiền vào ví';
  } else if (tx.type === 'WITHDRAW_REFUND') {
    title = 'Hoàn tiền rút không thành công';
  }

  const link = tx.link && typeof tx.link === 'object' ? tx.link : null;
  const sourceType = link?.source && link.source !== 'UNKNOWN' ? link.source : tx.referenceType;
  const source = sourceType ? SOURCE_LABELS[sourceType] ?? null : null;
  // L08: the order comes only from the server's resolver (null when the viewer may not read it or it does not exist),
  // and is linked only for a viewer holding order and invoice reading.
  const orderId = typeof link?.serviceOrderId === 'string' && link.serviceOrderId ? link.serviceOrderId : null;
  const orderCode = typeof link?.serviceOrderCode === 'string' && link.serviceOrderCode ? link.serviceOrderCode : null;
  const withdrawal = link?.withdrawalStatus ? WITHDRAWAL_STATUS_LABELS[link.withdrawalStatus] ?? null : null;
  // The sign is read from the balances the server reports, never guessed from the type.
  const signed = typeof tx.signedAmount === 'number' && Number.isFinite(tx.signedAmount) && tx.signedAmount !== 0 ? tx.signedAmount : null;
  const credit = tx.direction === 'credit' ? true : tx.direction === 'debit' ? false : signed !== null ? signed > 0 : isCredit;

  return {
    title,
    desc: tx.description || '',
    source,
    orderLink: orderId && props.canOpenOrder ? `/console/orders/${encodeURIComponent(orderId)}` : null,
    orderLabel: orderCode ? `Xem đơn ${orderCode}` : 'Xem đơn sửa chữa',
    withdrawal,
    isCredit: credit,
  };
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div
        v-if="open && technician"
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/45 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tx-modal-title"
        @click.self="emit('close')"
        @keydown.esc="emit('close')"
      >
        <div
          class="relative flex w-full max-w-[680px] max-h-[85vh] flex-col overflow-hidden rounded-2xl border border-ink-100 bg-white p-6 shadow-2xl transition-all"
        >
          <!-- Header (Fixed) -->
          <div
            class="flex items-start justify-between gap-3"
            :class="walletRead ? 'pb-1' : 'border-b border-ink-100/80 pb-4'"
          >
            <div class="flex items-center gap-3.5">
              <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-100/80 text-blue-600 shadow-2xs">
                <Wallet :size="22" :stroke-width="2" aria-hidden="true" />
              </div>
              <div>
                <h3 id="tx-modal-title" class="text-base font-bold text-ink-900">
                  Lịch sử ví: {{ technician.name }}
                </h3>
                <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-500">
                  <span v-if="walletRead" class="text-ink-500">Số liệu ví hiện tại</span>
                  <span v-else-if="wallet === 'loading'" role="status" data-testid="tx-wallet-loading">Đang tải số dư…</span>
                  <span v-else data-testid="tx-wallet-unknown">Số dư: <strong class="font-semibold text-ink-700">Chưa tải được</strong></span>
                  <span v-if="technician.accountNumber" class="text-ink-400">· Số TK: <span class="font-num">{{ technician.accountNumber }}</span></span>
                </div>
              </div>
            </div>

            <button
              type="button"
              class="cursor-pointer rounded-xl p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
              aria-label="Đóng"
              @click="emit('close')"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </div>

          <!-- L08-7: each wallet figure on its own, as the server reports it; the reserve is never added into "Khả dụng". -->
          <dl
            v-if="walletRead"
            class="grid grid-cols-2 gap-x-4 gap-y-2 border-b border-ink-100/80 py-3 text-xs sm:grid-cols-4"
            data-testid="tx-wallet-summary"
          >
            <div
              v-for="item in summaryItems"
              :key="item.key"
              class="min-w-0"
              :data-testid="item.testId"
            >
              <dt class="leading-snug text-ink-500" data-testid="tx-wallet-label">{{ item.label }}</dt>
              <dd
                class="mt-0.5 font-semibold"
                :class="item.value === null ? 'text-ink-500' : 'font-num text-ink-900'"
              >
                {{ item.value === null ? 'Chưa có dữ liệu' : formatCurrencyVND(item.value) }}
              </dd>
            </div>
          </dl>

          <!-- L08-2: filter by transaction type -->
          <div
            class="-mx-6 flex items-center gap-2 overflow-x-auto px-6 pt-3 pb-1 sm:flex-wrap"
            role="group"
            aria-label="Lọc theo loại giao dịch"
            data-testid="tx-type-filter"
          >
            <button
              v-for="f in TX_FILTERS"
              :key="f.id"
              type="button"
              class="h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-3 text-xs transition-[background-color,border-color,color,transform] duration-150 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              :class="txType === f.id
                ? 'bg-brand-50 text-brand-700 font-semibold border-brand-200'
                : 'bg-white text-ink-600 border-ink-200 hover:bg-ink-50'"
              :aria-pressed="txType === f.id"
              @click="emit('update:txType', f.id)"
            >
              {{ f.label }}
            </button>
          </div>

          <!-- Body: filters, period summary and the list (Scrollable, no heavy cards) -->
          <div class="flex-1 overflow-y-auto overscroll-contain py-2 pr-1">
            <!-- L08: dates (Vietnam days, the last one counted in full) and order -->
            <form
              class="grid grid-cols-2 items-end gap-2 pb-3 sm:grid-cols-[1fr_1fr_1.4fr_auto]"
              aria-label="Lọc lịch sử ví theo ngày và đơn"
              data-testid="tx-pick-form"
              novalidate
              @submit.prevent="applyPick"
            >
              <label :class="consoleLabel" class="min-w-0 text-xs">
                Từ ngày
                <input
                  v-model="draft.dateFrom"
                  type="date"
                  :class="consoleField"
                  class="w-full"
                  :max="draft.dateTo || undefined"
                  data-testid="tx-date-from"
                />
              </label>
              <label :class="consoleLabel" class="min-w-0 text-xs">
                Đến ngày
                <input
                  v-model="draft.dateTo"
                  type="date"
                  :class="consoleField"
                  class="w-full"
                  :min="draft.dateFrom || undefined"
                  data-testid="tx-date-to"
                />
              </label>
              <label v-if="canOpenOrder" :class="consoleLabel" class="col-span-2 min-w-0 text-xs sm:col-span-1">
                Mã đơn
                <input
                  v-model="draft.order"
                  type="text"
                  inputmode="text"
                  autocomplete="off"
                  :maxlength="ORDER_CODE_MAX"
                  placeholder="Mã đơn hoặc mã định danh"
                  :class="consoleField"
                  class="w-full"
                  data-testid="tx-order"
                />
              </label>
              <div class="col-span-2 flex items-center gap-2" :class="canOpenOrder ? 'sm:col-span-1' : 'sm:col-span-2'">
                <FhButton type="submit" size="sm" :disabled="loading" data-testid="tx-pick-apply">Áp dụng</FhButton>
                <FhButton
                  v-if="pickApplied"
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="tx-pick-clear"
                  @click="clearPick"
                >Xóa lọc</FhButton>
              </div>
              <p
                v-if="draftProblem"
                class="col-span-2 text-xs text-rose-700 sm:col-span-4"
                role="alert"
                data-testid="tx-pick-problem"
              >{{ draftProblem }}</p>
            </form>

            <!-- L08: period totals; numbers the server is not sure of read "Chưa có dữ liệu", never 0 -->
            <section
              v-if="ledgerSummary"
              class="mb-2 rounded-xl border border-ink-100 bg-ink-50/60 p-3 text-xs"
              aria-labelledby="tx-period-title"
              data-testid="tx-period"
            >
              <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h4 id="tx-period-title" class="font-semibold text-ink-800">
                  Tổng hợp kỳ<template v-if="ledgerRead">: <span class="font-num">{{ periodText(ledgerRead) }}</span></template>
                </h4>
                <span v-if="ledgerRead" class="text-[11px] text-ink-500" data-testid="tx-period-asof">
                  Tính đến <span class="font-num">{{ formatDateTimeVN(ledgerRead.asOf) }}</span>; số gần thời điểm này là tạm.
                </span>
              </div>
              <p v-if="ledgerSummary === 'loading'" class="mt-2 text-ink-500" role="status">Đang tính tổng hợp kỳ…</p>
              <p v-else-if="!ledgerRead" class="mt-2 text-ink-500" data-testid="tx-period-unknown">
                Tổng hợp kỳ: <strong class="font-semibold text-ink-700">Chưa có dữ liệu</strong>
              </p>
              <template v-else>
                <p
                  v-if="ledgerInconsistent"
                  class="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800"
                  role="note"
                  data-testid="tx-period-inconsistent"
                >
                  Sổ ví có dòng không khớp số dư<template v-if="known(ledgerRead.inconsistentRows) !== null"> ({{ ledgerRead.inconsistentRows }} dòng)</template>, nên chưa xác định được số dư đầu kỳ và cuối kỳ.
                </p>
                <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  <div v-for="item in periodItems" :key="item.key" class="min-w-0" :data-testid="`tx-period-${item.key}`">
                    <dt class="leading-snug text-ink-500">{{ item.label }}</dt>
                    <dd class="mt-0.5 font-semibold" :class="item.value === null ? 'text-ink-500' : 'font-num text-ink-900'">
                      {{ figureText(item) }}
                    </dd>
                  </div>
                </dl>
                <p
                  v-if="balanceBeforeLedger !== null && balanceBeforeLedger !== 0"
                  class="mt-2 text-[11px] text-ink-500"
                  data-testid="tx-period-before-ledger"
                >
                  Ví đã có <span class="font-num font-medium text-ink-700">{{ formatCurrencyVND(balanceBeforeLedger) }}</span> trước dòng sổ đầu tiên (ví tạo trước khi ghi sổ, không phải lỗi).
                </p>
                <div v-if="ledgerRead.filtered" class="mt-3 border-t border-ink-100 pt-2" data-testid="tx-filtered">
                  <p class="font-semibold text-ink-800">Riêng các giao dịch khớp bộ lọc</p>
                  <p class="text-[11px] text-ink-500">Đây là một phần của kỳ, không phải kết quả cả kỳ.</p>
                  <dl class="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                    <div v-for="item in filteredItems" :key="item.key" class="min-w-0" :data-testid="`tx-filtered-${item.key}`">
                      <dt class="leading-snug text-ink-500">{{ item.label }}</dt>
                      <dd class="mt-0.5 font-semibold" :class="item.value === null ? 'text-ink-500' : 'font-num text-ink-900'">
                        {{ figureText(item) }}
                      </dd>
                    </div>
                  </dl>
                </div>
              </template>
            </section>

            <!-- Loading -->
            <div v-if="loading" class="space-y-3 py-4">
              <FhSkeleton height="54px" :count="5" />
            </div>

            <!-- Error -->
            <!-- L08: a failed read (first page included) can be read again from here (coordinator 24/12). -->
            <ConsoleLoadError v-else-if="error" class="my-4" :message="errorMessage" @retry="emit('update:page', page)" />

            <!-- Empty -->
            <div v-else-if="transactions.length === 0 && pickApplied" class="py-12 text-center text-sm text-ink-500" data-testid="tx-empty-pick">
              <p class="font-medium text-ink-700">Không có giao dịch khớp bộ lọc{{ filterLabel ? ` loại «${filterLabel}»` : '' }}.</p>
              <p class="mt-1 text-xs text-ink-400">Đổi khoảng ngày, mã đơn hoặc chọn “Xóa lọc”.</p>
            </div>
            <div v-else-if="transactions.length === 0 && filterLabel" class="py-12 text-center text-sm text-ink-500">
              <p class="font-medium text-ink-700">Không có giao dịch loại «{{ filterLabel }}».</p>
              <p class="mt-1 text-xs text-ink-400">Chọn “Tất cả” để xem mọi giao dịch của ví.</p>
            </div>
            <div v-else-if="transactions.length === 0" class="py-12 text-center text-sm text-ink-500">
              <p class="font-medium text-ink-700">Chưa có giao dịch nào.</p>
              <p class="mt-1 text-xs text-ink-400">Kỹ thuật viên chưa phát sinh biến động số dư trong ví.</p>
            </div>

            <!-- Transaction Items -->
            <ul v-else class="divide-y divide-ink-100/80">
              <li
                v-for="tx in transactions"
                :key="tx.id"
                class="flex items-center justify-between gap-4 py-3.5 transition-colors hover:bg-ink-50/50 rounded-xl px-2"
              >
                <!-- Left: Direction Icon + Name & Date/Description -->
                <div class="flex min-w-0 items-center gap-3">
                  <!-- Circular Direction Icon -->
                  <div
                    v-if="txDetails(tx).isCredit"
                    class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-100 bg-emerald-50 text-emerald-600"
                    aria-hidden="true"
                  >
                    <ArrowUp :size="16" :stroke-width="2.5" />
                  </div>
                  <div
                    v-else
                    class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rose-100 bg-rose-50 text-rose-600"
                    aria-hidden="true"
                  >
                    <ArrowDown :size="16" :stroke-width="2.5" />
                  </div>

                  <!-- Text information -->
                  <div class="min-w-0">
                    <div class="truncate text-xs font-bold text-ink-900 sm:text-sm">
                      {{ txDetails(tx).title }}
                    </div>
                    <div class="flex flex-wrap items-center gap-x-1.5 text-[11px] text-ink-500">
                      <span class="font-num text-ink-600">{{ formatDateTimeVN(tx.createdAt) }}</span>
                      <span v-if="txDetails(tx).source" class="text-ink-500" data-testid="tx-source">
                        · {{ txDetails(tx).source }}
                        <template v-if="txDetails(tx).orderLink">
                          ·
                          <RouterLink
                            :to="txDetails(tx).orderLink!"
                            class="font-medium text-brand-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 rounded-sm"
                            data-testid="tx-order-link"
                          >{{ txDetails(tx).orderLabel }}</RouterLink>
                        </template>
                      </span>
                      <span v-if="txDetails(tx).withdrawal" class="text-ink-500" data-testid="tx-withdrawal-status">
                        · Lệnh rút hiện {{ txDetails(tx).withdrawal }}
                      </span>
                      <span v-if="txDetails(tx).desc" class="text-ink-400">· {{ txDetails(tx).desc }}</span>
                    </div>
                    <div class="mt-0.5 text-[11px] text-ink-400">
                      Số dư sau: <span class="font-num font-medium text-ink-600">{{ formatCurrencyVND(tx.balanceAfter) }}</span>
                    </div>
                  </div>
                </div>

                <!-- Right: Amount + Status Tag -->
                <div class="flex shrink-0 flex-col items-end gap-1 text-right">
                  <div
                    class="font-num text-xs font-bold sm:text-sm"
                    :class="txDetails(tx).isCredit ? 'text-emerald-600' : 'text-rose-600'"
                  >
                    {{ txDetails(tx).isCredit ? '+' : '-' }}{{ formatCurrencyVND(tx.amount) }}
                  </div>
                  <!-- A ledger line is recorded, not a bank transfer: payout status lives on the withdrawal request. -->
                  <span
                    class="inline-flex items-center rounded-full border border-ink-200 bg-ink-50 px-2 py-0.5 text-[10px] font-medium text-ink-600"
                    data-testid="tx-recorded"
                  >
                    Đã ghi sổ
                  </span>
                </div>
              </li>
            </ul>
          </div>

          <!-- Footer (Fixed) -->
          <div class="space-y-3 border-t border-ink-100/80 pt-3">
            <ConsolePagination
              :page="page"
              :page-size="pageSize"
              :total="total"
              :total-pages="totalPages"
              :disabled="loading"
              @update:page="emit('update:page', $event)"
            />
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-1.5 text-xs text-ink-500" data-testid="tx-total">
                <span class="flex h-2 w-2 rounded-full bg-blue-500" />
                <span v-if="total !== null">{{ totalLabel }}: <strong class="font-num text-ink-800 font-semibold">{{ total }}</strong></span>
                <span v-else-if="loading">Đang tải số giao dịch…</span>
                <span v-else>{{ totalLabel }}: <strong class="font-semibold text-ink-700">Chưa tải được</strong></span>
              </div>

              <button
                type="button"
                class="cursor-pointer rounded-xl border border-ink-200 bg-white px-5 py-2 text-xs font-semibold text-ink-700 shadow-2xs transition-colors hover:bg-ink-50 active:bg-ink-100"
                @click="emit('close')"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
