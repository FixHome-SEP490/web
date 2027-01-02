<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount, useId, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import {
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Camera,
  Globe,
} from 'lucide-vue-next';
import AvatarDialog from './account/AvatarDialog.vue';
import { useRoutePrefetch } from '../composables/useCachedQuery';

import type { Component } from 'vue';

export interface NavItem {
  label: string;
  path?: string;
  to?: string;
  icon: Component;
  exact?: boolean;
  badge?: string | number | null | (() => string | number | null);
  /** Spoken name of the badge, e.g. "3 hội thoại chưa đọc". */
  badgeLabel?: string;
  /** V6: 'alert' (red) is work waiting; 'unknown' (neutral) is a counter that could not be read. Default: brand. */
  badgeTone?: 'alert' | 'unknown';
  /** L09: while a badge shows, the link opens the list already filtered to the work it counts. */
  badgeTo?: string;
}

export interface NavGroup {
  group?: string;
  title?: string;
  items: NavItem[];
}

withDefaults(defineProps<{
  navigation: NavGroup[];
  title?: string;
  subtitle?: string;
  homePath?: string;
  showProfile?: boolean;
}>(), {
  title: 'FixHome',
  subtitle: 'Console',
  homePath: '/',
  showProfile: true,
});

// Narrow screens start collapsed (icons only): the full 16rem sidebar left a
// phone about 130px for the page, and every console page overflowed.
const NARROW = '(max-width: 1023px)';
const isCollapsed = ref(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches);
const collapseOnNarrowResize = () => {
  if (window.matchMedia?.(NARROW).matches) isCollapsed.value = true;
};
onMounted(() => window.addEventListener('resize', collapseOnNarrowResize));
onBeforeUnmount(() => window.removeEventListener('resize', collapseOnNarrowResize));
const route = useRoute();
const authStore = useAuthStore();
const prefetchRoute = useRoutePrefetch();
const showProfileDropdown = ref(false);
// Staff have no profile page; the avatar is changed from this menu (PO 10/10/2026).
const showAvatarDialog = ref(false);
const openAvatarDialog = () => {
  showProfileDropdown.value = false;
  showAvatarDialog.value = true;
};
const profileMenu = ref<HTMLElement | null>(null);
const profilePanel = ref<HTMLElement | null>(null);
const profileTrigger = ref<HTMLButtonElement | null>(null);
const profileMenuId = useId();
const dropdownStyle = ref<Record<string, string>>({});
const avatarFailed = ref(false);
const fullName = computed(() => authStore.user?.fullName?.trim() || 'Tài khoản');
const userAvatar = computed(() => authStore.user?.avatarUrl);
const userInitial = computed(() => fullName.value.charAt(0).toLocaleUpperCase('vi'));

const updateDropdownPosition = () => {
  if (!isCollapsed.value || !profileTrigger.value || typeof window === 'undefined') {
    dropdownStyle.value = {};
    return;
  }
  const rect = profileTrigger.value.getBoundingClientRect();
  const bottom = Math.min(Math.max(12, window.innerHeight - 140), Math.max(12, window.innerHeight - rect.bottom));
  dropdownStyle.value = {
    left: `${rect.right + 10}px`,
    bottom: `${bottom}px`,
  };
};

watch(userAvatar, () => { avatarFailed.value = false; });
watch(() => route?.fullPath, () => {
  showProfileDropdown.value = false;
  hideTooltip();
});
watch([isCollapsed, showProfileDropdown], ([, open]) => {
  if (open) void nextTick(updateDropdownPosition);
});

const toggleProfileMenu = () => {
  if (showProfileDropdown.value) {
    closeProfileMenu();
    return;
  }
  hideTooltip();
  updateDropdownPosition();
  showProfileDropdown.value = true;
};
const closeProfileMenu = (restoreFocus = false) => {
  showProfileDropdown.value = false;
  if (restoreFocus) profileTrigger.value?.focus();
};
const isInsideProfileMenu = (target: EventTarget | null) =>
  target instanceof Node && Boolean(profileMenu.value?.contains(target) || profilePanel.value?.contains(target));
