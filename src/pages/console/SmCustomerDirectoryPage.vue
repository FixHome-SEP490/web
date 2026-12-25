<script setup lang="ts">
// Service Manager: read-only look-up of customers (R3-32). The server masks
// phone and email and omits identity documents, addresses, coordinates,
// wallets and totals; only the permitted sections are shown and linked.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { IdCard, Lock, PauseCircle, UserCheck, Users } from 'lucide-vue-next';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleCountCards from '../../components/console/ConsoleCountCards.vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../components/console/console-ui';
import {
  contactLookupBody,
  smDirectoryApi,
  type AccountStatus,
  type CustomerDirectoryRow,
  type IdentityStatus,
} from '../../api/sm-directory.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useFilterCounts } from '../../composables/useFilterCounts';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { queryKeys } from '../../lib/query-keys';
import { looksLikeContactSearch, useDirectorySearch } from '../../composables/useDirectorySearch';
import { contactLookupErrorText, contactMatchText } from './sm-directory-rows';
import CustomerProfileDrawer from '../../components/console/CustomerProfileDrawer.vue';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString } from '../../utils/vn-time';

type LoadState = 'idle' | 'loading' | 'ready' | 'denied' | 'error';

const columns: ConsoleColumn[] = [
  { key: 'name', label: 'Khách hàng' },
  { key: 'contact', label: 'Liên hệ', hideBelow: 'xl' },
  { key: 'account', label: 'Tài khoản' },
  { key: 'identity', label: 'Danh tính' },
  { key: 'reputation', label: 'Điểm uy tín', hideBelow: 'lg' },
  { key: 'activeOrders', label: 'Đơn đang mở', hideBelow: 'xl' },
  { key: 'createdAt', label: 'Ngày tạo', hideBelow: '2xl' },
];

const ACCOUNT_LABELS: Record<string, string> = {
  active: 'Đang hoạt động',
  suspended: 'Tạm khoá',
  locked: 'Đã khoá',
  pending_verification: 'Chưa xác minh',
};
const IDENTITY_LABELS: Record<string, string> = {
  verified: 'Đã xác minh',
  pending: 'Chờ xác minh',
  rejected: 'Bị từ chối',
  none: 'Chưa xác minh',
};

const label = (table: Record<string, string>, value: unknown, fallback = 'Chưa rõ') =>
  table[String(value ?? '').trim().toLowerCase()] ?? fallback;

const auth = useAuthStore();
const canRead = computed(() => auth.hasPermission('user:read_all'));
// The customer identity filter hits a stricter endpoint permission than the
// base list; without it the control must stay hidden and never be sent.
const canFilterIdentity = computed(() => auth.hasPermission('technician:verify'));
// Token, account, role and permissions together: another principal's rows must
// never stay on screen, even when the same filter is fetched again.
const principal = computed(() =>
  [
    auth.token ?? '',
    auth.user?.id ?? '',
    String(auth.userRole ?? ''),
    [...auth.permissions].sort().join(','),
  ].join('|'),
);

// V3 A02: search, status and page live in the address, so going back from an order or a case lands on the same list.
// L07: a phone number or email typed in the box is searched but never written to the address.
const search = useDirectorySearch();
const status = useQueryChoice<AccountStatus | ''>('status', ['', 'active', 'suspended', 'locked', 'pending_verification'], '');
const identityStatus = ref<IdentityStatus | ''>('');
// The server refused this principal's identity filter, so it stays hidden and
// unapplied for the rest of that principal's session.
const identityFilterUnavailable = ref(false);
const showIdentityFilter = computed(
  () => canFilterIdentity.value && !identityFilterUnavailable.value,
);
const page = useQueryPage();
const pageSize = 20;
// Part A: "Mở khách ›" from the matching queue lands here with ?q=<code>&customer=<id>; the drawer opens by that
// exact id, then the id leaves the address (closing the drawer must not reopen it).
const linkedCustomer = useQueryState<string>('customer',
  value => value && /^[a-zA-Z0-9_-]{1,96}$/.test(value) ? value : '',
  value => value || undefined);
