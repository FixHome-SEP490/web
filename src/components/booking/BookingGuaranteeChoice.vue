<script setup lang="ts">
// Optional guarantee of a booking: two choices, "không cần đảm bảo" first and chosen by default.
// Shown only when the server offers it; every amount is the server's. A failed read is said, with a retry.
import { computed, ref, useId, useTemplateRef } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhMoney from '../FhMoney.vue';
import { useDialogFocus } from '../../composables/useDialogFocus';
import type { BookingGuaranteeState } from '../../composables/useBookingGuarantee';
import { formatCurrencyVND } from '../../utils/formatters';

const props = defineProps<{ state: BookingGuaranteeState; disabled?: boolean }>();

const uid = useId();
const helpOpen = ref(false);
const helpEl = useTemplateRef<HTMLElement>('guarantee-help');
const { onDialogKeydown } = useDialogFocus(helpEl, () => helpOpen.value, () => { helpOpen.value = false; });

const policy = computed(() => props.state.policy.value);
const amountText = computed(() => formatCurrencyVND(policy.value?.amountVnd ?? 0));
const chosen = computed(() => props.state.chosen.value);
const short = computed(() => props.state.short.value);
const remaining = computed(() => Math.max(0, (policy.value?.availableBalanceVnd ?? 0) - (policy.value?.amountVnd ?? 0)));
</script>

