<script setup lang="ts">
// The inspection fee of a request and the customer's consent to it; every amount is the server's.
import { useId } from 'vue';
import FhButton from '../FhButton.vue';
import FhMoney from '../FhMoney.vue';
import type { InspectionFeeConsentState } from '../../composables/useInspectionFeeConsent';

defineProps<{ state: InspectionFeeConsentState; disabled?: boolean }>();
const titleId = `inspection-fee-title-${useId()}`;
</script>

<template>
  <section v-if="state.shown.value" class="space-y-3 rounded-2xl border border-ink-200 bg-white px-5 py-4 text-sm sm:px-6" :aria-labelledby="titleId" data-testid="inspection-fee-consent">
    <p v-if="state.loading.value" role="status" class="text-ink-600" data-testid="inspection-fee-loading">Đang tải phí kiểm tra…</p>
    <div v-else-if="state.failed.value" role="alert" class="flex flex-wrap items-center justify-between gap-3 text-danger-800" data-testid="inspection-fee-error">
      <p>Chưa tải được phí kiểm tra. Vui lòng thử lại.</p>
      <FhButton variant="secondary" size="sm" data-testid="inspection-fee-retry" @click="state.load()">Thử lại</FhButton>
    </div>
    <template v-else-if="state.policy.value">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 :id="titleId" class="font-semibold text-ink-900">Phí kiểm tra</h3>
        <span class="font-semibold text-ink-900 font-num" data-testid="inspection-fee-amount"><FhMoney :amount="state.policy.value.amountVnd" /> / lượt</span>
      </div>
      <ul class="list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-600">
        <li>Phí kiểm tra chỉ áp dụng khi bạn từ chối báo giá sau khi Kỹ thuật viên đã đến kiểm tra, và được thanh toán qua hóa đơn FixHome.</li>
        <li>Nếu bạn đồng ý sửa, phí nằm trong tiền công.</li>
        <li>Không áp dụng ưu đãi.</li>
      </ul>
      <p v-if="state.notice.value" role="alert" class="rounded-lg border border-warning-200 bg-warning-50 p-2.5 text-warning-900" data-testid="inspection-fee-notice">{{ state.notice.value }}</p>
      <label class="flex min-h-11 cursor-pointer items-start gap-3">
        <input :checked="state.checked.value" type="checkbox" :disabled="disabled" class="mt-1 h-4 w-4 shrink-0 accent-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600" data-testid="inspection-fee-agree" @change="state.agree(($event.target as HTMLInputElement).checked)" />
        <span class="text-ink-800">Tôi đã đọc và đồng ý phí kiểm tra</span>
      </label>
    </template>
  </section>
</template>
