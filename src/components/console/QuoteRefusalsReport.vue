<script setup lang="ts">
// Part B: "Báo giá bị từ chối" tab of the technician directory (SM and Admin). Filters live in the address
// (r-prefixed, so they never clash with the directory list); the server sorts and pages. A failed read says
// "Chưa tải được" with a retry, never 0. Clicking a technician asks the page to open its own drawer.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ConsolePagination from './ConsolePagination.vue';
import ConsoleSearch from './ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from './ConsoleTable.vue';
import { consoleField } from './console-ui';
import {
  QUOTE_REFUSAL_DAYS,
  quoteRefusalsApi,
  type QuoteRefusalDays,
  type QuoteRefusalPage,
  type QuoteRefusalRow,
} from '../../api/quote-refusals.api';
import { serviceAreasApi, type ServiceArea } from '../../api/service-areas.api';
import { getHttpStatus } from '../../api/client';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { useDirectorySearch } from '../../composables/useDirectorySearch';
import { downloadCsv, readAllPages } from '../../utils/csv-export';
import {
  countText,
  inspectionFeesText,
  QUOTE_REFUSAL_CSV_HEADER,
  quoteRefusalCsvRow,
  refusalRateText,
  thresholdNote,
} from '../../utils/quote-refusals';
import { vnDayKey } from '../../utils/vn-time';

const props = defineProps<{ canExport: boolean }>();
const emit = defineEmits<{ (e: 'open', row: QuoteRefusalRow, days: QuoteRefusalDays): void }>();

const columns: ConsoleColumn[] = [
  { key: 'name', label: 'Thợ' },
  { key: 'quotations', label: 'Báo giá' },
  { key: 'refused', label: 'Bị từ chối' },
  { key: 'rate', label: 'Tỷ lệ' },
  { key: 'fees', label: 'Phí KT đã thu', hideBelow: 'md' },
];
const PAGE_SIZE = 20;

const daysChoice = useQueryChoice<'7' | '30' | '90'>('rDays', ['7', '30', '90'], '30');
const days = computed<QuoteRefusalDays>(() => Number(daysChoice.value) as QuoteRefusalDays);
const flaggedOnly = useQueryState<boolean>('rFlagged', (raw) => raw === '1', (value) => (value ? '1' : undefined));
const provinceCode = useQueryState<string>('rProvince',
  (raw) => (raw && /^[a-zA-Z0-9_-]{1,16}$/.test(raw) ? raw : ''),
  (value) => value || undefined);
const search = useDirectorySearch('rq');
const page = useQueryPage('rPage');

type LoadState = 'loading' | 'ready' | 'denied' | 'error';
const state = ref<LoadState>('loading');
const report = ref<QuoteRefusalPage | null>(null);
const totalPages = computed(() => Math.max(1, Math.ceil((report.value?.total ?? 0) / PAGE_SIZE)));

const provinces = ref<{ code: string; name: string }[]>([]);
const exporting = ref(false);
const exportError = ref('');

let run = 0;
let controller: AbortController | null = null;

async function load() {
  const current = ++run;
  controller?.abort();
  const mine = new AbortController();
  controller = mine;
  state.value = 'loading';
  try {
    const result = await quoteRefusalsApi.list({
      days: days.value,
      page: page.value,
      limit: PAGE_SIZE,
      flaggedOnly: flaggedOnly.value,
      provinceCode: provinceCode.value || undefined,
      search: search.value.trim() || undefined,
    }, { signal: mine.signal });
    if (current !== run) return;
    report.value = result;
    state.value = 'ready';
  } catch (reason) {
    if (current !== run || mine.signal.aborted) return;
    report.value = null;
    state.value = getHttpStatus(reason) === 403 ? 'denied' : 'error';
  } finally {
    if (controller === mine) controller = null;
  }
}

async function loadProvinces() {
  // The provinces FixHome serves, one per code. A convenience: when they cannot be read the filter is not offered.
  try {
    const byCode = new Map<string, string>();
    const list: ServiceArea[] = await serviceAreasApi.getServiceAreas({ isActive: true });
    for (const area of list) {
      const code = typeof area?.provinceCode === 'string' ? area.provinceCode.trim() : '';
      if (code && !byCode.has(code)) byCode.set(code, (area.provinceName || code).trim());
    }
    provinces.value = [...byCode].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  } catch {
    provinces.value = [];
  }
}

async function exportCsv() {
  if (!props.canExport || exporting.value) return;
  exporting.value = true;
  exportError.value = '';
  const asked = {
    days: days.value,
    flaggedOnly: flaggedOnly.value,
    provinceCode: provinceCode.value || undefined,
    search: search.value.trim() || undefined,
  };
  try {
    const all = await readAllPages(async (n) => {
      const result = await quoteRefusalsApi.list({
        ...asked,
        page: n,
        limit: 100,
      });
      return { rows: result.rows, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / 100)) };
    });
    downloadCsv(`bao-gia-bi-tu-choi-${asked.days}-ngay-${vnDayKey()}.csv`, [QUOTE_REFUSAL_CSV_HEADER, ...all.rows.map(quoteRefusalCsvRow)]);
  } catch {
    exportError.value = 'Chưa xuất được tệp. Bạn thử lại sau ít phút.';
  } finally {
    exporting.value = false;
  }
}

