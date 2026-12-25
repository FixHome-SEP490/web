<script setup lang="ts">
// L06 (wireframe approved with 14 corrections, 23/12/2026): the technician stops cooperating in two steps (preview, then
// confirm with a server receipt) and may ask to come back. The server decides every right; this page reads its flags
// (canStartExit, canRequestReturn), reads fresh after every command and never sends a command again by itself.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { FhButton, FhCard, FhSkeleton, FhStatusPill } from '../../components';
import {
  EXIT_REASON_CODES,
  cooperationErrorMessage,
  newCooperationRequestId,
  technicianCooperationSelfApi as api,
  type CooperationMine,
  type ExitPreview,
  type ExitReasonCode,
  type ExitReceipt,
  type SecurityHold,
} from '../../api/technician-cooperation.api';
import { walletApi, type WalletSummary } from '../../api/wallet.api';
import { getHttpStatus } from '../../api/client';
import { queryKeys } from '../../lib/query-keys';
import { formatCurrencyVND } from '../../utils/formatters';
import { vnClock, vnDateTimeString } from '../../utils/vn-time';
import {
  LIVE_HOLD_LINE,
  SHARED_HOLD_LINE,
  NO_FEE_LINE,
  REASON_LABELS,
  VERSION_CHANGED_TEXT,
  classifyCommandError,
  currentHoldLine,
  holdReasonLine,
  obligationsLines,
  previewHoldsLiveMoney,
  previewReserveLine,
  receiptReserveLine,
} from '../../utils/technician-cooperation-view';

const queryClient = useQueryClient();

// ── State read from the server ──────────────────────────────────────────────
const mine = ref<CooperationMine | null>(null);
const loadState = ref<'loading' | 'ready' | 'error'>('loading');
/** The receipt the confirm answer carried: shown even when the read after it fails (coordinator point 3). */
const confirmedReceipt = ref<ExitReceipt | null>(null);
/** The read after a successful confirm failed: the confirm receipt stays on screen with a note and [Thử lại]. */
const rereadFailed = ref(false);
/** Confirm answered 200 and the read after it has not landed yet: the confirm receipt rules, never the old ACTIVE cache. */
const rereadPending = ref(false);
/** Until a fresh read lands after confirm, only the confirm receipt is shown (coordinator point 3). */
const receiptOnly = computed(() => (rereadPending.value || rereadFailed.value) && !!confirmedReceipt.value);
const rereading = ref(false);
const justConfirmed = ref(false);
const notice = ref<{ tone: 'success' | 'warning'; text: string } | null>(null);
let disposed = false;

function applyMine(value: CooperationMine) {
  mine.value = value;
  // The header and the Jobs banner read the same answer.
  queryClient.setQueryData(queryKeys.technician.cooperation, value);
}

/** A fresh read every time (never the cache). null when it failed. */
async function readMine(): Promise<CooperationMine | null> {
  try {
    const value = await api.getMine();
    if (!disposed) applyMine(value);
    return value;
  } catch {
    return null;
  }
}

async function load() {
  loadState.value = 'loading';
  const value = await readMine();
  loadState.value = value ? 'ready' : 'error';
}

/** After a command: read again; without an answer and without a receipt to keep, the page says it could not load. */
async function refreshAfterCommand(): Promise<CooperationMine | null> {
  const value = await readMine();
  if (!value && !confirmedReceipt.value) {
    mine.value = null;
    loadState.value = 'error';
  }
  return value;
}

async function retryAfterConfirm() {
  rereading.value = true;
  const value = await readMine();
  rereading.value = false;
  if (value) rereadFailed.value = false;
}

type View = 'loading' | 'error' | 'active' | 'exited';
const view = computed<View>(() => {
  if (receiptOnly.value) return 'exited';
  if (!mine.value) return loadState.value === 'loading' ? 'loading' : 'error';
  return mine.value.state === 'EXITED' ? 'exited' : 'active';
});
const receipt = computed<ExitReceipt | null>(() => {
  if (view.value !== 'exited') return null;
  if (receiptOnly.value) return confirmedReceipt.value;
  return mine.value?.currentReceipt ?? confirmedReceipt.value;
});

const money = (amount: number) => formatCurrencyVND(amount);
const thresholdText = computed(() => {
  const value = receiptOnly.value ? null : mine.value?.jobMinimumBalanceVnd ?? null;
  return value === null ? 'Chưa đọc được' : money(value);
});
const holdText = computed(() =>
  currentHoldLine(receiptOnly.value ? null : mine.value?.securityHold ?? null, receipt.value?.reserve ?? null));
/** FH-13: money held in the live wallet lowers only what can be withdrawn. */
const liveHold = computed(() => {
  const hold = receiptOnly.value ? null : mine.value?.securityHold;
  return hold?.state === 'HELD' && hold.ledger === 'LIVE' ? hold : null;
});
/** null: not read. Read again with every fresh answer, the hold just changed it. */
const wallet = ref<WalletSummary | null>(null);
watch(mine, async (value) => {
  if (!liveHold.value) return;
  const summary = await walletApi.getMyWallet().catch(() => null);
  if (disposed || mine.value !== value) return;
  wallet.value = summary;
  if (summary) queryClient.setQueryData(queryKeys.wallet.technician, summary);
});
const withdrawableText = computed(() => {
  const amount = wallet.value?.securityHold?.withdrawableVnd ?? wallet.value?.withdrawableBalance;
  return typeof amount === 'number' ? money(amount) : 'Chưa đọc được';
});
const reasonOf = (code: ExitReasonCode | null, text: string | null) =>
  `${code ? REASON_LABELS[code] : 'Chưa rõ lý do'}${text ? ` · ${text}` : ''}`;
