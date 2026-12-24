<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ExternalLink, Image as ImageIcon } from 'lucide-vue-next';
import ChatImageLightbox from '../chat/ChatImageLightbox.vue';
import { supportCasesApi } from '../../api/support-cases.api';
import { getHttpStatus } from '../../api/client';

/**
 * A07: evidence of one case for Console. A stored evidence id opens through the case's own reader (short-lived
 * private link, asked again on every open and never kept); an old public link keeps the former behaviour.
 */
const props = defineProps<{
  caseId: string;
  refs: readonly string[];
  /** Appeals of a cancelled order: the https links are photos the technician sent, so they show on the page. */
  linkImages?: boolean;
}>();

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
type ItemState = 'idle' | 'loading' | 'missing' | 'failed';

const states = ref<Record<string, ItemState>>({});
/** 403: this account may not view case images; no view buttons at all. */
const forbidden = ref(false);
/** A photo link that does not load falls back to the plain link. */
const brokenImages = ref<string[]>([]);
const viewer = ref<{ src: string; label: string } | null>(null);
let generation = 0;

const items = computed(() => props.refs.map((value, index) => ({
  value,
  label: `Bằng chứng ${index + 1}`,
  kind: isSafeLink(value) ? 'link' as const : UUID.test(value) ? 'stored' as const : 'text' as const,
})));

function isSafeLink(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function openLink(value: string) {
  if (isSafeLink(value)) window.open(value, '_blank', 'noopener,noreferrer');
}

/** Loads the image before showing it, so an expired or broken link is caught here and asked for again once. */
function preload(src: string): Promise<boolean> {
  if (typeof Image === 'undefined') return Promise.resolve(true);
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = src;
  });
}

async function view(evidenceId: string, label: string) {
  if (forbidden.value || states.value[evidenceId] === 'loading') return;
  const gen = generation;
  const caseId = props.caseId;
  states.value = { ...states.value, [evidenceId]: 'loading' };
  let outcome: ItemState = 'failed';
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const link = await supportCasesApi.getEvidence(caseId, evidenceId);
      if (gen !== generation) return;
      if (await preload(link.url)) {
        if (gen !== generation) return;
        viewer.value = { src: link.url, label };
        outcome = 'idle';
        break;
      }
      if (gen !== generation) return;
    }
  } catch (failure) {
    if (gen !== generation) return;
    const status = getHttpStatus(failure);
    if (status === 403) forbidden.value = true;
    outcome = status === 404 ? 'missing' : 'failed';
  }
  states.value = { ...states.value, [evidenceId]: outcome };
}

function viewImage(src: string, label: string) {
  viewer.value = { src, label };
}

function closeViewer() {
  // The link is not kept after the image is closed; the next open asks again.
  viewer.value = null;
}

// A05: another case drops every link, state and open image of the previous one.
watch(() => props.caseId, () => {
  generation += 1;
  states.value = {};
  forbidden.value = false;
  brokenImages.value = [];
  viewer.value = null;
});
</script>

<template>
  <div>
    <div v-if="items.length" class="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3" data-testid="support-evidence-list">
      <div
        v-for="item in items"
        :key="item.value"
        class="flex min-w-0 items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5"
        data-testid="support-evidence-item"
      >
        <div v-if="!(item.kind === 'link' && linkImages && !brokenImages.includes(item.value))" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
          <ImageIcon :size="16" aria-hidden="true" />
        </div>
        <div class="min-w-0 flex-1 text-sm">
          <button
            v-if="item.kind === 'link' && linkImages && !brokenImages.includes(item.value)"
            type="button"
            class="block w-full cursor-pointer rounded-lg focus-visible:ring-2 focus-visible:ring-brand-500"
            :aria-label="`Phóng to ${item.label.toLowerCase()}`"
            data-testid="support-evidence-image"
            @click="viewImage(item.value, item.label)"
          >
            <img
              :src="item.value"
              :alt="item.label"
              loading="lazy"
              referrerpolicy="no-referrer"
              class="h-40 w-full rounded-lg bg-white object-contain"
              @error="brokenImages = [...brokenImages, item.value]"
            />
          </button>
          <a
            v-else-if="item.kind === 'link'"
            :href="item.value"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex max-w-full items-center gap-1 truncate font-medium text-blue-600 hover:text-blue-800 hover:underline"
            @click.prevent="openLink(item.value)"
          >
            <span>{{ item.label }}</span>
            <ExternalLink :size="13" class="shrink-0" aria-hidden="true" />
          </a>
          <template v-else-if="item.kind === 'stored'">
            <span v-if="forbidden" class="text-slate-600">{{ item.label }} · Tài khoản này không xem được ảnh</span>
            <template v-else>
              <button
                v-if="states[item.value] !== 'missing' && states[item.value] !== 'failed'"
                type="button"
                class="inline-flex min-h-11 cursor-pointer items-center font-medium text-blue-600 hover:text-blue-800 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
                :disabled="states[item.value] === 'loading'"
                :aria-busy="states[item.value] === 'loading' ? 'true' : undefined"
                data-testid="support-evidence-view"
                @click="view(item.value, item.label)"
              >{{ states[item.value] === 'loading' ? 'Đang mở ảnh…' : `Xem ${item.label.toLowerCase()}` }}</button>
              <span v-else-if="states[item.value] === 'missing'" class="text-slate-600" data-testid="support-evidence-missing">{{ item.label }} · Không có ảnh xem được</span>
              <span v-else role="alert" class="flex flex-wrap items-center gap-2 text-amber-800" data-testid="support-evidence-failed">
                <span>{{ item.label }} · Chưa xem được ảnh</span>
                <button
                  type="button"
                  class="inline-flex min-h-11 cursor-pointer items-center font-medium text-blue-600 underline focus-visible:ring-2 focus-visible:ring-brand-500"
                  data-testid="support-evidence-retry"
                  @click="view(item.value, item.label)"
                >Thử lại</button>
              </span>
            </template>
          </template>
          <span v-else class="break-all text-xs text-slate-600">{{ item.label }} · Không mở được từ đây</span>
        </div>
      </div>
    </div>
    <div v-else class="flex items-center justify-center gap-2 py-6 text-sm text-slate-400">
      <ImageIcon :size="18" class="text-slate-400" aria-hidden="true" />
      <span>Chưa có bằng chứng.</span>
    </div>
    <ChatImageLightbox
      :open="!!viewer"
      :src="viewer?.src ?? null"
      :alt="viewer?.label ?? 'Ảnh bằng chứng'"
      :caption="viewer?.label ?? null"
      download-name="fixhome-bang-chung.jpg"
      @close="closeViewer"
    />
  </div>
</template>
