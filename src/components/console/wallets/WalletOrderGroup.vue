<script setup lang="ts">
// The wallet lines of one repair order as one group. The list pages on the server, so an order can sit on two pages:
// the header total says "trong trang này" until opening the group has read every line of the order. The breakdown is
// the invoice snapshot (finance trace); it is never added to the wallet movement.
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronDown } from 'lucide-vue-next';
import WalletTxLine from './WalletTxLine.vue';
import { smFinanceTraceApi } from '../../../api/sm-finance-trace.api';
import { walletApi, type WalletTransaction } from '../../../api/wallet.api';
import { formatCurrencyVND, formatDateTimeVN } from '../../../utils/formatters';
import { movementTotal, orderEarningRows, orderRefund, type OrderEarningRow } from '../../../utils/wallet-order-group';

const props = defineProps<{
  technicianId: string;
  orderId: string;
  orderCode: string | null;
  /** This order's lines on the page being shown. */
  lines: WalletTransaction[];
  accessToken: string;
  /** The list is filtered by type, date or order: the full read may hold lines the list does not show. */
  filtered?: boolean;
  /** The SM asked for this very order: show its breakdown at once. */
  autoOpen?: boolean;
}>();

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const panelId = `wallet-order-${useId()}`;

type ReadState = 'idle' | 'loading' | 'ready' | 'error';
const expanded = ref(false);
/** Every line of the order; null until all of them were read. */
const allLines = ref<WalletTransaction[] | null>(null);
const linesState = ref<ReadState>('idle');
const earning = ref<OrderEarningRow[]>([]);
const earningState = ref<ReadState>('idle');
const hasInvoice = ref(true);
const refund = ref<ReturnType<typeof orderRefund>>(null);
let run = 0;
let controller: AbortController | null = null;

const shownLines = computed(() => allLines.value ?? props.lines);
const total = computed(() => movementTotal(shownLines.value));
const totalText = computed(() => {
  if (total.value === null) return '—';
  const sign = total.value > 0 ? '+' : total.value < 0 ? '-' : '';
  return `${sign}${formatCurrencyVND(Math.abs(total.value))}`;
});
const newestAt = computed(() => props.lines[0]?.createdAt ?? null);

async function readAllLines(current: () => boolean) {
  linesState.value = 'loading';
  try {
    const found = new Map<string, WalletTransaction>();
    let complete = false;
    for (let page = 1; page <= MAX_PAGES && !complete; page += 1) {
      const result = await walletApi.getWalletTransactions(props.technicianId, { page, limit: PAGE_SIZE, serviceOrderId: props.orderId });
      if (!current()) return;
      for (const line of result.data) found.set(line.id, line);
      const count = result.meta?.total;
      complete = typeof count === 'number' && Number.isFinite(count) && found.size >= count;
      if (!result.data.length) break;
    }
    // Never call a partial read the whole order.
    if (!complete) throw new Error('Wallet lines of the order are incomplete.');
    allLines.value = [...found.values()];
    linesState.value = 'ready';
  } catch {
    if (!current()) return;
    allLines.value = null;
    linesState.value = 'error';
  }
}

async function readEarning(current: () => boolean, signal: AbortSignal) {
  earningState.value = 'loading';
  try {
    const trace = await smFinanceTraceApi.get(props.orderId, { accessToken: props.accessToken, signal }, false);
    if (!current()) return;
    earning.value = orderEarningRows(trace.invoice);
    hasInvoice.value = trace.invoice !== null;
    refund.value = orderRefund(trace.refunds);
    earningState.value = 'ready';
  } catch {
    if (!current()) return;
    earning.value = [];
    earningState.value = 'error';
  }
}

function read() {
  const own = ++run;
  const current = () => own === run;
  controller?.abort();
  controller = new AbortController();
  if (linesState.value !== 'ready') void readAllLines(current);
  if (earningState.value !== 'ready') void readEarning(current, controller.signal);
}

function toggle() {
  expanded.value = !expanded.value;
  if (expanded.value && (linesState.value !== 'ready' || earningState.value !== 'ready')) read();
}

function reset() {
  run += 1;
  controller?.abort();
  controller = null;
  expanded.value = false;
  allLines.value = null;
  linesState.value = 'idle';
  earning.value = [];
  earningState.value = 'idle';
  hasInvoice.value = true;
  refund.value = null;
}
function openIfAsked() {
  if (props.autoOpen && !expanded.value) toggle();
}
watch(() => [props.technicianId, props.orderId, props.accessToken, props.lines], reset, { flush: 'sync' });
watch(() => [props.technicianId, props.orderId, props.accessToken, props.lines, props.autoOpen], openIfAsked);
onMounted(openIfAsked);
onBeforeUnmount(reset);
</script>

