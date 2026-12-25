<script setup lang="ts">
// D2 (Backend cf443ad): "Soạn lịch hộ khách" on a booking_help case. The service manager in charge prepares one
// device's booking (service, saved address, day and session), sees the server's quote and checks with [Xem giá],
// then sends it for the customer to confirm. Nothing here books anything: only the customer's accept creates it.
// Any change after [Xem giá] drops that preview and locks Gửi until it is read again. Revise and withdraw follow the
// capabilities the server returns. The full address appears only on this block, never in a URL or a log.
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhSkeleton from '../FhSkeleton.vue';
import FhStatusPill from '../FhStatusPill.vue';
import ConsoleLoadError from './ConsoleLoadError.vue';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import { consoleField, consoleLabel, consoleTextarea } from './console-ui';
import { getHttpStatus } from '../../api/client';
import { catalogApi, type ServiceItem } from '../../api/catalog.api';
import { catalogPricingApi, type CatalogPricingVariant } from '../../api/catalog-pricing.api';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import {
  assistedBookingDraftsApi,
  assistedDraftFailure,
  type AssistedDraft,
  type AssistedDraftContext,
  type AssistedPreview,
  type AssistedRequest,
} from '../../api/assisted-booking-drafts.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { upcomingSessions, type BookingSlot } from '../../utils/booking-session';
import { formatCurrencyVND } from '../../utils/formatters';
import { userFacingError } from '../../utils/user-facing-error';
import { shortRef } from '../../utils/my-support-case';
import { formatSupportDate } from '../../pages/console/support-cases.utils';
import {
  DRAFT_PILL_STATUS,
  SM_DRAFT_STATUS_LABELS,
  availabilityProblems,
  draftScheduleLabel,
  invalidatedReasonLabel,
  quoteLineText,
} from '../../utils/assisted-draft';

const props = defineProps<{
  supportCase: SupportCaseDetail;
  currentUserId: string | null;
  disabled?: boolean;
  /** Opened from a notification (#case-draft): bring the block into view once it is read. */
  focusOnLoad?: boolean;
}>();

const NOTE_MAX = 500;
const uid = useId();
const section = useTemplateRef<HTMLElement>('section');
const command = useSupportCommand();
const loadState = ref<'loading' | 'ok' | 'error' | 'forbidden'>('loading');
const context = ref<AssistedDraftContext | null>(null);
const drafts = ref<AssistedDraft[]>([]);
const services = ref<ServiceItem[]>([]);
const variants = ref<CatalogPricingVariant[]>([]);
const actionError = ref('');
const actionNotice = ref('');
const retryKey = ref<string | null>(null);
const confirmWithdraw = ref(false);
/** The pending draft being revised (form filled from it), or null for a new draft. */
const revising = ref<AssistedDraft | null>(null);
const formOpen = ref(false);

const serviceId = ref('');
const variantCode = ref('');
const quantity = ref<number | string>(1);
const addressId = ref('');
const session = ref<{ date: string; slot: BookingSlot } | null>(null);
const description = ref('');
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
  if (context.value.customerSuspended) return 'Khách đang tạm bị khoá đặt lịch. Chưa gửi được bản nháp.';
  if (!context.value.pendingVisitQuotaOk) return 'Khách đã có đủ 2 lịch đang chờ thợ. Chưa gửi được bản nháp.';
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
  if (!serviceId.value || !addressId.value || !session.value || Number.isNaN(qty)) return null;
  return {
    kind: 'booking',
    data: {
      serviceId: serviceId.value, addressId: addressId.value, mode: 'scheduled', date: session.value.date, slot: session.value.slot,
      ...(qty > 1 ? { quantity: qty } : {}),
      ...(variantCode.value ? { selectedVariantCode: variantCode.value } : {}),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
    },
  };
});
/** Every field, the note included: a preview stays valid only for exactly this content. */
const formKey = computed(() => JSON.stringify([requestDraft.value, contextNote.value.trim(), revising.value?.id ?? null, revising.value?.version ?? null]));
watch(formKey, (key) => {
  if (preview.value && preview.value.key !== key) preview.value = null;
  previewError.value = '';
});

const previewProblems = computed(() => (preview.value ? availabilityProblems(preview.value.result.availability, 'manager') : []));
const noteTooLong = computed(() => contextNote.value.trim().length > NOTE_MAX);
const canSend = computed(() => !!preview.value && preview.value.key === formKey.value && !previewProblems.value.length
  && !contextBlock.value && !noteTooLong.value && !locked.value);
const sendKey = computed(() => (revising.value ? `revise:${revising.value.id}` : 'propose'));

