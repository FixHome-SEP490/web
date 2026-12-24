<script setup lang="ts">
// L07e: one folding part of a directory drawer. The heading is a real button (aria-expanded); the number is the
// rows the server sent ("10+" at its cap, never a total). The action slot (a link) sits beside the button,
// never inside it. Folded content stays in the page, only hidden.
import { ref, useId } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { directoryCountLabel, DIRECTORY_LIST_CAP } from '../../pages/console/sm-directory-rows';

const props = withDefaults(defineProps<{
  title: string;
  count?: number | null;
  /** One line shown next to the title, folded or not. */
  summary?: string;
  defaultOpen?: boolean;
}>(), {
  count: null,
  summary: '',
  defaultOpen: false,
});

const open = ref(props.defaultOpen);
const bodyId = `directory-section-${useId()}`;
</script>

<template>
  <section>
    <div class="flex items-center justify-between gap-2">
      <h3 class="min-w-0 flex-1">
        <button
          type="button"
          class="flex min-h-11 w-full cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] text-left font-semibold text-ink-900 hover:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          :aria-expanded="open"
          :aria-controls="bodyId"
          data-testid="directory-section-toggle"
          @click="open = !open"
        >
          <ChevronRight
            :size="16"
            class="shrink-0 text-ink-500 transition-transform duration-200 motion-reduce:transition-none"
            :class="open ? 'rotate-90' : ''"
            aria-hidden="true"
          />
          <span class="shrink-0">{{ title }}<span v-if="count !== null" class="font-num font-medium text-ink-600" data-testid="directory-section-count"> ({{ directoryCountLabel(count) }})</span><span v-if="count !== null && count >= DIRECTORY_LIST_CAP" class="sr-only">, chỉ hiện {{ DIRECTORY_LIST_CAP }} mục gần nhất</span></span>
          <span v-if="summary" class="min-w-0 truncate text-xs font-normal text-ink-600">{{ summary }}</span>
        </button>
      </h3>
      <slot name="action" />
    </div>
    <div v-show="open" :id="bodyId" class="pl-5.5" data-testid="directory-section-body">
      <slot />
    </div>
  </section>
</template>
