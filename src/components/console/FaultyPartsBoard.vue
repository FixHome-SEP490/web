<script setup lang="ts">
/**
 * Linh kiện hỏng bảo hành (FixHome Console, Quản lý dịch vụ)
 * List of warranty requests whose faulty part must come back; a row opens the detail page where the
 * manager counts units in, sends them to the manufacturer and records its verdict.
 */
import { computed, onMounted, ref, toRef } from 'vue';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Package, RotateCcw, Search, ShieldAlert, Truck } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleStatCard, { type ConsoleStatTone } from './ConsoleStatCard.vue';
import { consoleField, consoleSearchField, CONSOLE_LOAD_ERROR } from './console-ui';
import { partRequestsApi, type PartRequest } from '../../api/part-requests.api';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import { vnDateTimeString } from '../../utils/vn-time';
import {
  faultyBucketLabels, faultyBucketOf, faultyBucketTone, faultyDueText, faultyMissingUnits, faultyProgress, isFaultyOverdue, type FaultyListBucket,
} from '../../utils/warranty-claim';

const PAGE_SIZE = 10;

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });
const router = useRouter();
const isActive = toRef(props, 'active');

const rows = ref<PartRequest[]>([]);
const page = ref(1);
const total = ref(0);
const hasLoaded = ref(false);
const loading = ref(true);
const refreshing = ref(false);
const error = ref('');

const filter = ref<FaultyListBucket | null>(null);
const search = ref('');

const code = (r: PartRequest) => `PR-${r.id.substring(0, 8).toUpperCase()}`;

