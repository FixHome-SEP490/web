<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { CalendarClock, Camera, Check, ChevronRight, ClipboardCheck, CircleCheck, MapPin, MapPinCheck, Navigation, ShieldCheck, User } from 'lucide-vue-next';
import { ConsoleTabs, FhButton, FhEmptyState, FhPagination, FhSkeleton } from '../../components';
import TechnicianWarrantyActionModal, {
  type WarrantyActionMode,
} from '../../components/technician/TechnicianWarrantyActionModal.vue';
import WarrantyContactActions from '../../components/technician/WarrantyContactActions.vue';
import { warrantyClaimsApi, type StaffWarrantyClaim } from '../../api/warranty-claims.api';
import { getSupportErrorMessage } from '../console/support-cases.utils';
import { checkInClaim } from '../../composables/useWarrantyCheckIn';
import type { PageResult } from '../../api/paging';
import { usePagedList } from '../../composables/usePagedList';
import { useQueryChoice } from '../../composables/useQueryState';
import { useCacheUpdates } from '../../composables/useCachedQuery';
import { affectedBy, queryKeys } from '../../lib/query-keys';
import { vnDateString } from '../../utils/vn-time';
import { canDepartNow } from '../../utils/booking-session';
import { formatDateTimeVN } from '../../utils/formatters';
import { chosenSessionLabel } from '../../utils/warranty-schedule';
import WarrantyNextStep from '../../components/WarrantyNextStep.vue';
import {
  TECHNICIAN_TODO_STATUSES,
  proposeNotice,
  technicianClaimDisplayMeta,
  technicianNextStep,
  warrantyClaimToneClasses,
} from '../../utils/warranty-claim';

const PAGE_SIZE = 20;
// Same pills as the jobs page: everything, or one group. Groups keep their order inside "all".
// In the address (`?tab=todo`), so the shortcut and the menu badge open the claims they count.
const activeTab = useQueryChoice<'all' | 'todo' | 'waiting' | 'closed'>('tab', ['all', 'todo', 'waiting', 'closed'], 'all');

// Waiting to be taken first, then the nearest inspection, then the repairs under way.
const todoRank = { submitted: 0, accepted: 1, in_progress: 2 } as Record<string, number>;
const todoOrder = (a: StaffWarrantyClaim, b: StaffWarrantyClaim) =>
  todoRank[a.status] - todoRank[b.status] ||
  String(a.visit?.scheduledAt ?? a.submittedAt).localeCompare(String(b.visit?.scheduledAt ?? b.submittedAt));

/**
 * Every claim to act on, wherever it sits in the full list: an old repair still under way must not hide behind twenty
 * newer closed claims. The server filters one status at a time (100 rows at most), so the pages are cut here.
 */
async function listTodo(page: number, pageSize: number): Promise<PageResult<StaffWarrantyClaim>> {
  const lists = await Promise.all(
    TECHNICIAN_TODO_STATUSES.map((status) => warrantyClaimsApi.listMine({ page: 1, pageSize: 100, status })),
  );
  const all = lists.flatMap((list) => list.items).sort(todoOrder);
  return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length, page, pageSize };
}

// Server pages of 20; the groups below sort the claims on the current page.
const {
  page,
  items: claims,
  total,
  loading,
  error,
  load,
  prefetch,
} = usePagedList<StaffWarrantyClaim>({
  key: () => queryKeys.warranty.technicianClaims(activeTab.value === 'todo' ? { group: 'todo' } : {}),
  pageSize: PAGE_SIZE,
  fetch: (p, pageSize) => (activeTab.value === 'todo' ? listTodo(p, pageSize) : warrantyClaimsApi.listMine({ page: p, pageSize })),
});
const loadError = computed(() =>
  error.value ? getSupportErrorMessage(error.value, 'Không thể tải danh sách bảo hành. Vui lòng thử lại.') : '',
);
const notice = ref<{ type: 'success' | 'error'; text: string } | null>(null);
const busyId = ref('');

const modalClaim = ref<StaffWarrantyClaim | null>(null);
const modalMode = ref<WarrantyActionMode | null>(null);

