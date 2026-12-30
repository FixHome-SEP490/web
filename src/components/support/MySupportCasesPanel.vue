<script setup lang="ts">
// N01 "Hỗ trợ FixHome" tab of the Messages page (customer and technician): my own support cases, one server status
// filter at a time, server paging, and the chosen case beside the list (one column below lg). Its state lives in the
// query (caseId, page, status, new) so Back/Forward returns to the same place. `new=1` opens the "Liên hệ hỗ trợ" form
// (POST /support/cases/general) in place of the detail; there is no route of its own (PO default 0.2.5).
// "Tất cả" reads GET mine/threads: newest activity first and the server's unread count on each row. Threads has no
// status filter, so a status chip reads GET mine?status= (rows without an unread count) rather than filtering a page here.
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';
import { Inbox, LifeBuoy, Plus } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhEmptyState from '../FhEmptyState.vue';
import FhPagination from '../FhPagination.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import MySupportCaseDetail from './MySupportCaseDetail.vue';
import MySupportGeneralForm from './MySupportGeneralForm.vue';
import { supportCasesApi, type MySupportCase, type ScopedCaseResult, type SupportCaseStatus, type SupportGeneralCategory } from '../../api/support-cases.api';
import { useSupportChatChanges } from '../../composables/useSupportChatChanges';
import { isSameVnDay, vnDateString, vnTimeString } from '../../utils/vn-time';
import {
  MY_SUPPORT_FILTERS,
  MY_SUPPORT_PAGE_SIZE,
  MY_SUPPORT_RATE_LIMIT_TEXT,
  mySupportContextLabel,
  mySupportLoadFailure,
  mySupportStatusLabel,
  mySupportNoticeText,
  mySupportRowFromCase,
  mySupportRowFromThread,
  mySupportStatusTone,
  pendingMySupportNotice,
  readMySupportQuery,
  shortRef,
  type MySupportListRow,
  type MySupportLoadFailure,
  type MySupportNotice,
} from '../../utils/my-support-case';
import type { ComplaintRole } from '../../utils/order-complaint';

const props = defineProps<{ role: ComplaintRole }>();

const route = useRoute();
const router = useRouter();
const query = computed(() => readMySupportQuery(route.query));

const rows = ref<MySupportListRow[]>([]);
const total = ref(0);
const totalPages = ref(0);
const loading = ref(false);
const loaded = ref(false);
const failure = ref<MySupportLoadFailure | null>(null);
const listEl = useTemplateRef<HTMLElement>('list-el');
let generation = 0;
let changedMeanwhile = false;
/** The row the person opened, to give focus back to it from the one-column detail. */
let lastOpened: string | null = null;

/** `quiet`: read again behind the list already on screen (a support message arrived); a failed one keeps that list. */
async function load(quiet = false) {
  const run = ++generation;
  const { page, status } = query.value;
  if (!quiet) {
    loading.value = true;
    failure.value = null;
  }
  try {
    const result = status
      ? await supportCasesApi.listMine({ page, limit: MY_SUPPORT_PAGE_SIZE, status })
        .then((found) => ({ data: found.data.map(mySupportRowFromCase), meta: found.meta }))
      : await supportCasesApi.listMineThreads({ page, limit: MY_SUPPORT_PAGE_SIZE })
        .then((found) => ({ data: found.data.map(mySupportRowFromThread), meta: found.meta }));
    if (run !== generation) return;
    rows.value = result.data;
    total.value = result.meta.total;
    totalPages.value = result.meta.totalPages;
    loaded.value = true;
    failure.value = null;
  } catch (error) {
    if (run !== generation || quiet) return;
    rows.value = [];
    failure.value = mySupportLoadFailure(error);
  } finally {
    if (run === generation) {
      loading.value = false;
      if (changedMeanwhile) {
        changedMeanwhile = false;
        void load(true);
      }
    }
  }
}

watch(() => [query.value.page, query.value.status] as const, () => void load(), { immediate: true });
// Back from a case (or to another one): its unread count and place in "Tất cả" may have changed, so read the page again.
watch(() => query.value.caseId, (next, previous) => {
  if (next !== previous && !query.value.status && loaded.value) void load();
});
// The page's own read, if still running, ends first; it may have started before the message, so one quiet read follows.
useSupportChatChanges(() => {
  if (loading.value) changedMeanwhile = true;
  else void load(true);
});

