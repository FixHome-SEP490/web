<script setup lang="ts">
// V4 B2/W3 "Tìm đơn" by phone: exact whole-number match on the staff board (POST, so the number never goes into the
// address, history or logs). Only a whole number is sent, on "Tìm" or Enter. The board filters of the page apply.
// The number is remembered in memory for this session only, so going back from an order keeps the results; it is
// dropped when the account changes. "Rỗng" (no order) and errors (invalid, no access, failure) read differently.
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { Search } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import ConsolePagination from './ConsolePagination.vue';
import { getHttpStatus } from '../../api/client';
import {
  normalizeLookupPhone,
  PHONE_LOOKUP_MATCHES,
  smConsoleApi,
  type PhoneLookupMatch,
  type PhoneLookupRow,
} from '../../api/sm-console.api';
import type { ConsoleOrderBoardFilter } from '../../api/orders.api';
import { orderStatusLabel } from './console-labels';
import { formatDateTimeVN } from '../../utils/formatters';
import { useAuthStore } from '../../stores/auth';
import { clearPhoneLookupMemory, phoneLookupMemory } from '../../composables/phoneLookupMemory';

const props = defineProps<{ filter: ConsoleOrderBoardFilter }>();

const PAGE_SIZE = 20;
const MATCH_LABELS: Record<PhoneLookupMatch, string> = { BOTH: 'Cả hai', CUSTOMER: 'Khách', CURRENT_TECHNICIAN: 'Thợ hiện tại' };
const ROLE_LABELS: Record<'CUSTOMER' | 'CURRENT_TECHNICIAN', string> = { CUSTOMER: 'Khách', CURRENT_TECHNICIAN: 'Thợ hiện tại' };

const memory = phoneLookupMemory;
const auth = useAuthStore();
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole].join('|'));
const inputId = `phone-lookup-${useId()}`;
const hintId = `${inputId}-hint`;

// What is being typed (draft) is not what was looked up (submitted). Pages and the page's filters always use the
// submitted number and role; editing the draft sends nothing and hides results that no longer match it.
const phone = ref('');
const match = ref<PhoneLookupMatch>('BOTH');
const submitted = ref<{ phone: string; match: PhoneLookupMatch } | null>(null);
const page = ref(1);
const rows = ref<PhoneLookupRow[]>([]);
const total = ref(0);
const state = ref<'idle' | 'loading' | 'ready' | 'invalid' | 'forbidden' | 'error'>('idle');
let run = 0;
let controller: AbortController | null = null;
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)));
const filterKey = computed(() => JSON.stringify(props.filter));
/** The draft differs from what the results are for: they are hidden until "Tìm" is pressed again. */
const draftChanged = computed(() => !!submitted.value
  && (normalizeLookupPhone(phone.value) !== submitted.value.phone || match.value !== submitted.value.match));
/**
 * V5: rows belong to one key (account, number, role, board filters, page). While another key loads, the rows on
 * screen are for something else: they stay dimmed and inert, with no "Mở đơn", until the new answer replaces them.
 */
function keyOf(query: { phone: string; match: PhoneLookupMatch }, targetPage: number) {
  return JSON.stringify([principal.value, query.phone, query.match, filterKey.value, targetPage]);
}
const rowsKey = ref('');
const currentKey = computed(() => (submitted.value ? keyOf(submitted.value, page.value) : ''));
const rowsCurrent = computed(() => state.value === 'ready' && rowsKey.value !== '' && rowsKey.value === currentKey.value);

function resetResults() {
  rows.value = [];
  total.value = 0;
  rowsKey.value = '';
}

/** Looks up the submitted number only; a late answer, another account or a newer lookup drops it. */
async function lookup(targetPage = 1) {
  const query = submitted.value;
  if (!query) return;
  const own = ++run;
  const scope = principal.value;
  const filter = props.filter;
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  page.value = targetPage;
  const key = keyOf(query, targetPage);
  state.value = 'loading';
  try {
    const result = await smConsoleApi.phoneLookup(query.phone, {
      match: query.match, page: targetPage, pageSize: PAGE_SIZE, filter, signal: ctrl.signal,
    });
    if (own !== run || scope !== principal.value) return;
    rows.value = result.items;
    total.value = result.total;
    rowsKey.value = key;
    state.value = 'ready';
    // Back restores exactly this query: the values sent, never the field as it reads now.
    Object.assign(memory, { principal: scope, phone: query.phone, match: query.match, page: targetPage, filter: JSON.stringify(filter) });
  } catch (failure) {
    if (own !== run || ctrl.signal.aborted || scope !== principal.value) return;
    resetResults();
    const status = getHttpStatus(failure);
    state.value = status === 400 ? 'invalid' : status === 403 || status === 401 ? 'forbidden' : 'error';
  } finally {
    if (controller === ctrl) controller = null;
  }
}

