<script setup lang="ts">
// V4 W1 "Việc cần làm": what is the Service Manager's turn right now. Short rows that open the right case or the
// right filtered list; nothing here claims, reads or changes anything. Each counter has its own state: a counter
// that failed says so (never 0), a counter the role cannot read is not shown.
import { computed, onMounted } from 'vue';
import { ArrowRight, ClipboardCheck, FolderOpen, MessagesSquare, Search, UserRoundCheck } from 'lucide-vue-next';
import type { Component } from 'vue';
import type { WorkCounterKey, WorkItem } from '../../api/sm-console.api';
import { useWorkSummary } from '../../composables/useWorkSummary';
import { formatDateTimeVN } from '../../utils/formatters';

const work = useWorkSummary();

interface CounterCard {
  key: WorkCounterKey;
  label: string;
  hint: string;
  to: string;
  icon: Component;
}

const CARDS: CounterCard[] = [
  { key: 'unreadThreads', label: 'Hội thoại', hint: 'kênh chưa đọc', to: '/console/support?tab=inbox&iunread=1', icon: MessagesSquare },
  { key: 'actionableCases', label: 'Hồ sơ', hint: 'đến lượt bạn', to: '/console/support?tab=cases&scope=actionable', icon: FolderOpen },
  { key: 'pendingProfileReviews', label: 'Duyệt hồ sơ', hint: 'chờ duyệt', to: '/console/admin/profile-reviews?card=WAITING_SKILL', icon: ClipboardCheck },
  { key: 'pendingReturns', label: 'Xin quay lại', hint: 'chờ quyết định', to: '/console/directory/technicians?tab=cooperation&cstate=EXITED&creturn=REQUESTED', icon: UserRoundCheck },
];

const cards = computed(() => CARDS
  .map((card) => ({ ...card, value: work.counter(card.key) }))
  // Hidden: this role cannot read that source.
  .filter((card) => card.value?.state !== 'hidden'));

const items = computed(() => work.summary.value?.items ?? []);
const firstLoad = computed(() => !work.summary.value && !work.failed.value);

function itemLink(item: WorkItem): string {
  if (item.kind === 'SUPPORT_CASE') return `/console/support/${encodeURIComponent(item.refs.caseId!)}`;
  if (item.kind === 'RETURN_REQUEST') {
    // V5: the exact technician, exit and request; the tab checks they are still current before any decision.
    const query = new URLSearchParams({ tab: 'cooperation', cstate: 'EXITED', creturn: 'REQUESTED' });
    if (item.refs.technicianId) query.set('ctech', item.refs.technicianId);
    if (item.refs.episodeId) query.set('cepisode', item.refs.episodeId);
    if (item.refs.returnRequestId) query.set('creq', item.refs.returnRequestId);
    return `/console/directory/technicians?${query.toString()}`;
  }
  // The exact profile when the server named it; the review page still checks access when it reads it.
  return item.refs.technicianId
    ? `/console/admin/profile-reviews?technicianId=${encodeURIComponent(item.refs.technicianId)}`
    : '/console/admin/profile-reviews';
}
/** The verb of each row says what opens, instead of the same "Mở" everywhere. */
function itemVerb(item: WorkItem): string {
  if (item.kind === 'SUPPORT_CASE') return 'Mở hồ sơ';
  if (item.kind === 'RETURN_REQUEST') return 'Xem yêu cầu';
  return 'Duyệt';
}
const updatedAt = computed(() => work.summary.value?.generatedAt ?? null);

function isOverdue(item: WorkItem): boolean {
  return !!item.dueAt && Date.parse(item.dueAt) < Date.now();
}

onMounted(() => { void work.refresh(); });
</script>

