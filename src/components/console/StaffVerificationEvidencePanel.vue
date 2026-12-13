<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Download, Eye, FileText, Image as ImageIcon, X } from 'lucide-vue-next';
import { FhSkeleton } from '../../components';
import { adminVerificationsApi, type VerificationDocument } from '../../api/admin-verifications.api';
import { getHttpStatus } from '../../api/client';
import { adminSkillVerificationsApi } from '../../api/admin-skill-verifications.api';
import type { ProfileReviewEvidence, ProfileReviewSkill } from '../../api/admin-office-visits.api';
import { SKILL_EVIDENCE_TYPE_LABEL } from '../../api/admin-skill-verifications.api';
import { evidenceRows as getSkillEvidenceRows } from './skill-evidence-rows';
import { useAuthStore } from '../../stores/auth';

const ORIGINAL_DOCUMENT_LABELS: Record<string, string> = {
  citizen_id_front: 'CCCD mặt trước',
  citizen_id_back: 'CCCD mặt sau',
  face_photo: 'Ảnh khuôn mặt',
  face_video: 'Video xác minh khuôn mặt',
  certificate: 'Chứng chỉ đã nộp',
};

interface ExistingEvidenceDocument extends Partial<VerificationDocument> {
  documentType: string;
  fileName: string;
}

const props = defineProps<{
  verificationId: string | null;
  existingDocuments: ExistingEvidenceDocument[];
  skillEvidence?: ProfileReviewEvidence[];
  skills?: ProfileReviewSkill[];
}>();

interface EvidenceRow {
  key: string;
  access: 'original' | 'skill';
  documentId: string;
  verificationId: string;
  source: string;
  category: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  metadata?: [string, string][];
}

const auth = useAuthStore();
const tabVisible = ref(typeof document === 'undefined' || document.visibilityState !== 'hidden');
const sessionUnavailable = ref(false);
const documentError = ref('');
const preview = ref<{ row: EvidenceRow; url: string; loading: boolean; error: string } | null>(null);
const previewCloseButtonRef = ref<HTMLButtonElement | null>(null);
let previewController: AbortController | null = null;
let previewTrigger: HTMLElement | null = null;
let revision = 0;
const downloadControllers = new Set<AbortController>();

/** Keep path/control data out of the interface and mask long digit runs often used for identity numbers. */
const safeFileName = (value: string) => {
  const baseName = value.split(/[\\/]/).at(-1) ?? '';
  const clean = baseName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.replace(/\d{8,}/g, (digits) => `••••${digits.slice(-4)}`).slice(0, 180) || 'Tài liệu';
};

const originalRows = computed<EvidenceRow[]>(() =>
  props.existingDocuments.map((document, index) => {
    const type = document.documentType.toLowerCase();
    const isCertificate = type === 'certificate';
    return {
      key: `original-${document.id ?? `${type}-${index}`}`,
      access: 'original',
      documentId: document.id ?? '',
      verificationId: props.verificationId ?? '',
      source: isCertificate ? 'Chứng chỉ đã nộp' : 'Kỹ thuật viên đã nộp',
      category: ORIGINAL_DOCUMENT_LABELS[type] ?? 'Tài liệu xác minh',
      fileName: document.fileName,
      fileSize: document.fileSize,
      mimeType: document.mimeType,
    };
  }),
);

const skillRows = computed<EvidenceRow[]>(() =>
  (props.skillEvidence ?? []).map((document) => {
    const coveredSkills = (props.skills ?? []).filter((skill) => document.skillIds.includes(skill.id));
    return {
      key: `skill-${document.documentId}`,
      access: 'skill',
      documentId: document.documentId,
      verificationId: document.verificationId,
      source: 'Giấy tờ nghề đã nộp',
      category: document.evidenceType ? (SKILL_EVIDENCE_TYPE_LABEL[document.evidenceType] ?? 'Giấy tờ nghề') : 'Giấy tờ nghề',
      fileName: document.fileName,
      mimeType: document.mimeType,
      metadata: [
        ...getSkillEvidenceRows(document),
        ...(coveredSkills.length ? [['Áp dụng cho', coveredSkills.map((skill) => skill.serviceName).join(', ')] as [string, string]] : []),
      ],
    };
  }),
);

const rows = computed(() => [...originalRows.value, ...skillRows.value]);
const hasStaffSession = computed(() =>
  auth.isAuthenticated && !!auth.user?.id && ['SERVICE_MANAGER', 'ADMIN'].includes(String(auth.userRole ?? '').toUpperCase()),
);
const evidenceRows = computed(() => tabVisible.value && hasStaffSession.value && !sessionUnavailable.value ? rows.value : []);
const previewKind = computed(() => {
  const mimeType = preview.value?.row.mimeType ?? '';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/') || preview.value?.row.category === 'Video xác minh khuôn mặt') return 'video';
  return 'file';
});

