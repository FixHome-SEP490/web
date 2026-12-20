<script setup lang="ts">
// SM R2 D01 (Backend 88d827f): the case owner holds the order's completion while something is checked. Nothing else
// changes (no cancel, no new technician, payments recorded as usual). Releasing does not complete the order by itself.
import { computed, ref, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { consoleLabel, consoleTextarea } from './console-ui';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import { supportCasesApi, type SupportCommandFailure, type SupportWorkbench } from '../../api/support-cases.api';

const props = defineProps<{ workbench: SupportWorkbench; disabled?: boolean }>();
const emit = defineEmits<{ conflict: []; done: [message: string] }>();

const command = useSupportCommand();
const reason = ref('');
const confirmOpen = ref(false);
const formError = ref('');

const pause = computed(() => props.workbench.safetyPause ?? null);
const canPause = computed(() => props.workbench.canSafetyPause === true && !pause.value);
const canRelease = computed(() => props.workbench.canReleaseSafetyPause === true && !!pause.value);
const visible = computed(() => !!pause.value || canPause.value || canRelease.value);
const locked = computed(() => !!props.disabled || command.busy.value);

watch(() => [props.workbench.caseId, pause.value?.id ?? null], () => {
  command.reset();
  reason.value = '';
  confirmOpen.value = false;
  formError.value = '';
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
      return 'Nội dung này đã được gửi trước đó. Sửa lý do rồi gửi lại.';
    case 'forbidden': return 'Bạn không còn quyền thao tác hồ sơ này.';
    case 'invalid': return 'Lý do cần từ 10 đến 500 ký tự.';
    case 'busy': return null;
    default: return 'Chưa gửi được. Bấm gửi lại, hệ thống không ghi hai lần.';
  }
}

function checkedReason(): string | null {
  const text = reason.value.trim();
  if (text.length < 10 || text.length > 500) {
    formError.value = 'Lý do cần từ 10 đến 500 ký tự.';
    return null;
  }
  formError.value = '';
  return text;
}

function askPause() {
  if (locked.value || !canPause.value || !checkedReason()) return;
  confirmOpen.value = true;
}

async function send(kind: 'pause' | 'release') {
  const text = checkedReason();
  if (!text || locked.value) return;
  const { caseId, workflowVersion } = props.workbench;
  const result = await command.run(`${kind}:${caseId}:${workflowVersion}:${text}`, commandId => kind === 'pause'
    ? supportCasesApi.safetyPause(caseId, { commandId, expectedVersion: workflowVersion, reason: text })
    : supportCasesApi.releaseSafetyPause(caseId, { commandId, expectedVersion: workflowVersion, reason: text }));
  confirmOpen.value = false;
  if (result.ok) {
    reason.value = '';
    emit('done', kind === 'pause'
      ? 'Đã tạm dừng an toàn. Đơn sẽ không tự hoàn tất cho tới khi gỡ tạm dừng.'
      : 'Đã gỡ tạm dừng. Đơn sẽ hoàn tất khi đủ điều kiện.');
    return;
  }
  formError.value = failureText(result.failure) ?? '';
}
</script>

<template>
  <section v-if="visible" id="case-safety-pause" tabindex="-1"
    class="scroll-mt-24 space-y-3 rounded-2xl border bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    :class="pause ? 'border-warning-300' : 'border-ink-100'"
    data-testid="safety-pause-panel">
    <h2 class="text-base font-semibold text-ink-900">Tạm dừng an toàn</h2>

    <div v-if="pause" class="space-y-1 rounded-xl bg-warning-50 px-4 py-3 text-sm text-ink-800" data-testid="safety-pause-active">
      <p class="font-medium">Đang tạm dừng. Đơn không tự chuyển sang hoàn tất cho tới khi gỡ tạm dừng.</p>
      <p class="whitespace-pre-line">Lý do: {{ pause.reason }}</p>
      <p class="text-xs text-ink-500">
        {{ pause.pausedByName ?? 'Quản lý dịch vụ' }} · {{ formatSupportDate(pause.pausedAt) }}
      </p>
    </div>
    <p v-else class="text-sm text-ink-600">
      Giữ đơn chưa hoàn tất trong lúc kiểm tra. Đơn không bị hủy và không đổi kỹ thuật viên.
    </p>

    <form v-if="canPause || canRelease" class="space-y-3" data-testid="safety-pause-form"
      @submit.prevent="canPause ? askPause() : send('release')">
      <label :class="consoleLabel">{{ canPause ? 'Lý do tạm dừng' : 'Lý do gỡ tạm dừng' }} (nội bộ, 10–500 ký tự)
        <textarea v-model="reason" :class="consoleTextarea" rows="2" maxlength="500" :disabled="locked" data-testid="safety-pause-reason" />
      </label>
      <p v-if="canRelease" class="text-xs text-ink-600">Gỡ tạm dừng không tự hoàn tất đơn. Đơn sẽ hoàn tất khi đủ điều kiện.</p>
      <FhButton type="submit" :variant="canPause ? 'secondary' : 'primary'" :loading="command.busy.value" :disabled="locked"
        :data-testid="canPause ? 'safety-pause-submit' : 'safety-release-submit'">
        {{ canPause ? 'Tạm dừng an toàn' : 'Gỡ tạm dừng' }}
      </FhButton>
      <p v-if="formError" role="alert" class="text-sm text-danger-700" data-testid="safety-pause-error">{{ formError }}</p>
    </form>

    <FhConfirmDialog
      :open="confirmOpen"
      title="Tạm dừng an toàn đơn này?"
      consequence="Đơn sẽ không chuyển sang hoàn tất cho tới khi bạn gỡ tạm dừng. Đơn không bị hủy và không đổi kỹ thuật viên. Muốn đóng hồ sơ thì phải gỡ tạm dừng trước."
      confirm-text="Tạm dừng"
      :danger="false"
      :loading="command.busy.value"
      @confirm="send('pause')"
      @cancel="confirmOpen = false"
    />
  </section>
</template>
