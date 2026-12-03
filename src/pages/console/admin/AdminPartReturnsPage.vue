<script setup lang="ts">
import { ref } from 'vue';
import ConsoleTabs from '../../../components/console/ConsoleTabs.vue';
import PartReturnRequestsBoard from '../../../components/console/PartReturnRequestsBoard.vue';
import PartReturnViolationsBoard from '../../../components/console/PartReturnViolationsBoard.vue';

type Tab = 'history' | 'violations';

const tab = ref<Tab>('history');
const pendingCount = ref<number | null>(null);
const openViolationsCount = ref<number | null>(null);

const tabs = () => [
  { key: 'history' as const, label: 'Lịch sử hoàn trả (Tất cả kho)', count: pendingCount.value },
  { key: 'violations' as const, label: 'Vi phạm & Bồi hoàn', count: openViolationsCount.value },
];
</script>

<template>
  <div class="space-y-5">
    <ConsoleTabs v-model="tab" :tabs="tabs()" aria-label="Giám sát hoàn trả linh kiện" />
    <PartReturnRequestsBoard v-if="tab === 'history'" @pending-count="pendingCount = $event" />
    <PartReturnViolationsBoard v-if="tab === 'violations'" @open-count="openViolationsCount = $event" />
  </div>
</template>