const load = async (target = page.value) => {
  if (!hasLoaded.value) loading.value = true;
  else refreshing.value = true;
  try {
    const result = await partRequestsApi.getAll({ requestType: 'warranty', pageSize: PAGE_SIZE, page: target });
    // Only requests whose replacement reached the technician have a faulty part to bring back.
    const open = result.data.filter((r) => ['received', 'completed'].includes(r.status.toLowerCase()) && r.items.some((i) => i.faultyStatus));
    rows.value = open;
    page.value = target;
    total.value = result.total;
    hasLoaded.value = true;
    error.value = '';
  } catch {
    if (!hasLoaded.value) error.value = CONSOLE_LOAD_ERROR;
    else toast.error('Chưa làm mới được danh sách linh kiện hỏng.');
  } finally {
    loading.value = false;
    refreshing.value = false;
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
const clearFilters = () => { filter.value = null; search.value = ''; };
const open = (r: PartRequest) => void router.push(`/console/part-returns/warranty/${r.id}`);

const rowIconMeta = (r: PartRequest) => {
  const bucket = faultyBucketOf(r);
  if (bucket === 'overdue') return { icon: ShieldAlert, box: 'border-danger-200 bg-danger-50 text-danger-600' };
  if (bucket === 'partial' || bucket === 'to_ship') return { icon: AlertTriangle, box: 'border-warning-200 bg-warning-50 text-warning-700' };
  if (bucket === 'at_manufacturer') return { icon: Truck, box: 'border-info-600/30 bg-info-50 text-info-600' };
  if (bucket === 'done') return { icon: CheckCircle2, box: 'border-success-200 bg-success-50 text-success-700' };
  return { icon: Clock, box: 'border-ink-200 bg-ink-50 text-ink-600' };
};

const progressBarClass = (r: PartRequest, pct: number) => {
  if (pct >= 100) return 'bg-success-600';
  if (pct > 0) return 'bg-warning-500';
  if (isFaultyOverdue(r)) return 'bg-danger-500';
  return 'bg-brand-600';
};

usePartReturnsRefresh(() => load(page.value), { active: isActive });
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
      <FhButton v-if="filter || search" variant="ghost" size="sm" @click="clearFilters">
        <RotateCcw :size="14" class="mr-1" aria-hidden="true" /> Đặt lại
      </FhButton>
      <FhButton variant="secondary" size="sm" :loading="refreshing" :disabled="loading" @click="load(page)">
        Làm mới
      </FhButton>
    </div>

    <div
      v-if="error"
      role="alert"
      class="animate-slide-up-delay-3 flex items-center justify-between gap-3 rounded-xl border border-danger-200 bg-danger-50/70 px-4 py-3 text-sm text-danger-800"
    >
      <div class="flex items-center gap-2">
        <AlertTriangle :size="16" class="shrink-0 text-danger-600" aria-hidden="true" />
        <span>{{ error }}</span>
      </div>
      <FhButton variant="secondary" size="sm" @click="load(1)">Thử lại</FhButton>
    </div>

    <div
      v-else
      class="animate-slide-up-delay-3 overflow-hidden rounded-xl border border-ink-200/90 bg-white shadow-(--shadow-e1) transition-opacity duration-150"
      :class="{ 'opacity-65 pointer-events-none': refreshing }"
    >
      <!-- Table-like column header matching other Part Returns tabs -->
      <div
        class="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_165px_150px_88px] items-center gap-4 border-b border-ink-100 bg-ink-50/70 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-ink-600"
        aria-hidden="true"
      >
        <span>Phiếu / Linh kiện</span>
        <span>Hạn nộp &amp; Ghi nhận</span>
        <span>Tiến độ nhận</span>
        <span>Trạng thái</span>
        <span class="text-right">Thao tác</span>
      </div>

      <!-- Loading skeleton matching the 5-column layout -->
      <div v-if="loading && !hasLoaded" class="divide-y divide-ink-100" aria-busy="true">
        <div
          v-for="n in 4"
          :key="`fp-skel-${n}`"
          class="grid grid-cols-1 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_165px_150px_88px] items-center gap-3 md:gap-4 px-4 py-3.5"
        >
          <div class="flex items-center gap-3">
            <FhSkeleton width="36px" height="36px" rounded="md" />
            <div class="space-y-1.5 flex-1">
              <FhSkeleton width="92px" height="14px" />
              <FhSkeleton width="180px" height="14px" />
            </div>
          </div>
          <FhSkeleton width="140px" height="13px" />
          <div class="space-y-1.5">
            <FhSkeleton width="72px" height="13px" />
            <FhSkeleton width="128px" height="8px" rounded="full" />
          </div>
          <FhSkeleton width="108px" height="24px" rounded="full" />
          <FhSkeleton width="64px" height="16px" class="md:ml-auto" />
        </div>
      </div>

      <!-- Empty state -->
      <div v-else-if="!visibleRows.length" class="flex flex-col items-center justify-center gap-2 px-5 py-12 text-center">
        <div class="flex h-11 w-11 items-center justify-center rounded-xl border border-ink-200 bg-ink-50 text-ink-400">
          <Package :size="20" aria-hidden="true" />
        </div>
        <p class="text-sm font-medium text-ink-700">
          {{ filter || search ? 'Không có yêu cầu nào khớp bộ lọc.' : 'Chưa có linh kiện hỏng nào cần xử lý.' }}
        </p>
        <FhButton v-if="filter || search" variant="secondary" size="sm" class="mt-1" @click="clearFilters">
          Xem tất cả phiếu ({{ rows.length }})
        </FhButton>
      </div>

      <!-- Data rows (kept as ul > li > button to preserve keyboard & list test semantics) -->
      <ul v-else class="divide-y divide-ink-100">
        <li v-for="r in visibleRows" :key="r.id">
          <button
            type="button"
            class="group grid w-full grid-cols-1 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_165px_150px_88px] items-center gap-3 md:gap-4 px-4 py-3.5 text-left transition-colors duration-150 cursor-pointer hover:bg-brand-50/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
            :aria-label="`Mở chi tiết ${code(r)}`"
            @click="open(r)"
          >
            <!-- Col 1: Code + Icon + Parts -->
            <div class="flex min-w-0 items-start gap-3">
              <div
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                :class="rowIconMeta(r).box"
              >
                <component :is="rowIconMeta(r).icon" :size="17" aria-hidden="true" />
              </div>
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5 text-xs">
                  <span class="font-num font-semibold text-brand-700">{{ code(r) }}</span>
                  <span
                    v-if="r.items.length > 1"
                    class="rounded bg-ink-100 px-1.5 py-0.5 font-num text-[11px] font-medium text-ink-600"
                  >
                    {{ r.items.length }} loại
                  </span>
                  <span
                    v-if="r.faultyReturnedAt"
                    class="rounded bg-info-50 px-1.5 py-0.5 text-[11px] font-medium text-info-600"
                  >
                    Thợ đã báo nộp
                  </span>
                </div>
                <div class="break-words text-sm font-semibold text-ink-900">
                  {{ r.items.map((i) => `${i.partNameSnapshot} × ${i.quantity}`).join(', ') }}
                </div>
              </div>
            </div>

            <!-- Col 2: Deadline & wallet status -->
            <div class="min-w-0 space-y-0.5 text-xs">
              <div :class="isFaultyOverdue(r) ? 'font-semibold text-danger-700' : faultyMissingUnits(r) === 0 ? 'font-medium text-success-700' : 'font-medium text-ink-700'">
                {{ faultyDueText(r) }}
              </div>
              <div v-if="r.faultyReturnedAt" class="font-num text-[11px] text-ink-500">
                Báo nộp: {{ vnDateTimeString(r.faultyReturnedAt) }}
              </div>
            </div>

            <!-- Col 3: Warehouse count progress -->
            <div class="space-y-1.5" :aria-label="`Đã nhận ${faultyProgress(r).got}/${faultyProgress(r).total} đơn vị`">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-num font-semibold text-ink-900">{{ faultyProgress(r).got }}/{{ faultyProgress(r).total }}</span>
                <span class="font-num text-[11px] text-ink-500">{{ faultyProgress(r).pct }}%</span>
              </div>
              <div class="h-1.5 w-full max-w-[145px] overflow-hidden rounded-full bg-ink-100">
                <div
                  class="h-full rounded-full transition-[width] duration-300"
                  :class="progressBarClass(r, faultyProgress(r).pct)"
                  :style="{ width: `${faultyProgress(r).pct}%` }"
                ></div>
              </div>
            </div>

            <!-- Col 4: Status badge -->
            <div>
              <span
                class="inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold"
                :class="faultyBucketTone(r)"
              >
                {{ faultyBucketLabels[faultyBucketOf(r)] }}
              </span>
            </div>

            <!-- Col 5: Open cue -->
            <div class="hidden md:flex items-center justify-end gap-1 text-xs font-semibold text-brand-700">
              <span class="opacity-80 transition-opacity group-hover:opacity-100">Chi tiết</span>
              <ChevronRight :size="15" class="transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
            </div>
          </button>
        </li>
      </ul>
      <ConsolePagination v-if="total > PAGE_SIZE" :page="page" :page-size="PAGE_SIZE" :total="total" :disabled="loading || refreshing" @update:page="(next) => void load(next)" />
    </div>
  </section>
</template>
