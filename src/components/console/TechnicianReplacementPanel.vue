<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FhButton, FhCard, FhSkeleton } from '..';
import { CONSOLE_LOAD_ERROR, consoleTextarea } from './console-ui';
import {
  supportCasesApi,
  type InterruptionAction,
  type ReplacementOptions,
  type ResolveInterruptionPayload,
  type SupportCaseDetail,
} from '../../api/support-cases.api';

const props = defineProps<{ supportCase: SupportCaseDetail; disabled?: boolean }>();
const emit = defineEmits<{
  (e: 'done', message: string): void;
  (e: 'locked', value: boolean): void;
  (e: 'refresh'): void;
}>();

// PO 12/11/2026: FixHome is a platform; managers never pick or swap a technician. A stop/replace
// request ends with "close for rebook" (the customer books again and technicians accept) or a rejection.
const options = ref<ReplacementOptions | null>(null);
const loading = ref(true);
const loadError = ref(false);
const reason = ref('');
const busy = ref(false);
const error = ref('');
const pendingAction = ref<InterruptionAction | null>(null);
const pendingCommand = ref<ResolveInterruptionPayload | null>(null);
const needsPreflight = ref(false);
const confirmOpen = ref(false);
let loadGeneration = 0;
let commandGeneration = 0;
const dialog = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
watch(confirmOpen, async open => {
  if (open) previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  await nextTick();
  if (open) dialog.value?.querySelector('button')?.focus();
  else previousFocus?.focus();
});
watch([busy, pendingCommand, confirmOpen], () => emit('locked', busy.value || !!pendingCommand.value || confirmOpen.value));
onBeforeUnmount(() => {
  ++loadGeneration;
  ++commandGeneration;
  emit('locked', false);
});

const closeForRebook = computed(() => options.value?.actions.CLOSE_FOR_REBOOK);
const reject = computed(() => options.value?.actions.REJECT_REQUEST);
const reasonMessages: Record<string, string> = {
  REBOOK_CONSENT_IN_FORCE: 'Hồ sơ đang theo dõi phương án đặt lại. Tiếp tục tại phương án của khách.',
  CUSTOMER_CONSENT_REQUIRED: 'Cần gửi phương án và chờ khách đồng ý trước khi dừng đơn.',
  CASE_NOT_ACTIVE: 'Yêu cầu đã được xử lý.',
  ORDER_NOT_UNDER_REPAIR: 'Đơn không còn ở trạng thái đang sửa.',
  COMPLETION_REQUESTED: 'Đơn đã yêu cầu hoàn tất.',
  INVOICE_EXISTS: 'Đã có hóa đơn cho đơn này.',
  PAYMENT_EXPOSURE: 'Đơn có trạng thái thanh toán cần được kiểm tra.',
  VOUCHER_EXPOSURE: 'Đơn có ưu đãi đang được giữ hoặc sử dụng.',
  VISIT_GROUP_CHILD: 'Không thể chuyển riêng thợ cho một thiết bị trong lượt.',
  APPROVED_QUOTE: 'Báo giá đã được khách duyệt; không thể chuyển sang thợ mới.',
  OPEN_QUOTE: 'Còn báo giá đang soạn hoặc chờ khách duyệt.',
  VERIFIED_ONSITE_INTERRUPTION: 'Đã có biên nhận gián đoạn tại nhà khách; nghĩa vụ cũ cần đối soát riêng.',
  ASSIGNMENT_CHANGED: 'Kỹ thuật viên đang phụ trách đã thay đổi.',
  CONFLICTING_CASE: 'Còn yêu cầu dừng sửa hoặc đổi thợ khác đang mở.',
};
const explainReasons = (reasons: string[]) => reasons.map(code => reasonMessages[code] ?? 'Cần tải lại điều kiện xử lý từ máy chủ.');

