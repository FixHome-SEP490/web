<script setup lang="ts">
// SM-07: what a technician who stopped cooperating still has to finish, item by item. Counts and rows come from one
// server read, so they always agree. A failed read says so and is never shown as "nothing left"; "Đã thanh lý" is only
// ever the server's own confirmation.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhPagination from '../FhPagination.vue';
import FhSkeleton from '../FhSkeleton.vue';
import {
  technicianCooperationSelfApi as api,
  type ObligationItem,
  type ObligationKind,
  type ObligationPage,
} from '../../api/technician-cooperation.api';
import { contactSupportPath } from '../../utils/my-support-case';
import { timelineStatusLabel } from '../../utils/order-timeline';
import { OBLIGATIONS_ANCHOR } from '../../utils/technician-wallet-state';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';
import { claimStatusMeta, coverageStatusLabels, technicianClaimDisplayMeta } from '../../utils/warranty-claim';

const PAGE_SIZE = 10;
const kind = ref<ObligationKind | null>(null);
const page = ref(1);
const result = ref<ObligationPage | null>(null);
const state = ref<'loading' | 'ready' | 'error'>('loading');
let controller: AbortController | null = null;

async function load() {
  controller?.abort();
  const current = new AbortController();
  controller = current;
  state.value = 'loading';
  try {
    const value = await api.obligations({ kind: kind.value, page: page.value, limit: PAGE_SIZE }, { signal: current.signal });
    if (controller !== current) return;
    // Work finished meanwhile: the last page may be gone.
    const last = Math.max(1, Math.ceil(value.total / PAGE_SIZE));
    if (page.value > last) { page.value = last; return; }
    result.value = value;
    state.value = 'ready';
  } catch {
    if (controller !== current) return;
    // Old rows and counts would read as the present: they go.
    result.value = null;
    state.value = 'error';
  }
}
watch([kind, page], () => { void load(); });
onMounted(async () => {
  await load();
  // The card fills in after the route opened, so the browser could not scroll to it.
  if (window.location.hash === `#${OBLIGATIONS_ANCHOR}`) document.getElementById(OBLIGATIONS_ANCHOR)?.scrollIntoView?.({ block: 'start' });
});
onBeforeUnmount(() => { controller?.abort(); controller = null; });

function choose(next: ObligationKind | null) {
  if (kind.value === next) return;
  page.value = 1;
  kind.value = next;
}

const counts = computed(() => result.value?.counts ?? null);
const total = computed(() => (counts.value ? counts.value.activeOrders + counts.value.activeWarranties + counts.value.openClaims : 0));
const groups = computed(() => (counts.value ? [
  { kind: null, label: 'Tất cả', count: total.value },
  { kind: 'ORDER' as const, label: 'Đơn đang làm', count: counts.value.activeOrders },
  { kind: 'CLAIM' as const, label: 'Yêu cầu bảo hành', count: counts.value.openClaims },
  { kind: 'WARRANTY' as const, label: 'Bảo hành còn hạn', count: counts.value.activeWarranties },
] : []));

const KIND_LABELS: Record<ObligationKind, string> = { ORDER: 'Đơn đang làm', CLAIM: 'Yêu cầu bảo hành', WARRANTY: 'Bảo hành' };
const statusOf = (item: ObligationItem): string => {
  if (item.kind === 'ORDER') return timelineStatusLabel(item.status);
  if (item.kind === 'WARRANTY') return coverageStatusLabels[item.status] ?? 'Chưa rõ trạng thái';
  return (item.readOnly ? claimStatusMeta(item.status) : technicianClaimDisplayMeta({ status: item.status })).label;
};
const dueOf = (item: ObligationItem): string => {
  if (item.kind === 'WARRANTY') return item.dueAt ? `Bảo hành đến ${vnDateString(item.dueAt)}` : 'Chưa rõ hạn bảo hành';
  if (item.dueAt) return `Lịch hẹn ${vnDateTimeString(item.dueAt)}`;
  return item.readOnly ? '' : 'Chưa có lịch hẹn';
};
const linkOf = (item: ObligationItem): string | null => {
  if (!item.canOpen) return null;
  if (item.kind === 'CLAIM') return item.claimId ? `/tech/warranty/${item.claimId}` : null;
  return `/tech/jobs/${item.orderId}`;
};
const linkText = (item: ObligationItem) => (item.kind === 'CLAIM' ? 'Xem yêu cầu' : 'Xem đơn');
const codeOf = (item: ObligationItem) => (item.orderCode ? `#${item.orderCode}` : 'đơn chưa rõ mã');

