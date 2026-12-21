<script setup lang="ts">
// SM R2 B01 (Backend 41d1b22): the manager proposed booking again with another technician. The customer agrees or
// not; nothing changes on the order until the customer agrees. The buttons follow canAccept / canDecline only.
import { computed, ref, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatDateTimeVN } from '../../utils/formatters';
import {
  supportCasesApi,
  type MySupportCase,
  type SupportCommandFailure,
} from '../../api/support-cases.api';

const props = defineProps<{ item: MySupportCase }>();
const emit = defineEmits<{ updated: [row: MySupportCase, kind: 'accepted' | 'declined']; conflict: [] }>();

const command = useSupportCommand();
const confirmOpen = ref(false);
const declineOpen = ref(false);
const declineNote = ref('');
const error = ref('');

const proposal = computed(() => props.item.rebookProposal);
const ACCEPT_HELD_TEXT = 'FixHome đang kiểm tra, đơn chưa thay đổi.';
const pending = computed(() => proposal.value?.status === 'PENDING');

watch(() => [props.item.id, proposal.value?.id, proposal.value?.version], () => {
  command.reset();
  confirmOpen.value = false;
  declineOpen.value = false;
  declineNote.value = '';
  error.value = '';
});

function failureText(failure: SupportCommandFailure | 'blocked' | 'busy'): string | null {
  switch (failure) {
    case 'version_changed':
    case 'not_owner':
    case 'unavailable':
    case 'not_found':
      emit('conflict');
      return 'Phương án vừa thay đổi. Xem lại trước khi trả lời.';
    case 'command_reused':
    case 'blocked':
      return 'Câu trả lời này đã được gửi trước đó. Sửa ghi chú rồi gửi lại.';
    case 'forbidden': return 'Bạn không có quyền trả lời phương án này.';
    case 'invalid': return 'Ghi chú chưa hợp lệ (tối đa 500 ký tự).';
    case 'busy': return null;
    default: return 'Chưa gửi được. Bấm gửi lại, hệ thống không ghi hai lần.';
  }
}

async function accept() {
  const target = proposal.value;
  if (!target?.canAccept) return;
  error.value = '';
  const caseId = props.item.id;
  const result = await command.run(`accept:${caseId}:${target.id}:${target.version}`,
    commandId => supportCasesApi.acceptRebookProposal(caseId, target.id, { commandId, expectedVersion: target.version }));
  confirmOpen.value = false;
  if (result.ok) emit('updated', result.value.case, 'accepted');
  else if (result.failure === 'unavailable') {
    // V3 A03: an older server may still offer "Đồng ý" during a safety hold and refuse it (409). Read the case again;
    // nothing is sent again by itself.
    emit('conflict');
    error.value = ACCEPT_HELD_TEXT;
  } else error.value = failureText(result.failure) ?? '';
}

async function decline() {
  const target = proposal.value;
  if (!target?.canDecline) return;
  const note = declineNote.value.trim();
  if (note.length > 500) {
    error.value = 'Ghi chú tối đa 500 ký tự.';
    return;
  }
  error.value = '';
  const caseId = props.item.id;
  const result = await command.run(`decline:${caseId}:${target.id}:${target.version}:${note}`,
    commandId => supportCasesApi.declineRebookProposal(caseId, target.id, { commandId, expectedVersion: target.version, note }));
  if (result.ok) emit('updated', result.value.case, 'declined');
  else error.value = failureText(result.failure) ?? '';
}
</script>

<template>
  <div v-if="proposal && pending" class="space-y-2 rounded-[var(--radius-sm)] border border-warning-200 bg-warning-50 p-3"
    data-testid="rebook-proposal-card">
    <p class="text-sm font-semibold text-ink-900">FixHome đề xuất đặt lại với kỹ thuật viên khác</p>
    <p v-if="proposal.publicReason" class="whitespace-pre-line text-sm text-ink-800" data-testid="rebook-proposal-reason">{{ proposal.publicReason }}</p>
    <p class="text-xs text-ink-600">
      Nếu đồng ý, đơn hiện tại sẽ dừng; bạn tự chọn lịch hẹn và kỹ thuật viên mới. Nếu không đồng ý, đơn hiện tại giữ nguyên.
    </p>
    <p class="text-xs text-ink-500">Gửi lúc {{ formatDateTimeVN(proposal.proposedAt) }}</p>

    <div v-if="declineOpen" class="space-y-2">
      <label class="flex flex-col gap-1 text-sm text-ink-700">Ghi chú cho FixHome (không bắt buộc)
        <textarea v-model="declineNote" rows="2" maxlength="500" :disabled="command.busy.value"
          class="rounded-[var(--radius-sm)] border border-ink-200 px-3 py-2 text-sm" data-testid="rebook-decline-note-input" />
      </label>
      <div class="flex flex-wrap gap-2">
        <FhButton size="sm" variant="secondary" :loading="command.busy.value" data-testid="rebook-decline-send" @click="decline">Gửi trả lời</FhButton>
        <FhButton size="sm" variant="ghost" :disabled="command.busy.value" @click="declineOpen = false">Quay lại</FhButton>
      </div>
    </div>
    <p v-if="!proposal.canAccept && proposal.acceptUnavailableReason" class="text-xs text-ink-700" role="status"
      data-testid="rebook-accept-unavailable">{{ proposal.acceptUnavailableReason }}</p>
    <div v-if="!declineOpen" class="flex flex-wrap gap-2">
      <FhButton v-if="proposal.canAccept" size="sm" :disabled="command.busy.value" data-testid="rebook-accept" @click="confirmOpen = true">Đồng ý</FhButton>
      <FhButton v-if="proposal.canDecline" size="sm" variant="secondary" :disabled="command.busy.value" data-testid="rebook-decline" @click="declineOpen = true">Không đồng ý</FhButton>
    </div>
    <p v-if="error" role="alert" class="text-xs text-danger-700" data-testid="rebook-proposal-error">{{ error }}</p>

    <FhConfirmDialog
      :open="confirmOpen"
      title="Đồng ý đặt lại với kỹ thuật viên khác?"
      consequence="Đơn hiện tại sẽ dừng. Sau đó bạn tự chọn lịch hẹn và kỹ thuật viên mới."
      confirm-text="Đồng ý"
      :danger="false"
      :loading="command.busy.value"
      @confirm="accept"
      @cancel="confirmOpen = false"
    />
  </div>
</template>