<template>
  <section
    v-if="state.shown.value && policy"
    class="space-y-3 rounded-2xl border border-ink-200 bg-white px-4 py-4 text-sm sm:px-6"
    :aria-labelledby="`${uid}-title`"
    data-testid="booking-guarantee"
  >
    <div class="space-y-1">
      <h3 :id="`${uid}-title`" class="font-semibold text-ink-900">Khoản đảm bảo {{ amountText }} (không bắt buộc)</h3>
      <p class="text-pretty text-ink-600">
        Có thể giúp kỹ thuật viên yên tâm nhận lịch. Nếu sửa, tiền này được trừ vào hóa đơn. Nếu không phát sinh khoản giữ hợp lệ, tiền được trả về ví.
      </p>
      <button type="button" class="inline-flex min-h-11 items-center rounded font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="guarantee-help-open" @click="helpOpen = true">
        Cách sử dụng khoản đảm bảo
      </button>
    </div>

    <p v-if="state.notice.value" role="alert" class="rounded-lg border border-warning-200 bg-warning-50 p-2.5 text-warning-900" data-testid="guarantee-notice">{{ state.notice.value }}</p>

    <fieldset class="space-y-2" :disabled="disabled">
      <legend class="sr-only">Chọn cách đặt lịch</legend>
      <label
        class="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 focus-within:ring-2 focus-within:ring-brand-500"
        :class="!chosen ? 'border-brand-500 bg-brand-50/50' : 'border-ink-200'"
      >
        <input type="radio" :name="`${uid}-choice`" class="h-4 w-4 shrink-0 accent-brand-600" :checked="!chosen" data-testid="guarantee-none" @change="state.choose(false)" />
        <span class="font-medium text-ink-900">Đặt lịch không cần đảm bảo</span>
      </label>
      <label
        class="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 focus-within:ring-2 focus-within:ring-brand-500"
        :class="chosen ? 'border-brand-500 bg-brand-50/50' : 'border-ink-200'"
      >
        <input type="radio" :name="`${uid}-choice`" class="h-4 w-4 shrink-0 accent-brand-600" :checked="chosen" data-testid="guarantee-hold" @change="state.choose(true)" />
        <span class="font-medium text-ink-900">Đặt lịch với {{ amountText }} đảm bảo</span>
      </label>
    </fieldset>

    <div v-if="chosen" class="space-y-3" data-testid="guarantee-amounts">
      <dl class="space-y-1.5 rounded-xl bg-ink-50 px-3 py-2.5">
        <div class="flex justify-between gap-3"><dt class="text-ink-600">Số dư ví dùng được</dt><dd class="font-num text-ink-900"><FhMoney :amount="policy.availableBalanceVnd" /></dd></div>
        <div class="flex justify-between gap-3"><dt class="text-ink-600">Tiền giữ khi đặt lịch</dt><dd class="font-num text-ink-900"><FhMoney :amount="policy.amountVnd" /></dd></div>
        <div v-if="!short" class="flex justify-between gap-3"><dt class="text-ink-600">Còn lại trong ví</dt><dd class="font-num font-medium text-ink-900" data-testid="guarantee-remaining"><FhMoney :amount="remaining" /></dd></div>
        <div v-else class="flex justify-between gap-3"><dt class="text-ink-600">Còn thiếu</dt><dd class="font-num font-medium text-ink-900" data-testid="guarantee-short"><FhMoney :amount="policy.shortfallVnd" /></dd></div>
      </dl>
      <template v-if="short">
        <p class="text-ink-700">Ví chưa đủ tiền đảm bảo. Bạn nạp thêm qua VNPay rồi quay lại trang này, thông tin đặt lịch vẫn được giữ.</p>
        <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <FhButton size="md" :loading="state.topUpBusy.value" :disabled="disabled || state.topUpBusy.value" data-testid="guarantee-topup" @click="state.topUp()">
            Nạp thêm {{ formatCurrencyVND(state.topUpAmount.value) }}
          </FhButton>
          <FhButton v-if="state.waitingTopUp.value" size="md" variant="secondary" :loading="state.checking.value" :disabled="state.checking.value" data-testid="guarantee-recheck" @click="state.recheck()">
            Kiểm tra lại số dư
          </FhButton>
          <FhButton size="md" variant="secondary" :disabled="disabled" data-testid="guarantee-skip" @click="state.choose(false)">Tiếp tục đặt không đảm bảo</FhButton>
        </div>
        <p v-if="state.topUpUrl.value" class="text-ink-700">
          Trình duyệt đã chặn trang mới.
          <a :href="state.topUpUrl.value" target="_blank" rel="noopener noreferrer" class="font-medium text-brand-700 underline" data-testid="guarantee-topup-link">Mở trang nạp tiền VNPay</a>
        </p>
        <p v-if="state.topUpError.value" role="alert" class="text-danger-700" data-testid="guarantee-topup-error">{{ state.topUpError.value }}</p>
      </template>
    </div>

    <Teleport to="body">
      <Transition name="fh-modal">
        <div v-if="helpOpen" class="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/60 p-4" @click.self="helpOpen = false">
          <div ref="guarantee-help" role="dialog" aria-modal="true" :aria-labelledby="`${uid}-help`" class="fh-modal-panel max-h-[85dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-lg border border-ink-200 bg-white p-5 text-sm text-ink-700 shadow-(--shadow-e3)" data-testid="guarantee-help" @keydown="onDialogKeydown">
            <div class="flex items-start justify-between gap-3">
              <h3 :id="`${uid}-help`" class="text-h2 font-semibold text-ink-900">Cách sử dụng khoản đảm bảo</h3>
              <button type="button" aria-label="Đóng" class="rounded p-1 text-ink-500 hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="helpOpen = false"><X :size="20" aria-hidden="true" /></button>
            </div>
            <ul class="list-disc space-y-2 pl-5">
              <li>Bạn tự chọn. Không chọn thì vẫn đặt lịch bình thường.</li>
              <li>Tiền được giữ trong ví của bạn khi đặt lịch, chưa phải khoản thu.</li>
              <li>Nếu sửa, tiền này được trừ vào hóa đơn, phần dư trả về ví.</li>
              <li>Hủy trước khi kỹ thuật viên lên đường hoặc không tìm được kỹ thuật viên: trả đủ về ví.</li>
              <li>Hủy khi kỹ thuật viên đã lên đường, hoặc từ chối báo giá: Quản lý dịch vụ xem xét trước, chưa tự động thu.</li>
            </ul>
            <div class="flex justify-end pt-1"><FhButton size="md" data-autofocus @click="helpOpen = false">Đã hiểu</FhButton></div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
  <template v-else>
    <p v-if="state.notice.value" role="alert" class="rounded-lg border border-warning-200 bg-warning-50 p-2.5 text-sm text-warning-900" data-testid="guarantee-notice">{{ state.notice.value }}</p>
    <div v-if="state.failed.value" role="status" class="flex flex-col gap-2 rounded-2xl border border-ink-200 bg-white px-4 py-3 text-sm text-ink-700 sm:flex-row sm:items-center sm:justify-between" data-testid="guarantee-load-error">
      <p class="text-pretty">Chưa tải được lựa chọn khoản đảm bảo. Bạn vẫn đặt lịch bình thường, chưa có khoản tiền nào bị giữ.</p>
      <FhButton size="md" variant="secondary" class="shrink-0" :loading="state.checking.value" :disabled="disabled || state.checking.value" data-testid="guarantee-retry" @click="state.load()">Thử lại</FhButton>
    </div>
    <p v-else-if="state.checking.value && !policy" role="status" class="text-sm text-ink-600" data-testid="guarantee-loading">Đang kiểm tra khoản đảm bảo (không bắt buộc)…</p>
  </template>
</template>
