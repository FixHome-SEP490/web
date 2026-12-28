<script setup lang="ts">
// FH-12: account help on a support case, for the service manager who owns it, and (UAT 27/12) for an admin while the case
// waits for the admin: the same reads and actions, the server checks which case each may act on. The page mounts the panel and handles
// "Chuyển Admin" with its own hold flow. Nothing here shows a code, a password or a full phone number or email.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import ConsoleLoadError from './ConsoleLoadError.vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import { consoleField, consoleLabel, consoleTextarea } from './console-ui';
import {
  ACCOUNT_HELP_PERMISSIONS, ADMIN_ACCOUNT_HELP_PERMISSIONS, FULL_NAME_MAX, FULL_NAME_MIN, PROFILE_REASON_MAX, PROFILE_REASON_MIN,
  accountHelpErrorText, accountHelpUnclear, supportAccountHelpApi, type AccountHelp, type PasswordResetReceipt,
} from '../../api/support-account-help.api';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import { useAuthStore } from '../../stores/auth';

const props = withDefaults(defineProps<{
  caseId: string;
  /** The signed-in manager is in charge of the case; the server answers nobody else. */
  isOwner: boolean;
  /** The case is still being handled. A closed case keeps its history, read only. */
  caseOpen: boolean;
  /** The page can hand this case to an Admin right now. */
  canEscalate?: boolean;
  /** The signed-in admin may act on this case now: it was escalated and waits for the admin. */
  asAdmin?: boolean;
}>(), { canEscalate: false, asAdmin: false });
const emit = defineEmits<{
  escalate: [];
  /** An action went through: the page may read the case again. */
  updated: [action: 'password-reset' | 'profile'];
}>();

const auth = useAuthStore();
const isManager = computed(() => auth.userRole === 'SERVICE_MANAGER');
const isAdminHelper = computed(() => auth.userRole === 'ADMIN' && props.asAdmin);
const shown = computed(() => isManager.value || isAdminHelper.value);
const permitted = computed(() => (isAdminHelper.value ? ADMIN_ACCOUNT_HELP_PERMISSIONS : ACCOUNT_HELP_PERMISSIONS).every((code) => auth.hasPermission(code)));
const canRead = computed(() => shown.value && permitted.value && (isAdminHelper.value || props.isOwner) && !!props.caseId);

const help = ref<AccountHelp | null>(null);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const loadError = ref('');
/** The refresh after an action failed: what is on screen is older than the action. */
const stale = ref(false);
const busy = ref<'reset' | 'profile' | null>(null);
const confirmReset = ref(false);
const resetError = ref('');
const receipt = ref<PasswordResetReceipt | null>(null);
const editing = ref(false);
const fullName = ref('');
const reason = ref('');
const profileError = ref('');
const profileSaved = ref(false);

let run = 0;
let controller = new AbortController();
/** The id belongs to one content: a send without a clear answer keeps it, other content gets a new one. */
let pending: { content: string; id: string } | null = null;

const scope = () => ({ accessToken: auth.token ?? '', signal: controller.signal });
function requestId(content: string): string {
  if (pending?.content !== content) pending = { content, id: crypto.randomUUID() };
  return pending.id;
}

/**
 * SM-06: the forgot-password flow takes one request a minute for an email. The wait is counted on this device from when
 * the answer came, never more than that minute, so a wrong clock cannot lock the button for long.
 */
const COOLDOWN_MS = 60_000;
const now = ref(Date.now());
const retryUntil = ref(0);
let clock: ReturnType<typeof setInterval> | null = null;
function stopClock() {
  if (clock) clearInterval(clock);
  clock = null;
}
function holdUntil(value: string | null) {
  now.value = Date.now();
  retryUntil.value = value ? Math.min(Date.parse(value), now.value + COOLDOWN_MS) : 0;
  stopClock();
  if (retryUntil.value <= now.value) return;
  clock = setInterval(() => {
    now.value = Date.now();
    if (now.value >= retryUntil.value) stopClock();
  }, 1000);
}
const waitSeconds = computed(() => Math.max(0, Math.ceil((retryUntil.value - now.value) / 1000)));

