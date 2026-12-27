<script setup lang="ts">
import { onOrderListsChange, whileOffline } from '../services/live-updates';
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { userFacingError } from '../utils/user-facing-error';
import { useAuthStore } from '../stores/auth';
import { useChatStore } from '../stores/chat.store';
import {
  Wrench,
  Inbox,
  LayoutDashboard,
  Banknote,
  LogOut,
  User,
  ShieldCheck,
  MessageSquare,
  Wallet,
  Loader2,
  ShieldAlert,
  BadgeCheck,
  LifeBuoy,
  ChevronRight,
  Handshake,
} from 'lucide-vue-next';

import { ChatFloatingWidget, AppSidebar } from '../components';
import type { SidebarNavGroup } from '../components';
import AccountAvatarBadge from '../components/account/AccountAvatarBadge.vue';
import CallOverlay from '../components/chat/CallOverlay.vue';
import { useCallStore } from '../stores/call.store';
import NotificationBellDropdown from '../components/notifications/NotificationBellDropdown.vue';
import { ordersApi } from '../api/orders.api';
import { technicianProfileApi } from '../api/technician-profile.api';
import type { WalletSummary } from '../api/wallet.api';
import { toast } from 'vue-sonner';
import { useCacheUpdates, useCachedQuery, useRoutePrefetch } from '../composables/useCachedQuery';
import { affectedBy } from '../lib/query-keys';
import { sharedQueries } from '../lib/queries';
import { technicianWarrantyPath } from '../utils/warranty-claim';

const authStore = useAuthStore();
const route = useRoute();
/** The full chat page needs the height: notices above it shrink to one line there. */
const onChatPage = computed(() => route.name === 'tech-messages');
const router = useRouter();
const topbarTitle = computed(() =>
  Object.keys(route.params ?? {}).length > 0 ? ((route.meta?.title as string) || '') : '',
);

// Browser tab follows the page: "{Tiêu đề} | FixHome".
watch(
  () => route.meta?.title,
  (title) => {
    if (typeof document !== 'undefined') document.title = title ? `${String(title)} | FixHome` : 'FixHome';
  },
  { immediate: true },
);

// Pages with a sticky action bar on phones (route meta actionBar) lift the floating chat above it.
const hasActionBar = computed(() => route?.meta?.actionBar === true);
const chatStore = useChatStore();
const callStore = useCallStore();
const cache = useCacheUpdates();
const prefetchRoute = useRoutePrefetch();
const isAvailable = ref(true);
const togglingAvailability = ref(false);
const avatarMenuOpen = ref(false);
const activeJobs = ref<number>(0);
/** Jobs being worked on; the server leaves out orders the technician no longer holds. */
const ACTIVE_JOB_STATUSES = ['accepted', 'en_route', 'under_repair'] as const;

// The badge, the switch and the banners read the same cached data as the pages:
// one request serves both. Invitations follow the server live (PO 18/10/2026);
// they are polled every 30 s only while the socket is down.
const invitationsQuery = useCachedQuery(sharedQueries.technicianInvitations);
const invitationCount = computed(() => invitationsQuery.data.value?.length ?? 0);
const refreshInvitationCount = () => invitationsQuery.refetch();

async function countActiveJobs() {
  try {
    // Only the count is shown: the server counts the jobs being worked on, one order comes back.
    const page = await ordersApi.getTechnicianJobsPage(1, 1, { statuses: ACTIVE_JOB_STATUSES });
    activeJobs.value = page.total;
  } catch {
    // ignore
  }
}

/** Warranty claims this technician has to act on; live updates read it again when a claim changes. */
const warrantyTodoQuery = useCachedQuery<number>(sharedQueries.technicianWarrantyTodoCount);
const warrantyTodo = computed(() => warrantyTodoQuery.data.value ?? 0);
const warrantyTodoLabel = computed(() => (warrantyTodo.value > 99 ? '99+' : String(warrantyTodo.value)));

