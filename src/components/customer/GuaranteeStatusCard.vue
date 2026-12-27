<script setup lang="ts">
// The customer's optional guarantee on a booking, order or visit. No guarantee (or an older backend): nothing.
import { computed } from 'vue';
import { ShieldCheck } from 'lucide-vue-next';
import { vnDateTimeString } from '../../utils/vn-time';
import { guaranteeReason, guaranteeSummary, readGuarantee } from '../../utils/guarantee';

const props = defineProps<{ guarantee: unknown }>();
const view = computed(() => readGuarantee(props.guarantee) ?? null);
const summary = computed(() => (view.value ? guaranteeSummary(view.value) : null));
</script>

<template>
  <section v-if="view && summary" class="flex items-start gap-3 rounded-2xl border border-ink-200/80 bg-white px-4 py-3.5 text-sm sm:px-6" aria-label="Khoản đảm bảo" data-testid="guarantee-card" :data-status="view.status">
    <ShieldCheck :size="18" class="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
    <div class="min-w-0 space-y-0.5">
      <p class="font-semibold text-ink-900">{{ summary.title }}</p>
      <p class="text-pretty text-ink-600">{{ summary.detail }}</p>
      <p v-if="view.settledAt" class="text-ink-600">Kết quả lúc <span class="font-num whitespace-nowrap">{{ vnDateTimeString(view.settledAt) }}</span></p>
      <p v-if="guaranteeReason(view)" class="text-ink-700 [overflow-wrap:anywhere]">Lý do: {{ guaranteeReason(view) }}</p>
      <router-link
        v-if="view.supportCaseId"
        :to="{ path: '/app/messages', query: { tab: 'support', caseId: view.supportCaseId } }"
        class="inline-flex min-h-11 items-center font-medium text-brand-700 underline"
      >Xem yêu cầu hỗ trợ</router-link>
    </div>
  </section>
</template>