const handleOutsideClick = (event: PointerEvent) => {
  if (!isInsideProfileMenu(event.target)) {
    closeProfileMenu();
  }
};
const handleProfileFocusOut = (event: FocusEvent) => {
  if (!isInsideProfileMenu(event.relatedTarget)) {
    closeProfileMenu();
  }
};
onMounted(() => {
  document.addEventListener('pointerdown', handleOutsideClick);
  window.addEventListener('resize', updateDropdownPosition);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleOutsideClick);
  window.removeEventListener('resize', updateDropdownPosition);
});

const hoveredItem = ref<{ label: string, top: number } | null>(null);

const getItemPath = (item: NavItem): string => item.path || item.to || '';
// L09: a counted badge links to the list filtered to what it counts; the menu item keeps its own page.
const getBadgeLink = (item: NavItem): string | null => (item.badgeTo && getBadge(item) ? item.badgeTo : null);
const badgeClass = (item: NavItem) =>
  item.badgeTone === 'alert' ? 'bg-danger-600 text-white' : item.badgeTone === 'unknown' ? 'bg-ink-200 text-ink-800' : 'bg-brand-600 text-white';
const getGroupTitle = (group: NavGroup): string => group.group || group.title || '';

const getBadge = (item: NavItem): string | null => {
  if (!item.badge) return null;
  const val = typeof item.badge === 'function' ? item.badge() : item.badge;
  return val !== null && val !== undefined && val !== '' ? String(val) : null;
};

const showTooltip = (event: MouseEvent | FocusEvent, label: string, badge?: string | null) => {
  if (!isCollapsed.value) return;
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  hoveredItem.value = {
    label: badge ? `${label} (${badge})` : label,
    top: rect.top + (rect.height / 2)
  };
};

const hideTooltip = () => {
  hoveredItem.value = null;
};

const handleLogout = async () => {
  closeProfileMenu();
  if (authStore.logout) {
    await authStore.logout();
  }
  // Full reload (not router.push): wipes every Pinia store's in-memory state
  // (chat socket, cached lists, etc.) so a later login never shows stale
  // data left over from the previous session.
  window.location.href = '/login';
};

const isActive = (item: NavItem) => {
  const p = getItemPath(item);
  if (!p) return false;
  const currentPath = route?.path || '';
  if (!currentPath) return false;
  if (item.exact || p === '/console' || p === '/tech' || p === '/admin' || p === '/') {
    return currentPath === p;
  }
  return currentPath === p || currentPath.startsWith(`${p}/`);
};
</script>

