<script setup lang="ts">
import { Camera, X } from 'lucide-vue-next';
import type { useEvidencePhotos } from '../../composables/useEvidencePhotos';

/**
 * The photos of one warranty line (a faulty labour line at the conclusion, or a redone line at completion).
 * Upload state belongs to the caller, so what was chosen survives a failed send and a switch between lines.
 */
withDefaults(defineProps<{
  evidence: ReturnType<typeof useEvidencePhotos>;
  /** Shown above the pictures, e.g. "tùy chọn" or "bắt buộc". */
  hint: string;
  lineName: string;
  /** Id of the row's message (what is missing, or the server's refusal), read with the file picker. */
  describedBy?: string;
  /** The row's message is about these photos. */
  invalid?: boolean;
  /** Nothing can be added, e.g. while the form is being sent. */
  disabled?: boolean;
}>(), { describedBy: undefined, invalid: false, disabled: false });
</script>

<template>
  <div class="space-y-1.5">
    <span class="text-xs font-medium text-ink-700">{{ hint }}</span>
    <div class="flex flex-wrap items-center gap-2">
      <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
        <img :src="photo.url" :alt="photo.name" class="w-16 h-16 object-cover rounded-xl border border-ink-200" />
        <button
          type="button"
          class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center disabled:opacity-50"
          :aria-label="`Bỏ ảnh ${photo.name} của ${lineName}`"
          :disabled="disabled || evidence.uploading.value"
          @click="evidence.remove(index)"
        >
          <X :size="12" />
        </button>
      </div>
      <label
        v-if="evidence.photos.value.length < evidence.maxPhotos"
        class="inline-flex flex-col items-center justify-center w-16 h-16 rounded-xl border border-dashed border-ink-300 hover:border-brand-500 hover:bg-brand-50/30 text-ink-500 hover:text-brand-600 cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-brand-500"
        :class="{ 'opacity-60 pointer-events-none': evidence.uploading.value || disabled, 'border-danger-300': invalid }"
      >
        <Camera :size="18" />
        <span class="text-[11px] mt-0.5">{{ evidence.uploading.value ? 'Đang tải…' : 'Thêm ảnh' }}</span>
        <!-- Disabled while a picture is uploading, so the picker cannot be opened again from the keyboard either. -->
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          :multiple="evidence.maxPhotos > 1"
          class="sr-only"
          :disabled="evidence.uploading.value || disabled"
          :aria-label="`Thêm ảnh cho ${lineName}`"
          :aria-describedby="describedBy"
          :aria-invalid="invalid || undefined"
          @change="evidence.pick"
        />
      </label>
    </div>
    <p v-if="evidence.error.value" role="alert" class="text-xs text-danger-700">{{ evidence.error.value }}</p>
  </div>
</template>
