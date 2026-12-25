<script setup lang="ts">
// Service Manager: read-only look-up of customers (R3-32). The server masks
// phone and email and omits identity documents, addresses, coordinates,
// wallets and totals; only the permitted sections are shown and linked.
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { IdCard, Lock, PauseCircle, UserCheck, Users, X } from 'lucide-vue-next';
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
  type CustomerDirectoryDetail,
  type CustomerDirectoryRow,
  type IdentityStatus,
} from '../../api/sm-directory.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useFilterCounts } from '../../composables/useFilterCounts';
import { useQueryChoice, useQueryPage, useQueryState } from '../../composables/useQueryState';
import { queryKeys } from '../../lib/query-keys';
import { looksLikeContactSearch, useDirectorySearch } from '../../composables/useDirectorySearch';
import { bookingRowText, contactLookupErrorText, contactMatchText, DIRECTORY_ROWS_SHOWN, orderRowText, supportCodesText, supportRowText, warrantyRowText } from './sm-directory-rows';
import ContactRevealLine from '../../components/console/ContactRevealLine.vue';
import DirectorySection from '../../components/console/DirectorySection.vue';
import DirectoryContextLine from '../../components/console/DirectoryContextLine.vue';
import CustomerRiskSection from '../../components/console/CustomerRiskSection.vue';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';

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
// Part A: the risk part of the drawer (customer_risk:read, granted to SM and Admin by default).
const canReadRisk = computed(() => auth.hasPermission('customer_risk:read'));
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
// Part A: "Mở khách ›" from the matching queue lands here with ?q=<code>&customer=<id>; the drawer opens once the
// customer is in the fresh list, then the id leaves the address (closing the drawer must not reopen it).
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

const drawerOpen = ref(false);
const selected = ref<CustomerDirectoryRow | null>(null);
const detail = ref<CustomerDirectoryDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
// `/console/reputation` is a Service Manager page (its route has no ADMIN role),
// so the link is shown only when both the section and the role allow it.
const canOpenReputation = computed(
  () => auth.hasRole('SERVICE_MANAGER') && detail.value?.availableSections.reputation === true,
);
// L07e: like the other console drawers, focus moves in, Tab stays inside, Esc closes and focus goes back to the row.
const customerDrawerDialog = useTemplateRef<HTMLElement>('customerDrawerDialog');
const { onDialogKeydown: onCustomerDrawerKeydown } = useDialogFocus(
  customerDrawerDialog,
  () => drawerOpen.value,
  () => { closeDrawer(); },
);
// L07e: the drawer header and folded parts. Lists show 5 rows, then "Xem thêm" shows the rest the server sent.
const contact = computed(() => {
  const source = detail.value ?? selected.value;
  return source ? { phone: source.maskedPhone, email: source.maskedEmail } : null;
});
const headerBadges = computed(() => {
  const source = detail.value ?? selected.value;
  if (!source) return [];
  return [
    { key: 'identity', text: label(IDENTITY_LABELS, source.identityStatus), good: source.identityStatus === 'verified' },
    { key: 'account', text: label(ACCOUNT_LABELS, source.accountStatus), good: source.accountStatus === 'active' },
  ];
});
const expandedLists = ref<string[]>([]);
function shownRows<T>(list: T[] | null | undefined, key: string): T[] {
  const all = list ?? [];
  return expandedLists.value.includes(key) ? all : all.slice(0, DIRECTORY_ROWS_SHOWN);
}
function toggleRows(key: string) {
  expandedLists.value = expandedLists.value.includes(key)
    ? expandedLists.value.filter((item) => item !== key)
    : [...expandedLists.value, key];
}
let detailGeneration = 0;
let detailController: AbortController | null = null;

function abortReads() {
  listGeneration += 1;
  listController?.abort();
  listController = null;
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
}

/** Drops the rows and drawer on screen, keeping the chosen filters and page. */
function clearVisibleData() {
  abortReads();
  rows.value = [];
  total.value = 0;
  state.value = 'idle';
  loadError.value = '';
  drawerOpen.value = false;
  selected.value = null;
  detail.value = null;
  detailLoading.value = false;
  detailError.value = '';
}

/** Drops every row, the drawer and the page position of the previous principal. */
function clearAll() {
  clearVisibleData();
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
    openLinkedCustomer();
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

async function openDetail(row: CustomerDirectoryRow) {
  const accessToken = auth.token ?? '';
  if (!canRead.value || !accessToken) return;
  const run = ++detailGeneration;
  detailController?.abort();
  const controller = new AbortController();
  detailController = controller;
  const signature = principal.value;
  drawerOpen.value = true;
  selected.value = row;
  detail.value = null;
  detailError.value = '';
  detailLoading.value = true;
  expandedLists.value = [];
  try {
    const fresh = await smDirectoryApi.getCustomer(row.id, {
      accessToken,
      signal: controller.signal,
    });
    if (run !== detailGeneration || signature !== principal.value || selected.value?.id !== row.id) return;
    detail.value = fresh;
  } catch (reason) {
    if (run !== detailGeneration || signature !== principal.value || controller.signal.aborted) return;
    detail.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      clearAll();
      state.value = 'denied';
      return;
    }
    detailError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === detailGeneration) detailLoading.value = false;
    if (detailController === controller) detailController = null;
  }
}

