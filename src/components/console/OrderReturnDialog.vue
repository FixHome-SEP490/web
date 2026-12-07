<script setup lang="ts">
/**
 * "Xác nhận hoàn trả" of one line. A technician's declaration is a request, so a line with a waiting request is received
 * by reviewing that request (oldest first); a line declared in the ledger (older data) is received through accept-return.
 */
import { computed, ref, watch } from 'vue';
import PartReturnProcessModal from './PartReturnProcessModal.vue';
import PartReturnReviewModal from './PartReturnReviewModal.vue';
import { partRequestsApi, type PartReturnRequestRecord } from '../../api/part-requests.api';
import { userFacingError } from '../../utils/user-facing-error';
import type { PartReturnLineItem } from '../../utils/order-part-returns';

const props = defineProps<{ isOpen: boolean; item: PartReturnLineItem | null; warehouseAllocated?: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'success', payload: { quantity: number; message: string }): void;
}>();

const request = ref<PartReturnRequestRecord | null>(null);
const problem = ref<string | null>(null);
const reviewing = computed(() => !!props.item && props.item.pendingRequestQty > 0);

watch(
  () => [props.isOpen, props.item] as const,
  async ([open, item]) => {
    request.value = null;
    problem.value = null;
    if (!open || !item || item.pendingRequestQty < 1) return;
    try {
      const { data } = await partRequestsApi.getReturnRequests({ status: 'PENDING', orderId: item.raw.orderId, pageSize: 100 });
      request.value = data
        .filter((row) => row.partRequestItemId === item.partRequestItemId)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0] ?? null;
      if (!request.value) problem.value = 'Không thấy yêu cầu đang chờ của linh kiện này. Vui lòng tải lại trang.';
    } catch (err: unknown) {
      problem.value = userFacingError(err, 'Chưa tải được yêu cầu hoàn trả đang chờ.');
    }
  },
  { immediate: true },
);

const handleReviewed = (updated: PartReturnRequestRecord) => emit('success', {
  quantity: updated.acceptedQty,
  message: updated.status === 'REJECTED' ? 'Đã ghi nhận từ chối nhận linh kiện.' : 'Đã ghi nhận số linh kiện đã nhận.',
});
</script>

<template>
  <template v-if="reviewing">
    <PartReturnReviewModal :is-open="isOpen && !!request" :request-row="request" @close="emit('close')" @reviewed="handleReviewed" />
    <div v-if="isOpen && problem" class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4" role="alertdialog" aria-modal="true">
      <div class="w-full max-w-sm space-y-3 rounded-[var(--radius-md)] bg-white p-5 shadow-xl">
        <p class="text-sm text-danger-700" role="alert">{{ problem }}</p>
        <button type="button" class="text-sm font-semibold text-brand-700 underline" @click="emit('close')">Đóng</button>
      </div>
    </div>
  </template>
  <PartReturnProcessModal v-else :is-open="isOpen" :item="item" :warehouse-allocated="warehouseAllocated" @close="emit('close')" @success="(payload) => emit('success', payload)" />
</template>
