<script setup lang="ts">
// The warranty claims of an order as links to their own pages (PO 29/11/2026: order and warranty link to each other).
// SM UAT L05: read again when the page shows another order and when the server announces a warranty change of this
// order (the same live channel the order pages use, so only events this user may receive); a failed read is told
// apart from an order without claims.
import { ref, watch } from 'vue';
import { ordersApi, type WarrantyClaimView } from '../../api/orders.api';
import { getHttpStatus } from '../../api/client';
import { useLiveOrderRefresh } from '../../composables/useLiveOrderRefresh';
import { claimDisplayMeta, warrantyClaimToneClasses } from '../../utils/warranty-claim';
import { formatDateTimeVN } from '../../utils/formatters';

const props = defineProps<{ orderId: string; basePath: string }>();
const claims = ref<WarrantyClaimView[]>([]);
const loading = ref(false);
const failed = ref(false);
/** The first read of the shown order has ended (whatever its outcome); until then the block says it is loading. */
const settled = ref(false);
let latest = 0;

async function load() {
  const orderId = props.orderId;
  const request = ++latest;
  loading.value = true;
  // A failure stays on screen (with "Thử lại" disabled) until the new read ends, so a retry never hides the block.
  try {
    const rows = await ordersApi.getOrderWarrantyClaims(orderId);
    if (request !== latest) return;
    claims.value = Array.isArray(rows) ? rows : [];
    failed.value = false;
  } catch (reason) {
    if (request !== latest) return;
    // Not allowed to read this order's claims: the order page works without this block, as before.
    if ([401, 403, 404].includes(getHttpStatus(reason) ?? 0)) {
      claims.value = [];
      failed.value = false;
    } else failed.value = true;
  } finally {
    if (request === latest) {
      loading.value = false;
      settled.value = true;
    }
  }
}

watch(() => props.orderId, (next, previous) => {
  // Another order: never show the claims of the previous one, even for a moment.
  if (previous !== undefined && next !== previous) {
    claims.value = [];
    failed.value = false;
    settled.value = false;
  }
  void load();
}, { immediate: true });

useLiveOrderRefresh(['warranty'], load, () => props.orderId);
</script>

<template>
  <section
    v-if="claims.length || failed || !settled"
    class="rounded-2xl border border-ink-200/80 bg-white p-4 text-sm shadow-2xs space-y-2"
    data-testid="order-warranty-links"
    :aria-busy="loading ? 'true' : undefined"
  >
    <h2 class="text-base font-semibold text-ink-900">Bảo hành của đơn này</h2>
    <p
      v-if="!settled && !claims.length && !failed"
      role="status"
      class="text-ink-500"
      data-testid="order-warranty-links-loading"
    >
      Đang tải bảo hành của đơn này…
    </p>
    <div
      v-if="failed"
      role="status"
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2.5 text-danger-800"
      data-testid="order-warranty-links-error"
    >
      <span>{{ claims.length ? 'Chưa cập nhật được bảo hành của đơn này, đang hiện dữ liệu trước đó.' : 'Chưa tải được bảo hành của đơn này.' }}</span>
      <button
        type="button"
        class="rounded-lg px-2 py-1 font-medium text-danger-800 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50"
        :disabled="loading"
        @click="load()"
      >
        Thử lại
      </button>
    </div>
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