function emptyForm() {
  serviceId.value = '';
  variantCode.value = '';
  quantity.value = 1;
  addressId.value = addresses.value.find((row) => row.isDefault && !row.areaPaused)?.id ?? addresses.value.find((row) => !row.areaPaused)?.id ?? '';
  session.value = null;
  description.value = '';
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
    if (revising.value && !rows.some((row) => row.id === revising.value?.id && row.status === 'PENDING' && row.capabilities.canRevise)) {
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

let variantRun = 0;
watch(serviceId, async (id) => {
  const run = ++variantRun;
  variants.value = [];
  if (!revising.value || revising.value.booking?.serviceId !== id) variantCode.value = '';
  if (!id) return;
  try {
    const found = await catalogPricingApi.getPreview(id);
    if (run === variantRun) variants.value = found.possibleVariants;
  } catch {
    // Not a catalog V2 service (or pricing preview off): the server prices it from the service itself.
  }
});

async function runPreview() {
  const body = requestDraft.value;
  if (!body || previewing.value || locked.value) {
    if (!body) previewError.value = 'Chọn dịch vụ, địa chỉ, ngày và buổi trước khi xem giá.';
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
    case 'unavailable': return userFacingError(failure, 'Thao tác này không còn dùng được. Đã tải lại bản nháp.');
    case 'command_reused': return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    case 'rate_limited': return 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
    case 'busy':
    case 'retryable': return 'Chưa nhận được phản hồi. Bấm Gửi lại, hệ thống không ghi hai lần.';
    case 'area_paused': return 'Khu vực của địa chỉ này đang tạm dừng nhận đơn mới. Chọn địa chỉ khác.';
    case 'invalid': return userFacingError(failure, 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.');
    case 'forbidden': return 'Tài khoản của bạn không còn quyền soạn bản nháp cho khách.';
    default: return 'Hồ sơ hoặc bản nháp vừa thay đổi. Đã tải lại, xem lại trước khi tiếp tục.';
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
    }), 'Đã cập nhật bản nháp. Khách được báo để xem lại; chưa có lịch nào được tạo.');
  } else {
    void send('propose', `propose:${caseId}:${content}`, (commandId) => assistedBookingDraftsApi.propose({
      caseId, commandId, request: body, expectedQuoteFingerprint: fingerprint, ...(note ? { contextNote: note } : {}),
    }), 'Đã gửi bản nháp cho khách xác nhận. Chưa có lịch nào được tạo.');
  }
}

function startRevise() {
  const row = pending.value;
  if (!row?.capabilities.canRevise || !row.booking) return;
  emptyForm();
  revising.value = row;
  serviceId.value = row.booking.serviceId;
  variantCode.value = row.booking.selectedVariantCode ?? '';
  quantity.value = row.booking.quantity ?? 1;
  addressId.value = row.booking.addressId;
  session.value = { date: row.booking.date, slot: row.booking.slot };
  description.value = row.booking.description ?? '';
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
    'Đã rút bản nháp. Khách được báo; không có lịch nào được tạo.');
}

function onWithdrawClick() {
  if (retryKey.value === `withdraw:${pending.value?.id}`) withdraw();
  else confirmWithdraw.value = true;
}

const pendingAddress = computed(() => {
  const id = pending.value?.booking?.addressId;
  return id ? addresses.value.find((row) => row.id === id) ?? null : null;
});

defineExpose({ load });
</script>