const groups = computed(() => [
  {
    key: 'todo' as const,
    title: 'Cần xử lý',
    items: claims.value.filter((c) => (TECHNICIAN_TODO_STATUSES as readonly string[]).includes(c.status)).sort(todoOrder),
  },
  {
    key: 'waiting' as const,
    title: 'Đang chờ phản hồi',
    items: claims.value.filter((c) => ['inspected', 'awaiting_customer', 'disputed'].includes(c.status)),
  },
  {
    key: 'closed' as const,
    title: 'Đã đóng',
    items: claims.value.filter((c) => ['resolved', 'rejected'].includes(c.status)),
  },
]);

// No counts: the list is paged by the server, so a count would only cover this page (the menu badge counts what to act on).
const tabs = computed(() => [
  { key: 'all' as const, label: 'Tất cả' },
  ...groups.value.map((group) => ({ key: group.key, label: group.title })),
]);
const rows = computed(() =>
  groups.value.filter((group) => activeTab.value === 'all' || group.key === activeTab.value).flatMap((group) => group.items),
);

const cache = useCacheUpdates();
const router = useRouter();
const openDetail = (claim: StaffWarrantyClaim) => router.push({ name: 'tech-warranty-detail', params: { id: claim.id } });

function replace(updated: StaffWarrantyClaim) {
  cache.markChanged(affectedBy.warrantyChange);
  const index = claims.value.findIndex((c) => c.id === updated.id);
  if (updated.technician === null && index >= 0) {
    // Handed back to the manager: it no longer belongs to this technician.
    claims.value.splice(index, 1);
    total.value = Math.max(0, total.value - 1);
  } else if (index >= 0) {
    claims.value[index] = updated;
  }
}

function openModal(claim: StaffWarrantyClaim, mode: WarrantyActionMode) {
  notice.value = null;
  modalClaim.value = claim;
  modalMode.value = mode;
}

/** A new part was recorded inside the completion form: the form stays open with the claim as it is now. */
function onPartReplaced(updated: StaffWarrantyClaim) {
  replace(updated);
  if (modalClaim.value?.id === updated.id) modalClaim.value = updated;
}

function onDone(updated: StaffWarrantyClaim) {
  const mode = modalMode.value;
  replace(updated);
  modalClaim.value = null;
  modalMode.value = null;
  notice.value = {
    type: 'success',
    text:
      mode === 'propose'
        ? proposeNotice(updated)
        : 'Đã cập nhật yêu cầu bảo hành.',
  };
}

async function depart(claim: StaffWarrantyClaim) {
  if (busyId.value) return;
  busyId.value = claim.id;
  notice.value = null;
  try {
    await warrantyClaimsApi.depart(claim.id);
    replace(await warrantyClaimsApi.get(claim.id));
    notice.value = { type: 'success', text: 'Đã báo khách bạn đang di chuyển.' };
  } catch (reason) {
    notice.value = { type: 'error', text: getSupportErrorMessage(reason, 'Chưa bắt đầu di chuyển được. Vui lòng thử lại.') };
  } finally {
    busyId.value = '';
  }
}

async function checkIn(claim: StaffWarrantyClaim) {
  if (busyId.value) return;
  busyId.value = claim.id;
  notice.value = null;
  try {
    const updated = await checkInClaim(claim);
    replace(updated);
    const updatedProof = updated.visit?.proof;
    if (updatedProof?.proofRequired && !updatedProof.arrivalVerifiedAt) {
      notice.value = {
        type: 'error',
        text: updatedProof.arrivalResult === 'low_accuracy'
          ? 'Tín hiệu GPS chưa đủ chính xác. Vui lòng thử lại.'
          : 'Bạn chưa ở gần địa chỉ bảo hành. Hãy đến gần hơn rồi thử lại.',
      };
    } else {
      notice.value = { type: 'success', text: 'Đã xác nhận bạn có mặt tại nơi kiểm tra.' };
    }
  } catch (reason) {
    notice.value = {
      type: 'error',
      text: getSupportErrorMessage(reason, 'Chưa xác nhận được kết quả. Vui lòng tải lại danh sách trước khi thực hiện lại.'),
    };
  } finally {
    busyId.value = '';
  }
}

