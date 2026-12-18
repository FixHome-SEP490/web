<script setup lang="ts">
// SM R2 C05 (Backend bf750fe): the case owner notes each call and any callback promised. Internal only. Noting a call
// does not move the case version, so other open forms on the page keep working. Nothing calls or cancels on its own.
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import FhButton from '../FhButton.vue';
import { consoleLabel, consoleTextarea } from './console-ui';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import {
  CONTACT_OUTCOMES,
  supportCasesApi,
  type ContactOutcome,
  type ContactParty,
  type SupportCommandFailure,
  type SupportWorkbench,
} from '../../api/support-cases.api';

const props = defineProps<{
  workbench: SupportWorkbench;
  /** The case has a technician: only then may the technician be noted as called. */
  hasTechnician: boolean;
  /** The signed-in manager owns this open case. */
  canRecord: boolean;
  currentUserId?: string | null;
  /** The case's order: its Console page holds the call buttons (tel:) under that page's own permissions. */
  serviceOrderId?: string | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ conflict: []; done: [message: string] }>();

const PARTY_LABELS: Record<ContactParty, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên' };
const OUTCOME_LABELS: Record<ContactOutcome, string> = {
  REACHED: 'Đã nói chuyện',
  NO_ANSWER: 'Không nghe máy',
  BUSY: 'Máy bận',
  WRONG_NUMBER: 'Sai số',
  CALLBACK_REQUESTED: 'Hẹn gọi lại',
};
const MAX_DAYS = 14;

const command = useSupportCommand();
const party = ref<ContactParty>('customer');
const outcome = ref<ContactOutcome | ''>('');
const callbackLocal = ref('');
const note = ref('');
const formError = ref('');

const locked = computed(() => !!props.disabled || command.busy.value);
const needsCallback = computed(() => outcome.value === 'CALLBACK_REQUESTED');
const rows = computed(() => props.workbench.contactAttempts ?? []);
/** Calling happens on the order page; opening the dialer there records nothing and does not mean a call was made. */
const orderPath = computed(() => props.serviceOrderId ? `/console/orders/${encodeURIComponent(props.serviceOrderId)}` : null);
const visible = computed(() => props.canRecord || rows.value.length > 0 || !!props.workbench.nextCallbackAt);

watch(() => props.workbench.caseId, () => {
  command.reset();
  party.value = 'customer';
  outcome.value = '';
  callbackLocal.value = '';
  note.value = '';
  formError.value = '';
});
watch(() => props.hasTechnician, (has) => { if (!has) party.value = 'customer'; });

function byLabel(recordedBy: string) {
  return props.currentUserId && recordedBy === props.currentUserId ? 'Bạn' : 'Quản lý khác';
}

function failureText(failure: SupportCommandFailure | 'blocked' | 'busy'): string | null {
  switch (failure) {
    case 'not_owner':
    case 'unavailable':
    case 'version_changed':
    case 'not_found':
      emit('conflict');
      return null;
    case 'command_reused':
    case 'blocked':
      return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi ghi lại.';
    case 'invalid': return `Giờ hẹn gọi lại phải sau thời điểm hiện tại và trong ${MAX_DAYS} ngày tới.`;
    case 'forbidden': return 'Bạn không còn quyền ghi liên hệ cho hồ sơ này.';
    case 'busy': return null;
    default: return 'Chưa ghi được. Bấm ghi lại, hệ thống không ghi hai lần.';
  }
}

async function submit() {
  if (locked.value || !props.canRecord) return;
  formError.value = '';
  const chosen = outcome.value;
  if (!chosen) {
    formError.value = 'Chọn kết quả cuộc gọi.';
    return;
  }
  const text = note.value.trim();
  if (text.length > 500) {
    formError.value = 'Ghi chú tối đa 500 ký tự.';
    return;
  }
  let callbackAt: string | undefined;
  if (needsCallback.value) {
    const when = callbackLocal.value ? new Date(callbackLocal.value) : null;
    const now = Date.now();
    if (!when || Number.isNaN(when.getTime()) || when.getTime() <= now || when.getTime() > now + MAX_DAYS * 86_400_000) {
      formError.value = `Chọn giờ hẹn gọi lại sau thời điểm hiện tại và trong ${MAX_DAYS} ngày tới.`;
      return;
    }
    callbackAt = when.toISOString();
  }
  const target: ContactParty = party.value === 'technician' && props.hasTechnician ? 'technician' : 'customer';
  const caseId = props.workbench.caseId;
  const result = await command.run(`${caseId}:${target}:${chosen}:${callbackAt ?? ''}:${text}`,
    commandId => supportCasesApi.recordContactAttempt(caseId, {
      commandId, party: target, outcome: chosen, ...(callbackAt ? { callbackAt } : {}), ...(text ? { note: text } : {}),
    }));
  if (result.ok) {
    outcome.value = '';
    callbackLocal.value = '';
    note.value = '';
    emit('done', 'Đã ghi kết quả liên hệ.');
    return;
  }
  formError.value = failureText(result.failure) ?? '';
}
</script>

