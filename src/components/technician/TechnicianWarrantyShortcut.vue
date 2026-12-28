<script setup lang="ts">
// FH-07: the way to warranty claims on a phone, where the bottom tabs have no room for it. Hidden on wide screens: the
// sidebar already lists it with the same count.
import { computed } from 'vue';
import { ChevronRight, ShieldCheck } from 'lucide-vue-next';
import { useCachedQuery } from '../../composables/useCachedQuery';
import { sharedQueries } from '../../lib/queries';
import { technicianWarrantyPath } from '../../utils/warranty-claim';

const { data: count } = useCachedQuery<number>(sharedQueries.technicianWarrantyTodoCount);
const todo = computed(() => count.value ?? 0);
// Unknown (loading, failed read) is not zero: the link stays, without a number.
const hint = computed(() => {
  if (count.value === undefined) return 'Xem các yêu cầu bảo hành của bạn';
  return todo.value > 0 ? `${todo.value} yêu cầu cần xử lý` : 'Không có yêu cầu cần xử lý';
});
</script>

<template>
  <router-link
    :to="technicianWarrantyPath(todo)"
    class="lg:hidden flex min-h-14 items-center gap-3 rounded-2xl border bg-white px-4 py-3 transition-colors hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    :class="todo > 0 ? 'border-warning-200' : 'border-ink-200'"
    data-testid="tech-warranty-shortcut"
  >
    <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
      <ShieldCheck :size="18" aria-hidden="true" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-semibold text-ink-900">Bảo hành</span>
      <span class="block truncate text-xs" :class="todo > 0 ? 'font-medium text-warning-800' : 'text-ink-500'">{{ hint }}</span>
    </span>
    <ChevronRight :size="18" class="shrink-0 text-ink-400" aria-hidden="true" />
  </router-link>
</template>
