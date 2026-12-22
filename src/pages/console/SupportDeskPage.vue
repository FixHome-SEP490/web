<script setup lang="ts">
// V4 W2 /console/support. A Service Manager gets "Hội thoại" (?tab=inbox) next to "Hồ sơ" (?tab=cases). The menu
// opens Hội thoại; an older queue link (scope, type, status, search, page, order) opens Hồ sơ unless it names a tab.
// Admin keeps the case queue exactly as before (read only, no inbox: the inbox is the SM's).
import { computed, ref } from 'vue';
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
const LEGACY_QUEUE_KEYS = ['scope', 'caseType', 'stopOrReplace', 'status', 'q', 'page', 'serviceOrderId'] as const;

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

const casesTotal = ref<number | null>(null);
const unreadThreads = computed(() => {
  const value = work.counter('unreadThreads');
  return value?.state === 'ok' && value.count > 0 ? value.count : null;
});
const tabs = computed(() => [
  {
    key: 'inbox' as const,
    label: 'Hội thoại',
    count: unreadThreads.value,
    ariaLabel: unreadThreads.value ? `Hội thoại, ${unreadThreads.value} kênh chưa đọc` : undefined,
    testId: 'support-tab-inbox',
  },
  { key: 'cases' as const, label: 'Hồ sơ', count: casesTotal.value, testId: 'support-tab-cases' },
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
    <SupportInboxPanel v-if="tab === 'inbox'" />
    <SupportQueuePage v-else embedded @total="casesTotal = $event" />
  </div>
  <SupportQueuePage v-else />
</template>
