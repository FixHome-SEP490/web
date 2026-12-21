<script setup lang="ts">
import { computed, useSlots } from 'vue';
import { ArrowRight, Calendar, Clock, FileText, RotateCw, User, Wrench } from 'lucide-vue-next';
import { useAuthStore } from '../../stores/auth';
import type { SupportCaseDetail, SupportWorkbench } from '../../api/support-cases.api';
import { bookingStatusLabel } from './console-labels';
import { adminConclusionLabels, formatSupportDate } from '../../pages/console/support-cases.utils';

const props = defineProps<{ row: SupportCaseDetail; workbench: SupportWorkbench; refreshing?: boolean; adminResponding?: boolean }>();
const emit = defineEmits<{ (e: 'refresh'): void }>();
defineSlots<{ cta?: () => unknown }>();
const slots = useSlots();
const tracksRebook = computed(() => props.workbench.rebook.state === 'AWAITING_CUSTOMER'
  || props.workbench.rebook.state === 'UNAVAILABLE'
  || props.workbench.rebook.state === 'CONFIRMED');
const auth = useAuthStore();
const canReadOrder = computed(() => auth.hasPermission('order:read_related'));
const headings: Record<SupportWorkbench['nextAction'], string> = {
  CLAIM: 'Nhận yêu cầu để bắt đầu rà soát',
  REVIEW: 'Đối chiếu yêu cầu và bằng chứng',
  CONTACT_CUSTOMER: 'Xác minh với khách hàng',
  CHECK_REPLACEMENT: 'Kiểm tra điều kiện dừng sửa',
  ESCALATE: 'Chuyển quản trị viên xem xét',
  ADMIN_REVIEW: 'Đang chờ quản trị viên',
  TRACK_REBOOK: 'Theo dõi lịch hẹn mới',
  CLOSED: 'Hồ sơ đã đóng',
  READ_ONLY: 'Chỉ xem',
  WAIT_CUSTOMER_DECISION: 'Đang chờ khách xác nhận phương án',
  CONTACT_AFTER_DECLINE: 'Khách chưa đồng ý: liên hệ lại khách',
  FOLLOW_UP_REBOOK: 'Theo dõi khách đặt lịch mới',
  CONFIRM_AND_CLOSE: 'Đã có đơn mới: xác nhận và đóng hồ sơ',
  ADMIN_RESPONDED: 'Quản trị viên đã trả kết quả: chốt hồ sơ',
};
// V3 A03 (S07): an Admin whose answer panel is open is not "Chỉ xem".
const heading = computed(() => props.adminResponding && props.workbench.nextAction === 'READ_ONLY'
  ? 'Trả kết quả cho quản lý' : headings[props.workbench.nextAction]);
