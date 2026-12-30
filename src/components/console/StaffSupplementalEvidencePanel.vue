<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Download, Eye, FileText, Image as ImageIcon, Loader2, RefreshCw, Upload, X } from 'lucide-vue-next';
import { FhSkeleton } from '../../components';
import { adminVerificationsApi, type SupplementalDocumentCategory, type StaffSupplementalDocumentDto, type VerificationDocument } from '../../api/admin-verifications.api';
import { getHttpStatus, type StaffKycRequestScope } from '../../api/client';
import { adminSkillVerificationsApi } from '../../api/admin-skill-verifications.api';
import type { ProfileReviewEvidence, ProfileReviewSkill } from '../../api/admin-office-visits.api';
import { SKILL_EVIDENCE_TYPE_LABEL } from '../../api/admin-skill-verifications.api';
import { evidenceRows as getSkillEvidenceRows } from './skill-evidence-rows';
import { userFacingError } from '../../utils/user-facing-error';
import { vnDateTimeString } from '../../utils/vn-time';
import { useAuthStore } from '../../stores/auth';
import { useRouter } from 'vue-router';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const PAGE_LIMIT = 10;
const ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

const CATEGORY_LABELS: Record<SupplementalDocumentCategory, string> = {
  identity_support: 'Hỗ trợ xác minh danh tính',
  certificate: 'Chứng chỉ',
  experience: 'Kinh nghiệm',
  meeting_record: 'Biên bản buổi gặp',
  other: 'Tài liệu khác',
};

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
  verificationStatus: string | null;
  canUpload: boolean;
  existingDocuments: ExistingEvidenceDocument[];
  skillEvidence?: ProfileReviewEvidence[];
  skills?: ProfileReviewSkill[];
}>();

interface EvidenceRow {
  key: string;
  access: 'original' | 'skill' | 'supplement';
  documentId: string;
  verificationId: string;
  source: string;
  category: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  createdAt?: string;
  uploader?: string;
  internalNote?: string;
  metadata?: [string, string][];
}

const auth = useAuthStore();
const router = useRouter();
const supplementRows = ref<StaffSupplementalDocumentDto[]>([]);
const supplementTotal = ref(0);
const supplementPage = ref(1);
const supplementTotalPages = ref(0);
const isLoaded = ref(false);
const dossierReady = ref(false);
const isLoading = ref(false);
const isLoadingMore = ref(false);
const listError = ref('');
const uploadFile = ref<File | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const category = ref<SupplementalDocumentCategory | ''>('');
const internalNote = ref('');
const requestId = ref('');
const uploadProgress = ref(0);
const isUploading = ref(false);
const uploadError = ref('');
const successMessage = ref('');
const documentError = ref('');
const sessionUnavailable = ref(false);
const previewOpen = ref(false);
const previewCloseButtonRef = ref<HTMLButtonElement | null>(null);
const previewTitle = ref('');
const previewMimeType = ref('');
const previewFileName = ref('');
const previewUrl = ref('');
const previewOwnedUrl = ref(false);
const previewLoading = ref(false);
const previewError = ref('');
let listRevision = 0;
let dossierRevision = 0;
let previewRevision = 0;
let uploadOperation = 0;
let activeUploadOperation = 0;
let scopeScheduleRevision = 0;
let skillEvidenceRevision = 0;
let previewAccess: EvidenceRow['access'] | null = null;
let previewTriggerElement: HTMLElement | null = null;
let isPanelMounted = false;
let listController: AbortController | null = null;
let previewController: AbortController | null = null;
let uploadController: AbortController | null = null;
const downloadControllers = new Set<AbortController>();
const skillDownloadControllers = new Set<AbortController>();
const tabVisible = ref(typeof document === 'undefined' || document.visibilityState !== 'hidden');
const temporaryDownloadUrls = new Set<string>();
const skillEvidenceSignature = computed(() => (props.skillEvidence ?? [])
  .map((evidence) => `${evidence.verificationId}\u0000${evidence.documentId}`)
  .sort()
  .join('\u0001'));

/** Keep path/control data out of the interface and mask long digit runs often used for identity numbers. */
const safeFileName = (value: string) => {
  const baseName = value.split(/[\\/]/).at(-1) ?? '';
  const clean = baseName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.replace(/\d{8,}/g, (digits) => `••••${digits.slice(-4)}`).slice(0, 180) || 'Tài liệu';
};

