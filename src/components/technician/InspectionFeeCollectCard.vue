<script setup lang="ts">
import FhButton from '../FhButton.vue';
import FhMoney from '../FhMoney.vue';
import { formatCurrencyVND } from '../../utils/formatters';

// Presentational only: the page reads the server amount and sends the declaration.
defineProps<{
  amount: number;
  /** idle: can declare; sending: request in flight; declared: waiting for the customer. */
  state: 'idle' | 'sending' | 'declared';
  /** Cash-first is on: the technician cannot declare cash, the customer pays the FixHome invoice. */
  cashFirst?: boolean;
  /** The fee of a visit (several devices), not of one order. */
  visit?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ (e: 'declare'): void }>();
</script>

<template>
  <section class="mt-4 space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4 text-sm" aria-labelledby="inspection-collect-title" data-testid="inspection-fee-collect">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 id="inspection-collect-title" class="font-semibold text-ink-900">Thu phí kiểm tra</h3>
      <FhMoney :amount="amount" class="whitespace-nowrap font-semibold" />
    </div>
    <p class="text-ink-700">Khách từ chối báo giá.</p>
    <p v-if="state === 'declared'" role="status" class="font-medium text-success-700" data-testid="inspection-fee-declared">Đã báo nhận tiền mặt, chờ khách xác nhận</p>
    <template v-else-if="cashFirst">
      <p class="text-ink-700" data-testid="inspection-fee-cash-first">Khách thanh toán qua hóa đơn FixHome.</p>
      <!-- Same second line as mobile for a visit's fee. -->
      <p v-if="visit" class="text-ink-600" data-testid="inspection-fee-cash-first-visit">Không nhận tiền mặt cho phí kiểm tra của lượt này.</p>
    </template>
    <p v-if="error" role="alert" class="text-danger-700" data-testid="inspection-fee-collect-error">{{ error }}</p>
    <FhButton
      v-if="!cashFirst"
      variant="primary"
      size="md"
      class="w-full sm:w-auto"
      :loading="state === 'sending'"
      :disabled="state !== 'idle'"
      data-testid="inspection-fee-declare"
      @click="emit('declare')"
    >Tôi đã nhận tiền mặt {{ formatCurrencyVND(amount) }}</FhButton>
  </section>
</template>
