<script setup lang="ts">
// SM R2 B01/B03 (Backend 41d1b22): the case owner proposes a new booking with another technician; the customer
// agrees or not in the app. Every button follows a capability of the workbench, never a guess from the status.
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Copy } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { orderSupportPath } from '../../utils/support-link';
import FhButton from '../FhButton.vue';
import { consoleLabel, consoleTextarea } from './console-ui';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import {
  supportCasesApi,
  type CloseRebookOutcome,
  type SupportCommandFailure,
  type SupportWorkbench,
} from '../../api/support-cases.api';

const props = defineProps<{
  workbench: SupportWorkbench;
  serviceOrderId?: string | null;
  disabled?: boolean;
  /** D01: a safety pause holds the order; closing the case waits until it is released. */
  closeBlocked?: boolean;
}>();
const emit = defineEmits<{ conflict: []; done: [message: string] }>();

const command = useSupportCommand();
const publicReason = ref('');
const closeOutcome = ref<CloseRebookOutcome | ''>('');
const publicNote = ref('');
const formError = ref('');

const proposal = computed(() => props.workbench.rebookProposal);
const visible = computed(() => !!proposal.value || props.workbench.canProposeRebook
  || props.workbench.canWithdrawProposal || props.workbench.canCloseRebook);
const locked = computed(() => !!props.disabled || command.busy.value);
const pendingProposal = computed(() => proposal.value?.status === 'PENDING');
const newOrderPath = computed(() => props.workbench.rebookServiceOrderId
  ? `/console/orders/${encodeURIComponent(props.workbench.rebookServiceOrderId)}` : null);

/**
 * Customers on the mobile app have no answer button yet (no mobile change this round): the manager sends them the
 * web link of their order's support card. Only the internal path on this site, never a token or personal data.
 */
const customerLink = computed(() => props.serviceOrderId
  ? orderSupportPath(`/app/orders/${encodeURIComponent(props.serviceOrderId)}`, props.workbench.caseId) : null);

async function copyCustomerLink() {
  if (!customerLink.value) return;
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('clipboard');
    await navigator.clipboard.writeText(`${window.location.origin}${customerLink.value}`);
    toast.success('Đã chép link xác nhận cho khách');
  } catch {
    toast.error('Chưa chép được link. Hãy thử lại.');
  }
}

const statusText = computed(() => {
  switch (proposal.value?.status) {
    case 'PENDING': return 'Đã gửi phương án. Đang chờ khách trả lời; đơn hiện tại chưa thay đổi.';
    case 'ACCEPTED': return props.workbench.rebookServiceOrderId
      ? 'Khách đã đồng ý. Lịch hẹn đặt lại đã có kỹ thuật viên nhận.'
      : 'Khách đã đồng ý. Đơn cũ đã dừng; khách tự chọn lịch và kỹ thuật viên mới.';
    case 'DECLINED': return 'Khách chưa đồng ý. Đơn hiện tại giữ nguyên.';
    case 'INVALIDATED': return 'Phương án trước đã hết hiệu lực.';
    default: return '';
  }
});

// Another case or a fresh copy of it: the forms start over.
watch(() => props.workbench.caseId, () => {
  command.reset();
  publicReason.value = '';
  closeOutcome.value = '';
  publicNote.value = '';
  formError.value = '';
});
watch(() => props.workbench.rebookServiceOrderId, (id) => {
  if ((id && closeOutcome.value === 'NOT_REBOOKED') || (!id && closeOutcome.value === 'REBOOKED')) closeOutcome.value = '';
});

function failureText(failure: SupportCommandFailure | 'blocked' | 'busy'): string | null {
  switch (failure) {
    case 'version_changed':
    case 'not_owner':
    case 'unavailable':
    case 'not_found':
      emit('conflict');
      return null;
    case 'command_reused':
    case 'blocked':
      return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    case 'forbidden': return 'Bạn không còn quyền thao tác hồ sơ này.';
    case 'invalid': return 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.';
    case 'busy': return null;
    default: return 'Chưa gửi được. Bấm gửi lại, hệ thống không ghi hai lần.';
  }
}

async function send(fingerprint: string, action: (commandId: string) => Promise<unknown>, success: string) {
  if (locked.value) return;
  formError.value = '';
  const result = await command.run(fingerprint, action);
  if (result.ok) {
    publicReason.value = '';
    publicNote.value = '';
    closeOutcome.value = '';
    emit('done', success);
    return;
  }
  formError.value = failureText(result.failure) ?? '';
}

function propose() {
  const reason = publicReason.value.trim();
  if (reason.length < 10 || reason.length > 500) {
    formError.value = 'Lý do gửi khách cần từ 10 đến 500 ký tự.';
    return;
  }
  const { caseId, workflowVersion } = props.workbench;
  void send(`propose:${caseId}:${workflowVersion}:${reason}`,
    commandId => supportCasesApi.proposeRebook(caseId, { commandId, expectedVersion: workflowVersion, publicReason: reason }),
    'Đã gửi phương án cho khách.');
}

function withdraw() {
  const target = proposal.value;
  if (!target || target.status !== 'PENDING') return;
  const { caseId, workflowVersion } = props.workbench;
  void send(`withdraw:${caseId}:${workflowVersion}:${target.id}`,
    commandId => supportCasesApi.withdrawRebookProposal(caseId, target.id, { commandId, expectedVersion: workflowVersion }),
    'Đã rút phương án.');
}

