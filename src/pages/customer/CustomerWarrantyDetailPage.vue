<script setup lang="ts">
// One warranty claim on its own page (PO 29/11/2026), followed live like a booking: the server announces every
// change of the claim, its visit, its photos and the technician's position, and this page reads again.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, CalendarClock, ExternalLink, ShieldCheck, User } from 'lucide-vue-next';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { FhButton, FhSkeleton, FhTimeline } from '../../components';
import BookingSessionPicker from '../../components/customer/BookingSessionPicker.vue';
import WarrantyClaimCard from '../../components/customer/WarrantyClaimCard.vue';
import { describeCoverage, ordersApi, type WarrantyClaimView, type WarrantyCoverageRecord } from '../../api/orders.api';
import { useCachedQuery } from '../../composables/useCachedQuery';
import { queryKeys } from '../../lib/query-keys';
import { onResync, whileOffline } from '../../services/live-updates';
import { getSupportErrorMessage } from '../console/support-cases.utils';
import type { BookingSlot, SessionOption } from '../../utils/booking-session';
import { claimDisplayMeta, warrantyClaimToneClasses } from '../../utils/warranty-claim';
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
const coverageLabel = computed(() => {
  const cov = orderCoverages.value.find((item) => item.id === claim.value?.warrantyCoverageId);
  return cov ? describeCoverage(cov).itemDescription : undefined;
});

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
  <div class="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6" data-testid="customer-warranty-detail">
    <router-link
      to="/app/warranties"
      class="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-sm font-medium text-ink-600 transition-colors hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <ArrowLeft :size="16" aria-hidden="true" /> Bảo hành
    </router-link>

    <FhSkeleton v-if="loading" class="h-64 w-full rounded-2xl" />
    <p v-else-if="error && !claim" role="alert" class="rounded-2xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">
      Không tải được yêu cầu bảo hành.
      <button type="button" class="font-semibold underline" @click="refetch()">Thử lại</button>
    </p>

    <template v-else-if="claim">
      <!-- Hero summary card -->
      <header class="overflow-hidden rounded-2xl border border-ink-200/90 bg-white shadow-2xs">
        <div class="relative overflow-hidden bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-5 sm:px-6">
          <div
            class="pointer-events-none select-none absolute inset-y-0 right-0 flex w-24 items-center justify-center overflow-hidden opacity-30 sm:w-36 sm:opacity-90"
            aria-hidden="true"
          >
            <img
              :src="'/images/ui/warranty-shield.png'"
              alt=""
              class="h-20 w-20 object-contain object-center p-1.5 sm:h-28 sm:w-28"
              loading="lazy"
            />
          </div>

          <div class="relative z-10 flex flex-col gap-3 pr-16 sm:pr-36">
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="statusMeta"
                class="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap"
                :class="warrantyClaimToneClasses[statusMeta.tone]"
              >
                <ShieldCheck :size="13" aria-hidden="true" />
                {{ statusMeta.label }}
              </span>
              <span
                v-if="claim.submittedAfterExpiry"
                class="inline-flex h-6 items-center rounded-full bg-warning-50 px-2.5 text-xs font-medium text-warning-800 whitespace-nowrap"
              >
                Gửi sau hạn bảo hành
              </span>
              <!-- Warranty and its order link to each other -->
              <router-link
                v-if="claim.order"
                :to="`/app/orders/${claim.order.id}`"
                class="inline-flex h-7 items-center gap-1.5 rounded-full border border-ink-200 bg-white/95 px-3 text-xs font-semibold text-brand-700 shadow-2xs transition-colors hover:border-brand-200 hover:bg-brand-50/60"
                data-testid="warranty-order-link"
              >
                Xem đơn gốc <span class="font-num">#{{ claim.order.code }}</span> <ExternalLink :size="12" aria-hidden="true" />
              </router-link>
            </div>

            <div class="space-y-1">
              <h1 class="text-2xl font-bold tracking-tight text-ink-900 text-balance sm:text-[26px]">Yêu cầu bảo hành</h1>
              <p v-if="claim.technician" class="inline-flex items-center gap-1.5 text-sm text-ink-600">
                <User :size="15" class="text-ink-400" aria-hidden="true" />
                <span>Kỹ thuật viên phụ trách: <strong class="font-medium text-ink-900">{{ claim.technician.fullName }}</strong></span>
              </p>
            </div>
          </div>
        </div>

        <!-- Appointment bar -->
        <section
          v-if="session"
          class="border-t border-ink-100 bg-ink-25/70 px-5 py-3.5 sm:px-6 space-y-3"
          data-testid="warranty-schedule"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
                <CalendarClock :size="20" aria-hidden="true" />
              </div>
              <div>
                <p class="text-xs font-medium text-ink-500">Buổi hẹn kiểm tra</p>
                <p class="font-num text-base font-semibold text-ink-900">{{ session }}</p>
              </div>
            </div>
            <FhButton v-if="claim.canReschedule && !moving" variant="secondary" size="md" data-testid="warranty-reschedule" @click="openMove">
              Đổi lịch
            </FhButton>
          </div>
          <div v-if="moving" class="space-y-3 rounded-xl border border-ink-200/80 bg-white p-4">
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
        </section>
      </header>

      <!-- 2-column responsive workspace: details & actions first on mobile/left, timeline on right -->
      <div class="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div class="space-y-5 lg:col-span-7">
          <WarrantyClaimCard :claim="claim" :coverage-label="coverageLabel" @updated="onCardUpdated" />
        </div>

        <section
          class="rounded-2xl border border-ink-200/90 bg-white p-5 shadow-2xs sm:p-6 lg:sticky lg:top-6 lg:col-span-5"
          aria-label="Tiến trình bảo hành"
          data-testid="warranty-timeline"
        >
          <h2 class="mb-4 text-base font-semibold text-ink-900">Tiến trình</h2>
          <FhTimeline :steps="steps" />
        </section>
      </div>
    </template>
  </div>
</template>
