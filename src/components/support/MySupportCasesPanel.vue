<script setup lang="ts">
// N01 "Hỗ trợ FixHome" tab of the Messages page (customer and technician): my own support cases, one server status
// filter at a time, server paging, and the chosen case beside the list (one column below lg). Its state lives in the
// query (caseId, page, status) so Back/Forward returns to the same place. There is no "Liên hệ hỗ trợ" form yet:
// the general-case endpoint is not on the server, and nothing here may send a request that would fail.
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';
import { Inbox, LifeBuoy } from 'lucide-vue-next';
import FhEmptyState from '../FhEmptyState.vue';
import FhPagination from '../FhPagination.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import MySupportCaseDetail from './MySupportCaseDetail.vue';
import { supportCasesApi, type MySupportCase, type SupportCaseStatus } from '../../api/support-cases.api';
import { isSameVnDay, vnDateString, vnTimeString } from '../../utils/vn-time';
import {
  MY_SUPPORT_FILTERS,
  MY_SUPPORT_PAGE_SIZE,
  MY_SUPPORT_RATE_LIMIT_TEXT,
  mySupportContextLabel,
  mySupportLoadFailure,
  mySupportStatusLabel,
  mySupportStatusTone,
  readMySupportQuery,
  shortRef,
  type MySupportLoadFailure,
} from '../../utils/my-support-case';
import type { ComplaintRole } from '../../utils/order-complaint';

const props = defineProps<{ role: ComplaintRole }>();

const route = useRoute();
const router = useRouter();
const query = computed(() => readMySupportQuery(route.query));

const rows = ref<MySupportCase[]>([]);
const total = ref(0);
const totalPages = ref(0);
const loading = ref(false);
const loaded = ref(false);
const failure = ref<MySupportLoadFailure | null>(null);
const listEl = useTemplateRef<HTMLElement>('list-el');
let generation = 0;
/** The row the person opened, to give focus back to it from the one-column detail. */
let lastOpened: string | null = null;

async function load() {
  const run = ++generation;
  const { page, status } = query.value;
  loading.value = true;
  failure.value = null;
  try {
    const result = await supportCasesApi.listMine({ page, limit: MY_SUPPORT_PAGE_SIZE, ...(status ? { status } : {}) });
    if (run !== generation) return;
    rows.value = result.data;
    total.value = result.meta.total;
    totalPages.value = result.meta.totalPages;
    loaded.value = true;
  } catch (error) {
    if (run !== generation) return;
    rows.value = [];
    failure.value = mySupportLoadFailure(error);
  } finally {
    if (run === generation) loading.value = false;
  }
}

watch(() => [query.value.page, query.value.status] as const, () => void load(), { immediate: true });

function go(change: Partial<{ caseId: string | null; page: number; status: SupportCaseStatus | null }>) {
  const next: LocationQueryRaw = { ...route.query, tab: 'support' };
  for (const [key, value] of Object.entries(change)) {
    if (value === null || value === undefined || (key === 'page' && value === 1)) delete next[key];
    else next[key] = String(value);
  }
  void router.push({ query: next });
}

function selectFilter(status: SupportCaseStatus | null) {
  if (status === query.value.status) return;
  go({ status, page: 1 });
}

function openCase(id: string) {
  lastOpened = id;
  go({ caseId: id });
}

async function backToList() {
  go({ caseId: null });
  await nextTick();
  await nextTick();
  const target = lastOpened ? listEl.value?.querySelector<HTMLElement>(`[data-case-id="${CSS.escape(lastOpened)}"]`) : null;
  target?.focus();
}

function onLoaded(found: MySupportCase) {
  const at = rows.value.findIndex((row) => row.id === found.id);
  if (at >= 0) rows.value = rows.value.map((row, index) => (index === at ? found : row));
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (isSameVnDay(date, new Date())) return vnTimeString(date, { hour: '2-digit', minute: '2-digit' });
  return vnDateString(date, { day: '2-digit', month: '2-digit' });
}

const failureText = computed(() => {
  switch (failure.value) {
    case 'rate_limited': return MY_SUPPORT_RATE_LIMIT_TEXT;
    case 'forbidden': return 'Tài khoản của bạn hiện không xem được mục hỗ trợ.';
    case null: return '';
    default: return 'Chưa tải được danh sách hỗ trợ.';
  }
});
const filteredEmpty = computed(() => query.value.status !== null || query.value.page > 1);
const pageLabel = computed(() => (totalPages.value > 1 ? `Trang ${Math.min(query.value.page, totalPages.value)}/${totalPages.value}` : ''));

