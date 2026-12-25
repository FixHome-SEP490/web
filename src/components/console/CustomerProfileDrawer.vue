<script setup lang="ts">
// One customer's read-only profile, opened by its exact id: from the look-up page or in place over a support case or
// chat (FH-05). The server masks phone and email and omits identity documents, addresses and wallets.
import { computed, ref, useTemplateRef, watch } from 'vue';
import { X } from 'lucide-vue-next';
import ConsoleLoadError from './ConsoleLoadError.vue';
import ContactRevealLine from './ContactRevealLine.vue';
import CustomerRiskSection from './CustomerRiskSection.vue';
import DirectoryContextLine from './DirectoryContextLine.vue';
import DirectorySection from './DirectorySection.vue';
import { smDirectoryApi, type CustomerDirectoryDetail, type CustomerDirectoryRow } from '../../api/sm-directory.api';
import { useAuthStore } from '../../stores/auth';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { useExactProfile } from '../../composables/useExactProfile';
import { bookingRowText, DIRECTORY_ROWS_SHOWN, orderRowText, supportCodesText, supportRowText, warrantyRowText } from '../../pages/console/sm-directory-rows';
import { vnDateTimeString } from '../../utils/vn-time';

const props = defineProps<{
  personId: string | null;
  /** The list row it was opened from: its name shows while the profile is read. */
  preview?: CustomerDirectoryRow | null;
}>();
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

const label = (table: Record<string, string>, value: unknown, fallback = 'Chưa rõ') =>
  table[String(value ?? '').trim().toLowerCase()] ?? fallback;