const fileError = computed(() => {
  const file = uploadFile.value;
  if (!file) return '';
  if (!ALLOWED_MIME_TYPES.includes(file.type)) return 'Chỉ nhận tệp PDF, JPG hoặc PNG.';
  if (file.size > MAX_FILE_BYTES) return 'Tệp không được vượt quá 10 MiB.';
  if (file.size === 0) return 'Tệp không có nội dung.';
  return '';
});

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

const supplementalListRows = computed<EvidenceRow[]>(() =>
  supplementRows.value.map((document) => ({
    key: `supplement-${document.id}`,
    access: 'supplement',
    documentId: document.id,
    verificationId: document.verificationId,
    source: 'SM bổ sung',
    category: CATEGORY_LABELS[document.category],
    fileName: document.fileName,
    fileSize: document.fileSize,
    mimeType: document.mimeType,
    createdAt: document.createdAt,
    uploader: document.uploaderDisplayName,
    internalNote: document.internalNote,
  })),
);

const evidenceRows = computed(() => sessionUnavailable.value ? [] : [...originalRows.value, ...skillRows.value, ...supplementalListRows.value]);
const originalEvidenceCount = computed(() => sessionUnavailable.value ? 0 : originalRows.value.length + skillRows.value.length);
const displayedTotal = computed(() => sessionUnavailable.value ? 0 : isLoaded.value ? originalEvidenceCount.value + supplementTotal.value : originalEvidenceCount.value);
const hasMore = computed(() => isLoaded.value && supplementPage.value < supplementTotalPages.value);
const uploadStatusEligible = computed(() => ['PENDING', 'VERIFIED'].includes(String(props.verificationStatus ?? '').toUpperCase()));
const hasStaffSession = computed(() =>
  auth.isAuthenticated && !!auth.user?.id && ['SERVICE_MANAGER', 'ADMIN'].includes(String(auth.userRole ?? '').toUpperCase()),
);
const canAppend = computed(() =>
  tabVisible.value && !sessionUnavailable.value && dossierReady.value && hasStaffSession.value && props.canUpload && uploadStatusEligible.value && !!props.verificationId,
);
const canSubmit = computed(() =>
  canAppend.value && !!uploadFile.value && !!category.value && !fileError.value &&
  internalNote.value.length <= 1000 && !isUploading.value,
);
const previewKind = computed(() => {
  if (previewMimeType.value === 'application/pdf') return 'pdf';
  if (previewMimeType.value === 'image/jpeg' || previewMimeType.value === 'image/png') return 'image';
  if (previewMimeType.value.startsWith('video/')) return 'video';
  return 'file';
});

interface CapturedDossierScope {
  verificationId: string | null;
  accessToken: string;
  userId: string;
  role: string;
  revision: number;
  skillEvidenceRevision: number;
}

const captureDossierScope = (): CapturedDossierScope | null => {
  const verificationId = props.verificationId;
  const accessToken = auth.token;
  const userId = auth.user?.id;
  const role = String(auth.userRole ?? '').toUpperCase();
  if (!tabVisible.value || !accessToken || !userId || !['SERVICE_MANAGER', 'ADMIN'].includes(role)) return null;
  return { verificationId, accessToken, userId, role, revision: dossierRevision, skillEvidenceRevision };
};

const matchesStaffSession = (scope: CapturedDossierScope) =>
  props.verificationId === scope.verificationId &&
  auth.token === scope.accessToken &&
  auth.user?.id === scope.userId &&
  String(auth.userRole ?? '').toUpperCase() === scope.role &&
  hasStaffSession.value;

const isCurrentDossierScope = (scope: CapturedDossierScope) =>
  tabVisible.value && matchesStaffSession(scope) && dossierRevision === scope.revision;

const isCurrentSkillEvidenceRow = (scope: CapturedDossierScope, row: EvidenceRow) =>
  row.access === 'skill' && scope.skillEvidenceRevision === skillEvidenceRevision &&
  (props.skillEvidence ?? []).some((evidence) =>
    evidence.verificationId === row.verificationId && evidence.documentId === row.documentId,
  );

const isCurrentKycEvidenceRow = (scope: CapturedDossierScope, row: EvidenceRow) => {
  if (!scope.verificationId || row.verificationId !== scope.verificationId) return false;
  if (row.access === 'supplement') {
    return dossierReady.value && supplementRows.value.some((document) =>
      document.id === row.documentId && document.verificationId === scope.verificationId,
    );
  }
  return row.access === 'original' && props.existingDocuments.some((document) => document.id === row.documentId);
};