const clearPreview = () => {
  previewController?.abort();
  previewController = null;
  previewTrigger = null;
  preview.value = null;
};

const clearRequests = () => {
  revision += 1;
  clearPreview();
  for (const controller of downloadControllers) controller.abort();
  downloadControllers.clear();
  documentError.value = '';
};

watch(() => [props.verificationId, auth.token, auth.user?.id, auth.userRole], () => {
  clearRequests();
  sessionUnavailable.value = false;
}, { flush: 'sync' });
watch(
  () => JSON.stringify(rows.value.map(({ access, verificationId, documentId }) => [access, verificationId, documentId])),
  clearRequests,
  { flush: 'sync' },
);

const visibilityChanged = () => {
  tabVisible.value = document.visibilityState !== 'hidden';
  if (!tabVisible.value) clearRequests();
};
onMounted(() => document.addEventListener('visibilitychange', visibilityChanged));
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibilityChanged);
  clearRequests();
});

const isCurrent = (startedAt: number, signal: AbortSignal) =>
  startedAt === revision && !signal.aborted && tabVisible.value && hasStaffSession.value && !sessionUnavailable.value;

const getSignedUrl = async (row: EvidenceRow, accessToken: string, signal: AbortSignal) => {
  const scope = { accessToken, signal };
  if (row.access === 'skill') {
    return (await adminSkillVerificationsApi.getDocumentAccess(row.verificationId, row.documentId, scope)).signedUrl;
  }
  return adminVerificationsApi.getDocumentAccess(row.verificationId, row.documentId, scope);
};

const clearExpiredSession = (reason: unknown) => {
  if (getHttpStatus(reason) !== 401) return false;
  sessionUnavailable.value = true;
  clearRequests();
  documentError.value = 'Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để xem tài liệu.';
  return true;
};

const openPreview = async (row: EvidenceRow, event: MouseEvent) => {
  const accessToken = auth.token;
  if (!accessToken || !row.verificationId || !evidenceRows.value.includes(row)) return;
  clearPreview();
  documentError.value = '';
  previewTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const startedAt = revision;
  const controller = new AbortController();
  previewController = controller;
  preview.value = { row, url: '', loading: true, error: '' };
  void nextTick().then(() => {
    if (previewController === controller && isCurrent(startedAt, controller.signal)) {
      previewCloseButtonRef.value?.focus();
    }
  });
  try {
    const url = await getSignedUrl(row, accessToken, controller.signal);
    if (preview.value && isCurrent(startedAt, controller.signal)) preview.value.url = url;
  } catch (reason) {
    if (!preview.value || !isCurrent(startedAt, controller.signal) || clearExpiredSession(reason)) return;
    preview.value.error = getHttpStatus(reason) === 403
      ? 'Bạn không có quyền xem tài liệu này.'
      : 'Chưa mở được tài liệu. Vui lòng thử lại.';
  } finally {
    if (preview.value && previewController === controller) preview.value.loading = false;
  }
};

const download = async (row: EvidenceRow) => {
  const accessToken = auth.token;
  if (!accessToken || !row.verificationId || !evidenceRows.value.includes(row)) return;
  documentError.value = '';
  const startedAt = revision;
  const controller = new AbortController();
  downloadControllers.add(controller);
  try {
    const url = await getSignedUrl(row, accessToken, controller.signal);
    if (!isCurrent(startedAt, controller.signal)) return;
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = safeFileName(row.fileName);
    anchor.rel = 'noopener noreferrer';
    anchor.referrerPolicy = 'no-referrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch (reason) {
    if (!isCurrent(startedAt, controller.signal) || clearExpiredSession(reason)) return;
    documentError.value = 'Chưa tải được tài liệu. Vui lòng thử lại.';
  } finally {
    downloadControllers.delete(controller);
  }
};

const closePreview = () => {
  const trigger = previewTrigger;
  const startedAt = revision;
  clearPreview();
  void nextTick().then(() => {
    if (revision === startedAt && tabVisible.value && !preview.value && trigger?.isConnected) trigger.focus();
  });
};

const formatFileSize = (size?: number) => {
  if (size == null || !Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} byte`;
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const divisor = unit === 'KB' ? 1024 : 1024 * 1024;
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(size / divisor)} ${unit}`;
};

</script>