/** W9: back after an approved return; the time is the end of the latest exit. */
const returnedAt = computed(() => (view.value === 'active' ? mine.value?.pastReceipts[0]?.endedAt ?? null : null));

// ── Stop, step 1 (preview) and step 2 (confirm) ─────────────────────────────
type Step = 'idle' | 'step1' | 'step2';
const step = ref<Step>('idle');
const reasonCode = ref<ExitReasonCode | null>(null);
const reasonText = ref('');
const reasonTrimmed = computed(() => reasonText.value.trim());
const reasonValid = computed(() => reasonCode.value !== null
  && (reasonCode.value !== 'OTHER' || (reasonTrimmed.value.length >= 5 && reasonTrimmed.value.length <= 500)));
const preview = ref<ExitPreview | null>(null);
/** The hold read by getMine at the same time as the preview (older server without sharedHold). */
const previewHold = ref<SecurityHold | null>(null);
const previewing = ref(false);
const previewError = ref('');
/** W7: the server's sentence for a stale preview. */
const staleText = ref('');
const accepted = ref(false);
const confirming = ref(false);
/** W6: no answer to confirm, and the read after it does not show the exit. */
const uncertain = ref(false);
const commandError = ref('');
/** One per preview; a retry of the same press reuses it. */
let confirmRequestId: string | null = null;
/** Bumped by every preview and every reset: a late preview answer for an older reason or a closed flow is dropped. */
let previewGeneration = 0;

const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | null = null;
watch(preview, (value) => {
  if (clock) { clearInterval(clock); clock = null; }
  if (!value) return;
  now.value = Date.now();
  clock = setInterval(() => { now.value = Date.now(); }, 1000);
});
const expired = computed(() => !!preview.value && now.value >= Date.parse(preview.value.expiresAt));
/** The terms on screen must be the version accepted, or confirming stays locked. */
const termsLocked = computed(() => !!preview.value && (!preview.value.terms || preview.value.terms.version !== preview.value.policyVersion));
const previewLines = computed(() => (preview.value ? [
  'Bạn không nhận đơn hoặc lời mời mới.',
  ...obligationsLines(preview.value.obligations),
  previewReserveLine(preview.value.reserve, previewHold.value),
  previewHoldsLiveMoney(preview.value.reserve, previewHold.value) ? `${NO_FEE_LINE}. ${LIVE_HOLD_LINE}.` : `${NO_FEE_LINE}.`,
] : []));

const stepHeading = useTemplateRef<HTMLElement>('stepHeading');
const receiptHeading = useTemplateRef<HTMLElement>('receiptHeading');
const reasonChips = useTemplateRef<HTMLButtonElement[]>('reasonChips');

async function focusStep() {
  await nextTick();
  stepHeading.value?.focus();
}
async function focusReceipt() {
  await nextTick();
  receiptHeading.value?.focus();
}

function resetFlow() {
  previewGeneration += 1;
  step.value = 'idle';
  reasonCode.value = null;
  reasonText.value = '';
  preview.value = null;
  previewHold.value = null;
  previewError.value = '';
  staleText.value = '';
  accepted.value = false;
  uncertain.value = false;
  commandError.value = '';
  confirmRequestId = null;
}

function startExit() {
  notice.value = null;
  justConfirmed.value = false;
  preview.value = null;
  accepted.value = false;
  step.value = 'step1';
  void focusStep();
}

function cancelExit() {
  resetFlow();
}

// A preview binds to the reason it was made for.
watch([reasonCode, reasonTrimmed], () => {
  if (step.value === 'step1' && preview.value) {
    preview.value = null;
    accepted.value = false;
  }
});

function selectReason(code: ExitReasonCode) {
  // The reason is locked while its preview is being made.
  if (!previewing.value) reasonCode.value = code;
}

function onReasonKey(event: KeyboardEvent, index: number) {
  if (previewing.value) return;
  const last = EXIT_REASON_CODES.length - 1;
  const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (index === last ? 0 : index + 1)
    : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
  if (next === null) return;
  event.preventDefault();
  reasonCode.value = EXIT_REASON_CODES[next];
  void nextTick(() => reasonChips.value?.[next]?.focus());
}

async function runPreview() {
  const code = reasonCode.value;
  if (!code || !reasonValid.value || previewing.value) return;
  const text = reasonTrimmed.value;
  const generation = ++previewGeneration;
  previewing.value = true;
  previewError.value = '';
  staleText.value = '';
  notice.value = null;
  preview.value = null;
  accepted.value = false;
  const [previewResult, mineResult] = await Promise.allSettled([
    api.preview({ reasonCode: code, ...(code === 'OTHER' ? { reasonText: text } : {}) }),
    api.getMine(),
  ]);
  previewing.value = false;
  if (disposed) return;
  if (mineResult.status === 'fulfilled') applyMine(mineResult.value);
  // The flow was closed or the reason changed while waiting: this answer is for something no longer on screen.
  if (generation !== previewGeneration || step.value !== 'step1' || reasonCode.value !== code
    || (code === 'OTHER' && reasonTrimmed.value !== text)) return;
  // Only the hold read now counts; an older read could be another hold.
  previewHold.value = mineResult.status === 'fulfilled' ? mineResult.value.securityHold : null;
  if (previewResult.status === 'fulfilled') {
    preview.value = previewResult.value;
    confirmRequestId = newCooperationRequestId();
    return;
  }
  const outcome = classifyCommandError(previewResult.reason);
  if (outcome === 'exitDisabled' || outcome === 'alreadyExited') {
    // Always read after the error: the parallel read may predate the change on the server.
    await refreshAfterCommand();
    resetFlow();
    notice.value = { tone: 'warning', text: cooperationErrorMessage(previewResult.reason)
      ?? (outcome === 'exitDisabled' ? 'Chức năng dừng hợp tác hiện chưa mở.' : 'Bạn đã dừng hợp tác trước đó.') };
    return;
  }
  // 400 or a server fault: the chosen reason stays.
  previewError.value = 'Chưa tạo được bản xem trước. Vui lòng thử lại.';
}

