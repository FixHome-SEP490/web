<script setup lang="ts">
// One technician's read-only profile and schedule, opened by its exact id: from the look-up page or in place over a
// support case or chat (FH-05). The server masks phone and email and omits identity documents, addresses and wallets;
// a free-text time-off reason is never shown.
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { X } from 'lucide-vue-next';
import ConsoleLoadError from './ConsoleLoadError.vue';
import ContactRevealLine from './ContactRevealLine.vue';
import DirectoryContextLine from './DirectoryContextLine.vue';
import DirectorySection from './DirectorySection.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from './console-ui';
import { orderStatusLabel, reviewStageLabel, skillLevelLabel } from './console-labels';
import {
  smDirectoryApi,
  type TechnicianDirectoryDetail,
  type TechnicianDirectoryRow,
  type TechnicianSchedule,
} from '../../api/sm-directory.api';
import { getHttpStatus } from '../../api/client';
import { useAuthStore } from '../../stores/auth';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { useExactProfile } from '../../composables/useExactProfile';
import {
  DIRECTORY_ROWS_SHOWN,
  orderRowText,
  scheduleTimeZoneLabel,
  serviceAreaSummary,
  supportCodesText,
  supportRowText,
  warrantyRowText,
  workingHoursOn,
} from '../../pages/console/sm-directory-rows';
import { quoteStats30dLine } from '../../utils/quote-refusals';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateString, vnDateTimeString, vnDayKey, weekdayOfKey } from '../../utils/vn-time';

const props = withDefaults(defineProps<{
  personId: string | null;
  /** The list row it was opened from: its name shows while the profile is read. */
  preview?: TechnicianDirectoryRow | null;
  /** Opened from the refused-quote report: the report's own line replaces the 30-day figure. */
  quoteLine?: string;
}>(), { preview: null, quoteLine: '' });
const emit = defineEmits<{ close: []; denied: [] }>();

const ACCOUNT_LABELS: Record<string, string> = {
  active: 'Đang hoạt động',
  suspended: 'Tạm khoá',
  locked: 'Đã khoá',
  pending_verification: 'Chưa xác minh',
};
const IDENTITY_LABELS: Record<string, string> = {
  verified: 'Đã xác minh',
  pending: 'Chờ xác minh',
  rejected: 'Bị từ chối',
  none: 'Chưa xác minh',
};
const AVAILABILITY_LABELS: Record<string, string> = {
  receiving: 'Đang nhận việc',
  paused: 'Tạm dừng nhận việc',
  off_hours: 'Ngoài giờ làm',
  time_off: 'Đang nghỉ',
  no_schedule: 'Chưa có lịch',
};
const VISIT_LABELS: Record<string, string> = {
  scheduled: 'Đã đặt lịch',
  attended: 'Đã có mặt',
  missed: 'Vắng mặt',
  cancelled: 'Đã huỷ',
};
const REVIEW_MODE_LABELS: Record<string, string> = {
  online: 'Trực tuyến',
  in_person: 'Tại trụ sở',
};
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

const label = (table: Record<string, string>, value: unknown, fallback = 'Chưa rõ') =>
  table[String(value ?? '').trim().toLowerCase()] ?? fallback;

function lineForReviewMode(row: TechnicianDirectoryDetail): string {
  const mode = row.profileStatus.reviewMode;
  if (!mode) return 'Chưa rõ hình thức duyệt';
  return REVIEW_MODE_LABELS[mode] ?? 'Chưa rõ hình thức duyệt';
}

