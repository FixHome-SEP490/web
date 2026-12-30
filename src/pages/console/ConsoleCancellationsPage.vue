<script setup lang="ts">
import { computed, ref } from 'vue';
import { ClipboardX, Headset, ShieldCheck, UserRound, Wrench, Zap } from 'lucide-vue-next';
import { FhStatusPill, FhButton } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import ConsoleCountCards from '../../components/console/ConsoleCountCards.vue';
import { cancelReasonLabel, orderStatusLabel, roleLabel } from '../../components/console/console-labels';
import { ordersApi, type CancellationListFilter, type CancellationPage, type CancellationRecord } from '../../api/orders.api';
import { technicianAtCancelView, type CancelActorKey, type TechnicianAtCancelView } from '../../utils/cancellation-history';
import { useAuthStore } from '../../stores/auth';
import { usePagedList } from '../../composables/usePagedList';
import { useQueryChoice } from '../../composables/useQueryState';
import { useCacheUpdates } from '../../composables/useCachedQuery';
import { affectedBy, queryKeys } from '../../lib/query-keys';

interface CancellationRow extends CancellationRecord {
  orderCode: string;
  actorName: string;
  technician: TechnicianAtCancelView;
}

type CancellationTab = 'all' | CancelActorKey | 'boost';

const columns: ConsoleColumn[] = [
  { key: 'orderCode', label: 'Mã đơn' },
  { key: 'actor', label: 'Người huỷ' },
  { key: 'technician', label: 'Thợ lúc huỷ' },
  // 30/12/2026: from 2xl only, so the points column stays in view at 1366-1440.
  { key: 'state', label: 'Lúc huỷ', hideBelow: '2xl' },
  { key: 'reason', label: 'Lý do', hideBelow: 'lg' },
  { key: 'remedy', label: 'Điểm uy tín' },
  { key: 'actions', label: '', align: 'right' },
];

const PAGE_SIZE = 20;
const auth = useAuthStore();
const canDecideCompensation = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('compensation:decide'));
const boostError = ref('');
const busyId = ref('');
const cache = useCacheUpdates();
const tab = useQueryChoice<CancellationTab>('view', ['all', 'customer', 'technician', 'service_manager', 'admin', 'boost'], 'all');
const filter = computed<CancellationListFilter>(() => {
  if (tab.value === 'boost') return { boostPending: true };
  if (tab.value === 'all') return {};
  return { actor: tab.value };
});

// The list carries the order code and who cancelled: Service Managers may
// not read user records, and one request per row was slow besides.
const {
  page,
  items,
  total,
  loading,
  result,
  error: loadError,
  load: loadCancellations,
  changingPage,
  prefetch,
} = usePagedList<CancellationRecord, CancellationPage>({
  key: () => [...queryKeys.orders.cancellations, filter.value],
  pageSize: PAGE_SIZE,
  fetch: (p, size) => ordersApi.getCancellationsPage(p, size, filter.value),
});
const rows = computed<CancellationRow[]>(() =>
  items.value.map((c) => ({
    ...c,
    orderCode: c.orderCode ?? '—',
    actorName: c.actorName ?? 'Không rõ',
    technician: technicianAtCancelView(c.technicianAtCancel),
  })),
);

/** L02: whole-list counts from the server, the same whatever the filter; a card shows "—" rather than a made-up number. */
const counts = computed(() => result.value?.counts ?? null);
const cards = computed(() => {
  const c = counts.value;
  return [
    { key: 'all' as const, label: 'Tất cả', count: c?.all ?? null, icon: ClipboardX, testId: 'cancellation-tab-all' },
    { key: 'customer' as const, label: 'Khách huỷ', count: c?.byActor.customer ?? null, icon: UserRound, testId: 'cancellation-tab-customer' },
    { key: 'technician' as const, label: 'Thợ huỷ', count: c?.byActor.technician ?? null, icon: Wrench, testId: 'cancellation-tab-technician' },
    { key: 'service_manager' as const, label: 'Quản lý huỷ', count: c?.byActor.service_manager ?? null, icon: Headset, testId: 'cancellation-tab-service_manager' },
    { key: 'admin' as const, label: 'Quản trị huỷ', count: c?.byActor.admin ?? null, icon: ShieldCheck, testId: 'cancellation-tab-admin' },
    { key: 'boost' as const, label: 'Chờ xét Boost', count: c?.boostReviewPending ?? null, icon: Zap, testId: 'cancellation-tab-boost' },
  ];
});
const emptyText = computed(() => (tab.value === 'all' ? 'Chưa có đơn nào bị huỷ.' : 'Không có đơn huỷ nào trong mục này.'));

/**
 * Cancelling costs reputation points by itself (PO 09/10/2026); the list only
 * shows what it cost. Nothing is deducted for a staff cancellation, or for a
 * technician who checked in and asked for another technician.
 */