async function load() {
  if (!canRead.value || !auth.token) return;
  const current = run;
  const quiet = help.value !== null;
  if (!quiet) state.value = 'loading';
  loadError.value = '';
  try {
    const result = await supportAccountHelpApi.get(props.caseId, scope());
    if (current !== run) return;
    help.value = result;
    holdUntil(result.passwordReset.retryAt);
    stale.value = false;
    state.value = 'ready';
  } catch (error) {
    if (current !== run) return;
    if (quiet) stale.value = true;
    else {
      loadError.value = accountHelpErrorText(error, 'load');
      state.value = 'error';
    }
  }
}

function closeForm() {
  editing.value = false;
  fullName.value = '';
  reason.value = '';
  profileError.value = '';
}

function reset() {
  run += 1;
  controller.abort();
  controller = new AbortController();
  pending = null;
  help.value = null;
  state.value = 'idle';
  loadError.value = '';
  stale.value = false;
  busy.value = null;
  confirmReset.value = false;
  resetError.value = '';
  receipt.value = null;
  profileSaved.value = false;
  holdUntil(null);
  closeForm();
}

// Sync: the previous person's data is gone before anything renders for another case or account.
watch(() => [props.caseId, auth.token, auth.user?.id, canRead.value], () => { reset(); void load(); }, { immediate: true, flush: 'sync' });
onBeforeUnmount(reset);

const CLOSED = 'Hồ sơ đã đóng nên không thao tác được nữa.';
const resetBlock = computed(() => {
  if (!props.caseOpen) return CLOSED;
  const action = help.value?.passwordReset;
  return action && !action.available ? action.reason ?? 'Chưa gửi được hướng dẫn cho tài khoản này.' : '';
});
/** Only the name can be edited in this build; a field a newer server adds is not guessed. */
const profileBlock = computed(() => {
  if (!props.caseOpen) return CLOSED;
  const action = help.value?.profileUpdate;
  if (action && !action.available) return action.reason ?? 'Chưa cập nhật được thông tin của tài khoản này.';
  return action?.fields.includes('fullName') ? '' : 'Không có thông tin nào quản lý dịch vụ được sửa ở tài khoản này.';
});

const emailMasked = computed(() => help.value?.person.emailMasked ?? null);
const lastReset = computed(() => {
  const action = help.value?.passwordReset;
  const at = receipt.value?.requestedAt ?? action?.lastRequestedAt ?? null;
  return at ? { at, sentTo: receipt.value?.sentTo ?? action?.lastSentTo ?? null } : null;
});

function openReset() {
  resetError.value = '';
  confirmReset.value = true;
}

async function sendReset() {
  if (busy.value || resetBlock.value || waitSeconds.value > 0 || !auth.token) return;
  const current = run;
  busy.value = 'reset';
  resetError.value = '';
  receipt.value = null;
  try {
    const result = await supportAccountHelpApi.sendPasswordReset(props.caseId, requestId('reset'), scope());
    if (current !== run) return;
    pending = null;
    receipt.value = result;
    holdUntil(result.retryAt);
    confirmReset.value = false;
    busy.value = null;
    emit('updated', 'password-reset');
    await load();
  } catch (error) {
    if (current !== run) return;
    if (!accountHelpUnclear(error)) pending = null;
    resetError.value = accountHelpErrorText(error, 'reset');
    busy.value = null;
    // The wait, the owner or the account may have changed: show what the server says now.
    await load();
  }
}

function openForm() {
  fullName.value = help.value?.person.fullName ?? '';
  reason.value = '';
  profileError.value = '';
  profileSaved.value = false;
  editing.value = true;
}