defineExpose({ load });
</script>

<template>
  <div class="space-y-3" data-testid="obligations" :aria-busy="state === 'loading'">
    <p v-if="state === 'loading' && !result" class="sr-only" role="status">Đang tải nghĩa vụ còn lại</p>
    <FhSkeleton v-if="state === 'loading' && !result" height="56px" :count="3" />

    <div
      v-else-if="state === 'error'"
      role="alert"
      class="flex flex-wrap items-center gap-3 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700"
      data-testid="obligations-error"
    >
      <span class="min-w-0 flex-1">Chưa tải được nghĩa vụ. Vui lòng thử lại.</span>
      <FhButton size="sm" variant="secondary" data-testid="obligations-retry" @click="load()">Thử lại</FhButton>
    </div>

    <template v-else-if="result && counts">
      <p v-if="result.clearedAt" class="rounded-xl border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800" role="status" data-testid="obligations-cleared">
        <strong class="font-semibold">Đã thanh lý</strong> lúc <span class="font-num">{{ vnDateTimeString(result.clearedAt) }}</span>.
      </p>
      <p v-else-if="total === 0" class="text-sm text-ink-700" role="status" data-testid="obligations-waiting">
        Không còn đơn, bảo hành hay yêu cầu bảo hành nào. FixHome sẽ xác nhận thanh lý tại đây.
      </p>

      <template v-if="total > 0">
        <div class="flex flex-wrap gap-2" role="group" aria-label="Lọc nghĩa vụ">
          <button
            v-for="group in groups"
            :key="group.label"
            type="button"
            class="inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            :class="kind === group.kind ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
            :aria-pressed="kind === group.kind"
            :data-testid="`obligations-group-${group.kind ?? 'ALL'}`"
            @click="choose(group.kind)"
          >
            {{ group.label }} <span class="font-num">{{ group.count }}</span>
          </button>
        </div>

        <p v-if="!result.items.length" class="text-sm text-ink-600">Không có mục nào trong nhóm này.</p>
        <ul v-else class="divide-y divide-ink-100 rounded-xl border border-ink-200" :class="{ 'opacity-60': state === 'loading' }">
          <li v-for="item in result.items" :key="`${item.kind}-${item.claimId ?? item.orderId}`" class="space-y-1 px-4 py-3 text-sm" data-testid="obligation-item">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p class="min-w-0 font-semibold text-ink-900 [overflow-wrap:anywhere]">{{ KIND_LABELS[item.kind] }} <span class="font-num">{{ codeOf(item) }}</span></p>
              <span class="text-ink-700">{{ statusOf(item) }}</span>
            </div>
            <p v-if="dueOf(item)" class="text-ink-600">{{ dueOf(item) }}</p>
            <ul v-if="item.coverages.length > 1" class="list-disc space-y-0.5 pl-5 text-ink-600">
              <li v-for="cover in item.coverages" :key="cover.id" class="[overflow-wrap:anywhere]">
                {{ cover.label }}: {{ coverageStatusLabels[cover.status] ?? 'chưa rõ trạng thái' }}{{ cover.expiresAt ? `, đến ${vnDateString(cover.expiresAt)}` : '' }}
              </li>
            </ul>
            <p v-if="item.blockedReason" class="text-ink-600" data-testid="obligation-reason">{{ item.blockedReason }}</p>
            <router-link v-if="linkOf(item)" :to="linkOf(item)!" class="inline-flex min-h-10 items-center font-semibold text-brand-700 hover:underline"
              :aria-label="`${linkText(item)} ${codeOf(item)}`" data-testid="obligation-open">{{ linkText(item) }}</router-link>
            <router-link v-else :to="contactSupportPath('technician')" class="inline-flex min-h-10 items-center font-semibold text-brand-700 hover:underline"
              data-testid="obligation-support">Liên hệ hỗ trợ</router-link>
          </li>
        </ul>
        <FhPagination v-model:page="page" :page-size="PAGE_SIZE" :total="result.total" :disabled="state === 'loading'" />
      </template>
      <p v-if="counts.observedAt" class="text-xs text-ink-500">Cập nhật lúc <span class="font-num">{{ vnDateTimeString(counts.observedAt) }}</span></p>
    </template>
  </div>
</template>
