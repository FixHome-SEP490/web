<script setup lang="ts">
// The "Soạn đơn hộ khách" button of a support case, the same on the case page and next to the customer chat. It stays
// visible when it cannot be used, with every reason beside it and "Nhận phụ trách" when that is what is missing.
import { useId } from 'vue';
import { CalendarPlus } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import type { DraftAssistAccess } from '../../utils/assisted-draft-access';

defineProps<{
  access: DraftAssistAccess;
  /** The claim can be sent from here (false when the screen already shows that button). */
  canClaim?: boolean;
  claiming?: boolean;
}>();
const emit = defineEmits<{ (e: 'open'): void; (e: 'claim'): void }>();
const reasonId = `draft-assist-reason-${useId()}`;
</script>

<template>
  <div v-if="access.visible" class="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="draft-assist">
    <FhButton
      variant="secondary"
      :disabled="!access.ready"
      :aria-describedby="access.reasons.length ? reasonId : undefined"
      data-testid="draft-assist-open"
      @click="emit('open')"
    ><CalendarPlus :size="16" aria-hidden="true" />Soạn đơn hộ khách</FhButton>
    <FhButton v-if="access.unclaimed && canClaim" :loading="claiming" :disabled="claiming" data-testid="draft-assist-claim" @click="emit('claim')">Nhận phụ trách</FhButton>
    <div v-if="access.reasons.length" :id="reasonId" class="min-w-0 basis-60 grow text-xs text-ink-600 [overflow-wrap:anywhere]" data-testid="draft-assist-reason">
      <p v-for="reason in access.reasons" :key="reason">{{ reason }}</p>
    </div>
  </div>
</template>
