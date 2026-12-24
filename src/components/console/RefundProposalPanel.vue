<script setup lang="ts">
// D3 (Backend 56203c5, 4f747c7): two-person wallet refund on a warranty dispute. The case owner proposes (no money
// moves); an Admin approves, which refunds and closes the case, or rejects (PO 24/12/2026). Approve and reject need both
// `canDecide` and the capability the case list returns for this account; withdraw follows its capability only.
// The form reads the invoice figures first (GET …/refund-proposals/context): voucher or not, and what is still refundable.
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhStatusPill from '../FhStatusPill.vue';
import ConsoleLoadError from './ConsoleLoadError.vue';
import { consoleField, consoleLabel, consoleTextarea } from './console-ui';
import { getHttpStatus } from '../../api/client';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import {
  REFUND_LIABLE_PARTIES,
  isLivePendingRefund,
  refundCommandFailure,
  refundProposalsApi,
  type RefundLiableParty,
  type RefundProposal,
  type RefundContext,
  type RefundPanelState,
  type RefundReceipt,
} from '../../api/refund-proposals.api';
import { useSupportCommand } from '../../composables/useSupportCommand';
import { formatCurrencyVND } from '../../utils/formatters';
import { userFacingError } from '../../utils/user-facing-error';
import {
  formatSupportDate,
  liablePartyLabels,
  refundLiablePartyLabel,
  refundProposalPillStatus,
  refundProposalStatusLabels,
} from '../../pages/console/support-cases.utils';

const props = defineProps<{
  supportCase: SupportCaseDetail;
  currentUserId: string | null;
  /** SM owner with refund:propose who may write on this case now; the server decides again. */
  canPropose: boolean;
  /** Admin with refund:approve. A service manager never decides a refund, whatever the list returns. */
  canDecide?: boolean;
  /** A service manager without refund:propose: say who grants it instead of showing nothing. */
  missingProposeGrant?: boolean;
  ownerName?: string | null;
  disabled?: boolean;
  /** Opened from the approver queue (#case-refund): bring the block into view once it is read. */
  focusOnLoad?: boolean;
}>();
const emit = defineEmits<{ state: [state: RefundPanelState]; refresh: [message: string] }>();

const section = useTemplateRef<HTMLElement>('section');
const command = useSupportCommand();
const proposals = ref<RefundProposal[]>([]);
/** The invoice figures for the form; null until read, or when the read failed (the form then stays locked). */
const context = ref<RefundContext | null>(null);
const contextFailed = ref(false);
const loadState = ref<'loading' | 'ok' | 'error' | 'forbidden'>('loading');
const actionError = ref('');
const actionNotice = ref('');
/** The action whose last send got no answer (503, network): its button sends the same command again. */
const retryKey = ref<string | null>(null);
const showForm = ref(false);
const amountText = ref<string | number>('');
const grossText = ref<string | number>('');
const liableParty = ref<RefundLiableParty | ''>('platform');
const reason = ref('');
const showReject = ref(false);
const rejectNote = ref('');
const confirmApprove = ref(false);
let request = 0;
let focused = false;

const eligible = computed(() => props.supportCase.caseType === 'warranty_dispute'
  && !!props.supportCase.serviceOrderId && !!props.supportCase.customerId);
const visible = computed(() => eligible.value && loadState.value !== 'forbidden');
const busy = computed(() => command.busy.value);
const locked = computed(() => !!props.disabled || busy.value || loadState.value !== 'ok');
const live = computed(() => proposals.value.find((row) => isLivePendingRefund(row)) ?? null);
const history = computed(() => proposals.value.filter((row) => row !== live.value));
const executed = computed(() => proposals.value.some((row) => row.status === 'EXECUTED'));
const open = computed(() => props.supportCase.status === 'open' || props.supportCase.status === 'in_review');
const canProposeNow = computed(() => props.canPropose && open.value && loadState.value === 'ok' && !live.value && !executed.value);
/** Voucher-funded invoice, from the context read: then the gross amount is required and the amount may be 0. */
const funded = computed<boolean | null>(() => context.value?.hasVoucher ?? null);
const invoiceTotal = computed(() => context.value?.invoiceGrandTotalVnd
  ?? props.supportCase.invoice?.grandTotal ?? props.supportCase.serviceOrder?.grandTotal ?? null);