<template>
  <aside
    class="sidebar-root h-screen sticky top-0 flex flex-col justify-between overflow-x-hidden transition-[width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none will-change-[width] select-none z-30"
    :class="[
      isCollapsed ? 'sidebar-collapsed w-20' : 'sidebar-expanded w-64',
    ]"
  >
    <div class="flex-1 min-h-0 flex flex-col pt-6">
      <!-- Header Area (Logo & Trigger): fixed left anchor prevents logo jump -->
      <div class="relative mb-6 flex items-center h-12 px-[18px] shrink-0">
        <!-- Expanded Mode: Logo & Brand on left -->
        <template v-if="!isCollapsed">
          <router-link :to="homePath" class="flex items-center gap-2.5 pr-10 min-w-0" aria-label="FixHome">
            <img :src="'/logo.png'" alt="FixHome" class="w-9 h-9 object-contain rounded-xl shrink-0 bg-white p-0.5 shadow-xs" />
            <div class="flex flex-col leading-tight min-w-0">
              <span class="text-lg font-bold tracking-tight whitespace-nowrap truncate">
                <template v-if="title === 'FixHome'">
                  <span class="text-brand-600">Fix</span><span class="text-success-600">Home</span>
                </template>
                <template v-else>
                  <span class="text-slate-900">{{ title }}</span>
                </template>
              </span>
              <span v-if="subtitle" class="text-xs text-slate-500 font-medium whitespace-nowrap truncate">
                {{ subtitle }}
              </span>
            </div>
          </router-link>

          <!-- Collapse Trigger: Separate in Top-Right Corner -->
          <button
            type="button"
            class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-brand-600 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 flex items-center justify-center p-2 rounded-lg hover:bg-brand-50 cursor-pointer"
            title="Thu gọn menu"
            aria-label="Thu gọn menu"
            @click="isCollapsed = true"
          >
            <PanelLeftClose :size="20" aria-hidden="true" />
          </button>
        </template>

        <!-- Collapsed Mode: Top Logo Button with Hover-to-Open -->
        <button
          v-else
          type="button"
          class="group/logo relative w-11 h-11 rounded-xl flex items-center justify-center transition-colors duration-150 hover:bg-brand-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          title="Mở rộng menu"
          aria-label="Mở rộng menu"
          @click="isCollapsed = false"
          @mouseenter="(e) => showTooltip(e, 'Mở rộng menu')"
          @mouseleave="hideTooltip"
          @focus="(e) => showTooltip(e, 'Mở rộng menu')"
          @blur="hideTooltip"
        >
          <img
            :src="'/logo.png'"
            alt="FixHome"
            class="w-9 h-9 object-contain rounded-xl bg-white p-0.5 shadow-xs transition-opacity duration-150 group-hover/logo:opacity-0"
          />
          <PanelLeftOpen
            :size="20"
            aria-hidden="true"
            class="absolute text-slate-400 group-hover/logo:text-brand-600 opacity-0 group-hover/logo:opacity-100 transition-opacity duration-150"
          />
        </button>
      </div>

      <!-- Navigation: fixed Y height per group/item eliminates vertical jumping while preserving the curved active tab -->
      <nav class="nav-container flex-1 overflow-y-auto overflow-x-hidden" aria-label="Menu chính">
        <div v-for="(group, idx) in navigation" :key="idx" class="mb-4 last:mb-2">
          <div
            v-if="getGroupTitle(group)"
            class="relative h-5 mb-1.5 px-6 flex items-center overflow-hidden"
          >
            <span
              class="text-xs font-semibold text-slate-400 whitespace-nowrap transition-opacity duration-150"
              :class="isCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'"
            >
              {{ getGroupTitle(group) }}
            </span>
          </div>

          <div class="flex flex-col gap-1">
            <div v-for="item in group.items" :key="getItemPath(item)" class="relative">
              <router-link
                :to="getItemPath(item)"
                class="nav-item group"
                :class="{ 'active': isActive(item) }"
                @mouseenter="(e) => { showTooltip(e, item.label, item.badgeLabel ?? getBadge(item)); prefetchRoute(getItemPath(item)); }"
                @focus="(e) => { showTooltip(e, item.label, item.badgeLabel ?? getBadge(item)); prefetchRoute(getItemPath(item)); }"
                @blur="hideTooltip"
                @mouseleave="hideTooltip"
              >
                <div class="icon-wrapper shrink-0 relative flex items-center justify-center">
                  <component :is="item.icon" :size="20" stroke-width="2.25" aria-hidden="true" />
                  <span
                    v-if="isCollapsed && getBadge(item)"
                    class="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold inline-flex items-center justify-center ring-2 ring-white"
                    :class="badgeClass(item)"
                    data-testid="sidebar-badge"
                  >
                    <span aria-hidden="true">{{ getBadge(item) }}</span>
                    <span v-if="item.badgeLabel" class="sr-only">{{ item.badgeLabel }}</span>
                  </span>
                </div>
                <span
                  class="flex-1 whitespace-nowrap overflow-hidden truncate transition-opacity duration-150"
                  :class="isCollapsed ? 'sr-only' : 'opacity-100'"
                >
                  {{ item.label }}
                </span>
                <span
                  v-if="!isCollapsed && getBadge(item)"
                  class="min-w-5 h-5 px-1.5 rounded-full text-[11px] font-semibold font-num inline-flex items-center justify-center shrink-0 ml-auto"
                  :class="[badgeClass(item), getBadgeLink(item) ? 'invisible' : '']"
                  :aria-hidden="getBadgeLink(item) ? 'true' : undefined"
                  data-testid="sidebar-badge"
                >
                  <span aria-hidden="true">{{ getBadge(item) }}</span>
                  <span v-if="item.badgeLabel && !getBadgeLink(item)" class="sr-only">{{ item.badgeLabel }}</span>
                </span>
              </router-link>
              <!-- L09: only the count opens the filtered list; the menu item itself keeps its usual page.
                   It sits beside the menu link (never inside it) over the space the link keeps for it. -->
              <router-link
                v-if="!isCollapsed && getBadgeLink(item)"
                :to="getBadgeLink(item)!"
                class="absolute right-6 top-1/2 -translate-y-1/2 min-w-5 h-5 px-1.5 rounded-full text-[11px] font-semibold font-num inline-flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                :class="badgeClass(item)"
                :aria-label="`Xem ${item.badgeLabel ?? getBadge(item)}`"
                data-testid="sidebar-badge-link"
              >
                <span aria-hidden="true">{{ getBadge(item) }}</span>
              </router-link>
            </div>
          </div>
        </div>
      </nav>
    </div>

    <!-- Quick link back to public website. The line above it marks where the scrolling menu ends: on a short
         screen a half-scrolled item used to look as if this link sat on top of it. -->
    <div class="shrink-0 border-t border-slate-100 px-2 pt-1 pb-1">
      <router-link
        :to="homePath"
        class="nav-item group"
        data-testid="sidebar-public-link"
        @mouseenter="(e) => showTooltip(e, 'Trang giới thiệu')"
        @mouseleave="hideTooltip"
        @focus="(e) => showTooltip(e, 'Trang giới thiệu')"
        @blur="hideTooltip"
      >
        <div class="icon-wrapper shrink-0 relative flex items-center justify-center">
          <Globe :size="19" stroke-width="2" aria-hidden="true" />
        </div>
        <span
          class="flex-1 whitespace-nowrap overflow-hidden truncate transition-opacity duration-150"
          :class="isCollapsed ? 'sr-only' : 'opacity-100'"
        >
          Trang giới thiệu
        </span>
      </router-link>
    </div>

    <!-- User profile -->
    <div v-if="showProfile" class="shrink-0 px-2 pb-2">
      <div
        ref="profileMenu"
        class="relative"
        @keydown.esc.stop.prevent="closeProfileMenu(true)"
        @focusout="handleProfileFocusOut"
      >
        <button
          ref="profileTrigger"
          type="button"
          class="profile-trigger flex h-11 w-full items-center gap-3 rounded-xl px-2.5 text-slate-700 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
          :class="[
            isCollapsed ? 'justify-center px-0' : 'text-left',
            showProfileDropdown ? 'bg-slate-100 shadow-inner' : 'bg-transparent hover:bg-slate-50'
          ]"
          :aria-label="fullName"
          :aria-expanded="showProfileDropdown"
          :aria-controls="profileMenuId"
          :title="fullName"
          @click="toggleProfileMenu"
        >
          <span class="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full profile-avatar text-sm font-semibold">
            <img v-if="userAvatar && !avatarFailed" :src="userAvatar" alt="" class="h-full w-full object-cover" @error="avatarFailed = true" />
            <span v-else aria-hidden="true">{{ userInitial }}</span>
          </span>
          <span
            class="min-w-0 flex-1 truncate text-sm font-semibold transition-opacity duration-150"
            :class="isCollapsed ? 'hidden' : 'opacity-100'"
          >
            {{ fullName }}
          </span>
        </button>
        <Teleport to="body" :disabled="!isCollapsed">
          <Transition name="profile-dropdown">
            <div
              v-if="showProfileDropdown"
              :id="profileMenuId"
              ref="profilePanel"
              class="profile-dropdown overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-xl"
              :class="isCollapsed ? 'fixed z-[9999] w-52 origin-bottom-left' : 'absolute bottom-full left-0 z-50 mb-2 w-full'"
              :style="isCollapsed ? dropdownStyle : undefined"
              @keydown.esc.stop.prevent="closeProfileMenu(true)"
              @focusout="handleProfileFocusOut"
            >
              <div
                v-if="isCollapsed"
                class="mb-1 border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500 truncate"
              >
                {{ fullName }}
              </div>
              <button
                type="button"
                class="group flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-semibold text-slate-700 transition-colors duration-150 hover:bg-slate-50 focus-visible:outline-2"
                data-testid="change-avatar"
                @click="openAvatarDialog"
              >
                <Camera :size="18" aria-hidden="true" class="shrink-0 text-slate-500" />
                <span>Đổi ảnh đại diện</span>
              </button>
              <button
                type="button"
                class="profile-logout group flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-semibold text-rose-600 transition-colors duration-150 hover:bg-rose-50 hover:text-rose-700 active:bg-rose-100 focus-visible:outline-2"
                @click="handleLogout"
              >
                <LogOut :size="18" aria-hidden="true" class="shrink-0 text-rose-500 transition-colors group-hover:text-rose-600" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </Transition>
        </Teleport>
      </div>
    </div>

    <Teleport to="body">
      <AvatarDialog :open="showAvatarDialog" @close="showAvatarDialog = false" />
    </Teleport>

    <!-- Global Tooltip Teleport -->
    <Teleport to="body">
      <div
        v-if="hoveredItem && isCollapsed"
        aria-hidden="true"
        class="fixed left-22 px-3 py-2 bg-slate-800 text-white text-xs font-semibold rounded-lg z-[9999] shadow-xl border border-slate-700 pointer-events-none transform -translate-y-1/2 whitespace-nowrap"
        :style="{ top: hoveredItem.top + 'px' }"
      >
        {{ hoveredItem.label }}
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.sidebar-root {
  --sidebar-accent: #3b82f6;
  background-color: #ffffff;
  color: #64748b;
  border-right: 1px solid #e2e8f0;
}