const rows = ref<CustomerDirectoryRow[]>([]);
const total = ref(0);
const state = ref<LoadState>('idle');
const loadError = ref('');
/** L07(b): set while the rows come from the exact phone/email look-up (POST, never in the address). */
const contactMatch = ref<{ match: 'phone' | 'email' | null } | null>(null);
const loading = computed(() => state.value === 'loading');
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const hasFilters = computed(
  () => search.value.trim() !== '' || status.value !== '' || identityStatus.value !== '',
);

// FH-10: count cards by account status, counted by the server for the same name or code search. A phone or email
// search never goes into them (the exact look-up ignores filters), so the cards then count everyone.
type CustomerCard = 'all' | AccountStatus;
const CUSTOMER_CARDS: readonly CustomerCard[] = ['all', 'active', 'pending_verification', 'suspended', 'locked'];
const cardSearch = computed(() => (looksLikeContactSearch(search.value) ? '' : search.value.trim()));
const { counts: cardCounts, loading: cardsLoading, reload: reloadCards } = useFilterCounts<CustomerCard>({
  key: () => queryKeys.directoryCounts('customers', `${auth.user?.id ?? ''}|${auth.userRole ?? ''}`, { search: cardSearch.value }),
  cards: CUSTOMER_CARDS,
  enabled: () => canRead.value && !!auth.token,
  count: async (card) => smDirectoryApi.countCustomers(
    { search: cardSearch.value, status: card === 'all' ? '' : card },
    { accessToken: auth.token ?? '', signal: new AbortController().signal },
  ),
});
const CARD_ICONS = { all: Users, active: UserCheck, pending_verification: IdCard, suspended: PauseCircle, locked: Lock };
const cards = computed(() => CUSTOMER_CARDS.map((key) => ({
  key, label: key === 'all' ? 'Tất cả khách' : ACCOUNT_LABELS[key]!, count: cardCounts.value?.[key] ?? null, icon: CARD_ICONS[key],
})));
const activeCard = computed<CustomerCard | null>({
  get: () => (identityStatus.value ? null : status.value || 'all'),
  set: (card) => {
    const next = card && card !== 'all' ? card : '';
    const contactSearch = looksLikeContactSearch(search.value);
    const onlyIdentityChanges = identityStatus.value !== '' && next === status.value && !contactSearch;
    identityStatus.value = '';
    if (contactSearch) search.value = '';
    status.value = next;
    // Identity has no watcher of its own (see onIdentityFilterChange), so read here when nothing else changed.
    if (onlyIdentityChanges) onIdentityFilterChange();
  },
});

let listGeneration = 0;
let listController: AbortController | null = null;

/** The profile on screen, by exact id; the drawer reads it itself. */
const openPerson = ref<{ id: string; row: CustomerDirectoryRow | null } | null>(null);

function abortReads() {
  listGeneration += 1;
  listController?.abort();
  listController = null;
}

/** Drops the rows on screen, keeping the chosen filters and page. */
function clearVisibleData() {
  abortReads();
  rows.value = [];
  total.value = 0;
  state.value = 'idle';
  loadError.value = '';
}

/** Drops every row, the drawer and the page position of the previous principal. */
function clearAll() {
  clearVisibleData();
  openPerson.value = null;
  page.value = 1;
}