async function saveProfile() {
  if (busy.value || profileBlock.value || !auth.token) return;
  const name = fullName.value.trim();
  const why = reason.value.trim();
  profileError.value = '';
  if (name.length < FULL_NAME_MIN || name.length > FULL_NAME_MAX) profileError.value = `Họ tên cần từ ${FULL_NAME_MIN} đến ${FULL_NAME_MAX} ký tự.`;
  else if (name === help.value?.person.fullName) profileError.value = 'Họ tên chưa thay đổi.';
  else if (why.length < PROFILE_REASON_MIN) profileError.value = `Lý do cần ít nhất ${PROFILE_REASON_MIN} ký tự.`;
  if (profileError.value) return;
  const current = run;
  busy.value = 'profile';
  try {
    const result = await supportAccountHelpApi.updateProfile(props.caseId,
      { requestId: requestId(`profile:${name}:${why}`), fullName: name, reason: why }, scope());
    if (current !== run) return;
    pending = null;
    help.value = result;
    stale.value = false;
    closeForm();
    profileSaved.value = true;
    busy.value = null;
    emit('updated', 'profile');
  } catch (error) {
    if (current !== run) return;
    if (!accountHelpUnclear(error)) pending = null;
    profileError.value = accountHelpErrorText(error, 'profile');
    busy.value = null;
  }
}

const label = (labels: Record<string, string>, value: string | null) => (value && Object.hasOwn(labels, value) ? labels[value] : 'Chưa rõ');
const contact = (value: string | null, verified: boolean | null) =>
  `${value ?? 'Chưa có dữ liệu'}${value && verified !== null ? ` · ${verified ? 'đã xác minh' : 'chưa xác minh'}` : ''}`;
const facts = computed(() => {
  const person = help.value?.person;
  if (!person) return [];
  const methods = person.signInMethods?.map((m) => (m === 'google' ? 'Google' : 'Mật khẩu')) ?? [];
  return [
    { key: 'role', label: 'Vai trò', value: label({ customer: 'Khách hàng', technician: 'Kỹ thuật viên' }, person.role) },
    { key: 'status', label: 'Tài khoản', value: label({ active: 'Đang hoạt động', suspended: 'Tạm ngưng', locked: 'Đã khoá', pending_verification: 'Chờ xác thực' }, person.status) },
    { key: 'phone', label: 'Số điện thoại', value: contact(person.phoneMasked, person.phoneVerified) },
    { key: 'email', label: 'Email', value: contact(person.emailMasked, person.emailVerified) },
    { key: 'sign-in', label: 'Cách đăng nhập', value: methods.length ? methods.join(', ') : 'Chưa rõ' },
    { key: 'identity', label: 'Xác minh danh tính', value: label({ verified: 'Đã xác minh', pending: 'Đang chờ duyệt', rejected: 'Bị từ chối', none: 'Chưa xác minh' }, person.identityStatus) },
  ];
});
const ACTION_LABELS = { PASSWORD_RESET_SENT: 'Gửi hướng dẫn đặt lại mật khẩu', PROFILE_UPDATED: 'Cập nhật thông tin' } as const;

defineExpose({ load });
</script>

