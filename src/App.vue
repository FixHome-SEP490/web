<script setup lang="ts">
import { onMounted, onUnmounted, watchEffect } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Toaster, toast } from 'vue-sonner';
import 'vue-sonner/style.css';
import { isAppSurface, isConsoleSurface } from './utils/app-surface';
import { PHONE_NOT_VERIFIED_EVENT, phoneVerifyPath } from './utils/phone-verification';
import { useAuthStore } from './stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

// The backend refused an action because the phone is not verified: say so and offer the way there.
const onPhoneNotVerified = () => toast.warning('Cần xác thực số điện thoại để tiếp tục.', {
  id: 'phone-not-verified',
  action: { label: 'Xác thực ngay', onClick: () => void router.push(phoneVerifyPath(auth.user?.role)) },
});
onMounted(() => window.addEventListener(PHONE_NOT_VERIFIED_EVENT, onPhoneNotVerified));
onUnmounted(() => window.removeEventListener(PHONE_NOT_VERIFIED_EVENT, onPhoneNotVerified));

// Customer/technician screens (`.fh-app`), Console screens (`.fh-console`), and public
// screens (`.fh-public`) all use crisp cool-slate neutrals so teleported overlays stay consistent.
watchEffect(() => {
  const app = isAppSurface(route.path);
  const console = isConsoleSurface(route.path);
  document.documentElement.classList.toggle('fh-app', app);
  document.documentElement.classList.toggle('fh-console', console);
  document.documentElement.classList.toggle('fh-public', !app && !console);
});
</script>

<template>
  <Toaster position="top-center" :close-button="true" close-button-position="top-left" :richColors="true" />
  <router-view />
</template>
