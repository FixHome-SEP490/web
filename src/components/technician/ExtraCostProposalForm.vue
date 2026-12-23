<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { Camera, Check, ListChecks, Loader2, Plus, Search, Trash2 } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhMoney from '../FhMoney.vue';
import { ordersApi, type AdditionalCostRecord, type ExtraCostItemPayload, type ExtraLaborOption, type OrderEvidenceRecord } from '../../api/orders.api';
import { catalogApi } from '../../api/catalog.api';
import {
  EXTRA_COST_MAX_ITEMS,
  EXTRA_COST_MAX_PHOTOS,
  addExtraCostOption,
  blankExtraCostRow,
  checkExtraCostDraft,
  extraCostRowSubtotal,
  extraCostRowsFromRecord,
  extraCostRowsToItems,
  extraCostTotal,
  groupExtraLaborOptions,
  isBlankExtraCostRow,
  type ExtraCostRow,
  type ExtraCostRowErrors,
} from '../../utils/extra-cost-rows';

/**
 * "Báo giá bổ sung" (extra work), same as mobile ExtraProposalScreen: two ways to add a line, "Dịch vụ có giá sẵn"
 * (FixHome listed price, quantity only) and "Lỗi hoặc việc khác" (typed price). Photos are stored as ADDITIONAL
 * evidence of this order, the only photos the server accepts on the request. The page sends the request.
 */
const props = defineProps<{
  orderId: string;
  revise: AdditionalCostRecord | null;
  submitting: boolean;
}>();
const emit = defineEmits<{
  (e: 'submit', body: { reason: string; items: ExtraCostItemPayload[]; evidenceUrls?: string[] }): void;
  (e: 'cancel'): void;
}>();

const reason = ref(props.revise?.reason ?? '');
const rows = ref<ExtraCostRow[]>(props.revise ? extraCostRowsFromRecord(props.revise) : [blankExtraCostRow()]);
const photoUrls = ref<string[]>(props.revise?.evidenceUrls ? [...props.revise.evidenceUrls] : []);
const reasonError = ref<string | null>(null);
const rowErrors = ref<Record<string, ExtraCostRowErrors>>({});
const formError = ref<string | null>(null);
const reasonInput = ref<HTMLTextAreaElement | null>(null);

const total = computed(() => extraCostTotal(rows.value.filter(row => !isBlankExtraCostRow(row))));
const canAddRow = computed(() => rows.value.length < EXTRA_COST_MAX_ITEMS);
const canPick = computed(() => canAddRow.value || rows.value.some(isBlankExtraCostRow));

// Listed services: read when the picker first opens; category names come from the public catalog, as on mobile.
const pickerOpen = ref(false);
const pickerState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const options = ref<ExtraLaborOption[]>([]);
const categoryByService = ref(new Map<string, string>());
const search = ref('');
const groups = computed(() => groupExtraLaborOptions(options.value, id => categoryByService.value.get(id) ?? null, search.value));

async function loadOptions() {
  pickerState.value = 'loading';
  try {
    options.value = await ordersApi.getExtraLaborOptions(props.orderId);
    pickerState.value = 'ready';
  } catch {
    pickerState.value = 'error';
    return;
  }
  try {
    const [categories, first] = await Promise.all([catalogApi.getCategories(true), catalogApi.getServices({ page: 1, limit: 100 })]);
    const services = [...first.data];
    for (let page = 2; page <= Math.min(first.meta?.totalPages ?? 1, 10); page += 1) {
      services.push(...(await catalogApi.getServices({ page, limit: 100 })).data);
    }
    const names = new Map(categories.map(category => [category.id, category.name]));
    categoryByService.value = new Map(services.flatMap(service => {
      const name = service.category?.name ?? names.get(service.categoryId);
      return name ? [[service.id, name] as [string, string]] : [];
    }));
  } catch {
    // Without category names the list still works, under one group.
  }
}

function openPicker() {
  if (!canPick.value) return;
  pickerOpen.value = true;
  if (pickerState.value === 'idle' || pickerState.value === 'error') void loadOptions();
}

function pick(option: ExtraLaborOption) {
  rows.value = addExtraCostOption(rows.value, option);
  pickerOpen.value = false;
  search.value = '';
  formError.value = null;
}

function addTypedRow() {
  if (!canAddRow.value) return;
  rows.value = [...rows.value, blankExtraCostRow()];
}

function removeRow(key: string) {
  rows.value = rows.value.filter(row => row.key !== key);
  if (!rows.value.length) rows.value = [blankExtraCostRow()];
  rowErrors.value = Object.fromEntries(Object.entries(rowErrors.value).filter(([rowKey]) => rowKey !== key));
}

function digitsOnly(value: string, max: number) {
  return value.replace(/\D/g, '').slice(0, max);
}

