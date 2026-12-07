<script setup lang="ts">
/**
 * Hoàn trả linh kiện (FixHome Console)
 * Quản lý yêu cầu & lịch sử hoàn trả (Lightweight), linh kiện đang giữ, vi phạm quá hạn và bảo hành.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import ConsoleTitleArtwork from '../../components/console/ConsoleTitleArtwork.vue';
import FaultyPartsBoard from '../../components/console/FaultyPartsBoard.vue';
import PartReturnRequestsBoard from '../../components/console/PartReturnRequestsBoard.vue';
import PartReturnViolationsBoard from '../../components/console/PartReturnViolationsBoard.vue';
import PartReturnsQueue from '../../components/console/PartReturnsQueue.vue';
import { partRequestsApi } from '../../api/part-requests.api';
import { useAuthStore } from '../../stores/auth';

type Tab = 'requests' | 'unused' | 'violations' | 'faulty';

const auth = useAuthStore();
const isAdmin = computed(() => auth.hasRole('ADMIN'));
const canOperate = computed(() => auth.hasRole('SERVICE_MANAGER'));
const tab = ref<Tab>('unused');
const visited = reactive<Record<Tab, boolean>>({
  unused: true,
  requests: false,
  violations: false,
  faulty: false,
});
watch(tab, (next) => {
  visited[next] = true;
});

const pendingRequestsCount = ref<number | null>(null);
const custodyCount = ref<number | null>(null);
const openViolationsCount = ref<number | null>(null);

const tabs = () => [
  { key: 'unused' as const, label: 'Linh kiện đang giữ', count: custodyCount.value },
  { key: 'requests' as const, label: isAdmin.value ? 'Lịch sử hoàn trả' : 'Yêu cầu & Lịch sử hoàn trả', count: pendingRequestsCount.value },
  { key: 'violations' as const, label: 'Vi phạm & Bồi hoàn', count: openViolationsCount.value },
  { key: 'faulty' as const, label: 'Linh kiện hỏng bảo hành' },
];

onMounted(() => {
  const seedCounts: Promise<void>[] = [];
  if (typeof partRequestsApi.getReturnRequests === 'function') {
    seedCounts.push(
      partRequestsApi.getReturnRequests({ page: 1, pageSize: 1 }).then((res) => {
        if (pendingRequestsCount.value === null && res?.summary) {
          pendingRequestsCount.value = res.summary.pendingCount;
        }
      }).catch(() => undefined),
    );
  }
  if (typeof partRequestsApi.getPartReturnViolations === 'function') {
    seedCounts.push(
      partRequestsApi.getPartReturnViolations({ page: 1, pageSize: 1 }).then((res) => {
        if (openViolationsCount.value === null && res?.summary) {
          openViolationsCount.value = res.summary.openCount;
        }
      }).catch(() => undefined),
    );
  }
  if (seedCounts.length) void Promise.allSettled(seedCounts);
});
</script>

<template>
  <div class="space-y-5">
    <header class="animate-slide-up flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-part-returns.png" />
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-ink-900">Hoàn trả linh kiện</h1>
          <p class="text-xs text-ink-500 sm:text-sm">
            {{ isAdmin && !canOperate
              ? 'Theo dõi linh kiện đang giữ, lịch sử hoàn trả, vi phạm và bảo hành linh kiện trên hệ thống.'
              : 'Quản lý linh kiện đang giữ, xác nhận hoàn trả, theo dõi vi phạm và linh kiện hỏng bảo hành.' }}
          </p>
        </div>
      </div>

      <span
        v-if="!canOperate"
        class="whitespace-nowrap rounded-full border border-ink-200 bg-white px-3.5 py-1 text-xs font-medium text-ink-600 shadow-2xs"
        title="Xác nhận nhận hoàn trả do quản lý dịch vụ thực hiện."
      >
        Chế độ chỉ đọc
      </span>
    </header>

    <ConsoleTabs
      v-model="tab"
      class="animate-slide-up-delay-1"
      :tabs="tabs()"
      aria-label="Loại hoàn trả linh kiện"
    />

    <PartReturnsQueue
      v-show="tab === 'unused'"
      :active="tab === 'unused'"
      @count="custodyCount = $event"
    />
    <PartReturnRequestsBoard
      v-if="visited.requests"
      v-show="tab === 'requests'"
      :active="tab === 'requests'"
      @pending-count="pendingRequestsCount = $event"
    />
    <PartReturnViolationsBoard
      v-if="visited.violations"
      v-show="tab === 'violations'"
      :active="tab === 'violations'"
      @open-count="openViolationsCount = $event"
    />
    <FaultyPartsBoard
      v-if="visited.faulty"
      v-show="tab === 'faulty'"
      :active="tab === 'faulty'"
    />
  </div>
</template>