async function load() {
  if (busy.value || (pendingCommand.value && !needsPreflight.value)) return;
  const request = ++loadGeneration;
  loading.value = true;
  loadError.value = false;
  error.value = '';
  options.value = null;
  try {
    const result = await supportCasesApi.replacementOptions(props.supportCase.id);
    if (request !== loadGeneration) return;
    if (result.caseId !== props.supportCase.id || result.serviceOrderId !== props.supportCase.serviceOrderId
      || result.caseStatus !== props.supportCase.status || result.caseVersion !== props.supportCase.workflowVersion) {
      loadError.value = true;
      needsPreflight.value = true;
      return;
    }
    options.value = result;
    if (needsPreflight.value) {
      pendingCommand.value = null;
      pendingAction.value = null;
      needsPreflight.value = false;
    }
  } catch {
    if (request === loadGeneration) loadError.value = true;
  } finally {
    if (request === loadGeneration) loading.value = false;
  }
}

function confirm(action: InterruptionAction) {
  if (busy.value || props.disabled || needsPreflight.value) return;
  error.value = '';
  if (pendingCommand.value) {
    error.value = 'Đang có lệnh chưa xác nhận. Hãy thử lại đúng lệnh hoặc tải lại trạng thái trước.';
    return;
  }
  if (action === 'DIRECT_REASSIGN_SOLO' || !options.value?.actions[action].allowed) return;
  const text = reason.value.trim();
  if (text.length < 10 || text.length > 2000) {
    error.value = text.length > 2000 ? 'Lý do không được vượt quá 2.000 ký tự.' : 'Ghi lý do, tối thiểu 10 ký tự.';
    return;
  }
  pendingAction.value = action;
  confirmOpen.value = true;
}

const confirmationText = computed(() => {
  switch (pendingAction.value) {
    case 'CLOSE_FOR_REBOOK': return 'Đơn cũ sẽ kết thúc theo kết quả gián đoạn. Không chuyển báo giá, thanh toán hoặc ưu đãi sang đơn mới; khách cần chọn lịch và xác nhận giá mới.';
    case 'REJECT_REQUEST': return 'Yêu cầu sẽ bị từ chối. Đơn vẫn giữ nguyên với kỹ thuật viên hiện tại và được bỏ giữ hoàn tất.';
    default: return '';
  }
});

async function runCommand() {
  const action = pendingAction.value;
  if (busy.value || props.disabled || needsPreflight.value || !action || action === 'DIRECT_REASSIGN_SOLO'
    || !options.value?.actions[action].allowed || options.value.caseVersion !== props.supportCase.workflowVersion) return;
  const run = ++commandGeneration;
  const text = reason.value.trim();
  if (!pendingCommand.value) {
    const commandId = globalThis.crypto?.randomUUID?.();
    if (!commandId) {
      error.value = 'Không thể tạo mã an toàn cho lệnh này. Vui lòng tải lại trang.';
      return;
    }
    pendingCommand.value = {
      commandId,
      expectedCaseVersion: options.value.caseVersion,
      action,
      reason: text,
    };
  }
  busy.value = true;
  error.value = '';
  try {
    const result = await supportCasesApi.resolveInterruption(props.supportCase.id, pendingCommand.value);
    if (run !== commandGeneration) return;
    if (result.case.id !== props.supportCase.id || result.order.id !== options.value.serviceOrderId) {
      throw new Error('Backend returned a result for another case or order.');
    }
    const message = action === 'CLOSE_FOR_REBOOK'
        ? 'Kết quả đã được cập nhật. Khách cần xác nhận lịch và giá mới.'
        : `Kết quả đã được cập nhật: yêu cầu ${result.case.status === 'rejected' ? 'bị từ chối' : 'đã xử lý'}, đơn giữ nguyên trạng thái.`;
    pendingCommand.value = null;
    pendingAction.value = null;
    confirmOpen.value = false;
    needsPreflight.value = false;
    emit('done', message);
  } catch (reasonValue) {
    if (run !== commandGeneration) return;
    confirmOpen.value = false;
    const status = reasonValue && typeof reasonValue === 'object' && 'response' in reasonValue
      ? (reasonValue as { response?: { status?: number } }).response?.status : undefined;
    if (status && status >= 400 && status < 500 && status !== 408) {
      needsPreflight.value = true;
      error.value = 'Trạng thái yêu cầu đã thay đổi. Tải lại điều kiện xử lý trước khi tiếp tục.';
    } else {
      error.value = 'Chưa xác nhận được kết quả. Có thể thử lại đúng lệnh an toàn; không tạo lệnh mới.';
    }
  } finally {
    if (run === commandGeneration) busy.value = false;
  }
}