const remaining = computed(() => (context.value && !context.value.hasVoucher ? context.value.remainingRefundableVnd : null));
const maxGross = computed(() => (context.value?.hasVoucher ? context.value.grossRefund?.maxGrossRefundVnd ?? null : null));
/** Why the form cannot be sent now, from the context; empty when it can. */
const formBlock = computed(() => {
  if (contextFailed.value) return 'Chưa đọc được hoá đơn của hồ sơ. Bấm Thử lại.';
  if (!context.value) return 'Đang đọc hoá đơn của hồ sơ…';
  if (!context.value.invoiceId) return 'Hồ sơ chưa có hoá đơn nên chưa đề xuất hoàn tiền được.';
  if (!context.value.invoicePaid) return 'Hoá đơn chưa thanh toán nên chưa đề xuất hoàn tiền được.';
  if (!context.value.hasVoucher && remaining.value === 0) return 'Hoá đơn không còn phần nào hoàn được (đã hoàn hoặc đang có đề xuất khác chờ).';
  if (context.value.hasVoucher && maxGross.value === 0) return 'Phần trước voucher của hoá đơn đã hoàn hết.';
  return '';
});

const liveCaps = computed(() => {
  const caps = live.value?.capabilities;
  return {
    canWithdraw: !!caps?.canWithdraw,
    canApprove: !!props.canDecide && !!caps?.canApprove,
    canReject: !!props.canDecide && !!caps?.canReject,
  };
});
const showGrantHint = computed(() => !!props.missingProposeGrant && open.value && !live.value && !executed.value);

function proposerLabel(row: RefundProposal): string {
  if (row.proposedByName) return row.proposedByName;
  if (!row.proposedBy) return 'Chưa rõ';
  if (props.currentUserId && row.proposedBy === props.currentUserId) return 'Bạn';
  if (props.ownerName && row.proposedBy === props.supportCase.assignedManagerId) return props.ownerName;
  return props.canDecide ? 'Quản lý dịch vụ' : 'Quản lý khác';
}
const money = (value: number | null) => (value === null ? '—' : formatCurrencyVND(value));

function emitState() {
  emit('state', { known: loadState.value === 'ok', live: !!live.value, any: proposals.value.length > 0 });
}

/** Who decided a closed proposal, by name when the server sent it. */
function deciderLabel(row: RefundProposal): string {
  if (row.decidedByName) return row.decidedByName;
  if (props.currentUserId && row.decidedBy === props.currentUserId) return 'Bạn';
  return '';
}

async function load(): Promise<void> {
  const id = ++request;
  const current = () => id === request;
  if (!eligible.value) {
    proposals.value = [];
    loadState.value = 'ok';
    emitState();
    return;
  }
  if (loadState.value !== 'ok') loadState.value = 'loading';
  try {
    const [rows, ctx] = await Promise.all([
      refundProposalsApi.listForCase(props.supportCase.id),
      // The figures only feed the summary and the form: a failed read locks the form, the list still shows.
      refundProposalsApi.context(props.supportCase.id).catch(() => null),
    ]);
    if (!current()) return;
    proposals.value = rows;
    context.value = ctx;
    contextFailed.value = ctx === null;
    loadState.value = 'ok';
  } catch (failure) {
    if (!current()) return;
    proposals.value = [];
    context.value = null;
    loadState.value = getHttpStatus(failure) === 403 ? 'forbidden' : 'error';
  }
  emitState();
  if (props.focusOnLoad && !focused && loadState.value === 'ok') {
    focused = true;
    await nextTick();
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    section.value?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    section.value?.focus?.({ preventScroll: true });
  }
}

watch(() => [props.supportCase.id, props.supportCase.workflowVersion, props.supportCase.status] as const,
  (next, prev) => {
    if (!prev || next[0] !== prev[0]) {
      command.reset();
      resetForms();
      actionError.value = '';
      actionNotice.value = '';
      retryKey.value = null;
      loadState.value = 'loading';
      proposals.value = [];
      context.value = null;
      contextFailed.value = false;
    }
    void load();
  }, { immediate: true });

function resetForms() {
  showForm.value = false;
  amountText.value = '';
  grossText.value = '';
  liableParty.value = 'platform';
  reason.value = '';
  showReject.value = false;
  rejectNote.value = '';
  confirmApprove.value = false;
}