function pointsLabel(row: CancellationRow): string {
  const delta = row.reputationDelta;
  return typeof delta === 'number' && delta < 0 ? `Trừ ${-delta} điểm uy tín` : 'Không trừ điểm';
}

/**
 * BRX-034: Boost chỉ cho lần khách huỷ sau khi thợ đã đến và check-in. Server quyết định
 * (kể cả quản lý huỷ theo yêu cầu của khách, PO 09/12/2026); bản cũ chưa có cờ thì tự xét.
 */
function boostEligible(row: CancellationRow): boolean {
  return row.boostEligible === true;
}

async function handleGrantBoost(row: CancellationRow) {
  if (!canDecideCompensation.value) return;
  busyId.value = row.id;
  boostError.value = '';
  try {
    const updated = await ordersApi.reviewCancellation(row.id, { grantPriorityBoost: true });
    const index = items.value.findIndex((item) => item.id === row.id);
    if (index >= 0) items.value[index] = { ...items.value[index], ...updated };
    cache.markChanged(affectedBy.orderChange);
  } catch {
    boostError.value = 'Chưa cấp được Boost, vui lòng thử lại.';
  } finally {
    busyId.value = '';
  }
}
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Huỷ đơn"
      artwork-src="/images/ui/console-cancellations.png"
      :count="loading || loadError ? null : total"
    />

    <Transition name="fh-fade-slide">
      <p v-if="boostError" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-2.5 text-sm text-danger-800" role="alert">{{ boostError }}</p>
    </Transition>

    <div class="animate-slide-up-delay-1 space-y-5">
      <ConsoleCountCards v-model="tab" :cards="cards" clear-to="all" group-label="Lọc đơn huỷ" :loading="!result && loading" @retry="loadCancellations" />
      <ConsoleLoadError v-if="loadError" @retry="loadCancellations" />
      <ConsoleTable
        v-else
        :columns="columns"
        :rows="rows"
        :loading="loading"
        class="transition-opacity"
        :class="{ 'opacity-60': changingPage }"
        :empty-text="emptyText"
      >
        <template #cell-orderCode="{ row }">
          <RouterLink
            v-if="row.serviceOrderId"
            :to="`/console/orders/${encodeURIComponent(row.serviceOrderId)}`"
            class="whitespace-nowrap font-num font-medium text-brand-700 hover:text-brand-800 hover:underline"
            data-testid="cancellation-order-link"
          >{{ row.orderCode }}</RouterLink>
          <span v-else class="whitespace-nowrap font-num font-medium text-ink-900">{{ row.orderCode }}</span>
        </template>

        <template #cell-actor="{ row }">
          <div class="max-w-44 truncate text-ink-900" :title="row.actorName">{{ row.actorName }}</div>
          <div class="whitespace-nowrap text-xs text-ink-500">{{ roleLabel(row.actor) }}</div>
        </template>

        <template #cell-technician="{ row }">
          <div data-testid="cancellation-technician">
            <div
              class="max-w-44 truncate"
              :title="row.technician.title"
              :class="row.technician.tone === 'warning' ? 'font-medium text-warning-700' : row.technician.tone === 'muted' ? 'text-ink-500' : 'text-ink-900'"
            >{{ row.technician.title }}</div>
            <div v-if="row.technician.detail" class="max-w-44 truncate font-num text-xs text-ink-500">{{ row.technician.detail }}</div>
          </div>
        </template>

        <template #cell-state="{ row }">
          <FhStatusPill :status="row.stateAtCancel" :label="orderStatusLabel(row.stateAtCancel)" />
        </template>

        <template #cell-reason="{ row }">
          <span class="line-clamp-2 block max-w-64 text-ink-700" :title="cancelReasonLabel(row.reason)">{{ cancelReasonLabel(row.reason) }}</span>
        </template>

        <template #cell-remedy="{ row }">
          <span
            class="whitespace-nowrap font-num"
            :class="typeof row.reputationDelta === 'number' && row.reputationDelta < 0 ? 'font-medium text-danger-700' : 'text-ink-500'"
            data-testid="cancellation-points"
          >
            {{ pointsLabel(row) }}
          </span>
        </template>

        <template #cell-actions="{ row }">
          <span v-if="row.reviewedByUserId" class="whitespace-nowrap text-xs font-medium text-ink-500">Đã xử lý</span>
          <FhButton
            v-else-if="canDecideCompensation && boostEligible(row)"
            variant="secondary"
            size="sm"
            :disabled="busyId === row.id"
            @click="handleGrantBoost(row)"
          >
            Cấp Boost
          </FhButton>
          <span v-else class="text-xs text-ink-400" aria-label="Không có thao tác">—</span>
        </template>
      </ConsoleTable>
      <ConsolePagination
        v-if="!loadError"
        v-model:page="page"
        :total="total"
        :page-size="PAGE_SIZE"
        :disabled="loading"
        @prefetch="prefetch"
      />
    </div>
  </div>
</template>
