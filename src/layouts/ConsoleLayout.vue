<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { AppSidebar } from '../components';
import { chatSocketService } from '../services/chat-socket.service';
import NotificationBellDropdown from '../components/notifications/NotificationBellDropdown.vue';
import {
  consoleNavigation,
  consoleRoleLabels,
  type ConsoleRole,
} from '../components/console/console-navigation';
import type { WorkCounterKey } from '../api/sm-console.api';
import { useWorkSummary, useWorkSummaryDriver, workBadge } from '../composables/useWorkSummary';

const route = useRoute();
const authStore = useAuthStore();

const role = computed(() => authStore.userRole);
// V4 W1: three kinds of badge, each from its own counter (unread threads, profile reviews, return requests);
// never summed across kinds, hidden at 0 and never "0" when a counter failed.
const BADGE_SOURCES: Record<string, { key: WorkCounterKey; noun: string }> = {
  '/console/support': { key: 'unreadThreads', noun: 'hội thoại chưa đọc' },
  '/console/admin/profile-reviews': { key: 'pendingProfileReviews', noun: 'hồ sơ chờ duyệt' },
  '/console/directory/technicians': { key: 'pendingReturns', noun: 'yêu cầu quay lại' },
  '/console/warranty': { key: 'pendingWarrantyClaims', noun: 'yêu cầu bảo hành cần xử lý' },
};
useWorkSummaryDriver();
const work = useWorkSummary();
const navigation = computed(() => consoleNavigation(role.value, authStore.permissions).map((group) => ({
  ...group,
  items: group.items.map((item) => {
    const source = BADGE_SOURCES[item.path];
    if (!source || !work.available.value) return item;
    const badge = workBadge(work.counter(source.key));
    if (!badge) return item;
    return { ...item, badge: badge.text, badgeTone: badge.tone, badgeLabel: `${badge.label} ${source.noun}` };
  }),
})));
const roleLabel = computed(() => consoleRoleLabels[role.value as ConsoleRole] ?? '');

// Console screens follow changes live too (part counters, orders, warranty): the same socket
// the customer and technician use; the server sends staff only ids and states.
watch(
  () => authStore.token,
  (token) => { if (token) void chatSocketService.connect(token); },
  { immediate: true },
);

// Browser tab follows the page: "{Tiêu đề} | FixHome".
watch(
  () => route.meta?.title,
  (title) => {
    if (typeof document !== 'undefined') document.title = title ? `${String(title)} | FixHome` : 'FixHome';
  },
  { immediate: true },
);
</script>

<template>
  <div class="min-h-screen flex bg-transparent text-ink-900">
    <AppSidebar :navigation="navigation" />

    <div class="flex-1 flex flex-col min-w-0">
      <header class="sticky top-0 z-40 flex h-14 items-center justify-end gap-4 border-b border-ink-200 bg-white px-6 lg:px-8">
        <NotificationBellDropdown />
        <span v-if="roleLabel" class="hidden whitespace-nowrap text-sm font-medium text-ink-600 sm:inline">{{ roleLabel }}</span>
      </header>

      <!-- Console content: max 1440px wide -->
      <main class="flex-1 w-full max-w-360 mx-auto p-6 lg:p-8">
        <router-view />
      </main>
    </div>
  </div>
</template>
