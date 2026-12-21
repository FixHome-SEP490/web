<script setup lang="ts">
// V4 W1 /console: a Service Manager lands on "Việc cần làm" (?tab=work, default) with "Tổng quan số liệu"
// (?tab=overview) next to it; the overview is the previous dashboard unchanged. Admin keeps the dashboard only.
import { computed } from 'vue';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import SmWorkPanel from '../../components/console/SmWorkPanel.vue';
import ConsoleDashboard from './ConsoleDashboard.vue';
import { useQueryChoice } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();
// The work tab needs the SM inbox read; an SM without it, and Admin, see the overview as before.
const hasWork = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission('support:read_all'));
const tab = useQueryChoice('tab', ['work', 'overview'] as const, 'work');
const tabs = [
  { key: 'work' as const, label: 'Việc cần làm', testId: 'home-tab-work' },
  { key: 'overview' as const, label: 'Tổng quan số liệu', testId: 'home-tab-overview' },
];
</script>

<template>
  <div v-if="hasWork" class="mx-auto max-w-7xl space-y-5 pb-12" data-testid="console-home">
    <ConsolePageHeader class="animate-slide-up" title="Trang chủ" />
    <ConsoleTabs v-model="tab" :tabs="tabs" aria-label="Trang chủ" />
    <SmWorkPanel v-if="tab === 'work'" />
    <ConsoleDashboard v-else embedded />
  </div>
  <ConsoleDashboard v-else />
</template>
