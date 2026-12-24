<script setup lang="ts">
// D3 approver queue, Admin only (PO 24/12/2026) (GET /support/refund-proposals, oldest first, 20 a page). Each row opens the case at its refund
// block (#case-refund); nothing is decided from the list.
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ConsoleLoadError from './ConsoleLoadError.vue';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleTable, { type ConsoleColumn } from './ConsoleTable.vue';
import { refundProposalsApi, type RefundProposal } from '../../api/refund-proposals.api';
import { useQueryPage } from '../../composables/useQueryState';
import { formatCurrencyVND } from '../../utils/formatters';
import { userFacingError } from '../../utils/user-facing-error';
import { refundLiablePartyLabel, refundTimeLeft, supportCaseRef } from '../../pages/console/support-cases.utils';

const emit = defineEmits<{ total: [total: number | null] }>();
const router = useRouter();
const PAGE_SIZE = 20;
const page = useQueryPage('rpage');
const rows = ref<RefundProposal[]>([]);
const total = ref<number | null>(null);
const loading = ref(true);
const error = ref('');
const now = ref(Date.now());
let request = 0;

const columns: ConsoleColumn[] = [
  { key: 'case', label: 'Hồ sơ' },
  { key: 'amount', label: 'Số tiền', hideBelow: 'sm' },
  { key: 'liable', label: 'Bên chịu', hideBelow: 'md' },
  { key: 'proposer', label: 'Người đề xuất', hideBelow: 'lg' },
  { key: 'expires', label: 'Hết hạn', hideBelow: 'md' },
];
const totalPages = computed(() => (total.value === null ? page.value : Math.max(1, Math.ceil(total.value / PAGE_SIZE))));
// BE 4f747c7: the proposer's display name when the server sends it; otherwise the role.
const proposer = (row: RefundProposal) => row.proposedByName ?? (row.proposedBy ? 'Quản lý dịch vụ' : 'Chưa rõ');
const amount = (row: RefundProposal) => (row.amountVnd === null ? '—' : formatCurrencyVND(row.amountVnd));
/** A voucher invoice can give the customer 0 ₫ back: the gross refund is then the figure that matters. */
const gross = (row: RefundProposal) => (row.grossRefundVnd === null ? '' : `Tổng hoàn trước voucher ${formatCurrencyVND(row.grossRefundVnd)}`);
const casePath = (row: RefundProposal) => `/console/support/${encodeURIComponent(row.caseId)}#case-refund`;

async function load() {
  const id = ++request;
  loading.value = true;
  error.value = '';
  try {
    const result = await refundProposalsApi.queue({ page: page.value, limit: PAGE_SIZE });
    if (id !== request) return;
    rows.value = result.items;
    total.value = result.total;
    now.value = Date.now();
    if (result.total !== null && !result.items.length && page.value > 1 && page.value > Math.ceil(result.total / PAGE_SIZE)) {
      page.value = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
    }
  } catch (failure) {
    if (id !== request) return;
    rows.value = [];
    total.value = null;
    error.value = userFacingError(failure, 'Chưa tải được danh sách đề xuất chờ duyệt.');
  } finally {
    if (id === request) loading.value = false;
  }
}

function open(row: RefundProposal) {
  void router.push(casePath(row));
}

onMounted(load);
watch(page, () => void load());
watch([total, error], () => emit('total', error.value ? null : total.value), { immediate: true });
defineExpose({ load });
</script>

<template>
  <div class="space-y-4" data-testid="refund-approval-queue">
    <ConsoleLoadError v-if="error" :message="error" @retry="load()" />
    <ConsoleTable
      v-else
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :row-test-id="() => 'refund-queue-row'"
      :row-class="() => 'cursor-pointer'"
      empty-text="Không có đề xuất nào chờ duyệt."
      @row-click="open"
    >
      <template #cell-case="{ row }">
        <router-link :to="casePath(row)" class="inline-flex min-h-11 items-center font-num font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
          :aria-label="`Mở hồ sơ ${supportCaseRef(row.caseId)} để duyệt hoàn tiền`" @click.stop>{{ supportCaseRef(row.caseId) }}</router-link>
        <!-- Below the wider columns the row keeps every fact, stacked. -->
        <span class="mt-1 block font-num text-sm text-ink-900 sm:hidden">{{ amount(row) }}</span>
        <span v-if="gross(row)" class="mt-0.5 block font-num text-xs text-ink-600 sm:hidden">{{ gross(row) }}</span>
        <span class="mt-0.5 block text-xs text-ink-600 md:hidden">Bên chịu: {{ refundLiablePartyLabel(row.liableParty) }} · {{ refundTimeLeft(row.expiresAt, now) }}</span>
        <span class="mt-0.5 block text-xs text-ink-600 lg:hidden">Người đề xuất: {{ proposer(row) }}</span>
      </template>
      <template #cell-amount="{ row }"><span class="whitespace-nowrap font-num text-ink-900">{{ amount(row) }}</span><span v-if="gross(row)" class="mt-0.5 block font-num text-xs text-ink-600">{{ gross(row) }}</span></template>
      <template #cell-liable="{ row }">{{ refundLiablePartyLabel(row.liableParty) }}</template>
      <template #cell-proposer="{ row }">{{ proposer(row) }}</template>
      <template #cell-expires="{ row }"><span class="whitespace-nowrap font-num">{{ refundTimeLeft(row.expiresAt, now) }}</span></template>
    </ConsoleTable>
    <ConsolePagination v-if="!error && total !== null" v-model:page="page" :total-pages="totalPages" :disabled="loading" />
  </div>
</template>