// An action on the warranty pages marks the count as old without reading it: read it again when the page changes.
watch(() => route.name, () => {
  if (warrantyTodoQuery.query.isStale.value) void warrantyTodoQuery.refetch();
});

const profileQuery = useCachedQuery(sharedQueries.technicianProfile);
watch(
  () => profileQuery.data.value,
  (profile) => {
    if (profile && typeof profile.isAvailable === 'boolean') isAvailable.value = profile.isAvailable;
  },
  { immediate: true },
);

const onboardingQuery = useCachedQuery(sharedQueries.technicianOnboarding);
const onboardingStatus = computed<string | null>(() =>
  onboardingQuery.error.value ? null : (onboardingQuery.data.value?.onboardingStatus ?? null),
);
const reviewStage = computed<string | null>(() =>
  onboardingQuery.error.value ? null : (onboardingQuery.data.value?.reviewStage ?? null),
);

const walletQuery = useCachedQuery(sharedQueries.technicianWallet);
const walletSummary = computed<WalletSummary | null>(() =>
  walletQuery.error.value ? null : (walletQuery.data.value ?? null),
);

// L06: the technician's own cooperation state, read on success only (a failed read changes nothing on screen).
const cooperationQuery = useCachedQuery(sharedQueries.technicianCooperation);
// SM-07: when that read failed the wallet's own answer counts, so the top-up prompt never comes back by accident.
const cooperationExited = computed(() => (cooperationQuery.query.isSuccess.value
  ? cooperationQuery.data.value?.state : walletSummary.value?.cooperationState) === 'EXITED');

/** Approved, but the deposit is below the floor: no new jobs until topped up. Not shown after stopping cooperation. */
const needsDeposit = computed(
  () =>
    onboardingStatus.value === 'approved' &&
    !cooperationExited.value &&
    !!walletSummary.value &&
    !walletSummary.value.eligibleForJobs,
);

const formatVnd = (amount: number) => `${Number(amount).toLocaleString('vi-VN')}\u00A0₫`;

let invitationPoll: (() => void) | null = null;
let stopJobCount: (() => void) | null = null;
let locationPing: ReturnType<typeof setInterval> | null = null;

// Urgent jobs are offered by a GPS position younger than 15 minutes (PO 08/10/2026),
// so the open web app reports it every 5 minutes while the technician takes jobs.
const pingLocation = () => {
  if (!isAvailable.value || typeof navigator === 'undefined' || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      void technicianProfileApi.reportLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyMeters: pos.coords.accuracy }).catch(() => undefined);
    },
    () => undefined,
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 },
  );
};

onMounted(async () => {
  if (typeof document !== 'undefined') {
    document.documentElement.style.overflowY = 'scroll';
  }
  chatStore.initSocket();
  // A technician must be reachable by voice from any screen, not only the chat.
  callStore.initCallSignalling();
  await countActiveJobs();
  // The count follows a job that starts, finishes or changes hands, as it happens.
  stopJobCount = onOrderListsChange(() => void countActiveJobs());
  invitationPoll = whileOffline(() => void refreshInvitationCount(), 30000);
  // Location is reported only while taking jobs: wait for the switch's state.
  await profileQuery.query.suspense();
  pingLocation();
  locationPing = setInterval(pingLocation, 5 * 60_000);
});

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.documentElement.style.overflowY = '';
  }
  invitationPoll?.();
  stopJobCount?.();
  if (locationPing) clearInterval(locationPing);
});

const toggleAvailability = async () => {
  if (togglingAvailability.value) return;
  const next = !isAvailable.value;
  // The only availability switch of the technician area: below the deposit floor it points to the wallet.
  if (next && walletSummary.value && !walletSummary.value.eligibleForJobs) {
    toast.error('Ví chưa đủ mức ký quỹ để nhận việc', {
      description: `Ngưỡng nhận việc (ký quỹ): ${formatVnd(walletSummary.value.minimumBalance)}.`,
      action: { label: 'Nạp tiền', onClick: () => void router.push('/tech/wallet') },
    });
    return;
  }
  togglingAvailability.value = true;
  try {
    await technicianProfileApi.updateMyProfile({ isAvailable: next });
    isAvailable.value = next;
    // The dashboard explains what the switch means right now: read it again.
    void cache.refresh(affectedBy.technicianSettings);
    toast.success(next ? 'Đã bật trạng thái nhận việc' : 'Đã chuyển sang trạng thái tạm nghỉ');
  } catch (err) {
    toast.error(userFacingError(err, 'Chưa đổi được trạng thái nhận việc. Vui lòng thử lại.'));
  } finally {
    togglingAvailability.value = false;
  }
};