function resetFilters() {
  daysChoice.value = '30';
  flaggedOnly.value = false;
  provinceCode.value = '';
  search.value = '';
}

const hasFilters = computed(() => daysChoice.value !== '30' || flaggedOnly.value || provinceCode.value !== '' || search.value.trim() !== '');

watch([daysChoice, flaggedOnly, provinceCode, search], () => {
  if (page.value !== 1) page.value = 1;
  else void load();
});
watch(page, (next, previous) => {
  if (next !== previous) void load();
});

onMounted(() => {
  void load();
  void loadProvinces();
});
onBeforeUnmount(() => {
  run += 1;
  controller?.abort();
});
</script>

<template>
  <div class="space-y-4" data-testid="quote-refusals">
    <div class="flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
      <select v-model="daysChoice" :class="consoleField" aria-label="Khoảng thời gian" data-testid="quote-refusals-days">
        <option v-for="n in QUOTE_REFUSAL_DAYS" :key="n" :value="String(n)">{{ n }} ngày gần nhất</option>
      </select>
      <label class="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm text-ink-800">
        <input v-model="flaggedOnly" type="checkbox" data-testid="quote-refusals-flagged" />
        Chỉ thợ vượt ngưỡng
      </label>
      <select v-if="provinces.length" v-model="provinceCode" :class="consoleField" aria-label="Tỉnh/thành" data-testid="quote-refusals-province">
        <option value="">Tất cả tỉnh/thành</option>
        <option v-for="province in provinces" :key="province.code" :value="province.code">{{ province.name }}</option>
      </select>
      <ConsoleSearch v-model="search" :maxlength="100" placeholder="Tên thợ" label="Tìm tên thợ" />
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 px-3 text-xs font-semibold text-ink-700 transition-colors hover:bg-ink-100 hover:text-ink-900"
        @click="resetFilters"
      >
        Đặt lại
      </button>
      <button
        v-if="canExport"
        type="button"
        class="ml-auto inline-flex h-9 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 transition-colors hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="exporting || state !== 'ready'"
        data-testid="quote-refusals-export"
        @click="exportCsv"
      >
        {{ exporting ? 'Đang xuất…' : 'Xuất CSV' }}
      </button>
    </div>
    <p v-if="exportError" class="text-xs text-danger-700" role="alert" data-testid="quote-refusals-export-error">{{ exportError }}</p>

    <p
      v-if="state === 'denied'"
      role="alert"
      class="rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 px-5 py-8 text-center text-sm text-warning-800"
      data-testid="quote-refusals-denied"
    >
      Bạn chưa có quyền xem báo cáo báo giá.
    </p>
    <div
      v-else-if="state === 'error'"
      role="alert"
      class="rounded-[var(--radius-md)] border border-danger-200 bg-danger-50 px-5 py-6 text-center text-sm text-danger-800"
      data-testid="quote-refusals-error"
    >
      Chưa tải được báo cáo.
      <button type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-semibold text-brand-700 hover:underline" @click="load">Thử lại</button>
    </div>
    <template v-else>
      <ConsoleTable
        :columns="columns"
        :rows="report?.rows ?? []"
        :loading="state === 'loading'"
        :row-key="(row: QuoteRefusalRow) => row.technicianId"
        :row-test-id="(row: QuoteRefusalRow) => `quote-refusal-row-${row.technicianId}`"
        empty-text="Không có thợ nào trong khoảng này."
      >
        <template #cell-name="{ row }">
          <button
            type="button"
            class="inline-flex max-w-full cursor-pointer items-center gap-1.5 truncate text-left font-semibold text-ink-900 transition-colors hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :aria-label="`Mở hồ sơ ${row.name}`"
            data-testid="quote-refusal-open"
            @click="emit('open', row, report?.days ?? days)"
          >
            <span class="w-4 shrink-0 text-warning-700" aria-hidden="true">{{ row.flagged ? '⚑' : '' }}</span>
            <span v-if="row.flagged" class="sr-only">Vượt ngưỡng: </span>
            <span class="truncate">{{ row.name }}</span>
          </button>
        </template>
        <template #cell-quotations="{ row }"><span class="font-num text-ink-800">{{ countText(row.quotations) }}</span></template>
        <template #cell-refused="{ row }"><span class="font-num text-ink-800">{{ countText(row.refused) }}</span></template>
        <template #cell-rate="{ row }">
          <span class="font-num" :class="row.flagged ? 'font-semibold text-warning-800' : 'text-ink-800'">{{ refusalRateText(row.refusalRate) }}</span>
        </template>
        <template #cell-fees="{ row }"><span class="whitespace-nowrap font-num text-ink-700">{{ inspectionFeesText(row.inspectionFeesPaid) }}</span></template>
      </ConsoleTable>
      <p v-if="state === 'ready'" class="text-xs text-ink-600" data-testid="quote-refusals-threshold">{{ thresholdNote(report?.thresholds ?? null) }}</p>
      <ConsolePagination v-model:page="page" :total-pages="totalPages" :total="report?.total ?? 0" :page-size="PAGE_SIZE" :disabled="state === 'loading'" />
    </template>
  </div>
</template>