const isCurrentEvidenceRow = (scope: CapturedDossierScope, row: EvidenceRow) =>
  isCurrentDossierScope(scope) && (row.access === 'skill'
    ? isCurrentSkillEvidenceRow(scope, row)
    : isCurrentKycEvidenceRow(scope, row));

const requestScope = (scope: CapturedDossierScope, controller: AbortController): StaffKycRequestScope => ({
  accessToken: scope.accessToken,
  signal: controller.signal,
});

const revokePreview = () => {
  previewRevision += 1;
  previewController?.abort();
  previewController = null;
  if (previewOwnedUrl.value && previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
  previewOwnedUrl.value = false;
  previewOpen.value = false;
  previewLoading.value = false;
  previewError.value = '';
  previewFileName.value = '';
  previewAccess = null;
  previewTriggerElement = null;
};

watch(skillEvidenceSignature, () => {
  skillEvidenceRevision += 1;
  if (previewAccess === 'skill') revokePreview();
  for (const controller of skillDownloadControllers) controller.abort();
}, { flush: 'sync' });

const revokeDownloadUrls = () => {
  for (const url of temporaryDownloadUrls) URL.revokeObjectURL(url);
  temporaryDownloadUrls.clear();
};

const cancelPendingRequests = () => {
  listController?.abort();
  listController = null;
  previewController?.abort();
  previewController = null;
  uploadController?.abort();
  uploadController = null;
  for (const controller of downloadControllers) controller.abort();
  downloadControllers.clear();
  skillDownloadControllers.clear();
};

const clearSupplementalState = (message = '', clearDraft = true) => {
  dossierRevision += 1;
  listRevision += 1;
  cancelPendingRequests();
  revokePreview();
  revokeDownloadUrls();
  isLoading.value = false;
  isLoadingMore.value = false;
  isUploading.value = false;
  activeUploadOperation = 0;
  uploadOperation += 1;
  supplementRows.value = [];
  supplementTotal.value = 0;
  supplementPage.value = 1;
  supplementTotalPages.value = 0;
  isLoaded.value = false;
  dossierReady.value = false;
  listError.value = message;
  documentError.value = '';
  successMessage.value = '';
  if (clearDraft) {
    uploadFile.value = null;
    if (fileInputRef.value) fileInputRef.value.value = '';
    category.value = '';
    internalNote.value = '';
    requestId.value = '';
    uploadProgress.value = 0;
    uploadError.value = '';
  }
};

const readListError = (reason: unknown) => {
  const status = getHttpStatus(reason);
  if (status === 401) return 'Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để xem tài liệu.';
  if (status === 404 || status === 405 || status === 501) {
    return 'Tài liệu bổ sung chưa khả dụng. Tài liệu đã nộp vẫn được giữ.';
  }
  if (status === 403) return 'Bạn không có quyền xem tài liệu bổ sung của hồ sơ này.';
  return userFacingError(reason, 'Chưa tải được tài liệu bổ sung. Vui lòng thử lại.');
};

const loadSupplementalPage = async (page = 1, append = false) => {
  const scope = captureDossierScope();
  if (!scope?.verificationId) return;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  const currentRevision = ++listRevision;
  if (page === 1 && !append) {
    isLoading.value = true;
  } else {
    isLoadingMore.value = true;
  }
  listError.value = '';
  documentError.value = '';
  try {
    const response = await adminVerificationsApi.listSupplementalDocuments(
      scope.verificationId,
      { page, limit: PAGE_LIMIT },
      requestScope(scope, controller),
    );
    if (currentRevision !== listRevision || !isCurrentDossierScope(scope)) return;
    if (response.meta.page !== page || response.meta.limit < 1 || response.data.some((item) => item.verificationId !== scope.verificationId)) {
      throw new Error('Backend returned an invalid supplemental document response.');
    }
    const received = append ? [...supplementRows.value, ...response.data] : response.data;
    supplementRows.value = [...new Map(received.map((item) => [item.id, item])).values()];
    supplementTotal.value = response.meta.total;
    supplementPage.value = response.meta.page;
    supplementTotalPages.value = response.meta.totalPages;
    isLoaded.value = true;
    dossierReady.value = true;
    sessionUnavailable.value = false;
  } catch (reason) {
    if (currentRevision !== listRevision || !isCurrentDossierScope(scope)) return;
    const status = getHttpStatus(reason);
    if (status === 401 || status === 403) {
      if (status === 401) sessionUnavailable.value = true;
      clearSupplementalState(readListError(reason));
      return;
    }
    listError.value = readListError(reason);
    if (status === 404 || status === 405 || status === 501) dossierReady.value = true;
  } finally {
    if (currentRevision === listRevision) {
      isLoading.value = false;
      isLoadingMore.value = false;
      if (listController === controller) listController = null;
    }
  }
};

const fileChanged = (event: Event) => {
  const input = event.target as HTMLInputElement;
  uploadFile.value = input.files?.[0] ?? null;
  uploadError.value = '';
  successMessage.value = '';
};

watch([uploadFile, category, internalNote], () => {
  requestId.value = uploadFile.value || category.value || internalNote.value ? crypto.randomUUID() : '';
  uploadError.value = '';
  successMessage.value = '';
});

watch(
  () => [props.verificationId, auth.token, auth.user?.id, auth.userRole] as const,
  ([verificationId]) => {
    const scheduledRevision = ++scopeScheduleRevision;
    clearSupplementalState();
    if (!verificationId) return;
    void nextTick().then(() => {
      if (
        scheduledRevision === scopeScheduleRevision && isPanelMounted && props.verificationId === verificationId &&
        hasStaffSession.value && tabVisible.value
      ) void loadSupplementalPage(1);
    });
  },
  { immediate: true, flush: 'sync' },
);

const onVisibilityChange = () => {
  const visible = document.visibilityState !== 'hidden';
  if (tabVisible.value === visible) return;
  tabVisible.value = visible;
  if (!visible) {
    clearSupplementalState('', false);
    return;
  }
  if (hasStaffSession.value && props.verificationId) void loadSupplementalPage(1);
};

onMounted(() => {
  isPanelMounted = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
});

const uploadFailureMessage = (reason: unknown) => {
  const status = getHttpStatus(reason);
  if (status === 401) return 'Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để bổ sung tài liệu.';
  if (status === 403) return 'Bạn không có quyền bổ sung tài liệu cho hồ sơ này.';
  if (status === 404 || status === 405 || status === 501) return 'Tải tài liệu bổ sung chưa khả dụng. Tài liệu đã nộp vẫn được giữ.';
  if (status === 409) return 'Hồ sơ đã thay đổi. Tải lại tài liệu rồi kiểm tra trước khi thử lại.';
  if (status === 413) return 'Tệp vượt quá giới hạn 10 MiB. Chọn tệp nhỏ hơn.';
  if (status === 503) return 'Chưa thể thêm tài liệu lúc này. Thử lại để kiểm tra cùng yêu cầu.';
  return userFacingError(reason, 'Chưa xác nhận được kết quả. Thử lại để kiểm tra cùng yêu cầu.');
};

const upload = async () => {
  const scope = captureDossierScope();
  if (!canSubmit.value || !scope?.verificationId || !uploadFile.value || !category.value) return;
  if (internalNote.value.length > 1000) {
    uploadError.value = 'Ghi chú nội bộ không được quá 1000 ký tự.';
    return;
  }
  if (!requestId.value) requestId.value = crypto.randomUUID();
  const file = uploadFile.value;
  const categoryValue = category.value;
  const note = internalNote.value.trim() || undefined;
  const stableRequestId = requestId.value;
  const operation = ++uploadOperation;
  const controller = new AbortController();
  uploadController?.abort();
  uploadController = controller;
  activeUploadOperation = operation;
  isUploading.value = true;
  uploadProgress.value = 0;
  uploadError.value = '';
  successMessage.value = '';
  try {
    const created = await adminVerificationsApi.uploadSupplementalDocument(scope.verificationId, {
      file,
      category: categoryValue,
      internalNote: note,
      requestId: stableRequestId,
      onProgress: (percent) => {
        if (isCurrentDossierScope(scope) && activeUploadOperation === operation) uploadProgress.value = Math.min(100, Math.max(0, percent));
      },
    }, requestScope(scope, controller));
    if (!isCurrentDossierScope(scope) || activeUploadOperation !== operation) {
      if (isPanelMounted && !sessionUnavailable.value && matchesStaffSession(scope) && tabVisible.value) void loadSupplementalPage(1);
      return;
    }
    supplementRows.value = [created, ...supplementRows.value.filter((item) => item.id !== created.id)];
    supplementTotal.value = Math.max(supplementTotal.value, supplementRows.value.length);
    supplementPage.value = 1;
    supplementTotalPages.value = Math.max(1, supplementTotalPages.value);
    isLoaded.value = true;
    uploadFile.value = null;
    category.value = '';
    internalNote.value = '';
    requestId.value = '';
    await nextTick();
    if (!isCurrentDossierScope(scope) || activeUploadOperation !== operation) {
      if (isPanelMounted && !sessionUnavailable.value && matchesStaffSession(scope) && tabVisible.value) void loadSupplementalPage(1);
      return;
    }
    if (fileInputRef.value) fileInputRef.value.value = '';
    successMessage.value = 'Đã thêm tài liệu vào hồ sơ.';
    void loadSupplementalPage(1);
  } catch (reason) {
    if (!isPanelMounted || !matchesStaffSession(scope)) return;
    const status = getHttpStatus(reason);
    if (status === 401 || status === 403) {
      if (!isCurrentDossierScope(scope)) return;
      if (status === 401) sessionUnavailable.value = true;
      clearSupplementalState(readListError(reason));
      return;
    }
    if (!isCurrentDossierScope(scope)) {
      if (tabVisible.value && !sessionUnavailable.value) {
        uploadError.value = uploadFailureMessage(reason);
        void loadSupplementalPage(1);
      }
      return;
    }
    uploadError.value = uploadFailureMessage(reason);
  } finally {
    if (activeUploadOperation === operation) {
      isUploading.value = false;
      activeUploadOperation = 0;
    }
    if (uploadController === controller) uploadController = null;
  }
};

const loadMore = () => {
  if (hasMore.value && !isLoadingMore.value) void loadSupplementalPage(supplementPage.value + 1, true);
};

const contentKindFor = (row: EvidenceRow) => {
  if (row.mimeType) return row.mimeType;
  if (row.category === 'Video xác minh khuôn mặt') return 'video/legacy';
  return '';
};

const validateSupplementalBlob = (blob: Blob, row: EvidenceRow) => {
  const expectedMimeType = String(row.mimeType ?? '').trim().toLowerCase();
  const actualMimeType = String(blob.type ?? '').trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.includes(expectedMimeType) || actualMimeType !== expectedMimeType) {
    throw new Error('Supplemental document MIME type did not match its metadata.');
  }
  if (blob.size < 1 || blob.size > MAX_FILE_BYTES) {
    throw new Error('Supplemental document content size is outside the allowed range.');
  }
};

