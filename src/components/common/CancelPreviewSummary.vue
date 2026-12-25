<script setup lang="ts">
import { computed } from 'vue';
import type { CancelPreview } from '../../api/cancel-preview.api';
import type { CancelPreviewStale, CancelPreviewState } from '../../composables/useCancelPreview';
import { formatCurrencyVND } from '../../utils/formatters';

// L02: what cancelling would do, in the words of the server's rule and consequence. A failed preview shows
// nothing (the dialog keeps its old text); unknown points never read as 0.
const props = defineProps<{
  preview: CancelPreview | null;
  state: CancelPreviewState;
  stale?: CancelPreviewStale;
  audience: 'customer' | 'technician' | 'staff';
  /** Staff ticked "Huỷ theo yêu cầu của khách": the guarantee may then go to a review. */
  onBehalf?: boolean;
}>();

const BLOCKED: Record<string, string> = {
  ALREADY_CANCELLED: 'Đơn đã được huỷ trước đó.',
  VISIT_ALREADY_CANCELLED: 'Lượt sửa đã được huỷ trước đó.',
  VISIT_GROUP_USE_VISIT_CANCEL: 'Đơn thuộc lượt nhiều thiết bị, cần huỷ cả lượt.',
  STAFF_UNDER_REPAIR_USE_RESOLVE: 'Đơn đang sửa, cần xử lý qua Yêu cầu hỗ trợ.',
  CUSTOMER_UNDER_REPAIR: 'Thợ đang sửa nên chưa huỷ được. Vui lòng liên hệ hỗ trợ.',
  TECHNICIAN_ARRIVED: 'Bạn đã đến nơi nên không rút khỏi đơn được.',
  ONSITE_INTERRUPTION: 'Đơn đang có sự cố tại nơi sửa, cần quản lý xử lý.',
  STATE_NOT_CANCELLABLE: 'Trạng thái đơn hiện không cho phép huỷ.',
  MULTIPLE_ACTIVE_ASSIGNMENTS: 'Đơn đang có nhiều thợ cùng nhận, cần quản lý kiểm tra trước.',
  MANAGER_REVIEW_REQUIRED: 'Đơn cần quản lý xem xét trước khi huỷ.',
};

const RULE_TEXT: Record<string, string> = {
  CUSTOMER_CANCEL_HELD_ORDER: 'Thợ đã nhận đơn này.',
  CUSTOMER_CANCEL_WAITING_REPLACEMENT: 'Đơn đang chờ thợ thay thế.',
  TECHNICIAN_WITHDRAWAL: 'Bạn rút khỏi đơn đã nhận.',
  TECHNICIAN_REPLACEMENT_REPORTED: 'Bạn đã báo cần thợ khác nên không bị trừ điểm.',
  STAFF_CANCEL_NO_POINTS: 'Quản lý huỷ không trừ điểm uy tín của khách hay thợ.',
  NO_TECHNICIAN_YET: 'Chưa có thợ nhận nên không trừ điểm.',
  NO_POINTS: 'Không trừ điểm uy tín.',
};

const blockedText = computed(() => {
  const p = props.preview;
  if (!p || p.allowed) return '';
  return BLOCKED[String(p.blockedReason ?? '')] ?? 'Hiện chưa huỷ được đơn này.';
});

const holderText = computed(() => {
  const p = props.preview;
  if (!p || !p.allowed || props.audience === 'technician') return '';
  if (p.scope === 'visit_group') {
    const n = p.ordersAffected;
    const devices = typeof n === 'number' && n > 0 ? `Huỷ ${n} thiết bị trong lượt.` : 'Huỷ cả lượt sửa.';
    return `${devices} ${p.technicianHolds ? 'Đang có thợ giữ lượt này.' : 'Chưa có thợ giữ lượt này.'}`;
  }
  return p.technicianHolds ? 'Đang có thợ giữ đơn này.' : 'Hiện chưa có thợ giữ đơn này.';
});

const points = computed(() => {
  const penalty = props.preview?.allowed ? props.preview.penalty : null;
  // The staff dialog already says a manager's cancel costs nobody points.
  if (!penalty || (props.audience === 'staff' && !penalty.applies)) return null;
  const reason = penalty.rule ? RULE_TEXT[penalty.rule] ?? '' : '';
  if (!penalty.applies) return { tone: 'neutral' as const, main: reason || 'Không trừ điểm uy tín.', reason: '', consequence: '' };
  if (!penalty.penaltyKnown || penalty.delta === null || penalty.pointsBefore === null || penalty.pointsAfter === null) {
    return { tone: 'warning' as const, main: 'Chưa xác định được số điểm uy tín bị trừ.', reason, consequence: '' };
  }
  const c = penalty.consequence;
  const consequence = c?.kind === 'suspend'
    ? `Tài khoản sẽ tạm khoá ${c.target === 'booking' ? 'đặt lịch' : 'nhận việc'} ${c.label}.`
    : c?.kind === 'lock' ? 'Tài khoản sẽ bị khoá.' : '';
  return {
    tone: 'danger' as const,
    main: `Trừ ${-penalty.delta} điểm uy tín: ${penalty.pointsBefore} → ${penalty.pointsAfter}.`,
    reason,
    consequence,
  };
});