const stopLabels = {
  NONE: '', STOPPED: 'Đã xác minh dừng việc',
  RECORDED: 'Có biên nhận dừng việc', UNVERIFIED: 'Chưa xác minh dừng việc',
};
const target = computed(() => {
  const next = props.workbench.rebook;
  if (next.state !== 'CONFIRMED' || !next.bookingId || next.bookingId === props.row.bookingId
    || !auth.hasPermission('booking:read_all') || !['submitted', 'matching'].includes(next.status ?? '')) return null;
  return { path: '/console/matching', query: { unitId: next.visitGroupId ?? next.bookingId } };
});
const targetOrder = computed(() => {
  const next = props.workbench.rebook;
  if (!canReadOrder.value || !auth.hasPermission('booking:read_all') || next.state !== 'CONFIRMED'
    || next.status !== 'matched' || !next.targetServiceOrderId || next.targetServiceOrderId === props.row.serviceOrderId) return null;
  return `/console/orders/${encodeURIComponent(next.targetServiceOrderId)}`;
});
// A rebooking is a new booking until a technician accepts; only then does a service order exist.
const rebookNote = computed(() => {
  const next = props.workbench.rebook;
  if (next.state !== 'CONFIRMED') return '';
  if (next.status === 'matched') {
    return next.targetServiceOrderId && next.targetServiceOrderId !== props.row.serviceOrderId
      ? 'Kỹ thuật viên đã nhận lịch hẹn mới và đơn sửa chữa mới đã được tạo.'
      : 'Kỹ thuật viên đã nhận lịch hẹn mới; đang cập nhật đơn sửa chữa mới.';
  }
  if (next.status === 'submitted' || next.status === 'matching') {
    return 'Lịch hẹn mới đang chờ kỹ thuật viên. Chưa có đơn sửa chữa mới; đơn chỉ được tạo khi kỹ thuật viên nhận lời.';
  }
  if (next.status === 'closed') return 'Lịch hẹn mới đã đóng. Chưa đủ căn cứ kết luận đã hết kỹ thuật viên.';
  return `Lịch hẹn mới: ${next.status ? bookingStatusLabel(next.status) : 'chưa rõ trạng thái'}.`;
});
const milestones = computed(() => [
  { label: 'Tạo yêu cầu', time: props.row.createdAt },
  { label: 'Kết luận trách nhiệm', time: props.row.responsibilityDecidedAt },
  { label: 'Đóng hồ sơ', time: props.row.resolvedAt },
  ...(props.row.updatedAt !== props.row.createdAt && props.row.updatedAt !== props.row.resolvedAt
    && props.row.updatedAt !== props.row.responsibilityDecidedAt ? [{ label: 'Cập nhật gần nhất', time: props.row.updatedAt }] : []),
].filter(item => item.time && Number.isFinite(Date.parse(item.time)))
  .sort((left, right) => Date.parse(left.time!) - Date.parse(right.time!)));
</script>