function toStep2() {
  if (!preview.value || expired.value || termsLocked.value) return;
  step.value = 'step2';
  accepted.value = false;
  void focusStep();
}

function backToStep1() {
  step.value = 'step1';
  accepted.value = false;
  uncertain.value = false;
  commandError.value = '';
  void focusStep();
}

async function confirmExit() {
  const current = preview.value;
  // W6 [Gửi lại] sends the same request id even after the preview expired: the server looks the request id up first and
  // either replays the receipt or answers PREVIEW_STALE (W7). Only a first press is held back by the client checks.
  const resend = uncertain.value;
  if (!current || !accepted.value || confirming.value || (!resend && (expired.value || termsLocked.value))) return;
  confirmRequestId ??= newCooperationRequestId();
  confirming.value = true;
  commandError.value = '';
  try {
    const result = await api.confirm({ previewId: current.previewId, acceptedPolicyVersion: current.policyVersion, requestId: confirmRequestId });
    if (disposed) return;
    confirmedReceipt.value = result.receipt;
    rereadFailed.value = false;
    rereadPending.value = true;
    // The header and the banners read the shared cache: confirm 200 means stopped, even if the next read fails.
    if (mine.value) {
      queryClient.setQueryData<CooperationMine>(queryKeys.technician.cooperation, {
        ...mine.value, state: 'EXITED', canStartExit: false, canRequestReturn: false, currentReceipt: result.receipt,
      });
    }
    resetFlow();
    justConfirmed.value = true;
    void focusReceipt();
    const fresh = await readMine();
    if (disposed) return;
    rereadPending.value = false;
    rereadFailed.value = !fresh;
  } catch (error) {
    if (disposed) return;
    await onConfirmError(error);
  } finally {
    confirming.value = false;
  }
}

async function onConfirmError(error: unknown) {
  const outcome = classifyCommandError(error);
  const serverText = cooperationErrorMessage(error);
  switch (outcome) {
    case 'uncertain': {
      const fresh = await readMine();
      if (fresh?.state === 'EXITED') {
        resetFlow();
        justConfirmed.value = true;
        void focusReceipt();
      } else {
        uncertain.value = true;
      }
      return;
    }
    case 'previewStale':
      // W7: back to step 1 with the reason kept; the preview and the tick are gone.
      preview.value = null;
      accepted.value = false;
      uncertain.value = false;
      confirmRequestId = null;
      step.value = 'step1';
      staleText.value = serverText ?? 'Bản xem trước không còn hiệu lực. Vui lòng xem trước lại.';
      void focusStep();
      return;
    case 'exitDisabled':
    case 'alreadyExited':
      await refreshAfterCommand();
      resetFlow();
      notice.value = { tone: 'warning', text: serverText
        ?? (outcome === 'exitDisabled' ? 'Chức năng dừng hợp tác hiện chưa mở.' : 'Bạn đã dừng hợp tác trước đó.') };
      return;
    case 'commandReused':
      confirmRequestId = newCooperationRequestId();
      uncertain.value = false;
      await refreshAfterCommand();
      commandError.value = 'Mã yêu cầu đã được dùng cho một thao tác khác. Vui lòng kiểm tra rồi bấm xác nhận lại.';
      return;
    case 'versionChanged':
      await refreshAfterCommand();
      notice.value = { tone: 'warning', text: VERSION_CHANGED_TEXT };
      return;
    default:
      commandError.value = 'Chưa gửi được. Vui lòng thử lại.';
  }
}

// The flow only lives while the server still lets this technician stop.
watch(mine, (value) => {
  if (step.value !== 'idle' && (!value || value.state !== 'ACTIVE' || !value.canStartExit)) resetFlow();
});

// ── Ask to come back ────────────────────────────────────────────────────────
const returnRequest = computed(() => (view.value === 'exited' && !receiptOnly.value ? mine.value?.returnRequest ?? null : null));
type ReturnPhase = 'none' | 'waiting' | 'needsInfo' | 'rejected';
const returnPhase = computed<ReturnPhase>(() => {
  switch (returnRequest.value?.status) {
    case 'REQUESTED': return 'waiting';
    case 'NEEDS_INFO': return 'needsInfo';
    case 'REJECTED': return 'rejected';
    default: return 'none';
  }
});
const showReturnForm = computed(() => !!mine.value?.canRequestReturn && !receiptOnly.value && returnPhase.value !== 'waiting');
const returnDraft = ref('');
const returnTrimmed = computed(() => returnDraft.value.trim());
const returnValid = computed(() => returnTrimmed.value.length >= 10 && returnTrimmed.value.length <= 2000);
const returnSending = ref(false);
const returnUncertain = ref(false);
const returnError = ref('');
let returnPending: { fingerprint: string; requestId: string } | null = null;

/** What the form was written against: episode, request id, version and status. */
const returnBasis = (value: CooperationMine | null) => JSON.stringify([
  value?.state ?? null, value?.currentReceipt?.episodeId ?? null,
  value?.returnRequest?.id ?? null, value?.returnRequest?.version ?? null, value?.returnRequest?.status ?? null,
]);

// NEEDS_INFO: the server replaces the reason, so the old one is filled in to be sent again as a whole.
watch(() => mine.value?.returnRequest, (request) => {
  if (request?.status === 'NEEDS_INFO' && !returnDraft.value.trim()) returnDraft.value = request.reason;
}, { immediate: true });

