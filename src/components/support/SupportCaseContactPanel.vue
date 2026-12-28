<script setup lang="ts">
// B7, manager side: "Liên hệ" on a support case, one tab per party (customer, technician when the case has one).
// A case without threads (404, e.g. a technician delay) shows nothing. Live updates come from the case room,
// joined on every socket handshake because the server keeps no room across a reconnect.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { MessageSquare } from 'lucide-vue-next';
import SupportChatThread from './SupportChatThread.vue';
import { supportChatApi, supportChatFailure, type SupportChatChannel, type SupportChatChannelState } from '../../api/support-chat.api';
import { useSupportChatThread } from '../../composables/useSupportChat';
import { chatSocketService } from '../../services/chat-socket.service';
import { useAuthStore } from '../../stores/auth';
import type { AssistedDraftSummary } from '../../api/assisted-booking-drafts.api';

const props = defineProps<{
  caseId: string;
  /** Changes when the case changes (claim, close): the thread states are read again. */
  caseVersion: string;
  canClaim: boolean;
  claiming: boolean;
  /** C04: the case is closed on the page's fresh read; writing stops at once. */
  caseClosed?: boolean;
  /**
   * V4 inbox: one row is one (case, channel). The panel shows that channel only, without its own heading or the
   * channel tabs, and never switches to another channel by itself.
   */
  channel?: SupportChatChannel;
  /** V4b inbox: the thread fills the height it is given (one scrolling timeline, the composer always in view). */
  workspace?: boolean;
  /** V4b inbox: bump to move focus to this channel's composer (the "Nhắn khách hàng" next step). */
  focusComposer?: number;
  /** The signed-in manager may revise or withdraw the booking draft shown in the customer's thread. */
  canManageDraft?: boolean;
}>();
defineSlots<{ /** Actions next to the customer's composer ("Soạn đơn hộ khách"). */ 'customer-tools'?: () => unknown }>();
const emit = defineEmits<{
  (e: 'claim'): void;
  /** True once the case is known to have a thread, false when it has none (404); the next step hides its button. */
  (e: 'availability', available: boolean): void;
  (e: 'draft-manage', draft: AssistedDraftSummary): void;
}>();