function submit() {
  const normalized = normalizeLookupPhone(phone.value);
  if (!normalized) {
    // A partial number is never sent.
    ++run;
    controller?.abort();
    submitted.value = null;
    resetResults();
    state.value = 'invalid';
    return;
  }
  submitted.value = { phone: normalized, match: match.value };
  void lookup(1);
}
function onPage(next: number) {
  if (next !== page.value) void lookup(next);
}
function clearNumber() {
  ++run;
  controller?.abort();
  phone.value = '';
  match.value = 'BOTH';
  submitted.value = null;
  resetResults();
  state.value = 'idle';
  clearPhoneLookupMemory();
}

// The page's filters changed: the submitted number is looked up again from page 1 (never the draft).
watch(filterKey, () => { if (submitted.value) void lookup(1); });
watch(principal, (next, previous) => { if (next !== previous) clearNumber(); });

onMounted(() => {
  if (memory.principal && memory.principal === principal.value && memory.phone) {
    phone.value = memory.phone;
    match.value = memory.match;
    submitted.value = { phone: memory.phone, match: memory.match };
    // The page number only means something under the filters it was read with.
    void lookup(memory.filter === filterKey.value ? memory.page : 1);
  } else if (memory.principal !== principal.value) {
    clearPhoneLookupMemory();
  }
});
onBeforeUnmount(() => {
  ++run;
  controller?.abort();
});
</script>

