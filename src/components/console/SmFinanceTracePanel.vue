<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, ReceiptText } from 'lucide-vue-next';
import FhMoney from '../FhMoney.vue';
import FinanceGuaranteeSection from './FinanceGuaranteeSection.vue';
import { partWarrantyLabel } from '../../utils/part-warranty';
import { smFinanceTraceApi, type FinanceTrace, type FinanceTraceAllocation, type FinanceTraceDue } from '../../api/sm-finance-trace.api';
import { vnDateTimeString } from '../../utils/vn-time';

const props = defineProps<{
  orderId: string;
  accessToken: string | null;
  sessionKey: string;
  canRead: boolean;
  canReadSupport: boolean;
}>();

const open = ref(false);
const loading = ref(false);
const loadError = ref(false);
const trace = ref<FinanceTrace | null>(null);
let generation = 0;
let activeController: AbortController | null = null;

const statusLabels: Record<string, string> = {
  unpaid: 'Chưa thanh toán', paid: 'Đã thanh toán', refunded: 'Đã hoàn tiền',
  pending: 'Đang chờ', pending_confirmation: 'Chờ xác nhận', verified: 'Đã xác nhận',
  failed: 'Thất bại', cancelled: 'Đã hủy', disputed: 'Đang đối soát', confirmed: 'Đã xác nhận',
  received: 'Đã nhận tiền mặt', resolved: 'Đã xử lý', settled: 'Đã tất toán',
  open: 'Đang mở', partially_paid: 'Đã thanh toán một phần', overdue: 'Quá hạn',
};
const providerLabels: Record<string, string> = { vnpay: 'VNPay', wallet: 'Ví', cash: 'Tiền mặt', demo: 'Mô phỏng', payos: 'PayOS', momo: 'MoMo' };
const railLabels: Record<string, string> = { WALLET: 'Ví', VNPAY: 'VNPay', CASH: 'Tiền mặt', ZERO: 'Không thu thêm', vnpay: 'VNPay', wallet: 'Ví', cash: 'Tiền mặt' };
const attemptPurposeLabels: Record<string, string> = { invoice: 'Thanh toán hóa đơn', commission_due: 'Công nợ hoa hồng', wallet_top_up: 'Nạp ví' };
const itemTypeLabels: Record<string, string> = { labor: 'Tiền công', parts: 'Linh kiện', parts_equipment: 'Linh kiện và thiết bị' };
const partSourceLabels: Record<string, string> = { fixhome: 'FixHome cung cấp', technician: 'Kỹ thuật viên mua', technician_bought: 'Kỹ thuật viên mua', customer: 'Khách hàng cung cấp', customer_supplied: 'Khách hàng cung cấp' };
const warrantyOptionLabels: Record<string, string> = { no_warranty: 'Không có bảo hành', included: 'Đã gồm bảo hành', paid_warranty: 'Bảo hành có phí' };
const liablePartyLabels: Record<string, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên', platform: 'Nền tảng', shared: 'Các bên cùng chịu' };
const dueTypeLabels: Record<string, string> = { ONLINE_EARNING: 'Thu nhập trực tuyến', PLATFORM_FEE: 'Phí nền tảng', ADJUSTMENT: 'Điều chỉnh' };
const voucherKindLabels: Record<string, string> = {
  PROVIDER_PENDING: 'Chờ nhà cung cấp', PROVIDER_PAID: 'Nhà cung cấp đã thanh toán', PROVIDER_FAILED: 'Nhà cung cấp báo lỗi',
  QUARANTINED: 'Đang cách ly đối soát', SUBSIDY_COMMITTED: 'Đã ghi nhận trợ giá', CASH_TECH_CREDIT: 'Ghi có tiền mặt cho kỹ thuật viên',
  CUSTOMER_REFUND: 'Hoàn tiền khách hàng', SUBSIDY_REVERSAL: 'Đảo trợ giá', QUOTA_RESTORED: 'Đã hoàn lại lượt voucher',
};
const resolutionLabels: Record<string, string> = { refund_to_wallet: 'Hoàn vào ví', refund_recorded: 'Đã ghi nhận hoàn tiền' };
const baseLabels: Record<string, string> = { LABOR: 'Tiền công', LABOR_AND_FIXHOME_PARTS: 'Tiền công và linh kiện FixHome' };
const shippingPolicyLabels: Record<string, string> = { LEGACY_100_0: 'Chính sách cũ', W3_70_30_V1: 'Chính sách 70/30' };

