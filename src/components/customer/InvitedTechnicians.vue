<script setup lang="ts">
// Whom the customer is waiting for (FH-08), from the booking itself: a reload keeps it, and an invitation sent by a
// service manager shows as well. It never says a technician is assigned before one accepted.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Star, User } from 'lucide-vue-next';
import FhCountdown from '../FhCountdown.vue';
import type { BookingInvitation } from '../../api/bookings.api';
import { invitedNextStep, invitedTechnicianRows } from '../../utils/invited-technicians';

const props = defineProps<{ invitations: BookingInvitation[] | undefined }>();

// An invitation runs out while the page is open: the sentence follows without waiting for the next read.
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 5_000); });
onBeforeUnmount(() => clearInterval(timer));

const rows = computed(() => invitedTechnicianRows(props.invitations, now.value));
const next = computed(() => invitedNextStep(rows.value));
</script>

<template>
  <section v-if="rows.length" class="space-y-3 rounded-2xl border border-ink-200 bg-white p-4 text-left text-sm" aria-label="Kỹ thuật viên được mời" data-testid="invited-technicians">
    <ul class="divide-y divide-ink-100">
      <li v-for="row in rows" :key="row.id" class="flex items-start gap-3 py-3 first:pt-0 last:pb-0" data-testid="invited-technician" :data-status="row.status">
        <span class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-100 text-ink-500">
          <img v-if="row.avatarUrl" :src="row.avatarUrl" alt="" class="h-full w-full object-cover" loading="lazy" />
          <User v-else :size="20" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="font-semibold text-ink-900 [overflow-wrap:anywhere]">{{ row.name }}</p>
          <p v-if="row.ratingText || row.tradesText" class="text-xs text-ink-600">
            <span v-if="row.ratingText" class="inline-flex items-center gap-1 whitespace-nowrap"><Star :size="13" class="text-warning-500" aria-hidden="true" />{{ row.ratingText }}</span><template v-if="row.ratingText && row.tradesText"> · </template>{{ row.tradesText }}
          </p>
          <p :class="row.status === 'waiting' ? 'font-medium text-ink-900' : 'text-ink-600'">{{ row.text }}</p>
          <FhCountdown v-if="row.expiresAt" :key="row.expiresAt" :expires-at="row.expiresAt" label="Còn" />
        </div>
      </li>
    </ul>
    <p v-if="next" class="text-pretty text-ink-600" data-testid="invited-next-step">{{ next }}</p>
  </section>
</template>
