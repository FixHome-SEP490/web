<script setup lang="ts">
/**
 * The technician reported this order late: the customer waits, picks another technician or cancels without losing
 * points. An answer is sent once, then the order is read back; it is never sent again without the customer asking.
 */
import { computed, onUnmounted, ref, watch } from 'vue';
import { Clock } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { ordersApi, type DelayDecision, type ServiceOrderItem } from '../../api/orders.api';
import { useAuthStore } from '../../stores/auth';
import { activeDelayNotice, customerDelayReason, delayTimeText } from '../../utils/customer-delay-notice';
import { userFacingError } from '../../utils/user-facing-error';
import { toast } from 'vue-sonner';

const props = withDefaults(defineProps<{
  order: ServiceOrderItem;
  /** A device of a visit: waiting and cancelling act on the whole visit, switching is refused by the server. */
  inVisit?: boolean;
  disabled?: boolean;
  /** Reads the page again after an answer. */
  refresh: () => Promise<unknown>;
}>(), { inVisit: false, disabled: false });
const emit = defineEmits<{ switched: []; support: [] }>();

const auth = useAuthStore();
const busy = ref<DelayDecision | null>(null);
const checking = ref(false);
const error = ref('');
/** The answer whose result is unknown: nothing more is sent until the order is read back. */
const unconfirmed = ref<DelayDecision | null>(null);
const confirming = ref<'switch' | 'cancel' | null>(null);
/** The order read back after an answer, shown until the page catches up. */
const readBack = ref<ServiceOrderItem | null>(null);
let scope = 0;

const current = computed(() => readBack.value ?? props.order);
const notice = computed(() => activeDelayNotice(current.value));
const asking = computed(() => notice.value?.decision === null);

const now = ref(new Date());
const clock = setInterval(() => { now.value = new Date(); }, 30_000);
onUnmounted(() => { clearInterval(clock); scope += 1; });
const waitUntil = computed(() => {
  const value = notice.value?.waitUntil;
  return value && !Number.isNaN(new Date(value).getTime()) ? value : null;
});
const overdue = computed(() => !!waitUntil.value && new Date(waitUntil.value).getTime() <= now.value.getTime());

// Another order, another account or a new notice: a late answer belongs to what was on screen before.
// Separate sources, so reading the same order again keeps the message and the lock.
watch([() => props.order.id, () => props.order.delayNotice?.noticedAt, () => auth.user?.id, () => auth.token], () => {
  scope += 1;
  busy.value = null;
  checking.value = false;
  error.value = '';
  unconfirmed.value = null;
  confirming.value = null;
  readBack.value = null;
}, { flush: 'sync' });
// The page read the order itself and it is answered or closed: that copy is the newer one.
watch(() => props.order, order => {
  if (activeDelayNotice(order)?.decision === null) return;
  readBack.value = null;
  unconfirmed.value = null;
  error.value = '';
  if (!busy.value) confirming.value = null;
});

function choose(decision: DelayDecision) {
  if (busy.value || checking.value || unconfirmed.value || props.disabled) return;
  error.value = '';
  if (decision === 'wait') void send(decision);
  else confirming.value = decision;
}

async function send(decision: DelayDecision) {
  if (busy.value || unconfirmed.value || props.disabled || !asking.value) return;
  const run = scope;
  const orderId = props.order.id;
  busy.value = decision;
  error.value = '';
  let failure: unknown = null;
  try {
    await ordersApi.decideDelay(orderId, decision);
  } catch (reason) {
    failure = reason ?? new Error('');
  }
  if (run !== scope) return;
  await settle(decision, failure, run, orderId);
  if (run !== scope) return;
  busy.value = null;
  confirming.value = null;
}

/** Says what happened from the order itself, whatever the request returned. */
async function settle(decision: DelayDecision, failure: unknown, run: number, orderId: string) {
  let latest: ServiceOrderItem;
  try {
    latest = await ordersApi.getOrder(orderId);
    if (latest?.id !== orderId) throw new Error('Mismatched order');
  } catch {
    if (run !== scope) return;
    unconfirmed.value = decision;
    error.value = 'Chưa xác nhận được kết quả. Vui lòng kiểm tra lại trước khi chọn tiếp.';
    return;
  }
  if (run !== scope) return;
  unconfirmed.value = null;
  const applied = latest.delayNotice?.decision === decision;
  readBack.value = latest;
  if (applied) {
    if (decision === 'wait') toast.success('Đã ghi nhận bạn đợi thêm.');
    else if (decision === 'cancel') toast.success(props.inVisit ? 'Đã hủy cả lượt sửa, bạn không mất phí.' : 'Đã hủy đơn, bạn không mất phí.');
    else emit('switched');
  } else if (activeDelayNotice(latest)?.decision === null) {
    error.value = failure ? userFacingError(failure, 'Lựa chọn chưa được ghi nhận. Vui lòng thử lại.') : 'Lựa chọn chưa được ghi nhận. Vui lòng thử lại.';
  } else {
    toast.info('Đơn đã thay đổi. Vui lòng xem lại trạng thái mới.');
  }
  await props.refresh().catch(() => undefined);
}

