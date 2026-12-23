<script setup lang="ts">
import { Camera, X } from 'lucide-vue-next';
import type { useEvidencePhotos } from '../../composables/useEvidencePhotos';

/**
 * The photos of one warranty line (a faulty labour line at the conclusion, or a redone line at completion).
 * Upload state belongs to the caller, so what was chosen survives a failed send and a switch between lines.
 */
defineProps<{
  evidence: ReturnType<typeof useEvidencePhotos>;
  /** Shown above the pictures, e.g. "tùy chọn" or "bắt buộc". */
  hint: string;
  lineName: string;
}>();
</script>

<template>
  <div class="space-y-1.5">
    <span class="text-xs font-medium text-ink-700">{{ hint }}</span>
    <div class="flex flex-wrap items-center gap-2">
      <div v-for="(photo, index) in evidence.photos.value" :key="photo.url" class="relative">
        <img :src="photo.url" :alt="photo.name" class="w-16 h-16 object-cover rounded-xl border border-ink-200" />
        <button
          type="button"
          class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center"
          :aria-label="`Bỏ ảnh ${photo.name} của ${lineName}`"
          @click="evidence.remove(index)"
        >
          <X :size="12" />
        </button>
      </div>
      <label
        v-if="evidence.photos.value.length < evidence.maxPhotos"
        class="inline-flex flex-col items-center justify-center w-16 h-16 rounded-xl border border-dashed border-ink-300 hover:border-brand-500 hover:bg-brand-50/30 text-ink-500 hover:text-brand-600 cursor-pointer transition-colors"
        :class="{ 'opacity-60 pointer-events-none': evidence.uploading.value }"
      >
        <Camera :size="18" />
        <span class="text-[11px] mt-0.5">{{ evidence.uploading.value ? 'Đang tải…' : 'Thêm ảnh' }}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" :multiple="evidence.maxPhotos > 1" class="sr-only" :aria-label="`Thêm ảnh cho ${lineName}`" @change="evidence.pick" />
      </label>
    </div>
    <p v-if="evidence.error.value" role="alert" class="text-xs text-danger-700">{{ evidence.error.value }}</p>
  </div>
</template>
