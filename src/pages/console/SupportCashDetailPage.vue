<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { FhButton, FhSkeleton, FhStatusPill } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import SupportCaseContext from '../../components/console/SupportCaseContext.vue';
import { supportCasesApi, type SupportCaseDetail } from '../../api/support-cases.api';
import {
  formatSupportDate,
  supportQueueHref,
  isCashCase,
  supportCaseStatusLabels,
  supportCaseTypeLabels,
} from './support-cases.utils';

const route = useRoute();
// "Yêu cầu hỗ trợ" goes back to the filters and page the case was opened from (A03); deep links go to the plain queue.
const queueBackTo = computed(() => supportQueueHref(route.query.queue));
const queueCarry = computed(() => typeof route.query.queue === 'string' ? { queue: route.query.queue } : {});
const router = useRouter();
const caseId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const supportCase = ref<SupportCaseDetail | null>(null);
const loading = ref(true);
const error = ref(false);
let latestRequest = 0;

async function loadCase(id: string) {
  const requestId = ++latestRequest;
  supportCase.value = null;
  loading.value = true;
  error.value = false;
  try {
    const detail = await supportCasesApi.getCase(id);
    // A slower response for case A must never replace case B after navigation.
    if (requestId !== latestRequest || caseId.value !== id) return;
    if (detail.id !== id) throw new Error('Unexpected support case');
    supportCase.value = detail;
  } catch {
    if (requestId !== latestRequest) return;
    error.value = true;
  } finally {
    if (requestId === latestRequest) loading.value = false;
  }
}

watch(caseId, (id) => {
  if (id) void loadCase(id);
  else {
    ++latestRequest;
    supportCase.value = null;
    loading.value = false;
  }
}, { immediate: true });
</script>

<template>
  <!-- Đối soát tiền mặt, chỉ đọc: kết quả ghi ở trang chi tiết yêu cầu (có bước xác nhận). -->
  <div class="mx-auto max-w-5xl space-y-6 pb-12">
    <div v-if="loading" class="space-y-4" aria-busy="true">
      <FhSkeleton height="14px" width="140px" />
      <FhSkeleton height="28px" width="320px" />
      <FhSkeleton height="96px" :count="2" rounded="md" />
    </div>

    <template v-else-if="error">
      <ConsolePageHeader title="Đối soát tiền mặt" :back-to="queueBackTo" back-label="Yêu cầu hỗ trợ" />
      <ConsoleLoadError @retry="loadCase(caseId)" />
    </template>

    <template v-else-if="supportCase">
      <ConsolePageHeader class="animate-slide-up" :title="supportCaseTypeLabels[supportCase.caseType]" :back-to="queueBackTo" back-label="Yêu cầu hỗ trợ">
        <template #badges>
          <FhStatusPill :status="supportCase.status" :label="supportCaseStatusLabels[supportCase.status]" />
        </template>
        <template #meta>
          <p class="mt-2 max-w-3xl text-sm text-ink-700 text-pretty">{{ supportCase.reason }}</p>
          <p class="mt-1 whitespace-nowrap font-num text-sm text-ink-500">Tạo lúc {{ formatSupportDate(supportCase.createdAt) }}</p>
        </template>
        <template #actions>
          <FhButton size="sm" @click="router.push({ path: `/console/support/${encodeURIComponent(supportCase.id)}`, query: queueCarry })">
            Xử lý yêu cầu
          </FhButton>
        </template>
      </ConsolePageHeader>

      <p
        v-if="!isCashCase(supportCase.caseType)"
        class="animate-slide-up-delay-1 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800"
        role="status"
      >
        Yêu cầu này không phải tranh chấp tiền mặt.
      </p>

      <SupportCaseContext
        v-if="supportCase.serviceOrder || supportCase.invoice || supportCase.cashSettlement || supportCase.booking"
        class="animate-slide-up-delay-1"
        :support-case="supportCase"
      />
      <p v-else class="animate-slide-up-delay-1 text-sm text-ink-500">Chưa có thông tin đơn, hoá đơn hay tiền mặt.</p>
    </template>
  </div>
</template>