const handleLogout = async () => {
  await authStore.logout();
  window.location.href = '/login';
};

const unread = computed(() => (chatStore.totalUnreadCount > 99 ? '99+' : String(chatStore.totalUnreadCount)));

/** Rejected profiles are blocked until fixed (red); pending ones only wait (yellow). */
const onboardingBanner = computed(() => {
  // Danh tính được xác nhận (KYC verified) chưa phải hồ sơ được duyệt: chỉ `approved` mới tắt banner.
  if (!onboardingStatus.value || onboardingStatus.value === 'approved') {
    return null;
  }
  if (onboardingStatus.value === 'rejected') {
    return { tone: 'alert' as const, state: 'Cần bổ sung', text: 'Hoàn tất hồ sơ để nhận đơn.', to: '/tech/onboarding', cta: 'Hoàn tất hồ sơ' };
  }
  if (onboardingStatus.value === 'submitted') {
    if (reviewStage.value === 'visit_required') return { tone: 'note' as const, state: 'Cần đặt lịch lên trụ sở', text: 'Chọn trụ sở và giờ hẹn để FixHome duyệt hồ sơ.', to: '/tech/office-visit', cta: 'Đặt lịch' };
    if (reviewStage.value === 'visit_scheduled') return { tone: 'note' as const, state: 'Đã có lịch hẹn', text: 'Hãy đến trụ sở đúng giờ và mang bản công chứng bằng cấp.', to: '/tech/office-visit', cta: 'Xem lịch hẹn' };
    if (reviewStage.value === 'visit_blocked') return { tone: 'alert' as const, state: 'Cần liên hệ quản lý dịch vụ', text: 'Bạn đã vắng buổi hẹn nhiều lần.', to: '/tech/onboarding', cta: 'Xem chi tiết' };
    if (reviewStage.value === 'profile_rejected' || reviewStage.value === 'identity_rejected') return { tone: 'alert' as const, state: 'Cần bổ sung', text: 'Cập nhật hồ sơ để được xét duyệt lại.', to: '/tech/onboarding', cta: 'Cập nhật hồ sơ' };
    return { tone: 'note' as const, state: 'Chờ xét duyệt', text: 'Hoàn tất hồ sơ để nhận đơn.', to: '/tech/onboarding', cta: 'Hoàn tất hồ sơ' };
  }
  return { tone: 'note' as const, state: 'Chưa hoàn tất', text: 'Hoàn tất hồ sơ để nhận đơn.', to: '/tech/onboarding', cta: 'Hoàn tất hồ sơ' };
});

type TabNavItem = { to: string; label: string; icon: typeof Wrench; exact?: boolean; badge?: () => string | null };