function failureText(failure: unknown, kind: ReturnType<typeof refundCommandFailure>): string {
  switch (kind) {
    case 'stale': return 'Hồ sơ hoặc hoá đơn đã đổi sau khi đề xuất. Hãy rút và đề xuất lại.';
    case 'execution_failed': return 'Không hoàn được. Đề xuất đã chuyển sang Thất bại, chưa có tiền nào được chuyển.';
    case 'busy': return 'Hệ thống bận, bấm Gửi lại.';
    case 'retryable': return 'Chưa nhận được phản hồi. Bấm Gửi lại, hệ thống không ghi hai lần.';
    case 'forbidden': return 'Tài khoản của bạn không còn quyền cho thao tác này.';
    case 'command_reused': return 'Nội dung này đã được gửi trước đó. Sửa nội dung rồi gửi lại.';
    case 'invalid': return userFacingError(failure, 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.');
    case 'unavailable': return userFacingError(failure, 'Thao tác này không còn dùng được. Xem lại hồ sơ.');
    default: return 'Hồ sơ vừa thay đổi. Đã tải lại, xem lại trước khi tiếp tục.';
  }
}

/**
 * One refund command. The same content keeps its commandId (useSupportCommand), so "Gửi lại" after a 503 or a lost
 * answer is the same command. After every answer the case and its proposals are read again. `success` reads the receipt,
 * so a refund is announced only when the server says it ran.
 */
async function send(key: string, fingerprint: string, action: (commandId: string) => Promise<RefundReceipt>,
  success: (receipt: RefundReceipt) => string) {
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
  const kind = result.ok ? null : raw ? refundCommandFailure(raw) : 'invalid';
  retryKey.value = kind === 'busy' || kind === 'retryable' ? key : null;
  if (result.ok) {
    resetForms();
    actionNotice.value = success(result.value);
  } else {
    actionError.value = raw ? failureText(raw, kind!) : 'Nội dung chưa hợp lệ. Kiểm tra lại rồi gửi.';
  }
  confirmApprove.value = false;
  await load();
  if (kind === 'execution_failed') {
    const row = proposals.value.find((item) => item.id === key.split(':')[1]);
    actionError.value = `Không hoàn được: ${row?.failureCode ? `mã ${row.failureCode}` : 'hệ thống từ chối lệnh hoàn tiền'}. `
      + 'Đề xuất đã chuyển sang Thất bại, chưa có tiền nào được chuyển.';
  }
  emit('refresh', result.ok ? success(result.value) : '');
}

function propose() {
  if (!canProposeNow.value) return;
  if (formBlock.value) {
    actionError.value = formBlock.value;
    return;
  }
  const version = props.supportCase.workflowVersion;
  const rawAmount = String(amountText.value ?? '').trim();
  const rawGross = funded.value === false ? '' : String(grossText.value ?? '').trim();
  const amount = rawAmount === '' ? NaN : Number(rawAmount);
  const gross = rawGross === '' ? undefined : Number(rawGross);
  const text = reason.value.trim();
  actionError.value = '';
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    actionError.value = 'Chưa đối chiếu được hồ sơ. Tải lại hồ sơ trước khi đề xuất.';
    return;
  }
  if (!Number.isSafeInteger(amount) || amount < 0) {
    actionError.value = 'Nhập số tiền khách nhận là số nguyên không âm.';
    return;
  }
  if (funded.value === true && gross === undefined) {
    actionError.value = 'Hoá đơn có voucher: nhập tổng hoàn (trước voucher).';
    return;
  }
  if (gross !== undefined && (!Number.isSafeInteger(gross) || gross < 1)) {
    actionError.value = 'Tổng hoàn (trước voucher) phải là số nguyên dương.';
    return;
  }
  if (gross !== undefined && maxGross.value !== null && gross > maxGross.value) {
    actionError.value = `Tổng hoàn (trước voucher) không vượt ${formatCurrencyVND(maxGross.value)}.`;
    return;
  }
  if (gross === undefined && amount === 0) {
    actionError.value = 'Nhập số tiền khách nhận lớn hơn 0.';
    return;
  }
  const cap = gross === undefined ? remaining.value ?? invoiceTotal.value : null;
  if (cap !== null && amount > cap) {
    actionError.value = `Số tiền không vượt ${formatCurrencyVND(cap)}.`;
    return;
  }
  if (!liableParty.value) {
    actionError.value = 'Chọn bên chịu.';
    return;
  }
  if (text.length < 10 || text.length > 2000) {
    actionError.value = 'Lý do cần từ 10 đến 2000 ký tự.';
    return;
  }
  const party = liableParty.value;
  const caseId = props.supportCase.id;
  void send('propose', `propose:${caseId}:${version}:${amount}:${gross ?? ''}:${party}:${text}`,
    (commandId) => refundProposalsApi.propose(caseId, {
      commandId, expectedVersion: version, amount, liableParty: party, reason: text,
      ...(gross !== undefined ? { grossRefundVnd: gross } : {}),
    }),
    () => 'Đã gửi đề xuất hoàn tiền. Chưa có tiền nào được chuyển; Admin sẽ duyệt.');
}