<template>
  <div data-testid="tx-order-group">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs font-bold text-ink-900 sm:text-sm">
          Đơn
          <RouterLink
            :to="`/console/orders/${encodeURIComponent(orderId)}`"
            class="inline-flex min-h-9 items-center rounded-sm font-num text-brand-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            data-testid="tx-order-link"
          >{{ orderCode ?? 'xem chi tiết' }}</RouterLink>
        </p>
        <p class="text-[11px] text-ink-500">
          <span class="font-num">{{ shownLines.length }}</span> bút toán{{ allLines ? '' : ' trong trang này' }}<template v-if="newestAt"> · mới nhất <span class="font-num">{{ formatDateTimeVN(newestAt) }}</span></template>
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <div class="text-right" data-testid="tx-order-total">
          <p class="font-num text-xs font-bold sm:text-sm" :class="total === null ? 'text-ink-500' : total < 0 ? 'text-rose-600' : 'text-emerald-600'">{{ totalText }}</p>
          <p class="text-[11px] text-ink-500">{{ allLines ? 'cả đơn' : 'trong trang này' }}</p>
        </div>
        <button
          type="button"
          class="inline-flex h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-semibold text-ink-600 sm:px-2 hover:bg-ink-100 hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
          :aria-expanded="expanded"
          :aria-controls="panelId"
          :aria-label="`${expanded ? 'Thu gọn' : 'Xem chi tiết'} đơn ${orderCode ?? ''}`.trim()"
          data-testid="tx-order-toggle"
          @click="toggle"
        >
          <span class="max-sm:hidden" aria-hidden="true">{{ expanded ? 'Thu gọn' : 'Chi tiết' }}</span>
          <ChevronDown :size="18" class="transition-transform" :class="expanded && 'rotate-180'" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="expanded" :id="panelId" class="mt-2 space-y-3 rounded-xl border border-ink-100 bg-white p-3" data-testid="tx-order-panel">
      <section aria-label="Thu nhập theo hoá đơn">
        <p v-if="earningState === 'loading'" class="text-xs text-ink-500" role="status">Đang tải chi tiết hoá đơn…</p>
        <p v-else-if="earningState === 'error'" class="text-xs text-ink-700" role="alert" data-testid="tx-order-earning-error">
          Chưa tải được chi tiết hoá đơn.
          <button type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline" @click="read">Thử lại</button>
        </p>
        <template v-else>
          <dl class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
            <div v-for="item in earning" :key="item.key" class="min-w-0" :data-testid="`tx-order-${item.key}`">
              <dt class="leading-snug text-ink-500">{{ item.label }}</dt>
              <dd class="mt-0.5 font-num font-semibold text-ink-900">{{ item.value === null ? '—' : formatCurrencyVND(item.value) }}</dd>
            </div>
          </dl>
          <p class="mt-1.5 text-[11px] text-ink-500">{{ hasInvoice ? 'Tính theo hoá đơn, không cộng vào biến động ví.' : 'Đơn chưa có hoá đơn.' }}</p>
          <p v-if="refund" class="mt-2 text-xs text-ink-700" data-testid="tx-order-refund">
            Đã hoàn vào ví khách: <strong class="font-num font-semibold text-ink-900">{{ refund.amount === null ? 'Chưa có dữ liệu' : formatCurrencyVND(refund.amount) }}</strong>
            <span class="text-ink-500"> (<span class="font-num">{{ refund.count }}</span> lần, chưa trừ vào “Thực nhận”)</span>
          </p>
        </template>
      </section>

      <section class="border-t border-ink-100 pt-2" aria-label="Bút toán ví của đơn">
        <p v-if="linesState === 'loading'" class="text-xs text-ink-500" role="status">Đang tải đủ bút toán của đơn…</p>
        <p v-else-if="linesState === 'error'" class="text-xs text-ink-700" role="alert" data-testid="tx-order-lines-error">
          Chưa đọc đủ bút toán của đơn, đang hiện các dòng trong trang này.
          <button type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline" @click="read">Thử lại</button>
        </p>
        <p v-else-if="filtered" class="text-[11px] text-ink-500">Gồm cả bút toán của đơn nằm ngoài bộ lọc.</p>
        <div class="divide-y divide-ink-100/80">
          <WalletTxLine v-for="line in shownLines" :key="line.id" :tx="line" class="py-3" />
        </div>
      </section>
    </div>
  </div>
</template>
