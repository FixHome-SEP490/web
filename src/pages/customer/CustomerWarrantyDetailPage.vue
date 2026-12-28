<script setup lang="ts">
// One warranty claim on its own page (PO 29/11/2026), followed live like a booking: the server announces every
// change of the claim, its visit, its photos and the technician's position, and this page reads again.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, CalendarClock, ExternalLink } from 'lucide-vue-next';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { FhButton, FhSkeleton, FhStatusPill, FhTimeline } from '../../components';
import BookingSessionPicker from '../../components/customer/BookingSessionPicker.vue';
import WarrantyClaimCard from '../../components/customer/WarrantyClaimCard.vue';
import { claimLineLabel, ordersApi, type WarrantyClaimView, type WarrantyCoverageRecord } from '../../api/orders.api';
import { getHttpStatus } from '../../api/client';
import { useCachedQuery } from '../../composables/useCachedQuery';
import { queryKeys } from '../../lib/query-keys';
import { onResync, whileOffline } from '../../services/live-updates';
import { getSupportErrorMessage } from '../console/support-cases.utils';
import type { BookingSlot, SessionOption } from '../../utils/booking-session';
import { formatDateTimeVN } from '../../utils/formatters';
import { claimDisplayMeta, claimToneToPillStatus } from '../../utils/warranty-claim';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import { warrantyTimelineSteps } from '../../utils/warranty-timeline';

const route = useRoute();
const queryClient = useQueryClient();
const claimId = computed(() => String(route.params.claimId));

// The key sits under ['warranty'], which the live-update layer already refreshes when a claim of an order changes.
const { data: claim, loading, error, refetch, setData } = useCachedQuery<WarrantyClaimView>({
  key: () => queryKeys.warranty.claim(claimId.value),
  fetch: () => ordersApi.getWarrantyClaim(claimId.value),
  structuralSharing: false,
});

// Slow poll only while the socket is down, and once when it is back (changes meanwhile were not heard).
const stopOffline = whileOffline(() => void refetch(), 15_000);
const stopResync = onResync(() => void refetch());
onBeforeUnmount(() => {
  stopOffline();
  stopResync();
});

// Removed, or another account's claim (an old notification, a shared link): asking again cannot help.
const gone = computed(() => [403, 404].includes(getHttpStatus(error.value) ?? 0));

const steps = computed(() => (claim.value ? warrantyTimelineSteps(claim.value) : []));
const session = computed(() => (claim.value ? chosenSessionLabel(claim.value) : ''));
const statusMeta = computed(() => (claim.value ? claimDisplayMeta(claim.value) : null));
const orderCoverages = ref<WarrantyCoverageRecord[]>([]);
watch(
  () => claim.value?.serviceOrderId,
  async (orderId) => {
    if (!orderId) {
      orderCoverages.value = [];
      return;
    }
    try {
      const rows = await ordersApi.getOrderWarranties(orderId);
      orderCoverages.value = Array.isArray(rows) ? rows : [];
    } catch {
      /* keep silent if coverages endpoint is unavailable */
    }
  },
  { immediate: true },
);
const coverageLabel = computed(() => (claim.value ? claimLineLabel(claim.value, orderCoverages.value) : undefined));

// Moving the visit: the same free calendar as when filing, leaving the claim's own session out.
const moving = ref(false);
const sessions = ref<SessionOption[]>([]);
const pick = ref<{ date: string; slot: BookingSlot } | null>(null);
const slotsLoading = ref(false);
const saving = ref(false);
const moveError = ref('');

async function openMove() {
  if (!claim.value) return;
  moving.value = true;
  pick.value = null;
  moveError.value = '';
  slotsLoading.value = true;
  try {
    sessions.value = (await ordersApi.getWarrantySlots(claim.value.serviceOrderId, claim.value.id)).sessions;
  } catch (reason) {
    moveError.value = getSupportErrorMessage(reason, 'Chưa tải được lịch của kỹ thuật viên. Vui lòng thử lại.');
  } finally {
    slotsLoading.value = false;
  }
}

async function confirmMove() {
  if (!claim.value || !pick.value || saving.value) return;
  saving.value = true;
  moveError.value = '';
  try {
    const updated = await ordersApi.rescheduleWarrantyClaim(claim.value.id, pick.value);
    setData({ ...claim.value, ...updated, order: claim.value.order });
    moving.value = false;
    toast.success('Đã đổi lịch bảo hành. Kỹ thuật viên đã được báo.');
    void queryClient.invalidateQueries({ queryKey: queryKeys.warranty.all, refetchType: 'none' });
  } catch (reason) {
    moveError.value = getSupportErrorMessage(reason, 'Chưa đổi được lịch. Vui lòng chọn buổi khác.');
    // The session may have been taken a moment ago.
    void openMove();
  } finally {
    saving.value = false;
  }
}

