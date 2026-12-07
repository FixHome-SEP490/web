<script setup lang="ts">
// Shown while the account's phone number is not verified: booking / accepting work needs it.
import { computed } from 'vue';
import { getActivePinia } from 'pinia';
import BookingNoticeBanner from '../booking/BookingNoticeBanner.vue';
import { useAuthStore } from '../../stores/auth';
import { phoneVerifyPath } from '../../utils/phone-verification';

defineProps<{ purpose: 'book' | 'accept' }>();
const auth = getActivePinia() ? useAuthStore() : null; // pages mounted without a store (isolated tests) show nothing
const show = computed(() => !!auth?.user && auth.user.isPhoneVerified === false);
</script>

<template>
  <BookingNoticeBanner
    v-if="show"
    variant="warning"
    title="Cần xác thực số điện thoại"
    :description="purpose === 'book' ? 'Bạn cần xác thực số điện thoại bằng mã SMS trước khi đặt lịch.' : 'Bạn cần xác thực số điện thoại bằng mã SMS trước khi nhận việc.'"
    :primary-cta="{ label: 'Xác thực ngay', to: phoneVerifyPath(auth?.user?.role) }"
    data-testid="phone-verify-notice"
  />
</template>
