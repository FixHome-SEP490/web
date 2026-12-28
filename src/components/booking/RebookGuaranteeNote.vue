<script setup lang="ts">
// Booking again from an old order cannot carry the optional guarantee: its request has no field for the choice.
// Said only while the guarantee is on offer, so the customer knows no money is held and where the choice is.
import { onMounted, ref } from 'vue';
import { bookingGuaranteeApi } from '../../api/booking-guarantee.api';

const offered = ref(false);
onMounted(async () => {
  try {
    offered.value = (await bookingGuaranteeApi.policy()).offered;
  } catch {
    // Nothing to choose here either way.
  }
});
</script>

<template>
  <p v-if="offered" class="text-pretty rounded-xl bg-ink-50 px-3 py-2.5 text-sm text-ink-700" data-testid="rebook-guarantee-note">
    Đặt lại từ đơn cũ không kèm khoản đảm bảo và không giữ tiền trong ví. Muốn đặt có đảm bảo, bạn tạo yêu cầu đặt lịch mới.
  </p>
</template>
