<script setup lang="ts">
// One line of a technician's wallet ledger. The order a line belongs to is shown by its group (WalletOrderGroup).
import { computed } from 'vue';
import { ArrowDown, ArrowUp } from 'lucide-vue-next';
import type { WalletTransaction, WithdrawalReqStatus } from '../../../api/wallet.api';
import { formatCurrencyVND, formatDateTimeVN, formatWalletTxType } from '../../../utils/formatters';

const props = defineProps<{ tx: WalletTransaction }>();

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

/** FH-06: money that never belongs to an order, read from the stored source; said plainly so nobody looks for a link. */
const NO_ORDER_SOURCES = new Set(['TOP_UP', 'WITHDRAWAL_REQUEST', 'ADMIN_ADJUSTMENT']);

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
  const withdrawal = link?.withdrawalStatus ? WITHDRAWAL_STATUS_LABELS[link.withdrawalStatus] ?? null : null;
  // The sign is read from the balances the server reports, never guessed from the type.
  const signed = typeof tx.signedAmount === 'number' && Number.isFinite(tx.signedAmount) && tx.signedAmount !== 0 ? tx.signedAmount : null;
  const credit = tx.direction === 'credit' ? true : tx.direction === 'debit' ? false : signed !== null ? signed > 0 : isCredit;

  return {
    title,
    desc: tx.description || '',
    source,
    withdrawal,
    noOrder: Boolean(sourceType && NO_ORDER_SOURCES.has(sourceType)) && !link?.serviceOrderId,
    isCredit: credit,
  };
}
const details = computed(() => txDetails(props.tx));
</script>

<template>
  <div class="flex items-center justify-between gap-4" data-testid="tx-line">
    <!-- Left: Direction Icon + Name & Date/Description -->
    <div class="flex min-w-0 items-center gap-3">
      <!-- Circular Direction Icon -->
      <div
        v-if="details.isCredit"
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
          {{ details.title }}
        </div>
        <div class="flex flex-wrap items-center gap-x-1.5 text-[11px] text-ink-500">
          <span class="font-num text-ink-600">{{ formatDateTimeVN(tx.createdAt) }}</span>
          <span v-if="details.source" class="text-ink-500" data-testid="tx-source">
            · {{ details.source }}
          </span>
          <span v-if="details.withdrawal" class="text-ink-500" data-testid="tx-withdrawal-status">
            · Lệnh rút hiện {{ details.withdrawal }}
          </span>
          <span v-if="details.noOrder" class="text-ink-500" data-testid="tx-no-order">· Không gắn với đơn</span>
          <span v-if="details.desc" class="text-ink-400">· {{ details.desc }}</span>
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
        :class="details.isCredit ? 'text-emerald-600' : 'text-rose-600'"
      >
        {{ details.isCredit ? '+' : '-' }}{{ formatCurrencyVND(tx.amount) }}
      </div>
      <!-- A ledger line is recorded, not a bank transfer: payout status lives on the withdrawal request. -->
      <span
        class="inline-flex items-center rounded-full border border-ink-200 bg-ink-50 px-2 py-0.5 text-[10px] font-medium text-ink-600"
        data-testid="tx-recorded"
      >
        Đã ghi sổ
      </span>
    </div>
  </div>
</template>
