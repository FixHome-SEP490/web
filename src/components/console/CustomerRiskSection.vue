<script setup lang="ts">
// Part A: "Rủi ro khi nhận việc" in the customer drawer. Shows the label technicians see, only the reasons that
// are true now, an override that hides the label for 7/14/30 days and its history. Writes need
// customer_risk:override on a Service Manager account (BE refuses Admin, so Admin never sees the buttons); a 403
// from the server says so in words.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import {
  CUSTOMER_RISK_OVERRIDE_DAYS,
  CUSTOMER_RISK_REASON_MAX,
  CUSTOMER_RISK_REASON_MIN,
  customerRiskApi,
  customerRiskWriteFailure,
  type CustomerRisk,
  type CustomerRiskHistoryItem,
  type CustomerRiskOverrideDays,
} from '../../api/customer-risk.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import {
  customerRiskHistoryMeta,
  customerRiskHistoryTitle,
  customerRiskOverrideText,
  customerRiskOverrideUntil,
  customerRiskReasonText,
  customerRiskWriteText,
} from '../../utils/customer-risk';

const props = defineProps<{ customerId: string }>();

const auth = useAuthStore();
const canOverride = computed(() => auth.hasRole('SERVICE_MANAGER') && auth.hasPermission('customer_risk:override'));

type ReadState = 'loading' | 'ready' | 'denied' | 'error';
const state = ref<ReadState>('loading');
const risk = ref<CustomerRisk | null>(null);
const notice = ref('');

const historyOpen = ref(false);
const historyState = ref<'idle' | ReadState>('idle');
const history = ref<CustomerRiskHistoryItem[]>([]);

let readRun = 0;
let readController: AbortController | null = null;
let historyRun = 0;
let historyController: AbortController | null = null;

function scope(controller: AbortController) {
  return { accessToken: auth.token ?? '', signal: controller.signal };
}

async function loadRisk() {
  const run = ++readRun;
  readController?.abort();
  const controller = new AbortController();
  readController = controller;
  const id = props.customerId;
  state.value = 'loading';
  try {
    const fresh = await customerRiskApi.get(id, scope(controller));
    if (run !== readRun || id !== props.customerId) return;
    risk.value = fresh;
    state.value = 'ready';
  } catch (reason) {
    if (run !== readRun || controller.signal.aborted) return;
    risk.value = null;
    state.value = getHttpStatus(reason) === 403 ? 'denied' : 'error';
  } finally {
    if (readController === controller) readController = null;
  }
}

async function loadHistory() {
  const run = ++historyRun;
  historyController?.abort();
  const controller = new AbortController();
  historyController = controller;
  const id = props.customerId;
  historyState.value = 'loading';
  try {
    const rows = await customerRiskApi.history(id, scope(controller));
    if (run !== historyRun || id !== props.customerId) return;
    history.value = rows;
    historyState.value = 'ready';
  } catch (reason) {
    if (run !== historyRun || controller.signal.aborted) return;
    history.value = [];
    historyState.value = getHttpStatus(reason) === 403 ? 'denied' : 'error';
  } finally {
    if (historyController === controller) historyController = null;
  }
}

function toggleHistory() {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value && historyState.value === 'idle') void loadHistory();
}

function resetAll() {
  readRun += 1;
  historyRun += 1;
  readController?.abort();
  historyController?.abort();
  readController = null;
  historyController = null;
  risk.value = null;
  notice.value = '';
  historyOpen.value = false;
  historyState.value = 'idle';
  history.value = [];
  closeDialog(true);
}

// ---- One dialog for both writes. The request id is made when the dialog opens, so a retry after a lost answer
// is the same request for the server.
type DialogMode = 'override' | 'clear';
const dialogMode = ref<DialogMode | null>(null);
const dialogDays = ref<CustomerRiskOverrideDays>(7);
const dialogReason = ref('');
const dialogError = ref('');
const saving = ref(false);
let requestId = '';

const reasonLength = computed(() => dialogReason.value.trim().length);
const reasonValid = computed(
  () => reasonLength.value >= CUSTOMER_RISK_REASON_MIN && reasonLength.value <= CUSTOMER_RISK_REASON_MAX,
);
const dialogTitle = computed(() => (dialogMode.value === 'clear' ? 'Khôi phục nhãn rủi ro' : 'Tạm bỏ nhãn rủi ro'));
const dialogConsequence = computed(() =>
  dialogMode.value === 'clear'
    ? 'Thợ sẽ thấy lại nhãn ngay nếu khách vẫn còn lý do cảnh báo.'
    : `Thợ sẽ không thấy nhãn tới ${customerRiskOverrideUntil(dialogDays.value)}.`,
);
const reasonHintId = 'customer-risk-reason-hint';