function rowName(row: MySupportCase): string {
  return `${mySupportContextLabel(row, props.role)}, ${mySupportStatusLabel(row)}, cập nhật ${formatTime(row.updatedAt)}`;
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col lg:flex-row" data-testid="my-support-panel">
    <aside
      class="h-full min-h-0 w-full shrink-0 flex-col border-ink-200/80 bg-ink-25/50 lg:w-[340px] lg:border-r xl:w-[380px]"
      :class="query.caseId ? 'hidden lg:flex' : 'flex'"
      aria-label="Yêu cầu hỗ trợ của tôi"
    >
      <div class="shrink-0 space-y-3 border-b border-ink-200/80 bg-white p-3.5 sm:p-4">
        <h1 class="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900 sm:text-lg">
          <LifeBuoy :size="20" class="shrink-0 text-brand-600" aria-hidden="true" />
          Hỗ trợ FixHome
        </h1>
        <div class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Lọc theo trạng thái" data-testid="my-support-filters">
          <button
            v-for="filter in MY_SUPPORT_FILTERS"
            :key="filter.label"
            type="button"
            class="inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full border px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-brand-500"
            :class="query.status === filter.value ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
            :aria-pressed="query.status === filter.value"
            @click="selectFilter(filter.value)"
          >{{ filter.label }}</button>
        </div>
      </div>

      <div ref="list-el" class="min-h-0 flex-1 overflow-y-auto p-2">
        <div v-if="loading && !loaded" class="space-y-2 p-1" aria-busy="true" data-testid="my-support-loading">
          <span class="sr-only">Đang tải danh sách hỗ trợ…</span>
          <div v-for="i in 3" :key="i" class="space-y-2 rounded-2xl border border-ink-100 bg-white p-3">
            <FhSkeleton width="60%" height="14px" />
            <FhSkeleton width="90%" height="13px" />
            <FhSkeleton width="45%" height="12px" />
          </div>
        </div>

        <div v-else-if="failure" role="alert" data-testid="my-support-error">
          <FhEmptyState
            :title="failureText"
            :description="failure === 'forbidden' ? 'Nếu bạn nghĩ đây là nhầm lẫn, hãy đăng nhập lại.' : 'Kiểm tra kết nối rồi thử lại.'"
            :action-text="failure === 'forbidden' ? '' : 'Thử lại'"
            @action="load()"
          />
        </div>

        <FhEmptyState
          v-else-if="loaded && rows.length === 0 && filteredEmpty"
          :icon="Inbox"
          :title="query.page > 1 && !query.status ? 'Trang này không còn yêu cầu nào.' : 'Không có yêu cầu ở trạng thái này.'"
          description="Thử xem tất cả yêu cầu của bạn."
          action-text="Xem tất cả"
          data-testid="my-support-empty-filter"
          @action="go({ status: null, page: 1 })"
        />

        <FhEmptyState
          v-else-if="loaded && rows.length === 0"
          :icon="LifeBuoy"
          title="Bạn chưa có yêu cầu hỗ trợ nào."
          description="Yêu cầu hỗ trợ bạn gửi từ đơn hàng sẽ hiện tại đây."
          data-testid="my-support-empty"
        />

        <ul v-else class="space-y-1" :aria-busy="loading" data-testid="my-support-list">
          <li v-for="row in rows" :key="row.id">
            <button
              type="button"
              class="w-full cursor-pointer space-y-1 rounded-2xl border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-brand-500"
              :class="query.caseId === row.id ? 'border-brand-300 bg-white ring-1 ring-brand-200' : 'border-transparent bg-white/60 hover:border-ink-200/80 hover:bg-white'"
              :aria-current="query.caseId === row.id ? 'true' : undefined"
              :aria-label="rowName(row)"
              :data-case-id="row.id"
              data-testid="my-support-row"
              @click="openCase(row.id)"
            >
              <span class="block truncate text-sm font-semibold text-ink-900" :title="mySupportContextLabel(row, role)">{{ mySupportContextLabel(row, role) }}</span>
              <span class="block truncate text-xs text-ink-600">{{ row.reason }}</span>
              <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
                <span class="font-num">{{ shortRef(row.id) }}</span>
                <FhStatusPill :status="mySupportStatusTone(row.status)" :label="mySupportStatusLabel(row)" />
                <time class="font-num" :datetime="row.updatedAt">{{ formatTime(row.updatedAt) }}</time>
              </span>
            </button>
          </li>
        </ul>

        <div v-if="!failure && totalPages > 1" class="pt-2">
          <FhPagination :page="query.page" :total="total" :page-size="MY_SUPPORT_PAGE_SIZE" :disabled="loading" @update:page="(page) => go({ page })" />
          <span class="sr-only" aria-live="polite">{{ pageLabel }}</span>
        </div>
      </div>
    </aside>

    <main class="h-full min-h-0 flex-1 flex-col bg-white" :class="query.caseId ? 'flex' : 'hidden lg:flex'">
      <MySupportCaseDetail v-if="query.caseId" :key="query.caseId" :case-id="query.caseId" :role="role" @back="backToList" @loaded="onLoaded" />
      <div v-else class="flex h-full flex-col items-center justify-center p-8 text-center" data-testid="my-support-placeholder">
        <p class="max-w-sm text-sm text-ink-600">Chọn một yêu cầu để xem trao đổi với FixHome.</p>
      </div>
    </main>
  </div>
</template>
