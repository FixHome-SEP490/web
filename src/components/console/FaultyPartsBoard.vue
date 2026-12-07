<script setup lang="ts">
/**
 * Linh kiện hỏng bảo hành (FixHome Console, Quản lý dịch vụ)
 * List of warranty requests whose faulty part must come back; a row opens the detail page where the
 * manager counts units in, sends them to the manufacturer and records its verdict.
 */
import { computed, onMounted, ref, toRef } from 'vue';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { AlertTriangle, ChevronRight, Clock, Package, Search, ShieldAlert, Truck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import ConsoleStatCard, { type ConsoleStatTone } from './ConsoleStatCard.vue';
import { consoleField, consoleSearchField, CONSOLE_LOAD_ERROR } from './console-ui';
import { partRequestsApi, type PartRequest } from '../../api/part-requests.api';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import {
  faultyBucketLabels, faultyBucketOf, faultyBucketTone, faultyDueText, faultyProgress, isFaultyOverdue, type FaultyListBucket,
} from '../../utils/warranty-claim';

const PAGE_SIZE = 50;

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });
const router = useRouter();
const isActive = toRef(props, 'active');

const rows = ref<PartRequest[]>([]);
const page = ref(1);
const hasMore = ref(false);
const hasLoaded = ref(false);
const loading = ref(true);
const refreshing = ref(false);
const loadingMore = ref(false);
const error = ref('');

const filter = ref<FaultyListBucket | null>(null);
const search = ref('');

const code = (r: PartRequest) => `PR-${r.id.substring(0, 8).toUpperCase()}`;

const load = async (more = false) => {
  if (more) loadingMore.value = true;
  else if (!hasLoaded.value) loading.value = true;
  else refreshing.value = true;
  try {
    const nextPage = more ? page.value + 1 : 1;
    const result = await partRequestsApi.getAll({ requestType: 'warranty', pageSize: PAGE_SIZE, page: nextPage });
    // Only requests whose replacement reached the technician have a faulty part to bring back.
    const open = result.data.filter((r) => ['received', 'completed'].includes(r.status.toLowerCase()) && r.items.some((i) => i.faultyStatus));
    rows.value = more ? [...rows.value, ...open] : open;
    page.value = nextPage;
    hasMore.value = nextPage * PAGE_SIZE < result.total;
    hasLoaded.value = true;
    error.value = '';
  } catch {
    if (!hasLoaded.value) error.value = CONSOLE_LOAD_ERROR;
    else toast.error('Chưa làm mới được danh sách linh kiện hỏng.');
  } finally {
    loading.value = false;
    refreshing.value = false;
    loadingMore.value = false;
  }
};

const tiles = computed(() => {
  const count = (bucket: FaultyListBucket) => rows.value.filter((r) => faultyBucketOf(r) === bucket).length;
  return [
    { key: 'waiting' as const, label: 'Chờ xác nhận nhận', value: count('waiting'), tone: 'neutral' as ConsoleStatTone, icon: Clock },
    { key: 'partial' as const, label: 'Nhận thiếu', value: count('partial'), tone: 'warning' as ConsoleStatTone, icon: AlertTriangle },
    { key: 'to_ship' as const, label: 'Chờ gửi hãng', value: count('to_ship'), tone: 'warning' as ConsoleStatTone, icon: Package },
    { key: 'at_manufacturer' as const, label: 'Đang ở hãng', value: count('at_manufacturer'), tone: 'info' as ConsoleStatTone, icon: Truck },
    { key: 'overdue' as const, label: 'Quá hạn nộp', value: count('overdue'), tone: 'danger' as ConsoleStatTone, icon: ShieldAlert },
  ];
});

const selectFilter = computed<string>({
  get: () => filter.value ?? 'ALL',
  set: (val) => {
    filter.value = val === 'ALL' ? null : (val as FaultyListBucket);
  },
});

const visibleRows = computed(() => {
  const q = search.value.trim().replace(/^PR-/i, '').toLowerCase();
  return rows.value.filter((r) => {
    if (filter.value && faultyBucketOf(r) !== filter.value) return false;
    if (!q) return true;
    return r.id.toLowerCase().includes(q) || r.items.some((i) => i.partNameSnapshot.toLowerCase().includes(q));
  });
});

const toggleTile = (key: FaultyListBucket) => { filter.value = filter.value === key ? null : key; };
const open = (r: PartRequest) => void router.push(`/console/part-returns/warranty/${r.id}`);