const sidebarNavigation = computed<SidebarNavGroup[]>(() => [
  {
    group: 'Công việc',
    items: [
      { path: '/tech', label: 'Tổng quan', icon: LayoutDashboard, exact: true },
      {
        path: '/tech/invitations',
        label: 'Lời mời nhận việc',
        icon: Inbox,
        badge: () => (invitationCount.value > 0 ? String(invitationCount.value) : null),
      },
      {
        path: '/tech/jobs',
        label: 'Công việc',
        icon: Wrench,
        badge: () => (activeJobs.value > 0 ? String(activeJobs.value) : null),
      },
      {
        path: '/tech/warranty',
        label: 'Bảo hành',
        icon: ShieldCheck,
        badge: () => (warrantyTodo.value > 0 ? warrantyTodoLabel.value : null),
      },
    ],
  },
  {
    group: 'Tài chính',
    items: [
      { path: '/tech/earnings', label: 'Thu nhập', icon: Banknote },
      { path: '/tech/wallet', label: 'Ví của tôi', icon: Wallet },
    ],
  },
  {
    group: 'Liên lạc',
    items: [
      {
        path: '/tech/messages',
        label: 'Tin nhắn',
        icon: MessageSquare,
        badge: () => (chatStore.totalUnreadCount > 0 ? unread.value : null),
      },
    ],
  },
  {
    group: 'Tài khoản',
    items: [
      { path: '/tech/profile', label: 'Hồ sơ kỹ thuật viên', icon: User },
      { path: '/tech/kyc', label: 'Xác minh danh tính', icon: BadgeCheck },
      { path: '/tech/cooperation', label: 'Hợp tác với FixHome', icon: Handshake },
    ],
  },
]);

/** Bottom tabs below lg, the same five the mobile app shows first. */
const tabItems: TabNavItem[] = [
  { to: '/tech', label: 'Tổng quan', icon: LayoutDashboard, exact: true },
  { to: '/tech/jobs', label: 'Công việc', icon: Wrench, badge: () => (activeJobs.value > 0 ? '' : null) },
  { to: '/tech/invitations', label: 'Thư mời', icon: Inbox, badge: () => (invitationCount.value > 0 ? '' : null) },
  { to: '/tech/earnings', label: 'Thu nhập', icon: Banknote },
  { to: '/tech/profile', label: 'Hồ sơ', icon: User },
];
</script>