<template>
  <section
    v-if="shown"
    id="case-account-help"
    tabindex="-1"
    aria-labelledby="case-account-help-title"
    class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="account-help-panel"
  >
    <h2 id="case-account-help-title" class="text-base font-semibold text-ink-900">Hỗ trợ tài khoản</h2>

    <p v-if="!permitted" class="text-sm text-ink-700" data-testid="account-help-denied">Tài khoản của bạn chưa có quyền hỗ trợ tài khoản. Cần Admin cấp quyền này.</p>
    <p v-else-if="!isAdminHelper && !isOwner" class="text-sm text-ink-700" data-testid="account-help-not-owner">Chỉ người phụ trách hồ sơ mới xem và hỗ trợ được tài khoản.</p>
    <p v-else-if="state === 'loading'" class="text-sm text-ink-600" role="status">Đang tải thông tin tài khoản…</p>
    <ConsoleLoadError v-else-if="state === 'error'" :message="loadError" @retry="load()" />

    <template v-else-if="help">
      <p v-if="stale" class="flex flex-wrap items-center gap-2 text-sm text-ink-700" role="status" data-testid="account-help-stale">
        Chưa tải lại được, thông tin bên dưới có thể đã cũ.
        <FhButton size="sm" variant="secondary" @click="load()">Thử lại</FhButton>
      </p>

      <div>
        <p class="font-medium text-ink-900 [overflow-wrap:anywhere]" data-testid="account-help-name">{{ help.person.fullName ?? 'Chưa có họ tên' }}</p>
        <dl class="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div v-for="fact in facts" :key="fact.key" class="min-w-0" :data-testid="`account-help-${fact.key}`">
            <dt class="text-xs text-ink-600">{{ fact.label }}</dt>
            <dd class="text-ink-900 [overflow-wrap:anywhere]">{{ fact.value }}</dd>
          </div>
        </dl>
      </div>

      <div class="space-y-2 border-t border-ink-100 pt-4">
        <FhButton variant="secondary" class="w-full max-sm:whitespace-normal max-sm:px-2 sm:w-auto" :disabled="!!resetBlock || !!busy || waitSeconds > 0" :aria-describedby="resetBlock ? 'account-help-reset-block' : waitSeconds > 0 ? 'account-help-reset-wait' : undefined"
          data-testid="account-help-reset" @click="openReset">Gửi hướng dẫn đặt lại mật khẩu</FhButton>
        <p v-if="resetBlock" id="account-help-reset-block" class="text-sm text-ink-600" data-testid="account-help-reset-block">{{ resetBlock }}</p>
        <p v-else-if="waitSeconds > 0" id="account-help-reset-wait" class="text-sm text-ink-600" data-testid="account-help-reset-wait">
          Gửi lại được sau <span class="font-num">{{ waitSeconds }}</span> giây.
        </p>
        <p v-if="receipt" class="text-sm text-success-700 [overflow-wrap:anywhere]" role="status" data-testid="account-help-receipt">
          Đã gửi tới {{ receipt.sentTo ?? 'email của tài khoản' }}{{ receipt.requestedAt ? ` lúc ${formatSupportDate(receipt.requestedAt)}` : '' }}.
        </p>
        <p v-else-if="lastReset" class="text-xs text-ink-600 [overflow-wrap:anywhere]" data-testid="account-help-last-reset">
          Lần gửi gần nhất: <span class="font-num">{{ formatSupportDate(lastReset.at) }}</span>{{ lastReset.sentTo ? ` tới ${lastReset.sentTo}` : '' }}.
        </p>
        <div v-if="lastReset && !resetBlock" class="rounded-xl bg-ink-50 px-3 py-2 text-sm text-ink-700" data-testid="account-help-next-step">
          <p class="font-medium text-ink-900">Hướng dẫn người dùng làm tiếp</p>
          <ol class="mt-1 list-decimal space-y-0.5 pl-5">
            <li>Mở màn Đăng nhập, chọn Quên mật khẩu và nhập email của tài khoản.</li>
            <li>Nhập mã 6 số trong email mới nhất. Mã dùng được 5 phút; xem cả mục Thư rác.</li>
            <li>Đặt mật khẩu mới rồi đăng nhập lại.</li>
          </ol>
          <p class="mt-1 text-xs text-ink-600">Hệ thống chỉ biết email đã gửi đi, không biết người dùng đã nhận hay chưa.</p>
        </div>
      </div>

      <div class="space-y-2 border-t border-ink-100 pt-4">
        <FhButton v-if="!editing || profileBlock" variant="secondary" class="w-full sm:w-auto" :disabled="!!profileBlock || !!busy"
          :aria-describedby="profileBlock ? 'account-help-profile-block' : undefined" data-testid="account-help-edit" @click="openForm">Cập nhật thông tin</FhButton>
        <p v-if="profileBlock" id="account-help-profile-block" class="text-sm text-ink-600" data-testid="account-help-profile-block">{{ profileBlock }}</p>
        <p v-if="profileSaved" class="text-sm text-success-700" role="status" data-testid="account-help-saved">Đã cập nhật thông tin.</p>
        <form v-if="editing && !profileBlock" class="space-y-3" novalidate data-testid="account-help-form" @submit.prevent="saveProfile">
          <label :class="consoleLabel">Họ tên
            <input v-model="fullName" type="text" :maxlength="FULL_NAME_MAX" autocomplete="off" :disabled="!!busy" :class="consoleField" class="h-10 w-full" data-testid="account-help-full-name">
          </label>
          <label :class="consoleLabel">Lý do ({{ PROFILE_REASON_MIN }}–{{ PROFILE_REASON_MAX }} ký tự)
            <textarea v-model="reason" rows="3" :maxlength="PROFILE_REASON_MAX" :disabled="!!busy" :class="consoleTextarea" data-testid="account-help-reason" />
          </label>
          <p class="text-xs text-ink-600">Hệ thống ghi lại người sửa và lý do, đồng thời báo cho chủ tài khoản.</p>
          <p v-if="profileError" role="alert" class="text-sm text-danger-700" data-testid="account-help-profile-error">{{ profileError }}</p>
          <div class="flex flex-col gap-2 sm:flex-row">
            <FhButton type="submit" class="w-full sm:w-auto" :loading="busy === 'profile'" :disabled="!!busy" data-testid="account-help-save">Lưu thay đổi</FhButton>
            <FhButton variant="ghost" class="w-full sm:w-auto" :disabled="!!busy" @click="closeForm">Huỷ</FhButton>
          </div>
        </form>
      </div>

      <div v-if="canEscalate && caseOpen" class="space-y-2 border-t border-ink-100 pt-4">
        <p class="text-sm text-ink-700">Đổi email, số điện thoại, mở khoá hoặc tranh chấp chủ tài khoản cần Admin xử lý.</p>
        <FhButton variant="secondary" class="w-full sm:w-auto" :disabled="!!busy" data-testid="account-help-escalate" @click="emit('escalate')">Chuyển Admin</FhButton>
      </div>
      <p v-if="isAdminHelper && caseOpen" class="border-t border-ink-100 pt-4 text-sm text-ink-700" data-testid="account-help-admin-next">
        Khóa hoặc mở tài khoản trong hồ sơ người dùng. Đổi email hoặc số điện thoại hộ người dùng chưa có trên hệ thống: ghi hướng xử lý và trả kết quả cho quản lý.
      </p>

      <div class="border-t border-ink-100 pt-4">
        <h3 class="text-sm font-semibold text-ink-900">Lịch sử hỗ trợ tài khoản</h3>
        <p v-if="help.history === null" class="mt-2 text-sm text-ink-600">Chưa đọc được lịch sử.</p>
        <p v-else-if="!help.history.length" class="mt-2 text-sm text-ink-600" data-testid="account-help-history-empty">Chưa có thao tác nào.</p>
        <ol v-else class="mt-2 divide-y divide-ink-100" data-testid="account-help-history">
          <li v-for="(item, index) in help.history" :key="`${item.at}-${index}`" class="py-2 text-sm">
            <p class="font-medium text-ink-900">{{ item.action ? ACTION_LABELS[item.action] : 'Thao tác khác' }}</p>
            <p v-if="item.summary" class="text-ink-700 [overflow-wrap:anywhere]">{{ item.summary }}</p>
            <p class="text-xs text-ink-600"><span class="font-num">{{ formatSupportDate(item.at) }}</span> · {{ item.byName ?? 'Chưa rõ người thực hiện' }}</p>
          </li>
        </ol>
      </div>
    </template>

    <FhConfirmDialog
      :open="confirmReset"
      title="Gửi hướng dẫn đặt lại mật khẩu?"
      :consequence="`Mã đặt lại mật khẩu gửi tới ${emailMasked ?? 'email của chủ tài khoản'}. Mã đã gửi trước đó sẽ hết hiệu lực. Bạn không thấy mã hay mật khẩu.`"
      :confirm-text="resetError ? 'Thử lại' : 'Gửi hướng dẫn'"
      :danger="false"
      :loading="busy === 'reset'"
      :confirm-disabled="!!resetBlock || waitSeconds > 0"
      @cancel="confirmReset = false"
      @confirm="sendReset"
    >
      <p v-if="resetError" role="alert" class="text-sm text-danger-700" data-testid="account-help-reset-error">{{ resetError }}</p>
      <p v-if="resetBlock || waitSeconds > 0" class="text-sm text-ink-600" data-testid="account-help-dialog-wait">{{ resetBlock || `Gửi lại được sau ${waitSeconds} giây.` }}</p>
    </FhConfirmDialog>
  </section>
</template>
