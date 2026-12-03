<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertCircle, Check, ImagePlus, Package, Undo2, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import { mediaApi } from '../../api/media.api';
import {
  partRequestsApi,
  type PartReturnConditionType,
  type PartReturnRequestRecord,
} from '../../api/part-requests.api';
import { userFacingError } from '../../utils/user-facing-error';

const props = defineProps<{
  isOpen: boolean;
  requestRow: PartReturnRequestRecord | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'reviewed', updated: PartReturnRequestRecord): void;
}>();

const decisionMode = ref<'accept_all' | 'partial' | 'reject_all'>('accept_all');
const acceptedQty = ref<number>(1);
const condition = ref<PartReturnConditionType>('GOOD');
const rejectionReason = ref('');
const reviewNote = ref('');
const evidenceUrls = ref<string[]>([]);
const uploading = ref(false);
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const declaredQty = computed(() => props.requestRow?.declaredQty ?? 0);
const computedAcceptedQty = computed(() => {
  if (decisionMode.value === 'accept_all') return declaredQty.value;
  if (decisionMode.value === 'reject_all') return 0;
  return Number(acceptedQty.value);
});
const rejectedQty = computed(() => Math.max(0, declaredQty.value - computedAcceptedQty.value));
const needsRejectionReason = computed(() => rejectedQty.value > 0);

watch(
  () => [props.isOpen, props.requestRow],
  () => {
    if (!props.isOpen || !props.requestRow) return;
    decisionMode.value = 'accept_all';
    acceptedQty.value = props.requestRow.declaredQty;
    condition.value = props.requestRow.condition ?? 'GOOD';
    rejectionReason.value = '';
    reviewNote.value = '';
    evidenceUrls.value = [...(props.requestRow.evidenceUrls ?? [])];
    errorMessage.value = null;
  },
  { immediate: true },
);

const handleUploadFiles = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const files = input.files ? Array.from(input.files) : [];
  if (!files.length) return;
  uploading.value = true;
  errorMessage.value = null;
  try {
    for (const file of files.slice(0, Math.max(0, 10 - evidenceUrls.value.length))) {
      const uploaded = await mediaApi.upload(file);
      if (uploaded?.url) evidenceUrls.value.push(uploaded.url);
    }
  } catch (err: unknown) {
    errorMessage.value = userFacingError(err, 'Chưa tải lên được ảnh minh chứng.');
  } finally {
    uploading.value = false;
    input.value = '';
  }
};

const removeEvidence = (idx: number) => {
  evidenceUrls.value.splice(idx, 1);
};

const handleClose = () => {
  if (submitting.value || uploading.value) return;
  emit('close');
};

