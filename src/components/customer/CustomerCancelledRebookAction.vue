<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import FhButton from '../FhButton.vue';
import { readRepairFailureSources } from '../../api/failed-repair.api';
import { supportCasesApi } from '../../api/support-cases.api';
import { repairFailureWizardLocation } from '../../utils/customer-rebook-routing';

type Kind = 'repair-failure' | 'interrupted' | 'ordinary' | 'rebooked' | null;
const props = defineProps<{ bookingId: string; orderId: string; status: string }>();
const emit = defineEmits<{ legacy: [] }>();
const router = useRouter();
const kind = ref<Kind>(null);
const sourceIds = ref<string[]>([]);
const rebookBookingId = ref<string | null>(null);
const loading = ref(false);
const failed = ref(false);
const retryToken = ref(0);
let generation = 0;

async function classify() {
  const request = ++generation;
  kind.value = null;
  sourceIds.value = [];
  rebookBookingId.value = null;
  failed.value = false;
  if (!props.bookingId || !props.orderId || String(props.status).toUpperCase() !== 'CANCELLED') {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const repairSources = await readRepairFailureSources(props.bookingId);
    if (request !== generation) return;
    if (repairSources) {
      sourceIds.value = repairSources;
      kind.value = 'repair-failure';
      return;
    }
    // B02: the server says the case waits for the customer's new booking (nextStep) and names the booking whose
    // interruption draft opens (rebookBookingId). Neither the resolution code nor the order's booking is used here.
    const result = await supportCasesApi.listMine({ serviceOrderId: props.orderId, limit: 50 });
    if (request !== generation) return;
    const interruptionTypes = ['mid_job_interruption', 'technician_replacement'];
    // B03: a case whose proposal the customer accepted is the source of its own draft, whatever its type, and the
    // order never goes back to the ordinary rebook (the server refuses it).
    const consented = (item: typeof result.data[number]) => item.rebookProposal?.status === 'ACCEPTED';
    const waiting = result.data.filter(item => item.nextStep === 'CONFIRM_REBOOK');
    const ready = waiting.find(item => item.serviceOrderId === props.orderId && !!item.rebookBookingId
      && (interruptionTypes.includes(item.caseType) || consented(item)));
    const interrupted = !!ready;
    if (ready) rebookBookingId.value = ready.rebookBookingId;
    // Already booked again on consent (waiting for a technician, or a new order): nothing more to book here.
    const rebooked = !interrupted && result.data.some(item => consented(item)
      && (item.nextStep === 'WAIT_FOR_TECHNICIAN' || item.nextStep === 'VIEW_NEW_ORDER'));
    // Waiting without a draft the server can open, an interruption still being handled, or a case that does not
    // match: no action until it is clear (never the ordinary rebook).
    const undecided = result.data.some(item => (interruptionTypes.includes(item.caseType) || consented(item))
      && (item.status === 'open' || item.status === 'in_review'));
    if (rebooked) {
      kind.value = 'rebooked';
      return;
    }
    if ((waiting.length && !interrupted) || (!interrupted && undecided)) throw new Error('Interruption source case is not settled.');
    kind.value = interrupted ? 'interrupted' : 'ordinary';
  } catch {
    if (request === generation) failed.value = true;
  } finally {
    if (request === generation) loading.value = false;
  }
}

function open() {
  if (loading.value || failed.value) return;
  if (kind.value === 'repair-failure') void router.push(repairFailureWizardLocation(sourceIds.value));
  else if (kind.value === 'interrupted' && rebookBookingId.value) void router.push({ path: '/app/bookings/new', query: { interruptionRebook: rebookBookingId.value } });
  else if (kind.value === 'ordinary') emit('legacy');
}

watch(() => [props.bookingId, props.orderId, props.status, retryToken.value], classify);
onMounted(classify);
</script>

<template>
  <div v-if="String(status).toUpperCase() === 'CANCELLED'" class="flex items-center gap-2" data-testid="cancelled-rebook-action">
    <FhButton v-if="loading" variant="secondary" size="sm" loading disabled data-testid="cancelled-rebook-classifying">Đang kiểm tra đặt lại…</FhButton>
    <FhButton v-else-if="kind === 'repair-failure'" variant="secondary" size="sm" data-testid="cancelled-rebook-repair-failure" @click="open">Đặt lại</FhButton>
    <FhButton v-else-if="kind === 'interrupted'" variant="secondary" size="sm" data-testid="cancelled-rebook-interrupted" @click="open">Đặt lịch mới</FhButton>
    <FhButton v-else-if="kind === 'ordinary'" variant="secondary" size="sm" data-testid="cancelled-rebook-legacy" @click="open">Đặt lại thợ</FhButton>
    <span v-else-if="kind === 'rebooked'" class="text-xs text-ink-600" data-testid="cancelled-rebook-done">Đã đặt lịch hẹn mới</span>
    <div v-else-if="failed" class="flex items-center gap-2 text-xs text-danger-700" role="alert" data-testid="cancelled-rebook-error">
      <span>Chưa xác định được cách đặt lại đơn này.</span>
      <button type="button" class="font-semibold underline" data-testid="cancelled-rebook-retry" @click="retryToken++">Thử lại</button>
    </div>
  </div>
</template>