const meta = (claim: StaffWarrantyClaim) => technicianClaimDisplayMeta(claim);
const checkedIn = (claim: StaffWarrantyClaim) => claim.visit?.status === 'checked_in';
const hasProof = (claim: StaffWarrantyClaim) => !!claim.visit?.proof?.proofRequired;
const appointmentLabel = (claim: StaffWarrantyClaim) =>
  chosenSessionLabel(claim) || (claim.visit?.scheduledAt ? formatDateTimeVN(claim.visit.scheduledAt) : '');
const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2';

</script>

<template>
  <div class="w-full mx-auto space-y-5">
    <header class="relative overflow-hidden rounded-2xl border border-ink-200/85 bg-white px-5 py-4 sm:px-6 sm:py-5 animate-slide-up">
      <div
        class="pointer-events-none select-none absolute inset-y-0 right-0 w-24 sm:w-36 flex items-center justify-center overflow-hidden opacity-35 sm:opacity-95"
        aria-hidden="true"
      >
        <div class="absolute inset-0 bg-gradient-to-l from-brand-50/90 via-brand-50/35 to-transparent" />
        <img
          :src="'/images/ui/warranty-shield.png'"
          alt=""
          data-testid="tech-warranty-header-artwork"
          class="relative h-20 w-20 sm:h-28 sm:w-28 object-contain object-center p-2"
          loading="lazy"
        />
      </div>
      <div class="relative z-10 flex items-center justify-between gap-3 pr-20 sm:pr-36">
        <div class="min-w-0 space-y-0.5">
          <h1 class="text-2xl font-bold text-ink-900 tracking-tight">Bảo hành</h1>
          <p class="text-xs sm:text-sm text-ink-600">Tiếp nhận lịch kiểm tra và xử lý các yêu cầu bảo hành từ khách hàng. Nếu không đến được hoặc không khắc phục được, hãy mở yêu cầu để báo lý do kèm ảnh.</p>
        </div>
      </div>
    </header>

    <Transition name="fh-fade-slide">
      <p
        v-if="notice"
        :role="notice.type === 'success' ? 'status' : 'alert'"
        class="p-3.5 rounded-xl text-sm border"
        :class="notice.type === 'success' ? 'bg-success-50 border-success-200 text-success-800' : 'bg-danger-50 border-danger-200 text-danger-700'"
      >
        {{ notice.text }}
      </p>
    </Transition>

    <!-- Filter pills with sliding active pill -->
    <ConsoleTabs
      v-if="activeTab !== 'all' || claims.length > 0"
      v-model="activeTab"
      variant="pill"
      aria-label="Lọc yêu cầu bảo hành"
      class="animate-slide-up-delay-1"
      :tabs="tabs.map((tab) => ({
        key: tab.key,
        label: tab.label,
        testId: `warranty-tab-${tab.key}`,
      }))"
    />

    <div v-if="loading" class="bg-white rounded-2xl border border-ink-200 divide-y divide-ink-100" aria-busy="true" aria-label="Đang tải yêu cầu bảo hành">
      <div v-for="i in 2" :key="i" class="p-5 sm:p-6 space-y-3">
        <FhSkeleton width="40%" height="16px" />
        <FhSkeleton width="70%" height="20px" />
        <FhSkeleton width="90%" height="16px" />
        <div class="flex justify-end"><FhSkeleton width="120px" height="40px" rounded="md" /></div>
      </div>
    </div>

    <div
      v-else-if="loadError"
      role="alert"
      class="p-4 rounded-2xl bg-danger-50 border border-danger-200 text-sm text-danger-700 flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ loadError }}</span>
      <FhButton variant="secondary" size="sm" class="h-10" @click="load">Thử lại</FhButton>
    </div>

    <FhEmptyState
      v-else-if="claims.length === 0 && activeTab === 'all'"
      illustration="/images/ui/booking-confirmed.png"
      title="Chưa có yêu cầu bảo hành"
      description="Chất lượng thi công của bạn rất tốt! Yêu cầu bảo hành cho các ca sửa đã hoàn thành sẽ hiện ở đây."
    />

    <template v-else>
      <p v-if="!rows.length" class="animate-slide-up-delay-2 text-center py-10 px-6 bg-white rounded-2xl border border-ink-200 text-sm text-ink-500">
        Không có yêu cầu bảo hành ở mục này.
      </p>

      <!-- One surface, one row per claim -->
      <ul v-else class="animate-slide-up-delay-2 bg-white rounded-2xl border border-ink-200 divide-y divide-ink-100 overflow-hidden shadow-2xs">
        <li
          v-for="(claim, idx) in rows"
          :key="claim.id"
          class="animate-slide-up p-5 sm:p-6 hover:bg-brand-50/20 transition-colors cursor-pointer text-sm"
          :style="{ animationDelay: `${Math.min(idx, 5) * 35}ms` }"
          :data-testid="`warranty-claim-${claim.id}`"
          @click="openDetail(claim)"
        >
          <div class="flex gap-3">
            <div class="flex-1 min-w-0 space-y-3">
              <div class="space-y-2">
                <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <span class="font-num font-semibold text-ink-600 whitespace-nowrap">#{{ claim.order.code }}</span>
                  <span
                    class="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-semibold whitespace-nowrap"
                    :class="warrantyClaimToneClasses[meta(claim).tone]"
                  >{{ meta(claim).label }}</span>
                  <span v-if="claim.submittedAfterExpiry" class="inline-flex items-center h-6 px-2.5 rounded-full bg-warning-50 text-xs font-medium text-warning-800 whitespace-nowrap">Gửi sau hạn</span>
                  <span v-if="appointmentLabel(claim)" class="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-brand-50 text-xs font-medium text-brand-700 font-num whitespace-nowrap">
                    <CalendarClock :size="12" aria-hidden="true" />
                    {{ appointmentLabel(claim) }}
                  </span>
                  <span class="text-xs text-ink-500 whitespace-nowrap">Gửi {{ vnDateString(claim.submittedAt) }}</span>
                  <button
                    type="button"
                    class="ml-auto w-9 h-9 -my-1 -mr-2 rounded-xl text-ink-400 hover:bg-ink-100 hover:text-ink-700 flex items-center justify-center shrink-0"
                    :class="focusRing"
                    :aria-label="`Xem chi tiết bảo hành đơn ${claim.order.code}`"
                    @click.stop="openDetail(claim)"
                  >
                    <ChevronRight :size="20" aria-hidden="true" />
                  </button>
                </div>
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand-100 bg-brand-50/80 text-brand-600">
                    <ShieldCheck :size="18" aria-hidden="true" />
                  </div>
                  <h3 class="font-semibold text-base sm:text-lg text-ink-900 text-balance">{{ claim.order.serviceName || 'Bảo hành dịch vụ' }}</h3>
                </div>
                <div class="flex flex-col sm:flex-row sm:items-center gap-x-4 gap-y-1 text-sm">
                  <p class="flex items-center gap-1.5 text-ink-900 font-medium">
                    <User :size="14" class="shrink-0 text-ink-400" aria-hidden="true" />
                    <span>{{ claim.order.customerName }}</span>
                    <span v-if="claim.order.customerPhone" class="font-num font-normal text-ink-500 whitespace-nowrap">· {{ claim.order.customerPhone }}</span>
                  </p>
                  <p class="flex items-start gap-1.5 text-ink-600 min-w-0">
                    <MapPin :size="14" class="mt-0.5 shrink-0 text-ink-400" aria-hidden="true" />
                    <span class="text-pretty">{{ claim.order.addressSummary }}</span>
                  </p>
                </div>
              </div>
              <WarrantyNextStep :step="technicianNextStep(claim)" compact />
              <!-- What the customer reported, set apart cleanly without thick left border -->
              <div class="rounded-xl bg-ink-50/80 border border-ink-200/70 px-3.5 py-2.5">
                <p class="text-xs font-medium text-ink-500">Khách mô tả</p>
                <p class="mt-0.5 line-clamp-2 text-ink-800 text-pretty">{{ claim.description }}</p>
              </div>
            </div>
          </div>

          <!-- One action row: the next step on the left, ways to reach the customer on the right -->
          <div class="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-ink-100 pt-4">
            <div class="flex flex-wrap items-center gap-2">
              <template v-if="claim.status === 'submitted'">
                <p v-if="claim.customerSlotRequired" class="text-sm text-ink-600" data-testid="tech-waiting-customer-slot">Đang chờ khách chọn buổi hẹn mới.</p>
                <FhButton v-else variant="primary" size="sm" class="h-10" @click.stop="openModal(claim, 'accept')"><Check :size="16" aria-hidden="true" /> Nhận yêu cầu</FhButton>
              </template>
              <template v-else-if="claim.status === 'accepted'">
                <template v-if="hasProof(claim)">
                  <template v-if="!claim.visit?.proof?.enRouteAt">
                    <FhButton v-if="!claim.preferredSlot" variant="secondary" size="sm" class="h-10" :disabled="!!busyId" @click.stop="openModal(claim, 'reschedule')"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch</FhButton>
                    <FhButton variant="primary" size="sm" class="h-10" :loading="busyId === claim.id" :disabled="!!busyId || !canDepartNow(claim.visit?.proof?.departAvailableAt)" :title="canDepartNow(claim.visit?.proof?.departAvailableAt) ? undefined : `Được xuất phát từ ${formatDateTimeVN(claim.visit!.proof!.departAvailableAt!)}`" @click.stop="depart(claim)"><Navigation :size="16" aria-hidden="true" /> Bắt đầu di chuyển</FhButton>
                  </template>
                  <template v-else-if="!claim.visit?.proof?.arrivalVerifiedAt">
                    <FhButton v-if="!claim.preferredSlot" variant="secondary" size="sm" class="h-10" :disabled="!!busyId" @click.stop="openModal(claim, 'reschedule')"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch</FhButton>
                    <FhButton variant="primary" size="sm" class="h-10" :loading="busyId === claim.id" :disabled="!!busyId" @click.stop="checkIn(claim)"><MapPinCheck :size="16" aria-hidden="true" /> Xác nhận đã đến nơi</FhButton>
                  </template>
                  <FhButton v-else-if="!checkedIn(claim) || (claim.visit?.proof?.beforeCount ?? 0) < 1" variant="primary" size="sm" class="h-10" @click.stop="openDetail(claim)"><Camera :size="16" aria-hidden="true" /> {{ !checkedIn(claim) ? 'Xác minh khuôn mặt' : 'Chụp ảnh hiện trường' }}</FhButton>
                  <FhButton v-else variant="primary" size="sm" class="h-10" @click.stop="openModal(claim, 'propose')"><ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra</FhButton>
                </template>
                <template v-else>
                  <FhButton v-if="!checkedIn(claim) && !claim.preferredSlot" variant="secondary" size="sm" class="h-10" :disabled="!!busyId" @click.stop="openModal(claim, 'reschedule')"><CalendarClock :size="16" aria-hidden="true" /> Đổi lịch</FhButton>
                  <FhButton
                    v-if="!checkedIn(claim)"
                    variant="primary"
                    size="sm"
                    class="h-10"
                    :loading="busyId === claim.id"
                    :disabled="!!busyId"
                    @click.stop="checkIn(claim)"
                  ><MapPinCheck :size="16" aria-hidden="true" /> Đã đến nơi</FhButton>
                  <FhButton v-else variant="primary" size="sm" class="h-10" @click.stop="openModal(claim, 'propose')"><ClipboardCheck :size="16" aria-hidden="true" /> Gửi kết luận kiểm tra</FhButton>
                </template>
              </template>
              <FhButton
                v-if="claim.status === 'in_progress' && hasProof(claim) && (claim.visit?.proof?.afterCount ?? 0) < 1"
                variant="primary"
                size="sm"
                class="h-10"
                @click.stop="openDetail(claim)"
              >
                <Camera :size="16" aria-hidden="true" /> Chụp ảnh sau & hoàn tất
              </FhButton>
              <FhButton
                v-else-if="claim.status === 'in_progress'"
                variant="primary"
                size="sm"
                class="h-10"
                @click.stop="openModal(claim, 'complete')"
              >
                <CircleCheck :size="16" aria-hidden="true" /> Báo đã bảo hành xong
              </FhButton>
            </div>
            <WarrantyContactActions :claim="claim" class="ml-auto" />
          </div>
        </li>
      </ul>
      <FhPagination v-model:page="page" :page-size="PAGE_SIZE" :total="total" :disabled="loading" @prefetch="prefetch" />
    </template>

    <TechnicianWarrantyActionModal
      :claim="modalClaim"
      :mode="modalMode"
      @close="modalClaim = null; modalMode = null"
      @done="onDone"
      @changed="onPartReplaced"
    />
  </div>
</template>
