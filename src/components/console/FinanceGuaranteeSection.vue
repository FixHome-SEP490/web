<script setup lang="ts">
// The customer's guarantee in the finance trace: independent of the invoice, which a cancelled order does not have.
import { computed } from 'vue';
import FhMoney from '../FhMoney.vue';
import type { FinanceTraceGuarantee, FinanceTraceGuaranteeEntry } from '../../api/sm-finance-trace.api';
import { guaranteeReason } from '../../utils/guarantee';
import { vnDateTimeString } from '../../utils/vn-time';

const props = defineProps<{ guarantee: FinanceTraceGuarantee; canReadSupport: boolean }>();
const STATUS: Record<string, string> = {
  HELD: 'Đang giữ, chưa thu', REVIEW_PENDING: 'Chờ quản lý kết luận, chưa thu', APPLIED: 'Đã trừ vào hóa đơn', RELEASED: 'Đã trả về ví khách', RETAINED: 'Đã giữ lại theo kết luận',
};
const ENTRY: Record<FinanceTraceGuaranteeEntry['kind'], string> = {
  HOLD: 'Giữ từ ví khách', RELEASE: 'Trả về ví khách', APPLY: 'Trừ vào hóa đơn', COMPENSATION: 'Cộng vào ví kỹ thuật viên',
};
/** A cash order: the part of the invoice the guarantee paid is credited to the technician, who collected less cash. */
const entryText = (entry: FinanceTraceGuaranteeEntry) => (entry.kind === 'APPLY' && entry.side === 'TECHNICIAN'
  ? 'Cộng vào ví kỹ thuật viên (phần hóa đơn khách trả bằng đảm bảo)' : ENTRY[entry.kind]);
const share = computed(() => (props.guarantee.technicianShareBps === null ? null
  : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(props.guarantee.technicianShareBps / 100)}%`));
const amounts = computed(() => {
  const g = props.guarantee;
  return [
    { label: 'Số tiền giữ lúc đặt lịch', amount: g.amountVnd },
    { label: 'Đã trả về ví khách', amount: g.releasedVnd },
    // A shared one: the visit's total first, then what this order's invoice got, so nobody adds the devices up.
    ...(g.scope === 'VISIT_GROUP' ? [
      { label: 'Đã trừ vào hóa đơn (cả lượt)', amount: g.appliedVnd },
      { label: 'Trừ vào hóa đơn của đơn này', amount: g.appliedToOrderVnd },
    ] : [{ label: 'Đã trừ vào hóa đơn', amount: g.appliedVnd }]),
    { label: 'Giữ lại theo kết luận', amount: g.retainedVnd },
    { label: `Phần kỹ thuật viên${share.value ? ` (${share.value})` : ''}`, amount: g.technicianShareVnd },
    { label: 'Phần FixHome', amount: g.platformShareVnd },
  ];
});
const at = (value: string | null) => (value ? vnDateTimeString(value) : 'Chưa có dữ liệu');
const open = computed(() => props.guarantee.status === 'HELD' || props.guarantee.status === 'REVIEW_PENDING');
</script>

<template>
  <section class="space-y-3" aria-labelledby="finance-guarantee-title" data-testid="finance-guarantee">
    <h4 id="finance-guarantee-title" class="font-semibold text-ink-900">Khoản đảm bảo</h4>
    <div class="space-y-1 text-sm">
      <p class="font-medium text-ink-900">{{ STATUS[guarantee.status ?? ''] ?? 'Đang xác minh kết quả' }}<template v-if="guarantee.scope === 'VISIT_GROUP'"> · Dùng chung cho cả lịch nhiều thiết bị, không tính riêng từng thiết bị</template></p>
      <p class="text-ink-600">Giữ lúc {{ at(guarantee.heldAt) }}<template v-if="!open"> · Kết quả lúc {{ at(guarantee.settledAt) }}</template></p>
      <p v-if="guaranteeReason(guarantee)" class="text-ink-700 [overflow-wrap:anywhere]">Lý do: {{ guaranteeReason(guarantee) }}</p>
      <router-link v-if="guarantee.supportCaseId && canReadSupport" :to="`/console/support/${encodeURIComponent(guarantee.supportCaseId)}`" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline">Mở hồ sơ hỗ trợ</router-link>
    </div>
    <dl class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div v-for="row in amounts" :key="row.label" class="rounded-xl border border-ink-100 bg-ink-25/60 p-3">
        <dt class="text-xs text-ink-600">{{ row.label }}</dt>
        <dd class="mt-1 text-sm font-semibold text-ink-900"><FhMoney v-if="row.amount !== null" :amount="row.amount" /><span v-else>Chưa có dữ liệu</span></dd>
      </div>
    </dl>
    <ul v-if="guarantee.ledger.length" class="space-y-2">
      <li v-for="entry in guarantee.ledger" :key="entry.id" class="flex flex-wrap justify-between gap-2 rounded-xl border border-ink-100 p-3 text-sm">
        <span>{{ entryText(entry) }}</span>
        <span class="font-num"><FhMoney v-if="entry.amountVnd !== null" :amount="entry.amountVnd" /><span v-else>Chưa có dữ liệu</span> · {{ at(entry.createdAt) }}</span>
      </li>
    </ul>
    <p v-else class="text-sm text-ink-500">Chưa đọc được giao dịch ví của khoản đảm bảo.</p>
  </section>
</template>