function label(map: Record<string, string>, value: string | null | undefined, fallback = 'Chưa xác định') {
  return value ? map[value] ?? fallback : 'Chưa có dữ liệu';
}
const warrantyKindLabels: Record<string, string> = {
  handover_advance: 'Tạm ứng công thợ cũ khi giao thợ khác', handover_refund: 'Hoàn tạm ứng cho thợ cũ', replacement_payout: 'Trả thợ mới (công và linh kiện)',
  replacement_visit: 'Phí đi lại thợ mới', unfixed_charge: 'Trừ thợ gốc do không khắc phục được', parts_charge: 'Trừ ví thợ gốc phần linh kiện (theo tiền thợ nhận)',
};
const directionLabels: Record<string, string> = { credit: 'Cộng ví', debit: 'Trừ ví' };
/** The technician's share of the invoice: grand total less commission, the warranty-operations fee, FixHome parts and shipping (same formula as the backend snapshot). */
function netPayout(inv: NonNullable<FinanceTrace['invoice']>): number | null {
  if (inv.grandTotal == null || inv.commissionAmount == null || inv.partsWarrantyOpsFee == null) return null;
  return inv.grandTotal - inv.commissionAmount - inv.partsWarrantyOpsFee - (inv.fixHomePartsTotal ?? 0) - (inv.shippingFee ?? 0);
}
function rateLabel(value: number | null) {
  return value === null ? 'Chưa có dữ liệu' : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value * 100)}%`;
}
function formatDate(value: string | null | undefined) {
  return value ? vnDateTimeString(value) : 'Chưa có dữ liệu';
}
function allocationRows(value: FinanceTraceAllocation): Array<{ label: string; amount: number | null | undefined }> {
  return [
    { label: 'Phần phân bổ của đơn', amount: value.amount },
    { label: 'Tổng gốc phân bổ', amount: value.originalGrossVnd },
    { label: 'Cơ sở đủ điều kiện', amount: value.eligibleBaseVnd },
    { label: 'Trợ giá phân bổ', amount: value.subsidyVnd },
    { label: 'Khách cần trả theo phân bổ', amount: value.customerDueVnd },
  ].filter((row) => row.amount !== undefined);
}
/** Money of the guarantee has its own section; the empty lists below point to it instead of reading as "nothing moved". */
const guaranteeReturned = () => !!trace.value?.guarantee?.ledger.some((entry) => entry.kind === 'RELEASE');
const guaranteeCredited = () => !!trace.value?.guarantee?.ledger.some((entry) => entry.kind === 'COMPENSATION' || (entry.kind === 'APPLY' && entry.side === 'TECHNICIAN'));
function dueRows(rows: FinanceTraceDue[]) {
  return rows;
}
function invalidate() {
  generation += 1;
  activeController?.abort();
  activeController = null;
  trace.value = null;
  loading.value = false;
  loadError.value = false;
}
function isCurrent(requestGeneration: number, requestedOrderId: string, sessionKey: string, supportScope: boolean) {
  return open.value && props.canRead && !!props.accessToken
    && requestGeneration === generation && requestedOrderId === props.orderId
    && sessionKey === props.sessionKey && supportScope === props.canReadSupport;
}
async function load() {
  if (!open.value || !props.canRead || !props.accessToken || !props.orderId) return;
  const requestGeneration = ++generation;
  const requestedOrderId = props.orderId;
  const requestedSessionKey = props.sessionKey;
  const requestedSupportScope = props.canReadSupport;
  activeController?.abort();
  trace.value = null;
  loadError.value = false;
  loading.value = true;
  const controller = new AbortController();
  activeController = controller;
  try {
    const result = await smFinanceTraceApi.get(requestedOrderId, { accessToken: props.accessToken, signal: controller.signal }, requestedSupportScope);
    if (isCurrent(requestGeneration, requestedOrderId, requestedSessionKey, requestedSupportScope)) trace.value = result;
  } catch {
    if (isCurrent(requestGeneration, requestedOrderId, requestedSessionKey, requestedSupportScope)) loadError.value = true;
  } finally {
    if (activeController === controller) activeController = null;
    if (isCurrent(requestGeneration, requestedOrderId, requestedSessionKey, requestedSupportScope)) loading.value = false;
  }
}
function toggle() {
  if (!props.canRead) return;
  open.value = !open.value;
  if (open.value) void load();
  else invalidate();
}
watch(() => [props.orderId, props.sessionKey, props.canRead, props.canReadSupport, props.accessToken] as const, () => {
  open.value = false;
  invalidate();
});
onUnmounted(invalidate);
</script>

<template>
  <section class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs sm:p-6" data-testid="sm-finance-trace-panel">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2 text-ink-900">
        <ReceiptText :size="18" class="shrink-0 text-brand-600" aria-hidden="true" />
        <h3 class="font-bold text-base">Đối chiếu tài chính</h3>
      </div>
      <button type="button" class="inline-flex min-h-11 items-center gap-2 rounded-lg border border-ink-200 px-3 text-sm font-semibold text-ink-800 hover:bg-ink-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60" :disabled="!canRead" :aria-expanded="open" @click="toggle">
        {{ canRead ? (open ? 'Thu gọn' : 'Mở đối chiếu') : 'Không có quyền xem' }}
        <ChevronUp v-if="open" :size="16" aria-hidden="true" /><ChevronDown v-else :size="16" aria-hidden="true" />
      </button>
    </div>
    <p v-if="!canRead" class="mt-4 rounded-xl bg-ink-25 px-4 py-3 text-sm text-ink-600" role="status">Cần quyền xem đơn và hóa đơn để mở đối chiếu tài chính.</p>
    <div v-else-if="open" class="mt-4 space-y-5 border-t border-ink-100 pt-4">
      <p v-if="loading" class="text-sm text-ink-500" role="status" aria-live="polite">Đang tải đối chiếu…</p>
      <div v-else-if="loadError" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-ink-25 px-4 py-3" role="alert">
        <p class="text-sm text-ink-700">Chưa tải được dữ liệu đối chiếu tài chính.</p>
        <button type="button" class="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="void load()">Tải lại</button>
      </div>
      <template v-else-if="trace">
        <p class="text-xs text-ink-600">Chỉ hiển thị số liệu đã chốt và lưu lại. Mỗi khoản nằm riêng theo nguồn; không cộng các dòng đối chiếu.</p>

        <FinanceGuaranteeSection v-if="trace.guarantee" :guarantee="trace.guarantee" :can-read-support="canReadSupport" />
        <p v-else-if="trace.guarantee === null" class="text-sm text-ink-600" data-testid="finance-guarantee-none">Đơn này không có khoản đảm bảo.</p>
        <div v-else class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-ink-25 px-4 py-3" role="status" data-testid="finance-guarantee-unread">
          <p class="text-sm text-ink-700">Chưa đọc được khoản đảm bảo.</p>
          <button type="button" class="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="void load()">Tải lại</button>
        </div>

        <section class="space-y-3" aria-labelledby="finance-invoice-title">
          <h4 id="finance-invoice-title" class="font-semibold text-ink-900">Hóa đơn đã chốt</h4>
          <p v-if="!trace.invoice" class="rounded-xl border border-dashed border-ink-200 px-4 py-4 text-sm text-ink-600">Đơn này chưa có hóa đơn được ghi nhận.</p>
          <template v-else>
            <dl class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div v-for="entry in [
                { label: 'Trạng thái hóa đơn', value: label(statusLabels, trace.invoice.paymentStatus) },
                { label: 'Ngày phát hành', value: formatDate(trace.invoice.issuedAt) },
                { label: 'Ngày thanh toán', value: formatDate(trace.invoice.paidAt) },
                { label: 'Tiền công lúc chốt', amount: trace.invoice.laborTotal },
                { label: 'Linh kiện lúc chốt', amount: trace.invoice.partsTotal },
                { label: 'Linh kiện FixHome lúc chốt', amount: trace.invoice.fixHomePartsTotal },
                { label: 'Linh kiện kỹ thuật viên lúc chốt', amount: trace.invoice.technicianPartsTotal },
                { label: 'Phí vận hành bảo hành lúc chốt', amount: trace.invoice.technicianPartWarrantyFeeTotal },
                { label: 'Phí giao hàng lúc chốt', amount: trace.invoice.shippingFee },
                { label: 'Phần giao hàng của khách', amount: trace.invoice.customerShippingShare },
                { label: 'Phần giao hàng của kỹ thuật viên', amount: trace.invoice.technicianShippingShare },
                { label: 'Tổng hóa đơn lúc chốt', amount: trace.invoice.grandTotal },
                { label: 'Giảm voucher trên hóa đơn', amount: trace.invoice.voucherDiscount },
                { label: 'Số tiền khách cần trả theo hóa đơn', amount: trace.invoice.amountDue },
                { label: 'Cơ sở tính hoa hồng lúc chốt', value: label(baseLabels, trace.invoice.commissionBase) },
                { label: 'Tỷ lệ hoa hồng lúc chốt', value: rateLabel(trace.invoice.commissionRateSnapshot) },
                { label: 'Hoa hồng lúc chốt', amount: trace.invoice.commissionAmount },
                { label: 'Phí vận hành bảo hành (trừ vào tiền thợ nhận, không cộng vào tổng)', amount: trace.invoice.partsWarrantyOpsFee },
                { label: 'Tỷ lệ phí vận hành bảo hành lúc chốt', value: rateLabel(trace.invoice.partsWarrantyOpsRateSnapshot) },
                { label: 'Tiền thợ thực nhận = tổng − hoa hồng − phí vận hành − linh kiện FixHome − giao hàng', amount: netPayout(trace.invoice) },
                { label: 'Chính sách giao hàng', value: label(shippingPolicyLabels, trace.invoice.shippingPolicyVersion) },
              ]" :key="entry.label" class="rounded-xl border border-ink-100 bg-ink-25/60 p-3">
                <dt class="text-xs text-ink-600">{{ entry.label }}</dt>
                <dd class="mt-1 text-sm font-semibold text-ink-900"><FhMoney v-if="'amount' in entry && entry.amount !== null" :amount="entry.amount" /><span v-else>{{ 'value' in entry ? entry.value : 'Chưa có dữ liệu' }}</span></dd>
              </div>
            </dl>
            <div class="space-y-2" data-testid="finance-parts">
              <h5 class="text-sm font-semibold text-ink-800">Linh kiện thợ khai</h5>
              <p v-if="!trace.parts.length" class="text-sm text-ink-500">Đơn không có linh kiện khai báo.</p>
              <ul v-else class="divide-y divide-ink-100 rounded-xl border border-ink-100">
                <li v-for="part in trace.parts" :key="part.id" class="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><span>{{ part.name }} · {{ part.warrantyClaimId ? 'Thay trong bảo hành, không tính tiền' : part.billed ? 'Đã tính vào tổng hóa đơn' : 'Không tính tiền (khai trước 21/12/2026)' }}<span class="text-ink-600"> · {{ partWarrantyLabel({ source: 'technician_bought', warrantyDays: part.warrantyDays }) }}</span></span><span class="font-num"><FhMoney v-if="part.referencePriceVnd !== null" :amount="part.referencePriceVnd" /></span></li>
              </ul>
            </div>
            <div class="space-y-2">
              <h5 class="text-sm font-semibold text-ink-800">Dòng hóa đơn đã lưu</h5>
              <p v-if="!trace.invoice.items.length" class="text-sm text-ink-500">Hóa đơn không có dòng chi tiết.</p>
              <ul v-else class="divide-y divide-ink-100 rounded-xl border border-ink-100">
                <li v-for="item in trace.invoice.items" :key="item.id" class="flex flex-wrap items-start justify-between gap-3 p-3">
                  <div class="min-w-0">
                    <p class="text-sm font-medium text-ink-900">{{ label(itemTypeLabels, item.type) }}</p>
                    <p class="mt-1 text-xs text-ink-600">Số lượng: {{ item.quantity ?? 'Chưa có dữ liệu' }}<span v-if="item.partSource"> · {{ label(partSourceLabels, item.partSource) }}</span></p>
                    <p v-if="item.partWarrantyOption" class="text-xs text-ink-600">Tùy chọn bảo hành: {{ label(warrantyOptionLabels, item.partWarrantyOption) }}</p>
                    <p v-if="item.warrantyDaysSnapshot !== null" class="text-xs text-ink-600">Bảo hành: {{ item.warrantyDaysSnapshot }} ngày</p>
                  </div>
                  <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-right text-xs">
                    <dt class="text-ink-600">Đơn giá</dt><dd class="font-num font-medium text-ink-900"><FhMoney v-if="item.unitPrice !== null" :amount="item.unitPrice" /><span v-else>Chưa có dữ liệu</span></dd>
                    <dt class="text-ink-600">Thành tiền dòng</dt><dd class="font-num font-medium text-ink-900"><FhMoney v-if="item.lineTotal !== null" :amount="item.lineTotal" /><span v-else>Chưa có dữ liệu</span></dd>
                  </dl>
                </li>
              </ul>
            </div>
          </template>
        </section>

        <section class="space-y-3" aria-labelledby="finance-attempts-title">
          <h4 id="finance-attempts-title" class="font-semibold text-ink-900">Lần thanh toán</h4>
          <p v-if="!trace.paymentAttempts.length" class="text-sm text-ink-500">Chưa có lần thanh toán được ghi nhận.</p>
          <ul v-else class="grid gap-3 md:grid-cols-2">
            <li v-for="attempt in trace.paymentAttempts" :key="attempt.id" class="rounded-xl border border-ink-100 p-3 text-sm">
              <div class="flex flex-wrap justify-between gap-2"><span class="font-medium text-ink-900">{{ label(attemptPurposeLabels, attempt.purpose) }}</span><span class="text-ink-700">{{ label(statusLabels, attempt.status) }}</span></div>
              <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt class="text-ink-600">Số tiền lượt</dt><dd class="text-right font-num font-medium"><FhMoney v-if="attempt.amount !== null" :amount="attempt.amount" /><span v-else>Chưa có dữ liệu</span></dd>
                <dt class="text-ink-600">Kênh</dt><dd class="text-right">{{ label(providerLabels, attempt.provider) }}<span v-if="attempt.mode"> · {{ attempt.mode === 'LIVE' ? 'Thật' : 'Mô phỏng' }}</span></dd>
                <dt class="text-ink-600">Yêu cầu lúc</dt><dd class="text-right">{{ formatDate(attempt.requestedAt) }}</dd>
                <dt class="text-ink-600">Xác nhận lúc</dt><dd class="text-right">{{ formatDate(attempt.verifiedAt) }}</dd>
                <dt class="text-ink-600">Hết hạn lúc</dt><dd class="text-right">{{ formatDate(attempt.expiresAt) }}</dd>
              </dl>
            </li>
          </ul>
        </section>

        <section class="space-y-3" aria-labelledby="finance-cash-title">
          <h4 id="finance-cash-title" class="font-semibold text-ink-900">Tiền mặt</h4>
          <div v-if="trace.cashSettlement" class="rounded-xl border border-ink-100 p-3">
            <p class="text-sm font-medium text-ink-900">Đối soát tiền mặt · {{ label(statusLabels, trace.cashSettlement.status) }}</p>
            <dl class="mt-2 grid gap-2 sm:grid-cols-2 text-xs">
              <div><dt class="text-ink-600">Kỹ thuật viên khai báo</dt><dd class="mt-1 font-num"><FhMoney v-if="trace.cashSettlement.declaredAmount !== null" :amount="trace.cashSettlement.declaredAmount" /><span v-else>Chưa có dữ liệu</span> · {{ formatDate(trace.cashSettlement.declaredAt) }}</dd></div>
              <div><dt class="text-ink-600">Đã xác nhận</dt><dd class="mt-1 font-num"><FhMoney v-if="trace.cashSettlement.confirmedAmount !== null" :amount="trace.cashSettlement.confirmedAmount" /><span v-else>Chưa có dữ liệu</span> · {{ formatDate(trace.cashSettlement.confirmedAt) }}</dd></div>
            </dl>
            <p class="mt-2 text-xs text-ink-600">Được xử lý lúc {{ formatDate(trace.cashSettlement.resolvedAt) }}</p>
          </div>
          <p v-else class="text-sm text-ink-500">Chưa có đối soát tiền mặt được ghi nhận.</p>
          <ul v-if="trace.cashIntents.length" class="space-y-2">
            <li v-for="intent in trace.cashIntents" :key="intent.id" class="rounded-xl border border-ink-100 p-3">
              <p class="text-sm font-medium text-ink-900">{{ intent.scopeKind === 'VISIT_GROUP' ? 'Ý định tiền mặt của nhóm' : 'Ý định tiền mặt của đơn' }} · {{ label(statusLabels, intent.status) }}</p>
              <dl class="mt-2 grid gap-2 sm:grid-cols-2 text-xs">
                <div><dt class="text-ink-600">{{ intent.scopeKind === 'VISIT_GROUP' ? 'Giá trị gốc phân bổ cho đơn' : 'Giá trị gốc đã lưu' }}</dt><dd class="mt-1 font-num"><FhMoney v-if="intent.grossVnd !== null" :amount="intent.grossVnd" /><span v-else>Chưa có dữ liệu</span></dd></div>
                <div><dt class="text-ink-600">{{ intent.scopeKind === 'VISIT_GROUP' ? 'Phần khách cần trả cho đơn' : 'Khách cần trả lúc chốt' }}</dt><dd class="mt-1 font-num"><FhMoney v-if="intent.customerDueVnd !== null" :amount="intent.customerDueVnd" /><span v-else>Chưa có dữ liệu</span></dd></div>
                <div v-if="intent.receivedAmountVnd !== undefined"><dt class="text-ink-600">Đã nhận cho đơn</dt><dd class="mt-1 font-num"><FhMoney v-if="intent.receivedAmountVnd !== null" :amount="intent.receivedAmountVnd" /><span v-else>Chưa có dữ liệu</span></dd></div>
                <div v-if="intent.groupReceivedAmountVnd !== undefined"><dt class="text-ink-600">Đã nhận cho toàn nhóm</dt><dd class="mt-1 font-num"><FhMoney v-if="intent.groupReceivedAmountVnd !== null" :amount="intent.groupReceivedAmountVnd" /><span v-else>Chưa có dữ liệu</span></dd></div>
                <div><dt class="text-ink-600">Nhận lúc</dt><dd class="mt-1">{{ formatDate(intent.receivedAt) }}</dd></div>
              </dl>
            </li>
          </ul>
          <p v-else class="text-sm text-ink-500">Chưa có ý định thu tiền mặt được ghi nhận.</p>
        </section>

        <section v-if="trace.scope === 'VISIT_GROUP'" class="space-y-3" aria-labelledby="finance-group-title">
          <h4 id="finance-group-title" class="font-semibold text-ink-900">Thanh toán nhóm</h4>
          <p v-if="!trace.visitGroupPayment?.payments.length" class="text-sm text-ink-500">Chưa có lượt thanh toán nhóm được phân bổ cho hóa đơn này.</p>
          <ul v-else class="space-y-3">
            <li v-for="payment in trace.visitGroupPayment.payments" :key="payment.id" class="rounded-xl border border-ink-100 p-3">
              <div class="flex flex-wrap justify-between gap-2 text-sm"><span class="font-medium">{{ label(railLabels, payment.rail) }} · {{ label(statusLabels, payment.status) }}</span><span class="font-num font-semibold"><FhMoney v-if="payment.amount !== null" :amount="payment.amount" /><span v-else>Chưa có dữ liệu</span></span></div>
              <p class="mt-1 text-xs text-ink-600">Số tiền lượt này của toàn nhóm</p>
              <dl class="mt-3 grid gap-2 sm:grid-cols-2"> <div v-for="row in allocationRows(payment.selectedAllocation)" :key="row.label" class="rounded-lg bg-ink-25 p-2 text-xs"><dt class="text-ink-600">{{ row.label }}</dt><dd class="mt-1 font-num font-medium"><FhMoney v-if="row.amount !== null && row.amount !== undefined" :amount="row.amount" /><span v-else>Chưa có dữ liệu</span></dd></div></dl>
              <p class="mt-2 text-xs text-ink-600">Yêu cầu lúc {{ formatDate(payment.requestedAt) }} · Xác nhận lúc {{ formatDate(payment.verifiedAt) }}</p>
            </li>
          </ul>
        </section>

        <section class="space-y-3" aria-labelledby="finance-dues-title">
          <h4 id="finance-dues-title" class="font-semibold text-ink-900">Công nợ đã ghi nhận</h4>
          <template v-for="[title, rows] in [['Công nợ hoa hồng', dueRows(trace.dues.commissionDues)], ['Công nợ nền tảng', dueRows(trace.dues.platformDues)]] as const" :key="title">
            <h5 class="text-sm font-medium text-ink-800">{{ title }}</h5>
            <p v-if="!rows.length" class="text-xs text-ink-500">Chưa có bản ghi.</p>
            <ul v-else class="grid gap-2 md:grid-cols-2">
              <li v-for="due in rows" :key="due.id" class="rounded-xl border border-ink-100 p-3 text-xs">
                <p class="font-medium text-ink-900">{{ label(statusLabels, due.status) }}</p>
                <dl class="mt-2 grid grid-cols-2 gap-2"><dt class="text-ink-600">Tiền công lúc chốt</dt><dd class="text-right font-num"><FhMoney v-if="due.laborTotalSnapshot !== null" :amount="due.laborTotalSnapshot" /><span v-else>Chưa có dữ liệu</span></dd><dt v-if="due.fixHomePartsTotalSnapshot !== undefined" class="text-ink-600">Linh kiện FixHome lúc chốt</dt><dd v-if="due.fixHomePartsTotalSnapshot !== undefined" class="text-right font-num"><FhMoney v-if="due.fixHomePartsTotalSnapshot !== null" :amount="due.fixHomePartsTotalSnapshot" /><span v-else>Chưa có dữ liệu</span></dd><dt class="text-ink-600">Tỷ lệ lúc chốt</dt><dd class="text-right">{{ rateLabel(due.commissionRateSnapshot) }}</dd><dt v-if="due.commissionAmountSnapshot !== undefined" class="text-ink-600">Hoa hồng lúc chốt</dt><dd v-if="due.commissionAmountSnapshot !== undefined" class="text-right font-num"><FhMoney v-if="due.commissionAmountSnapshot !== null" :amount="due.commissionAmountSnapshot" /><span v-else>Chưa có dữ liệu</span></dd><dt class="text-ink-600">Khoản đã ghi</dt><dd class="text-right font-num"><FhMoney v-if="due.dueAmount !== null" :amount="due.dueAmount" /><span v-else>Chưa có dữ liệu</span></dd></dl>
                <p class="mt-2 text-ink-600">{{ due.settledAt !== undefined ? `Tất toán ${formatDate(due.settledAt)}` : `Đã trả ${formatDate(due.paidAt)} · Đến hạn ${formatDate(due.dueDate)}` }}</p>
              </li>
            </ul>
          </template>
        </section>

        <section class="space-y-3" aria-labelledby="finance-wallet-title">
          <h4 id="finance-wallet-title" class="font-semibold text-ink-900">Giao dịch ví đã lưu</h4>
          <p v-if="!trace.technicianWalletTransactions.length" class="text-sm text-ink-500">Chưa có giao dịch ví thuộc nguồn đơn này.<template v-if="guaranteeCredited()"> Khoản cộng từ đảm bảo xem ở mục Khoản đảm bảo.</template></p>
          <ul v-else class="space-y-2">
            <li v-for="entry in trace.technicianWalletTransactions" :key="entry.id" class="flex flex-wrap justify-between gap-2 rounded-xl border border-ink-100 p-3 text-sm"><span>{{ label(dueTypeLabels, entry.type) }}<span v-if="entry.direction"> · {{ directionLabels[entry.direction] }}</span><span v-if="entry.source === 'voucher_funding'"> · Từ sổ voucher</span></span><span class="font-num"><FhMoney v-if="entry.amount !== null" :amount="entry.amount" /><span v-else>Chưa có dữ liệu</span> · {{ formatDate(entry.createdAt) }}</span></li>
          </ul>
        </section>

        <section v-if="trace.warranty.claims.length" class="space-y-3" aria-labelledby="finance-warranty-title" data-testid="finance-warranty">
          <h4 id="finance-warranty-title" class="font-semibold text-ink-900">Bảo hành</h4>
          <article v-for="claim in trace.warranty.claims" :key="claim.id" class="space-y-2 rounded-xl border border-ink-100 p-3 text-sm">
            <p class="font-medium text-ink-900">Yêu cầu {{ claim.id.slice(0, 8) }} · {{ claim.status ?? 'Chưa có dữ liệu' }} · Giao thợ khác {{ claim.handoverCount ?? 0 }} lần</p>
            <p v-if="claim.refundAmount !== null" class="text-xs text-ink-600">Đã hoàn cho khách: <FhMoney :amount="claim.refundAmount" /></p>
            <ul v-if="claim.handovers.length" class="space-y-1 text-xs">
              <li v-for="h in claim.handovers" :key="h.sequence ?? 0">Lần giao {{ h.sequence }}: tạm ứng <FhMoney v-if="h.advanceAmount !== null" :amount="h.advanceAmount" />{{ h.refundedAt ? ' (đã hoàn)' : h.charged ? '' : ' (không thu)' }}<span v-if="h.platformCoveredAmount"> · FixHome chịu <FhMoney :amount="h.platformCoveredAmount" /></span></li>
            </ul>
            <ul class="space-y-1">
              <li v-for="t in claim.walletTransactions" :key="t.id" class="flex flex-wrap justify-between gap-2 text-xs"><span>{{ label(warrantyKindLabels, t.kind) }}<span v-if="t.direction"> · {{ directionLabels[t.direction] }}</span></span><span class="font-num"><FhMoney v-if="t.amount !== null" :amount="t.amount" /> · {{ formatDate(t.createdAt) }}</span></li>
            </ul>
          </article>
        </section>

        <section class="space-y-3" aria-labelledby="finance-refunds-title">
          <h4 id="finance-refunds-title" class="font-semibold text-ink-900">Hoàn tiền đã ghi nhận</h4>
          <p class="text-xs text-ink-600">Không có tổng hoàn tiền xác định từ các nguồn này; chỉ xem từng bản ghi riêng.</p>
          <p v-if="!trace.refunds.customerWalletTransactions.length" class="text-sm text-ink-500">Chưa có giao dịch hoàn tiền vào ví khách hàng được ghi nhận.<template v-if="guaranteeReturned()"> Khoản đảm bảo trả về ví xem ở mục Khoản đảm bảo.</template></p>
          <ul v-else class="space-y-2">
            <li v-for="refund in trace.refunds.customerWalletTransactions" :key="refund.id" class="flex justify-between gap-2 rounded-xl border border-ink-100 p-3 text-sm"><span>Hoàn vào ví khách hàng<span v-if="refund.warrantyClaimId"> · Bảo hành không khắc phục được</span> · {{ formatDate(refund.createdAt) }}</span><span class="font-num"><FhMoney v-if="refund.amount !== null" :amount="refund.amount" /><span v-else>Chưa có dữ liệu</span></span></li>
          </ul>
          <div v-if="canReadSupport" class="rounded-xl border border-ink-100 p-3">
            <h5 class="text-sm font-medium text-ink-900">Chứng từ hỗ trợ</h5>
            <p v-if="!trace.refunds.supportCasesAvailable" class="mt-2 text-xs text-ink-600">Nguồn hồ sơ hỗ trợ hiện không khả dụng.</p>
            <p v-else-if="!trace.refunds.supportCases.length" class="mt-2 text-xs text-ink-600">Không có hồ sơ hỗ trợ hoàn tiền được ghi nhận.</p>
            <ul v-else class="mt-2 space-y-2">
              <li v-for="item in trace.refunds.supportCases" :key="item.id" class="rounded-lg bg-ink-25 p-2 text-xs"><p class="font-medium text-ink-800">{{ label(resolutionLabels, item.resolutionCode) }} · {{ label(statusLabels, item.status) }}</p><dl class="mt-1 grid grid-cols-2 gap-2"><dt class="text-ink-600">Số tiền đã ghi</dt><dd class="text-right font-num"><FhMoney v-if="item.amount !== null" :amount="item.amount" /><span v-else>Chưa có dữ liệu</span></dd><dt class="text-ink-600">Giá trị voucher gốc hoàn</dt><dd class="text-right font-num"><FhMoney v-if="item.voucherGrossRefundVnd !== null" :amount="item.voucherGrossRefundVnd" /><span v-else>Chưa có dữ liệu</span></dd><dt class="text-ink-600">Bên chịu trách nhiệm</dt><dd class="text-right">{{ label(liablePartyLabels, item.liableParty) }}</dd></dl><p class="mt-1 text-ink-600">Đã xử lý lúc {{ formatDate(item.resolvedAt) }}</p></li>
            </ul>
          </div>
        </section>

        <section class="space-y-3" aria-labelledby="finance-voucher-title">
          <h4 id="finance-voucher-title" class="font-semibold text-ink-900">Dữ liệu voucher đã ghi</h4>
          <p v-if="!trace.dataAvailability.voucherLedgerAvailable || !trace.voucherFunding.available" class="rounded-xl border border-ink-200 bg-ink-25 px-3 py-2 text-sm text-ink-700">Sổ voucher chưa khả dụng; chưa thể kết luận có hay không có giao dịch.</p>
          <template v-else>
            <p v-if="!trace.voucherFunding.link && !trace.voucherFunding.entries.length" class="text-sm text-ink-500">Không có liên kết hoặc bút toán voucher đã ghi cho hóa đơn này.</p>
            <dl v-if="trace.voucherFunding.link" class="grid gap-2 rounded-xl border border-ink-100 p-3 sm:grid-cols-2 text-xs">
              <div><dt class="text-ink-600">Phạm vi</dt><dd class="mt-1">{{ trace.voucherFunding.link.scopeKind === 'VISIT_GROUP' ? 'Lượt nhiều đơn' : 'Đơn này' }}</dd></div>
              <div><dt class="text-ink-600">Kênh thanh toán</dt><dd class="mt-1">{{ label(railLabels, trace.voucherFunding.link.rail) }}</dd></div>
              <div v-for="row in allocationRows(trace.voucherFunding.link)" :key="row.label"><dt class="text-ink-600">{{ row.label }}</dt><dd class="mt-1 font-num"><FhMoney v-if="row.amount !== null && row.amount !== undefined" :amount="row.amount" /><span v-else>Chưa có dữ liệu</span></dd></div>
            </dl>
            <ul v-if="trace.voucherFunding.entries.length" class="space-y-2">
              <li v-for="entry in trace.voucherFunding.entries" :key="entry.id" class="flex flex-wrap justify-between gap-2 rounded-xl border border-ink-100 p-3 text-sm"><span>{{ label(voucherKindLabels, entry.kind) }}</span><span class="font-num"><FhMoney v-if="entry.amountVnd !== null" :amount="entry.amountVnd" /><span v-else>Chưa có dữ liệu</span> · {{ formatDate(entry.createdAt) }}</span></li>
            </ul>
          </template>
        </section>
      </template>
    </div>
  </section>
</template>