<template>
  <!-- --fh-dock lifts floating buttons above the bottom tab bar on narrow screens. -->
  <div
    class="min-h-screen bg-transparent text-ink-900 flex"
    :class="hasActionBar ? '[--fh-dock:10rem] sm:[--fh-dock:5.25rem] lg:[--fh-dock:1.25rem]' : '[--fh-dock:5.25rem] lg:[--fh-dock:1.25rem]'"
  >
    <!-- Collapsible Sidebar on wide screens -->
    <AppSidebar
      class="hidden lg:flex shrink-0"
      :navigation="sidebarNavigation"
      subtitle="Kỹ thuật viên"
      home-path="/"
    />

    <div class="flex-1 min-w-0 min-h-screen flex flex-col">
      <header class="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-ink-200/80">
        <div class="h-16 px-3 min-[380px]:px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 max-w-360 mx-auto">
          <!-- Logo only when the sidebar is hidden (narrow screens) -->
          <router-link to="/" class="lg:hidden inline-flex items-center gap-2 shrink-0 group" aria-label="FixHome - Trang chủ">
            <img src="/logo.png" alt="" class="w-8 h-8 object-contain rounded-lg transition-transform group-hover:scale-105" />
            <span class="text-lg font-bold tracking-tight whitespace-nowrap hidden sm:inline"><span class="text-brand-600">Fix</span><span class="text-success-600">Home</span></span>
          </router-link>

          <!-- Current Page Title on wide screens for child/detail pages (main pages already have their own H1 header) -->
          <div class="hidden lg:flex items-center gap-3 min-w-0 flex-1">
            <span v-if="topbarTitle" class="text-lg font-semibold text-ink-900 tracking-tight truncate">{{ topbarTitle }}</span>
          </div>

          <div class="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <!-- Stopped cooperating: the switch keeps its place but cannot be pressed (announced as unavailable). -->
            <span v-if="cooperationExited" id="availability-exited-hint" class="sr-only">Không nhận việc mới vì bạn đã dừng hợp tác với FixHome</span>
            <button
              v-if="cooperationExited"
              type="button"
              disabled
              class="h-9 px-2.5 min-[380px]:px-3.5 rounded-full border border-ink-200 bg-ink-100 text-ink-600 flex items-center gap-2 text-sm font-medium whitespace-nowrap cursor-not-allowed"
              title="Bạn đã dừng hợp tác với FixHome"
              aria-describedby="availability-exited-hint"
              data-testid="availability-exited"
            >
              <span class="w-2 h-2 rounded-full bg-ink-400" aria-hidden="true" />
              <span class="hidden min-[360px]:inline">Đã dừng hợp tác</span>
              <span class="sr-only min-[360px]:hidden">Đã dừng hợp tác</span>
            </button>
            <button
              v-else
              type="button"
              class="h-9 px-3.5 rounded-full border flex items-center gap-2 text-sm font-medium whitespace-nowrap transition-[background-color,border-color,transform] active:scale-[0.98]"
              :class="
                isAvailable
                  ? 'bg-success-50 border-success-200/90 text-success-700 hover:bg-success-100/80'
                  : 'bg-white border-ink-200 text-ink-600 hover:bg-ink-50'
              "
              :disabled="togglingAvailability"
              :title="isAvailable ? 'Bấm để tạm nghỉ' : 'Bấm để nhận việc'"
              @click="toggleAvailability"
            >
              <Loader2 v-if="togglingAvailability" :size="14" class="animate-spin" />
              <span v-else class="w-2 h-2 rounded-full" :class="isAvailable ? 'bg-success-500' : 'bg-ink-400'" />
              <span class="hidden min-[360px]:inline">{{ isAvailable ? 'Đang nhận việc' : 'Tạm nghỉ' }}</span>
            </button>

            <span class="h-5 w-px bg-ink-200 mx-0.5" aria-hidden="true" />

            <div class="flex items-center gap-1.5">
              <!-- Messages live in the sidebar on wide screens -->
              <router-link
                to="/tech/messages"
                class="lg:hidden relative w-10 h-10 rounded-full text-ink-600 hover:text-ink-900 hover:bg-ink-100 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                aria-label="Tin nhắn"
                active-class="bg-brand-50 text-brand-700"
              >
                <MessageSquare :size="19" :stroke-width="1.9" />
                <span
                  v-if="chatStore.totalUnreadCount > 0"
                  class="absolute -top-0.5 -right-0.5 min-w-4.5 h-4.5 px-1.5 rounded-full bg-danger-600 text-white text-[10px] font-bold font-num inline-flex items-center justify-center ring-2 ring-white shadow-xs leading-none"
                >
                  {{ unread }}
                </span>
              </router-link>

              <NotificationBellDropdown />

              <div class="relative" @keydown.esc="avatarMenuOpen = false">
              <button
                type="button"
                class="group flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-ink-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-1"
                aria-label="Tài khoản"
                aria-haspopup="menu"
                :aria-expanded="avatarMenuOpen"
                @click="avatarMenuOpen = !avatarMenuOpen"
              >
                <AccountAvatarBadge
                  :name="authStore.user?.fullName"
                  :avatar-url="authStore.user?.avatarUrl"
                  :open="avatarMenuOpen"
                />
              </button>

              <div v-if="avatarMenuOpen" class="fixed inset-0 z-40" @click="avatarMenuOpen = false" />

              <Transition
                enter-active-class="transition ease-out duration-150 motion-reduce:transition-none"
                enter-from-class="opacity-0 scale-95 -translate-y-1.5"
                enter-to-class="opacity-100 scale-100 translate-y-0"
                leave-active-class="transition ease-in duration-100 motion-reduce:transition-none"
                leave-from-class="opacity-100 scale-100 translate-y-0"
                leave-to-class="opacity-0 scale-95 -translate-y-1.5"
              >
                <div
                  v-if="avatarMenuOpen"
                  class="absolute right-0 mt-2 w-60 bg-white rounded-2xl shadow-(--shadow-e3) ring-1 ring-ink-900/[0.06] py-1.5 z-50 divide-y divide-ink-100 text-sm"
                  @click="avatarMenuOpen = false"
                >
                  <div class="flex items-center gap-3 px-4 py-3">
                    <AccountAvatarBadge
                      :name="authStore.user?.fullName"
                      :avatar-url="authStore.user?.avatarUrl"
                      :show-chevron="false"
                    />
                    <div class="min-w-0 flex-1">
                      <p class="font-semibold text-ink-900 truncate">{{ authStore.user?.fullName || 'Kỹ thuật viên' }}</p>
                      <p class="text-xs text-ink-500">Kỹ thuật viên FixHome</p>
                    </div>
                  </div>

                  <!-- Only what the bottom tab bar lacks below lg; the sidebar has everything on wide screens. -->
                  <div class="py-1.5 text-ink-700 lg:hidden">
                    <router-link to="/tech/wallet" class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-ink-50">
                      <Wallet :size="16" class="text-ink-500" />
                      Ví của tôi
                    </router-link>
                    <router-link :to="technicianWarrantyPath(warrantyTodo)" class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-ink-50">
                      <ShieldCheck :size="16" class="text-ink-500" />
                      Bảo hành
                      <span
                        v-if="warrantyTodo > 0"
                        class="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-600 px-1.5 font-num text-xs font-semibold leading-none text-white"
                        data-testid="tech-menu-warranty-badge"
                      >{{ warrantyTodoLabel }}<span class="sr-only"> yêu cầu cần xử lý</span></span>
                    </router-link>
                    <router-link to="/tech/kyc" class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-ink-50">
                      <BadgeCheck :size="16" class="text-ink-500" />
                      Xác minh danh tính
                    </router-link>
                    <router-link to="/tech/cooperation" class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-ink-50">
                      <Handshake :size="16" class="text-ink-500" />
                      Hợp tác với FixHome
                    </router-link>
                  </div>

                  <!-- N01: the "Liên hệ hỗ trợ" form on the Messages page (a query, not a route of its own). -->
                  <div class="py-1.5 text-ink-700">
                    <router-link to="/tech/messages?tab=support&new=1" class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-ink-50" data-testid="tech-menu-support">
                      <LifeBuoy :size="16" class="text-ink-500" />
                      Liên hệ hỗ trợ
                    </router-link>
                  </div>

                  <div class="pt-1.5 pb-0.5">
                    <button
                      type="button"
                      class="mx-1.5 flex items-center gap-3 rounded-xl px-3 py-2 font-medium text-danger-600 hover:bg-danger-50 w-[calc(100%-0.75rem)] text-left"
                      @click="handleLogout"
                    >
                      <LogOut :size="16" />
                      Đăng xuất
                    </button>
                  </div>
                </div>
              </Transition>
            </div>
            </div>
          </div>
        </div>
      </header>

      <!-- Profile not approved yet: waiting is a note (yellow), rejected is an alert (red). -->
      <div
        v-if="onboardingBanner"
        class="border-b px-4 sm:px-6 lg:px-8 py-3"
        :class="onboardingBanner.tone === 'alert' ? 'bg-danger-50 border-danger-200' : 'bg-warning-50 border-warning-200'"
        :role="onboardingBanner.tone === 'alert' ? 'alert' : 'status'"
      >
        <div class="max-w-360 mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <p
            class="flex items-start gap-2.5 text-pretty"
            :class="onboardingBanner.tone === 'alert' ? 'text-danger-700' : 'text-warning-800'"
          >
            <ShieldAlert :size="18" class="shrink-0 mt-0.5" :class="onboardingBanner.tone === 'alert' ? 'text-danger-600' : 'text-warning-600'" />
            <span>
              Hồ sơ của bạn:
              <strong class="font-semibold whitespace-nowrap">{{ onboardingBanner.state }}</strong>.
              {{ onboardingBanner.text }}
            </span>
          </p>
          <router-link
            :to="onboardingBanner.to"
            class="shrink-0 h-9 px-4 inline-flex items-center gap-1 rounded-xl bg-white border text-sm font-semibold whitespace-nowrap transition-colors"
            :class="onboardingBanner.tone === 'alert' ? 'border-danger-200 text-danger-700 hover:bg-danger-100' : 'border-warning-200 text-warning-800 hover:bg-warning-100'"
          >
            {{ onboardingBanner.cta }}
            <ChevronRight :size="16" />
          </router-link>
        </div>
      </div>

      <!-- Approved but below the deposit floor: no new jobs, so an alert (red). -->
      <div
        v-else-if="needsDeposit && walletSummary && onChatPage"
        class="border-b bg-danger-50 border-danger-200 px-4 sm:px-6 lg:px-8 py-1.5"
        role="alert"
        data-testid="wallet-notice-compact"
      >
        <div class="max-w-360 mx-auto flex items-center justify-between gap-3 text-xs">
          <p class="flex min-w-0 items-center gap-2 text-danger-700">
            <Wallet :size="14" class="shrink-0 text-danger-600" />
            <span class="truncate">Ví dưới ngưỡng nhận việc (ký quỹ) <strong class="font-semibold">{{ formatVnd(walletSummary.minimumBalance) }}</strong></span>
          </p>
          <router-link to="/tech/wallet" class="shrink-0 inline-flex items-center gap-0.5 font-semibold text-danger-700 hover:underline whitespace-nowrap">
            Nạp tiền
            <ChevronRight :size="14" />
          </router-link>
        </div>
      </div>
      <div
        v-else-if="needsDeposit && walletSummary"
        class="border-b bg-danger-50 border-danger-200 px-4 sm:px-6 lg:px-8 py-3"
        role="alert"
      >
        <div class="max-w-360 mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <p class="flex items-start gap-2.5 text-danger-700 text-pretty">
            <Wallet :size="18" class="shrink-0 mt-0.5 text-danger-600" />
            <span>
              Ví còn
              <strong class="font-semibold whitespace-nowrap">{{ formatVnd(walletSummary.balance) }}</strong>,
              dưới ngưỡng nhận việc (ký quỹ)
              <strong class="font-semibold whitespace-nowrap">{{ formatVnd(walletSummary.minimumBalance) }}</strong>.
              Nạp thêm để nhận đơn mới.
            </span>
          </p>
          <router-link
            to="/tech/wallet"
            class="shrink-0 h-9 px-4 inline-flex items-center gap-1 rounded-xl bg-white border border-danger-200 text-sm font-semibold text-danger-700 hover:bg-danger-100 whitespace-nowrap transition-colors"
          >
            Nạp tiền
            <ChevronRight :size="16" />
          </router-link>
        </div>
      </div>

      <main class="flex-1 w-full max-w-360 mx-auto px-4 sm:px-6 lg:px-8" :class="onChatPage ? 'pt-4 sm:pt-6 pb-4' : 'pt-6 sm:pt-8 pb-36 lg:pb-10'">
        <!-- One claim to another (from the bell) starts the page afresh: its photos, camera and forms belong to one claim. -->
        <router-view :key="route.name === 'tech-warranty-detail' ? String(route.params.id) : undefined" />
      </main>
    </div>

    <!-- Bottom tabs on narrow screens, the way the mobile app navigates. -->
    <nav
      class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-ink-200 pb-[env(safe-area-inset-bottom)]"
      aria-label="Điều hướng chính"
      data-fh-bottom-dock
    >
      <div class="grid grid-cols-5">
        <router-link
          v-for="item in tabItems"
          :key="item.to"
          :to="item.to"
          @touchstart.passive="prefetchRoute(item.to)"
          class="relative h-16 flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-ink-500 whitespace-nowrap"
          :active-class="item.exact ? '' : 'text-brand-600'"
          :exact-active-class="item.exact ? 'text-brand-600' : ''"
        >
          <component :is="item.icon" :size="22" :stroke-width="1.75" />
          <span>{{ item.label }}</span>
          <span
            v-if="item.badge && item.badge() !== null"
            class="absolute top-2.5 left-1/2 ml-2.5 w-2 h-2 rounded-full bg-brand-600 ring-2 ring-white"
          />
        </router-link>
      </div>
    </nav>

    <ChatFloatingWidget />
    <CallOverlay />
  </div>
</template>