function withdraw() {
  const row = live.value;
  if (!row || !liveCaps.value.canWithdraw) return;
  void send(`withdraw:${row.id}`, `withdraw:${row.id}`,
    (commandId) => refundProposalsApi.withdraw(row.caseId, row.id, commandId), () => 'Đã rút đề xuất hoàn tiền.');
}

function approve() {
  const row = live.value;
  if (!row || !liveCaps.value.canApprove) return;
  void send(`approve:${row.id}`, `approve:${row.id}`,
    (commandId) => refundProposalsApi.approve(row.caseId, row.id, commandId),
    (receipt) => (receipt.status === 'EXECUTED'
      ? 'Đã hoàn tiền vào ví khách và đóng hồ sơ.'
      : 'Đã gửi lệnh duyệt. Hệ thống chưa xác nhận đã hoàn tiền; xem trạng thái đề xuất ở trên.'));
}

function reject() {
  const row = live.value;
  if (!row || !liveCaps.value.canReject) return;
  const note = rejectNote.value.trim();
  if (note.length < 10 || note.length > 500) {
    actionError.value = 'Ghi chú từ chối cần từ 10 đến 500 ký tự.';
    return;
  }
  void send(`reject:${row.id}`, `reject:${row.id}:${note}`,
    (commandId) => refundProposalsApi.reject(row.caseId, row.id, commandId, note), () => 'Đã từ chối đề xuất hoàn tiền.');
}

function onApproveClick() {
  if (retryKey.value === `approve:${live.value?.id}`) approve();
  else confirmApprove.value = true;
}

function onConfirmApprove() {
  approve();
}

function onCancelApprove() {
  if (!busy.value) confirmApprove.value = false;
}

defineExpose({ load });

const approveTitle = computed(() => `Hoàn ${money(live.value?.amountVnd ?? null)} vào ví khách và đóng hồ sơ?`);
</script>

