<script setup lang="ts">
// What the technician promised for each part used on the order. FixHome warrants labour only; this is the technician's own promise.
import { ref, watch } from 'vue';
import { ordersApi } from '../../api/orders.api';
import { partWarrantyLabel } from '../../utils/part-warranty';

const props = defineProps<{ orderId: string }>();
const parts = ref<{ id: string; name: string; quantity: number; label: string }[]>([]);

watch(() => props.orderId, async (id) => {
  parts.value = [];
  if (!id) return;
  try {
    const rows = await ordersApi.getPartDeclarations(id);
    parts.value = rows
      .filter((part) => part.status !== 'not_used')
      .map((part) => ({ id: part.id, name: part.name, quantity: part.quantity, label: partWarrantyLabel(part) ?? 'Khách cung cấp' }));
  } catch {
    // The block is extra information: a failed read must not disturb the bill.
  }
}, { immediate: true });
</script>

<template>
  <div v-if="parts.length" class="border-t border-ink-100 px-5 py-4 sm:px-6" data-testid="order-parts-commitments">
    <h3 class="text-sm font-semibold text-ink-900">Linh kiện và cam kết của thợ</h3>
    <ul class="mt-2 space-y-1 text-sm text-ink-700">
      <li v-for="part in parts" :key="part.id" class="flex flex-wrap justify-between gap-2"><span>{{ part.name }} × {{ part.quantity }}</span><span class="text-ink-600">{{ part.label }}</span></li>
    </ul>
    <p class="mt-2 text-xs text-ink-600">FixHome chỉ bảo hành tiền công. Cam kết linh kiện là của thợ, dùng để đối chiếu khi có tranh chấp.</p>
  </div>
</template>
