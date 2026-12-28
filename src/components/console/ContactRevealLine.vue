<script setup lang="ts">
// D4: the contact line of the customer and technician drawers. Masked by default; with the permission, each field has
// "Xem đầy đủ", which asks for a reason. The full value lives only in this component: closing the drawer, another
// person, another account or a hidden browser tab drops it, and an answer that comes back after that is ignored.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import {
  CONTACT_REVEAL_PERMISSION,
  CONTACT_REVEAL_REASON_MAX,
  CONTACT_REVEAL_REASON_MIN,
  contactRevealErrorText,
  contactRevealRetryable,
  revealContact,
  type ContactRevealField,
  type ContactRevealKind,
} from '../../api/contact-reveal.api';
import { useAuthStore } from '../../stores/auth';

const props = defineProps<{
  kind: ContactRevealKind;
  personId: string;
  maskedPhone: string | null;
  maskedEmail: string | null;
}>();

const auth = useAuthStore();
// The server answers a service manager only; hasPermission is always true for an Admin, who would get a 403.
const canReveal = computed(() => auth.userRole === 'SERVICE_MANAGER' && auth.hasPermission(CONTACT_REVEAL_PERMISSION[props.kind]));

const revealed = ref<Record<ContactRevealField, string | null>>({ phone: null, email: null });
const dialogField = ref<ContactRevealField | null>(null);
const reason = ref('');
const error = ref('');
const saving = ref(false);
let run = 0;
let controller: AbortController | null = null;
/** The id belongs to one field and reason: a retry without an answer keeps it, other content gets a new one. */
let pending: { content: string; id: string } | null = null;

const fields = computed(() => [
  { key: 'phone' as const, title: 'Điện thoại', name: 'số điện thoại', masked: props.maskedPhone },
  { key: 'email' as const, title: 'Email', name: 'email', masked: props.maskedEmail },
]);
const dialogName = computed(() => (dialogField.value === 'email' ? 'email' : 'số điện thoại'));
const reasonLength = computed(() => reason.value.trim().length);
const reasonValid = computed(() => reasonLength.value >= CONTACT_REVEAL_REASON_MIN && reasonLength.value <= CONTACT_REVEAL_REASON_MAX);

function reset() {
  run += 1;
  controller?.abort();
  controller = null;
  pending = null;
  revealed.value = { phone: null, email: null };
  dialogField.value = null;
  reason.value = '';
  error.value = '';
  saving.value = false;
}

function openDialog(field: ContactRevealField) {
  pending = null;
  reason.value = '';
  error.value = '';
  dialogField.value = field;
}

function closeDialog() {
  if (saving.value) return;
  dialogField.value = null;
  reason.value = '';
  error.value = '';
}

async function submit() {
  const field = dialogField.value;
  const accessToken = auth.token ?? '';
  if (!field || !accessToken || !canReveal.value || saving.value || !reasonValid.value) return;
  const text = reason.value.trim();
  const content = `${field}:${text}`;
  if (pending?.content !== content) pending = { content, id: crypto.randomUUID() };
  const current = ++run;
  controller = new AbortController();
  saving.value = true;
  error.value = '';
  try {
    const value = await revealContact(props.kind, props.personId, { requestId: pending.id, field, reason: text },
      { accessToken, signal: controller.signal });
    if (current !== run) return;
    revealed.value = { ...revealed.value, [field]: value ?? 'Chưa có dữ liệu' };
    pending = null;
    saving.value = false;
    closeDialog();
  } catch (failure) {
    if (current !== run) return;
    if (!contactRevealRetryable(failure)) pending = null;
    error.value = contactRevealErrorText(failure);
    saving.value = false;
  }
}

// Sync: the previous person's or account's value is gone before anything renders again.
watch(() => [props.kind, props.personId, auth.token, auth.user?.id, canReveal.value], reset, { flush: 'sync' });
onBeforeUnmount(reset);
</script>

<template>
  <div class="mt-1 text-xs text-ink-600">
    <!-- FH-05: each field says which case it is: nothing stored, hidden from this account, or readable with a reason. -->
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
      <template v-for="field in fields" :key="field.key">
        <dt class="text-ink-500">{{ field.title }}</dt>
        <dd class="flex min-w-0 flex-wrap items-center gap-x-2">
          <span
            class="min-w-0 break-all"
            :class="[field.key === 'phone' && field.masked && 'font-num', revealed[field.key] && 'font-semibold text-ink-900']"
            :data-testid="`contact-${field.key}`"
          >{{ revealed[field.key] ?? field.masked ?? 'Chưa có dữ liệu' }}</span>
          <button
            v-if="canReveal && field.masked && !revealed[field.key]"
            type="button"
            class="inline-flex min-h-11 shrink-0 cursor-pointer items-center font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :aria-label="`Xem đầy đủ ${field.name}`"
            :data-testid="`contact-reveal-${field.key}`"
            @click="openDialog(field.key)"
          >Xem đầy đủ</button>
          <span v-else-if="field.masked && !canReveal" class="shrink-0 text-ink-500" :data-testid="`contact-hidden-${field.key}`">Đã ẩn theo quyền</span>
        </dd>
      </template>
    </dl>

    <FhConfirmDialog
      :open="dialogField !== null"
      :title="`Xem đầy đủ ${dialogName}`"
      consequence="Hệ thống ghi lại người xem, thời điểm và lý do."
      confirm-text="Xem"
      cancel-text="Quay lại"
      :danger="false"
      :loading="saving"
      :confirm-disabled="!reasonValid"
      @cancel="closeDialog"
      @confirm="submit"
    >
      <div class="space-y-2 text-sm" data-testid="contact-reveal-dialog">
        <label class="block">
          <span class="mb-1.5 block font-medium text-ink-800">Lý do cần xem (bắt buộc)</span>
          <textarea
            v-model="reason"
            rows="3"
            :maxlength="CONTACT_REVEAL_REASON_MAX"
            :disabled="saving"
            autocomplete="off"
            class="w-full rounded-[var(--radius-sm)] border border-ink-200 px-3 py-2 text-sm text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            data-testid="contact-reveal-reason"
          />
          <span class="mt-1 block font-num text-xs text-ink-600">{{ reasonLength }}/{{ CONTACT_REVEAL_REASON_MAX }}, ít nhất {{ CONTACT_REVEAL_REASON_MIN }} ký tự</span>
        </label>
        <p v-if="error" role="alert" class="text-danger-700" data-testid="contact-reveal-error">{{ error }}</p>
      </div>
    </FhConfirmDialog>
  </div>
</template>