function retryCommand() {
  if (!pendingCommand.value || busy.value) return;
  pendingAction.value = pendingCommand.value.action;
  void runCommand();
}

function cancelConfirmation() {
  if (busy.value || pendingCommand.value) return;
  confirmOpen.value = false;
  pendingAction.value = null;
}

watch(() => [props.supportCase.id, props.supportCase.serviceOrderId, props.supportCase.workflowVersion], () => {
  ++commandGeneration;
  busy.value = false;
  confirmOpen.value = false;
  reason.value = '';
  pendingCommand.value = null;
  pendingAction.value = null;
  needsPreflight.value = false;
  void load();
});
onMounted(load);
</script>

<template>
  <FhCard title="Xử lý yêu cầu" data-testid="replacement-panel">
    <p class="mb-4 text-sm text-ink-600 text-pretty">Mỗi quyết định được máy chủ kiểm tra và ghi nhận cùng với trạng thái đơn. Tiền, ưu đãi và báo giá không được chuyển sang thợ khác.</p>
    <p v-if="supportCase.reasonClass" class="mb-4 text-sm text-ink-600 text-pretty">Đây là xử lý vận hành của đơn, tách biệt với kết luận trách nhiệm và điểm uy tín của kỹ thuật viên.</p>
    <FhSkeleton v-if="loading" height="40px" :count="3" />
    <div v-else-if="loadError" class="text-sm text-ink-700" role="alert">{{ CONSOLE_LOAD_ERROR }} <button type="button" class="ml-1 font-medium text-brand-700 hover:underline cursor-pointer" @click="needsPreflight ? emit('refresh') : load()">{{ needsPreflight ? 'Tải lại hồ sơ' : 'Thử lại' }}</button></div>
    <template v-else-if="options">
      <div class="mb-4 grid gap-2 rounded-[var(--radius-sm)] border border-ink-200/90 bg-ink-50/70 p-3 text-xs text-ink-700 sm:grid-cols-2" data-testid="replacement-preflight-flags">
        <p>Báo giá đã duyệt: <strong>{{ options.flags.approvedQuote ? 'Có' : 'Không' }}</strong></p>
        <p>Hóa đơn: <strong>{{ options.flags.invoice ? 'Có' : 'Không' }}</strong></p>
        <p>Thanh toán: <strong>{{ options.flags.payment ? 'Cần kiểm tra' : 'Chưa ghi nhận' }}</strong></p>
        <p>Ưu đãi: <strong>{{ options.flags.voucher ? 'Có liên quan' : 'Không' }}</strong></p>
        <p>Báo giá đang mở: <strong>{{ options.flags.openQuote ? 'Có' : 'Không' }}</strong></p>
        <p>Thiết bị chưa xong trong lượt: <strong>{{ options.flags.incompleteSiblings ? 'Có' : 'Không' }}</strong></p>
      </div>

      <div v-if="!closeForRebook?.allowed" class="space-y-1 text-sm text-ink-600" data-testid="replacement-close-blocked">
        <p class="font-medium text-ink-900">Chưa thể kết thúc đơn để đặt lại</p>
        <ul class="list-inside list-disc"><li v-for="message in explainReasons(closeForRebook?.reasons ?? [])" :key="message">{{ message }}</li></ul>
      </div>

      <div v-if="!reject?.allowed" class="mt-2 text-sm text-ink-600">
        <p class="font-medium text-ink-900">Chưa thể từ chối yêu cầu</p>
        <ul class="list-inside list-disc"><li v-for="message in explainReasons(reject?.reasons ?? [])" :key="message">{{ message }}</li></ul>
      </div>
      <p v-if="options.visitGroupId" class="mt-3 text-sm text-ink-700">Đơn thuộc một lượt nhiều thiết bị. Kiểm tra các thiết bị còn lại trước khi kết thúc đơn này.</p>
      <label v-if="closeForRebook?.allowed || reject?.allowed" class="mt-4 flex flex-col gap-1.5 text-sm font-medium text-ink-700">Lý do xử lý (10–2.000 ký tự)
        <textarea v-model="reason" :disabled="busy || !!pendingCommand || disabled" rows="3" maxlength="2000" :class="consoleTextarea" data-testid="replacement-reason" placeholder="Nhập lý do xử lý trước khi chọn hành động bên dưới" />
      </label>

      <div class="mt-4 flex flex-wrap gap-2 [&>button]:max-w-full [&>button]:whitespace-normal">
        <FhButton v-if="closeForRebook?.allowed" variant="secondary" size="md" :disabled="busy || !!pendingCommand || disabled" data-testid="replacement-action-CLOSE_FOR_REBOOK" @click="confirm('CLOSE_FOR_REBOOK')">Kết thúc đơn để khách đặt lại</FhButton>
        <FhButton v-if="reject?.allowed" variant="secondary" size="md" :disabled="busy || !!pendingCommand || disabled" data-testid="replacement-action-REJECT_REQUEST" @click="confirm('REJECT_REQUEST')">Từ chối yêu cầu</FhButton>
        <FhButton v-if="!pendingCommand" variant="ghost" size="md" :disabled="busy || disabled" data-testid="replacement-options-retry" @click="load">Tải lại điều kiện</FhButton>
      </div>
      <Transition name="fh-fade-slide">
        <p v-if="error" class="mt-2 rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">{{ error }}</p>
      </Transition>
      <FhButton v-if="pendingCommand && !needsPreflight" variant="secondary" size="md" :loading="busy" :disabled="busy" data-testid="replacement-command-retry" @click="retryCommand">Thử lại đúng lệnh</FhButton>
      <FhButton v-if="needsPreflight" variant="secondary" size="md" :disabled="busy" data-testid="replacement-command-refresh" @click="load">Tải lại trạng thái</FhButton>
    </template>

    <Transition name="fh-modal">
      <div v-if="confirmOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4" @click.self="cancelConfirmation" @keydown.esc="cancelConfirmation">
        <section ref="dialog" class="fh-modal-panel w-full max-w-lg space-y-4 rounded-[var(--radius-lg)] border border-ink-200/90 bg-white p-5 shadow-(--shadow-e3) sm:p-6" role="dialog" aria-modal="true" aria-labelledby="replacement-confirm-title" data-testid="replacement-confirm-dialog">
          <h2 id="replacement-confirm-title" class="text-lg font-semibold text-ink-900">Xác nhận xử lý yêu cầu</h2>
          <p class="text-sm text-ink-700">{{ confirmationText }}</p>
          <p class="rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">Điều kiện được kiểm tra lại khi gửi. Nếu có thay đổi, máy chủ từ chối và yêu cầu tải lại trạng thái.</p>
          <div class="flex flex-wrap justify-end gap-2"><FhButton variant="ghost" size="md" :disabled="busy || !!pendingCommand || disabled" @click="cancelConfirmation">Quay lại</FhButton><FhButton size="md" :loading="busy" :disabled="busy" data-testid="replacement-confirm" @click="runCommand">Xác nhận</FhButton></div>
        </section>
      </div>
    </Transition>
  </FhCard>
</template>
