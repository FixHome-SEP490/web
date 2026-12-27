<script setup lang="ts">
// FH-02: what a case is about, readable before anyone has written a message: the reason, the disputed quotation, the
// evidence, the order and who handles it. Read only; the conclusion is made on the case page.
import { computed } from 'vue';
import QuoteDisputePanel from '../console/QuoteDisputePanel.vue';
import SupportEvidenceGallery from './SupportEvidenceGallery.vue';
import SupportReporterText from './SupportReporterText.vue';
import type { SupportCaseDetail } from '../../api/support-cases.api';
import { formatSupportDate, supportCaseTitle, supportInternalNote } from '../../pages/console/support-cases.utils';

const props = defineProps<{
  supportCase: SupportCaseDetail;
  owner: string;
  orderCode?: string | null;
  /** The reader may open orders. */
  canOpenOrder?: boolean;
  /** Only the reason, quotation and evidence: the details panel already lists the rest. */
  bodyOnly?: boolean;
  /** The label of the row that opened it, when it says more than the case type (an additional cost). */
  title?: string;
}>();

const evidence = computed(() => props.supportCase.evidenceRefs ?? []);
const internalNote = computed(() => supportInternalNote(props.supportCase));
const hasQuote = computed(() => !!props.supportCase.quoteDispute || !!props.supportCase.guaranteeReview);
</script>

<template>
  <section class="space-y-3 text-sm" aria-label="Nội dung yêu cầu" data-testid="support-case-brief">
    <template v-if="!bodyOnly">
      <p class="font-semibold text-ink-900">{{ title || supportCaseTitle(supportCase) }}</p>
      <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-ink-800">
        <dt class="text-ink-500">Gửi lúc</dt><dd class="font-num">{{ formatSupportDate(supportCase.createdAt) }}</dd>
        <dt class="text-ink-500">Đơn</dt>
        <dd>
          <router-link
            v-if="supportCase.serviceOrderId && canOpenOrder"
            :to="`/console/orders/${encodeURIComponent(supportCase.serviceOrderId)}`"
            class="font-num font-medium text-brand-700 underline focus-visible:ring-2 focus-visible:ring-brand-500"
          >{{ orderCode ?? 'Mở đơn sửa chữa' }}</router-link>
          <span v-else-if="supportCase.serviceOrderId" class="font-num">{{ orderCode ?? 'Đơn sửa chữa' }}</span>
          <template v-else>Chưa có đơn sửa chữa</template>
        </dd>
        <dt class="text-ink-500">Phụ trách</dt><dd>{{ owner }}</dd>
      </dl>
    </template>
    <SupportReporterText :support-case="supportCase" />
    <!-- An open case's resolution text is what its manager wrote for the admin; the parties never see it. -->
    <div v-if="internalNote" class="rounded-[var(--radius-sm)] bg-ink-100 px-3 py-2" data-testid="support-internal-note">
      <p class="text-xs text-ink-600">Ghi chú nội bộ, khách và thợ không thấy</p>
      <p class="whitespace-pre-line text-ink-900 [overflow-wrap:anywhere]">{{ internalNote }}</p>
    </div>
    <QuoteDisputePanel
      v-if="hasQuote"
      :case-id="supportCase.id"
      :dispute="supportCase.quoteDispute ?? null"
      :review="supportCase.guaranteeReview ?? null"
      :can-decide="false"
    />
    <div v-if="evidence.length">
      <p class="mb-1 text-xs text-ink-500">Bằng chứng</p>
      <!-- One column: this block is always narrow, whatever the window is. -->
      <SupportEvidenceGallery class="[&>div]:grid-cols-1" :case-id="supportCase.id" :refs="evidence" />
    </div>
  </section>
</template>
