<script setup lang="ts">
// "Soạn đơn hộ khách" opened from the support inbox: the same form as on the case page, over the conversation. The
// drawer keeps what was typed when it is closed and reads the drafts again when it is opened.
import { computed, useTemplateRef, watch } from 'vue';
import { X } from 'lucide-vue-next';
import AssistedBookingDraftPanel from './AssistedBookingDraftPanel.vue';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import type { DraftAssistAccess } from '../../utils/assisted-draft-access';
import { useDialogFocus } from '../../composables/useDialogFocus';

const props = defineProps<{
  open: boolean;
  supportCase: SupportCaseDetail;
  currentUserId: string | null;
  access: DraftAssistAccess;
  customerName?: string | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'changed'): void }>();

const panel = useTemplateRef<{ load: () => Promise<void>; busy: boolean }>('panel');
const dialog = useTemplateRef<HTMLElement>('dialog');
const sending = computed(() => !!panel.value?.busy);

function close() {
  // A draft on its way keeps the drawer open until the server answers.
  if (!sending.value) emit('close');
}
const { onDialogKeydown } = useDialogFocus(dialog, () => props.open, close);
// The panel reads by itself when it is first mounted.
let opened = false;
watch(() => props.open, (open) => {
  if (!open) return;
  if (opened) void panel.value?.load();
  opened = true;
}, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-drawer">
      <div
        v-show="open"
        ref="dialog"
        class="fixed inset-0 z-50 flex justify-end bg-ink-950/45 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assisted-draft-drawer-title"
        data-testid="assisted-draft-drawer"
        @click.self="close"
        @keydown="onDialogKeydown"
      >
        <section class="fh-drawer-panel flex h-full w-full max-w-2xl flex-col overflow-y-auto overscroll-contain border-l border-ink-200 bg-white shadow-(--shadow-e3)">
          <header class="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-200/80 bg-ink-25/95 px-4 py-3 backdrop-blur sm:px-6">
            <div class="min-w-0">
              <h2 id="assisted-draft-drawer-title" class="text-lg font-semibold text-ink-900">Soạn đơn hộ khách</h2>
              <p v-if="customerName" class="truncate text-sm text-ink-600">{{ customerName }}</p>
            </div>
            <button type="button" class="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-900 focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
              aria-label="Đóng" :disabled="sending" data-testid="assisted-draft-drawer-close" @click="close">
              <X :size="18" aria-hidden="true" />
            </button>
          </header>
          <div class="p-4 sm:p-6">
            <AssistedBookingDraftPanel v-if="access.ready" ref="panel" embedded :support-case="supportCase" :current-user-id="currentUserId"
              :disabled="disabled" @changed="emit('changed')" />
            <div v-else class="space-y-1 text-sm text-ink-700" role="status" data-testid="assisted-draft-drawer-blocked">
              <p v-for="reason in access.reasons" :key="reason">{{ reason }}</p>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
