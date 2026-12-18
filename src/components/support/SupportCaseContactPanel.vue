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

const props = defineProps<{
  caseId: string;
  /** Changes when the case changes (claim, close): the thread states are read again. */
  caseVersion: string;
  canClaim: boolean;
  claiming: boolean;
}>();
const emit = defineEmits<{
  (e: 'claim'): void;
  /** True once the case is known to have a thread, false when it has none (404); the next step hides its button. */
  (e: 'availability', available: boolean): void;
}>();

const auth = useAuthStore();
const channels = ref<SupportChatChannelState[]>([]);
const selected = ref<SupportChatChannel>('customer');
const loaded = ref(false);
const hidden = ref(false);
const listError = ref('');
const liveFailed = ref(false);
let generation = 0;

const LABELS: Record<SupportChatChannel, string> = { customer: 'Khách hàng', technician: 'Kỹ thuật viên' };
const current = computed(() => channels.value.find((item) => item.channel === selected.value) ?? null);
const counterpartLabel = computed(() => current.value?.counterpart?.fullName ?? LABELS[selected.value]);

const thread = useSupportChatThread({
  caseId: computed(() => (loaded.value && !hidden.value ? props.caseId : null)),
  side: 'staff',
  channel: selected,
  userId: computed(() => auth.user?.id),
  active: computed(() => loaded.value && !hidden.value && !!current.value),
  initialState: current,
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
    if (pickUnread || !list.some((item) => item.channel === selected.value)) {
      selected.value = list.find((item) => item.unreadCount > 0)?.channel ?? list[0]?.channel ?? 'customer';
    }
  } catch (failure) {
    if (run !== generation) return;
    const kind = supportChatFailure(failure);
    // L3: no thread on this case is not an error for the manager.
    if (kind === 'not_found') { hidden.value = true; emit('availability', false); }
    else listError.value = kind === 'forbidden' || kind === 'unauthorized' ? 'Bạn không còn quyền xem cuộc trò chuyện này.' : 'Không tải được tin nhắn.';
  } finally {
    if (run === generation) loaded.value = true;
  }
}

async function join() {
  if (hidden.value) return;
  liveFailed.value = !(await chatSocketService.supportChatJoin(props.caseId)) && chatSocketService.connected;
}

const unsubscribe = chatSocketService.subscribe({
  onReady: () => { void join(); void loadChannels(false); },
});

onMounted(async () => {
  await loadChannels(true);
  await join();
});
onBeforeUnmount(() => {
  unsubscribe();
  generation += 1;
  chatSocketService.supportChatLeave(props.caseId);
});

watch(() => props.caseId, async (_next, previous) => {
  if (previous) chatSocketService.supportChatLeave(previous);
  loaded.value = false;
  hidden.value = false;
  channels.value = [];
  await loadChannels(true);
  await join();
});
watch(() => props.caseVersion, () => { void loadChannels(false); });

function selectChannel(channel: SupportChatChannel) {
  selected.value = channel;
}

/** Opened from the next-step block (CONTACT_CUSTOMER). */
function focusChannel(channel: SupportChatChannel) {
  if (channels.value.some((item) => item.channel === channel)) selected.value = channel;
}
defineExpose({ focusChannel });
</script>

<template>
  <section
    v-if="!hidden"
    id="case-contact"
    tabindex="-1"
    class="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-4 shadow-xs focus:outline-none sm:p-6"
    aria-labelledby="case-contact-title"
    data-testid="case-contact-panel"
  >
    <div class="mb-3 flex items-center gap-2.5">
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
      <div role="tablist" aria-label="Kênh liên hệ" class="mb-3 flex gap-1 border-b border-ink-100">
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
      <div :id="`case-contact-panel-${selected}`" role="tabpanel" :aria-labelledby="`case-contact-tab-${selected}`">
        <SupportChatThread
          :thread="thread"
          side="staff"
          :counterpart-label="counterpartLabel"
          :placeholder="selected === 'customer' ? 'Nhắn khách hàng…' : 'Nhắn kỹ thuật viên…'"
          :can-claim="canClaim"
          :claiming="claiming"
          @claim="emit('claim')"
        />
      </div>
    </template>
  </section>
</template>