const auth = useAuthStore();
const { detail, loading, error, shown, principal, reload } = useExactProfile<TechnicianDirectoryDetail>({
  id: () => props.personId,
  read: (id, scope) => smDirectoryApi.getTechnician(id, scope),
  onDenied: () => emit('denied'),
  onClose: () => emit('close'),
});
const person = computed<TechnicianDirectoryRow | null>(() => detail.value ?? (props.preview?.id === props.personId ? props.preview : null));
const drawerQuoteText = computed(() => {
  if (props.quoteLine) return props.quoteLine;
  const stats = detail.value?.quoteStats30d;
  return auth.hasPermission('quote_report:read') && stats ? quoteStats30dLine(stats) : '';
});
// `/console/reputation` is a Service Manager page (its route has no ADMIN role).
const canOpenReputation = computed(() => auth.hasRole('SERVICE_MANAGER') && detail.value?.availableSections.reputation === true);
const techDrawerDialog = useTemplateRef<HTMLElement>('techDrawerDialog');
const { onDialogKeydown: onTechDrawerKeydown } = useDialogFocus(
  techDrawerDialog,
  () => !!props.personId && shown.value,
  () => { emit('close'); },
);
const contact = computed(() => (person.value ? { phone: person.value.maskedPhone, email: person.value.maskedEmail } : null));
const headerBadges = computed(() => {
  const source = person.value;
  if (!source) return [];
  const availabilityText = source.availability.certainty === 'unknown' ? 'Chưa xác định nhận việc' : label(AVAILABILITY_LABELS, source.availability.state);
  return [
    { key: 'identity', text: label(IDENTITY_LABELS, source.identityStatus), good: source.identityStatus === 'verified' },
    { key: 'availability', text: availabilityText, good: source.availability.certainty !== 'unknown' && source.availability.state === 'receiving' },
  ];
});
const schedule = ref<TechnicianSchedule | null>(null);
const scheduleLoading = ref(false);
const scheduleError = ref('');
const scheduleFrom = ref(vnDayKey());
const scheduleDays = ref(7);
let scheduleGeneration = 0;
let scheduleController: AbortController | null = null;

function dropSchedule() {
  scheduleGeneration += 1;
  scheduleController?.abort();
  scheduleController = null;
  schedule.value = null;
  scheduleLoading.value = false;
  scheduleError.value = '';
}

async function loadSchedule(
  id: string,
  fromDate: string,
  days: number,
  signature: string,
  accessToken: string,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return;
  const run = ++scheduleGeneration;
  scheduleController?.abort();
  const controller = new AbortController();
  scheduleController = controller;
  scheduleLoading.value = true;
  scheduleError.value = '';
  try {
    const result = await smDirectoryApi.getTechnicianSchedule(
      id,
      { fromDate, days },
      { accessToken, signal: controller.signal },
    );
    if (run !== scheduleGeneration || signature !== principal.value || detail.value?.id !== id) return;
    schedule.value = result;
  } catch (reason) {
    if (run !== scheduleGeneration || signature !== principal.value || controller.signal.aborted) return;
    schedule.value = null;
    if ([401, 403].includes(getHttpStatus(reason) ?? 0)) {
      emit('denied');
      return;
    }
    scheduleError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (run === scheduleGeneration) scheduleLoading.value = false;
    if (scheduleController === controller) scheduleController = null;
  }
}

const expandedLists = ref<string[]>([]);
function shownRows<T>(list: T[] | null | undefined, key: string): T[] {
  const all = list ?? [];
  return expandedLists.value.includes(key) ? all : all.slice(0, DIRECTORY_ROWS_SHOWN);
}
function toggleRows(key: string) {
  expandedLists.value = expandedLists.value.includes(key)
    ? expandedLists.value.filter((item) => item !== key)
    : [...expandedLists.value, key];
}
const todaySummary = computed(() => {
  const current = detail.value;
  if (!current) return '';
  const today = vnDayKey();
  const hours = workingHoursOn(current.schedules, weekdayOfKey(today)) || 'Không có giờ làm';
  const plan = schedule.value;
  if (!plan || !plan.availableSections.orders || !plan.scheduledOrders) return hours;
  const orders = plan.scheduledOrders.filter((order) => order.scheduledAt && vnDayKey(order.scheduledAt) === today).length;
  return `${hours} · ${orders} đơn`;
});
const skillSummary = computed(() => [...new Set((detail.value?.skills ?? []).map((skill) => skill.serviceName))].join(' · '));