async function sendReturn() {
  if (!mine.value?.canRequestReturn || !returnValid.value || returnSending.value) return;
  returnSending.value = true;
  returnError.value = '';
  notice.value = null;
  const basis = returnBasis(mine.value);
  // L06b guard: what the technician sees is what the server must still hold.
  // As on mobile: the shown request's id and version go only as a pair, and only when it belongs to the current exit.
  const shown = mine.value;
  const episodeId = shown.currentReceipt?.episodeId || undefined;
  const request = shown.returnRequest && episodeId && shown.returnRequest.episodeId === episodeId ? shown.returnRequest : null;
  const guard = {
    episodeId,
    expectedVersion: request ? request.version : undefined,
    returnRequestId: request ? request.id : undefined,
  };
  try {
    // Compare with a fresh read before sending: a decision made while typing must not be overwritten.
    const fresh = await readMine();
    if (!fresh) {
      returnError.value = 'Chưa kiểm tra được trạng thái. Vui lòng thử lại.';
      return;
    }
    if (returnBasis(fresh) !== basis) {
      returnUncertain.value = false;
      notice.value = { tone: 'warning', text: VERSION_CHANGED_TEXT };
      return;
    }
    if (!fresh.canRequestReturn) return;
    const fingerprint = JSON.stringify([basis, returnTrimmed.value]);
    if (returnPending?.fingerprint !== fingerprint) returnPending = { fingerprint, requestId: newCooperationRequestId() };
    await api.requestReturn({ reason: returnTrimmed.value, requestId: returnPending.requestId, ...guard });
    returnSent();
    await refreshAfterCommand();
  } catch (error) {
    if (!disposed) await onReturnError(error, basis);
  } finally {
    returnSending.value = false;
  }
}

function returnSent() {
  returnPending = null;
  returnUncertain.value = false;
  returnDraft.value = '';
  notice.value = { tone: 'success', text: 'Đã gửi yêu cầu quay lại. FixHome sẽ xem xét và báo cho bạn.' };
}

async function onReturnError(error: unknown, basis: string) {
  const outcome = classifyCommandError(error);
  const serverText = cooperationErrorMessage(error);
  switch (outcome) {
    case 'uncertain': {
      const fresh = await readMine();
      if (fresh && returnBasis(fresh) !== basis && fresh.returnRequest?.status === 'REQUESTED') returnSent();
      else returnUncertain.value = true;
      return;
    }
    case 'returnOpen':
      returnUncertain.value = false;
      await refreshAfterCommand();
      notice.value = { tone: 'warning', text: serverText ?? 'Bạn đã gửi yêu cầu quay lại. Vui lòng chờ FixHome xem xét.' };
      return;
    case 'commandReused':
      returnPending = null;
      returnUncertain.value = false;
      await refreshAfterCommand();
      returnError.value = 'Mã yêu cầu đã được dùng cho một thao tác khác. Vui lòng kiểm tra rồi gửi lại.';
      return;
    case 'versionChanged':
      returnUncertain.value = false;
      await refreshAfterCommand();
      notice.value = { tone: 'warning', text: VERSION_CHANGED_TEXT };
      return;
    case 'invalid':
      returnError.value = 'Lý do cần từ 10 đến 2000 ký tự.';
      return;
    default:
      await refreshAfterCommand();
      returnError.value = 'Chưa gửi được. Vui lòng thử lại.';
  }
}

// ── Past receipts ───────────────────────────────────────────────────────────
type OpenReceipt = { state: 'loading' } | { state: 'ready'; receipt: ExitReceipt } | { state: 'error' } | { state: 'missing' };
const openReceipts = ref<Record<string, OpenReceipt>>({});
const pastReceipts = computed(() => (receiptOnly.value ? [] : mine.value?.pastReceipts ?? []));

async function loadReceipt(episodeId: string) {
  openReceipts.value = { ...openReceipts.value, [episodeId]: { state: 'loading' } };
  let next: OpenReceipt;
  try {
    next = { state: 'ready', receipt: await api.receipt(episodeId) };
  } catch (error) {
    next = getHttpStatus(error) === 404 ? { state: 'missing' } : { state: 'error' };
  }
  if (!disposed && openReceipts.value[episodeId]) openReceipts.value = { ...openReceipts.value, [episodeId]: next };
}

function readyReceipt(episodeId: string): ExitReceipt | null {
  const entry = openReceipts.value[episodeId];
  return entry?.state === 'ready' ? entry.receipt : null;
}

function toggleReceipt(episodeId: string) {
  if (openReceipts.value[episodeId]) {
    const rest = { ...openReceipts.value };
    delete rest[episodeId];
    openReceipts.value = rest;
    return;
  }
  // Opened fresh every time.
  void loadReceipt(episodeId);
}

const busyText = computed(() => {
  if (rereadPending.value) return 'Đang tải lại…';
  if (previewing.value) return 'Đang kiểm tra…';
  if (confirming.value || returnSending.value) return 'Đang gửi…';
  if (rereading.value) return 'Đang tải lại…';
  return '';
});

