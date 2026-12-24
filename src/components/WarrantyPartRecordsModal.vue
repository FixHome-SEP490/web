<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Package, X } from 'lucide-vue-next';
import { ordersApi, type PartRecordView } from '../api/orders.api';
import { formatDateVN } from '../utils/formatters';
import { partWarrantyLabel, partWarrantyStanding } from '../utils/part-warranty';

/**
 * "Hồ sơ linh kiện" of the order a warranty claim belongs to, for the customer and the technician (same screen as the app).
 * Installed parts first, then the ones swapped during a warranty visit; one part opens in place. Read-only.
 */
const props = defineProps<{ orderId: string; open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

type Load = 'loading' | 'error' | 'ready';
const state = ref<Load>('loading');
const parts = ref<PartRecordView[]>([]);
const openId = ref<string | null>(null);
const preview = ref<{ url: string; label: string } | null>(null);
let seq = 0;

async function load() {
  const mine = ++seq;
  state.value = 'loading';
  try {
    const rows = await ordersApi.getPartRecords(props.orderId);
    if (mine !== seq) return;
    parts.value = rows;
    state.value = 'ready';
  } catch {
    if (mine === seq) state.value = 'error';
  }
}

watch(() => props.open, (open) => {
  openId.value = null;
  preview.value = null;
  if (open) void load();
}, { immediate: true });

const installed = computed(() => parts.value.filter((part) => part.status === 'installed'));
const replaced = computed(() => parts.value.filter((part) => part.status === 'replaced'));
const current = computed(() => parts.value.find((part) => part.id === openId.value) ?? null);

function serialText(part: PartRecordView): string {
  return part.noSerial ? 'Không có serial' : (part.serial || 'Chưa có serial');
}

function oldPartText(part: PartRecordView): string {
  if (part.noOldPart) return 'Không có linh kiện cũ';
  if (part.oldPartDisposition === 'customer_kept') return 'Khách giữ';
  if (part.oldPartDisposition === 'technician_took') return 'Kỹ thuật viên mang đi';
  return 'Chưa ghi nhận';
}

function sourceText(source: string): string {
  if (source === 'customer_supplied') return 'Khách hàng cung cấp';
  if (source === 'technician_bought') return 'Kỹ thuật viên mua';
  return 'Chưa rõ';
}

function promiseText(part: PartRecordView): string {
  if (part.source === 'customer_supplied') return 'Khách hàng cung cấp';
  return part.status === 'installed' ? partWarrantyStanding(part).label : (partWarrantyLabel(part) ?? '');
}

const detailRows = computed(() => {
  const part = current.value;
  if (!part) return [];
  const warranty = partWarrantyLabel(part);
  return [
    ...(part.brandModel ? [{ label: 'Hãng / model', value: part.brandModel }] : []),
    { label: 'Số lượng', value: String(part.quantity) },
    { label: 'Nguồn linh kiện', value: sourceText(part.source) },
    ...(warranty ? [{ label: 'Bảo hành của thợ', value: part.status === 'installed' ? partWarrantyStanding(part).label : warranty }] : []),
    { label: 'Serial', value: serialText(part) },
    { label: 'Linh kiện cũ', value: oldPartText(part) },
    ...(part.installedAt ? [{ label: 'Ngày lắp', value: formatDateVN(part.installedAt) }] : []),
    ...(part.note ? [{ label: 'Ghi chú', value: part.note }] : []),
  ];
});

const photoGroups = computed(() => {
  const part = current.value;
  if (!part) return [];
  return [
    { kind: 'old', title: 'Linh kiện cũ đã tháo', hint: 'Linh kiện vừa tháo ra khỏi thiết bị.', photos: part.photos.partOld },
    { kind: 'new', title: 'Linh kiện mới', hint: 'Nhãn, model và số serial của linh kiện mới.', photos: part.photos.partNew },
    { kind: 'installed', title: 'Đã lắp vào thiết bị kèm tem', hint: 'Vị trí lắp và tem của kỹ thuật viên.', photos: part.photos.partInstalled },
    { kind: 'receipt', title: 'Hóa đơn mua linh kiện', hint: 'Hóa đơn kỹ thuật viên đã mua linh kiện.', photos: part.photos.partReceipt },
  ].filter((group) => group.photos.length > 0);
});

function onEsc() {
  if (preview.value) preview.value = null;
  else if (openId.value) openId.value = null;
  else emit('close');
}
</script>

<template>
  <Transition name="fh-modal">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-900/50 backdrop-blur-xs sm:p-4"
      @keydown.esc="onEsc"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="warranty-part-records-title"
        class="fh-modal-panel fh-modal-panel--sheet bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-(--shadow-e3) max-h-[90dvh] overflow-y-auto overscroll-contain"
        data-testid="warranty-part-records"
      >
        <div class="flex items-center gap-2">
          <button
            v-if="current"
            type="button"
            class="-ml-1.5 inline-flex h-9 items-center gap-0.5 rounded-xl pl-1 pr-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
            data-testid="warranty-part-records-back"
            @click="openId = null"
          >
            <ChevronLeft :size="18" aria-hidden="true" />Quay lại
          </button>
          <h3 id="warranty-part-records-title" class="flex-1 text-base font-bold text-ink-900">{{ current ? 'Chi tiết linh kiện' : 'Hồ sơ linh kiện' }}</h3>
          <button type="button" class="w-9 h-9 -mr-1.5 rounded-xl text-ink-500 hover:bg-ink-100 hover:text-ink-700 flex items-center justify-center transition-colors" aria-label="Đóng" @click="emit('close')">
            <X :size="18" />
          </button>
        </div>

        <p v-if="state === 'loading'" class="py-6 text-center text-sm text-ink-600" data-testid="warranty-part-records-loading">Đang tải hồ sơ linh kiện…</p>
        <div v-else-if="state === 'error'" class="space-y-2 rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-3" role="alert">
          <p class="text-sm text-danger-800">Không thể tải hồ sơ linh kiện. Vui lòng thử lại.</p>
          <button type="button" class="text-sm font-semibold text-danger-800 underline" @click="load">Thử lại</button>
        </div>

        <!-- One part -->
        <div v-else-if="current" class="space-y-3" data-testid="warranty-part-detail">
          <div class="flex items-center gap-2.5">
            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700" aria-hidden="true"><Package :size="18" /></span>
            <p class="flex-1 min-w-0 text-sm font-semibold text-ink-900">{{ current.name }}</p>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
              :class="current.status === 'replaced' ? 'bg-ink-100 text-ink-700' : 'bg-success-50 text-success-700'"
            >{{ current.status === 'replaced' ? 'Đã thay' : 'Đã lắp' }}</span>
          </div>
          <dl class="divide-y divide-ink-100 rounded-xl border border-ink-100 bg-ink-25/60 text-sm">
            <div v-for="row in detailRows" :key="row.label" class="flex justify-between gap-3 px-3 py-2">
              <dt class="text-ink-600">{{ row.label }}</dt>
              <dd class="text-right font-medium text-ink-900 whitespace-pre-line">{{ row.value }}</dd>
            </div>
          </dl>
          <section v-for="group in photoGroups" :key="group.kind" class="space-y-1.5" :data-testid="`warranty-part-photos-${group.kind}`">
            <h4 class="text-sm font-semibold text-ink-900">{{ group.title }}</h4>
            <p class="text-xs text-ink-600">{{ group.hint }}</p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="(url, idx) in group.photos"
                :key="url"
                type="button"
                class="group h-18 w-18 overflow-hidden rounded-xl bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                :aria-label="`Xem ảnh ${group.title} ${idx + 1}`"
                @click="preview = { url, label: `${current.name} · ${group.title}` }"
              >
                <img :src="url" :alt="group.title" class="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10" />
              </button>
            </div>
          </section>
          <p v-if="!photoGroups.length" class="text-xs text-ink-500">Chưa có ảnh cho linh kiện này.</p>
        </div>

        <!-- The list -->
        <template v-else>
          <div v-if="!installed.length && !replaced.length" class="rounded-xl border border-ink-100 bg-ink-25/60 px-3.5 py-3" data-testid="warranty-part-records-empty">
            <p class="text-sm font-semibold text-ink-900">Đơn này không có linh kiện đã lắp.</p>
            <p class="text-xs text-ink-600">Các linh kiện được xác nhận đã lắp ở đơn gốc sẽ hiển thị tại đây.</p>
          </div>
          <template v-else>
            <p class="text-xs text-ink-600">Bấm vào từng linh kiện để xem serial và ảnh tem.</p>
            <section v-for="group in [{ key: 'installed', title: `Đã lắp (${installed.length})`, rows: installed }, { key: 'replaced', title: `Đã thay (${replaced.length})`, rows: replaced }].filter((g) => g.rows.length)" :key="group.key" class="space-y-1.5" :data-testid="`warranty-part-group-${group.key}`">
              <h4 class="text-sm font-semibold text-ink-900">{{ group.title }}</h4>
              <p v-if="group.key === 'replaced'" class="text-xs text-ink-600">Linh kiện đã được thay trong lượt bảo hành, hồ sơ cũ được giữ nguyên.</p>
              <ul class="space-y-1.5">
                <li v-for="part in group.rows" :key="part.id">
                  <button
                    type="button"
                    class="flex w-full items-center gap-3 rounded-xl border border-ink-100 bg-white px-3 py-2.5 text-left hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                    :data-testid="`warranty-part-row-${part.id}`"
                    @click="openId = part.id"
                  >
                    <span class="min-w-0 flex-1 space-y-0.5">
                      <span class="block text-sm font-medium text-ink-900">{{ part.name }}<span v-if="part.brandModel" class="font-normal text-ink-600"> · {{ part.brandModel }}</span></span>
                      <span class="block text-xs text-ink-600">{{ serialText(part) }}<template v-if="promiseText(part)"> · {{ promiseText(part) }}</template></span>
                      <span v-if="part.installedAt" class="block text-xs text-ink-500">Lắp ngày {{ formatDateVN(part.installedAt) }}</span>
                    </span>
                    <ChevronRight :size="16" class="shrink-0 text-ink-400" aria-hidden="true" />
                  </button>
                </li>
              </ul>
            </section>
          </template>
        </template>
      </div>

      <div
        v-if="preview"
        class="fixed inset-0 z-60 flex items-center justify-center bg-ink-900/80 p-4"
        role="dialog"
        aria-modal="true"
        :aria-label="preview.label"
        data-testid="warranty-part-photo-preview"
        @click.self="preview = null"
      >
        <figure class="relative max-w-3xl w-full space-y-2">
          <button type="button" class="absolute -top-2 -right-2 flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink-700 shadow" aria-label="Đóng ảnh" @click="preview = null"><X :size="18" /></button>
          <img :src="preview.url" :alt="preview.label" class="max-h-[80dvh] w-full rounded-xl object-contain bg-black" />
          <figcaption class="text-center text-sm text-white">{{ preview.label }}</figcaption>
        </figure>
      </div>
    </div>
  </Transition>
</template>