/* Custom Scrollbar for Nav */
/* A thin scrollbar shows that the menu goes on below the fold (SM has 16 pages; on a laptop screen the last ones were hidden). */
.nav-container {
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}
.nav-container::-webkit-scrollbar {
  width: 6px;
}
.nav-container::-webkit-scrollbar-thumb {
  background-color: #cbd5e1;
  border-radius: 3px;
}

/* Short screens: tighter rows so more of the menu fits without scrolling. */
@media (max-height: 940px) {
  .sidebar-expanded .nav-item {
    height: 38px;
  }
}

/* Nav Item Base: transition ONLY color/background-color so layout width never wobbles */
.nav-item {
  display: flex;
  align-items: center;
  height: 44px;
  gap: 1rem;
  color: #64748b;
  transition: background-color 0.15s ease, color 0.15s ease;
  font-weight: 600;
  font-size: 0.9rem;
  position: relative;
}

.nav-item:focus-visible {
  outline: 2px solid var(--color-brand-500, #2563eb);
  outline-offset: -2px;
}

.nav-item:hover:not(.active) {
  color: #0f172a;
  background-color: #f1f5f9;
}

/* --- Expanded State: exact curved tab --- */
.sidebar-expanded .nav-item {
  padding: 0 1.5rem;
  border-radius: 24px 0 0 24px;
  width: calc(100% + 1px);
}

.sidebar-expanded .nav-item.active {
  background-color: #eff6ff;
  color: #2563eb;
  border-right: 1px solid #eff6ff;
}

/* Inverted Border Radius for Expanded Active Item */
.sidebar-expanded .nav-item::before,
.sidebar-expanded .nav-item::after {
  content: '';
  position: absolute;
  right: 1px;
  width: 24px;
  height: 24px;
  background-color: transparent;
  pointer-events: none;
  opacity: 0;
}

.sidebar-expanded .nav-item.active::before,
.sidebar-expanded .nav-item.active::after {
  opacity: 1;
}

.sidebar-expanded .nav-item::before {
  top: -24px;
  border-bottom-right-radius: 24px;
  box-shadow: 12px 12px 0 12px #eff6ff;
}

.sidebar-expanded .nav-item::after {
  bottom: -24px;
  border-top-right-radius: 24px;
  box-shadow: 12px -12px 0 12px #eff6ff;
}

/* --- Collapsed State --- */
.sidebar-collapsed .nav-item {
  width: 44px;
  height: 44px;
  margin: 0 auto;
  padding: 0;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
}

.sidebar-collapsed .nav-item .icon-wrapper {
  margin: 0;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sidebar-collapsed .nav-item.active {
  background-color: #eff6ff;
  color: #2563eb;
  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.1);
}

.sidebar-collapsed .profile-trigger {
  width: 44px;
  height: 44px;
  margin: 0 auto;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
}

.profile-trigger,
.profile-logout {
  cursor: pointer;
  outline-color: var(--sidebar-accent);
}

.profile-avatar {
  background-color: var(--sidebar-accent);
  color: white;
}

/* Profile Dropdown Transition */
.profile-dropdown-enter-active,
.profile-dropdown-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  transform-origin: bottom center;
}

.profile-dropdown-enter-from,
.profile-dropdown-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.96);
}
</style>