<template>
  <section id="case-draft" ref="section" tabindex="-1"
    class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="assisted-draft-panel" :aria-labelledby="`${uid}-title`" :aria-busy="loadState === 'loading' || busy">
    <h2 :id="`${uid}-title`" class="text-base font-semibold text-ink-900">Soạn lịch hộ khách</h2>

    <div v-if="loadState === 'loading'" class="space-y-2" role="status">
      <span class="sr-only">Đang tải bản nháp đặt lịch…</span>
      <FhSkeleton width="70%" height="14px" />
      <FhSkeleton width="100%" height="80px" />
    </div>
    <p v-else-if="loadState === 'forbidden'" class="text-sm text-ink-700" role="status" data-testid="assisted-draft-forbidden">
      Máy chủ chưa cho tài khoản này soạn lịch hộ khách. Kiểm tra bạn còn phụ trách yêu cầu, hoặc nhờ Admin cấp quyền.
    </p>
    <ConsoleLoadError v-else-if="loadState === 'error'" message="Chưa tải được bản nháp đặt lịch." @retry="load()" />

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
        <p v-if="pending.contextNote" class="[overflow-wrap:anywhere]">Ghi chú cho khách: {{ pending.contextNote }}</p>
        <p v-if="pending.capabilities.canRevise && !pending.booking" class="text-xs text-ink-600" data-testid="assisted-draft-group-note">
          Bản nháp nhiều thiết bị chưa sửa được ở đây. Rút rồi soạn lại nếu cần đổi.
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
        <p v-if="revising" class="text-sm text-ink-700">Đang sửa bản nháp đang chờ khách.</p>
        <div class="grid gap-3 sm:grid-cols-3">
          <label :class="consoleLabel" class="sm:col-span-2">Dịch vụ
            <select v-model="serviceId" :class="consoleField" class="h-10" :disabled="locked" required data-testid="assisted-draft-service">
              <option value="">Chọn dịch vụ</option>
              <option v-for="service in services" :key="service.id" :value="service.id">{{ service.name }}</option>
            </select>
          </label>
          <label :class="consoleLabel">Số lượng
            <input v-model="quantity" type="number" min="1" max="1000" step="1" inputmode="numeric" :class="consoleField" class="h-10 font-num"
              :disabled="locked" data-testid="assisted-draft-quantity">
          </label>
          <label v-if="variants.length" :class="consoleLabel" class="sm:col-span-3">Phạm vi / biến thể
            <select v-model="variantCode" :class="consoleField" class="h-10" :disabled="locked" data-testid="assisted-draft-variant">
              <option value="">Để thợ kiểm tra và báo giá tại nhà</option>
              <option v-for="variant in variants" :key="variant.variantCode" :value="variant.variantCode">{{ variant.scopeVi }} · {{ formatCurrencyVND(variant.laborPriceVnd) }}</option>
            </select>
          </label>
        </div>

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
          <legend class="text-sm font-medium text-ink-700">Ngày và buổi</legend>
          <BookingSessionPicker v-model="session" :sessions="sessions" compact />
        </fieldset>

        <label :class="consoleLabel">Mô tả tình trạng (thợ đọc)
          <textarea v-model="description" :class="consoleTextarea" rows="2" maxlength="5000" :disabled="locked" data-testid="assisted-draft-description" />
        </label>
        <label :class="consoleLabel">Ghi chú cho khách (không bắt buộc, tối đa 500 ký tự, không ghi số điện thoại hay đường dẫn)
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
            <li v-if="!previewProblems.length" class="text-success-700">Buổi hợp lệ · Vùng đang phục vụ · Khách còn lượt</li>
            <li v-for="problem in previewProblems" :key="problem" class="text-danger-700">{{ problem }}</li>
          </ul>
          <p class="text-xs text-ink-600">Đây chỉ là buổi hợp lệ, không phải lịch rảnh của thợ.</p>
        </div>
        <p v-else-if="requestDraft" class="text-xs text-ink-600" data-testid="assisted-draft-preview-needed">Bấm Xem giá để mở nút gửi. Đổi bất kỳ trường nào thì cần xem giá lại.</p>

        <div class="flex flex-col gap-2 sm:flex-row">
          <FhButton type="submit" class="w-full sm:w-auto" :loading="busy && retryKey !== null" :disabled="!canSend" data-testid="assisted-draft-send">
            {{ retryKey === sendKey ? 'Gửi lại' : revising ? 'Gửi bản sửa cho khách' : 'Gửi cho khách xác nhận' }}
          </FhButton>
          <FhButton v-if="formOpen" variant="ghost" class="w-full sm:w-auto" :disabled="busy" @click="cancelForm">Huỷ</FhButton>
        </div>
      </form>

      <div v-if="history.length" class="space-y-2 border-t border-ink-100 pt-3" data-testid="assisted-draft-history">
        <h3 class="text-sm font-semibold text-ink-800">Bản nháp trước</h3>
        <ul class="space-y-2">
          <li v-for="row in history" :key="row.id" class="space-y-1 text-sm text-ink-700" :data-status="row.status" data-testid="assisted-draft-history-row">
            <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <FhStatusPill :status="DRAFT_PILL_STATUS[row.status]" :label="SM_DRAFT_STATUS_LABELS[row.status]" />
              <span>{{ draftScheduleLabel(row) }}</span>
              <span class="font-num">· {{ formatSupportDate(row.decidedAt ?? row.createdAt) }}</span>
            </p>
            <p v-if="row.status === 'INVALIDATED'">Lý do: {{ invalidatedReasonLabel(row.invalidatedReason) }}</p>
            <p v-if="row.status === 'DECLINED' && row.declineNote" class="[overflow-wrap:anywhere]">Ghi chú của khách: {{ row.declineNote }}</p>
            <!-- The console has no booking page of its own: the code is shown so the booking can be found in Ghép thợ. -->
            <p v-if="row.status === 'ACCEPTED' && (row.bookingId || row.visitGroupId)" data-testid="assisted-draft-booking">
              Đã tạo {{ row.bookingId ? 'lịch hẹn' : 'lượt sửa' }} <span class="font-num font-semibold">{{ shortRef(row.bookingId ?? row.visitGroupId) }}</span>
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
      title="Rút bản nháp đang chờ khách?"
      consequence="Khách sẽ được báo và không xác nhận được bản nháp này nữa. Không có lịch nào được tạo."
      confirm-text="Rút bản nháp"
      cancel-text="Quay lại"
      @confirm="withdraw"
      @cancel="() => { if (!busy) confirmWithdraw = false; }"
    />
  </section>
</template>
