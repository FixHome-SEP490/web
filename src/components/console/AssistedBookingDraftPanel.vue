<script setup lang="ts">
// D2 (Backend cf443ad): "Soạn đơn hộ khách" on a support case with a customer (any topic, with or without an order). The service manager in charge prepares one
// device's booking (service, saved address, "Tới ngay" or a day and session), sees the server's quote and checks with [Xem giá],
// then sends it for the customer to confirm. Nothing here books anything: only the customer's accept creates it.
// Any change after [Xem giá] drops that preview and locks Gửi until it is read again. Revise and withdraw follow the
// capabilities the server returns. The full address appears only on this block, never in a URL or a log.
import { computed, nextTick, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import ConsoleLoadError from './ConsoleLoadError.vue';
import BookingDeviceDetails from '../booking/BookingDeviceDetails.vue';
import { deviceFactsText } from '../booking/booking-price';
import BookingModeSwitch from '../booking/BookingModeSwitch.vue';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import { consoleField, consoleLabel, consoleTextarea } from './console-ui';
import { getHttpStatus } from '../../api/client';
import { catalogApi, type ServiceItem } from '../../api/catalog.api';
import type { BookingDeviceAttributes } from '../../api/catalog-pricing.api';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import {
  ASSISTED_BRAND_MAX,
  ASSISTED_CUSTOMER_NOTE_MAX,
  assistedBookingDraftsApi,
  assistedDraftFailure,
  type AssistedDraft,
  type AssistedDraftContext,
  type AssistedPreview,
  type AssistedRequest,
  type AssistedSchedule,
} from '../../api/assisted-booking-drafts.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { upcomingSessions, type BookingMode, type BookingSlot } from '../../utils/booking-session';
import { chatSocketService } from '../../services/chat-socket.service';
import { userFacingError } from '../../utils/user-facing-error';
import { shortRef } from '../../utils/my-support-case';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import {
  DRAFT_PILL_STATUS,
  SM_DRAFT_STATUS_LABELS,
  availabilityProblems,
  consoleDraftUnitPath,
  draftScheduleLabel,
  invalidatedReasonLabel,
  needsDescription,
  quoteLineText,
} from '../../utils/assisted-draft';

const props = defineProps<{
  supportCase: SupportCaseDetail;
  currentUserId: string | null;
  disabled?: boolean;
  /** Opened from a notification (#case-draft): bring the block into view once it is read. */
  focusOnLoad?: boolean;
  /** Inside the inbox drawer, which has its own heading and frame. */
  embedded?: boolean;
}>();
/** A draft was sent, revised or withdrawn: the chat has a new message or a new state to read. */
const emit = defineEmits<{ (e: 'changed'): void }>();

const NOTE_MAX = 500;
const uid = useId();
const section = useTemplateRef<HTMLElement>('section');
const command = useSupportCommand();
const loadState = ref<'loading' | 'ok' | 'error' | 'forbidden'>('loading');
const context = ref<AssistedDraftContext | null>(null);
const drafts = ref<AssistedDraft[]>([]);
const services = ref<ServiceItem[]>([]);
const actionError = ref('');
const actionNotice = ref('');
const retryKey = ref<string | null>(null);
const confirmWithdraw = ref(false);
/** The pending draft being revised (form filled from it), or null for a new draft. */
const revising = ref<AssistedDraft | null>(null);
const formOpen = ref(false);

const serviceId = ref('');
const variantCode = ref<string | null>(null);
const deviceAttributes = ref<BookingDeviceAttributes>({});
const brand = ref('');
/** A new form (or another draft in it) starts the device questions again. */
const formRun = ref(0);
const quantity = ref<number | string>(1);
const addressId = ref('');
const bookingMode = ref<BookingMode>('scheduled');
const session = ref<{ date: string; slot: BookingSlot } | null>(null);
const description = ref('');
const customerNote = ref('');
const contextNote = ref('');
const sessions = ref(upcomingSessions(14));

/** The last [Xem giá] and the exact form content it priced. */
const preview = ref<{ key: string; result: AssistedPreview } | null>(null);
const previewing = ref(false);
const previewError = ref('');
let request = 0;
let previewRun = 0;
let focused = false;

const busy = computed(() => command.busy.value);
const locked = computed(() => !!props.disabled || busy.value || loadState.value !== 'ok');
const pending = computed(() => drafts.value.find((row) => row.status === 'PENDING') ?? null);
const history = computed(() => drafts.value.filter((row) => row !== pending.value));
const addresses = computed(() => context.value?.addresses ?? []);
const contextBlock = computed(() => {
  if (!context.value) return '';
  if (context.value.customerSuspended) return 'Khách đang tạm bị khoá đặt lịch. Chưa gửi được đơn nháp.';
  if (!context.value.pendingVisitQuotaOk) return 'Khách đã có đủ 2 lịch đang chờ thợ. Chưa gửi được đơn nháp.';
  if (!addresses.value.length) return 'Khách chưa có địa chỉ đã lưu. Nhờ khách thêm địa chỉ trong ứng dụng trước.';
  return '';
});
const showForm = computed(() => loadState.value === 'ok' && (formOpen.value || !pending.value));

function quantityValue(): number {
  const value = Number(quantity.value);
  return Number.isSafeInteger(value) && value >= 1 && value <= 1000 ? value : NaN;
}

/** The request as the server will read it, or null while a required field is missing. */
const requestDraft = computed<AssistedRequest | null>(() => {
  const qty = quantityValue();
  const schedule: AssistedSchedule | null = bookingMode.value === 'urgent' ? { mode: 'urgent' }
    : session.value ? { mode: 'scheduled', date: session.value.date, slot: session.value.slot } : null;
  if (!serviceId.value || !addressId.value || !schedule || Number.isNaN(qty)) return null;
  const facts: BookingDeviceAttributes = { ...deviceAttributes.value, ...(brand.value.trim() ? { brand: brand.value.trim() } : {}) };
  return {
    kind: 'booking',
    data: {
      serviceId: serviceId.value, addressId: addressId.value, ...schedule,
      ...(qty > 1 ? { quantity: qty } : {}),
      ...(variantCode.value ? { selectedVariantCode: variantCode.value } : {}),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      ...(Object.keys(facts).length ? { deviceAttributes: facts } : {}),
    },
  };
});
/** Every field, the note included: a preview stays valid only for exactly this content. */
const formKey = computed(() => JSON.stringify([requestDraft.value, contextNote.value.trim(), revising.value?.id ?? null, revising.value?.version ?? null]));
watch(formKey, (key) => {
  if (preview.value && preview.value.key !== key) preview.value = null;
  previewError.value = '';
});

const previewProblems = computed(() => {
  if (!preview.value) return [];
  const problems = availabilityProblems(preview.value.result.availability, 'manager');
  if (needsDescription(preview.value.result.quote, description.value)) problems.push('Dịch vụ này thợ báo giá tại nhà nên cần có mô tả tình trạng máy.');
  return problems;
});
const noteTooLong = computed(() => contextNote.value.trim().length > NOTE_MAX);
const canSend = computed(() => !!preview.value && preview.value.key === formKey.value && !previewProblems.value.length
  && !contextBlock.value && !noteTooLong.value && !locked.value);
const sendKey = computed(() => (revising.value ? `revise:${revising.value.id}` : 'propose'));

/** Another service is another device: its facts and scope never carry over. */
function resetDevice() {
  variantCode.value = null;
  deviceAttributes.value = {};
  brand.value = '';
}

function emptyForm() {
  formRun.value += 1;
  serviceId.value = '';
  resetDevice();
  quantity.value = 1;
  addressId.value = addresses.value.find((row) => row.isDefault && !row.areaPaused)?.id ?? addresses.value.find((row) => !row.areaPaused)?.id ?? '';
  bookingMode.value = 'scheduled';
  session.value = null;
  description.value = '';
  customerNote.value = '';
  contextNote.value = '';
  preview.value = null;
  previewError.value = '';
  revising.value = null;
  sessions.value = upcomingSessions(14);
}

async function loadServices() {
  if (services.value.length) return;
  try {
    const first = await catalogApi.getServices({ page: 1, limit: 100 });
    const all = [...first.data];
    for (let page = 2; page <= Math.min(first.meta.totalPages ?? 1, 5); page += 1) {
      all.push(...(await catalogApi.getServices({ page, limit: 100 })).data);
    }
    services.value = all.filter((row) => row.isActive);
  } catch {
    services.value = [];
  }
}

async function load(): Promise<void> {
  const id = ++request;
  const current = () => id === request;
  if (loadState.value !== 'ok') loadState.value = 'loading';
  try {
    const [ctx, rows] = await Promise.all([
      assistedBookingDraftsApi.context(props.supportCase.id),
      assistedBookingDraftsApi.listForCase(props.supportCase.id),
      loadServices(),
    ]);
    if (!current()) return;
    context.value = ctx;
    drafts.value = rows;
    loadState.value = 'ok';
    if (!addressId.value || !ctx.addresses.some((row) => row.id === addressId.value)) {
      addressId.value = ctx.addresses.find((row) => row.isDefault && !row.areaPaused)?.id ?? ctx.addresses.find((row) => !row.areaPaused)?.id ?? '';
    }
    if (revising.value && !rows.some((row) => row.id === revising.value?.id && row.version === revising.value.version && row.status === 'PENDING' && row.capabilities.canRevise)) {
      formOpen.value = false;
      emptyForm();
    }
  } catch (failure) {
    if (!current()) return;
    context.value = null;
    drafts.value = [];
    loadState.value = getHttpStatus(failure) === 403 ? 'forbidden' : 'error';
  }
  if (props.focusOnLoad && !focused && loadState.value === 'ok') {
    focused = true;
    await nextTick();
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    section.value?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    section.value?.focus?.({ preventScroll: true });
  }
}

watch(() => props.supportCase.id, () => {
  command.reset();
  actionError.value = '';
  actionNotice.value = '';
  retryKey.value = null;
  formOpen.value = false;
  loadState.value = 'loading';
  drafts.value = [];
  context.value = null;
  emptyForm();
  void load();
}, { immediate: true });

// The customer confirmed or declined it, or it changed on another screen: the drafts are read again.
onUnmounted(chatSocketService.subscribe({
  onSupportChatDraft: (event) => {
    if (event.caseId === props.supportCase.id && !busy.value && loadState.value === 'ok') void load();
  },
}));

async function runPreview() {
  const body = requestDraft.value;
  if (!body || previewing.value || locked.value) {
    if (!body) previewError.value = 'Chọn dịch vụ, địa chỉ và thời gian trước khi xem giá.';
    return;
  }
  const key = formKey.value;
  const run = ++previewRun;
  previewing.value = true;
  previewError.value = '';
  actionError.value = '';
  try {
    const result = await assistedBookingDraftsApi.preview(props.supportCase.id, body);
    if (run !== previewRun || key !== formKey.value) return;
    preview.value = { key, result };
  } catch (failure) {
    if (run !== previewRun) return;
    const kind = assistedDraftFailure(failure).kind;
    if (kind === 'forbidden') {
      loadState.value = 'forbidden';
      return;
    }
    previewError.value = kind === 'rate_limited' ? 'Bạn thao tác hơi nhanh. Đợi một chút rồi xem giá lại.'
      : userFacingError(failure, 'Chưa xem được giá. Kiểm tra lại lựa chọn rồi thử lại.');
    if (kind === 'unavailable' || kind === 'not_owner' || kind === 'conflict') void load();
  } finally {
    if (run === previewRun) previewing.value = false;
  }
}

function failureText(failure: unknown): string {
  const result = assistedDraftFailure(failure);
  switch (result.kind) {
    case 'quote_changed': return 'Giá hoặc phạm vi công việc vừa thay đổi. Bấm Xem giá lại trước khi gửi.';
    case 'unavailable': return userFacingError(failure, 'Thao tác này không còn dùng được. Đã tải lại đơn nháp.');
    case 'command_reused': return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    case 'rate_limited': return 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
    case 'busy':
    case 'retryable': return 'Chưa nhận được phản hồi. Bấm Gửi lại, hệ thống không ghi hai lần.';
    case 'area_paused': return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới. Chọn địa chỉ khác.';
    case 'invalid': return userFacingError(failure, 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.');
    case 'forbidden': return 'Tài khoản của bạn không còn quyền soạn đơn nháp cho khách.';
    default: return 'Hồ sơ hoặc đơn nháp vừa thay đổi. Đã tải lại, xem lại trước khi tiếp tục.';
  }
}

async function send(key: string, fingerprint: string, action: (commandId: string) => Promise<unknown>, success: string) {
  if (locked.value) return;
  actionError.value = '';
  actionNotice.value = '';
  let raw: unknown = null;
  const result = await command.run(fingerprint, async (commandId) => {
    try {
      return await action(commandId);
    } catch (failure) {
      raw = failure;
      throw failure;
    }
  });
  if (!result.ok && result.failure === 'busy') return;
  if (!result.ok && result.failure === 'blocked') {
    actionError.value = 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    return;
  }
  confirmWithdraw.value = false;
  if (result.ok) {
    retryKey.value = null;
    formOpen.value = false;
    emptyForm();
    actionNotice.value = success;
    emit('changed');
    await load();
    return;
  }
  const kind = raw ? assistedDraftFailure(raw).kind : 'invalid';
  actionError.value = raw ? failureText(raw) : 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.';
  retryKey.value = kind === 'busy' || kind === 'retryable' || kind === 'rate_limited' ? key : null;
  if (kind === 'quote_changed') preview.value = null;
  if (kind === 'forbidden') {
    loadState.value = 'forbidden';
    return;
  }
  if (!['busy', 'retryable', 'rate_limited', 'invalid', 'command_reused', 'quote_changed', 'area_paused'].includes(kind)) await load();
}

function submit() {
  const body = requestDraft.value;
  const seen = preview.value;
  if (!body || !seen || !canSend.value) return;
  const note = contextNote.value.trim();
  const fingerprint = seen.result.quote.fingerprint;
  const caseId = props.supportCase.id;
  const target = revising.value;
  const content = `${formKey.value}:${fingerprint}`;
  if (target) {
    void send(`revise:${target.id}`, `revise:${content}`, (commandId) => assistedBookingDraftsApi.revise(target.id, {
      commandId, expectedVersion: target.version, request: body, expectedQuoteFingerprint: fingerprint, ...(note ? { contextNote: note } : {}),
    }), 'Đã gửi bản sửa cho khách. Chưa có lịch nào được tạo.');
  } else {
    void send('propose', `propose:${caseId}:${content}`, (commandId) => assistedBookingDraftsApi.propose({
      caseId, commandId, request: body, expectedQuoteFingerprint: fingerprint, ...(note ? { contextNote: note } : {}),
    }), 'Đã gửi đơn nháp cho khách trong cuộc trò chuyện. Chưa có lịch nào được tạo.');
  }
}

function startRevise() {
  const row = pending.value;
  if (!row?.capabilities.canRevise || !row.booking) return;
  emptyForm();
  revising.value = row;
  serviceId.value = row.booking.serviceId;
  variantCode.value = row.booking.selectedVariantCode ?? null;
  const { brand: savedBrand, ...facts } = row.booking.deviceAttributes ?? {};
  deviceAttributes.value = facts;
  brand.value = savedBrand ?? '';
  quantity.value = row.booking.quantity ?? 1;
  addressId.value = row.booking.addressId;
  bookingMode.value = row.booking.mode;
  session.value = row.booking.mode === 'urgent' ? null : { date: row.booking.date, slot: row.booking.slot };
  description.value = row.booking.description ?? '';
  customerNote.value = row.booking.customerNote ?? '';
  contextNote.value = row.contextNote ?? '';
  formOpen.value = true;
}

function cancelForm() {
  if (busy.value) return;
  formOpen.value = false;
  emptyForm();
}

function withdraw() {
  const row = pending.value;
  if (!row?.capabilities.canWithdraw) return;
  void send(`withdraw:${row.id}`, `withdraw:${row.id}`, (commandId) => assistedBookingDraftsApi.withdraw(row.id, commandId),
    'Đã rút đơn nháp. Khách được báo; không có lịch nào được tạo.');
}

function onWithdrawClick() {
  if (retryKey.value === `withdraw:${pending.value?.id}`) withdraw();
  else confirmWithdraw.value = true;
}

const pendingAddress = computed(() => {
  const id = pending.value?.booking?.addressId;
  return id ? addresses.value.find((row) => row.id === id) ?? null : null;
});

const pendingDevice = computed(() => {
  const facts = pending.value?.booking?.deviceAttributes;
  return [facts?.brand, deviceFactsText(facts)].filter(Boolean).join(' · ');
});

defineExpose({ load, busy });
</script>

<template>
  <section :id="embedded ? undefined : 'case-draft'" ref="section" tabindex="-1"
    class="space-y-4 focus:outline-none" :class="embedded ? '' : 'scroll-mt-24 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs sm:p-6'"
    data-testid="assisted-draft-panel" :aria-labelledby="embedded ? undefined : `${uid}-title`" :aria-label="embedded ? 'Đơn nháp cho khách' : undefined" :aria-busy="loadState === 'loading' || busy">
    <div class="space-y-1">
      <h2 v-if="!embedded" :id="`${uid}-title`" class="text-base font-semibold text-ink-900">Soạn đơn hộ khách</h2>
      <p class="text-sm text-ink-600">Khách nhận đơn nháp ngay trong cuộc trò chuyện. Chưa tạo đơn cho đến khi khách xác nhận.</p>
    </div>

    <div v-if="loadState === 'loading'" class="space-y-2" role="status">
      <span class="sr-only">Đang tải đơn nháp…</span>
      <FhSkeleton width="70%" height="14px" />
      <FhSkeleton width="100%" height="80px" />
    </div>
    <p v-else-if="loadState === 'forbidden'" class="text-sm text-ink-700" role="status" data-testid="assisted-draft-forbidden">
      Máy chủ chưa cho tài khoản này soạn đơn hộ khách. Kiểm tra bạn còn phụ trách yêu cầu, hoặc nhờ Admin cấp quyền.
    </p>
    <ConsoleLoadError v-else-if="loadState === 'error'" message="Chưa tải được đơn nháp." @retry="load()" />

    <template v-else>
      <div v-if="pending && !formOpen" class="space-y-2 rounded-xl bg-ink-50 px-4 py-3 text-sm text-ink-800" data-testid="assisted-draft-pending">
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <FhStatusPill :status="DRAFT_PILL_STATUS.PENDING" :label="SM_DRAFT_STATUS_LABELS.PENDING" />
          <span class="font-medium text-ink-900">{{ draftScheduleLabel(pending) }}</span>
          <span v-if="pendingAddress">· {{ pendingAddress.label || 'Địa chỉ đã lưu' }}</span>
          <span class="font-num">· hết hạn {{ formatSupportDate(pending.expiresAt) }}</span>
        </p>
        <ul v-if="pending.quote" class="space-y-0.5">
          <li v-for="line in pending.quote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="font-num">{{ quoteLineText(line) }}</li>
        </ul>
        <p v-if="pendingDevice" data-testid="assisted-draft-pending-device">Máy: {{ pendingDevice }}</p>
        <p v-if="pending.booking?.description" class="[overflow-wrap:anywhere]">Tình trạng: {{ pending.booking.description }}</p>
        <p v-if="pending.booking?.customerNote" class="[overflow-wrap:anywhere]">Ghi chú cho thợ: {{ pending.booking.customerNote }}</p>
        <p v-if="pending.contextNote" class="[overflow-wrap:anywhere]">Lời nhắn cho khách: {{ pending.contextNote }}</p>
        <p v-if="pending.capabilities.canRevise && !pending.booking" class="text-xs text-ink-600" data-testid="assisted-draft-group-note">
          Đơn nháp nhiều thiết bị chưa sửa được ở đây. Rút rồi soạn lại nếu cần đổi.
        </p>
        <div v-if="pending.capabilities.canRevise || pending.capabilities.canWithdraw" class="flex flex-col gap-2 pt-1 sm:flex-row">
          <FhButton v-if="pending.capabilities.canRevise && pending.booking" variant="secondary" class="w-full sm:w-auto" :disabled="locked"
            data-testid="assisted-draft-revise" @click="startRevise">Sửa</FhButton>
          <FhButton v-if="pending.capabilities.canWithdraw" variant="secondary" class="w-full sm:w-auto" :loading="busy && retryKey === `withdraw:${pending.id}`"
            :disabled="locked" data-testid="assisted-draft-withdraw" @click="onWithdrawClick">
            {{ retryKey === `withdraw:${pending.id}` ? 'Gửi lại' : 'Rút' }}
          </FhButton>
        </div>
      </div>

      <form v-if="showForm" class="space-y-3" novalidate data-testid="assisted-draft-form" @submit.prevent="submit">
        <p v-if="contextBlock" role="alert" class="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-900" data-testid="assisted-draft-blocked">
          {{ contextBlock }}
        </p>
        <p v-if="revising" class="text-sm text-ink-700">Đang sửa đơn nháp đang chờ khách.</p>
        <div class="grid gap-3 sm:grid-cols-3">
          <!-- min-w-0: the longest service name would otherwise widen the column past a phone screen. -->
          <label :class="consoleLabel" class="min-w-0 sm:col-span-2">Dịch vụ
            <select v-model="serviceId" :class="consoleField" class="h-10" :disabled="locked" required data-testid="assisted-draft-service" @change="resetDevice">
              <option value="">Chọn dịch vụ</option>
              <option v-for="service in services" :key="service.id" :value="service.id">{{ service.name }}</option>
            </select>
          </label>
          <label :class="consoleLabel">Số lượng
            <input v-model="quantity" type="number" min="1" max="1000" step="1" inputmode="numeric" :class="consoleField" class="h-10 font-num"
              :disabled="locked" data-testid="assisted-draft-quantity">
          </label>
          <label v-if="serviceId" :class="consoleLabel" class="sm:col-span-3">Hãng máy (không bắt buộc)
            <input v-model="brand" type="text" :maxlength="ASSISTED_BRAND_MAX" :class="consoleField" class="h-10" placeholder="Ví dụ: Daikin, LG"
              :disabled="locked" data-testid="assisted-draft-brand">
          </label>
        </div>
        <fieldset v-if="serviceId" class="contents" :disabled="locked">
          <BookingDeviceDetails
            :key="`${serviceId}:${formRun}`"
            v-model:device-attributes="deviceAttributes"
            v-model:selected-variant-code="variantCode"
            for-customer
            :service-id="serviceId"
          />
        </fieldset>

        <fieldset class="space-y-2" :disabled="locked" data-testid="assisted-draft-addresses">
          <legend class="text-sm font-medium text-ink-700">Địa chỉ đã lưu của khách</legend>
          <label v-for="address in addresses" :key="address.id"
            class="flex min-h-11 items-start gap-3 rounded-xl border p-3 text-sm"
            :class="[addressId === address.id ? 'border-brand-600 bg-brand-50' : 'border-ink-200', address.areaPaused ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-ink-50']">
            <input v-model="addressId" type="radio" :name="`${uid}-address`" :value="address.id" class="mt-1 accent-brand-600"
              :disabled="address.areaPaused" :aria-describedby="address.areaPaused ? `${uid}-paused-${address.id}` : undefined">
            <span class="min-w-0">
              <span class="block font-semibold text-ink-900">{{ address.label || 'Địa chỉ' }}{{ address.isDefault ? ' · Mặc định' : '' }}</span>
              <span class="block break-words text-ink-600">{{ address.text }}</span>
              <span v-if="address.areaPaused" :id="`${uid}-paused-${address.id}`" class="block text-xs font-medium text-warning-800">Vùng tạm dừng nhận đơn mới</span>
            </span>
          </label>
        </fieldset>

        <fieldset class="space-y-2" :disabled="locked">
          <legend class="text-sm font-medium text-ink-700">Thời gian</legend>
          <BookingModeSwitch v-model="bookingMode" />
          <BookingSessionPicker v-if="bookingMode === 'scheduled'" v-model="session" :sessions="sessions" compact narrow />
          <p v-else class="text-sm text-ink-600" data-testid="assisted-draft-urgent-hint">Sau khi khách xác nhận, thợ gần khách đang rảnh sẽ tới trong khoảng 2 giờ.</p>
        </fieldset>

        <label :class="consoleLabel">Mô tả tình trạng (thợ đọc)
          <textarea v-model="description" :class="consoleTextarea" rows="2" maxlength="5000" :disabled="locked" data-testid="assisted-draft-description" />
        </label>
        <label :class="consoleLabel">Ghi chú cho thợ (không bắt buộc)
          <textarea v-model="customerNote" :class="consoleTextarea" rows="2" :maxlength="ASSISTED_CUSTOMER_NOTE_MAX" :disabled="locked" data-testid="assisted-draft-customer-note" />
        </label>
        <label :class="consoleLabel">Lời nhắn cho khách (không bắt buộc, tối đa 500 ký tự, không ghi số điện thoại hay đường dẫn)
          <textarea v-model="contextNote" :class="consoleTextarea" rows="2" maxlength="500" :disabled="locked" data-testid="assisted-draft-note" />
        </label>

        <FhButton variant="secondary" class="w-full sm:w-auto" :loading="previewing" :disabled="locked || !requestDraft" data-testid="assisted-draft-preview" @click="runPreview">
          {{ preview ? 'Xem giá lại' : 'Xem giá' }}
        </FhButton>
        <p v-if="previewError" role="alert" class="text-sm text-danger-700" data-testid="assisted-draft-preview-error">{{ previewError }}</p>

        <div v-if="preview" class="space-y-2 rounded-xl bg-ink-50 px-4 py-3 text-sm text-ink-800" data-testid="assisted-draft-quote" aria-live="polite">
          <p class="font-medium text-ink-900">Giá dự kiến</p>
          <ul class="space-y-0.5">
            <li v-for="line in preview.result.quote.lines" :key="`${line.serviceId}:${line.variantCode}`" class="font-num">
              {{ quoteLineText(line) }}<template v-if="line.scope"> · {{ line.scope }}</template>
            </li>
          </ul>
          <ul class="space-y-0.5" aria-label="Kiểm tra">
            <li v-if="!previewProblems.length" class="text-success-700">{{ bookingMode === 'urgent' ? 'Tới ngay' : 'Buổi hợp lệ' }} · Vùng đang phục vụ · Khách còn lượt</li>
            <li v-for="problem in previewProblems" :key="problem" class="text-danger-700">{{ problem }}</li>
          </ul>
          <p class="text-xs text-ink-600">{{ bookingMode === 'urgent' ? 'Chưa giữ thợ nào. Hệ thống tìm thợ sau khi khách xác nhận.' : 'Đây chỉ là buổi hợp lệ, không phải lịch rảnh của thợ.' }}</p>
        </div>
        <p v-else-if="requestDraft" class="text-xs text-ink-600" data-testid="assisted-draft-preview-needed">Bấm Xem giá để mở nút gửi. Đổi bất kỳ trường nào thì cần xem giá lại.</p>

        <div class="flex flex-col gap-2 sm:flex-row">
          <FhButton type="submit" class="w-full sm:w-auto" :loading="busy && retryKey !== null" :disabled="!canSend" data-testid="assisted-draft-send">
            {{ retryKey === sendKey ? 'Gửi lại' : revising ? 'Gửi bản sửa cho khách' : 'Gửi đơn nháp cho khách' }}
          </FhButton>
          <FhButton v-if="formOpen" variant="ghost" class="w-full sm:w-auto" :disabled="busy" @click="cancelForm">Huỷ</FhButton>
        </div>
      </form>

      <div v-if="history.length" class="space-y-2 border-t border-ink-100 pt-3" data-testid="assisted-draft-history">
        <h3 class="text-sm font-semibold text-ink-800">Đơn nháp trước</h3>
        <ul class="space-y-2">
          <li v-for="row in history" :key="row.id" class="space-y-1 text-sm text-ink-700" :data-status="row.status" data-testid="assisted-draft-history-row">
            <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <FhStatusPill :status="DRAFT_PILL_STATUS[row.status]" :label="SM_DRAFT_STATUS_LABELS[row.status]" />
              <span>{{ draftScheduleLabel(row) }}</span>
              <span class="font-num">· {{ formatSupportDate(row.decidedAt ?? row.createdAt) }}</span>
            </p>
            <p v-if="row.status === 'INVALIDATED'">Lý do: {{ invalidatedReasonLabel(row.invalidatedReason) }}</p>
            <p v-if="row.status === 'DECLINED' && row.declineNote" class="[overflow-wrap:anywhere]">Ghi chú của khách: {{ row.declineNote }}</p>
            <!-- The console has no booking page of its own: the code and its row in Ghép thợ. -->
            <p v-if="row.status === 'ACCEPTED' && (row.bookingId || row.visitGroupId)" data-testid="assisted-draft-booking">
              Đã tạo {{ row.bookingId ? 'lịch hẹn' : 'lượt sửa' }} <span class="font-num font-semibold">{{ shortRef(row.bookingId ?? row.visitGroupId) }}</span>.
              <router-link :to="consoleDraftUnitPath(row)!" class="inline-flex min-h-11 items-center font-semibold text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500">Xem yêu cầu đặt lịch</router-link>
            </p>
          </li>
        </ul>
      </div>
    </template>

    <p v-if="actionNotice" role="status" class="text-sm text-success-700" data-testid="assisted-draft-notice">{{ actionNotice }}</p>
    <p v-if="actionError" role="alert" class="text-sm text-danger-700" data-testid="assisted-draft-error">{{ actionError }}</p>

    <FhConfirmDialog
      :open="confirmWithdraw && !!pending"
      :loading="busy"
      title="Rút đơn nháp đang chờ khách?"
      consequence="Khách sẽ được báo và không xác nhận được đơn nháp này nữa. Không có lịch nào được tạo."
      confirm-text="Rút đơn nháp"
      cancel-text="Quay lại"
      @confirm="withdraw"
      @cancel="() => { if (!busy) confirmWithdraw = false; }"
    />
  </section>
</template>