function openLinkedCustomer() {
  const id = linkedCustomer.value;
  if (!id) return;
  linkedCustomer.value = '';
  const row = rows.value.find((item) => item.id === id);
  if (row) void openDetail(row);
}

function closeDrawer() {
  detailGeneration += 1;
  detailController?.abort();
  detailController = null;
  drawerOpen.value = false;
  selected.value = null;
  detail.value = null;
  detailLoading.value = false;
  detailError.value = '';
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
 * staff session, so stale rows, drawer sections and links are dropped before
 * fresh data arrives. Filters and page are kept; one drawer is re-opened only
 * when its row is still in the fresh list.
 */
async function revalidate() {
  if (revalidating) return;
  revalidating = true;
  try {
    const openId = drawerOpen.value ? selected.value?.id ?? null : null;
    clearVisibleData();
    if (!canRead.value || !(auth.token ?? '')) {
      clearAll();
      state.value = 'denied';
      return;
    }
    await loadList();
    if (openId && state.value === 'ready') {
      const freshRow = rows.value.find((row) => row.id === openId);
      if (freshRow) await openDetail(freshRow);
    }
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
  if (typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
});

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

    <Teleport to="body">
      <Transition name="fh-drawer">
        <div
          v-if="drawerOpen && selected"
          ref="customerDrawerDialog"
          class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sm-customer-title"
          data-testid="customer-drawer"
          @click.self="closeDrawer"
          @keydown="onCustomerDrawerKeydown"
        >
          <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
              <div class="min-w-0">
                <h2 id="sm-customer-title" class="truncate text-lg font-semibold text-ink-900">{{ selected.fullName }}</h2>
                <p class="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="customer-drawer-badges">
                  <span class="font-num text-ink-500">{{ selected.code }}</span>
                  <span
                    v-for="badge in headerBadges"
                    :key="badge.key"
                    class="rounded-full px-2 py-0.5 font-medium"
                    :class="badge.good ? 'bg-success-50 text-success-800' : 'bg-ink-100 text-ink-700'"
                  >{{ badge.text }}</span>
                </p>
                <ContactRevealLine
                  v-if="contact"
                  kind="customer"
                  :person-id="selected.id"
                  :masked-phone="contact.phone"
                  :masked-email="contact.email"
                  data-testid="customer-drawer-contact"
                />
              </div>
              <button type="button" class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="closeDrawer">
                <X :size="18" aria-hidden="true" />
              </button>
            </header>

            <div class="space-y-6 px-6 py-5 text-sm">
              <p v-if="detailLoading" class="text-sm text-ink-500" role="status">Đang tải hồ sơ khách…</p>
              <p v-else-if="detailError" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-danger-800">{{ detailError }}</p>

              <template v-else-if="detail">
                <section aria-label="Thông tin chung">
                  <dl class="grid grid-cols-2 gap-x-5 gap-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs">
                    <div><dt class="text-ink-500">Điểm uy tín</dt><dd class="font-num text-ink-900">{{ detail.reputationPoints }}</dd></div>
                    <div><dt class="text-ink-500">Đơn đang mở</dt><dd class="font-num text-ink-900">{{ detail.activeOrdersCount ?? '—' }}</dd></div>
                    <div><dt class="text-ink-500">Lịch đang mở</dt><dd class="font-num text-ink-900">{{ detail.activeBookingsCount ?? '—' }}</dd></div>
                    <div><dt class="text-ink-500">Đơn gần nhất</dt><dd class="font-num text-ink-900">{{ detail.latestOrderAt ? vnDateTimeString(detail.latestOrderAt) : '—' }}</dd></div>
                    <div><dt class="text-ink-500">Ngày tạo</dt><dd class="font-num text-ink-900">{{ vnDateTimeString(detail.createdAt) }}</dd></div>
                    <div class="min-w-0"><dt class="text-ink-500">Mã tài khoản</dt><dd class="break-all font-num text-xs text-ink-600">{{ detail.id }}</dd></div>
                  </dl>
                  <p v-if="detail.bookingSuspendedUntil" class="mt-2 text-xs text-danger-700">
                    Tạm khoá đặt lịch tới <span class="font-num">{{ vnDateTimeString(detail.bookingSuspendedUntil) }}</span>
                  </p>
                  <p v-if="detail.identityReviewedAt" class="mt-1 text-xs text-ink-500">
                    Danh tính duyệt lúc <span class="font-num">{{ vnDateTimeString(detail.identityReviewedAt) }}</span>
                  </p>
                  <!-- KYC links exist only while technician:verify remains granted. -->
                  <div v-if="showIdentityFilter && detail.availableSections.kyc" class="mt-2">
                    <router-link to="/console/technicians?tab=customers" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt danh tính khách</router-link>
                  </div>
                </section>

                <div class="divide-y divide-ink-100">
                  <DirectorySection v-if="detail.availableSections.bookings" title="Lịch đặt gần đây" :count="detail.recentBookings?.length ?? 0" default-open data-testid="directory-section-bookings">
                    <ul v-if="detail.recentBookings?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="booking in shownRows(detail.recentBookings, 'bookings')" :key="booking.id" class="py-2" data-testid="directory-booking-row">
                        <span class="block truncate font-medium text-ink-800">{{ bookingRowText(booking).title }}</span>
                        <span class="block text-ink-500">{{ bookingRowText(booking).meta }}</span>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có lịch gần đây.</p>
                    <button v-if="(detail.recentBookings?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('bookings')" data-testid="directory-more-bookings" @click="toggleRows('bookings')">{{ expandedLists.includes('bookings') ? 'Thu gọn' : `Xem thêm ${(detail.recentBookings?.length ?? 0) - DIRECTORY_ROWS_SHOWN} lịch` }}</button>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.orders" title="Đơn sửa chữa" :count="detail.recentOrders?.length ?? 0" default-open data-testid="directory-section-orders">
                    <ul v-if="detail.recentOrders?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="order in shownRows(detail.recentOrders, 'orders')" :key="order.id" class="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="directory-order-row">
                        <div class="min-w-0">
                          <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order).title }}</router-link>
                          <span class="block text-ink-500">{{ orderRowText(order).meta }}</span>
                        </div>
                        <!-- V3 A02: each order row filters the queue by its own ID; opening the link creates nothing. -->
                        <router-link
                          v-if="detail.availableSections.support"
                          :to="`/console/support?serviceOrderId=${encodeURIComponent(order.id)}`"
                          class="basis-full font-medium text-brand-700 hover:underline"
                          data-testid="directory-order-support"
                        >
                          Xem yêu cầu liên quan
                        </router-link>
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có đơn gần đây.</p>
                    <button v-if="(detail.recentOrders?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('orders')" data-testid="directory-more-orders" @click="toggleRows('orders')">{{ expandedLists.includes('orders') ? 'Thu gọn' : `Xem thêm ${(detail.recentOrders?.length ?? 0) - DIRECTORY_ROWS_SHOWN} đơn` }}</button>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.support" title="Yêu cầu hỗ trợ" :count="detail.supportCases?.length ?? 0" data-testid="directory-section-support">
                    <ul v-if="detail.supportCases?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="item in shownRows(detail.supportCases, 'support')" :key="item.id" class="py-2" data-testid="directory-support-row">
                        <router-link :to="`/console/support/${encodeURIComponent(item.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ supportRowText(item).title }}</router-link>
                        <span class="block text-ink-500">{{ supportRowText(item).meta }}</span>
                        <span v-if="supportCodesText(item)" class="block text-ink-500" data-testid="directory-support-codes">{{ supportCodesText(item) }}</span>
                        <DirectoryContextLine :context="item.context" :can-open-order="detail.availableSections.orders" />
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có yêu cầu hỗ trợ.</p>
                    <button v-if="(detail.supportCases?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('support')" data-testid="directory-more-support" @click="toggleRows('support')">{{ expandedLists.includes('support') ? 'Thu gọn' : `Xem thêm ${(detail.supportCases?.length ?? 0) - DIRECTORY_ROWS_SHOWN} yêu cầu` }}</button>
                  </DirectorySection>

                  <DirectorySection v-if="detail.availableSections.warranty" title="Bảo hành" :count="detail.warrantyClaims?.length ?? 0" default-open data-testid="directory-section-warranty">
                    <ul v-if="detail.warrantyClaims?.length" class="divide-y divide-ink-100 text-xs">
                      <li v-for="claim in shownRows(detail.warrantyClaims, 'warranty')" :key="claim.id" class="py-2" data-testid="directory-warranty-row">
                        <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                        <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                        <DirectoryContextLine :context="claim.context" :can-open-order="detail.availableSections.orders" />
                      </li>
                    </ul>
                    <p v-else class="pb-2 text-xs text-ink-500">Chưa có phiếu bảo hành.</p>
                    <button v-if="(detail.warrantyClaims?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('warranty')" data-testid="directory-more-warranty" @click="toggleRows('warranty')">{{ expandedLists.includes('warranty') ? 'Thu gọn' : `Xem thêm ${(detail.warrantyClaims?.length ?? 0) - DIRECTORY_ROWS_SHOWN} phiếu` }}</button>
                  </DirectorySection>

                  <CustomerRiskSection v-if="canReadRisk" :customer-id="detail.id" />

                  <DirectorySection v-if="detail.availableSections.reputation" title="Điểm uy tín" :summary="`${detail.reputationPoints} điểm`" data-testid="directory-section-reputation">
                    <template #action>
                      <router-link v-if="canOpenReputation" to="/console/reputation" class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline">Trang điểm uy tín</router-link>
                    </template>
                    <p class="pb-2 font-num text-xs text-ink-700">{{ detail.reputationPoints }} điểm</p>
                  </DirectorySection>
                </div>
              </template>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
