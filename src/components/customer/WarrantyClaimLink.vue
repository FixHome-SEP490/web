<script setup lang="ts">
// One warranty claim as a row that opens its own page (PO 29/11/2026: warranty is no longer drawn inside the order).
import { computed } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import type { WarrantyClaimView } from '../../api/orders.api';
import { claimDisplayMeta, warrantyClaimToneClasses } from '../../utils/warranty-claim';
import { formatDateTimeVN } from '../../utils/formatters';
import { SLOT_LABELS } from '../../utils/booking-session';
import { formatDayKey } from '../../utils/warranty-schedule';

const props = defineProps<{ claim: WarrantyClaimView }>();

const meta = computed(() => claimDisplayMeta(props.claim));
// The appointment only matters until the technician has been; after that it is stale.
const schedule = computed(() => {
  if (!['submitted', 'accepted'].includes(props.claim.status)) return '';
  const { preferredDate, preferredSlot, inspectionScheduledAt } = props.claim;
  if (preferredDate && preferredSlot) return `Hẹn ${SLOT_LABELS[preferredSlot]}, ${formatDayKey(preferredDate)}`;
  return inspectionScheduledAt ? `Hẹn ${formatDateTimeVN(inspectionScheduledAt)}` : '';
});
</script>

<template>
  <router-link
    :to="`/app/warranties/${claim.id}`"
    class="flex items-center gap-3 rounded-xl border border-ink-200 bg-white p-4 text-sm transition-colors hover:bg-ink-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    data-testid="warranty-claim-link"
  >
    <div class="min-w-0 flex-1 space-y-1">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-base font-semibold text-ink-900">{{ claim.description?.trim() || 'Yêu cầu bảo hành' }}</span>
        <span class="inline-flex items-center h-7 px-2.5 rounded-lg text-sm font-medium" :class="warrantyClaimToneClasses[meta.tone]">{{ meta.label }}</span>
      </div>
      <p v-if="schedule" class="text-ink-600 font-num">{{ schedule }}</p>
      <p class="text-xs text-ink-500">Gửi lúc {{ formatDateTimeVN(claim.submittedAt) }}</p>
    </div>
    <ChevronRight :size="18" class="shrink-0 text-ink-400" aria-hidden="true" />
  </router-link>
</template>