const clearAfterAccessDenied = (scope: CapturedDossierScope, status: number) => {
  if (!isPanelMounted || !isCurrentDossierScope(scope) || (status !== 401 && status !== 403)) return false;
  if (status === 401) sessionUnavailable.value = true;
  clearSupplementalState(readListError({ response: { status } }));
  return true;
};

const openPreview = async (row: EvidenceRow, event: MouseEvent) => {
  const scope = captureDossierScope();
  if (!scope || !isCurrentEvidenceRow(scope, row)) return;
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  documentError.value = '';
  revokePreview();
  previewTriggerElement = trigger;
  previewAccess = row.access;
  const currentPreview = previewRevision;
  const controller = new AbortController();
  previewController = controller;
  previewOpen.value = true;
  previewTitle.value = row.category;
  previewMimeType.value = contentKindFor(row);
  previewFileName.value = row.fileName;
  previewLoading.value = true;
  void nextTick().then(() => {
    if (currentPreview === previewRevision && previewOpen.value) previewCloseButtonRef.value?.focus();
  });
  try {
    let url = '';
    let owned = false;
    if (row.access === 'supplement') {
      const blob = await adminVerificationsApi.getSupplementalDocumentContent(
        row.verificationId,
        row.documentId,
        requestScope(scope, controller),
      );
      if (!isCurrentEvidenceRow(scope, row) || currentPreview !== previewRevision || !previewOpen.value) return;
      validateSupplementalBlob(blob, row);
      url = URL.createObjectURL(blob);
      owned = true;
    } else if (row.access === 'skill') {
      url = (await adminSkillVerificationsApi.getDocumentAccess(
        row.verificationId,
        row.documentId,
        requestScope(scope, controller),
      )).signedUrl;
    } else {
      url = await adminVerificationsApi.getDocumentAccess(row.verificationId, row.documentId, requestScope(scope, controller));
    }
    if (!isCurrentEvidenceRow(scope, row) || currentPreview !== previewRevision || !previewOpen.value) {
      if (owned) URL.revokeObjectURL(url);
      return;
    }
    previewUrl.value = url;
    previewOwnedUrl.value = owned;
  } catch (reason) {
    if (!isCurrentEvidenceRow(scope, row) || currentPreview !== previewRevision) return;
    const status = getHttpStatus(reason);
    if ((status === 401 || row.access !== 'skill') && clearAfterAccessDenied(scope, status ?? 0)) return;
    previewError.value = 'Chưa mở được tài liệu. Vui lòng thử lại.';
  } finally {
    if (currentPreview === previewRevision) {
      previewLoading.value = false;
      if (previewController === controller) previewController = null;
    }
  }
};