type Change = Partial<{ caseId: string | null; page: number; status: SupportCaseStatus | null; new: 1 | null; category: SupportGeneralCategory | null }>;
function go(change: Change) {
  const next: LocationQueryRaw = { ...route.query, tab: 'support' };
  // The form and a case never share the query.
  if (change.caseId) { delete next.new; delete next.category; }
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

/** Shown once above the case just sent (or the appeal opened from a cancelled job). */
const notice = ref<MySupportNotice | null>(null);
watch(() => query.value.caseId, (caseId) => {
  const pending = pendingMySupportNotice.value;
  if (pending && pending.caseId === caseId) {
    notice.value = pending;
    pendingMySupportNotice.value = null;
  } else if (notice.value && notice.value.caseId !== caseId) {
    notice.value = null;
  }
}, { immediate: true });

function compose(category: SupportGeneralCategory | null = null) {
  go({ caseId: null, new: 1, category });
}

function onCreated(result: ScopedCaseResult) {
  pendingMySupportNotice.value = { caseId: result.case.id, kind: result.replayed ? 'replayed' : 'created' };
  lastOpened = result.case.id;
  // The list starts again from page 1 with every status, where the new case is (the query change reads it again).
  void router.push({ query: { tab: 'support', caseId: result.case.id } });
}

function closeForm() {
  go({ new: null, category: null });
}

function showAll() {
  void router.push({ query: { tab: 'support' } });
}

async function backToList() {
  go({ caseId: null });
  await nextTick();
  await nextTick();
  const target = lastOpened ? listEl.value?.querySelector<HTMLElement>(`[data-case-id="${CSS.escape(lastOpened)}"]`) : null;
  target?.focus();
}

/** A fresher read of the open case: its status follows on the row (the unread count stays the server's). */
function onLoaded(found: MySupportCase) {
  const at = rows.value.findIndex((row) => row.id === found.id);
  if (at >= 0) rows.value = rows.value.map((row, index) => (index === at ? { ...row, status: found.status, scope: found.scope ?? row.scope, category: found.category ?? row.category } : row));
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

function rowName(row: MySupportListRow): string {
  const unread = row.unreadCount ? `, ${row.unreadCount} tin chưa đọc` : '';
  return `${mySupportContextLabel(row, props.role)}, ${mySupportStatusLabel(row)}${unread}, cập nhật ${formatTime(row.time)}`;
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col lg:flex-row" data-testid="my-support-panel">
    <aside
      class="h-full min-h-0 w-full shrink-0 flex-col border-ink-200/80 bg-ink-25/50 lg:w-[340px] lg:border-r xl:w-[380px]"
      :class="query.caseId || query.compose ? 'hidden lg:flex' : 'flex'"
      aria-label="Yêu cầu hỗ trợ của tôi"
    >
      <div class="shrink-0 space-y-3 border-b border-ink-200/80 bg-white p-3.5 sm:p-4">
        <h1 class="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900 sm:text-lg">
          <LifeBuoy :size="20" class="shrink-0 text-brand-600" aria-hidden="true" />
          Hỗ trợ FixHome
        </h1>
        <FhButton block :variant="query.compose ? 'secondary' : 'primary'" :aria-pressed="query.compose" data-testid="my-support-compose" @click="compose()">
          <Plus :size="16" aria-hidden="true" />Liên hệ hỗ trợ
        </FhButton>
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
        <p v-if="query.status" class="text-xs text-ink-500" data-testid="my-support-filter-note">Số tin chưa đọc chỉ hiện ở mục Tất cả.</p>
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
          :description="role === 'customer'
            ? 'Khi cần FixHome giúp về tài khoản, hồ sơ, ứng dụng, tiền nạp/rút hay đặt dịch vụ, gửi yêu cầu tại đây.'
            : 'Khi cần FixHome giúp về tài khoản, hồ sơ, ứng dụng hay tiền nạp/rút, gửi yêu cầu tại đây.'"
          :action-text="query.compose ? '' : 'Liên hệ hỗ trợ'"
          data-testid="my-support-empty"
          @action="compose()"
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
              <span class="flex items-center gap-2">
                <span class="min-w-0 flex-1 truncate text-sm text-ink-900" :class="row.unreadCount ? 'font-bold' : 'font-semibold'" :title="mySupportContextLabel(row, role)">{{ mySupportContextLabel(row, role) }}</span>
                <span
                  v-if="row.unreadCount"
                  class="font-num inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-bold leading-5 text-white"
                  aria-hidden="true"
                  data-testid="my-support-row-unread"
                >{{ row.unreadCount > 99 ? '99+' : row.unreadCount }}</span>
              </span>
              <span class="block truncate text-xs" :class="row.unreadCount ? 'font-medium text-ink-800' : 'text-ink-600'">{{ row.summary }}</span>
              <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
                <span class="font-num">{{ shortRef(row.id) }}</span>
                <FhStatusPill :status="mySupportStatusTone(row.status)" :label="mySupportStatusLabel(row)" />
                <time class="font-num" :datetime="row.time">{{ formatTime(row.time) }}</time>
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

    <main class="h-full min-h-0 flex-1 flex-col bg-white" :class="query.caseId || query.compose ? 'flex' : 'hidden lg:flex'">
      <p
        v-if="notice && notice.caseId === query.caseId"
        role="status"
        class="mx-4 mt-3 shrink-0 rounded-[var(--radius-sm)] bg-success-50 px-3 py-2 text-sm text-success-800"
        data-testid="my-support-notice"
      >{{ mySupportNoticeText(notice) }}</p>
      <MySupportCaseDetail
        v-if="query.caseId"
        :key="query.caseId"
        :case-id="query.caseId"
        :role="role"
        @back="backToList"
        @loaded="onLoaded"
        @compose="compose"
      />
      <MySupportGeneralForm
        v-else-if="query.compose"
        :key="query.category ?? 'new'"
        :role="role"
        :initial-category="query.category"
        @created="onCreated"
        @cancel="closeForm"
        @show-open="showAll"
      />
      <div v-else class="flex h-full flex-col items-center justify-center p-8 text-center" data-testid="my-support-placeholder">
        <p class="max-w-sm text-sm text-ink-600">Chọn một yêu cầu để xem trao đổi với FixHome.</p>
      </div>
    </main>
  </div>
</template>