// Photos: uploaded as ADDITIONAL evidence of the order, or picked from photos already on the order.
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const photoError = ref<string | null>(null);
const orderPhotos = ref<OrderEvidenceRecord[]>([]);

async function loadOrderPhotos() {
  try {
    orderPhotos.value = (await ordersApi.getEvidence(props.orderId)).filter(photo => photo.type === 'before' || photo.type === 'after' || photo.type === 'additional');
  } catch {
    orderPhotos.value = [];
  }
}
onMounted(() => { void loadOrderPhotos(); });

function togglePhoto(url: string) {
  if (photoUrls.value.includes(url)) photoUrls.value = photoUrls.value.filter(item => item !== url);
  else if (photoUrls.value.length < EXTRA_COST_MAX_PHOTOS) photoUrls.value = [...photoUrls.value, url];
}

async function uploadPhoto(file?: File) {
  if (!file || uploading.value) return;
  photoError.value = null;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    photoError.value = 'Chọn ảnh JPEG, PNG hoặc WebP dưới 10 MB.';
    return;
  }
  if (photoUrls.value.length >= EXTRA_COST_MAX_PHOTOS) {
    photoError.value = `Tối đa ${EXTRA_COST_MAX_PHOTOS} ảnh.`;
    return;
  }
  uploading.value = true;
  try {
    const { id } = await ordersApi.uploadEvidenceAdditional(props.orderId, file);
    // The request needs the stored photo's link, read back from the order's evidence.
    await loadOrderPhotos();
    const stored = orderPhotos.value.find(photo => photo.id === id);
    if (!stored) throw new Error('missing');
    photoUrls.value = [...photoUrls.value, stored.mediaUrl];
  } catch {
    photoError.value = 'Chưa tải được ảnh. Vui lòng thử lại.';
  } finally {
    uploading.value = false;
    if (fileInput.value) fileInput.value.value = '';
  }
}

async function submit() {
  if (props.submitting || uploading.value) return;
  const check = checkExtraCostDraft(reason.value, rows.value);
  reasonError.value = check.reason;
  rowErrors.value = check.rows;
  formError.value = check.form;
  if (!check.ok) {
    if (check.reason) { await nextTick(); reasonInput.value?.focus(); }
    return;
  }
  emit('submit', {
    reason: reason.value.trim(),
    items: extraCostRowsToItems(rows.value),
    evidenceUrls: photoUrls.value.length ? [...photoUrls.value] : undefined,
  });
}

defineExpose({ focus: () => reasonInput.value?.focus() });
</script>