<template>
  <section v-if="visible" id="case-refund" ref="section" tabindex="-1"
    class="scroll-mt-24 space-y-4 rounded-2xl border border-ink-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    data-testid="refund-proposal-panel" aria-labelledby="case-refund-title">
    <h2 id="case-refund-title" class="text-base font-semibold text-ink-900">Đề xuất hoàn tiền</h2>

    <p v-if="loadState === 'loading'" class="text-sm text-ink-600" role="status">Đang tải đề xuất hoàn tiền…</p>
    <ConsoleLoadError v-else-if="loadState === 'error'" message="Chưa tải được đề xuất hoàn tiền." @retry="load()" />

    <template v-else>
      <p class="text-sm text-ink-700" data-testid="refund-summary">
        <template v-if="context && context.invoiceGrandTotalVnd !== null">
          Hoá đơn {{ money(context.invoiceGrandTotalVnd) }} · Đã hoàn {{ money(context.refundedBeforeVnd) }} ·
          <template v-if="context.hasVoucher">Còn hoàn được (trước voucher) {{ money(maxGross) }}</template>
          <template v-else>Còn hoàn được {{ money(context.remainingRefundableVnd) }}</template>
          <template v-if="context.pendingProposedVnd"> · Đang chờ duyệt {{ money(context.pendingProposedVnd) }}</template>
        </template>
        <template v-else-if="live && live.invoiceGrandTotalVnd !== null">
          Hoá đơn {{ money(live.invoiceGrandTotalVnd) }} · Đã hoàn {{ money(live.refundedBeforeVnd) }} · Còn hoàn được {{ money(live.remainingRefundableVnd) }}
        </template>
        <template v-else-if="invoiceTotal !== null">Hoá đơn {{ money(invoiceTotal) }}</template>
        <template v-else>Chưa đọc được số tiền hoá đơn.</template>
      </p>

      <div v-if="live" class="space-y-2 rounded-xl bg-ink-50 px-4 py-3 text-sm text-ink-800" data-testid="refund-live" :data-status="live.status">
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <FhStatusPill status="PENDING" :label="refundProposalStatusLabels.PENDING" />
          <span class="font-num font-semibold text-ink-900">{{ money(live.amountVnd) }}</span>
          <span>· Bên chịu: {{ refundLiablePartyLabel(live.liableParty) }}</span>
          <span class="font-num">· hết hạn {{ formatSupportDate(live.expiresAt) }}</span>
        </p>
        <p v-if="live.grossRefundVnd !== null" class="font-num">Tổng hoàn (trước voucher): {{ money(live.grossRefundVnd) }}</p>
        <p class="[overflow-wrap:anywhere]">Lý do: {{ live.reason ?? '—' }}</p>
        <p class="text-ink-600">Đề xuất: {{ proposerLabel(live) }}, {{ formatSupportDate(live.proposedAt) }}</p>
        <p class="text-xs text-ink-600">Đề xuất chưa chuyển tiền; Admin sẽ duyệt.</p>

        <div v-if="liveCaps.canWithdraw || liveCaps.canApprove || liveCaps.canReject" class="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
          <FhButton v-if="liveCaps.canApprove" class="w-full sm:w-auto" :loading="busy && retryKey === `approve:${live.id}`"
            :disabled="locked" data-testid="refund-approve" @click="onApproveClick">
            {{ retryKey === `approve:${live.id}` ? 'Gửi lại' : 'Duyệt và hoàn tiền' }}
          </FhButton>
          <FhButton v-if="liveCaps.canReject" variant="secondary" class="w-full sm:w-auto" :disabled="locked"
            data-testid="refund-reject-open" @click="showReject = !showReject">Từ chối</FhButton>
          <FhButton v-if="liveCaps.canWithdraw" variant="secondary" class="w-full sm:w-auto" :loading="busy"
            :disabled="locked" data-testid="refund-withdraw" @click="withdraw">
            {{ retryKey === `withdraw:${live.id}` ? 'Gửi lại' : 'Rút đề xuất' }}
          </FhButton>
        </div>

        <form v-if="showReject && liveCaps.canReject" class="space-y-2 border-t border-ink-100 pt-3" data-testid="refund-reject-form"
          @submit.prevent="reject">
          <label :class="consoleLabel">Ghi chú từ chối (10–500 ký tự, người đề xuất sẽ đọc)
            <textarea v-model="rejectNote" :class="consoleTextarea" rows="3" maxlength="500" :disabled="locked" data-testid="refund-reject-note" />
          </label>
          <FhButton type="submit" variant="danger" class="w-full sm:w-auto" :loading="busy" :disabled="locked" data-testid="refund-reject">
            {{ retryKey === `reject:${live.id}` ? 'Gửi lại' : 'Gửi từ chối' }}
          </FhButton>
        </form>
      </div>

      <p v-else-if="!proposals.length && !canProposeNow" class="text-sm text-ink-600" data-testid="refund-empty">Chưa có đề xuất hoàn tiền.</p>

      <p v-if="showGrantHint" class="text-sm text-ink-700" data-testid="refund-grant-hint">
        Tài khoản của bạn chưa có quyền đề xuất hoàn tiền. Cần Admin cấp quyền này trước khi đề xuất.
      </p>

      <div v-if="canProposeNow">
        <p v-if="formBlock && !(!context && !contextFailed)" class="mb-2 text-sm text-ink-700" role="status" data-testid="refund-form-block">
          {{ formBlock }}
          <FhButton v-if="contextFailed" size="sm" variant="secondary" class="ml-2" :disabled="busy" data-testid="refund-context-retry" @click="load()">Thử lại</FhButton>
        </p>
        <FhButton v-if="!showForm" class="w-full sm:w-auto" :disabled="locked || !!formBlock" data-testid="refund-propose-open" @click="showForm = true">
          Đề xuất hoàn tiền
        </FhButton>
        <form v-else class="space-y-3" data-testid="refund-propose-form" novalidate @submit.prevent="propose">
          <div class="grid gap-3 sm:grid-cols-2">
            <label :class="consoleLabel">Số tiền khách nhận (₫)
              <input v-model="amountText" type="number" min="0" step="1" inputmode="numeric" :class="consoleField" class="h-10 font-num"
                :disabled="locked" aria-describedby="refund-amount-hint" data-testid="refund-amount">
              <span id="refund-amount-hint" class="text-xs font-normal text-ink-600">
                <template v-if="funded">Hoá đơn có voucher: được phép bằng 0. </template>
                <template v-else-if="remaining !== null">Không vượt {{ money(remaining) }}. </template>Hệ thống kiểm lại phần đã hoàn.
              </span>
            </label>
            <label v-if="funded" :class="consoleLabel">Tổng hoàn (trước voucher, ₫, bắt buộc)
              <input v-model="grossText" type="number" min="1" :max="maxGross ?? undefined" step="1" inputmode="numeric" :class="consoleField" class="h-10 font-num"
                :disabled="locked" required aria-describedby="refund-gross-hint" data-testid="refund-gross">
              <span id="refund-gross-hint" class="text-xs font-normal text-ink-600">
                <template v-if="maxGross !== null">Từ 1 đến {{ money(maxGross) }}.</template><template v-else>Hệ thống kiểm lại giới hạn.</template>
              </span>
            </label>
            <label :class="consoleLabel">Bên chịu
              <select v-model="liableParty" :class="consoleField" class="h-10" :disabled="locked" data-testid="refund-liable">
                <option v-for="party in REFUND_LIABLE_PARTIES" :key="party" :value="party">{{ liablePartyLabels[party] }}</option>
              </select>
            </label>
          </div>
          <label :class="consoleLabel">Lý do (bắt buộc, 10–2000 ký tự)
            <textarea v-model="reason" :class="consoleTextarea" rows="3" maxlength="2000" :disabled="locked" data-testid="refund-reason" />
          </label>
          <div class="flex flex-col gap-2 sm:flex-row">
            <FhButton type="submit" class="w-full sm:w-auto" :loading="busy" :disabled="locked || !!formBlock" data-testid="refund-propose">
              {{ retryKey === 'propose' ? 'Gửi lại' : 'Gửi đề xuất' }}
            </FhButton>
            <FhButton variant="ghost" class="w-full sm:w-auto" :disabled="busy" @click="resetForms">Huỷ</FhButton>
          </div>
        </form>
      </div>

      <div v-if="history.length" class="space-y-2 border-t border-ink-100 pt-3" data-testid="refund-history">
        <h3 class="text-sm font-semibold text-ink-800">Đề xuất trước</h3>
        <ul class="space-y-2">
          <li v-for="row in history" :key="row.id" class="space-y-1 text-sm text-ink-700" :data-status="row.status" data-testid="refund-history-row">
            <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <FhStatusPill :status="refundProposalPillStatus[row.status]" :label="refundProposalStatusLabels[row.status]" />
              <span class="font-num font-medium text-ink-900">{{ money(row.amountVnd) }}</span>
              <span>· {{ proposerLabel(row) }}, {{ formatSupportDate(row.decidedAt ?? row.proposedAt) }}</span>
            </p>
            <p v-if="row.decidedAt && deciderLabel(row)" data-testid="refund-decided-by">Người quyết định: {{ deciderLabel(row) }}</p>
            <p v-if="row.status === 'REJECTED' && row.decisionNote" class="[overflow-wrap:anywhere]">Ghi chú: {{ row.decisionNote }}</p>
            <p v-if="row.status === 'FAILED'" class="font-num">Mã lỗi: {{ row.failureCode ?? 'Chưa rõ' }}</p>
          </li>
        </ul>
      </div>
    </template>

    <p v-if="actionNotice" role="status" class="text-sm text-success-700" data-testid="refund-notice">{{ actionNotice }}</p>
    <p v-if="actionError" role="alert" class="text-sm text-danger-700" data-testid="refund-error">{{ actionError }}</p>

    <FhConfirmDialog
      :open="confirmApprove && !!live"
      :loading="busy"
      :danger="false"
      :title="approveTitle"
      consequence="Lệnh hoàn tiền chạy ngay và hồ sơ được đóng. Không hoàn tác được."
      confirm-text="Duyệt và hoàn tiền"
      cancel-text="Quay lại"
      @confirm="onConfirmApprove"
      @cancel="onCancelApprove"
    />
  </section>
</template>