<template>
  <section class="space-y-4 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 sm:p-5" data-testid="staff-evidence-panel">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="space-y-1">
        <h3 class="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <FileText :size="17" class="text-brand-600" aria-hidden="true" />
          <span>Tài liệu hồ sơ</span>
          <span class="font-normal text-ink-500">({{ evidenceRows.length }})</span>
        </h3>
      </div>
    </header>
    <p v-if="evidenceRows.length === 0 && !documentError" class="rounded-[var(--radius-sm)] border border-dashed border-ink-300 px-3 py-4 text-sm text-ink-600">
      Chưa có tài liệu trong hồ sơ.
    </p>
    <p v-if="documentError" class="text-sm text-danger-700" role="alert">{{ documentError }}</p>
    <ul v-if="evidenceRows.length > 0" class="divide-y divide-ink-200 rounded-[var(--radius-sm)] border border-ink-200" aria-label="Danh sách tài liệu hồ sơ">
      <li v-for="row in evidenceRows" :key="row.key" class="space-y-2 px-3 py-3" data-testid="staff-evidence-row">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 items-start gap-3">
            <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-brand-50 text-brand-700">
              <ImageIcon v-if="row.mimeType?.startsWith('image/')" :size="17" aria-hidden="true" />
              <FileText v-else :size="17" aria-hidden="true" />
            </div>
            <div class="min-w-0 space-y-1">
              <p class="break-words text-sm font-semibold text-ink-900">{{ row.category }}</p>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-600">
                <span>{{ row.source }}</span>
                <span v-if="formatFileSize(row.fileSize)">· {{ formatFileSize(row.fileSize) }}</span>
                <span v-if="row.mimeType">· {{ row.mimeType === 'application/pdf' ? 'PDF' : row.mimeType === 'image/jpeg' ? 'JPG' : row.mimeType === 'image/png' ? 'PNG' : row.mimeType }}</span>
              </div>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="row.documentId && row.verificationId"
              type="button"
              class="inline-flex min-h-10 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              :data-testid="`staff-evidence-view-${row.documentId}`"
              :aria-label="`Xem ${row.category}`"
              @click="openPreview(row, $event)"
            >
              <Eye :size="15" aria-hidden="true" />
              <span>Xem</span>
            </button>
            <button
              v-if="row.documentId && row.verificationId"
              type="button"
              class="inline-flex min-h-10 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-semibold text-ink-700 hover:bg-ink-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              :aria-label="`Tải xuống ${row.category}`"
              @click="download(row)"
            >
              <Download :size="15" aria-hidden="true" />
              <span>Tải xuống</span>
            </button>
            <span v-else class="text-xs text-ink-500">Chưa có bản xem</span>
          </div>
        </div>
        <dl v-if="row.metadata?.length" class="ml-12 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
          <div v-for="[label, value] in row.metadata" :key="label" class="flex flex-wrap gap-x-1">
            <dt class="text-ink-500">{{ label }}:</dt>
            <dd class="break-words font-medium text-ink-800">{{ value }}</dd>
          </div>
        </dl>
      </li>
    </ul>

    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="preview"
          class="fixed inset-0 z-[100] flex items-center justify-center bg-ink-950/60 p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="staff-evidence-preview-title"
          @click.self="closePreview"
          @keydown.esc.stop.prevent="closePreview"
        >
          <div class="fh-modal-panel flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="flex items-center justify-between gap-3 border-b border-ink-200 bg-ink-25/60 px-4 py-3 sm:px-6 sm:py-4">
              <h3 id="staff-evidence-preview-title" class="truncate text-base font-semibold text-ink-900">{{ preview.row.category }}</h3>
              <button ref="previewCloseButtonRef" type="button" class="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] text-ink-600 hover:bg-ink-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" aria-label="Đóng bản xem trước" @click="closePreview">
                <X :size="18" aria-hidden="true" />
              </button>
            </header>
            <div class="relative flex min-h-[300px] flex-1 items-center justify-center overflow-auto overscroll-contain bg-ink-100 p-4 sm:min-h-[360px] sm:p-6">
              <FhSkeleton v-if="preview.loading" width="320px" height="420px" rounded="md" />
              <p v-else-if="preview.error" class="text-sm text-danger-700" role="alert">{{ preview.error }}</p>
              <template v-else-if="preview.url">
                <img v-if="previewKind === 'image'" :src="preview.url" alt="Bản xem trước tài liệu" referrerpolicy="no-referrer" class="max-h-[min(72dvh,680px)] max-w-full rounded-[var(--radius-md)] border border-ink-200 bg-white object-contain shadow-(--shadow-e2)" />
                <video v-else-if="previewKind === 'video'" :src="preview.url" controls referrerpolicy="no-referrer" class="max-h-[min(72dvh,680px)] max-w-full rounded-[var(--radius-md)] bg-black shadow-(--shadow-e2)"></video>
                <div v-else class="flex h-full w-full flex-col items-center gap-3">
                  <iframe :src="preview.url" :title="`Bản xem trước ${preview.row.category}`" sandbox="allow-downloads" referrerpolicy="no-referrer" class="h-[min(72dvh,680px)] w-full flex-1 rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e2)"></iframe>
                  <a :href="preview.url" :download="safeFileName(preview.row.fileName)" data-testid="staff-evidence-pdf-download" referrerpolicy="no-referrer" class="inline-flex min-h-10 items-center text-sm font-semibold text-brand-700 hover:underline">Tải tài liệu xuống</a>
                </div>
              </template>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>