const auth = useAuthStore();
const channels = ref<SupportChatChannelState[]>([]);
const selected = ref<SupportChatChannel>(props.channel ?? 'customer');
watch(() => props.channel, (channel) => { if (channel) selected.value = channel; });
const loaded = ref(false);
const hidden = ref(false);
const listError = ref('');
const liveFailed = ref(false);
let generation = 0;
let scopeEpoch = 0;
const principal = computed(() => [auth.user?.id, auth.token, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|'));

const LABELS: Record<SupportChatChannel, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên' };
const current = computed(() => channels.value.find((item) => item.channel === selected.value) ?? null);
const counterpartLabel = computed(() => current.value?.counterpart?.fullName ?? LABELS[selected.value]);

const thread = useSupportChatThread({
  caseId: computed(() => (loaded.value && !hidden.value ? props.caseId : null)),
  side: 'staff',
  channel: selected,
  userId: computed(() => auth.user?.id),
  sessionKey: computed(() => [auth.user?.id, auth.userRole, [...(auth.permissions ?? [])].sort().join(',')].join('|')),
  active: computed(() => loaded.value && !hidden.value && !!current.value),
  initialState: current,
  closed: computed(() => props.caseClosed === true),
  // C02: the panel reloads after the room join is acknowledged, not in parallel with it.
  reloadOnReady: false,
});

async function loadChannels(pickUnread: boolean) {
  const run = ++generation;
  listError.value = '';
  try {
    const list = await supportChatApi.channels(props.caseId);
    if (run !== generation) return;
    channels.value = list;
    hidden.value = list.length === 0;
    emit('availability', !hidden.value);
    if (!props.channel && (pickUnread || !list.some((item) => item.channel === selected.value))) {
      selected.value = list.find((item) => item.unreadCount > 0)?.channel ?? list[0]?.channel ?? 'customer';
    }
  } catch (failure) {
    if (run !== generation) return;
    const kind = supportChatFailure(failure);
    if (kind === 'not_found' || kind === 'forbidden' || kind === 'unauthorized') channels.value = [];
    // L3: no thread on this case is not an error for the manager.
    if (kind === 'not_found') { hidden.value = true; emit('availability', false); }
    else listError.value = kind === 'forbidden' || kind === 'unauthorized' ? 'Bạn không còn quyền xem cuộc trò chuyện này.' : 'Không tải được tin nhắn.';
  } finally {
    if (run === generation) loaded.value = true;
  }
}

/** Joins this case's room; true when the server acknowledged it for the case still shown. */
async function join(): Promise<boolean> {
  if (hidden.value) return false;
  const caseId = props.caseId;
  const epoch = scopeEpoch;
  const joined = await chatSocketService.supportChatJoin(caseId);
  if (epoch !== scopeEpoch || caseId !== props.caseId) {
    // The page moved to another case meanwhile: leave the old room, ignore this answer.
    if (joined && caseId !== props.caseId) chatSocketService.supportChatLeave(caseId);
    return false;
  }
  liveFailed.value = !joined && chatSocketService.connected;
  return joined;
}

/**
 * C02: after a (re)connect, join first, then read the channel list and the newest page over REST, so nothing
 * said while offline is missed and nothing is shown twice (messages merge by id). Nothing is sent again.
 */
let reconcileFlight: { epoch: number; dirty: boolean; promise: Promise<void> } | null = null;
async function rejoinAndReconcile() {
  if (reconcileFlight?.epoch === scopeEpoch) {
    reconcileFlight.dirty = true;
    return reconcileFlight.promise;
  }
  const flight = { epoch: scopeEpoch, dirty: false, promise: Promise.resolve() };
  reconcileFlight = flight;
  const caseId = props.caseId;
  flight.promise = (async () => {
    do {
      flight.dirty = false;
      await join();
      if (flight.epoch !== scopeEpoch || caseId !== props.caseId) return;
      await loadChannels(false);
      if (flight.epoch !== scopeEpoch || caseId !== props.caseId) return;
      await thread.load(true);
    } while (flight.dirty && flight.epoch === scopeEpoch);
  })().finally(() => { if (reconcileFlight === flight) reconcileFlight = null; });
  return flight.promise;
}

// C01: a message on the thread that is not shown refreshes the badges from the server (debounced).
let badgeTimer: ReturnType<typeof setTimeout> | null = null;
function refreshBadges() {
  if (badgeTimer) clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => { badgeTimer = null; void loadChannels(false); }, 400);
}

const unsubscribe = chatSocketService.subscribe({
  onReady: () => { void rejoinAndReconcile(); },
  onSupportChatMessage: (event) => {
    if (event.caseId === props.caseId && event.channel !== selected.value) refreshBadges();
  },
});

onMounted(async () => {
  const epoch = scopeEpoch;
  await loadChannels(true);
  if (epoch === scopeEpoch) await join();
});
onBeforeUnmount(() => {
  ++scopeEpoch;
  unsubscribe();
  if (badgeTimer) clearTimeout(badgeTimer);
  generation += 1;
  chatSocketService.supportChatLeave(props.caseId);
});

watch([() => props.caseId, principal], async (_next, previous) => {
  const epoch = ++scopeEpoch;
  ++generation;
  if (previous?.[0]) chatSocketService.supportChatLeave(previous[0]);
  if (badgeTimer) clearTimeout(badgeTimer);
  loaded.value = false;
  hidden.value = false;
  channels.value = [];
  await loadChannels(true);
  if (epoch === scopeEpoch) await join();
});
// The case changed (claim, close): read the threads and the shown thread's capability again.
watch(() => props.caseVersion, async () => {
  const epoch = scopeEpoch;
  await loadChannels(false);
  if (epoch === scopeEpoch) void thread.load(true);
});

function selectChannel(channel: SupportChatChannel) {
  selected.value = channel;
}

/** Opened from the next-step block (CONTACT_CUSTOMER). */
function focusChannel(channel: SupportChatChannel) {
  if (channels.value.some((item) => item.channel === channel)) selected.value = channel;
}
/** The page sent, revised or withdrew a booking draft: its message is read without waiting for the socket. */
function reloadThread() {
  if (loaded.value && !hidden.value) void thread.load(true);
}
defineExpose({ focusChannel, reloadThread });
</script>

<template>
  <section
    v-if="!hidden"
    id="case-contact"
    tabindex="-1"
    class="scroll-mt-24 focus:outline-none"
    :class="[channel ? '' : 'rounded-2xl border border-slate-100 bg-white p-4 shadow-xs sm:p-6', workspace ? 'flex min-h-0 flex-1 flex-col' : '']"
    :aria-labelledby="channel ? undefined : 'case-contact-title'"
    :aria-label="channel ? 'Cuộc trò chuyện' : undefined"
    data-testid="case-contact-panel"
  >
    <div v-if="!channel" class="mb-3 flex items-center gap-2.5">
      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
        <MessageSquare :size="18" aria-hidden="true" />
      </div>
      <h2 id="case-contact-title" class="text-base font-semibold text-slate-900">Liên hệ</h2>
    </div>

    <p v-if="!loaded" role="status" class="text-sm text-ink-600">Đang tải tin nhắn…</p>
    <div v-else-if="listError" role="alert" class="flex flex-wrap items-center gap-x-3 text-sm text-ink-700">
      {{ listError }}
      <button type="button" class="min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" @click="loadChannels(false)">Tải lại</button>
    </div>
    <template v-else>
      <div v-if="!channel" role="tablist" aria-label="Kênh liên hệ" class="mb-3 flex gap-1 border-b border-ink-100">
        <button
          v-for="item in channels"
          :id="`case-contact-tab-${item.channel}`"
          :key="item.channel"
          type="button"
          role="tab"
          :aria-selected="item.channel === selected"
          :aria-controls="`case-contact-panel-${item.channel}`"
          class="-mb-px inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
          :class="item.channel === selected ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-600 hover:text-ink-900'"
          :data-testid="`case-contact-tab-${item.channel}`"
          @click="selectChannel(item.channel)"
        >
          {{ LABELS[item.channel] }}
          <span v-if="item.channel !== selected && item.unreadCount > 0" class="rounded-full bg-brand-600 px-1.5 font-num text-xs text-white">
            {{ item.unreadCount }}<span class="sr-only"> tin chưa đọc</span>
          </span>
        </button>
      </div>
      <p v-if="liveFailed" class="mb-2 text-xs text-ink-600" data-testid="case-contact-live-failed">Bấm Tải lại để xem tin mới.</p>
      <p v-if="channel && !current" class="text-sm text-ink-600" data-testid="case-contact-channel-missing">Kênh này chưa có cuộc trò chuyện.</p>
      <div v-else :id="`case-contact-panel-${selected}`" :role="channel ? undefined : 'tabpanel'" :aria-labelledby="channel ? undefined : `case-contact-tab-${selected}`"
        :class="workspace ? 'flex min-h-0 flex-1 flex-col' : ''">
        <SupportChatThread
          :thread="thread"
          side="staff"
          :counterpart-label="counterpartLabel"
          :placeholder="selected === 'customer' ? 'Nhắn khách hàng…' : 'Nhắn kỹ thuật viên…'"
          :can-claim="canClaim"
          :claiming="claiming"
          :workspace="workspace"
          :focus-request="focusComposer"
          :draft-actions="canManageDraft"
          :can-open-booking="auth.hasPermission('booking:read_all')"
          @claim="emit('claim')"
          @draft-manage="emit('draft-manage', $event)"
        >
          <template v-if="$slots['customer-tools'] && selected === 'customer'" #composer-tools><slot name="customer-tools" /></template>
        </SupportChatThread>
      </div>
    </template>
  </section>
</template>
