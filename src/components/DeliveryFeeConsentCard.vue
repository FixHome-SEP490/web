<script setup lang="ts">
import { computed, ref } from 'vue';
import { Camera, CheckCircle2, Clock, ExternalLink, Truck, XCircle } from 'lucide-vue-next';
import FhButton from './FhButton.vue';
import FhMoney from './FhMoney.vue';
import { partRequestsApi, type PartRequest } from '../api/part-requests.api';
import { userFacingError } from '../utils/user-facing-error';

const props = defineProps<{
  request: PartRequest;
  role: 'customer' | 'technician';
}>();

const emit = defineEmits<{ (e: 'updated', request: PartRequest): void }>();

const busy = ref(false);
const error = ref('');
const photoLoading = ref(false);
const photoUrl = ref<string | null>(null);

const feeStatus = computed(() => props.request.deliveryFeeStatus ?? 'not_needed');
const proposedFee = computed(() =>
  props.request.deliveryProposedShippingFee ?? props.request.shippingFee ?? 0,
);
const ownConsented = computed(() =>
  props.role === 'customer'
    ? Boolean(props.request.deliveryCustomerConsentedAt)
    : Boolean(props.request.deliveryTechnicianConsentedAt),
);
const otherConsented = computed(() =>
  props.role === 'customer'
    ? Boolean(props.request.deliveryTechnicianConsentedAt)
    : Boolean(props.request.deliveryCustomerConsentedAt),
);

const stageLabel = computed(() => {
  const s = String(props.request.status ?? '').toLowerCase();
  if (s === 'received' || s === 'completed') return 'Kỹ thuật viên đã quét QR nhận linh kiện';
  if (s === 'delivering') return 'Đang giao hàng (đã có ảnh xác thực xuất kho)';
  if (s === 'ready') return 'Kho đã đóng gói & tạo mã QR, chờ bàn giao giao hàng';
  if (feeStatus.value === 'pending_consent') return 'Quản lý kho đề xuất điều chỉnh phí giao hàng, chờ Khách và Thợ đồng ý';
  if (feeStatus.value === 'rejected') return 'Phí giao đề xuất chưa được đồng ý, chờ quản lý kho điều chỉnh lại';
  return 'Kho đang tiếp nhận yêu cầu giao linh kiện';
});

async function respond(accepted: boolean) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const updated = await partRequestsApi.consentDeliveryFee(props.request.id, {
      accepted,
      expectedFee: proposedFee.value,
    });
    emit('updated', updated);
  } catch (err) {
    error.value = userFacingError(err, 'Chưa ghi nhận được phản hồi phí giao. Vui lòng thử lại.');
  } finally {
    busy.value = false;
  }
}

async function openDispatchPhoto() {
  if (photoLoading.value) return;
  if (photoUrl.value) {
    window.open(photoUrl.value, '_blank', 'noopener,noreferrer');
    return;
  }
  photoLoading.value = true;
  error.value = '';
  try {
    const res = await partRequestsApi.getDeliveryDispatchPhoto(props.request.id);
    photoUrl.value = res.url;
  } catch (err) {
    error.value = userFacingError(err, 'Chưa tải được ảnh xác thực giao hàng.');
  } finally {
    photoLoading.value = false;
  }
}
</script>