const onCardUpdated = (updated: WarrantyClaimView) => {
  if (claim.value) setData({ ...claim.value, ...updated, order: claim.value.order });
};
</script>

<template>
  <div class="w-full space-y-5 pb-12" data-testid="customer-warranty-detail">
    <!-- Top bar: back link on left, original order shortcut on right -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <router-link
        to="/app/warranties"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg text-sm font-medium text-ink-600 transition-colors hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 whitespace-nowrap"
      >
        <ArrowLeft :size="16" aria-hidden="true" /> Bảo hành
      </router-link>

      <router-link
        v-if="claim?.order"
        :to="`/app/orders/${claim.order.id}`"
        class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 text-xs sm:text-sm font-semibold text-brand-700 shadow-2xs transition-colors hover:border-brand-200 hover:bg-brand-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 whitespace-nowrap"
        data-testid="warranty-order-link"
      >
        Xem đơn gốc <span class="font-num">#{{ claim.order.code }}</span> <ExternalLink :size="14" aria-hidden="true" />
      </router-link>
    </div>

    <!-- Loading: 2-column shape mirroring Customer detail layout -->
    <div v-if="loading" class="animate-slide-up-delay-1 space-y-5" aria-busy="true" aria-label="Đang tải yêu cầu bảo hành">
      <div class="rounded-2xl border border-ink-200 bg-white p-5 sm:p-6 space-y-3">
        <FhSkeleton width="45%" height="26px" />
        <FhSkeleton width="30%" height="16px" />
        <FhSkeleton width="65%" height="44px" rounded="md" />
      </div>
      <div class="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(20rem,1fr)] lg:items-start">
        <div class="rounded-2xl border border-ink-200 bg-white p-5 sm:p-6 space-y-3">
          <FhSkeleton width="40%" height="20px" />
          <FhSkeleton height="18px" :count="4" />
        </div>
        <div class="rounded-2xl border border-ink-200 bg-white p-5 sm:p-6 space-y-3">
          <FhSkeleton width="35%" height="20px" />
          <FhSkeleton height="22px" :count="3" />
        </div>
      </div>
    </div>

    <section
      v-else-if="gone && !claim"
      role="status"
      class="animate-slide-up-delay-1 flex flex-col items-center gap-3 rounded-2xl border border-ink-200 bg-white px-6 py-12 text-center shadow-(--shadow-e1)"
      data-testid="customer-warranty-gone"
    >
      <h1 class="text-base font-semibold text-ink-900 text-balance">Không tìm thấy yêu cầu bảo hành này</h1>
      <p class="text-sm text-ink-600 text-pretty">Yêu cầu không còn hoặc không thuộc tài khoản đang đăng nhập. Bạn xem các yêu cầu của mình ở mục Bảo hành.</p>
      <router-link
        to="/app/warranties"
        class="inline-flex h-11 items-center rounded-xl border border-ink-200 bg-white px-4 text-sm font-semibold text-brand-700 whitespace-nowrap hover:bg-brand-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >Về danh sách bảo hành</router-link>
    </section>

    <section
      v-else-if="error && !claim"
      role="alert"
      class="animate-slide-up-delay-1 flex flex-col items-center gap-3 rounded-2xl border border-danger-200 bg-white p-6 text-center shadow-(--shadow-e1)"
    >
      <p class="text-sm text-danger-700">Không tải được yêu cầu bảo hành.</p>
      <FhButton variant="secondary" size="sm" @click="refetch()">Thử lại</FhButton>
    </section>

    <template v-else-if="claim">
      <!-- Hero summary card: clean white header with small custom warranty artwork (no border box or gradient wash) -->
      <header class="animate-slide-up-delay-1 overflow-hidden rounded-2xl border border-ink-200/80 bg-white shadow-(--shadow-e1)">
        <div class="px-5 py-4 sm:px-6 sm:py-5" :class="{ 'border-b border-ink-100': session || claim.technician }">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex min-w-0 flex-1 items-center gap-3.5">
              <img
                :src="'/images/ui/customer-warranty-badge.jpg'"
                alt=""
                aria-hidden="true"
                class="h-12 w-12 shrink-0 object-contain select-none pointer-events-none sm:h-14 sm:w-14"
              />
              <div class="min-w-0 flex-1">
                <h1 class="text-[19px] font-bold text-ink-900 text-balance leading-snug tracking-tight sm:text-[22px]">
                  {{ claim.order?.serviceName || 'Yêu cầu bảo hành' }}
                </h1>
                <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-500 sm:text-[13px]">
                  <span v-if="claim.order" class="font-num font-medium text-ink-600 whitespace-nowrap">#{{ claim.order.code }}</span>
                  <span v-if="claim.order" aria-hidden="true">·</span>
                  <span>Gửi <span class="font-num whitespace-nowrap">{{ formatDateTimeVN(claim.submittedAt) }}</span></span>
                  <template v-if="claim.resolvedAt">
                    <span aria-hidden="true">·</span>
                    <span>Hoàn tất <span class="font-num whitespace-nowrap">{{ formatDateTimeVN(claim.resolvedAt) }}</span></span>
                  </template>
                </p>
              </div>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-2">
              <FhStatusPill v-if="statusMeta" :status="claimToneToPillStatus(statusMeta.tone)" :label="statusMeta.label" />
              <span
                v-if="claim.submittedAfterExpiry"
                class="inline-flex h-[24px] items-center rounded-[var(--radius-sm)] border border-ink-200 bg-ink-50 px-2 text-xs font-medium text-ink-700 whitespace-nowrap"
              >
                Sau hạn bảo hành
              </span>
            </div>
          </div>
        </div>

        <!-- Compact 2-column Appointment & Technician strip -->
        <div v-if="session || claim.technician" class="bg-ink-25/70 px-5 py-3.5 sm:px-6 space-y-3">
          <div class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-center">
            <section v-if="session" class="flex items-center justify-between gap-3" data-testid="warranty-schedule">
              <div class="flex min-w-0 items-center gap-2.5">
                <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-ink-200 bg-white text-brand-600">
                  <CalendarClock :size="18" aria-hidden="true" />
                </div>
                <div class="min-w-0">
                  <p class="text-xs font-medium text-ink-500">Buổi hẹn kiểm tra</p>
                  <p class="font-num text-sm font-semibold text-ink-900 truncate">{{ session }}</p>
                </div>
              </div>
              <FhButton v-if="claim.canReschedule && !moving" variant="secondary" size="sm" data-testid="warranty-reschedule" @click="openMove">
                Đổi lịch
              </FhButton>
            </section>

            <div v-if="claim.technician" class="flex min-w-0 items-center gap-2.5">
              <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                {{ claim.technician.fullName.charAt(0) }}
              </div>
              <div class="min-w-0">
                <p class="text-xs font-medium text-ink-500">Kỹ thuật viên phụ trách</p>
                <p class="text-sm font-semibold text-ink-900 truncate">{{ claim.technician.fullName }}</p>
              </div>
            </div>
          </div>

          <div v-if="session && moving" class="space-y-3 rounded-xl border border-ink-200/80 bg-white p-4">
            <p v-if="slotsLoading" class="text-sm text-ink-500">Đang tải lịch của kỹ thuật viên…</p>
            <BookingSessionPicker v-else v-model="pick" :sessions="sessions" busy-hint="Thợ đã có lịch buổi này" compact />
            <p v-if="moveError" role="alert" class="text-sm text-danger-700">{{ moveError }}</p>
            <div class="flex gap-2.5">
              <FhButton variant="secondary" size="md" :disabled="saving" @click="moving = false">Hủy</FhButton>
              <FhButton variant="primary" size="md" :loading="saving" :disabled="!pick || saving" data-testid="warranty-reschedule-confirm" @click="confirmMove">
                Xác nhận đổi lịch
              </FhButton>
            </div>
          </div>
        </div>
      </header>

      <!-- 2-column responsive workspace matching CustomerOrderDetailPage -->
      <div class="animate-slide-up-delay-2 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(20rem,1fr)]">
        <div class="min-w-0 space-y-5">
          <WarrantyClaimCard :claim="claim" :coverage-label="coverageLabel" :coverages="orderCoverages" hide-header @updated="onCardUpdated" />
        </div>

        <section
          class="rounded-2xl border border-ink-200/80 bg-white p-4 shadow-(--shadow-e1) sm:p-5 lg:sticky lg:top-20"
          aria-label="Tiến trình bảo hành"
          data-testid="warranty-timeline"
        >
          <h2 class="mb-3.5 text-sm font-semibold text-ink-900">Tiến trình</h2>
          <FhTimeline :steps="steps" />
        </section>
      </div>
    </template>
  </div>
</template>
