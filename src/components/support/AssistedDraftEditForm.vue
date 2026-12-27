<script setup lang="ts">
// "Chỉnh sửa" in the customer's review of a booking draft: everything they may change before confirming (saved address,
// day and session, quantity, device, description, note). The service stays the one FixHome prepared. Nothing is sent
// from here: the parent reads the new price first.
import { computed, onMounted, ref, useId, watch } from 'vue';
import BookingDeviceDetails from '../booking/BookingDeviceDetails.vue';
import BookingSessionPicker from '../customer/BookingSessionPicker.vue';
import FhSkeleton from '../FhSkeleton.vue';
import {
  ASSISTED_BRAND_MAX,
  ASSISTED_CUSTOMER_NOTE_MAX,
  type AssistedBookingData,
  type AssistedRequest,
} from '../../api/assisted-booking-drafts.api';
import type { BookingDeviceAttributes } from '../../api/catalog-pricing.api';
import { profileApi } from '../../api/profile.api';
import { composeAddressText } from '../../utils/address-text';
import { isSessionUpcoming, upcomingSessions, type BookingSlot } from '../../utils/booking-session';

type AddressOption = { id: string; label: string | null; text: string | null };

const props = defineProps<{
  /** What the form starts from; read once. */
  initial: AssistedBookingData;
  /** The address of the draft, shown when the list could not be read. */
  currentAddress: AddressOption | null;
  disabled?: boolean;
}>();
/** The edited request and its address, or null while something required is missing. */
const emit = defineEmits<{ (e: 'change', value: { request: AssistedRequest; address: AddressOption | null } | null): void }>();

const uid = useId();
const { brand: savedBrand, ...savedFacts } = props.initial.deviceAttributes ?? {};
const addressId = ref(props.initial.addressId);
const session = ref<{ date: string; slot: BookingSlot } | null>(
  isSessionUpcoming(props.initial.date, props.initial.slot) ? { date: props.initial.date, slot: props.initial.slot } : null);
const quantity = ref<number | string>(props.initial.quantity ?? 1);
const variantCode = ref<string | null>(props.initial.selectedVariantCode ?? null);
const deviceAttributes = ref<BookingDeviceAttributes>(savedFacts);
const brand = ref(savedBrand ?? '');
const description = ref(props.initial.description ?? '');
const customerNote = ref(props.initial.customerNote ?? '');
const sessions = upcomingSessions(14);

const saved = ref<AddressOption[]>([]);
const addressState = ref<'loading' | 'ok' | 'error'>('loading');
const addresses = computed(() => (addressState.value === 'ok' ? saved.value : props.currentAddress ? [props.currentAddress] : []));

async function loadAddresses() {
  addressState.value = 'loading';
  try {
    saved.value = (await profileApi.getAddresses()).map((row) => ({
      id: row.id, label: row.label ?? null, text: composeAddressText([row.line1, row.ward, row.district, row.province]),
    }));
    addressState.value = 'ok';
    // The address of the draft was removed since: another one must be picked.
    if (!saved.value.some((row) => row.id === addressId.value)) addressId.value = '';
  } catch {
    addressState.value = 'error';
  }
}
onMounted(loadAddresses);

const quantityOk = computed(() => {
  const value = Number(quantity.value);
  return Number.isSafeInteger(value) && value >= 1 && value <= 1000;
});
const request = computed<AssistedRequest | null>(() => {
  if (!addressId.value || !session.value || !quantityOk.value) return null;
  const facts: BookingDeviceAttributes = { ...deviceAttributes.value, ...(brand.value.trim() ? { brand: brand.value.trim() } : {}) };
  return {
    kind: 'booking',
    data: {
      serviceId: props.initial.serviceId, addressId: addressId.value, mode: 'scheduled', date: session.value.date, slot: session.value.slot,
      ...(Number(quantity.value) > 1 ? { quantity: Number(quantity.value) } : {}),
      ...(variantCode.value ? { selectedVariantCode: variantCode.value } : {}),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      ...(Object.keys(facts).length ? { deviceAttributes: facts } : {}),
    },
  };
});
watch(request, (value) => emit('change', value
  ? { request: value, address: addresses.value.find((row) => row.id === value.data.addressId) ?? null } : null), { immediate: true });

const field = 'w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-base font-normal text-ink-900 focus:border-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:text-sm';
const label = 'flex flex-col gap-1.5 text-sm font-medium text-ink-800';
</script>

<template>
  <fieldset class="space-y-4" :disabled="disabled" data-testid="assisted-edit-form">
    <legend class="sr-only">Chỉnh sửa đơn nháp</legend>
    <fieldset class="space-y-2" data-testid="assisted-edit-addresses">
      <legend class="text-sm font-medium text-ink-800">Địa chỉ</legend>
      <FhSkeleton v-if="addressState === 'loading'" width="100%" height="56px" />
      <template v-else>
        <label v-for="address in addresses" :key="address.id"
          class="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm hover:bg-ink-50"
          :class="addressId === address.id ? 'border-brand-600 bg-brand-50' : 'border-ink-200'">
          <input v-model="addressId" type="radio" :name="`${uid}-address`" :value="address.id" class="mt-1 accent-brand-600">
          <span class="min-w-0">
            <span class="block font-semibold text-ink-900">{{ address.label || 'Địa chỉ đã lưu' }}</span>
            <span class="block text-ink-600 [overflow-wrap:anywhere]">{{ address.text }}</span>
          </span>
        </label>
        <p v-if="addressState === 'error'" role="alert" class="text-sm text-danger-700">Chưa tải được các địa chỉ đã lưu.</p>
        <p v-else-if="addresses.length < 2" class="text-sm text-ink-600">Bạn chưa có địa chỉ khác.</p>
      </template>
      <!-- A new tab: what is being edited here stays. -->
      <p class="flex flex-wrap items-center gap-x-4 text-sm">
        <a href="/app/profile" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center font-semibold text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="assisted-edit-address-link">Thêm địa chỉ trong hồ sơ</a>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-500" data-testid="assisted-edit-address-reload" @click="loadAddresses">Tải lại địa chỉ</button>
      </p>
    </fieldset>

    <fieldset class="space-y-2">
      <legend class="text-sm font-medium text-ink-800">Ngày và buổi</legend>
      <BookingSessionPicker v-model="session" :sessions="sessions" compact />
    </fieldset>

    <div class="grid gap-4 sm:grid-cols-2">
      <label :class="label">Số lượng
        <input v-model="quantity" type="number" min="1" max="1000" step="1" inputmode="numeric" :class="field" :aria-invalid="!quantityOk" data-testid="assisted-edit-quantity">
      </label>
      <label :class="label">Hãng máy (không bắt buộc)
        <input v-model="brand" type="text" :maxlength="ASSISTED_BRAND_MAX" :class="field" data-testid="assisted-edit-brand">
      </label>
    </div>
    <BookingDeviceDetails v-model:device-attributes="deviceAttributes" v-model:selected-variant-code="variantCode" :service-id="initial.serviceId" />

    <label :class="label">Mô tả tình trạng máy
      <textarea v-model="description" rows="2" maxlength="5000" :class="field" data-testid="assisted-edit-description" />
    </label>
    <label :class="label">Ghi chú cho thợ (không bắt buộc)
      <textarea v-model="customerNote" rows="2" :maxlength="ASSISTED_CUSTOMER_NOTE_MAX" :class="field" data-testid="assisted-edit-note" />
    </label>
    <p v-if="!request" class="text-sm text-ink-700" role="status">Chọn địa chỉ, ngày, buổi và số lượng để xem giá.</p>
  </fieldset>
</template>