<template>
  <div class="space-y-5" data-testid="sm-work-panel">
    <section
      class="rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e1)"
      aria-labelledby="sm-work-turn-title"
    >
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-3">
        <h2 id="sm-work-turn-title" class="text-base font-semibold text-ink-900">Đến lượt bạn</h2>
        <router-link
          to="/console/orders"
          class="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white px-3.5 text-sm font-medium text-ink-800 hover:bg-ink-25 focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="sm-work-find-order"
        ><Search :size="16" aria-hidden="true" />Tìm đơn</router-link>
      </div>

      <div v-if="firstLoad" class="space-y-2 px-5 py-4" aria-busy="true" data-testid="sm-work-loading">
        <span class="sr-only">Đang tải việc cần làm…</span>
        <div v-for="n in 3" :key="n" class="h-10 animate-pulse rounded-lg bg-ink-100 motion-reduce:animate-none" />
      </div>
      <div v-else-if="work.failed.value" role="alert" class="flex flex-wrap items-center gap-x-3 px-5 py-4 text-sm text-ink-700" data-testid="sm-work-error">
        Chưa tải được dữ liệu.
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" @click="work.refresh()">Thử lại</button>
      </div>
      <p v-else-if="items.length === 0" class="px-5 py-6 text-sm text-ink-600" data-testid="sm-work-empty">Không có việc nào đến lượt bạn.</p>
      <ul v-else class="divide-y divide-ink-100" data-testid="sm-work-items">
        <li
          v-for="item in items"
          :key="`${item.kind}:${item.refs.caseId ?? item.refs.returnRequestId ?? item.refs.technicianId}`"
          class="flex items-center gap-x-4 px-5 py-3"
          data-testid="sm-work-item"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium text-ink-900">{{ item.label }}</span>
            <!-- One reason per row; the deadline sits under it so the name and the link keep their room. -->
            <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-600">
              <span>{{ item.reason }}</span>
              <span v-if="isOverdue(item)" class="rounded-full border border-warning-200 bg-warning-50 px-2 py-0.5 font-medium text-warning-800" data-testid="sm-work-overdue">Quá hạn</span>
              <span v-else-if="item.dueAt" class="whitespace-nowrap font-num">Hạn {{ formatDateTimeVN(item.dueAt) }}</span>
            </span>
          </span>
          <router-link
            :to="itemLink(item)"
            class="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
            :aria-label="`${itemVerb(item)}: ${item.label}`"
            data-testid="sm-work-item-open"
          >{{ itemVerb(item) }}<ArrowRight :size="14" aria-hidden="true" /></router-link>
        </li>
      </ul>
      <p v-if="updatedAt && !work.failed.value" class="flex flex-wrap items-center gap-x-3 border-t border-ink-100 px-5 py-2 text-xs text-ink-500" data-testid="sm-work-updated">
        <span>Lần cập nhật gần nhất <time class="font-num" :datetime="updatedAt">{{ formatDateTimeVN(updatedAt) }}</time></span>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" :disabled="work.loading.value" @click="work.refresh()">Tải lại</button>
      </p>
    </section>

    <nav aria-label="Nhóm việc" class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="sm-work-counters">
      <router-link
        v-for="card in cards"
        :key="card.key"
        :to="card.to"
        class="flex min-h-11 items-center gap-3 rounded-[var(--radius-md)] border border-ink-200 bg-white px-4 py-3 shadow-(--shadow-e1) transition-colors hover:border-brand-200 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        :data-testid="`sm-work-counter-${card.key}`"
      >
        <component :is="card.icon" class="size-5 shrink-0 text-brand-600" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold text-ink-900">{{ card.label }}</span>
          <span v-if="card.value?.state === 'ok'" class="block text-xs text-ink-600">
            <span class="font-num text-base font-semibold text-ink-900">{{ card.value.count }}</span> {{ card.hint }}
          </span>
          <span v-else-if="card.value?.state === 'unavailable'" class="block text-xs text-warning-800" :data-testid="`sm-work-counter-unavailable-${card.key}`">Chưa tải được</span>
          <span v-else class="block text-xs text-ink-500">Đang tải…</span>
        </span>
        <ArrowRight class="size-4 shrink-0 text-ink-400" aria-hidden="true" />
      </router-link>
    </nav>
  </div>
</template>
