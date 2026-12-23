<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Wallet } from 'lucide-vue-next';
import FhMoney from '../FhMoney.vue';
import { smFinanceTraceApi, type FinanceTraceWarrantyClaim } from '../../api/sm-finance-trace.api';

const props = defineProps<{ orderId: string; claimId: string; accessToken: string | null; sessionKey: string; canRead: boolean; /** Changes whenever the claim's status, refund or handovers change, so the money is read again. */ refreshKey?: string }>();

const kindLabels: Record<string, string> = {
  handover_advance: 'Tạm ứng công thu từ thợ cũ', handover_refund: 'Hoàn tạm ứng cho thợ cũ', replacement_payout: 'Trả thợ mới (công và linh kiện)',
  replacement_visit: 'Phí đi lại trả thợ mới', unfixed_charge: 'Trừ thợ gốc do không khắc phục được', parts_charge: 'Trừ ví thợ gốc phần linh kiện (theo tiền thợ nhận)',
};
const directionLabels: Record<string, string> = { credit: 'Cộng ví', debit: 'Trừ ví' };
const claim = ref<FinanceTraceWarrantyClaim | null>(null);
const failed = ref(false);
const loading = ref(false);
let controller: AbortController | null = null;
const covered = computed(() => claim.value?.handovers.reduce((sum, h) => sum + (h.platformCoveredAmount ?? 0), 0) ?? 0);

async function load() {
  controller?.abort();
  claim.value = null; failed.value = false;
  if (!props.canRead || !props.accessToken) return;
  const own = new AbortController();
  controller = own;
  loading.value = true;
  try {
    const trace = await smFinanceTraceApi.get(props.orderId, { accessToken: props.accessToken, signal: own.signal }, false);
    if (controller === own) claim.value = trace.warranty.claims.find((c) => c.id === props.claimId) ?? null;
  } catch {
    if (controller === own) failed.value = true;
  } finally {
    if (controller === own) loading.value = false;
  }
}
watch(() => [props.orderId, props.claimId, props.sessionKey, props.canRead, props.refreshKey] as const, () => { void load(); }, { immediate: true });
onUnmounted(() => controller?.abort());
</script>

<template>
  <section v-if="canRead" class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs" data-testid="warranty-money-block">
    <h2 class="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-900"><Wallet :size="15" class="text-ink-500" aria-hidden="true" /> Dòng tiền của yêu cầu</h2>
    <p v-if="loading" class="text-sm text-ink-500" role="status">Đang tải…</p>
    <p v-else-if="failed" class="text-sm text-ink-600" role="alert">Chưa tải được dòng tiền của yêu cầu.</p>
    <p v-else-if="!claim" class="text-sm text-ink-500">Chưa có khoản tiền nào gắn với yêu cầu này.</p>
    <template v-else>
      <ul v-if="claim.handovers.length" class="mb-2 space-y-1 text-xs text-ink-700">
        <li v-for="h in claim.handovers" :key="h.sequence ?? 0">Lần giao {{ h.sequence }}: tạm ứng <FhMoney v-if="h.advanceAmount !== null" :amount="h.advanceAmount" />{{ h.refundedAt ? ' (đã hoàn)' : h.charged ? '' : ' (không thu)' }}</li>
      </ul>
      <ul v-if="claim.walletTransactions.length" class="space-y-1 text-sm">
        <li v-for="t in claim.walletTransactions" :key="t.id" class="flex flex-wrap justify-between gap-2"><span>{{ kindLabels[t.kind ?? ''] ?? 'Khoản khác' }}<span v-if="t.direction"> · {{ directionLabels[t.direction] }}</span></span><span class="font-num"><FhMoney v-if="t.amount !== null" :amount="t.amount" /></span></li>
      </ul>
      <p v-if="claim.refundAmount !== null" class="mt-2 text-sm">Đã hoàn cho khách: <span class="font-num font-medium"><FhMoney :amount="claim.refundAmount" /></span></p>
      <p v-if="covered > 0" class="mt-1 text-sm">FixHome chịu (chi phí sự cố trong hoa hồng): <span class="font-num font-medium"><FhMoney :amount="covered" /></span></p>
      <router-link :to="`/console/orders/${orderId}`" class="mt-3 inline-flex text-xs font-semibold text-brand-700 hover:underline">Xem đối chiếu tài chính của đơn gốc</router-link>
    </template>
  </section>
</template>
