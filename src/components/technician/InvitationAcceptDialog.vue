<script setup lang="ts">
// What a technician reads before accepting (PO 24/12/2026, 2.2): the risk badge and the guarantee are two separate
// facts. Calling or messaging (InvitationContactActions) never accepts.
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhCountdown from '../FhCountdown.vue';
import CustomerHighRiskBadge from './CustomerHighRiskBadge.vue';
import GuaranteeIndicator from './GuaranteeIndicator.vue';
import InvitationContactActions from './InvitationContactActions.vue';
import type { InvitationItem } from '../../api/bookings.api';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { sessionLabel } from '../../utils/booking-session';

const props = withDefaults(defineProps<{
  invitation: InvitationItem | null;
  /** The invitation left the list: it can no longer be accepted. */
  gone?: boolean;
  accepting?: boolean;
  declining?: boolean;
  refreshing?: boolean;
}>(), { gone: false, accepting: false, declining: false, refreshing: false });
const emit = defineEmits<{ accept: [invitation: InvitationItem]; decline: [invitation: InvitationItem]; close: []; refresh: [] }>();

const uid = useId();
const root = useTemplateRef<HTMLElement>('accept-dialog');
/** A call or message is loading. */
const contacting = ref(false);

const busy = computed(() => props.accepting || props.declining);
const close = () => { if (!busy.value) emit('close'); };
const { onDialogKeydown } = useDialogFocus(root, () => !!props.invitation, close);

// A button that starts loading is disabled and drops focus to the page, where Escape and Tab no longer reach this box:
// the box holds focus meanwhile, then the same button, or the phone link that replaced it, gets it back.
let pressed: Element | null = null;
watch(() => contacting.value || busy.value || props.refreshing, async (working) => {
  const active = document.activeElement;
  if (working) {
    if (!root.value?.contains(active)) return;
    pressed = active;
    root.value.focus({ preventScroll: true });
    return;
  }
  await nextTick();
  if (!root.value || document.activeElement !== root.value) return;
  const next = pressed?.isConnected ? pressed : root.value.querySelector('[data-testid="accept-phone"]');
  if (next instanceof HTMLElement) next.focus({ preventScroll: true });
});

const highRisk = computed(() => props.invitation?.customerHighRisk === true);
const guarantee = computed(() => props.invitation?.guarantee ?? null);
const canContact = computed(() => props.invitation?.contactAvailable === true && !props.gone);
const explanation = computed(() => {
  switch (guarantee.value?.status) {
    case 'HELD': return 'Đây là tiền khách đang giữ trong ví, không phải phí hay thu nhập chắc chắn của bạn.';
    case 'NONE':
      if (!highRisk.value) return '';
      return canContact.value
        ? 'Đơn chưa có khoản đảm bảo. Bạn có thể gọi hoặc nhắn tin xác nhận với khách trước khi nhận.'
        : 'Đơn chưa có khoản đảm bảo. Bạn cân nhắc trước khi nhận.';
    case 'UNKNOWN': return 'Tải lại để xem thông tin mới nhất. Bạn vẫn có thể nhận đơn.';
    default: return '';
  }
});
const session = computed(() => (props.invitation
  ? sessionLabel({ bookingMode: props.invitation.booking?.bookingMode, slot: props.invitation.booking?.slot, start: props.invitation.booking?.preferredStartAt }) : ''));
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-modal">
      <div v-if="invitation" class="fixed inset-0 z-[60] flex items-end justify-center bg-ink-900/60 sm:items-center sm:p-4" @click.self="close">
        <div
          ref="accept-dialog"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="`${uid}-title`"
          tabindex="-1"
          class="fh-modal-panel focus:outline-none max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-sm shadow-(--shadow-e3) sm:rounded-2xl sm:p-6"
          data-testid="invitation-accept-dialog"
          @keydown="onDialogKeydown"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-1">
              <h2 :id="`${uid}-title`" class="text-h2 font-semibold text-ink-900">Nhận đơn này?</h2>
              <p class="text-ink-700">{{ invitation.visitDevices ? `Lượt sửa ${invitation.visitDevices.length} thiết bị` : invitation.booking?.serviceName }} · {{ session }}</p>
              <p v-if="gone" role="alert" class="font-medium text-danger-700" data-testid="accept-gone">Lời mời này không còn hiệu lực.</p>
              <FhCountdown v-else :expires-at="invitation.expiresAt" />
            </div>
            <button type="button" aria-label="Đóng" :disabled="busy" class="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-500 hover:bg-ink-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" @click="close"><X :size="18" aria-hidden="true" /></button>
          </div>

          <div class="space-y-2">
            <CustomerHighRiskBadge v-if="highRisk" stage="invite" />
            <!-- High risk without a guarantee: the sentence below already says it. -->
            <GuaranteeIndicator v-if="!(highRisk && guarantee?.status === 'NONE')" :guarantee="guarantee" :high-risk="highRisk" always />
            <p v-if="explanation" class="text-pretty text-ink-700" data-testid="accept-explanation">{{ explanation }}</p>
            <FhButton v-if="guarantee?.status === 'UNKNOWN'" variant="secondary" size="sm" :loading="refreshing" :disabled="refreshing" data-testid="accept-refresh" @click="emit('refresh')">Tải lại</FhButton>
          </div>

          <InvitationContactActions
            v-if="canContact"
            :invitation-id="invitation.id"
            test-prefix="accept"
            :disabled="busy"
            @busy="contacting = $event"
            @refresh="emit('refresh')"
            @opened="emit('close')"
          />

          <div class="grid grid-cols-2 gap-2.5 border-t border-ink-100 pt-4">
            <FhButton variant="secondary" size="md" :loading="declining" :disabled="busy || gone" data-testid="accept-decline" @click="emit('decline', invitation)">Không nhận</FhButton>
            <FhButton variant="primary" size="md" :loading="accepting" :disabled="busy || gone" data-testid="accept-confirm" @click="emit('accept', invitation)">Nhận đơn</FhButton>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
