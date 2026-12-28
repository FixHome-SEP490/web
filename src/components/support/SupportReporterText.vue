<script setup lang="ts">
// SM-04: what the reporter wrote, named by who wrote it, so it is never read as a manager's note (and the other way round).
import { computed } from 'vue';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import { supportAuthorLabel } from '../../pages/console/support-cases.utils';

const props = defineProps<{
  supportCase: Pick<SupportCaseDetail, 'reason' | 'description' | 'createdByUserId' | 'customerId' | 'technicianId' | 'contactSource'>
    & { quoteDispute?: { customerReason?: string | null; technicianReason?: string | null } | null };
  /** The page already shows the short reason in its heading. */
  detailOnly?: boolean;
}>();

const paragraphs = computed(() => {
  const { reason, description, quoteDispute } = props.supportCase;
  // The disputed quotation already shows both sides' own reasons.
  const shown = new Set([quoteDispute?.customerReason, quoteDispute?.technicianReason].map((text) => text?.trim()).filter(Boolean));
  if (props.detailOnly && reason) shown.add(reason.trim());
  return [...new Set([reason, description].map((text) => text?.trim() ?? ''))].filter((text) => text && !shown.has(text));
});
</script>

<template>
  <div v-if="paragraphs.length" class="text-sm" data-testid="support-reporter-text">
    <p class="mb-0.5 text-xs text-ink-500" data-testid="support-reporter-label">{{ supportAuthorLabel(supportCase) }}</p>
    <p v-for="(text, index) in paragraphs" :key="index" class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]" :class="index ? 'mt-1' : ''">{{ text }}</p>
  </div>
</template>