<template>
  <section v-if="visible" id="case-contact-log" tabindex="-1"
    class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="contact-attempts-panel">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-base font-semibold text-ink-900">Nhật ký liên hệ</h2>
      <span v-if="workbench.nextCallbackAt" class="rounded-full px-2.5 py-1 text-xs font-medium"
        :class="workbench.callbackOverdue ? 'bg-danger-50 text-danger-700' : 'bg-warning-50 text-warning-800'"
        data-testid="contact-next-callback" :data-overdue="workbench.callbackOverdue ? 'true' : undefined">
        {{ workbench.callbackOverdue ? 'Đã quá giờ hẹn gọi lại' : 'Hẹn gọi lại' }} · {{ formatSupportDate(workbench.nextCallbackAt) }}
      </span>
    </div>

    <RouterLink v-if="orderPath" :to="orderPath" data-testid="contact-open-order"
      class="inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500">
      Mở đơn để gọi
    </RouterLink>

    <form v-if="canRecord" class="space-y-3" data-testid="contact-attempt-form" @submit.prevent="submit">
      <fieldset class="flex flex-wrap gap-4">
        <legend class="mb-1 text-sm font-medium text-ink-700">Đã gọi cho</legend>
        <label class="flex min-h-11 items-center gap-2 text-sm text-ink-800">
          <input v-model="party" type="radio" value="customer" :disabled="locked" data-testid="contact-party-customer"> Khách hàng
        </label>
        <label v-if="hasTechnician" class="flex min-h-11 items-center gap-2 text-sm text-ink-800">
          <input v-model="party" type="radio" value="technician" :disabled="locked" data-testid="contact-party-technician"> Kỹ thuật viên
        </label>
      </fieldset>
      <label :class="consoleLabel">Kết quả
        <select v-model="outcome" :disabled="locked" data-testid="contact-outcome"
          class="min-h-11 rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900">
          <option value="" disabled>Chọn kết quả</option>
          <option v-for="value in CONTACT_OUTCOMES" :key="value" :value="value">{{ OUTCOME_LABELS[value] }}</option>
        </select>
      </label>
      <label v-if="needsCallback" :class="consoleLabel">Giờ hẹn gọi lại (trong {{ MAX_DAYS }} ngày tới)
        <input v-model="callbackLocal" type="datetime-local" :disabled="locked" data-testid="contact-callback-at"
          class="min-h-11 rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900">
      </label>
      <label :class="consoleLabel">Ghi chú nội bộ (không bắt buộc, tối đa 500 ký tự)
        <textarea v-model="note" :class="consoleTextarea" rows="2" maxlength="500" :disabled="locked" data-testid="contact-note" />
      </label>
      <FhButton type="submit" variant="secondary" :loading="command.busy.value" :disabled="locked" data-testid="contact-attempt-submit">Ghi kết quả</FhButton>
      <p v-if="formError" role="alert" class="text-sm text-danger-700" data-testid="contact-attempt-error">{{ formError }}</p>
    </form>

    <ol v-if="rows.length" class="divide-y divide-ink-100 text-sm" data-testid="contact-attempt-list">
      <li v-for="row in rows" :key="row.id" class="space-y-0.5 py-2" data-testid="contact-attempt-row">
        <p class="font-medium text-ink-900">{{ PARTY_LABELS[row.party] }} · {{ OUTCOME_LABELS[row.outcome] }}</p>
        <p v-if="row.callbackAt" class="text-xs text-ink-700">Hẹn gọi lại lúc {{ formatSupportDate(row.callbackAt) }}</p>
        <p v-if="row.note" class="whitespace-pre-line text-xs text-ink-700">{{ row.note }}</p>
        <p class="text-xs text-ink-500">{{ byLabel(row.recordedBy) }} · {{ formatSupportDate(row.recordedAt) }}</p>
      </li>
    </ol>
    <p v-else class="text-sm text-ink-500">Chưa ghi cuộc gọi nào.</p>
  </section>
</template>
