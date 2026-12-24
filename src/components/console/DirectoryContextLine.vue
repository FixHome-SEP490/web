<script setup lang="ts">
// L07(a): one line under a support or warranty row saying what it belongs to. Nothing for a parent the viewer may
// not read; the order code links to the order only when the viewer may open orders.
import { computed } from 'vue';
import type { DirectoryContext } from '../../api/sm-directory.api';
import { directoryContextLine } from '../../pages/console/sm-directory-rows';

const props = defineProps<{ context?: DirectoryContext | null; canOpenOrder: boolean }>();
const line = computed(() => directoryContextLine(props.context));
</script>

<template>
  <span v-if="line" class="block truncate text-ink-600" data-testid="directory-context">
    <router-link
      v-if="line.orderId && canOpenOrder"
      :to="`/console/orders/${encodeURIComponent(line.orderId)}`"
      class="font-medium text-brand-700 hover:underline"
      data-testid="directory-context-order"
    >{{ line.text }}</router-link>
    <template v-else>{{ line.text }}</template>
  </span>
</template>
