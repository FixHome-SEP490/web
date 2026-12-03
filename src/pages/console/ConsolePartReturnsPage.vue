<script setup lang="ts">
/**
 * Hoàn trả linh kiện (FixHome Console)
 * Quản lý yêu cầu & lịch sử hoàn trả (Lightweight), linh kiện đang giữ, vi phạm quá hạn và bảo hành.
 */
import { computed, ref } from 'vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import FaultyPartsBoard from '../../components/console/FaultyPartsBoard.vue';
import PartReturnRequestsBoard from '../../components/console/PartReturnRequestsBoard.vue';
import PartReturnViolationsBoard from '../../components/console/PartReturnViolationsBoard.vue';
import PartReturnsQueue from '../../components/console/PartReturnsQueue.vue';
import { useAuthStore } from '../../stores/auth';

type Tab = 'requests' | 'unused' | 'violations' | 'faulty';

const auth = useAuthStore();
const isAdmin = computed(() => auth.hasRole('ADMIN'));
const tab = ref<Tab>('unused');
const pendingRequestsCount = ref<number | null>(null);
const custodyCount = ref<number | null>(null);
const openViolationsCount = ref<number | null>(null);

const tabs = () => [
  { key: 'unused' as const, label: 'Linh kiện đang giữ', count: custodyCount.value },
  { key: 'requests' as const, label: isAdmin.value ? 'Lịch sử hoàn trả' : 'Yêu cầu & Lịch sử hoàn trả', count: pendingRequestsCount.value },
  { key: 'violations' as const, label: 'Vi phạm & Bồi hoàn', count: openViolationsCount.value },
  { key: 'faulty' as const, label: 'Linh kiện hỏng bảo hành' },
];
</script>

<template>
  <div class="space-y-5">
    <ConsoleTabs v-model="tab" :tabs="tabs()" aria-label="Loại hoàn trả linh kiện" />
    <PartReturnsQueue v-show="tab === 'unused'" @count="custodyCount = $event" />
    <PartReturnRequestsBoard v-if="tab === 'requests'" @pending-count="pendingRequestsCount = $event" />
    <PartReturnViolationsBoard v-if="tab === 'violations'" @open-count="openViolationsCount = $event" />
    <FaultyPartsBoard v-if="tab === 'faulty'" />
  </div>
</template>
