<script setup lang="ts">
// The state of a reported quotation or additional cost: its case code, "SM đang xem xét", then the manager's conclusion.
import { computed } from 'vue';
import type { QuoteDisputeTarget } from '../../api/quote-dispute.api';
import { readQuoteDispute } from '../../utils/guarantee';

const props = withDefaults(defineProps<{
  dispute: unknown;
  audience?: 'customer' | 'technician';
  target?: QuoteDisputeTarget;
  /** An additional cost that still waits for the customer; false once it was refused or cancelled. */
  pending?: boolean;
}>(), { audience: 'customer', target: 'INITIAL_QUOTATION', pending: true });
const extraCost = computed(() => props.target === 'ADDITIONAL_COST');
const view = computed(() => readQuoteDispute(props.dispute) ?? null);
const title = computed(() => {
  switch (view.value?.status) {
    case 'OPEN': return 'SM đang xem xét';
    case 'REASONABLE': return `Quản lý dịch vụ kết luận: ${extraCost.value ? 'chi phí phát sinh hợp lý' : 'báo giá hợp lý'}`;
    case 'UNREASONABLE': return `Quản lý dịch vụ kết luận: ${extraCost.value ? 'chi phí phát sinh không hợp lý' : 'báo giá không hợp lý'}`;
    case 'REVISION_REQUESTED': return `Quản lý dịch vụ yêu cầu gửi ${extraCost.value ? 'lại chi phí phát sinh' : 'báo giá mới'}`;
    default: return extraCost.value ? 'Chi phí phát sinh có yêu cầu xem xét' : 'Báo giá có yêu cầu xem xét';
  }
});
const detail = computed(() => {
  const customer = props.audience === 'customer';
  if (extraCost.value) return extraCostDetail(customer);
  switch (view.value?.status) {
    case 'OPEN': return customer ? 'Quản lý dịch vụ sẽ phản hồi. Bạn chưa cần quyết định báo giá lúc này.' : 'Quản lý dịch vụ sẽ xem báo giá và phản hồi.';
    case 'UNREASONABLE': return customer ? 'Bạn không mất phí cho báo giá này.' : '';
    case 'REVISION_REQUESTED': return customer ? 'Kỹ thuật viên sẽ gửi báo giá mới để bạn xem.' : 'Báo giá cũ không còn hiệu lực. Vui lòng gửi báo giá mới.';
    default: return '';
  }
});
function extraCostDetail(customer: boolean): string {
  switch (view.value?.status) {
    case 'OPEN':
      if (!props.pending) return customer ? 'Kỹ thuật viên nhờ quản lý xem lại khoản đã từ chối. Bạn không cần làm gì thêm.' : 'Quản lý dịch vụ sẽ xem khoản bị từ chối và phản hồi.';
      return customer ? 'Quản lý dịch vụ sẽ phản hồi. Bạn chưa cần quyết định khoản này. Phần đã duyệt vẫn tiếp tục.' : 'Khách chưa thể duyệt khoản này. Bạn tiếp tục phần việc đã duyệt.';
    case 'REASONABLE':
      if (!props.pending) return '';
      return customer ? 'Bạn có thể đồng ý hoặc từ chối khoản này.' : 'Đang chờ khách quyết định.';
    case 'UNREASONABLE': return customer ? 'Bạn không phải trả khoản này. Phần đã duyệt không thay đổi.' : 'Khoản này không được tính. Phần đã duyệt không thay đổi.';
    case 'REVISION_REQUESTED': return customer ? 'Kỹ thuật viên sẽ gửi lại chi phí để bạn xem.' : 'Khoản cũ không còn hiệu lực. Vui lòng sửa và gửi lại.';
    default: return '';
  }
}
const caseLink = computed(() => (view.value?.supportCaseId
  ? { path: props.audience === 'customer' ? '/app/messages' : '/tech/messages', query: { tab: 'support', caseId: view.value.supportCaseId } } : null));
</script>

<template>
  <div
    v-if="view"
    role="status"
    class="space-y-1 rounded-xl border px-3.5 py-3 text-sm"
    :class="view.status === 'OPEN' ? 'border-warning-200 bg-warning-50 text-warning-900' : 'border-ink-200 bg-ink-50 text-ink-800'"
    data-testid="quote-dispute"
    :data-status="view.status"
  >
    <p class="font-semibold">{{ title }}</p>
    <p v-if="view.caseCode">Mã yêu cầu: <span class="font-num font-medium">{{ view.caseCode }}</span></p>
    <p v-if="detail" class="text-pretty">{{ detail }}</p>
    <p v-if="view.conclusionText" class="[overflow-wrap:anywhere]">Nội dung: {{ view.conclusionText }}</p>
    <router-link v-if="caseLink" :to="caseLink" class="inline-flex min-h-11 items-center font-medium text-brand-700 underline" data-testid="quote-dispute-chat">Mở cuộc trò chuyện</router-link>
  </div>
</template>
