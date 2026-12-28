<script setup lang="ts">
// Call or message the customer of an invitation before accepting; neither is an acceptance. Shown by the caller only
// when the server says `contactAvailable`. The phone is asked for only on "Gọi khách", lives in this component only,
// and is forgotten when it goes away or shows another invitation.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { MessageCircle, Phone } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { invitationContactApi, type InvitationContact } from '../../api/invitation-contact.api';
import { getHttpStatus } from '../../api/client';

const props = withDefaults(defineProps<{ invitationId: string; testPrefix: string; disabled?: boolean }>(), { disabled: false });
const emit = defineEmits<{ busy: [value: boolean]; refresh: []; opened: [] }>();

const router = useRouter();
const contact = ref<InvitationContact | null>(null);
const contactBusy = ref(false);
const chatBusy = ref(false);
const contactError = ref('');
let turn = 0;

function forget() {
  turn += 1;
  contact.value = null;
  contactBusy.value = false;
  chatBusy.value = false;
  contactError.value = '';
}
watch(() => props.invitationId, forget);
watch(() => contactBusy.value || chatBusy.value, (value) => emit('busy', value));
onBeforeUnmount(() => {
  forget();
  emit('busy', false);
});

const telHref = computed(() => (contact.value?.phone ? `tel:${contact.value.phone.replace(/[^+\d]/g, '')}` : ''));

function failure(error: unknown, fallback: string): string {
  switch (getHttpStatus(error)) {
    case 403: return 'Hiện chưa liên hệ được với khách của lời mời này.';
    case 409: return 'Lời mời đã được nhận hoặc hết hạn nên không còn liên hệ được.';
    case 429: return 'Bạn đã thử nhiều lần. Vui lòng đợi vài phút rồi thử lại.';
    default: return fallback;
  }
}

async function call() {
  if (props.disabled || contactBusy.value || contact.value) return;
  const current = turn;
  contactBusy.value = true;
  contactError.value = '';
  try {
    const result = await invitationContactApi.contact(props.invitationId);
    if (current === turn) contact.value = result;
  } catch (error) {
    if (current !== turn) return;
    contactError.value = failure(error, 'Chưa lấy được số điện thoại. Vui lòng thử lại.');
    if (getHttpStatus(error) === 409) emit('refresh');
  } finally {
    if (current === turn) contactBusy.value = false;
  }
}

async function chat() {
  if (props.disabled || chatBusy.value) return;
  const current = turn;
  chatBusy.value = true;
  contactError.value = '';
  try {
    const id = await invitationContactApi.conversation(props.invitationId);
    if (current !== turn) return;
    emit('opened');
    await router.push({ path: '/tech/messages', query: { id } });
  } catch (error) {
    if (current !== turn) return;
    contactError.value = failure(error, 'Chưa mở được cuộc trò chuyện. Vui lòng thử lại.');
    if (getHttpStatus(error) === 409) emit('refresh');
  } finally {
    if (current === turn) chatBusy.value = false;
  }
}
</script>

<template>
  <div class="space-y-2 text-sm">
    <div class="grid grid-cols-1 gap-2 min-[440px]:grid-cols-2">
      <a v-if="telHref" :href="telHref" class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white px-3 font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" :data-testid="`${testPrefix}-phone`">
        <Phone :size="16" class="shrink-0" aria-hidden="true" /><span class="font-num">Gọi {{ contact?.phone }}</span>
      </a>
      <FhButton v-else variant="secondary" size="md" :loading="contactBusy" :disabled="contactBusy || disabled || !!contact" :data-testid="`${testPrefix}-call`" @click="call"><Phone :size="16" class="shrink-0" aria-hidden="true" /> Gọi khách</FhButton>
      <FhButton variant="secondary" size="md" :loading="chatBusy" :disabled="chatBusy || disabled" :data-testid="`${testPrefix}-chat`" @click="chat"><MessageCircle :size="16" class="shrink-0" aria-hidden="true" /> Nhắn qua FixHome</FhButton>
    </div>
    <p v-if="contact && !contact.phone" role="status" class="text-ink-700" :data-testid="`${testPrefix}-no-phone`">Khách chưa có số điện thoại, bạn nhắn qua FixHome nhé.</p>
    <p v-else-if="contact?.customerName" class="text-ink-600">Khách: {{ contact.customerName }}</p>
    <p class="text-xs text-ink-500">Gọi hoặc nhắn tin chưa phải là nhận đơn.</p>
    <p v-if="contactError" role="alert" class="text-danger-700" :data-testid="`${testPrefix}-contact-error`">{{ contactError }}</p>
  </div>
</template>