const waiverText = computed(() => (props.audience === 'customer' && props.preview?.allowed && props.preview.waivers.some((w) => w.available)
  ? 'Thợ đã báo trễ hẹn: bạn có thể trả lời thông báo đó để huỷ mà không bị trừ điểm.'
  : ''));
// Inspection fee (backend 2b5c87f): only when the booking agreed to it; a cancel never charges it.
const inspectionFeeText = computed(() => {
  const fee = props.audience === 'customer' && props.preview?.allowed ? props.preview.inspectionFee : undefined;
  return fee
    ? `Hủy lịch không mất phí kiểm tra. Phí ${formatCurrencyVND(fee.agreedAmountVnd)} chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã kiểm tra.`
    : '';
});
const guaranteeText = computed(() => {
  const g = props.audience !== 'technician' && props.preview?.allowed ? props.preview.guarantee : undefined;
  if (!g) return '';
  const amount = formatCurrencyVND(g.amountVnd);
  const outcome = props.onBehalf ? g.outcomeIfOnBehalf ?? g.outcome : g.outcome;
  return outcome === 'RELEASE'
    ? `Khoản đảm bảo ${amount} được trả đủ về ví${props.audience === 'staff' ? ' khách' : ''}.`
    : `Khoản đảm bảo ${amount} được chuyển Quản lý dịch vụ xem xét, chưa tự động bị thu.`;
});
const boostText = computed(() => (props.audience === 'staff' && props.preview?.allowed && props.preview.priorityBoostIfOnBehalf === true
  ? 'Thợ đã check-in: nếu huỷ theo yêu cầu của khách, thợ được xét Priority Boost.'
  : ''));
</script>

<template>
  <div v-if="stale || state === 'loading' || (state === 'ready' && preview)" class="space-y-2" data-testid="cancel-preview">
    <p v-if="stale" class="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-800" role="alert" data-testid="cancel-preview-stale">
      {{ stale === 'reload_failed' ? 'Thông tin vừa thay đổi, chưa tải lại được. Vui lòng thử lại.'
        : stale === 'unchanged' ? 'Chưa huỷ được. Vui lòng xác nhận lại.'
          : 'Thông tin vừa thay đổi, vui lòng xem lại và xác nhận lần nữa.' }}
    </p>
    <p v-if="state === 'loading'" class="text-sm text-ink-500" role="status">Đang kiểm tra hệ quả của việc huỷ...</p>
    <template v-else-if="preview">
      <p v-if="blockedText" class="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-800" data-testid="cancel-preview-blocked">
        {{ blockedText }}
      </p>
      <div v-else class="space-y-1 rounded-lg border border-ink-100 bg-ink-50 px-3 py-2.5 text-sm" data-testid="cancel-preview-summary">
        <p v-if="holderText" class="text-ink-700">{{ holderText }}</p>
        <template v-if="points">
          <p
            class="font-medium"
            :class="points.tone === 'danger' ? 'text-danger-700' : points.tone === 'warning' ? 'text-warning-800' : 'text-ink-800'"
            data-testid="cancel-preview-points"
          >{{ points.main }}</p>
          <p v-if="points.reason" class="text-xs text-ink-500">{{ points.reason }}</p>
          <p v-if="points.consequence" class="text-xs font-medium text-danger-700" data-testid="cancel-preview-consequence">{{ points.consequence }}</p>
        </template>
        <p v-if="waiverText" class="text-xs text-ink-600" data-testid="cancel-preview-waiver">{{ waiverText }}</p>
        <p v-if="boostText" class="text-xs text-ink-600" data-testid="cancel-preview-boost">{{ boostText }}</p>
        <p v-if="guaranteeText" class="text-ink-700" data-testid="cancel-preview-guarantee">{{ guaranteeText }}</p>
        <p v-if="inspectionFeeText" class="text-xs text-ink-600" data-testid="cancel-preview-inspection-fee">{{ inspectionFeeText }}</p>
      </div>
    </template>
  </div>
</template>
