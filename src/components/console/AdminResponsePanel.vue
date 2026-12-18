<script setup lang="ts">
// SM R2 D02 (Backend dc52e63): an Admin answers the manager's escalation on the same case. The case stays open and
// keeps its owner; the manager closes it. The note is internal (manager and Admin only).
import { ref, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { consoleLabel, consoleTextarea } from './console-ui';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { adminConclusionLabels } from '../../pages/console/support-cases.utils';
import {
  ADMIN_CONCLUSIONS,
  supportCasesApi,
  type AdminConclusion,
  type SupportCommandFailure,
} from '../../api/support-cases.api';

const props = defineProps<{ caseId: string; workflowVersion: number; disabled?: boolean }>();
const emit = defineEmits<{ conflict: []; done: [message: string] }>();

const command = useSupportCommand();
const conclusion = ref<AdminConclusion | ''>('');
const note = ref('');
const confirmOpen = ref(false);
const formError = ref('');

watch(() => props.caseId, () => {
  command.reset();
  conclusion.value = '';
  note.value = '';
  confirmOpen.value = false;
  formError.value = '';
});

function failureText(failure: SupportCommandFailure | 'blocked' | 'busy'): string | null {
  switch (failure) {
    case 'version_changed':
    case 'unavailable':
    case 'not_owner':
    case 'not_found':
      emit('conflict');
      return null;
    case 'command_reused':
    case 'blocked':
      return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    case 'forbidden': return 'Tài khoản này không có quyền trả kết quả cho hồ sơ.';
    case 'invalid': return 'Kết luận hoặc ghi chú chưa hợp lệ.';
    case 'busy': return null;
    default: return 'Chưa gửi được. Bấm gửi lại, hệ thống không ghi hai lần.';
  }
}

function ask() {
  if (props.disabled || command.busy.value) return;
  if (!conclusion.value) {
    formError.value = 'Chọn kết luận.';
    return;
  }
  const text = note.value.trim();
  if (text.length < 10 || text.length > 2000) {
    formError.value = 'Ghi chú cần từ 10 đến 2.000 ký tự.';
    return;
  }
  formError.value = '';
  confirmOpen.value = true;
}

async function send() {
  const chosen = conclusion.value;
  const text = note.value.trim();
  if (!chosen || props.disabled) return;
  const { caseId, workflowVersion } = props;
  const result = await command.run(`${caseId}:${workflowVersion}:${chosen}:${text}`,
    commandId => supportCasesApi.respondAsAdmin(caseId, { commandId, expectedVersion: workflowVersion, conclusion: chosen, note: text }));
  confirmOpen.value = false;
  if (result.ok) {
    conclusion.value = '';
    note.value = '';
    emit('done', 'Đã trả kết quả cho quản lý dịch vụ. Quản lý sẽ chốt hồ sơ.');
    return;
  }
  formError.value = failureText(result.failure) ?? '';
}
</script>

<template>
  <form id="case-admin-response" tabindex="-1"
    class="scroll-mt-24 space-y-3 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="admin-response-form" @submit.prevent="ask">
    <h2 class="text-base font-semibold text-ink-900">Trả kết quả cho quản lý</h2>
    <p class="text-sm text-ink-600">Hồ sơ vẫn do quản lý dịch vụ phụ trách và chốt. Ghi chú chỉ quản lý và quản trị viên đọc được.</p>
    <fieldset class="space-y-1">
      <legend class="mb-1 text-sm font-medium text-ink-700">Kết luận</legend>
      <label v-for="value in ADMIN_CONCLUSIONS" :key="value" class="flex min-h-11 items-center gap-2 text-sm text-ink-800">
        <input v-model="conclusion" type="radio" :value="value" :disabled="disabled || command.busy.value" :data-testid="`admin-conclusion-${value}`">
        {{ adminConclusionLabels[value] }}
      </label>
    </fieldset>
    <label :class="consoleLabel">Ghi chú cho quản lý (10–2.000 ký tự)
      <textarea v-model="note" :class="consoleTextarea" rows="3" maxlength="2000" :disabled="disabled || command.busy.value" data-testid="admin-response-note" />
    </label>
    <FhButton type="submit" :loading="command.busy.value" :disabled="disabled" data-testid="admin-response-submit">Trả kết quả</FhButton>
    <p v-if="formError" role="alert" class="text-sm text-danger-700" data-testid="admin-response-error">{{ formError }}</p>

    <FhConfirmDialog
      :open="confirmOpen"
      title="Trả kết quả cho quản lý?"
      :consequence="`Kết luận: ${conclusion ? adminConclusionLabels[conclusion] : ''}. Hồ sơ vẫn mở; quản lý dịch vụ sẽ chốt.`"
      confirm-text="Trả kết quả"
      :danger="false"
      :loading="command.busy.value"
      @confirm="send"
      @cancel="confirmOpen = false"
    />
  </form>
</template>