onMounted(() => { void load(); });
onBeforeUnmount(() => {
  disposed = true;
  if (clock) clearInterval(clock);
});
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-5" data-testid="cooperation-page">
    <header class="space-y-1">
      <h1 class="text-2xl font-bold tracking-tight text-ink-900">Hợp tác với FixHome</h1>
      <p class="text-sm text-ink-600">Trạng thái hợp tác, biên nhận và yêu cầu quay lại của bạn.</p>
    </header>

    <p class="sr-only" aria-live="polite" data-testid="cooperation-busy">{{ busyText }}</p>

    <!-- W0 -->
    <div v-if="view === 'loading'" class="space-y-4" data-testid="cooperation-loading" aria-busy="true">
      <FhSkeleton height="140px" rounded="lg" />
      <FhSkeleton height="96px" rounded="lg" />
    </div>

    <!-- W1 -->
    <div
      v-else-if="view === 'error'"
      role="alert"
      class="flex flex-col gap-3 rounded-2xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700 sm:flex-row sm:items-center sm:justify-between"
      data-testid="cooperation-load-error"
    >
      <span>Không tải được trạng thái hợp tác. Vui lòng thử lại.</span>
      <FhButton variant="secondary" size="sm" class="w-full sm:w-auto" @click="load">Thử lại</FhButton>
    </div>

    <template v-else>
      <p
        v-if="notice"
        :role="notice.tone === 'warning' ? 'alert' : 'status'"
        class="rounded-2xl border px-4 py-3 text-sm"
        :class="notice.tone === 'warning' ? 'border-warning-200 bg-warning-50 text-warning-800' : 'border-success-200 bg-success-50 text-success-800'"
        data-testid="cooperation-notice"
      >
        {{ notice.text }}
      </p>

      <!-- Trạng thái -->
      <FhCard as="section" class="space-y-3" data-testid="cooperation-status">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold text-ink-900">Trạng thái</h2>
          <FhStatusPill
            :status="view === 'exited' ? 'INACTIVE' : 'ACTIVE'"
            :label="view === 'exited' ? 'Đã dừng hợp tác' : 'Đang hợp tác'"
            data-testid="cooperation-pill"
          />
        </div>

        <template v-if="view === 'active' && mine">
          <p class="text-sm text-ink-700 text-pretty">
            Bạn đang hợp tác với FixHome. Việc nhận đơn vẫn theo điều kiện hồ sơ, ví và trạng thái nhận việc.
          </p>
          <p v-if="returnedAt" class="text-sm text-ink-700" data-testid="cooperation-returned">
            Đã quay lại hợp tác lúc <span class="font-num">{{ vnDateTimeString(returnedAt) }}</span>. Lời mời cũ không quay lại.
          </p>
          <template v-if="step === 'idle'">
            <div v-if="mine.canStartExit" class="space-y-2">
              <FhButton variant="secondary" class="w-full sm:w-auto" data-testid="cooperation-start" @click="startExit">Dừng hợp tác</FhButton>
              <p class="text-xs text-ink-500">Chỉ muốn nghỉ vài ngày? Dùng nút Tạm nghỉ ở đầu trang.</p>
            </div>
            <p v-else class="rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-sm text-ink-700" data-testid="cooperation-disabled">
              Chức năng dừng hợp tác hiện chưa mở.
            </p>
          </template>
        </template>

        <template v-else-if="view === 'exited'">
          <p class="text-sm text-ink-700 text-pretty">
            Bạn không nhận đơn hoặc lời mời mới. Việc cũ và bảo hành của đơn cũ vẫn tiếp tục.
          </p>
          <p v-if="justConfirmed" role="status" class="text-sm font-medium text-success-700" data-testid="cooperation-confirmed">
            Đã ghi nhận bạn dừng hợp tác.
          </p>
          <div
            v-if="rereadFailed"
            role="alert"
            class="flex flex-col gap-3 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 sm:flex-row sm:items-center sm:justify-between"
            data-testid="cooperation-reread-failed"
          >
            <span>Chưa tải lại được trạng thái mới nhất. Biên nhận bên dưới là kết quả FixHome vừa ghi nhận.</span>
            <FhButton variant="secondary" size="sm" class="w-full sm:w-auto" :loading="rereading" @click="retryAfterConfirm">Thử lại</FhButton>
          </div>
        </template>
      </FhCard>

      <!-- Số tiền liên quan -->
      <FhCard as="section" class="space-y-3" data-testid="cooperation-money">
        <h2 class="text-lg font-semibold text-ink-900">Số tiền liên quan</h2>
        <dl class="divide-y divide-ink-100 text-sm">
          <div class="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt class="text-ink-600">Ngưỡng nhận việc (ký quỹ)</dt>
            <dd class="font-num font-semibold text-ink-900" data-testid="cooperation-threshold">{{ thresholdText }}</dd>
          </div>
          <div class="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt class="text-ink-600">Khoản bảo đảm</dt>
            <dd class="font-semibold text-ink-900 sm:text-right" data-testid="cooperation-hold">{{ holdText }}</dd>
          </div>
          <div v-if="liveHold" class="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt class="text-ink-600">Có thể rút</dt>
            <dd class="font-num font-semibold text-ink-900" data-testid="cooperation-withdrawable">{{ withdrawableText }}</dd>
          </div>
        </dl>
        <p v-if="liveHold" class="text-pretty rounded-xl bg-ink-50 px-3 py-2.5 text-sm text-ink-700" data-testid="cooperation-hold-reason">
          {{ holdReasonLine(liveHold, mine?.currentObligations ?? null) }} {{ SHARED_HOLD_LINE }}
        </p>
        <p class="text-xs text-ink-500">Ngưỡng nhận việc là số dư cần có trong ví để nhận đơn, khác với khoản bảo đảm.</p>
      </FhCard>

      <!-- W4: bước 1/2 -->
      <FhCard
        v-if="view === 'active' && step === 'step1'"
        as="section"
        class="space-y-4"
        data-testid="cooperation-step1"
      >
        <h2 ref="stepHeading" tabindex="-1" class="text-lg font-semibold text-ink-900 focus:outline-none">Bước 1/2 · Xem trước khi dừng hợp tác</h2>
        <p class="text-xs text-ink-500">Chỉ muốn nghỉ vài ngày? Dùng nút Tạm nghỉ ở đầu trang.</p>

        <div
          v-if="staleText"
          role="alert"
          class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800"
          data-testid="cooperation-stale"
        >
          {{ staleText }}
        </div>

        <div class="space-y-2">
          <p id="cooperation-reason-label" class="text-sm font-medium text-ink-800">Lý do dừng hợp tác</p>
          <div role="radiogroup" aria-labelledby="cooperation-reason-label" class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              v-for="(code, index) in EXIT_REASON_CODES"
              :key="code"
              ref="reasonChips"
              type="button"
              role="radio"
              :aria-checked="reasonCode === code"
              :aria-disabled="previewing"
              :tabindex="reasonCode === code || (reasonCode === null && index === 0) ? 0 : -1"
              :data-testid="`cooperation-reason-${code}`"
              class="min-h-11 cursor-pointer rounded-xl border px-4 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              :class="reasonCode === code ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="selectReason(code)"
              @keydown="onReasonKey($event, index)"
            >
              {{ REASON_LABELS[code] }}
            </button>
          </div>
        </div>

        <div v-if="reasonCode === 'OTHER'" class="space-y-1.5">
          <label for="cooperation-reason-text" class="block text-sm font-medium text-ink-800">Lý do của bạn (5–500 ký tự)</label>
          <textarea
            id="cooperation-reason-text"
            v-model="reasonText"
            rows="3"
            maxlength="600"
            aria-describedby="cooperation-reason-count"
            :disabled="previewing"
            class="w-full rounded-xl border border-ink-300 bg-white px-3 py-2 text-sm focus-visible:outline-brand-600"
            data-testid="cooperation-reason-text"
          />
          <p id="cooperation-reason-count" class="text-right font-num text-xs" :class="reasonTrimmed.length > 500 ? 'text-danger-700' : 'text-ink-500'">
            {{ reasonTrimmed.length }}/500
          </p>
        </div>

        <div
          v-if="previewError"
          role="alert"
          class="rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700"
          data-testid="cooperation-preview-error"
        >
          {{ previewError }}
        </div>

        <FhButton
          v-if="!preview"
          variant="primary"
          class="w-full sm:w-auto"
          :disabled="!reasonValid"
          :loading="previewing"
          data-testid="cooperation-preview"
          @click="runPreview"
        >
          {{ previewing ? 'Đang kiểm tra…' : 'Xem trước' }}
        </FhButton>

        <template v-if="preview">
          <div class="space-y-2 rounded-xl border border-ink-200 bg-ink-25 p-4" data-testid="cooperation-preview-result">
            <p class="text-sm font-semibold text-ink-900">Sau khi xác nhận:</p>
            <ul class="list-disc space-y-1 pl-5 text-sm text-ink-700">
              <li v-for="line in previewLines" :key="line">{{ line }}</li>
            </ul>
            <p class="text-sm text-ink-700" data-testid="cooperation-expiry">
              Bản xem trước có hiệu lực tới <span class="font-num font-semibold">{{ vnClock(preview.expiresAt) }}</span>.
            </p>
          </div>

          <article v-if="preview.terms && !termsLocked" class="space-y-3 rounded-xl border border-ink-200 p-4" data-testid="cooperation-terms">
            <span v-if="preview.terms.environmentLabel" class="inline-flex rounded-full border border-warning-200 bg-warning-50 px-2.5 py-0.5 text-xs font-semibold text-warning-800">
              {{ preview.terms.environmentLabel }}
            </span>
            <h3 class="text-base font-semibold text-ink-900">{{ preview.terms.title }}</h3>
            <ol class="list-decimal space-y-2 pl-5 text-sm text-ink-700">
              <li v-for="section in preview.terms.sections" :key="section.title">
                <span class="font-medium text-ink-900">{{ section.title }}.</span> <span class="whitespace-pre-line">{{ section.body }}</span>
              </li>
            </ol>
            <p class="text-xs text-ink-500">Phiên bản <span class="font-num">{{ preview.terms.version }}</span></p>
          </article>
          <p v-else role="alert" class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800" data-testid="cooperation-terms-locked">
            Chưa tải được điều khoản phiên bản {{ preview.policyVersion }}, nên chưa thể xác nhận. Vui lòng xem trước lại.
          </p>

          <p v-if="expired" role="alert" class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800" data-testid="cooperation-expired">
            Bản xem trước đã hết hạn. Vui lòng xem trước lại.
          </p>
        </template>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <FhButton variant="secondary" class="w-full sm:w-auto" @click="cancelExit">Quay lại</FhButton>
          <FhButton
            v-if="preview && (expired || termsLocked)"
            variant="secondary"
            class="w-full sm:w-auto"
            :loading="previewing"
            data-testid="cooperation-repreview"
            @click="runPreview"
          >
            Xem trước lại
          </FhButton>
          <FhButton
            v-if="preview"
            variant="primary"
            class="w-full sm:w-auto"
            :disabled="expired || termsLocked"
            data-testid="cooperation-continue"
            @click="toStep2"
          >
            Tiếp tục
          </FhButton>
        </div>
      </FhCard>

      <!-- W5: bước 2/2 -->
      <FhCard
        v-if="view === 'active' && step === 'step2' && preview"
        as="section"
        class="space-y-4"
        data-testid="cooperation-step2"
      >
        <h2 ref="stepHeading" tabindex="-1" class="text-lg font-semibold text-ink-900 focus:outline-none">Bước 2/2 · Xác nhận dừng hợp tác</h2>
        <dl class="space-y-1 text-sm text-ink-700">
          <div><dt class="inline text-ink-500">Lý do: </dt><dd class="inline">{{ reasonOf(preview.reasonCode, preview.reasonText) }}</dd></div>
          <div><dt class="inline text-ink-500">Điều khoản phiên bản </dt><dd class="inline font-num">{{ preview.policyVersion }}</dd></div>
        </dl>
        <p class="text-sm text-ink-700">Hiệu lực ngay khi bạn xác nhận; FixHome cấp mã biên nhận EXIT-… và thời điểm ghi nhận.</p>
        <label class="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 p-3 text-sm text-ink-800">
          <input
            v-model="accepted"
            type="checkbox"
            class="mt-0.5 h-5 w-5 shrink-0 accent-brand-600"
            :disabled="confirming"
            data-testid="cooperation-accept"
          />
          <span>{{ preview.terms?.confirmStatement }}</span>
        </label>

        <p v-if="expired && !uncertain" role="alert" class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800" data-testid="cooperation-expired">
          Bản xem trước đã hết hạn. Vui lòng quay lại bước 1 để xem trước lại.
        </p>
        <p v-if="commandError" role="alert" class="rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700" data-testid="cooperation-command-error">
          {{ commandError }}
        </p>

        <!-- W6: one button only -->
        <div
          v-if="uncertain"
          role="alert"
          class="flex flex-col gap-3 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 sm:flex-row sm:items-center sm:justify-between"
          data-testid="cooperation-uncertain"
        >
          <span>Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.</span>
          <FhButton variant="secondary" size="sm" class="w-full sm:w-auto" :loading="confirming" data-testid="cooperation-resend" @click="confirmExit">Gửi lại</FhButton>
        </div>
        <div v-else class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <FhButton variant="secondary" class="w-full sm:w-auto" :disabled="confirming" @click="backToStep1">Quay lại</FhButton>
          <FhButton
            v-if="expired"
            variant="secondary"
            class="w-full sm:w-auto"
            data-testid="cooperation-back-to-preview"
            @click="backToStep1"
          >
            Xem trước lại
          </FhButton>
          <FhButton
            variant="danger"
            class="w-full sm:w-auto"
            :disabled="!accepted || expired || termsLocked"
            :loading="confirming"
            data-testid="cooperation-confirm"
            @click="confirmExit"
          >
            {{ confirming ? 'Đang gửi…' : 'Xác nhận dừng hợp tác' }}
          </FhButton>
        </div>
      </FhCard>

      <!-- W8: biên nhận -->
      <template v-if="view === 'exited'">
        <FhCard as="section" class="space-y-3" data-testid="cooperation-receipt">
          <h2 ref="receiptHeading" tabindex="-1" class="text-lg font-semibold text-ink-900 focus:outline-none">Biên nhận dừng hợp tác</h2>
          <template v-if="receipt">
            <dl class="divide-y divide-ink-100 text-sm">
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Mã biên nhận</dt>
                <dd class="font-num font-semibold text-ink-900" data-testid="cooperation-receipt-no">{{ receipt.receiptNo }}</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Thời điểm ghi nhận</dt>
                <dd class="font-num text-ink-900">{{ vnDateTimeString(receipt.confirmedAt) }}</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Lý do</dt>
                <dd class="text-ink-900 sm:text-right">{{ reasonOf(receipt.reasonCode, receipt.reasonText) }}</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Điều khoản phiên bản</dt>
                <dd class="font-num text-ink-900">{{ receipt.policyVersion || 'Chưa có dữ liệu' }}</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Nhận đơn mới</dt>
                <dd class="text-ink-900">Đã dừng từ lúc xác nhận</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Khoản bảo đảm</dt>
                <dd class="text-ink-900 sm:text-right" data-testid="cooperation-receipt-reserve">{{ receiptReserveLine(receipt.reserve) }}</dd>
              </div>
              <div class="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between sm:gap-4">
                <dt class="text-ink-600">Việc còn lại lúc xác nhận</dt>
                <dd class="text-ink-900 sm:text-right">{{ obligationsLines(receipt.obligationsAtConfirm).join('. ') }}</dd>
              </div>
            </dl>
          </template>
          <p v-else class="text-sm text-ink-700" data-testid="cooperation-receipt-missing">Chưa đọc được biên nhận của lần dừng này.</p>
        </FhCard>

        <FhCard v-if="!receiptOnly" as="section" class="space-y-3" data-testid="cooperation-remaining">
          <h2 class="text-lg font-semibold text-ink-900">Việc còn lại hiện tại</h2>
          <ul class="list-disc space-y-1 pl-5 text-sm text-ink-700">
            <li v-for="line in obligationsLines(mine?.currentObligations ?? null)" :key="line">{{ line }}</li>
          </ul>
          <nav class="flex flex-wrap gap-x-4 gap-y-2 text-sm font-semibold" aria-label="Lối tắt">
            <router-link to="/tech/jobs" class="text-brand-700 hover:underline">Xem đơn đã nhận</router-link>
            <router-link to="/tech/warranty" class="text-brand-700 hover:underline">Bảo hành</router-link>
            <router-link to="/tech/wallet" class="text-brand-700 hover:underline">Ví của tôi</router-link>
          </nav>
        </FhCard>

        <!-- Xin quay lại -->
        <FhCard v-if="!receiptOnly" as="section" class="space-y-3" data-testid="cooperation-return">
          <h2 class="text-lg font-semibold text-ink-900">Xin quay lại</h2>
          <div v-if="returnPhase === 'waiting' && returnRequest" class="space-y-1 text-sm text-ink-700" data-testid="cooperation-return-waiting">
            <p>Đã gửi yêu cầu lúc <span class="font-num">{{ vnDateTimeString(returnRequest.createdAt) }}</span>. FixHome đang xem xét.</p>
            <p class="whitespace-pre-line text-ink-600">{{ returnRequest.reason }}</p>
          </div>
          <p
            v-else-if="(returnPhase === 'needsInfo' || returnPhase === 'rejected') && returnRequest"
            class="whitespace-pre-line rounded-xl border px-4 py-3 text-sm"
            :class="returnPhase === 'needsInfo' ? 'border-warning-200 bg-warning-50 text-warning-800' : 'border-ink-200 bg-ink-50 text-ink-700'"
            data-testid="cooperation-return-note"
          >
            {{ returnPhase === 'needsInfo' ? 'FixHome cần bạn bổ sung thông tin' : 'Yêu cầu trước chưa được duyệt' }}{{ returnRequest.publicNote ? `: ${returnRequest.publicNote}` : '.' }}
          </p>

          <div v-if="showReturnForm" class="space-y-2" data-testid="cooperation-return-form">
            <label for="cooperation-return-reason" class="block text-sm font-medium text-ink-800">
              {{ returnPhase === 'needsInfo' ? 'Cập nhật lý do (gửi lại toàn bộ nội dung)' : 'Lý do muốn quay lại (10–2000 ký tự)' }}
            </label>
            <textarea
              id="cooperation-return-reason"
              v-model="returnDraft"
              rows="4"
              maxlength="2100"
              aria-describedby="cooperation-return-count"
              class="w-full rounded-xl border border-ink-300 bg-white px-3 py-2 text-sm focus-visible:outline-brand-600"
              :disabled="returnSending"
              data-testid="cooperation-return-reason"
            />
            <p id="cooperation-return-count" class="text-right font-num text-xs" :class="returnTrimmed.length > 2000 ? 'text-danger-700' : 'text-ink-500'">
              {{ returnTrimmed.length }}/2000
            </p>
            <p v-if="returnError" role="alert" class="text-sm text-danger-700" data-testid="cooperation-return-error">{{ returnError }}</p>
            <div
              v-if="returnUncertain"
              role="alert"
              class="flex flex-col gap-3 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 sm:flex-row sm:items-center sm:justify-between"
              data-testid="cooperation-return-uncertain"
            >
              <span>Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.</span>
              <FhButton variant="secondary" size="sm" class="w-full sm:w-auto" :loading="returnSending" data-testid="cooperation-return-resend" @click="sendReturn">Gửi lại</FhButton>
            </div>
            <FhButton
              v-else
              variant="primary"
              class="w-full sm:w-auto"
              :disabled="!returnValid"
              :loading="returnSending"
              data-testid="cooperation-return-send"
              @click="sendReturn"
            >
              {{ returnSending ? 'Đang gửi…' : 'Gửi yêu cầu quay lại' }}
            </FhButton>
          </div>
          <p v-else-if="returnPhase !== 'waiting'" class="text-sm text-ink-600" data-testid="cooperation-return-closed">
            Hiện chưa gửi được yêu cầu quay lại.
          </p>
        </FhCard>
      </template>

      <!-- Biên nhận trước đây -->
      <FhCard v-if="pastReceipts.length" as="section" class="space-y-3" data-testid="cooperation-past">
        <div class="space-y-0.5">
          <h2 class="text-lg font-semibold text-ink-900">Biên nhận trước đây</h2>
          <p class="text-xs text-ink-500">20 lần dừng gần nhất (kể cả lần hiện tại)</p>
        </div>
        <ul class="divide-y divide-ink-100">
          <li v-for="item in pastReceipts" :key="item.episodeId" class="space-y-2 py-3" data-testid="cooperation-past-item">
            <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0 text-sm">
                <p class="font-num font-semibold text-ink-900">{{ item.receiptNo }}</p>
                <p class="text-xs text-ink-500">
                  Dừng <span class="font-num">{{ vnDateTimeString(item.confirmedAt) }}</span><template v-if="item.endedAt"> · quay lại <span class="font-num">{{ vnDateTimeString(item.endedAt) }}</span></template>
                </p>
              </div>
              <FhButton
                variant="ghost"
                size="sm"
                class="w-full sm:w-auto"
                :aria-expanded="!!openReceipts[item.episodeId]"
                :data-testid="`cooperation-past-toggle-${item.episodeId}`"
                @click="toggleReceipt(item.episodeId)"
              >
                {{ openReceipts[item.episodeId] ? 'Thu gọn' : 'Xem biên nhận' }}
              </FhButton>
            </div>
            <template v-if="openReceipts[item.episodeId]">
              <p v-if="openReceipts[item.episodeId].state === 'loading'" role="status" class="text-sm text-ink-600">Đang tải…</p>
              <p v-else-if="openReceipts[item.episodeId].state === 'missing'" class="text-sm text-ink-700" data-testid="cooperation-past-missing">Không tìm thấy biên nhận</p>
              <div v-else-if="openReceipts[item.episodeId].state === 'error'" role="alert" class="flex flex-wrap items-center gap-3 text-sm text-danger-700" data-testid="cooperation-past-error">
                <span>Chưa tải được biên nhận này.</span>
                <FhButton variant="secondary" size="sm" @click="loadReceipt(item.episodeId)">Thử lại</FhButton>
              </div>
              <dl v-else-if="readyReceipt(item.episodeId)" class="grid gap-1 rounded-xl bg-ink-25 p-3 text-xs text-ink-700 sm:grid-cols-2" data-testid="cooperation-past-detail">
                <div><dt class="inline text-ink-500">Lý do: </dt><dd class="inline">{{ reasonOf(readyReceipt(item.episodeId)!.reasonCode, readyReceipt(item.episodeId)!.reasonText) }}</dd></div>
                <div><dt class="inline text-ink-500">Điều khoản: </dt><dd class="inline font-num">{{ readyReceipt(item.episodeId)!.policyVersion || 'Chưa có dữ liệu' }}</dd></div>
                <div><dt class="inline text-ink-500">Khoản bảo đảm: </dt><dd class="inline">{{ receiptReserveLine(readyReceipt(item.episodeId)!.reserve) }}</dd></div>
                <div><dt class="inline text-ink-500">Việc còn lại lúc dừng: </dt><dd class="inline">{{ obligationsLines(readyReceipt(item.episodeId)!.obligationsAtConfirm).join('. ') }}</dd></div>
              </dl>
            </template>
          </li>
        </ul>
      </FhCard>
    </template>
  </div>
</template>
