<script setup lang="ts">
// SM-04: one photo in a support thread. The bytes come through the authenticated route of that thread, never a public
// link; a photo this tab is sending or has just sent shows its local copy.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ImageOff, Loader2 } from 'lucide-vue-next';
import ChatImageLightbox from '../chat/ChatImageLightbox.vue';
import { getHttpStatus } from '../../api/client';

const props = defineProps<{
  /** Null while the photo is still being sent. */
  messageId: string | null;
  localUrl?: string | null;
  mimeType?: string;
  read: (messageId: string) => Promise<Blob>;
}>();
const emit = defineEmits<{ /** The photo now has its real height: the timeline may need to follow it. */ (e: 'shown'): void }>();

const stored = ref<string | null>(null);
const state = ref<'loading' | 'ready' | 'failed' | 'gone'>('loading');
const open = ref(false);
let run = 0;

const source = computed(() => props.localUrl ?? stored.value);
const downloadName = computed(() => {
  const mime = props.mimeType ?? '';
  return `fixhome-ho-tro.${mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg'}`;
});

function release() {
  if (stored.value) URL.revokeObjectURL(stored.value);
  stored.value = null;
}

async function load() {
  const current = ++run;
  release();
  if (props.localUrl || !props.messageId) {
    state.value = 'ready';
    return;
  }
  state.value = 'loading';
  try {
    const blob = await props.read(props.messageId);
    if (current !== run) return;
    stored.value = URL.createObjectURL(blob);
    state.value = 'ready';
  } catch (failure) {
    if (current !== run) return;
    const status = getHttpStatus(failure);
    state.value = status === 403 || status === 404 ? 'gone' : 'failed';
  }
}
watch(() => [props.messageId, props.localUrl] as const, () => void load(), { immediate: true });
onBeforeUnmount(() => {
  run += 1;
  release();
});
</script>

<template>
  <div class="w-60 max-w-full overflow-hidden rounded-xl border border-ink-200 bg-ink-50" data-testid="support-chat-image">
    <button
      v-if="source"
      type="button"
      class="block w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
      aria-label="Xem ảnh phóng to"
      data-testid="support-chat-image-open"
      @click="open = true"
    >
      <img :src="source" alt="Ảnh gửi trong cuộc trò chuyện hỗ trợ" class="block max-h-72 w-full object-cover" @load="emit('shown')" />
    </button>
    <div v-else class="flex min-h-32 flex-wrap items-center justify-center gap-x-2 px-3 text-center text-xs text-ink-600" :role="state === 'loading' ? 'status' : 'alert'">
      <Loader2 v-if="state === 'loading'" :size="16" class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <ImageOff v-else :size="16" aria-hidden="true" />
      <span>{{ state === 'loading' ? 'Đang tải ảnh…' : state === 'gone' ? 'Ảnh này không xem được.' : 'Chưa tải được ảnh.' }}</span>
      <button v-if="state === 'failed'" type="button" class="min-h-11 cursor-pointer px-1 font-medium text-brand-700 hover:underline" data-testid="support-chat-image-reload" @click="load">Tải lại</button>
    </div>
    <ChatImageLightbox :open="open" :src="source" alt="Ảnh gửi trong cuộc trò chuyện hỗ trợ" :download-name="downloadName" @close="open = false" />
  </div>
</template>