<template>
  <div class="space-y-4" data-testid="order-phone-lookup">
    <form
      class="flex flex-wrap items-end gap-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs"
      role="search"
      aria-label="Tìm đơn theo số điện thoại"
      @submit.prevent="submit"
    >
      <fieldset class="flex flex-wrap gap-1.5">
        <legend class="mb-1 text-xs font-medium text-ink-600">Số của ai</legend>
        <button
          v-for="key in PHONE_LOOKUP_MATCHES"
          :key="key"
          type="button"
          :aria-pressed="match === key"
          :data-testid="`phone-match-${key}`"
          :class="match === key ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
          class="min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
          @click="match = key"
        >{{ MATCH_LABELS[key] }}</button>
      </fieldset>
      <div class="w-full min-w-0 sm:w-auto sm:min-w-[14rem] sm:flex-1">
        <label :for="inputId" class="mb-1 block text-xs font-medium text-ink-600">Số điện thoại đầy đủ</label>
        <input
          :id="inputId"
          v-model="phone"
          type="tel"
          inputmode="tel"
          autocomplete="off"
          maxlength="32"
          placeholder="Ví dụ 0901 112 233"
          :aria-describedby="hintId"
          :aria-invalid="state === 'invalid' ? 'true' : undefined"
          class="h-11 w-full rounded-xl border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          data-testid="phone-lookup-input"
        />
      </div>
      <FhButton type="submit" :loading="state === 'loading'" data-testid="phone-lookup-submit">
        <Search :size="16" aria-hidden="true" class="mr-1" />Tìm
      </FhButton>
      <button
        v-if="phone || submitted"
        type="button"
        class="min-h-11 cursor-pointer px-2 text-sm font-medium text-ink-600 hover:underline"
        data-testid="phone-lookup-clear"
        @click="clearNumber"
      >Xoá số</button>
      <p :id="hintId" class="basis-full text-xs text-ink-500">Nhập số đầy đủ (0…, +84… hoặc 84…) và chọn số của khách hay thợ hiện tại. Kết quả theo bộ lọc trạng thái, dịch vụ và thời gian đang chọn.</p>
    </form>

    <p v-if="state === 'invalid'" role="alert" class="rounded-2xl border border-warning-200 bg-warning-50 px-5 py-3 text-sm text-warning-800" data-testid="phone-lookup-invalid">
      Số điện thoại không hợp lệ. Nhập đủ một số điện thoại.
    </p>
    <p v-else-if="state === 'forbidden'" role="alert" class="rounded-2xl border border-danger-200 bg-danger-50 px-5 py-3 text-sm text-danger-700" data-testid="phone-lookup-forbidden">
      Bạn không có quyền tìm đơn theo số điện thoại.
    </p>
    <p v-else-if="state === 'error'" role="alert" class="flex flex-wrap items-center gap-x-3 rounded-2xl border border-ink-200 bg-white px-5 py-3 text-sm text-ink-700" data-testid="phone-lookup-error">
      Chưa tải được dữ liệu.
      <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="lookup(page)">Thử lại</button>
    </p>
    <p v-else-if="state === 'idle'" class="text-sm text-ink-600" data-testid="phone-lookup-idle">Nhập số điện thoại rồi bấm Tìm.</p>
    <p v-else-if="draftChanged" role="status" class="rounded-2xl border border-ink-200 bg-ink-25 px-5 py-3 text-sm text-ink-700" data-testid="phone-lookup-pending">
      Số hoặc vai đã đổi. Bấm Tìm để áp dụng.
    </p>
    <!-- V6: searching reads differently from "no order" and from "could not load". -->
    <p v-else-if="state === 'loading' && !rows.length" role="status" class="text-sm text-ink-600" data-testid="phone-lookup-loading">
      Đang tìm đơn theo số này…
    </p>

    <div
      v-if="!draftChanged && (state === 'ready' || (state === 'loading' && rows.length))"
      class="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-xs"
      :aria-busy="state === 'loading'"
    >
      <p v-if="!rowsCurrent" role="status" class="border-b border-ink-100 bg-ink-25 px-5 py-2 text-xs text-ink-600" data-testid="phone-lookup-refreshing">
        Đang tải kết quả mới…
      </p>
      <p v-if="state === 'ready' && rows.length === 0" class="px-5 py-8 text-center text-sm text-ink-600" data-testid="phone-lookup-empty">
        Không có đơn nào khớp số này trong bộ lọc đang chọn.
      </p>
      <div v-else class="overflow-x-auto" :class="rowsCurrent ? '' : 'pointer-events-none opacity-50'" :inert="!rowsCurrent || undefined">
        <table class="w-full text-left text-sm" data-testid="phone-lookup-table">
          <thead class="bg-ink-25 text-xs text-ink-600">
            <tr>
              <th scope="col" class="px-4 py-3 font-medium">Mã đơn</th>
              <th scope="col" class="hidden px-4 py-3 font-medium sm:table-cell">Khách</th>
              <th scope="col" class="hidden px-4 py-3 font-medium md:table-cell">Thợ hiện tại</th>
              <th scope="col" class="hidden px-4 py-3 font-medium lg:table-cell">Giờ hẹn</th>
              <th scope="col" class="px-4 py-3 font-medium">Trạng thái</th>
              <th scope="col" class="px-4 py-3"><span class="sr-only">Thao tác</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-ink-100">
            <tr v-for="row in rows" :key="row.id" data-testid="phone-lookup-row">
              <td class="px-4 py-3">
                <span class="font-num font-medium text-ink-900">{{ row.code ?? '—' }}</span>
                <span class="block text-sm text-ink-800 sm:hidden">{{ row.customerName ?? '—' }}</span>
                <span class="block text-xs text-ink-600">
                  Khớp: {{ row.matchedRoles.map((role) => ROLE_LABELS[role]).join(', ') || '—' }}<template v-if="row.maskedPhone"> · <span class="font-num">{{ row.maskedPhone }}</span></template>
                </span>
              </td>
              <td class="hidden px-4 py-3 text-ink-800 sm:table-cell">{{ row.customerName ?? '—' }}</td>
              <td class="hidden px-4 py-3 text-ink-800 md:table-cell">{{ row.currentTechnicianName ?? 'Chưa có' }}</td>
              <td class="hidden whitespace-nowrap px-4 py-3 font-num text-ink-700 lg:table-cell">{{ row.scheduledAt ? formatDateTimeVN(row.scheduledAt) : '—' }}</td>
              <td class="px-4 py-3 text-ink-800">{{ row.status ? orderStatusLabel(row.status) : '—' }}</td>
              <td class="px-4 py-3 text-right">
                <router-link
                  v-if="rowsCurrent"
                  :to="`/console/orders/${encodeURIComponent(row.id)}`"
                  class="inline-flex min-h-11 items-center whitespace-nowrap font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                  :aria-label="`Mở đơn ${row.code ?? ''}`"
                  data-testid="phone-lookup-open"
                >Mở đơn</router-link>
                <span v-else class="inline-flex min-h-11 items-center whitespace-nowrap text-ink-500" aria-hidden="true">Mở đơn</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <ConsolePagination
      v-if="rowsCurrent && !draftChanged && totalPages > 1"
      :page="page"
      :total-pages="totalPages"
      @update:page="onPage"
    />
  </div>
</template>