async function loadList() {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) {
    clearAll();
    state.value = 'denied';
    return;
  }
  const run = ++listGeneration;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  const signature = principal.value;
  const identityFilter = showIdentityFilter.value ? identityStatus.value : '';
  const query = {
    page: page.value,
    pageSize,
    search: search.value.trim() || undefined,
    status: status.value || undefined,
  };
  const scope = { accessToken, signal: controller.signal };
  const isCurrent = () =>
    run === listGeneration && signature === principal.value && !controller.signal.aborted;
  state.value = 'loading';
  loadError.value = '';
  const contactText = looksLikeContactSearch(search.value) ? search.value.trim() : '';
  contactMatch.value = null;
  if (contactText) {
    try {
      const found = await smDirectoryApi.contactLookupCustomers(contactLookupBody(contactText), { page: page.value, pageSize }, scope);
      if (!isCurrent()) return;
      rows.value = found.items;
      total.value = found.total;
      contactMatch.value = { match: found.match };
      state.value = 'ready';
    } catch (reason) {
      if (!isCurrent()) return;
      rows.value = [];
      total.value = 0;
      const statusCode = getHttpStatus(reason) ?? 0;
      if (statusCode === 401) {
        clearAll();
        state.value = 'denied';
        return;
      }
      // The look-up has its own refusals (400, 403, 429, 503), each said in its own words.
      state.value = 'error';
      loadError.value = contactLookupErrorText(statusCode);
    } finally {
      if (listController === controller) listController = null;
    }
    return;
  }
  try {
    const result = await smDirectoryApi.listCustomers(
      identityFilter ? { ...query, identityStatus: identityFilter } : query,
      scope,
    ).catch((reason: unknown) => {
      if (!isCurrent() || !identityFilter || getHttpStatus(reason) !== 403) throw reason;

      // The filter also requires technician:verify. Recheck base access once.
      identityStatus.value = '';
      identityFilterUnavailable.value = true;
      rows.value = [];
      total.value = 0;
      closeDrawer();
      return smDirectoryApi.listCustomers(query, scope);
    });
    if (!isCurrent()) return;
    rows.value = result.items;
    total.value = result.total;
    state.value = 'ready';
  } catch (reason) {
    if (!isCurrent()) return;
    rows.value = [];
    total.value = 0;
    const statusCode = getHttpStatus(reason) ?? 0;
    if ([401, 403].includes(statusCode)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    state.value = 'error';
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (listController === controller) listController = null;
  }
}

function openDetail(row: CustomerDirectoryRow) {
  if (canRead.value && auth.token) openPerson.value = { id: row.id, row };
}

/** The link names one person: it opens by id whatever page, search or filter the list is on. */
function openLinkedCustomer() {
  const id = linkedCustomer.value;
  if (!id) return;
  linkedCustomer.value = '';
  if (canRead.value) openPerson.value = { id, row: null };
}

function closeDrawer() {
  openPerson.value = null;
}

function onDrawerDenied() {
  clearAll();
  state.value = 'denied';
}

function resetFilters() {
  const baseChanged = search.value !== '' || status.value !== '';
  const identityChanged = identityStatus.value !== '';
  search.value = '';
  status.value = '';
  identityStatus.value = '';
  if (identityChanged && !baseChanged) {
    if (page.value !== 1) page.value = 1;
    else void loadList();
  }
}

/** Identity is not in a value watcher: clearing it on 403 must not refetch by itself. */
function onIdentityFilterChange() {
  if (!canRead.value) return;
  if (page.value !== 1) page.value = 1;
  else void loadList();
}

let revalidating = false;

/**
 * Re-entry or focus: the protected read endpoints are the authority on the
 * staff session, so stale rows are dropped before fresh data arrives. Filters
 * and page are kept; the open profile reads itself again.
 */
async function revalidate() {
  if (revalidating) return;
  revalidating = true;
  try {
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    await loadList();
  } finally {
    revalidating = false;
  }
}

function onWindowFocus() {
  void revalidate();
}

function onVisibilityChange() {
  if (typeof document === 'undefined') return;
  // A hidden tab must not keep the previous rows or drawer in memory.
  if (document.visibilityState === 'hidden') {
    clearVisibleData();
    return;
  }
  void revalidate();
}