const download = async (row: EvidenceRow) => {
  const scope = captureDossierScope();
  if (!scope || !isCurrentEvidenceRow(scope, row)) return;
  documentError.value = '';
  const controller = new AbortController();
  downloadControllers.add(controller);
  if (row.access === 'skill') skillDownloadControllers.add(controller);
  try {
    let url: string;
    let owned = false;
    if (row.access === 'supplement') {
      const blob = await adminVerificationsApi.getSupplementalDocumentContent(
        row.verificationId,
        row.documentId,
        requestScope(scope, controller),
      );
      if (!isCurrentDossierScope(scope)) return;
      validateSupplementalBlob(blob, row);
      url = URL.createObjectURL(blob);
      owned = true;
      temporaryDownloadUrls.add(url);
    } else if (row.access === 'skill') {
      url = (await adminSkillVerificationsApi.getDocumentAccess(
        row.verificationId,
        row.documentId,
        requestScope(scope, controller),
      )).signedUrl;
    } else {
      url = await adminVerificationsApi.getDocumentAccess(row.verificationId, row.documentId, requestScope(scope, controller));
    }
    if (!isCurrentEvidenceRow(scope, row)) {
      if (owned) {
        URL.revokeObjectURL(url);
        temporaryDownloadUrls.delete(url);
      }
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = safeFileName(row.fileName);
    anchor.rel = 'noopener noreferrer';
    anchor.referrerPolicy = 'no-referrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    if (owned) {
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
        temporaryDownloadUrls.delete(url);
      }, 0);
    }
  } catch (reason) {
    if (!isCurrentEvidenceRow(scope, row)) return;
    const status = getHttpStatus(reason);
    if ((status === 401 || row.access !== 'skill') && clearAfterAccessDenied(scope, status ?? 0)) return;
    documentError.value = 'Chưa tải được tài liệu. Vui lòng thử lại.';
  } finally {
    downloadControllers.delete(controller);
    skillDownloadControllers.delete(controller);
  }
};

