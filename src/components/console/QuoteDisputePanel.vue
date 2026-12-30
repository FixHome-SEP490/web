<script setup lang="ts">
// The manager's conclusion on a disputed quotation or additional cost, or on a guarantee held after a late cancellation. Buttons follow
// only allowedDecisions; each one needs a reason and a confirmation that says what happens to the order and the money.
import { computed, ref, useId, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhMoney from '../FhMoney.vue';
import { consoleLabel, consoleTextarea } from './console-ui';
import { quoteDisputeApi, type GuaranteeReview, type QuoteDecision, type QuoteDisputeDetail } from '../../api/quote-dispute.api';
import type { SupportCommandFailure } from '../../api/support-cases.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatCurrencyVND } from '../../utils/formatters';
import { guaranteeSummary, type GuaranteeView } from '../../utils/guarantee';

const props = defineProps<{
  caseId: string;
  dispute: QuoteDisputeDetail | null;
  review: GuaranteeReview | null;
  /** The guarantee of any other case; read only. */
  guarantee?: GuaranteeView | null;
  /** The signed-in manager is in charge and may resolve. */
  canDecide: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ conflict: []; done: [message: string] }>();

const uid = useId();
const command = useSupportCommand();
const decision = ref<QuoteDecision | null>(null);
const reason = ref('');
const formError = ref('');
const confirmOpen = ref(false);

/** SM-03: a cost added during the repair. Its conclusion never reaches the order, the approved work or the guarantee. */
const extraCost = computed(() => props.dispute?.targetType === 'ADDITIONAL_COST');
const LABELS = computed<Record<QuoteDecision, string>>(() => ({
  REASONABLE: extraCost.value ? 'Chi phí phát sinh hợp lý' : 'Báo giá hợp lý',
  UNREASONABLE: extraCost.value ? 'Chi phí phát sinh không hợp lý' : 'Báo giá không hợp lý',
  REQUEST_REVISION: extraCost.value ? 'Yêu cầu gửi lại chi phí phát sinh' : 'Yêu cầu gửi báo giá mới',
  RELEASE: 'Trả khoản đảm bảo cho khách',
  RETAIN: 'Giữ lại khoản đảm bảo',
}));

const view = computed(() => extraCost.value ? null : props.dispute?.guarantee ?? props.review?.guarantee ?? props.guarantee ?? null);
const live = computed(() => view.value?.status === 'HELD' || view.value?.status === 'REVIEW_PENDING');
const unread = computed(() => view.value?.status === 'UNKNOWN');
const allowed = computed(() => props.dispute?.allowedDecisions.length ? props.dispute.allowedDecisions : props.review?.allowedDecisions ?? []);
const locked = computed(() => !!props.disabled || command.busy.value || unread.value);
const itemType = (type: string) => (type.toLowerCase() === 'labor' ? 'Tiền công' : 'Linh kiện');

function extraCostEffect(value: QuoteDecision): string {
  if (!props.dispute?.targetPending) return 'Chỉ ghi nhận kết luận. Khoản này, đơn và khoản đảm bảo không thay đổi.';
  const same = 'Đơn vẫn tiếp tục, phần đã duyệt và khoản đảm bảo không thay đổi.';
  switch (value) {
    case 'REASONABLE': return `Khách được đồng ý hoặc từ chối khoản này, với đủ thời gian như lúc mới gửi. ${same}`;
    case 'UNREASONABLE': return `Chỉ khoản phát sinh này bị hủy, khách không phải trả. ${same}`;
    case 'REQUEST_REVISION': return `Khoản này hết hiệu lực, kỹ thuật viên gửi lại khoản mới. ${same}`;
    default: return '';
  }
}

function effect(value: QuoteDecision): string {
  if (extraCost.value) return extraCostEffect(value);
  const g = view.value;
  const amount = g?.amountVnd ? formatCurrencyVND(g.amountVnd) : '';
  const released = live.value ? `Trả đủ ${amount} đảm bảo về ví khách.` : 'Không có khoản đảm bảo cần trả.';
  // Bug 470 (PO 30/12/2026): the split agreed at booking, from the server; never a fixed 90/10.
  const split = g?.retainSplit ?? (g?.technicianShareVnd != null && g.platformShareVnd != null && g.technicianShareVnd + g.platformShareVnd === g.amountVnd && g.technicianShareVnd + g.platformShareVnd > 0
    ? { technicianShareVnd: g.technicianShareVnd, platformShareVnd: g.platformShareVnd } : null);
  const retained = split
    ? `Giữ lại ${amount}: ${formatCurrencyVND(split.technicianShareVnd)} cho kỹ thuật viên, ${formatCurrencyVND(split.platformShareVnd)} cho FixHome.`
    : `Giữ lại ${amount}: chia cho kỹ thuật viên và FixHome theo tỷ lệ đã chốt lúc đặt lịch.`;
  // HELD on a closed order: one refused device of a visit still going on. Its guarantee moves only when the visit ends.
  if (props.dispute?.orderClosed && g?.status === 'HELD' && (value === 'REASONABLE' || value === 'UNREASONABLE')) {
    return `Chỉ ghi nhận kết luận. Khoản đảm bảo ${amount} vẫn được giữ đến khi cả lượt xong: có máy được sửa thì trừ vào hóa đơn của lượt, không có máy nào được sửa thì xử lý theo kết luận.`;
  }
  switch (value) {
    case 'REASONABLE':
      if (!props.dispute?.orderClosed) return 'Đơn vẫn mở, khách được duyệt hoặc từ chối báo giá. Chưa có khoản tiền nào thay đổi.';
      return live.value ? retained : 'Đơn đã đóng, chỉ ghi nhận kết luận. Không có khoản tiền nào thay đổi.';
    case 'UNREASONABLE':
      return `${released} ${props.dispute?.orderClosed ? 'Khách không mất phí.' : 'Đơn sẽ đóng, khách không mất phí và không bị tính lỗi.'}${
        !props.dispute?.orderClosed && live.value ? ' Với lượt nhiều máy, khoản đảm bảo chỉ được trả khi cả lượt xong và không có máy nào được sửa.' : ''}`;
    case 'REQUEST_REVISION':
      return `Báo giá hiện tại hết hiệu lực, kỹ thuật viên gửi báo giá mới.${live.value ? ` Khoản đảm bảo ${amount} vẫn được giữ.` : ' Không có khoản tiền nào thay đổi.'}`;
    case 'RELEASE': return released;
    case 'RETAIN': return retained;
  }
}

watch(() => props.caseId, () => {
  command.reset();
  decision.value = null;
  reason.value = '';
  formError.value = '';
  confirmOpen.value = false;
});
watch(allowed, (list) => {
  if (decision.value && !list.includes(decision.value) && !command.busy.value) {
    decision.value = null;
    confirmOpen.value = false;
  }
});

function ask() {
  formError.value = '';
  if (locked.value || !props.canDecide) return;
  if (!decision.value) {
    formError.value = 'Chọn một kết luận.';
    return;
  }
  const length = reason.value.trim().length;
  if (length < 10 || length > 500) {
    formError.value = 'Lý do cần từ 10 đến 500 ký tự.';
    return;
  }
  confirmOpen.value = true;
}

function failureText(failure: SupportCommandFailure | 'blocked' | 'busy'): string {
  switch (failure) {
    case 'version_changed': case 'not_owner': case 'unavailable': case 'not_found':
      emit('conflict');
      return 'Hồ sơ vừa thay đổi nên chưa ghi kết luận. Xem lại rồi thử lại.';
    case 'command_reused': case 'blocked': return 'Nội dung này đã được gửi trước đó. Sửa lý do rồi gửi lại.';
    case 'forbidden': return 'Chỉ Quản lý dịch vụ đang phụ trách hồ sơ được kết luận.';
    case 'invalid': return 'Chưa ghi được kết luận. Kiểm tra lại lý do rồi thử lại.';
    case 'busy': return '';
    default: return 'Chưa nhận được phản hồi. Bấm gửi lại, hệ thống không ghi hai lần.';
  }
}

async function send() {
  const value = decision.value;
  if (!value || locked.value || !props.canDecide) return;
  const text = reason.value.trim();
  // The answer may reload the case before this line of code runs again.
  const label = LABELS.value[value];
  const caseId = props.caseId;
  const result = await command.run(`${caseId}:${value}:${text}`, (requestId) => quoteDisputeApi.decide(caseId, { requestId, decision: value, reason: text }));
  if (caseId !== props.caseId) return;
  confirmOpen.value = false;
  if (result.ok) {
    decision.value = null;
    reason.value = '';
    emit('done', `Đã ghi kết luận: ${label}.`);
    return;
  }
  formError.value = failureText(result.failure);
}
</script>

<template>
  <section v-if="dispute || review || view" id="case-quote-dispute" tabindex="-1" class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 text-sm shadow-xs focus:outline-none sm:p-6" :aria-labelledby="`${uid}-title`" data-testid="quote-dispute-panel">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 :id="`${uid}-title`" class="text-base font-semibold text-ink-900">{{ extraCost ? 'Chi phí phát sinh đang tranh chấp' : dispute ? 'Báo giá đang tranh chấp' : 'Khoản đảm bảo của khách' }}</h2>
      <span v-if="dispute" class="text-ink-600"><template v-if="dispute.quotationNo">{{ extraCost ? 'Đề xuất' : 'Báo giá' }} <span class="font-num">{{ dispute.quotationNo }}</span> · </template>{{ dispute.orderClosed ? 'Đơn đã đóng' : 'Đơn còn mở' }}</span>
    </div>

    <template v-if="dispute">
      <div v-if="extraCost && (dispute.proposalReason || dispute.proposalPhotoUrls.length)" class="space-y-2" data-testid="quote-dispute-proposal">
        <div v-if="dispute.proposalReason"><p class="text-xs text-ink-500">Kỹ thuật viên đề xuất vì</p><p class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]">{{ dispute.proposalReason }}</p></div>
        <div v-if="dispute.proposalPhotoUrls.length" class="flex flex-wrap gap-2">
          <a v-for="(url, index) in dispute.proposalPhotoUrls" :key="url" :href="url" target="_blank" rel="noopener noreferrer" class="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <img :src="url" :alt="`Ảnh đề xuất ${index + 1}`" loading="lazy" class="h-20 w-20 rounded-lg border border-ink-200 object-cover" />
          </a>
        </div>
      </div>
      <ul class="divide-y divide-ink-100 rounded-xl border border-ink-100" data-testid="quote-dispute-items">
        <li v-for="item in dispute.items" :key="item.id" class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2.5">
          <span class="min-w-0 flex-1 basis-44 break-words text-ink-900">
            {{ item.name }}
            <span v-if="item.reported" class="ml-1 whitespace-nowrap rounded bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-800">Bị báo cáo</span>
            <span class="block text-xs text-ink-500">{{ itemType(item.type) }} · {{ item.quantity }} × <FhMoney v-if="item.unitPrice !== null" :amount="item.unitPrice" /><template v-else>chưa rõ</template></span>
          </span>
          <span class="whitespace-nowrap font-num font-medium text-ink-900"><FhMoney v-if="item.amount !== null" :amount="item.amount" /><template v-else>Chưa rõ</template></span>
        </li>
      </ul>
      <dl class="space-y-1.5">
        <div class="flex justify-between gap-3"><dt class="text-ink-500">Tiền công</dt><dd><FhMoney v-if="dispute.laborTotal !== null" :amount="dispute.laborTotal" /><template v-else>Chưa rõ</template></dd></div>
        <div class="flex justify-between gap-3"><dt class="text-ink-500">Linh kiện</dt><dd><FhMoney v-if="dispute.partsTotal !== null" :amount="dispute.partsTotal" /><template v-else>Chưa rõ</template></dd></div>
        <div class="flex justify-between gap-3 font-semibold text-ink-900"><dt>{{ extraCost ? 'Tổng chi phí phát sinh' : 'Tổng báo giá' }}</dt><dd><FhMoney v-if="dispute.grandTotal !== null" :amount="dispute.grandTotal" /><template v-else>Chưa rõ</template></dd></div>
      </dl>
      <div class="grid gap-3 md:grid-cols-2">
        <div><p class="text-xs text-ink-500">Lý do của khách</p><p class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]">{{ dispute.customerReason ?? 'Khách chưa ghi lý do' }}</p></div>
        <div><p class="text-xs text-ink-500">Lý do của kỹ thuật viên</p><p class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]">{{ dispute.technicianReason ?? 'Kỹ thuật viên chưa ghi lý do' }}</p></div>
      </div>
    </template>

    <p v-if="extraCost" class="rounded-xl bg-ink-50 px-3 py-2.5 text-ink-700" data-testid="quote-dispute-scope">Chỉ xét khoản phát sinh này. Đơn, phần đã duyệt và khoản đảm bảo của khách không thay đổi.</p>
    <div v-else class="rounded-xl bg-ink-50 px-3 py-2.5" data-testid="quote-dispute-guarantee">
      <template v-if="view">
        <p class="font-medium text-ink-900">{{ guaranteeSummary(view).title }}</p>
        <p v-if="view.status === 'RETAINED' && view.technicianShareVnd !== null && view.platformShareVnd !== null" class="text-ink-600">Kỹ thuật viên nhận <FhMoney :amount="view.technicianShareVnd" />, FixHome nhận <FhMoney :amount="view.platformShareVnd" />.</p>
        <p v-if="view.reasonText" class="text-ink-600 [overflow-wrap:anywhere]">Lý do: {{ view.reasonText }}</p>
      </template>
      <p v-else class="text-ink-700">Đơn này không có khoản đảm bảo.</p>
    </div>

    <form v-if="allowed.length && canDecide" class="space-y-3 border-t border-ink-100 pt-4" data-testid="quote-dispute-form" @submit.prevent="ask">
      <fieldset :disabled="locked" class="space-y-2">
        <legend class="font-medium text-ink-800">Kết luận</legend>
        <label v-for="value in allowed" :key="value" class="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 focus-within:ring-2 focus-within:ring-brand-500" :class="decision === value ? 'border-brand-500 bg-brand-50/50' : 'border-ink-200'">
          <input v-model="decision" type="radio" :name="`${uid}-decision`" :value="value" class="mt-1 h-4 w-4 shrink-0 accent-brand-600" :data-testid="`quote-decision-${value}`" />
          <span><span class="block font-medium text-ink-900">{{ LABELS[value] }}</span><span class="block text-ink-600">{{ effect(value) }}</span></span>
        </label>
        <label :class="consoleLabel">Lý do (bắt buộc, 10–500 ký tự)
          <textarea v-model="reason" :class="consoleTextarea" rows="3" maxlength="500" data-testid="quote-decision-reason" />
        </label>
      </fieldset>
      <p v-if="unread" role="alert" class="text-danger-700">Chưa xác nhận khoản đảm bảo. Tải lại hồ sơ trước khi kết luận.</p>
      <FhButton type="submit" :loading="command.busy.value" :disabled="locked" data-testid="quote-decision-submit">Xem lại và xác nhận</FhButton>
    </form>
    <p v-else-if="allowed.length" class="text-ink-600" data-testid="quote-dispute-readonly">Quản lý dịch vụ đang phụ trách hồ sơ sẽ kết luận.</p>
    <p v-if="formError" role="alert" class="text-danger-700" data-testid="quote-decision-error">{{ formError }}</p>

    <FhConfirmDialog
      :open="confirmOpen && !!decision"
      :title="decision ? `${LABELS[decision]}?` : ''"
      :consequence="decision ? effect(decision) : ''"
      confirm-text="Xác nhận kết luận"
      :danger="false"
      :loading="command.busy.value"
      :confirm-disabled="locked"
      @confirm="send"
      @cancel="confirmOpen = false"
    />
  </section>
</template>
