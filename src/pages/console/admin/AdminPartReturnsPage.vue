<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import ConsoleTabs from '../../../components/console/ConsoleTabs.vue';
import ConsoleTitleArtwork from '../../../components/console/ConsoleTitleArtwork.vue';
import PartReturnRequestsBoard from '../../../components/console/PartReturnRequestsBoard.vue';
import PartReturnViolationsBoard from '../../../components/console/PartReturnViolationsBoard.vue';
import { partRequestsApi } from '../../../api/part-requests.api';

type Tab = 'history' | 'violations';

const tab = ref<Tab>('history');
const visited = reactive<Record<Tab, boolean>>({
  history: true,
  violations: false,
});
watch(tab, (next) => {
  visited[next] = true;
});

const pendingCount = ref<number | null>(null);
const openViolationsCount = ref<number | null>(null);

const tabs = () => [
  { key: 'history' as const, label: 'Lịch sử hoàn trả (Tất cả kho)', count: pendingCount.value },
  { key: 'violations' as const, label: 'Vi phạm & Bồi hoàn', count: openViolationsCount.value },
];

onMounted(() => {
  if (typeof partRequestsApi.getPartReturnViolations === 'function') {
    void partRequestsApi.getPartReturnViolations({ page: 1, pageSize: 1 }).then((res) => {
      if (openViolationsCount.value === null && res?.summary) {
        openViolationsCount.value = res.summary.openCount;
      }
    }).catch(() => undefined);
  }
});
</script>

<template>
  <div class="space-y-5">
    <header class="animate-slide-up flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-part-returns.png" />
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-ink-900">Hoàn trả linh kiện</h1>
          <p class="text-xs text-ink-500 sm:text-sm">Giám sát lịch sử hoàn trả và vi phạm bồi hoàn trên tất cả kho.</p>
        </div>
      </div>

      <span class="whitespace-nowrap rounded-full border border-ink-200 bg-white px-3.5 py-1 text-xs font-medium text-ink-600 shadow-2xs">
        Chế độ chỉ đọc
      </span>
    </header>

    <ConsoleTabs v-model="tab" class="animate-slide-up-delay-1" :tabs="tabs()" aria-label="Giám sát hoàn trả linh kiện" />
    <PartReturnRequestsBoard
      v-if="visited.history"
      v-show="tab === 'history'"
      :active="tab === 'history'"
      @pending-count="pendingCount = $event"
    />
    <PartReturnViolationsBoard
      v-if="visited.violations"
      v-show="tab === 'violations'"
      :active="tab === 'violations'"
      @open-count="openViolationsCount = $event"
    />
  </div>
</template>