const auth = useAuthStore();
// Part A: the risk part (customer_risk:read, granted to SM and Admin by default).
const canReadRisk = computed(() => auth.hasPermission('customer_risk:read'));
const canReviewIdentity = computed(() => auth.hasPermission('technician:verify'));
const { detail, loading, error, shown, reload } = useExactProfile<CustomerDirectoryDetail>({
  id: () => props.personId,
  read: (id, scope) => smDirectoryApi.getCustomer(id, scope),
  onDenied: () => emit('denied'),
  onClose: () => emit('close'),
});
const person = computed<CustomerDirectoryRow | null>(() => detail.value ?? (props.preview?.id === props.personId ? props.preview ?? null : null));
// `/console/reputation` is a Service Manager page (its route has no ADMIN role).
const canOpenReputation = computed(() => auth.hasRole('SERVICE_MANAGER') && detail.value?.availableSections.reputation === true);
const customerDrawerDialog = useTemplateRef<HTMLElement>('customerDrawerDialog');
const { onDialogKeydown: onCustomerDrawerKeydown } = useDialogFocus(
  customerDrawerDialog,
  () => !!props.personId && shown.value,
  () => { emit('close'); },
);
const contact = computed(() => (person.value ? { phone: person.value.maskedPhone, email: person.value.maskedEmail } : null));
const headerBadges = computed(() => {
  const source = person.value;
  if (!source) return [];
  return [
    { key: 'identity', text: label(IDENTITY_LABELS, source.identityStatus), good: source.identityStatus === 'verified' },
    { key: 'account', text: label(ACCOUNT_LABELS, source.accountStatus), good: source.accountStatus === 'active' },
  ];
});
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
watch(() => props.personId, () => { expandedLists.value = []; });
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-drawer">
      <div
        v-if="personId && shown"
        ref="customerDrawerDialog"
        class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sm-customer-title"
        data-testid="customer-drawer"
        @click.self="emit('close')"
        @keydown="onCustomerDrawerKeydown"
      >
        <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
          <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-6 py-4 backdrop-blur">
            <div class="min-w-0">
              <h2 id="sm-customer-title" class="truncate text-lg font-semibold text-ink-900">{{ person?.fullName ?? 'Hồ sơ khách hàng' }}</h2>
              <p class="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="customer-drawer-badges">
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
                kind="customer"
                :person-id="person!.id"
                :masked-phone="contact.phone"
                :masked-email="contact.email"
                data-testid="customer-drawer-contact"
              />
            </div>
            <button type="button" class="cursor-pointer rounded-lg p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="emit('close')">
              <X :size="18" aria-hidden="true" />
            </button>
          </header>

          <div class="space-y-6 px-6 py-5 text-sm">
            <p v-if="loading" class="text-sm text-ink-500" role="status">Đang tải hồ sơ khách…</p>
            <ConsoleLoadError v-else-if="error" :message="error" data-testid="profile-load-error" @retry="reload" />

            <template v-else-if="detail">
              <section aria-label="Thông tin chung">
                <dl class="grid grid-cols-2 gap-x-5 gap-y-2 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs">
                  <div><dt class="text-ink-500">Điểm uy tín</dt><dd class="font-num text-ink-900">{{ detail.reputationPoints }}</dd></div>
                  <div><dt class="text-ink-500">Đơn đang mở</dt><dd class="font-num text-ink-900">{{ detail.activeOrdersCount ?? '—' }}</dd></div>
                  <div><dt class="text-ink-500">Lịch đang mở</dt><dd class="font-num text-ink-900">{{ detail.activeBookingsCount ?? '—' }}</dd></div>
                  <div><dt class="text-ink-500">Đơn gần nhất</dt><dd class="font-num text-ink-900">{{ detail.latestOrderAt ? vnDateTimeString(detail.latestOrderAt) : '—' }}</dd></div>
                  <div><dt class="text-ink-500">Ngày tạo</dt><dd class="font-num text-ink-900">{{ vnDateTimeString(detail.createdAt) }}</dd></div>
                  <div class="min-w-0"><dt class="text-ink-500">Mã tài khoản</dt><dd class="break-all font-num text-xs text-ink-600">{{ detail.id }}</dd></div>
                </dl>
                <p v-if="detail.bookingSuspendedUntil" class="mt-2 text-xs text-danger-700">
                  Tạm khoá đặt lịch tới <span class="font-num">{{ vnDateTimeString(detail.bookingSuspendedUntil) }}</span>
                </p>
                <p v-if="detail.identityReviewedAt" class="mt-1 text-xs text-ink-500">
                  Danh tính duyệt lúc <span class="font-num">{{ vnDateTimeString(detail.identityReviewedAt) }}</span>
                </p>
                <!-- KYC links exist only while technician:verify remains granted. -->
                <div v-if="canReviewIdentity && detail.availableSections.kyc" class="mt-2">
                  <router-link to="/console/technicians?tab=customers" class="rounded-[var(--radius-sm)] border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:underline">Duyệt danh tính khách</router-link>
                </div>
              </section>

              <div class="divide-y divide-ink-100">
                <DirectorySection v-if="detail.availableSections.bookings" title="Lịch đặt gần đây" :count="detail.recentBookings?.length ?? 0" default-open data-testid="directory-section-bookings">
                  <ul v-if="detail.recentBookings?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="booking in shownRows(detail.recentBookings, 'bookings')" :key="booking.id" class="py-2" data-testid="directory-booking-row">
                      <span class="block truncate font-medium text-ink-800">{{ bookingRowText(booking).title }}</span>
                      <span class="block text-ink-500">{{ bookingRowText(booking).meta }}</span>
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có lịch gần đây.</p>
                  <button v-if="(detail.recentBookings?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('bookings')" data-testid="directory-more-bookings" @click="toggleRows('bookings')">{{ expandedLists.includes('bookings') ? 'Thu gọn' : `Xem thêm ${(detail.recentBookings?.length ?? 0) - DIRECTORY_ROWS_SHOWN} lịch` }}</button>
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.orders" title="Đơn sửa chữa" :count="detail.recentOrders?.length ?? 0" default-open data-testid="directory-section-orders">
                  <ul v-if="detail.recentOrders?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="order in shownRows(detail.recentOrders, 'orders')" :key="order.id" class="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="directory-order-row">
                      <div class="min-w-0">
                        <router-link :to="`/console/orders/${encodeURIComponent(order.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ orderRowText(order).title }}</router-link>
                        <span class="block text-ink-500">{{ orderRowText(order).meta }}</span>
                      </div>
                      <!-- V3 A02: each order row filters the queue by its own ID; opening the link creates nothing. -->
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
                </DirectorySection>

                <DirectorySection v-if="detail.availableSections.warranty" title="Bảo hành" :count="detail.warrantyClaims?.length ?? 0" default-open data-testid="directory-section-warranty">
                  <ul v-if="detail.warrantyClaims?.length" class="divide-y divide-ink-100 text-xs">
                    <li v-for="claim in shownRows(detail.warrantyClaims, 'warranty')" :key="claim.id" class="py-2" data-testid="directory-warranty-row">
                      <router-link :to="`/console/warranty/${encodeURIComponent(claim.id)}`" class="block truncate font-medium text-brand-700 hover:underline">{{ warrantyRowText(claim).title }}</router-link>
                      <span class="block text-ink-500">{{ warrantyRowText(claim).meta }}</span>
                      <DirectoryContextLine :context="claim.context" :can-open-order="detail.availableSections.orders" />
                    </li>
                  </ul>
                  <p v-else class="pb-2 text-xs text-ink-500">Chưa có phiếu bảo hành.</p>
                  <button v-if="(detail.warrantyClaims?.length ?? 0) > DIRECTORY_ROWS_SHOWN" type="button" class="mb-2 inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :aria-expanded="expandedLists.includes('warranty')" data-testid="directory-more-warranty" @click="toggleRows('warranty')">{{ expandedLists.includes('warranty') ? 'Thu gọn' : `Xem thêm ${(detail.warrantyClaims?.length ?? 0) - DIRECTORY_ROWS_SHOWN} phiếu` }}</button>
                </DirectorySection>

                <CustomerRiskSection v-if="canReadRisk" :customer-id="detail.id" />

                <DirectorySection v-if="detail.availableSections.reputation" title="Điểm uy tín" :summary="`${detail.reputationPoints} điểm`" data-testid="directory-section-reputation">
                  <template #action>
                    <router-link v-if="canOpenReputation" to="/console/reputation" class="inline-flex min-h-11 shrink-0 items-center text-xs font-medium text-brand-700 hover:underline">Trang điểm uy tín</router-link>
                  </template>
                  <p class="pb-2 font-num text-xs text-ink-700">{{ detail.reputationPoints }} điểm</p>
                </DirectorySection>
              </div>
            </template>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
