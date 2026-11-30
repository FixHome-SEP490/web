<script setup lang="ts">
// The warranty claims of an order as links to their own pages (PO 29/11/2026: order and warranty link to each other).
import { onMounted, ref } from 'vue';
import { ordersApi, type WarrantyClaimView } from '../../api/orders.api';
import { claimDisplayMeta, warrantyClaimToneClasses } from '../../utils/warranty-claim';
import { formatDateTimeVN } from '../../utils/formatters';

const props = defineProps<{ orderId: string; basePath: string }>();
const claims = ref<WarrantyClaimView[]>([]);

onMounted(async () => {
  try {
    claims.value = await ordersApi.getOrderWarrantyClaims(props.orderId);
  } catch {
    /* the order page works without this block */
  }
});
</script>

<template>
  <section v-if="claims.length" class="rounded-2xl border border-ink-200/80 bg-white p-4 text-sm shadow-2xs space-y-2" data-testid="order-warranty-links">
    <h2 class="text-base font-semibold text-ink-900">Bảo hành của đơn này</h2>
    <router-link
      v-for="claim in claims"
      :key="claim.id"
      :to="`${basePath}/${claim.id}`"
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2.5 hover:bg-ink-50/70"
    >
      <span class="inline-flex h-7 items-center rounded-lg px-2.5 text-sm font-medium" :class="warrantyClaimToneClasses[claimDisplayMeta(claim).tone]">{{ claimDisplayMeta(claim).label }}</span>
      <span class="text-ink-600">Gửi lúc {{ formatDateTimeVN(claim.submittedAt) }}</span>
    </router-link>
  </section>
</template>