<template>
  <div class="space-y-3 pt-3 border-t border-ink-100" data-testid="additional-cost-form">
    <p class="text-sm text-ink-600">Khách duyệt từng báo giá bổ sung riêng. Chỉ báo tiền công phát sinh; linh kiện thay thêm được khai trong ứng dụng di động và tính chung vào hóa đơn. Báo giá gốc được giữ nguyên.</p>
    <label class="block">
      <span class="block mb-1 font-medium text-ink-700">Lý do phát sinh <span class="text-danger-600" aria-hidden="true">*</span></span>
      <textarea
        ref="reasonInput"
        v-model="reason"
        maxlength="2000"
        aria-required="true"
        :aria-invalid="reasonError ? 'true' : undefined"
        :aria-describedby="reasonError ? 'additional-cost-reason-error' : undefined"
        rows="2"
        placeholder="Ví dụ: hỏng thêm quạt dàn nóng"
        class="w-full p-3 bg-white border border-ink-200 rounded-xl text-sm"
        @input="reasonError = null"
      ></textarea>
      <p v-if="reasonError" id="additional-cost-reason-error" class="mt-1 text-sm text-danger-700" role="alert" data-testid="additional-cost-reason-error">{{ reasonError }}</p>
    </label>

    <div class="space-y-2.5">
      <p class="font-medium text-ink-700">Tiền công <span class="font-normal text-ink-500">· Công kiểm tra, sửa chữa, lắp đặt.</span></p>
      <div
        v-for="row in rows"
        :key="row.key"
        class="rounded-xl border border-ink-200/80 bg-ink-50/45 p-2.5 sm:p-3 space-y-2"
        :data-testid="row.serviceId ? 'extra-cost-row-catalog' : 'extra-cost-row-custom'"
      >
        <div class="flex items-start justify-between gap-2">
          <span class="text-xs font-semibold whitespace-nowrap" :class="row.serviceId ? 'text-brand-700' : 'text-ink-600'">{{ row.serviceId ? 'Dịch vụ có giá sẵn' : 'Lỗi hoặc việc khác' }}</span>
          <button type="button" class="shrink-0 w-10 h-10 -mt-2 -mr-1 rounded-xl text-ink-400 hover:text-danger-600 hover:bg-danger-50 inline-flex items-center justify-center" aria-label="Xoá dòng này" @click="removeRow(row.key)">
            <Trash2 :size="16" aria-hidden="true" />
          </button>
        </div>

        <template v-if="row.serviceId">
          <p class="text-sm font-medium text-ink-900 text-pretty">{{ row.description }}</p>
          <p class="text-sm text-ink-600">Giá niêm yết FixHome: <FhMoney :amount="Number(row.unitPrice)" /> / lần</p>
          <label class="flex items-center gap-2 text-sm">
            <span class="text-ink-700">Số lượng</span>
            <input
              :value="row.quantity"
              inputmode="numeric"
              maxlength="3"
              aria-label="Số lượng"
              class="w-20 h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-right"
              @input="row.quantity = digitsOnly(($event.target as HTMLInputElement).value, 3)"
            />
          </label>
        </template>
        <template v-else>
          <label class="block">
            <span class="block mb-1 text-sm text-ink-700">Nội dung công việc</span>
            <input v-model="row.description" maxlength="2000" type="text" aria-label="Nội dung công việc" placeholder="Mô tả công việc phát sinh" class="w-full h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm" />
          </label>
          <div class="flex flex-wrap gap-2">
            <label class="block flex-1 basis-32">
              <span class="block mb-1 text-sm text-ink-700">Đơn giá (₫)</span>
              <input :value="row.unitPrice" inputmode="numeric" maxlength="9" aria-label="Đơn giá" class="w-full h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-right" @input="row.unitPrice = digitsOnly(($event.target as HTMLInputElement).value, 9)" />
            </label>
            <label class="block w-24">
              <span class="block mb-1 text-sm text-ink-700">Số lượng</span>
              <input :value="row.quantity" inputmode="numeric" maxlength="4" aria-label="Số lượng" class="w-full h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-right" @input="row.quantity = digitsOnly(($event.target as HTMLInputElement).value, 4)" />
            </label>
            <label class="block flex-1 basis-32">
              <span class="block mb-1 text-sm text-ink-700">Bảo hành (ngày)</span>
              <input :value="row.warrantyDays" inputmode="numeric" maxlength="4" aria-label="Bảo hành (ngày)" placeholder="Theo mặc định" class="w-full h-10 px-3 bg-white border border-ink-200 rounded-xl text-sm font-num text-right" @input="row.warrantyDays = digitsOnly(($event.target as HTMLInputElement).value, 4)" />
            </label>
          </div>
        </template>

        <p v-if="extraCostRowSubtotal(row) !== null && !isBlankExtraCostRow(row)" class="text-xs text-ink-500 text-right">Thành tiền: <FhMoney :amount="extraCostRowSubtotal(row)!" /></p>
        <ul v-if="rowErrors[row.key]" class="text-sm text-danger-700 space-y-0.5" role="alert">
          <li v-for="message in Object.values(rowErrors[row.key])" :key="message">{{ message }}</li>
        </ul>
      </div>
    </div>

    <div class="grid gap-2 sm:grid-cols-2">
      <button type="button" data-testid="extra-cost-add-catalog" class="min-h-11 p-3 rounded-xl border border-brand-200 bg-brand-50 text-left hover:bg-brand-100 disabled:opacity-50" :disabled="!canPick" aria-label="Chọn dịch vụ có giá sẵn" @click="openPicker">
        <span class="flex items-center gap-1.5 font-medium text-brand-700"><ListChecks :size="16" aria-hidden="true" />Dịch vụ có giá sẵn</span>
        <span class="block text-xs text-ink-600">Giá niêm yết của FixHome, không cần nhập giá</span>
      </button>
      <button type="button" data-testid="extra-cost-add-custom" class="min-h-11 p-3 rounded-xl border border-ink-200 bg-white text-left hover:bg-ink-50 disabled:opacity-50" :disabled="!canAddRow" aria-label="Lỗi hoặc việc khác, tự nhập giá" @click="addTypedRow">
        <span class="flex items-center gap-1.5 font-medium text-ink-800"><Plus :size="16" aria-hidden="true" />Lỗi hoặc việc khác</span>
        <span class="block text-xs text-ink-600">Tự nhập nội dung và đơn giá công việc</span>
      </button>
    </div>

    <div v-if="pickerOpen" class="rounded-xl border border-ink-200 bg-white p-3 space-y-2" data-testid="extra-labor-picker">
      <div class="flex items-center gap-2">
        <label class="relative flex-1">
          <Search :size="16" class="absolute left-3 top-3 text-ink-400" aria-hidden="true" />
          <input v-model="search" type="search" aria-label="Tìm dịch vụ" placeholder="Tìm dịch vụ" class="w-full h-10 pl-9 pr-3 border border-ink-200 rounded-xl text-sm" />
        </label>
        <FhButton variant="ghost" size="sm" @click="pickerOpen = false">Đóng</FhButton>
      </div>
      <p v-if="pickerState === 'loading'" class="text-sm text-ink-500 flex items-center gap-2"><Loader2 :size="16" class="animate-spin" aria-hidden="true" />Đang tải danh mục công việc…</p>
      <div v-else-if="pickerState === 'error'" class="text-sm text-danger-700 flex items-center gap-2" role="alert">
        Không thể tải danh mục công việc. <button type="button" class="font-medium text-brand-700 underline" @click="loadOptions">Thử lại</button>
      </div>
      <p v-else-if="!groups.length" class="text-sm text-ink-600">Chưa có dịch vụ có giá sẵn phù hợp. Dùng "Lỗi hoặc việc khác" để tự nhập giá.</p>
      <div v-else class="max-h-80 overflow-y-auto space-y-3">
        <section v-for="group in groups" :key="group.name">
          <p class="text-xs font-semibold uppercase tracking-wide text-ink-500">{{ group.name }}</p>
          <ul class="divide-y divide-ink-100">
            <li v-for="option in group.options" :key="`${option.serviceId}-${option.variantCode ?? ''}`">
              <button type="button" class="w-full min-h-11 py-2 flex items-start justify-between gap-3 text-left hover:bg-ink-50 rounded-lg px-1" :data-testid="`extra-labor-option-${option.serviceId}`" @click="pick(option)">
                <span class="min-w-0">
                  <span class="block text-sm font-medium text-ink-900">{{ option.serviceName }}</span>
                  <span v-if="option.scopeVi" class="block text-xs text-ink-500">{{ option.scopeVi }}</span>
                </span>
                <span class="font-num text-sm text-ink-900 whitespace-nowrap"><FhMoney :amount="option.laborPriceVnd" /></span>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <p v-if="formError" class="text-sm text-danger-700" role="alert">{{ formError }}</p>

    <div class="space-y-1.5">
      <p class="font-medium text-ink-700">Ảnh (không bắt buộc, tối đa {{ EXTRA_COST_MAX_PHOTOS }})</p>
      <div class="flex items-center gap-2 flex-wrap">
        <button
          v-for="photo in orderPhotos"
          :key="photo.id"
          type="button"
          class="relative w-14 h-14 rounded-xl overflow-hidden border-2"
          :class="photoUrls.includes(photo.mediaUrl) ? 'border-brand-600' : 'border-ink-200'"
          :aria-pressed="photoUrls.includes(photo.mediaUrl)"
          aria-label="Chọn ảnh của đơn để gửi kèm"
          @click="togglePhoto(photo.mediaUrl)"
        >
          <img :src="photo.mediaUrl" alt="" class="w-full h-full object-cover" />
          <Check v-if="photoUrls.includes(photo.mediaUrl)" :size="16" class="absolute top-0.5 right-0.5 rounded-full bg-brand-600 text-white" aria-hidden="true" />
        </button>
        <img v-for="url in photoUrls.filter(item => !orderPhotos.some(photo => photo.mediaUrl === item))" :key="url" :src="url" alt="Ảnh chi phí phát sinh" class="w-14 h-14 rounded-xl object-cover border-2 border-brand-600" />
        <button
          type="button"
          class="w-14 h-14 rounded-xl border border-dashed border-ink-300 hover:border-brand-500 flex items-center justify-center text-ink-500"
          aria-label="Thêm ảnh chi phí phát sinh"
          :disabled="uploading || photoUrls.length >= EXTRA_COST_MAX_PHOTOS"
          @click="fileInput?.click()"
        >
          <Loader2 v-if="uploading" :size="18" class="animate-spin" aria-hidden="true" />
          <Camera v-else :size="18" aria-hidden="true" />
        </button>
        <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" class="hidden" @change="uploadPhoto(($event.target as HTMLInputElement).files?.[0])" />
      </div>
      <p v-if="photoError" class="text-sm text-danger-700" role="alert">{{ photoError }}</p>
    </div>

    <div class="pt-3 border-t border-ink-100 flex flex-wrap items-center justify-between gap-3">
      <p class="text-ink-600 whitespace-nowrap">
        Tổng phát sinh:
        <span class="font-num font-semibold text-ink-900">
          <FhMoney v-if="total !== null" :amount="total" /><span v-else>Chưa đủ thông tin</span>
        </span>
      </p>
      <div class="flex gap-2">
        <FhButton variant="ghost" size="sm" @click="emit('cancel')">Huỷ</FhButton>
        <FhButton variant="primary" size="sm" :disabled="submitting || uploading" :loading="submitting" data-testid="additional-cost-submit" @click="submit">
          Gửi cho khách duyệt
        </FhButton>
      </div>
    </div>
  </div>
</template>