const closePreview = () => {
  const trigger = previewTriggerElement;
  const scope = captureDossierScope();
  revokePreview();
  const closedPreviewRevision = previewRevision;
  if (trigger && scope) {
    void nextTick().then(() => {
      if (
        isPanelMounted && tabVisible.value && isCurrentDossierScope(scope) &&
        previewRevision === closedPreviewRevision && trigger.isConnected
      ) trigger.focus();
    });
  }
};

const formatFileSize = (size?: number) => {
  if (size == null || !Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} byte`;
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const divisor = unit === 'KB' ? 1024 : 1024 * 1024;
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(size / divisor)} ${unit}`;
};

onBeforeUnmount(() => {
  isPanelMounted = false;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  clearSupplementalState();
});
</script>

<template>
  <section class="space-y-4 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 sm:p-5" data-testid="staff-evidence-panel">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="space-y-1">
        <h3 class="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <FileText :size="17" class="text-brand-600" aria-hidden="true" />
          <span>Tài liệu hồ sơ</span>
          <span class="font-normal text-ink-500">({{ displayedTotal }})</span>
        </h3>
        <p class="text-xs leading-5 text-ink-600">Kỹ thuật viên có thể xem tài liệu. Ghi chú nội bộ chỉ dành cho nhân sự.</p>
      </div>
      <button
        v-if="verificationId"
        type="button"
        class="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-sm)] px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60"
        :disabled="isLoading || isLoadingMore"
        aria-label="Tải lại tài liệu hồ sơ"
        @click="loadSupplementalPage(1)"
      >
        <Loader2 v-if="isLoading" :size="16" class="animate-spin" aria-hidden="true" />
        <RefreshCw v-else :size="16" aria-hidden="true" />
        <!-- 30/12/2026: "Thử lại" only after a failed read; otherwise it is a plain reload. -->
        <span>{{ listError ? 'Thử lại' : 'Tải lại' }}</span>
      </button>
    </header>

    <div v-if="canAppend" class="space-y-3 rounded-[var(--radius-sm)] border border-ink-200 bg-ink-25/50 p-3 sm:p-4" data-testid="staff-evidence-upload">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="space-y-1.5 text-sm font-medium text-ink-800">
          <span>Nhóm tài liệu <span class="text-danger-700" aria-hidden="true">*</span></span>
          <select v-model="category" data-testid="staff-evidence-category" class="min-h-11 w-full rounded-[var(--radius-sm)] border border-ink-300 bg-white px-3 text-sm text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" required :disabled="isUploading">
            <option value="" disabled>Chọn nhóm tài liệu</option>
            <option v-for="(label, value) in CATEGORY_LABELS" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label class="space-y-1.5 text-sm font-medium text-ink-800">
          <span>Tệp tài liệu <span class="text-danger-700" aria-hidden="true">*</span></span>
          <input
            ref="fileInputRef"
            data-testid="staff-evidence-file"
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            class="min-h-11 w-full rounded-[var(--radius-sm)] border border-ink-300 bg-white px-2 py-2 text-sm text-ink-800 file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-1 file:font-semibold file:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            :disabled="isUploading"
            @change="fileChanged"
          />
        </label>
      </div>
      <p class="text-xs text-ink-600">PDF, JPG hoặc PNG · tối đa 10 MiB<span v-if="uploadFile"> · {{ safeFileName(uploadFile.name) }}</span></p>
      <p v-if="fileError" class="text-sm text-danger-700" role="alert">{{ fileError }}</p>
      <label class="block space-y-1.5 text-sm font-medium text-ink-800">
        <span>Ghi chú nội bộ <span class="font-normal text-ink-500">(tùy chọn)</span></span>
        <textarea
          v-model="internalNote"
          data-testid="staff-evidence-note"
          rows="3"
          maxlength="1000"
          placeholder="Chỉ nhân sự đọc được ghi chú này"
          class="w-full resize-y rounded-[var(--radius-sm)] border border-ink-300 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          :disabled="isUploading"
        />
        <span class="block text-right text-xs font-normal text-ink-500">{{ internalNote.length }}/1000</span>
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          data-testid="staff-evidence-upload-button"
          class="inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55"
          :disabled="!canSubmit"
          @click="upload"
        >
          <Loader2 v-if="isUploading" :size="16" class="animate-spin" aria-hidden="true" />
          <Upload v-else :size="16" aria-hidden="true" />
          <span>{{ isUploading ? `Đang tải lên… ${uploadProgress}%` : 'Thêm tài liệu' }}</span>
        </button>
        <span v-if="isUploading" class="text-sm text-ink-600" aria-live="polite">Đang tải lên… {{ uploadProgress }}%</span>
      </div>
      <p v-if="uploadError" class="text-sm text-danger-700" role="alert">{{ uploadError }}</p>
      <p v-if="successMessage" class="text-sm text-success-700" role="status">{{ successMessage }}</p>
    </div>
    <p v-else-if="verificationId" class="rounded-[var(--radius-sm)] bg-ink-25 px-3 py-2 text-sm text-ink-600">
      <template v-if="!verificationStatus">Chưa xác nhận được trạng thái hồ sơ xác minh. Tài liệu hiện có chỉ ở chế độ xem.</template>
      <template v-else-if="!uploadStatusEligible">Chỉ có thể bổ sung tài liệu khi hồ sơ đang chờ duyệt hoặc đã xác minh.</template>
      <template v-else>Chỉ xem, không thể bổ sung tài liệu ở hồ sơ này.</template>
    </p>
    <p v-else class="rounded-[var(--radius-sm)] bg-warning-50 px-3 py-2 text-sm text-warning-800" role="status">
      Chưa có hồ sơ xác minh danh tính để đính kèm tài liệu. Tài liệu gốc không bị thay đổi.
      <button type="button" class="ml-1 min-h-10 font-semibold text-brand-700 underline underline-offset-2" @click="router.push('/console/technicians')">Mở Duyệt danh tính</button>
    </p>

    <div v-if="isLoading && evidenceRows.length === 0" class="space-y-2" aria-label="Đang tải tài liệu">
      <FhSkeleton v-for="index in 2" :key="index" height="56px" rounded="md" />
    </div>
    <p v-else-if="listError" class="rounded-[var(--radius-sm)] bg-warning-50 px-3 py-2 text-sm text-warning-800" role="status">
      {{ listError }}
    </p>
    <p v-else-if="evidenceRows.length === 0" class="rounded-[var(--radius-sm)] border border-dashed border-ink-300 px-3 py-4 text-sm text-ink-600">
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
                <span v-if="row.createdAt">· {{ vnDateTimeString(row.createdAt) }}</span>
                <span v-if="row.uploader">· {{ row.uploader }}</span>
                <span v-if="formatFileSize(row.fileSize)">· {{ formatFileSize(row.fileSize) }}</span>
                <span v-if="row.mimeType">· {{ row.mimeType === 'application/pdf' ? 'PDF' : row.mimeType === 'image/jpeg' ? 'JPG' : row.mimeType === 'image/png' ? 'PNG' : row.mimeType }}</span>
              </div>
              <p v-if="row.access === 'supplement'" class="break-all text-xs text-ink-500">{{ safeFileName(row.fileName) }}</p>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="row.documentId"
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
              v-if="row.documentId"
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
        <p v-if="row.internalNote" class="ml-12 rounded-[var(--radius-sm)] bg-warning-50 px-3 py-2 text-xs text-warning-800">
          <span class="font-semibold">Ghi chú nội bộ:</span> {{ row.internalNote }}
        </p>
      </li>
    </ul>

    <button
      v-if="hasMore"
      type="button"
      class="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-sm)] px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60"
      :disabled="isLoadingMore"
      @click="loadMore"
    >
      <Loader2 v-if="isLoadingMore" :size="16" class="animate-spin" aria-hidden="true" />
      <span>{{ isLoadingMore ? 'Đang tải…' : `Xem thêm tài liệu bổ sung (${supplementRows.length}/${supplementTotal})` }}</span>
    </button>

    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="previewOpen"
          class="fixed inset-0 z-[100] flex items-center justify-center bg-ink-950/60 p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="staff-evidence-preview-title"
          @click.self="closePreview"
          @keydown.esc.stop.prevent="closePreview"
        >
          <div class="fh-modal-panel flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="flex items-center justify-between gap-3 border-b border-ink-200 bg-ink-25/60 px-4 py-3 sm:px-6 sm:py-4">
              <h3 id="staff-evidence-preview-title" class="truncate text-base font-semibold text-ink-900">{{ previewTitle }}</h3>
              <button ref="previewCloseButtonRef" type="button" class="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] text-ink-600 hover:bg-ink-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" aria-label="Đóng bản xem trước" @click="closePreview">
                <X :size="18" aria-hidden="true" />
              </button>
            </header>
            <div class="relative flex min-h-[300px] flex-1 items-center justify-center overflow-auto overscroll-contain bg-ink-100 p-4 sm:min-h-[360px] sm:p-6">
              <FhSkeleton v-if="previewLoading" width="320px" height="420px" rounded="md" />
              <p v-else-if="previewError" class="text-sm text-danger-700" role="alert">{{ previewError }}</p>
              <template v-else-if="previewUrl">
                <img v-if="previewKind === 'image'" :src="previewUrl" alt="Bản xem trước tài liệu" referrerpolicy="no-referrer" class="max-h-[min(72dvh,680px)] max-w-full rounded-[var(--radius-md)] border border-ink-200 bg-white object-contain shadow-(--shadow-e2)" />
                <video v-else-if="previewKind === 'video'" :src="previewUrl" controls referrerpolicy="no-referrer" class="max-h-[min(72dvh,680px)] max-w-full rounded-[var(--radius-md)] bg-black shadow-(--shadow-e2)"></video>
                <div v-else class="flex h-full w-full flex-col items-center gap-3">
                  <iframe :src="previewUrl" :title="`Bản xem trước ${previewTitle}`" sandbox="allow-downloads" referrerpolicy="no-referrer" class="h-[min(72dvh,680px)] w-full flex-1 rounded-[var(--radius-md)] border border-ink-200 bg-white shadow-(--shadow-e2)"></iframe>
                  <a :href="previewUrl" :download="safeFileName(previewFileName)" data-testid="staff-evidence-pdf-download" referrerpolicy="no-referrer" class="inline-flex min-h-10 items-center text-sm font-semibold text-brand-700 hover:underline">Tải tài liệu xuống</a>
                </div>
              </template>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>
