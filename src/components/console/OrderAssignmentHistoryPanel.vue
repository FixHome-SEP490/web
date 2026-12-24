<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Wrench } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import { ordersApi } from '../../api/orders.api';
import { getHttpStatus } from '../../api/client';
import { roleLabel } from './console-labels';
import {
  assignmentSpan,
  technicianAtCancelView,
  type AssignmentHistory,
} from '../../utils/cancellation-history';
import { vnDateTimeString } from '../../utils/vn-time';

// L02: "Thợ từng phụ trách" on the staff order detail. Names and ids only, oldest first. The assignment a
// cancellation ended comes from the id the server saved with it; nothing is inferred from times.
const props = defineProps<{
  orderId: string;
  accessToken: string | null;
  sessionKey: string;
  canRead: boolean;
  /** Changes when the order moves (status, current assignment) so the history is read again. */
  refreshKey?: string;
}>();

type LoadState = 'idle' | 'loading' | 'ready' | 'forbidden' | 'not_found' | 'error';
const state = ref<LoadState>('idle');
const history = ref<AssignmentHistory | null>(null);
let generation = 0;
let controller: AbortController | null = null;

async function load() {
  const requestGeneration = ++generation;
  controller?.abort();
  controller = null;
  if (!props.canRead || !props.accessToken || !props.orderId) {
    history.value = null;
    state.value = 'idle';
    return;
  }
  const current = new AbortController();
  controller = current;
  if (!history.value) state.value = 'loading';
  try {
    const next = await ordersApi.getAssignmentHistory(props.orderId, { accessToken: props.accessToken, signal: current.signal });
    if (requestGeneration !== generation) return;
    history.value = next;
    state.value = 'ready';
  } catch (error) {
    if (requestGeneration !== generation) return;
    history.value = null;
    const status = getHttpStatus(error);
    state.value = status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'error';
  } finally {
    if (controller === current) controller = null;
  }
}

watch(() => [props.orderId, props.sessionKey, props.canRead] as const, () => {
  history.value = null;
  void load();
}, { immediate: true });
watch(() => props.refreshKey, (next, previous) => {
  if (next !== previous) void load();
});
onUnmounted(() => {
  generation += 1;
  controller?.abort();
});

/** Assignment ids that held the order when it was cancelled (recorded only). */
const heldAtCancel = computed(() => new Set(
  (history.value?.cancellations ?? [])
    .filter((c) => c.assignmentAtCancel.status === 'recorded' && c.assignmentAtCancel.assignmentId)
    .map((c) => c.assignmentAtCancel.assignmentId as string),
));

const rows = computed(() => (history.value?.assignments ?? []).map((a) => ({
  ...a,
  name: a.technicianName ?? 'Chưa có tên thợ',
  span: assignmentSpan(a.assignedAt, a.unassignedAt) ?? 'Chưa có giờ nhận',
  current: a.id === history.value?.currentAssignmentId,
  heldAtCancel: heldAtCancel.value.has(a.id),
})));

/** Cancellations that do not point at one of the rows above get their own honest line. */
const otherCancellations = computed(() => {
  const ids = new Set((history.value?.assignments ?? []).map((a) => a.id));
  return (history.value?.cancellations ?? [])
    .filter((c) => !(c.assignmentAtCancel.status === 'recorded' && c.assignmentAtCancel.assignmentId && ids.has(c.assignmentAtCancel.assignmentId)))
    .map((c) => {
      const when = c.createdAt ? vnDateTimeString(c.createdAt) : null;
      const who = c.actor ? roleLabel(c.actor) : null;
      return {
        id: c.id,
        heading: ['Lần huỷ', when ? `lúc ${when}` : null, who ? `(${who})` : null].filter(Boolean).join(' '),
        view: technicianAtCancelView(c.assignmentAtCancel),
      };
    });
});
</script>

<template>
  <section
    v-if="canRead"
    class="rounded-2xl border border-ink-100 bg-white p-5 shadow-xs"
    aria-labelledby="order-assignment-history-title"
    data-testid="order-assignment-history"
  >
    <div class="mb-3.5 flex items-center justify-between gap-2">
      <h2 id="order-assignment-history-title" class="flex items-center gap-2 text-sm font-semibold text-ink-900">
        <Wrench :size="16" class="text-brand-600" aria-hidden="true" />
        <span>Thợ từng phụ trách</span>
      </h2>
      <span v-if="state === 'ready' && rows.length" class="font-num text-xs text-ink-500">{{ rows.length }} lượt</span>
    </div>

    <div v-if="state === 'loading' || state === 'idle'" class="space-y-2" aria-hidden="true">
      <FhSkeleton width="50%" height="16px" />
      <FhSkeleton width="33%" height="16px" />
    </div>

    <p v-else-if="state === 'forbidden'" class="text-sm text-ink-600" role="status">Bạn không có quyền xem lịch sử thợ của đơn này.</p>
    <p v-else-if="state === 'not_found'" class="text-sm text-ink-600" role="status">Không tìm thấy lịch sử thợ của đơn này.</p>
    <div v-else-if="state === 'error'" class="flex flex-wrap items-center gap-3" role="status">
      <p class="text-sm text-danger-700">Chưa tải được lịch sử thợ.</p>
      <FhButton variant="ghost" size="sm" data-testid="order-assignment-history-retry" @click="load">Thử lại</FhButton>
    </div>

    <template v-else>
      <p v-if="!rows.length" class="text-sm text-ink-500">Đơn chưa có thợ nào nhận.</p>
      <ol v-else class="space-y-2.5">
        <li
          v-for="(row, index) in rows"
          :key="row.id"
          class="flex flex-col gap-0.5 border-b border-ink-100 pb-2.5 last:border-b-0 last:pb-0"
          data-testid="order-assignment-row"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-num text-xs text-ink-400">{{ index + 1 }}.</span>
            <span class="text-sm font-semibold text-ink-900">{{ row.name }}</span>
            <span
              v-if="row.current"
              class="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-brand-700"
              data-testid="order-assignment-current"
            >Đang phụ trách</span>
            <span
              v-if="row.heldAtCancel"
              class="rounded-full border border-warning-200 bg-warning-50 px-2 py-0.5 text-[11px] font-medium text-warning-800"
              data-testid="order-assignment-held-at-cancel"
            >Giữ đơn lúc huỷ</span>
          </div>
          <p class="pl-4 font-num text-xs text-ink-500">{{ row.span }}</p>
        </li>
      </ol>

      <ul v-if="otherCancellations.length" class="mt-3 space-y-1.5 border-t border-ink-100 pt-3">
        <li v-for="item in otherCancellations" :key="item.id" class="text-xs" data-testid="order-assignment-cancel-note">
          <span class="text-ink-600">{{ item.heading }}:</span>
          <span
            class="ml-1"
            :class="item.view.tone === 'warning' ? 'font-medium text-warning-700' : item.view.tone === 'muted' ? 'text-ink-500' : 'text-ink-900'"
          >{{ item.view.title }}</span>
          <span v-if="item.view.detail" class="ml-1 text-ink-500">({{ item.view.detail }})</span>
        </li>
      </ul>
    </template>
  </section>
</template>
