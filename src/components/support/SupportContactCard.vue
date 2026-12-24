<script setup lang="ts">
// N01: the "Cần hỗ trợ?" card of the customer's and the technician's profile page. Both links open the Messages page
// (?tab=support), one of them with the "Liên hệ hỗ trợ" form (`new=1`); no route of its own.
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { LifeBuoy } from 'lucide-vue-next';
import { contactSupportPath, mySupportListPath } from '../../utils/my-support-case';
import type { ComplaintRole } from '../../utils/order-complaint';

const props = defineProps<{ role: ComplaintRole }>();
const topics = computed(() => (props.role === 'customer'
  ? 'tài khoản, hồ sơ, ứng dụng, tiền nạp/rút hay đặt dịch vụ'
  : 'tài khoản, hồ sơ, ứng dụng hay tiền nạp/rút'));
const link = 'inline-flex min-h-11 items-center justify-center rounded-[var(--radius-md)] px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2';
</script>

<template>
  <section class="rounded-2xl border border-ink-200/80 bg-white p-5 shadow-xs sm:p-6" aria-labelledby="support-contact-card-heading" data-testid="support-contact-card">
    <h2 id="support-contact-card-heading" class="flex items-center gap-2 text-base font-semibold text-ink-900">
      <LifeBuoy :size="18" class="shrink-0 text-brand-600" aria-hidden="true" />
      Cần hỗ trợ?
    </h2>
    <p class="mt-1 text-sm text-ink-600">Hỏi FixHome về {{ topics }}.</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <RouterLink :to="contactSupportPath(role)" :class="[link, 'bg-brand-600 text-white hover:bg-brand-700']" data-testid="support-contact-card-new">Liên hệ hỗ trợ</RouterLink>
      <RouterLink :to="mySupportListPath(role)" :class="[link, 'border border-ink-200 bg-white text-ink-800 hover:bg-ink-25']" data-testid="support-contact-card-list">Xem yêu cầu của tôi</RouterLink>
    </div>
  </section>
</template>