usePartReturnsRefresh(() => load(), { active: isActive });
onMounted(() => void load());
</script>

<template>
  <section class="space-y-5" data-testid="faulty-parts-board" aria-label="Linh kiện hỏng bảo hành">
    <div class="animate-slide-up-delay-1 grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-5" aria-label="Thống kê linh kiện hỏng bảo hành">
      <ConsoleStatCard
        v-for="tile in tiles"
        :key="tile.key"
        compact
        interactive
        :active="filter === tile.key"
        :loading="loading && !hasLoaded"
        :label="tile.label"
        :value="tile.value"
        :icon="tile.icon"
        :tone="tile.tone"
        @click="toggleTile(tile.key)"
      />
    </div>

    <div class="animate-slide-up-delay-2 flex flex-wrap items-center gap-3 rounded-xl border border-ink-200/90 bg-white p-3.5 shadow-(--shadow-e1)">
      <div class="relative min-w-[220px] flex-1">
        <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
        <input v-model="search" type="search" :class="consoleSearchField" placeholder="Tìm mã PR hoặc tên linh kiện" aria-label="Tìm linh kiện hỏng" />
      </div>
      <select v-model="selectFilter" :class="[consoleField, 'min-w-[180px]']" aria-label="Lọc trạng thái linh kiện hỏng">
        <option value="ALL">Tất cả trạng thái</option>
        <option value="waiting">Chờ xác nhận nhận</option>
        <option value="partial">Nhận thiếu</option>
        <option value="to_ship">Chờ gửi hãng</option>
        <option value="at_manufacturer">Đang ở hãng</option>
        <option value="overdue">Quá hạn nộp</option>
      </select>
      <FhButton variant="secondary" size="sm" :loading="refreshing" :disabled="loading" @click="load(false)">
        Làm mới
      </FhButton>
    </div>

    <div v-if="loading && !hasLoaded" class="animate-slide-up-delay-3 space-y-3"><FhSkeleton height="76px" :count="3" /></div>
    <p v-else-if="error" role="alert" class="animate-slide-up-delay-3 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">{{ error }}</p>
    <div v-else-if="!visibleRows.length" class="animate-slide-up-delay-3 rounded-xl border border-dashed border-ink-200 bg-white px-5 py-10 text-center text-sm text-ink-500">
      {{ filter || search ? 'Không có yêu cầu nào khớp bộ lọc.' : 'Chưa có linh kiện hỏng nào cần xử lý.' }}
    </div>

    <ul
      v-else
      class="animate-slide-up-delay-3 divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-200/90 bg-white shadow-(--shadow-e1) transition-opacity duration-150"
      :class="{ 'opacity-65 pointer-events-none': refreshing }"
    >
      <li v-for="r in visibleRows" :key="r.id">
        <button
          type="button"
          class="flex w-full min-h-[72px] items-center gap-3 px-4 py-3 text-left transition-colors duration-150 cursor-pointer hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
          :aria-label="`Mở chi tiết ${code(r)}`"
          @click="open(r)"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-x-3 text-xs text-ink-500">
              <span class="font-num font-semibold text-ink-700">{{ code(r) }}</span>
              <span :class="isFaultyOverdue(r) ? 'font-medium text-danger-700' : ''">{{ faultyDueText(r) }}</span>
            </div>
            <div class="break-words text-sm font-semibold text-ink-900">{{ r.items.map((i) => `${i.partNameSnapshot} × ${i.quantity}`).join(', ') }}</div>
            <div class="flex items-center gap-2" :aria-label="`Đã nhận ${faultyProgress(r).got}/${faultyProgress(r).total} đơn vị`">
              <div class="h-1.5 w-24 overflow-hidden rounded-full bg-ink-100"><div class="h-full rounded-full bg-brand-600" :style="{ width: `${faultyProgress(r).pct}%` }"></div></div>
              <span class="font-num text-xs text-ink-600">{{ faultyProgress(r).got }}/{{ faultyProgress(r).total }}</span>
            </div>
          </div>
          <span class="inline-flex shrink-0 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium" :class="faultyBucketTone(r)">{{ faultyBucketLabels[faultyBucketOf(r)] }}</span>
          <ChevronRight :size="16" class="shrink-0 text-ink-400" aria-hidden="true" />
        </button>
      </li>
      <li v-if="hasMore" class="px-4 py-3 text-center">
        <FhButton variant="ghost" size="sm" :loading="loadingMore" @click="load(true)">Xem thêm</FhButton>
      </li>
    </ul>
  </section>
</template>