onMounted(() => {
  if (canRead.value) void loadList();
  else state.value = 'denied';
  openLinkedCustomer();
  if (typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
});

watch(linkedCustomer, openLinkedCustomer);

watch(principal, () => {
  // A new principal starts with a clean scoped filter, even after a refusal.
  identityFilterUnavailable.value = false;
  identityStatus.value = '';
  clearAll();
  if (canRead.value) void loadList();
  else state.value = 'denied';
});

watch([search, status], () => {
  if (!canRead.value) return;
  if (page.value !== 1) page.value = 1;
  else void loadList();
});

watch(page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) void loadList();
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
  abortReads();
});
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Tra cứu khách"
      :count="state === 'ready' ? total : null"
      subtitle="Chỉ đọc: liên hệ đã được máy chủ che, không có CCCD, địa chỉ, ví hay tổng tiền."
    />

    <ConsoleCountCards v-if="state !== 'denied'" v-model="activeCard" class="animate-slide-up-delay-1" :cards="cards" clear-to="all" group-label="Lọc khách theo tài khoản" :loading="cardsLoading" @retry="reloadCards" />

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1)">
      <ConsoleSearch v-model="search" :maxlength="100" placeholder="Tên (không dấu cũng được), số điện thoại hoặc mã" label="Tìm khách" />
      <select v-model="status" :class="consoleField" aria-label="Trạng thái tài khoản">
        <option value="">Tất cả trạng thái</option>
        <option value="active">Đang hoạt động</option>
        <option value="suspended">Tạm khoá</option>
        <option value="locked">Đã khoá</option>
        <option value="pending_verification">Chưa xác minh</option>
      </select>
      <select
        v-if="showIdentityFilter"
        v-model="identityStatus"
        :class="consoleField"
        aria-label="Trạng thái danh tính"
        @change="onIdentityFilterChange"
      >
        <option value="">Tất cả danh tính</option>
        <option value="verified">Đã xác minh</option>
        <option value="pending">Chờ xác minh</option>
        <option value="rejected">Bị từ chối</option>
        <option value="none">Chưa xác minh</option>
      </select>
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 px-3 text-xs font-semibold text-ink-700 transition-colors hover:bg-ink-100 hover:text-ink-900"
        @click="resetFilters"
      >
        Đặt lại
      </button>
    </div>

    <div class="animate-slide-up-delay-2 space-y-5">
      <p
        v-if="state === 'denied'"
        role="alert"
        class="rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 px-5 py-8 text-center text-sm text-warning-800"
        data-testid="customer-denied"
      >
        Bạn không có quyền tra cứu danh bạ khách.
      </p>
      <ConsoleLoadError v-else-if="state === 'error'" :message="loadError" @retry="loadList" />
      <template v-else>
        <p v-if="contactMatch && state === 'ready'" class="text-xs text-ink-600" role="status" data-testid="directory-contact-match">{{ contactMatchText(contactMatch.match) }}</p>
        <ConsoleTable
          :columns="columns"
          :rows="rows"
          :loading="loading"
          :row-test-id="(row: CustomerDirectoryRow) => `customer-row-${row.id}`"
          empty-text="Không tìm thấy khách phù hợp."
        >
          <template #cell-name="{ row }">
            <button
              type="button"
              class="block max-w-full cursor-pointer truncate text-left font-semibold text-ink-900 transition-colors hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              @click="openDetail(row)"
            >
              {{ row.fullName }}
            </button>
            <span class="block truncate font-num text-xs text-ink-500">{{ row.code }}</span>
            <span
              v-if="row.highRisk"
              class="mt-1 inline-flex items-center gap-1 rounded-full border border-warning-200 bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-800"
              data-testid="customer-row-high-risk"
            ><span aria-hidden="true">⚠</span> Rủi ro cao</span>
          </template>
          <template #cell-contact="{ row }">
            <span class="block truncate font-num text-ink-700">{{ row.maskedPhone ?? '—' }}</span>
            <span class="block truncate text-xs text-ink-500">{{ row.maskedEmail ?? '—' }}</span>
          </template>
          <template #cell-account="{ row }">
            <span class="text-ink-800">{{ label(ACCOUNT_LABELS, row.accountStatus) }}</span>
          </template>
          <template #cell-identity="{ row }">
            <span class="text-ink-800">{{ label(IDENTITY_LABELS, row.identityStatus) }}</span>
          </template>
          <template #cell-reputation="{ row }">
            <span class="font-num text-ink-800">{{ row.reputationPoints }}</span>
          </template>
          <template #cell-activeOrders="{ row }">
            <span class="font-num text-ink-800">{{ row.activeOrdersCount ?? '—' }}</span>
          </template>
          <template #cell-createdAt="{ row }">
            <span class="whitespace-nowrap font-num text-ink-600">{{ vnDateString(row.createdAt) }}</span>
          </template>
        </ConsoleTable>
        <ConsolePagination v-model:page="page" :total-pages="totalPages" :total="total" :page-size="pageSize" :disabled="loading" />
      </template>
    </div>

    <CustomerProfileDrawer :person-id="openPerson?.id ?? null" :preview="openPerson?.row ?? null" @close="closeDrawer" @denied="onDrawerDenied" />
  </div>
</template>