async function checkAgain() {
  const decision = unconfirmed.value;
  if (!decision || checking.value || busy.value) return;
  const run = scope;
  checking.value = true;
  error.value = '';
  await settle(decision, null, run, props.order.id);
  if (run === scope) checking.value = false;
}

const dialog = computed(() => confirming.value === 'switch'
  ? { title: 'Chọn kỹ thuật viên khác?', text: 'Kỹ thuật viên hiện tại sẽ rời đơn này. Dịch vụ, giá và lịch hẹn giữ nguyên, bạn chọn người khác ngay sau đó.', confirm: 'Chọn kỹ thuật viên khác' }
  : props.inVisit
    ? { title: 'Hủy cả lượt sửa?', text: 'Tất cả thiết bị trong lượt bị hủy, bạn không mất phí và không bị trừ điểm uy tín.', confirm: 'Hủy cả lượt' }
    : { title: 'Hủy đơn này?', text: 'Đơn bị hủy, bạn không mất phí và không bị trừ điểm uy tín.', confirm: 'Hủy đơn' });
const locked = computed(() => !!busy.value || checking.value || !!unconfirmed.value || props.disabled);
</script>

<template>
  <section
    v-if="notice"
    :role="asking || overdue ? 'alert' : 'status'"
    data-testid="customer-delay-notice"
    class="rounded-2xl border border-warning-200 bg-warning-50 p-4 sm:p-5 space-y-3"
  >
    <div class="flex items-start gap-3">
      <Clock :size="20" class="mt-0.5 shrink-0 text-warning-700" aria-hidden="true" />
      <div class="min-w-0 flex-1 space-y-1 text-sm text-ink-700 text-pretty">
        <template v-if="asking">
          <h2 class="text-base font-semibold text-ink-900">Kỹ thuật viên báo trễ</h2>
          <p>Có thể tới trễ khoảng {{ notice.minutes }} phút vì {{ customerDelayReason(notice.reasonCode) }}.</p>
          <p v-if="order.status === 'ACCEPTED'">Nếu bạn chưa chọn, {{ inVisit ? 'lượt sửa' : 'đơn' }} có thể bị hủy tự động theo giờ hẹn ban đầu.</p>
        </template>
        <p v-else-if="overdue" class="font-semibold text-ink-900" data-testid="delay-overdue">Đã quá giờ kỹ thuật viên báo.</p>
        <p v-else-if="waitUntil" class="font-semibold text-ink-900" data-testid="delay-waiting">Bạn đã đồng ý đợi đến {{ delayTimeText(waitUntil, now) }}.</p>
        <p v-else class="font-semibold text-ink-900" data-testid="delay-waiting">Bạn đã đồng ý đợi thêm khoảng {{ notice.minutes }} phút.</p>
      </div>
    </div>

    <div v-if="asking" class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <FhButton size="md" data-testid="delay-choice-wait" :loading="busy === 'wait'" :disabled="locked" @click="choose('wait')">Đợi thêm</FhButton>
      <FhButton v-if="!inVisit" variant="secondary" size="md" data-testid="delay-choice-switch" :disabled="locked" @click="choose('switch')">Chọn kỹ thuật viên khác</FhButton>
      <FhButton variant="secondary" size="md" data-testid="delay-choice-cancel" :disabled="locked" @click="choose('cancel')">{{ inVisit ? 'Hủy cả lượt, không mất phí' : 'Hủy đơn, không mất phí' }}</FhButton>
    </div>
    <div v-if="(asking && inVisit) || overdue" class="flex flex-wrap items-center gap-x-2 text-sm text-ink-700">
      <span v-if="asking">Muốn đổi thợ?</span>
      <FhButton variant="secondary" size="md" data-testid="delay-support" @click="emit('support')">Liên hệ hỗ trợ</FhButton>
    </div>

    <p v-if="error" role="alert" class="text-sm text-danger-700" data-testid="delay-error">{{ error }}</p>
    <FhButton v-if="unconfirmed" variant="secondary" size="md" data-testid="delay-check" :loading="checking" :disabled="checking || !!busy" @click="checkAgain">Kiểm tra lại</FhButton>

    <FhConfirmDialog
      :open="!!confirming"
      :title="dialog.title"
      :consequence="dialog.text"
      :confirm-text="dialog.confirm"
      :danger="confirming === 'cancel'"
      :loading="!!busy"
      :confirm-disabled="!!busy || disabled"
      @confirm="confirming && send(confirming)"
      @cancel="!busy && (confirming = null)"
    />
  </section>
</template>