// The server expects a uuid.
function newRequestId(): string {
  const native = globalThis.crypto?.randomUUID?.();
  if (native) return native;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function openDialog(mode: DialogMode) {
  dialogMode.value = mode;
  dialogDays.value = 7;
  dialogReason.value = '';
  dialogError.value = '';
  notice.value = '';
  requestId = newRequestId();
}

function closeDialog(force = false) {
  if (saving.value && !force) return;
  dialogMode.value = null;
  dialogError.value = '';
}

// A new choice is a new request.
watch([dialogDays, dialogReason], () => {
  if (dialogMode.value && !saving.value) requestId = newRequestId();
});

async function submitDialog() {
  const mode = dialogMode.value;
  if (!mode || saving.value || !reasonValid.value || !canOverride.value) return;
  const id = props.customerId;
  const controller = new AbortController();
  saving.value = true;
  dialogError.value = '';
  try {
    if (mode === 'override') {
      await customerRiskApi.override(id, { days: dialogDays.value, reason: dialogReason.value, requestId }, scope(controller));
    } else {
      await customerRiskApi.clearOverride(id, { reason: dialogReason.value, requestId }, scope(controller));
    }
    if (id !== props.customerId) return;
    saving.value = false;
    closeDialog(true);
    notice.value = mode === 'override' ? 'Đã tạm bỏ nhãn.' : 'Đã khôi phục nhãn.';
    void loadRisk();
    if (historyState.value !== 'idle') void loadHistory();
  } catch (reason) {
    if (id !== props.customerId) return;
    const failure = customerRiskWriteFailure(reason);
    if (failure === 'conflict') {
      saving.value = false;
      closeDialog(true);
      notice.value = customerRiskWriteText('conflict');
      void loadRisk();
      if (historyState.value !== 'idle') void loadHistory();
      return;
    }
    // A reused id gets a fresh one, so pressing again is a new request.
    if (failure === 'reused') requestId = newRequestId();
    dialogError.value = customerRiskWriteText(failure);
  } finally {
    saving.value = false;
  }
}

watch(() => props.customerId, () => {
  resetAll();
  void loadRisk();
}, { immediate: true });

onBeforeUnmount(() => {
  readRun += 1;
  historyRun += 1;
  readController?.abort();
  historyController?.abort();
});
</script>

<template>
  <section class="py-2" aria-labelledby="customer-risk-title" data-testid="customer-risk-section">
    <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
      <h3 id="customer-risk-title" class="font-semibold text-ink-900">Rủi ro khi nhận việc</h3>
      <span
        v-if="state === 'ready' && risk"
        class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
        :class="risk.highRisk
          ? 'border border-warning-200 bg-warning-50 text-warning-800'
          : risk.override ? 'bg-ink-100 text-ink-700' : 'bg-success-50 text-success-800'"
        data-testid="customer-risk-badge"
      >
        <template v-if="risk.highRisk"><span aria-hidden="true">⚠</span> Rủi ro cao</template>
        <template v-else-if="risk.override">Đang tạm bỏ nhãn</template>
        <template v-else>Không có nhãn</template>
      </span>
    </div>

    <p v-if="state === 'loading'" class="pb-2 text-xs text-ink-500" role="status">Đang tải rủi ro của khách…</p>
    <p v-else-if="state === 'denied'" class="pb-2 text-xs text-ink-600" role="note" data-testid="customer-risk-denied">
      Bạn chưa có quyền xem rủi ro của khách.
    </p>
    <div v-else-if="state === 'error'" class="pb-2 text-xs text-danger-700" role="alert" data-testid="customer-risk-error">
      Chưa tải được rủi ro của khách.
      <button type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline" @click="loadRisk">Thử lại</button>
    </div>

    <template v-else-if="risk">
      <ul v-if="risk.reasons.length" class="list-disc space-y-1 pb-2 pl-5 text-xs text-ink-800" data-testid="customer-risk-reasons">
        <li v-for="reason in risk.reasons" :key="`${reason.code}-${reason.refId ?? ''}`" data-testid="customer-risk-reason">
          {{ customerRiskReasonText(reason) }}
        </li>
      </ul>
      <p v-else class="pb-2 text-xs text-ink-500" data-testid="customer-risk-none">Không có cảnh báo</p>

      <p v-if="risk.override" class="pb-2 text-xs text-ink-700" data-testid="customer-risk-override-line">
        {{ customerRiskOverrideText(risk.override) }}
      </p>

      <div v-if="canOverride" class="flex flex-wrap gap-2 pb-2">
        <button
          v-if="!risk.override && risk.highRisk"
          type="button"
          class="inline-flex min-h-11 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="customer-risk-override-open"
          @click="openDialog('override')"
        >
          Tạm bỏ nhãn…
        </button>
        <button
          v-if="risk.override"
          type="button"
          class="inline-flex min-h-11 cursor-pointer items-center rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          data-testid="customer-risk-restore-open"
          @click="openDialog('clear')"
        >
          Khôi phục nhãn
        </button>
      </div>
    </template>

    <p v-if="notice" class="pb-2 text-xs text-ink-700" role="status" data-testid="customer-risk-notice">{{ notice }}</p>

    <div v-if="state === 'ready'">
      <button
        type="button"
        class="inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        :aria-expanded="historyOpen"
        aria-controls="customer-risk-history"
        data-testid="customer-risk-history-toggle"
        @click="toggleHistory"
      >
        {{ historyOpen ? 'Ẩn lịch sử thay đổi nhãn' : 'Lịch sử thay đổi nhãn' }}
      </button>
      <div v-show="historyOpen" id="customer-risk-history" class="pb-2 text-xs">
        <p v-if="historyState === 'loading'" class="text-ink-500" role="status">Đang tải lịch sử…</p>
        <p v-else-if="historyState === 'denied'" class="text-ink-600">Bạn chưa có quyền xem lịch sử nhãn.</p>
        <p v-else-if="historyState === 'error'" class="text-danger-700" role="alert">
          Chưa tải được lịch sử.
          <button type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700 hover:underline" @click="loadHistory">Thử lại</button>
        </p>
        <ul v-else-if="history.length" class="divide-y divide-ink-100">
          <li v-for="item in history" :key="item.id" class="py-2" data-testid="customer-risk-history-row">
            <span class="block font-medium text-ink-800">{{ customerRiskHistoryTitle(item) }}</span>
            <span v-if="item.reason" class="block break-words text-ink-700">{{ item.reason }}</span>
            <span v-if="customerRiskHistoryMeta(item)" class="block font-num text-ink-500">{{ customerRiskHistoryMeta(item) }}</span>
          </li>
        </ul>
        <p v-else-if="historyState === 'ready'" class="text-ink-500">Chưa có thay đổi nào.</p>
      </div>
    </div>

    <FhConfirmDialog
      :open="dialogMode !== null"
      :title="dialogTitle"
      :consequence="dialogConsequence"
      :confirm-text="dialogMode === 'clear' ? 'Khôi phục nhãn' : 'Tạm bỏ nhãn'"
      :danger="false"
      :loading="saving"
      :confirm-disabled="!reasonValid"
      @cancel="closeDialog()"
      @confirm="submitDialog"
    >
      <div class="space-y-3 text-sm" data-testid="customer-risk-dialog">
        <fieldset v-if="dialogMode === 'override'">
          <legend class="mb-1.5 font-medium text-ink-800">Tạm bỏ trong</legend>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="days in CUSTOMER_RISK_OVERRIDE_DAYS"
              :key="days"
              class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border px-3"
              :class="dialogDays === days ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-ink-200 text-ink-800'"
            >
              <input v-model="dialogDays" type="radio" name="customer-risk-days" :value="days" :disabled="saving" :data-testid="`customer-risk-days-${days}`" />
              {{ days }} ngày
            </label>
          </div>
        </fieldset>
        <label class="block">
          <span class="mb-1.5 block font-medium text-ink-800">Lý do (bắt buộc)</span>
          <textarea
            v-model="dialogReason"
            rows="3"
            :maxlength="CUSTOMER_RISK_REASON_MAX"
            :disabled="saving"
            :aria-describedby="reasonHintId"
            class="w-full rounded-[var(--radius-sm)] border border-ink-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            data-testid="customer-risk-dialog-reason"
          />
          <span :id="reasonHintId" class="mt-1 block text-xs text-ink-500">
            Từ {{ CUSTOMER_RISK_REASON_MIN }} đến {{ CUSTOMER_RISK_REASON_MAX }} ký tự · <span class="font-num">{{ reasonLength }}</span>
          </span>
        </label>
        <p v-if="dialogError" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-800" data-testid="customer-risk-dialog-error">
          {{ dialogError }}
        </p>
      </div>
    </FhConfirmDialog>
  </section>
</template>
