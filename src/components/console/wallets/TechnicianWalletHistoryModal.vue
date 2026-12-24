<script setup lang="ts">
import { computed } from 'vue';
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
import type { WalletSummary, WalletTransaction } from '../../../api/wallet.api';
import { formatCurrencyVND, formatDateTimeVN, formatWalletTxType } from '../../../utils/formatters';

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
}>();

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

  const source = tx.referenceType ? SOURCE_LABELS[tx.referenceType] ?? null : null;
  // Only a line stored against a repair order links to it, and only for a viewer who may read it.
  const orderId = tx.referenceType === 'SERVICE_ORDER' && tx.referenceId ? tx.referenceId : null;

  return {
    title,
    desc: tx.description || '',
    source,
    orderLink: orderId && props.canOpenOrder ? `/console/orders/${encodeURIComponent(orderId)}` : null,
    isCredit,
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

          <!-- Body: List of Transactions (Scrollable, no heavy cards) -->
          <div class="flex-1 overflow-y-auto overscroll-contain py-2 pr-1">
            <!-- Loading -->
            <div v-if="loading" class="space-y-3 py-4">
              <FhSkeleton height="54px" :count="5" />
            </div>

            <!-- Error -->
            <!-- L08: a failed read (first page included) can be read again from here (coordinator 24/12). -->
            <ConsoleLoadError v-else-if="error" class="my-4" @retry="emit('update:page', page)" />

            <!-- Empty -->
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
                        ·
                        <RouterLink
                          v-if="txDetails(tx).orderLink"
                          :to="txDetails(tx).orderLink!"
                          class="font-medium text-brand-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 rounded-sm"
                          data-testid="tx-order-link"
                        >Xem đơn sửa chữa</RouterLink>
                        <template v-else>{{ txDetails(tx).source }}</template>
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
                <span v-if="total !== null">{{ filterLabel ? `Số giao dịch loại «${filterLabel}»` : 'Tổng số giao dịch' }}: <strong class="font-num text-ink-800 font-semibold">{{ total }}</strong></span>
                <span v-else-if="loading">Đang tải số giao dịch…</span>
                <span v-else>{{ filterLabel ? `Số giao dịch loại «${filterLabel}»` : 'Tổng số giao dịch' }}: <strong class="font-semibold text-ink-700">Chưa tải được</strong></span>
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
