<script setup lang="ts">
// V4 W2 /console/support. A Service Manager gets "Hội thoại" (?tab=inbox) next to "Hồ sơ" (?tab=cases). The menu
// opens Hội thoại; an older queue link (scope, type, status, search, page, order) opens Hồ sơ unless it names a tab.
// Admin keeps the case queue exactly as before (read only, no inbox: the inbox is the SM's).
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Search } from 'lucide-vue-next';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import SupportInboxPanel from '../../components/support/SupportInboxPanel.vue';
import SupportQueuePage from './SupportQueuePage.vue';
import { useQueryState } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';
import { useWorkSummary } from '../../composables/useWorkSummary';

type DeskTab = 'inbox' | 'cases';
const LEGACY_QUEUE_KEYS = ['scope', 'caseType', 'stopOrReplace', 'status', 'caseScope', 'category', 'q', 'page', 'serviceOrderId'] as const;

const route = useRoute();
const auth = useAuthStore();
const work = useWorkSummary();
const hasInbox = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:read_all'));

const tab = useQueryState<DeskTab>(
  'tab',
  (raw) => {
    if (raw === 'inbox' || raw === 'cases') return raw;
    const query = route?.query ?? {};
    return LEGACY_QUEUE_KEYS.some((key) => query[key] !== undefined) ? 'cases' : 'inbox';
  },
  // Always written once chosen, so the address says which view it is.
  (value) => value,
);

// F07: two different numbers, never mixed: conversations with unread messages, and cases whose turn it is
// (the work summary's actionableCases). A counter that could not be read says so instead of showing nothing.
const countOf = (key: 'unreadThreads' | 'actionableCases') => {
  const value = work.counter(key);
  if (value?.state === 'unavailable') return 'unavailable' as const;
  return value?.state === 'ok' && value.count > 0 ? value.count : null;
};
const unreadThreads = computed(() => countOf('unreadThreads'));
const actionableCases = computed(() => countOf('actionableCases'));
const countsUnavailable = computed(() => unreadThreads.value === 'unavailable' || actionableCases.value === 'unavailable');
const tabs = computed(() => [
  {
    key: 'inbox' as const,
    label: 'Hội thoại',
    count: typeof unreadThreads.value === 'number' ? unreadThreads.value : null,
    ariaLabel: typeof unreadThreads.value === 'number' ? `Hội thoại, ${unreadThreads.value} kênh chưa đọc`
      : unreadThreads.value === 'unavailable' ? 'Hội thoại, chưa tải được số chưa đọc' : undefined,
    testId: 'support-tab-inbox',
  },
  {
    key: 'cases' as const,
    label: 'Hồ sơ',
    count: typeof actionableCases.value === 'number' ? actionableCases.value : null,
    ariaLabel: typeof actionableCases.value === 'number' ? `Hồ sơ, ${actionableCases.value} ca đến lượt xử lý`
      : actionableCases.value === 'unavailable' ? 'Hồ sơ, chưa tải được số ca đến lượt' : undefined,
    testId: 'support-tab-cases',
  },
]);
</script>

<template>
  <div v-if="hasInbox" class="space-y-5" data-testid="support-desk">
    <ConsolePageHeader class="animate-slide-up" title="Hỗ trợ" artwork-src="/images/ui/console-support-desk.png">
      <template #actions>
        <router-link
          to="/console/orders"
          data-testid="support-find-order"
          class="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white px-3.5 text-sm font-medium text-ink-800 shadow-(--shadow-e1) hover:bg-ink-25 focus-visible:ring-2 focus-visible:ring-brand-500"
        ><Search :size="16" aria-hidden="true" />Tìm đơn · Ghi nhận cuộc gọi</router-link>
      </template>
    </ConsolePageHeader>
    <ConsoleTabs v-model="tab" :tabs="tabs" aria-label="Hỗ trợ" />
    <p v-if="countsUnavailable" class="text-xs text-ink-600" role="status" data-testid="support-counts-unavailable">Chưa tải được số hội thoại chưa đọc hoặc số ca đến lượt. Danh sách bên dưới vẫn dùng được.</p>
    <p v-else-if="typeof unreadThreads === 'number' || typeof actionableCases === 'number'" class="sr-only">Số cạnh "Hội thoại" là kênh chưa đọc và yêu cầu mới chưa có người nhận; số cạnh "Hồ sơ" là ca đến lượt bạn xử lý.</p>
    <SupportInboxPanel v-if="tab === 'inbox'" />
    <SupportQueuePage v-else embedded />
  </div>
  <SupportQueuePage v-else />
</template>