const handleSubmit = async () => {
  if (!props.requestRow || submitting.value || uploading.value) return;
  errorMessage.value = null;

  const qty = computedAcceptedQty.value;
  if (!Number.isInteger(qty) || qty < 0 || qty > declaredQty.value) {
    errorMessage.value = `Số lượng thực nhận phải từ 0 đến ${declaredQty.value}.`;
    return;
  }
  if (decisionMode.value === 'partial' && (qty <= 0 || qty >= declaredQty.value)) {
    errorMessage.value = `Nhận một phần phải có số lượng từ 1 đến ${Math.max(1, declaredQty.value - 1)}.`;
    return;
  }
  if (needsRejectionReason.value && rejectionReason.value.trim().length < 5) {
    errorMessage.value = 'Vui lòng nhập lý do từ chối hoặc chênh lệch (tối thiểu 5 ký tự).';
    return;
  }

  submitting.value = true;
  try {
    const updated = await partRequestsApi.reviewReturnRequest(props.requestRow.id, {
      acceptedQty: qty,
      condition: condition.value,
      ...(needsRejectionReason.value ? { rejectionReason: rejectionReason.value.trim() } : {}),
      ...(reviewNote.value.trim() ? { reviewNote: reviewNote.value.trim() } : {}),
      evidenceUrls: evidenceUrls.value,
    });
    emit('reviewed', updated);
  } catch (err: unknown) {
    errorMessage.value = userFacingError(err, 'Không thể xác nhận yêu cầu hoàn trả. Vui lòng thử lại.');
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <div
    v-if="isOpen && requestRow"
    class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-labelledby="review-return-modal-title"
    @click.self="handleClose"
  >
    <div class="w-full max-w-xl overflow-hidden rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-xl">
      <div class="flex items-center justify-between border-b border-ink-100 bg-ink-50/70 px-5 py-4">
        <div class="flex items-center gap-2.5">
          <div class="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
            <Undo2 :size="18" />
          </div>
          <div>
            <h3 id="review-return-modal-title" class="text-base font-semibold text-ink-900">
              Kiểm tra & xác nhận hoàn trả linh kiện
            </h3>
            <p class="text-xs text-ink-500">
              {{ requestRow.partRequestCode }} · {{ requestRow.technicianName || 'Kỹ thuật viên' }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 hover:bg-ink-100 hover:text-ink-700 cursor-pointer"
          aria-label="Đóng"
          @click="handleClose"
        >
          <X :size="18" />
        </button>
      </div>

      <div class="max-h-[75vh] space-y-4 overflow-y-auto p-5">
        <div class="rounded-lg border border-ink-100 bg-ink-50/60 p-3.5">
          <div class="flex items-start gap-2.5">
            <Package :size="18" class="mt-0.5 shrink-0 text-ink-600" />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold text-ink-900">{{ requestRow.partNameSnapshot }}</p>
              <p class="mt-0.5 text-xs text-ink-500">
                Kho tiếp nhận: <strong class="text-ink-800">{{ requestRow.warehouseName || 'Chưa gắn kho' }}</strong>
              </p>
            </div>
          </div>
          <div class="mt-3 grid grid-cols-4 gap-2 border-t border-ink-100 pt-3 text-center">
            <div class="rounded bg-white p-2 border border-ink-100">
              <div class="text-[11px] text-ink-500">Đã xuất</div>
              <div class="font-num text-sm font-semibold text-ink-900">{{ requestRow.issuedQty }}</div>
            </div>
            <div class="rounded bg-white p-2 border border-ink-100">
              <div class="text-[11px] text-ink-500">Đã dùng</div>
              <div class="font-num text-sm font-semibold text-ink-900">{{ requestRow.usedQty }}</div>
            </div>
            <div class="rounded bg-white p-2 border border-ink-100">
              <div class="text-[11px] text-ink-500">Phải trả</div>
              <div class="font-num text-sm font-semibold text-ink-900">{{ requestRow.returnDueQty }}</div>
            </div>
            <div class="rounded bg-brand-50/70 p-2 border border-brand-200/70">
              <div class="text-[11px] text-brand-700 font-medium">Thợ khai báo</div>
              <div class="font-num text-sm font-bold text-brand-800">{{ requestRow.declaredQty }}</div>
            </div>
          </div>
        </div>

        <!-- Decision Mode -->
        <div class="space-y-2">
          <label class="block text-xs font-medium text-ink-700">Kết quả kiểm tra thực tế</label>
          <div class="grid grid-cols-3 gap-2">
            <button
              type="button"
              class="rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer"
              :class="decisionMode === 'accept_all' ? 'border-success-600 bg-success-50 text-success-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="decisionMode = 'accept_all'"
            >
              Nhận đủ ({{ requestRow.declaredQty }})
            </button>
            <button
              type="button"
              :disabled="requestRow.declaredQty < 2"
              class="rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40"
              :class="decisionMode === 'partial' ? 'border-warning-600 bg-warning-50 text-warning-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="decisionMode = 'partial'; acceptedQty = Math.max(1, requestRow.declaredQty - 1)"
            >
              Nhận một phần
            </button>
            <button
              type="button"
              class="rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer"
              :class="decisionMode === 'reject_all' ? 'border-danger-600 bg-danger-50 text-danger-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
              @click="decisionMode = 'reject_all'"
            >
              Từ chối nhận
            </button>
          </div>
        </div>

        <div v-if="decisionMode === 'partial'" class="grid grid-cols-2 gap-3">
          <div>
            <label for="review-accepted-qty" class="mb-1 block text-xs font-medium text-ink-700">
              Số lượng thực nhận <span class="text-danger-600">*</span>
            </label>
            <input
              id="review-accepted-qty"
              v-model.number="acceptedQty"
              type="number"
              min="1"
              :max="Math.max(1, requestRow.declaredQty - 1)"
              class="min-h-10 w-full rounded-lg border border-ink-200 px-3 py-2 text-sm font-num font-semibold text-ink-900 focus:border-brand-500 focus:outline-none"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-ink-700">Số lượng từ chối</label>
            <div class="flex min-h-10 items-center rounded-lg border border-ink-200 bg-ink-50 px-3 text-sm font-num font-semibold text-danger-700">
              {{ rejectedQty }} (vẫn thuộc trách nhiệm thợ)
            </div>
          </div>
        </div>

        <!-- Condition -->
        <div>
          <label for="review-condition" class="mb-1 block text-xs font-medium text-ink-700">
            Tình trạng linh kiện
          </label>
          <select
            id="review-condition"
            v-model="condition"
            class="min-h-10 w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 focus:border-brand-500 focus:outline-none"
          >
            <option value="GOOD">Nguyên vẹn / còn tốt</option>
            <option value="SCRATCHED">Đã bóc hộp / trầy xước nhẹ</option>
            <option value="DAMAGED">Hư hỏng / không còn sử dụng được</option>
          </select>
        </div>

        <!-- Mandatory Rejection Reason -->
        <div v-if="needsRejectionReason">
          <label for="review-rejection-reason" class="mb-1 block text-xs font-medium text-ink-700">
            Lý do từ chối / chênh lệch số lượng <span class="text-danger-600">*</span>
          </label>
          <textarea
            id="review-rejection-reason"
            v-model="rejectionReason"
            rows="2"
            placeholder="Nhập lý do rõ ràng (tối thiểu 5 ký tự)..."
            class="w-full rounded-lg border border-ink-200 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none"
          />
          <p class="mt-1 text-[11px] text-warning-700">
            Lưu ý: {{ rejectedQty }} linh kiện bị từ chối vẫn thuộc trách nhiệm hoàn trả của kỹ thuật viên.
          </p>
        </div>

        <!-- Evidence Upload -->
        <div>
          <div class="mb-1.5 flex items-center justify-between">
            <label class="text-xs font-medium text-ink-700">Ảnh minh chứng ({{ evidenceUrls.length }}/10)</label>
            <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 hover:bg-ink-50">
              <ImagePlus :size="14" />
              <span>{{ uploading ? 'Đang tải...' : 'Thêm ảnh' }}</span>
              <input type="file" accept="image/*" multiple class="hidden" :disabled="uploading" @change="handleUploadFiles" />
            </label>
          </div>
          <div v-if="evidenceUrls.length" class="flex flex-wrap gap-2">
            <div v-for="(url, idx) in evidenceUrls" :key="url" class="relative h-16 w-16 overflow-hidden rounded-lg border border-ink-200 bg-ink-50">
              <img :src="url" alt="Minh chứng hoàn trả" class="h-full w-full object-cover" />
              <button
                type="button"
                class="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-ink-900/70 text-white cursor-pointer"
                aria-label="Xóa ảnh"
                @click="removeEvidence(idx)"
              >
                <X :size="12" />
              </button>
            </div>
          </div>
        </div>

        <!-- Optional Note -->
        <div>
          <label for="review-note" class="mb-1 block text-xs font-medium text-ink-700">Ghi chú kiểm tra (tùy chọn)</label>
          <input
            id="review-note"
            v-model="reviewNote"
            type="text"
            placeholder="Ghi chú thêm nếu cần..."
            class="min-h-10 w-full rounded-lg border border-ink-200 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none"
          />
        </div>

        <p class="rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-xs text-ink-600">
          Thao tác này chỉ ghi nhận lịch sử hoàn trả và cập nhật nghĩa vụ của thợ, không tự động cập nhật tồn kho.
        </p>

        <div
          v-if="errorMessage"
          role="alert"
          class="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-700"
        >
          <AlertCircle :size="16" class="mt-0.5 shrink-0" />
          <span>{{ errorMessage }}</span>
        </div>
      </div>

      <div class="flex items-center justify-end gap-3 border-t border-ink-100 bg-ink-50/40 px-5 py-3.5">
        <FhButton variant="secondary" size="md" :disabled="submitting || uploading" @click="handleClose">Hủy</FhButton>
        <FhButton variant="primary" size="md" :loading="submitting" :disabled="uploading" @click="handleSubmit">
          <Check :size="16" class="mr-1.5" />
          {{ decisionMode === 'reject_all' ? 'Xác nhận từ chối' : 'Xác nhận kết quả' }}
        </FhButton>
      </div>
    </div>
  </div>
</template>