<template>
  <section class="mt-4 space-y-3 [overflow-wrap:anywhere] border-t border-ink-100 pt-4 text-sm text-ink-700" aria-label="Tình hình xử lý">
    <dl v-if="canReadOrder" class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <div>
        <dt class="flex items-center gap-1.5 text-xs text-ink-600"><User :size="14" aria-hidden="true" />Khách hàng</dt>
        <dd class="mt-1 font-semibold text-ink-900">{{ workbench.customerName ?? 'Chưa có thông tin' }}</dd>
      </div>
      <div>
        <dt class="flex items-center gap-1.5 text-xs text-ink-600"><Wrench :size="14" aria-hidden="true" />Kỹ thuật viên</dt>
        <dd class="mt-1 font-semibold text-ink-900">{{ workbench.technicianName ?? 'Chưa có thông tin' }}</dd>
      </div>
      <div v-if="row.serviceOrder?.code" data-testid="workbench-order-code">
        <dt class="flex items-center gap-1.5 text-xs text-ink-600"><FileText :size="14" aria-hidden="true" />Đơn sửa chữa</dt>
        <dd class="mt-1 font-num font-semibold text-ink-900">{{ row.serviceOrder.code }}</dd>
      </div>
      <div v-if="workbench.serviceName">
        <dt class="flex items-center gap-1.5 text-xs text-ink-600"><Calendar :size="14" aria-hidden="true" />Dịch vụ</dt>
        <dd class="mt-1 font-semibold text-ink-900">{{ workbench.serviceName }}</dd>
      </div>
      <div v-if="workbench.scheduledAt">
        <dt class="flex items-center gap-1.5 text-xs text-ink-600"><Clock :size="14" aria-hidden="true" />Lịch hẹn</dt>
        <dd class="mt-1 font-num font-semibold text-ink-900">{{ formatSupportDate(workbench.scheduledAt) }}</dd>
      </div>
    </dl>
    <p v-if="canReadOrder && row.serviceOrder?.status.toLowerCase() === 'en_route' && workbench.etaUpdatedAt && workbench.etaSeconds !== null" class="text-xs">
      Ước tính còn {{ Math.ceil(workbench.etaSeconds / 60) }} phút tại thời điểm {{ formatSupportDate(workbench.etaUpdatedAt) }}.
    </p>
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50/70 px-4 py-3" data-testid="next-step">
      <div class="min-w-0 flex-1 basis-60">
        <p class="text-xs font-semibold uppercase tracking-wide text-brand-700">Bước tiếp theo</p>
        <h2 class="mt-0.5 font-semibold text-brand-900">{{ heading }}</h2>
        <p class="mt-1 text-pretty">{{ workbench.reason }}</p>
        <p v-if="workbench.stopState !== 'NONE'" class="mt-1 font-medium">{{ stopLabels[workbench.stopState] }}. Không kết thúc đơn lần nữa.</p>
        <p v-if="workbench.rebook.state === 'AWAITING_CUSTOMER'" class="mt-1">Chờ khách xác nhận lịch và giá mới. Chưa gửi lời mời cho kỹ thuật viên.</p>
        <p v-else-if="workbench.rebook.state === 'UNAVAILABLE'" class="mt-1">Chưa xác minh được lịch mới. Không điều phối từ đơn cũ.</p>
        <p v-else-if="rebookNote" class="mt-1" data-testid="rebook-note">{{ rebookNote }}</p>
        <!-- D02: the Admin's answer to the latest escalation (internal). The manager still closes the case. -->
        <div v-if="workbench.adminResponse" class="mt-2 space-y-1 rounded-lg border border-brand-100 bg-white px-3 py-2" data-testid="admin-response">
          <p class="font-semibold text-ink-900">Admin đã trả kết quả: {{ adminConclusionLabels[workbench.adminResponse.conclusion] }}</p>
          <p class="whitespace-pre-line text-ink-800">{{ workbench.adminResponse.note }}</p>
          <p class="text-xs text-ink-500">{{ workbench.adminResponse.adminName ?? 'Quản trị viên' }} · {{ formatSupportDate(workbench.adminResponse.respondedAt) }}</p>
        </div>
      </div>
      <div v-if="slots.cta || target || targetOrder || tracksRebook" class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <slot name="cta" />
      <router-link v-if="target && !refreshing" :to="target" class="inline-flex min-h-11 w-full items-center justify-center gap-2 sm:w-auto rounded-lg bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2">
        Mở lịch hẹn mới <ArrowRight :size="16" aria-hidden="true" />
      </router-link>
      <router-link v-else-if="targetOrder && !refreshing" :to="targetOrder" data-testid="rebook-new-order" class="inline-flex min-h-11 w-full items-center justify-center gap-2 sm:w-auto rounded-lg bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2">
        Xem đơn sửa chữa mới <ArrowRight :size="16" aria-hidden="true" />
      </router-link>
      <button v-if="tracksRebook" type="button" data-testid="rebook-refresh" :disabled="refreshing"
        class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
        @click="emit('refresh')">
        <RotateCw :size="14" aria-hidden="true" :class="refreshing ? 'animate-spin motion-reduce:animate-none' : ''" />
        {{ refreshing ? 'Đang cập nhật…' : 'Cập nhật trạng thái' }}
      </button>
      </div>
    </div>
    <div class="flex flex-wrap items-start gap-x-5 gap-y-1 text-sm font-medium text-brand-700">
      <router-link v-if="canReadOrder && row.serviceOrderId" class="inline-flex min-h-11 items-center hover:underline" :to="`/console/orders/${encodeURIComponent(row.serviceOrderId)}`">
        {{ workbench.rebook.state === 'CONFIRMED' ? 'Xem đơn gốc' : 'Xem đơn sửa chữa' }}
      </router-link>
      <a href="#case-evidence" class="inline-flex min-h-11 items-center hover:underline">Bằng chứng ({{ row.evidenceRefs?.length ?? workbench.evidenceCount }})</a>
      <details class="min-w-0">
        <summary class="cursor-pointer py-3 hover:underline">Lịch sử xử lý</summary>
        <ol class="space-y-1 border-l-2 border-brand-100 pl-3 font-normal text-ink-700">
          <li v-for="entry in milestones" :key="entry.label">
            {{ entry.label }} · <time class="font-num" :datetime="entry.time ?? undefined">{{ formatSupportDate(entry.time) }}</time>
          </li>
        </ol>
      </details>
    </div>
  </section>
</template>