watch(() => props.personId, () => {
  expandedLists.value = [];
  scheduleFrom.value = vnDayKey();
  scheduleDays.value = 7;
});
// The schedule belongs to the profile on screen: it is dropped and read again with it.
watch(detail, (current) => {
  dropSchedule();
  if (current) void loadSchedule(current.id, scheduleFrom.value, scheduleDays.value, principal.value, auth.token ?? '');
}, { flush: 'sync' });
watch([scheduleDays, scheduleFrom], () => {
  if (detail.value && scheduleFrom.value) void loadSchedule(detail.value.id, scheduleFrom.value, scheduleDays.value, principal.value, auth.token ?? '');
});
onBeforeUnmount(dropSchedule);
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-drawer">
      <div
        v-if="personId && shown"
        ref="techDrawerDialog"
        class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sm-technician-title"
        data-testid="technician-drawer"
        @click.self="emit('close')"
        @keydown="onTechDrawerKeydown"
      >
        <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
          <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
            <div class="min-w-0">
              <h2 id="sm-technician-title" class="truncate text-lg font-semibold text-ink-900">{{ person?.fullName ?? 'Hồ sơ kỹ thuật viên' }}</h2>
              <p class="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="technician-drawer-badges">
                <span v-if="person" class="font-num text-ink-500">{{ person.code }}</span>
                <span
                  v-for="badge in headerBadges"
                  :key="badge.key"
                  class="rounded-full px-2 py-0.5 font-medium"
                  :class="badge.good ? 'bg-success-50 text-success-800' : 'bg-ink-100 text-ink-700'"
                >{{ badge.text }}</span>
              </p>
              <ContactRevealLine
                v-if="contact"
                kind="technician"
                :person-id="person!.id"
                :masked-phone="contact.phone"
                :masked-email="contact.email"
                data-testid="technician-drawer-contact"
              />
              <p v-if="drawerQuoteText" class="mt-1 text-xs text-ink-700" data-testid="technician-drawer-quote-line">{{ drawerQuoteText }}</p>
            </div>
            <button type="button" class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="emit('close')">
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <div class="space-y-6 px-6 py-5 text-sm">
            <p v-if="loading" class="text-sm text-ink-500" role="status">Đang tải hồ sơ thợ…</p>
            <ConsoleLoadError v-else-if="error" :message="error" data-testid="profile-load-error" @retry="reload" />

            <template v-else-if="detail">
              <section aria-label="Thông tin chung">
                <dl class="grid grid-cols-2 gap-x-5 gap-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs">
                  <div><dt class="text-ink-500">Tài khoản</dt><dd class="text-ink-900">{{ label(ACCOUNT_LABELS, detail.accountStatus) }}</dd></div>
                  <div><dt class="text-ink-500">Điểm uy tín</dt><dd class="font-num text-ink-900">{{ detail.reputationPoints }}</dd></div>
                  <div><dt class="text-ink-500">Đánh giá</dt><dd class="font-num text-ink-900">{{ detail.averageRating !== null ? `${detail.averageRating.toFixed(1)} (${detail.ratingCount})` : 'Chưa có đánh giá' }}</dd></div>
                  <div><dt class="text-ink-500">Kinh nghiệm</dt><dd class="font-num text-ink-900">{{ detail.yearsExperience !== null ? `${detail.yearsExperience} năm` : '—' }}</dd></div>
                  <div><dt class="text-ink-500">Bán kính phục vụ</dt><dd class="font-num text-ink-900">{{ detail.serviceRadiusKm !== null ? `${detail.serviceRadiusKm} km` : '—' }}</dd></div>
                  <div class="min-w-0"><dt class="text-ink-500">Mã tài khoản</dt><dd class="break-all font-num text-xs text-ink-600">{{ detail.id }}</dd></div>
                </dl>
                <p v-if="detail.availability.newJobBannedUntil && new Date(detail.availability.newJobBannedUntil) > new Date()" class="mt-2 text-xs text-danger-700" data-testid="sm-job-ban">
                  Tạm ngưng nhận đơn mới tới <span class="font-num">{{ vnDateTimeString(detail.availability.newJobBannedUntil) }}</span> (từ chối bảo hành không chính đáng). Bảo hành vẫn nhận bình thường.
                </p>
                <p v-if="detail.availability.workSuspendedUntil" class="mt-2 text-xs text-danger-700">
                  Tạm khoá nhận việc tới <span class="font-num">{{ vnDateTimeString(detail.availability.workSuspendedUntil) }}</span>
                </p>
              </section>

              <div class="divide-y divide-ink-100">
                <DirectorySection v-if="detail.availableSections.orders" title="Đơn sửa chữa" :count="detail.recentOrders?.length ?? 0" default-open data-testid="directory-section-orders">
                  <p v-if="detail.orderCounts" class="text-xs text-ink-700">
                    <span v-for="(count, status) in detail.orderCounts" :key="status" class="mr-2">{{ orderStatusLabel(status) }}: <span class="font-num">{{ count }}</span></span>
                  </p>
                  <ul v-if="detail.recentOrders?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="order in shownRows(detail.recentOrders, 'orders')" :key="order.id" class="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="directory-order-row">
                      <div class="min-w-0">
                        <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order).title }}</router-link>
                        <span class="block text-ink-500">{{ orderRowText(order).meta }}</span>
                      </div>
                      <!-- V3 A02: one technician can hold several orders; each row filters the queue by its own ID. -->
                      <router-link
                        v-if="detail.availableSections.support"
                        :to="`/console/support?serviceOrderId=${encodeURIComponent(order.id)}`"
                        class="basis-full font-medium text-brand-700 hover:underline"
                        data-testid="directory-order-support"
                      >
                        Xem yêu cầu liên quan
                      </router-link>
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có đơn gần đây.</p>
                  <button v-if="(detail.recentOrders?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('orders')" data-testid="directory-more-orders" @click="toggleRows('orders')">{{ expandedLists.includes('orders') ? 'Thu gọn' : `Xem thêm ${(detail.recentOrders?.length ?? 0) - DIRECTORY_ROWS_SHOWN} đơn` }}</button>
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.support" title="Yêu cầu hỗ trợ" :count="detail.supportCases?.length ?? 0" data-testid="directory-section-support">
                  <ul v-if="detail.supportCases?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="item in shownRows(detail.supportCases, 'support')" :key="item.id" class="py-2" data-testid="directory-support-row">
                      <router-link :to="`/console/support/${encodeURIComponent(item.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ supportRowText(item).title }}</router-link>
                      <span class="block text-ink-500">{{ supportRowText(item).meta }}</span>
                      <span v-if="supportCodesText(item)" class="block text-ink-500" data-testid="directory-support-codes">{{ supportCodesText(item) }}</span>
                      <DirectoryContextLine :context="item.context" :can-open-order="detail.availableSections.orders" />
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có yêu cầu hỗ trợ.</p>
                  <button v-if="(detail.supportCases?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('support')" data-testid="directory-more-support" @click="toggleRows('support')">{{ expandedLists.includes('support') ? 'Thu gọn' : `Xem thêm ${(detail.supportCases?.length ?? 0) - DIRECTORY_ROWS_SHOWN} yêu cầu` }}</button>
                  <router-link
                    v-if="detail.currentOrder && !detail.recentOrders?.some(order => order.id === detail?.currentOrder?.id)"
                    :to="`/console/support?serviceOrderId=${encodeURIComponent(detail.currentOrder.id)}`"
                    class="mb-2 inline-block text-xs font-medium text-brand-700 hover:underline"
                    data-testid="directory-current-order-support"
                  >
                    Xem yêu cầu liên quan · {{ detail.currentOrder.serviceName || detail.currentOrder.code || 'đơn đang làm' }}
                  </router-link>
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.warranty" title="Bảo hành" :count="detail.warrantyClaims?.length ?? 0" default-open data-testid="directory-section-warranty">
                  <template #action>
                    <!-- L07: the warranty queue reads ?technicianId= and shows every claim of this technician. -->
                    <router-link
                      v-if="detail.warrantyClaims?.length"
                      :to="`/console/warranty?technicianId=${encodeURIComponent(detail.id)}`"
                      class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline"
                      data-testid="directory-warranty-all"
                    >
                      Xem tất cả
                    </router-link>
                  </template>
                  <ul v-if="detail.warrantyClaims?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="claim in shownRows(detail.warrantyClaims, 'warranty')" :key="claim.id" class="py-2" data-testid="directory-warranty-row">
                      <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                      <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                      <DirectoryContextLine :context="claim.context" :can-open-order="detail.availableSections.orders" />
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có phiếu bảo hành.</p>
                </DirectorySection>

                <DirectorySection title="Khu vực" :summary="detail.serviceAreas.length ? serviceAreaSummary(detail.serviceAreas) : 'Chưa đăng ký'" data-testid="directory-section-areas">
                  <p class="pb-2 text-xs text-ink-700">
                    <template v-if="detail.serviceAreas.length">
                      {{ detail.serviceAreas.map((area) => `${area.districtName}, ${area.provinceName}`).join(' · ') }}
                    </template>
                    <template v-else>Chưa đăng ký khu vực.</template>
                  </p>
                </DirectorySection>

                <DirectorySection title="Nghề" :summary="skillSummary || 'Chưa có nghề'" data-testid="directory-section-skills">
                  <p v-if="detail.categories.length" class="text-xs text-ink-500">Nhóm nghề: {{ detail.categories.map((category) => category.name).join(', ') }}</p>
                  <ul v-if="detail.skills.length" class="my-2 flex flex-wrap gap-1.5 text-xs">
                    <li v-for="skill in detail.skills" :key="skill.id" class="rounded-full border border-ink-200 bg-white px-2.5 py-1 text-ink-800">
                      {{ skill.serviceName }} · {{ skillLevelLabel(skill.level) }}
                      <span class="text-ink-500">· {{ label(IDENTITY_LABELS, skill.verificationStatus) }}<template v-if="!skill.isActive"> · Đã tắt</template></span>
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có nghề.</p>
                </DirectorySection>

                <DirectorySection title="Hồ sơ duyệt" :summary="label({ verified: 'Đã duyệt hồ sơ', pending: 'Chờ duyệt hồ sơ', rejected: 'Hồ sơ bị từ chối', none: 'Chưa gửi hồ sơ' }, detail.profileStatus.verificationStatus, 'Chưa rõ trạng thái hồ sơ')" data-testid="directory-section-profile">
                  <p class="text-xs text-ink-700">{{ lineForReviewMode(detail) }}</p>
                  <p v-if="detail.profileStatus.reviewStage" class="text-xs text-ink-500">{{ reviewStageLabel(detail.profileStatus.reviewStage) }}</p>
                  <!-- KYC / reviews / visits are valid links only while technician:verify remains granted. -->
                  <div v-if="detail.availableSections.kyc" class="my-2 flex flex-wrap gap-2">
                    <router-link to="/console/technicians" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt danh tính</router-link>
                    <router-link to="/console/admin/profile-reviews" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt hồ sơ</router-link>
                    <router-link to="/console/office-visits" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Lịch hẹn trụ sở</router-link>
                  </div>
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.kyc" title="Lịch hẹn trụ sở" :count="detail.officeVisits.length" data-testid="directory-section-visits">
                  <ul v-if="detail.officeVisits.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="visit in detail.officeVisits" :key="visit.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span class="text-ink-800">{{ label(VISIT_LABELS, visit.status) }} · {{ visit.officeName }}</span>
                      <span class="font-num text-ink-500">{{ vnDateTimeString(visit.scheduledAt) }}<template v-if="visit.isCurrentAttempt === false"> · Lần trước</template></span>
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có lịch hẹn.</p>
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.reputation" title="Thay đổi điểm uy tín" :count="detail.reputationEvents?.length ?? 0" data-testid="directory-section-reputation">
                  <template #action>
                    <router-link v-if="canOpenReputation" to="/console/reputation" class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline">Trang điểm uy tín</router-link>
                  </template>
                  <ul v-if="detail.reputationEvents?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="(event, index) in detail.reputationEvents" :key="index" class="flex items-start justify-between gap-2 py-2">
                      <span class="break-words text-ink-700">{{ event.reason }}</span>
                      <span class="shrink-0 font-num font-semibold" :class="event.delta < 0 ? 'text-danger-700' : 'text-success-700'">{{ event.delta > 0 ? '+' : '' }}{{ event.delta }}</span>
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có thay đổi.</p>
                </DirectorySection>

                <DirectorySection title="Hôm nay" :summary="todaySummary" default-open data-testid="directory-section-today">
                  <p class="text-xs text-ink-500">Giờ Việt Nam</p>
                  <h4 class="mt-2 text-xs font-semibold text-ink-800">Lịch làm việc hằng tuần</h4>
                  <p v-if="detail.schedules.length" class="mt-1 text-xs text-ink-700">
                    <span v-for="(slot, index) in detail.schedules" :key="index">{{ WEEKDAYS[slot.dayOfWeek] ?? '—' }} <span class="font-num">{{ slot.startTime }}–{{ slot.endTime }}</span><template v-if="index < detail.schedules.length - 1"> · </template></span>
                  </p>
                  <p v-else class="mt-1 text-xs text-ink-500">Chưa đặt lịch.</p>
                  <p class="mt-1 text-xs text-ink-500">
                    Nghỉ sắp tới: <span class="font-num">{{ detail.upcomingTimeOff.length }}</span>
                    <template v-if="detail.upcomingTimeOff.length"> — {{ detail.upcomingTimeOff.map((span) => `${vnDateTimeString(span.startAt)} → ${vnDateTimeString(span.endAt)}`).join(' · ') }}</template>
                  </p>
                <section aria-label="Lịch thợ trong khoảng ngày" class="mt-3 pb-2" data-testid="technician-schedule">
                  <div class="flex flex-wrap items-end justify-between gap-2">
                    <h4 class="text-xs font-semibold text-ink-800">Lịch trong khoảng ngày</h4>
                    <div class="flex flex-wrap items-center gap-2">
                      <input v-model="scheduleFrom" type="date" :class="consoleField" aria-label="Từ ngày" />
                      <select v-model.number="scheduleDays" :class="consoleField" aria-label="Số ngày xem lịch">
                        <option :value="7">7 ngày</option>
                        <option :value="14">14 ngày</option>
                      </select>
                    </div>
                  </div>
                  <p v-if="scheduleLoading" class="mt-2 text-xs text-ink-500" role="status">Đang tải lịch…</p>
                  <p v-else-if="scheduleError" role="alert" class="mt-2 text-xs text-danger-700">{{ scheduleError }}</p>
                  <template v-else-if="schedule">
                    <p class="mt-2 text-xs text-ink-500">
                      {{ vnDateString(schedule.fromDate) }} – trước {{ vnDateString(schedule.toDateExclusive) }} (không gồm ngày cuối)<template v-if="scheduleTimeZoneLabel(schedule.timeZone)"> · {{ scheduleTimeZoneLabel(schedule.timeZone) }}</template>
                      · {{ schedule.availability.certainty === 'unknown' ? 'Chưa xác định' : label(AVAILABILITY_LABELS, schedule.availability.state) }}
                      · <span class="font-num">{{ schedule.weeklySchedules.length }}</span> khung giờ
                    </p>
                    <p v-if="schedule.timeOffs.length" class="mt-1 text-xs text-ink-700">
                      Nghỉ: {{ schedule.timeOffs.map((span) => `${vnDateTimeString(span.startAt)} → ${vnDateTimeString(span.endAt)}`).join(' · ') }}
                    </p>
                    <ul v-if="schedule.availableSections.kyc && schedule.officeVisits.length" class="mt-2 divide-y divide-ink-100 text-xs">
                      <li v-for="visit in schedule.officeVisits" :key="visit.id" class="flex justify-between gap-2 py-2">
                        <span class="text-ink-800">{{ label(VISIT_LABELS, visit.status) }} · {{ visit.officeName }}</span>
                        <span class="font-num text-ink-500">{{ vnDateTimeString(visit.scheduledAt) }}<template v-if="visit.isCurrentAttempt === false"> · Lần trước</template></span>
                      </li>
                    </ul>
                    <ul v-if="schedule.availableSections.orders && schedule.scheduledOrders?.length" class="mt-2 divide-y divide-ink-100 text-xs">
                      <li v-for="order in schedule.scheduledOrders" :key="order.id" class="py-2" data-testid="schedule-order-row">
                        <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order, 'scheduled').title }}</router-link>
                        <span class="block text-ink-500">{{ orderRowText(order, 'scheduled').meta }}</span>
                      </li>
                    </ul>
                    <ul v-if="schedule.availableSections.warranty && schedule.warrantyVisits?.length" class="mt-2 divide-y divide-ink-100 text-xs">
                      <li v-for="claim in schedule.warrantyVisits" :key="claim.id" class="py-2" data-testid="schedule-warranty-row">
                        <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                        <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                        <DirectoryContextLine :context="claim.context" :can-open-order="schedule.availableSections.orders" />
                      </li>
                    </ul>
                    <p v-if="!schedule.availableSections.orders && !schedule.availableSections.warranty && !schedule.availableSections.kyc" class="mt-2 text-xs text-ink-500">
                      Bạn không có quyền xem đơn, bảo hành hay lịch hẹn trong khung này; chỉ hiện lịch làm việc và thời gian nghỉ.
                    </p>
                  </template>
                </section>
                </DirectorySection>
              </div>
            </template>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