function closeCase() {
  const note = publicNote.value.trim();
  const outcome = closeOutcome.value;
  if (!props.workbench.canCloseRebook || props.closeBlocked) return;
  if (!outcome || (outcome === 'NOT_REBOOKED' && (props.workbench.rebookServiceOrderId || proposal.value?.status !== 'DECLINED'))
    || (outcome === 'REBOOKED' && !props.workbench.rebookServiceOrderId)) {
    formError.value = 'Chọn kết quả đặt lại.';
    return;
  }
  if (note.length < 10 || note.length > 500) {
    formError.value = 'Ghi chú gửi khách cần từ 10 đến 500 ký tự.';
    return;
  }
  const { caseId, workflowVersion } = props.workbench;
  void send(`close:${caseId}:${workflowVersion}:${outcome}:${note}`,
    commandId => supportCasesApi.closeRebook(caseId, { commandId, expectedVersion: workflowVersion, outcome, publicNote: note }),
    'Đã đóng hồ sơ.');
}
</script>

<template>
  <section v-if="visible" id="case-rebook" tabindex="-1"
    class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="rebook-proposal-panel">
    <div>
      <h2 class="text-base font-semibold text-ink-900">Đặt lại với kỹ thuật viên khác</h2>
      <p v-if="!proposal" class="mt-1 text-sm text-ink-600">
        Gửi phương án cho khách. Đơn hiện tại chỉ dừng khi khách đồng ý trong ứng dụng.
      </p>
    </div>

    <div v-if="proposal" class="space-y-2 rounded-xl bg-ink-50 px-4 py-3 text-sm text-ink-800" data-testid="rebook-proposal-status"
      :data-status="proposal.status">
      <p>{{ statusText }}</p>
      <p class="text-xs text-ink-500">
        Gửi lúc {{ formatSupportDate(proposal.proposedAt) }}<template v-if="proposal.decidedAt"> · Khách trả lời lúc {{ formatSupportDate(proposal.decidedAt) }}</template>
      </p>
      <p v-if="proposal.status === 'DECLINED' && proposal.declineNote" class="whitespace-pre-line" data-testid="rebook-decline-note">
        Ghi chú của khách: {{ proposal.declineNote }}
      </p>
      <div v-if="proposal.status === 'PENDING' && customerLink" class="space-y-1 border-t border-ink-100 pt-2" data-testid="rebook-customer-link">
        <p class="text-xs text-ink-600">Khách dùng app chưa có nút xác nhận. Gửi khách link này để xác nhận trên web.</p>
        <button type="button" data-testid="rebook-copy-link"
          class="inline-flex min-h-11 items-center gap-1.5 font-medium text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500"
          @click="copyCustomerLink">
          <Copy :size="14" aria-hidden="true" /> Chép link xác nhận
        </button>
      </div>
      <RouterLink v-if="newOrderPath" :to="newOrderPath" data-testid="rebook-new-order"
        class="inline-flex min-h-11 items-center font-medium text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500">
        Xem đơn mới
      </RouterLink>
    </div>

    <form v-if="workbench.canProposeRebook" class="space-y-3" data-testid="rebook-propose-form" @submit.prevent="propose">
      <label :class="consoleLabel">Lý do gửi khách (khách sẽ đọc, 10–500 ký tự)
        <textarea v-model="publicReason" :class="consoleTextarea" rows="3" maxlength="500" :disabled="locked"
          data-testid="rebook-public-reason" />
      </label>
      <FhButton type="submit" :loading="command.busy.value" :disabled="locked" data-testid="rebook-propose">Gửi phương án cho khách</FhButton>
    </form>

    <div v-if="workbench.canWithdrawProposal" class="flex flex-wrap items-center gap-3">
      <FhButton variant="secondary" :loading="command.busy.value" :disabled="locked" data-testid="rebook-withdraw" @click="withdraw">Rút phương án</FhButton>
    </div>
    <p v-if="pendingProposal && workbench.canWithdrawProposal" class="text-sm text-ink-600" data-testid="rebook-close-hint">
      Muốn đóng hồ sơ khi khách chưa trả lời? Rút phương án trước.
    </p>

    <p v-if="workbench.canCloseRebook && closeBlocked" class="border-t border-ink-100 pt-4 text-sm text-warning-800" data-testid="rebook-close-paused">
      <a href="#case-safety-pause" class="underline">Gỡ tạm dừng trước khi đóng ca.</a>
    </p>
    <form v-else-if="workbench.canCloseRebook" class="space-y-3 border-t border-ink-100 pt-4" data-testid="rebook-close-form" @submit.prevent="closeCase">
      <fieldset class="space-y-2">
        <legend class="text-sm font-medium text-ink-700">Kết quả đặt lại</legend>
        <label v-if="workbench.rebookServiceOrderId" class="flex min-h-11 items-center gap-2 text-sm text-ink-800">
          <input v-model="closeOutcome" type="radio" value="REBOOKED" :disabled="locked" data-testid="rebook-outcome-rebooked">
          Khách đã đặt lại và có kỹ thuật viên nhận
        </label>
        <label v-if="!workbench.rebookServiceOrderId && proposal?.status === 'DECLINED'" class="flex min-h-11 items-center gap-2 text-sm text-ink-800">
          <input v-model="closeOutcome" type="radio" value="NOT_REBOOKED" :disabled="locked" data-testid="rebook-outcome-not-rebooked">
          Không đặt lại
        </label>
      </fieldset>
      <label :class="consoleLabel">Ghi chú gửi khách (10–500 ký tự)
        <textarea v-model="publicNote" :class="consoleTextarea" rows="2" maxlength="500" :disabled="locked" data-testid="rebook-public-note" />
      </label>
      <FhButton type="submit" variant="secondary" :loading="command.busy.value" :disabled="locked" data-testid="rebook-close">Đóng hồ sơ</FhButton>
    </form>

    <p v-if="formError" role="alert" class="text-sm text-danger-700" data-testid="rebook-form-error">{{ formError }}</p>
  </section>
</template>