<template>
  <section class="rounded-xl border border-ink-200/80 bg-ink-25/60 p-3.5 space-y-2.5 text-xs sm:text-sm" :data-testid="`delivery-fee-consent-${request.id}`">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 font-semibold text-ink-900">
        <Truck :size="15" class="text-brand-600 shrink-0" aria-hidden="true" />
        <span>Theo dõi giao linh kiện</span>
      </div>
      <span
        v-if="feeStatus === 'pending_consent'"
        class="inline-flex items-center gap-1 rounded-full bg-warning-50 px-2.5 py-0.5 text-[11px] font-medium text-warning-800"
      >
        <Clock :size="12" aria-hidden="true" /> Chờ xác nhận phí ship
      </span>
      <span
        v-else-if="feeStatus === 'agreed'"
        class="inline-flex items-center gap-1 rounded-full bg-success-50 px-2.5 py-0.5 text-[11px] font-medium text-success-700"
      >
        <CheckCircle2 :size="12" aria-hidden="true" /> Đã thống nhất phí ship
      </span>
      <span
        v-else-if="feeStatus === 'rejected'"
        class="inline-flex items-center gap-1 rounded-full bg-danger-50 px-2.5 py-0.5 text-[11px] font-medium text-danger-700"
      >
        <XCircle :size="12" aria-hidden="true" /> Chưa đồng ý phí ship
      </span>
    </div>

    <p class="text-xs text-ink-700">{{ stageLabel }}</p>

    <div
      v-if="feeStatus === 'pending_consent'"
      class="rounded-lg border border-brand-200 bg-brand-50/50 p-3 space-y-2"
    >
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <span class="text-xs font-medium text-ink-700">Phí giao hàng đề xuất mới:</span>
        <span class="font-num text-sm font-bold text-ink-900"><FhMoney :amount="proposedFee" /></span>
      </div>
      <p v-if="request.deliveryShippingNote" class="text-xs text-ink-600">Ghi chú kho: {{ request.deliveryShippingNote }}</p>
      <div class="flex flex-wrap gap-3 text-[11px] text-ink-600">
        <span>Khách hàng: <strong :class="request.deliveryCustomerConsentedAt ? 'text-success-700' : 'text-ink-800'">{{ request.deliveryCustomerConsentedAt ? 'Đã đồng ý' : 'Chờ đồng ý' }}</strong></span>
        <span>Kỹ thuật viên: <strong :class="request.deliveryTechnicianConsentedAt ? 'text-success-700' : 'text-ink-800'">{{ request.deliveryTechnicianConsentedAt ? 'Đã đồng ý' : 'Chờ đồng ý' }}</strong></span>
      </div>
      <div v-if="!ownConsented" class="flex flex-wrap gap-2 pt-1">
        <FhButton variant="primary" size="sm" :loading="busy" :disabled="busy" data-testid="delivery-fee-accept" @click="respond(true)">
          Đồng ý phí giao
        </FhButton>
        <FhButton variant="secondary" size="sm" :disabled="busy" data-testid="delivery-fee-reject" @click="respond(false)">
          Chưa đồng ý
        </FhButton>
      </div>
      <p v-else-if="!otherConsented" class="text-xs font-medium text-brand-700">
        Bạn đã đồng ý mức phí này. Đang chờ {{ role === 'customer' ? 'kỹ thuật viên' : 'khách hàng' }} xác nhận.
      </p>
    </div>

    <div v-if="request.deliveryCourierReference" class="text-xs text-ink-600">
      Mã vận đơn: <span class="font-mono font-medium text-ink-900">{{ request.deliveryCourierReference }}</span>
    </div>

    <div v-if="request.hasDeliveryDispatchPhoto" class="space-y-2">
      <div class="flex flex-wrap items-center gap-2">
        <FhButton variant="secondary" size="sm" :loading="photoLoading" data-testid="view-dispatch-photo" @click="openDispatchPhoto">
          <Camera :size="14" aria-hidden="true" />
          {{ photoUrl ? 'Mở ảnh xác thực giao hàng' : 'Xem ảnh xác thực giao hàng' }}
          <ExternalLink v-if="photoUrl" :size="12" aria-hidden="true" />
        </FhButton>
      </div>
      <img
        v-if="photoUrl"
        :src="photoUrl"
        alt="Ảnh xác thực giao linh kiện"
        class="max-h-56 rounded-lg border border-ink-200 object-cover"
      />
    </div>

    <p v-if="error" role="alert" class="text-xs text-danger-700">{{ error }}</p>
  </section>
</template>
