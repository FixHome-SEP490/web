import './setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { useAuthStore } from '../src/stores/auth';

const { listSupplementalDocuments, uploadSupplementalDocument, getSupplementalDocumentContent, getDocumentAccess, getSkillDocumentAccess } = vi.hoisted(() => ({
  listSupplementalDocuments: vi.fn(),
  uploadSupplementalDocument: vi.fn(),
  getSupplementalDocumentContent: vi.fn(),
  getDocumentAccess: vi.fn(),
  getSkillDocumentAccess: vi.fn(),
}));

vi.mock('../src/api/admin-verifications.api', () => ({
  adminVerificationsApi: { listSupplementalDocuments, uploadSupplementalDocument, getSupplementalDocumentContent, getDocumentAccess },
}));
vi.mock('../src/api/admin-skill-verifications.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/admin-skill-verifications.api')>();
  return { ...actual, adminSkillVerificationsApi: { ...actual.adminSkillVerificationsApi, getDocumentAccess: getSkillDocumentAccess } };
});

import StaffSupplementalEvidencePanel from '../src/components/console/StaffSupplementalEvidencePanel.vue';

const supplemental = {
  id: 'supplement-1',
  verificationId: 'verification-1',
  source: 'SM_SUPPLEMENT' as const,
  category: 'certificate' as const,
  fileName: 'chung-chi.pdf',
  fileSize: 1234,
  mimeType: 'application/pdf' as const,
  createdAt: '2026-12-11T03:00:00.000Z',
  uploaderDisplayName: 'Quản lý dịch vụ',
  internalNote: 'Đối chiếu với buổi gặp.',
};

const props = {
  verificationId: 'verification-1',
  verificationStatus: 'PENDING' as const,
  canUpload: true,
  existingDocuments: [
    { id: 'identity-front', documentType: 'citizen_id_front', fileName: 'cccd.pdf', fileSize: 100, mimeType: 'application/pdf' },
    { id: 'certificate-old', documentType: 'certificate', fileName: 'certificate.pdf', fileSize: 200, mimeType: 'application/pdf' },
  ],
  skillEvidence: [{
    verificationId: 'verification-1', documentId: 'skill-paper', fileName: 'skill.pdf', mimeType: 'application/pdf', skillIds: ['skill-1'],
    evidenceType: 'vocational_diploma', evidenceGroup: null, issuer: 'Trường nghề', referenceNumber: 'A-1', issuedAt: null, expiresAt: null, claimedYears: null,
  }],
  skills: [{ id: 'skill-1', serviceName: 'Sửa chữa điện lạnh', categoryId: 'category-1', categoryName: 'Điện lạnh', declaredLevel: 'INTERMEDIATE', level: 'INTERMEDIATE', verificationStatus: 'pending' }],
};

const mountedPanels: Array<{ exists: () => boolean; unmount: () => void }> = [];

function setRole(role: 'service_manager' | 'admin' = 'service_manager') {
  setActivePinia(createPinia());
  useAuthStore().setAuth('token', { id: `${role}-1`, fullName: role, email: `${role}@example.test`, role, status: 'ACTIVE' } as never);
}

function mountPanel(overrides: Record<string, unknown> = {}) {
  const wrapper = mount(StaffSupplementalEvidencePanel, { props: { ...props, ...overrides }, global: { stubs: { teleport: true } } });
  mountedPanels.push(wrapper);
  return wrapper;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('staff supplemental evidence panel', () => {
  afterEach(() => {
    for (const wrapper of mountedPanels.splice(0)) {
      if (wrapper.exists()) wrapper.unmount();
    }
  });

  beforeEach(() => {
    setRole();
    vi.clearAllMocks();
    listSupplementalDocuments.mockResolvedValue({ data: [supplemental], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    uploadSupplementalDocument.mockResolvedValue(supplemental);
    getDocumentAccess.mockResolvedValue('https://files.example.test/original.pdf');
    getSkillDocumentAccess.mockResolvedValue({ signedUrl: 'https://files.example.test/skill.pdf' });
  });

  it('renders original, certificate, skill evidence, and supplements in one source-labeled list', async () => {
    const wrapper = mountPanel();
    await flushPromises();

    const rows = wrapper.findAll('[data-testid="staff-evidence-row"]');
    expect(rows).toHaveLength(4);
    expect(wrapper.text()).toContain('Kỹ thuật viên đã nộp');
    expect(wrapper.text()).toContain('Chứng chỉ đã nộp');
    expect(wrapper.text()).toContain('SM bổ sung');
    expect(wrapper.text()).toContain('Đối chiếu với buổi gặp.');
    expect(wrapper.text()).toContain('Kỹ thuật viên có thể xem tài liệu');
  });

  it('keeps Admin read-only while allowing the Service Manager to append to verified records', async () => {
    setRole('admin');
    const admin = mountPanel({ verificationStatus: 'VERIFIED', canUpload: false });
    await flushPromises();
    expect(admin.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);

    admin.unmount();
    setRole();
    const manager = mountPanel({ verificationStatus: 'VERIFIED' });
    await flushPromises();
    expect(manager.find('[data-testid="staff-evidence-upload"]').exists()).toBe(true);
  });

  it('does not read supplemental documents when the current account is not staff', async () => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('customer-token', { id: 'customer-1', fullName: 'Customer', email: 'c@example.test', role: 'customer', status: 'ACTIVE' } as never);
    const wrapper = mountPanel();
    await flushPromises();

    expect(listSupplementalDocuments).not.toHaveBeenCalled();
    expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(3);
    expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
  });

  it('views and downloads skill evidence without an identity verification ID', async () => {
    const skillEvidence = [{
      ...props.skillEvidence[0],
      verificationId: 'skill-verification-only',
      documentId: 'skill-paper-without-identity',
    }];
    const wrapper = mountPanel({ verificationId: null, existingDocuments: [], skillEvidence });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await flushPromises();

    expect(listSupplementalDocuments).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);
    await wrapper.get('[data-testid="staff-evidence-view-skill-paper-without-identity"]').trigger('click');
    await flushPromises();
    expect(getSkillDocumentAccess).toHaveBeenLastCalledWith(
      'skill-verification-only',
      'skill-paper-without-identity',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );

    await wrapper.get('[aria-label="Đóng bản xem trước"]').trigger('click');
    const skillRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
      .find((row) => row.find('[data-testid="staff-evidence-view-skill-paper-without-identity"]').exists())!;
    await skillRow.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
    await flushPromises();

    expect(getSkillDocumentAccess).toHaveBeenLastCalledWith(
      'skill-verification-only',
      'skill-paper-without-identity',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    expect(anchorClick).toHaveBeenCalledTimes(1);
    expect(listSupplementalDocuments).not.toHaveBeenCalled();
  });

  it('does not request skill evidence without an authorized staff session', async () => {
    setActivePinia(createPinia());
    const wrapper = mountPanel({ verificationId: null, existingDocuments: [], skillEvidence: props.skillEvidence });
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-view-skill-paper"]').trigger('click');

    expect(getSkillDocumentAccess).not.toHaveBeenCalled();
    expect(listSupplementalDocuments).not.toHaveBeenCalled();
    expect(wrapper.find('iframe').exists()).toBe(false);
  });

  it('does not show a denied skill document or invalidate the staff session', async () => {
    getSkillDocumentAccess.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    const wrapper = mountPanel({ verificationId: null, existingDocuments: [], skillEvidence: props.skillEvidence });
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-view-skill-paper"]').trigger('click');
    await flushPromises();

    expect(getSkillDocumentAccess).toHaveBeenCalledWith(
      'verification-1',
      'skill-paper',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(useAuthStore().token).toBe('token');
    expect(listSupplementalDocuments).not.toHaveBeenCalled();
  });

  it('clears stale dossier state when a skill preview returns 401', async () => {
    const createObjectURL = vi.fn(() => 'blob:skill-preview-401-download');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const realSetTimeout = window.setTimeout.bind(window);
    const timeoutSpy = vi.spyOn(window, 'setTimeout').mockImplementation((handler, delay, ...args) =>
      delay === 0 ? 1 : realSetTimeout(handler, delay, ...args),
    );
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    const pendingUpload = deferred<typeof supplemental>();
    const pendingList = deferred<{ data: typeof supplemental[]; meta: { page: number; limit: number; total: number; totalPages: number } }>();
    uploadSupplementalDocument.mockReturnValueOnce(pendingUpload.promise);
    const wrapper = mountPanel();
    try {
      await flushPromises();
      const supplementalRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
        .find((row) => row.find('[data-testid="staff-evidence-view-supplement-1"]').exists())!;
      await supplementalRow.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
      await flushPromises();
      expect(createObjectURL).toHaveBeenCalledTimes(1);

      await wrapper.get('[data-testid="staff-evidence-note"]').setValue('Synthetic private draft');
      const input = wrapper.get('[data-testid="staff-evidence-file"]');
      Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'draft.pdf', { type: 'application/pdf' })] });
      await input.trigger('change');
      await wrapper.get('[data-testid="staff-evidence-category"]').setValue('certificate');
      await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
      const uploadScope = uploadSupplementalDocument.mock.calls[0]?.[2] as { signal: AbortSignal };

      listSupplementalDocuments.mockReturnValueOnce(pendingList.promise);
      await wrapper.get('[aria-label="Tải lại tài liệu hồ sơ"]').trigger('click');
      const listScope = listSupplementalDocuments.mock.calls[1]?.[2] as { signal: AbortSignal };

      const pendingSkillDownload = deferred<{ signedUrl: string }>();
      getSkillDocumentAccess.mockReturnValueOnce(pendingSkillDownload.promise)
        .mockRejectedValueOnce(Object.assign(new Error('unauthorized'), { response: { status: 401 } }));
      const skillRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
        .find((row) => row.find('[data-testid="staff-evidence-view-skill-paper"]').exists())!;
      await skillRow.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
      const downloadScope = getSkillDocumentAccess.mock.calls[0]?.[2] as { signal: AbortSignal };
      await wrapper.get('[data-testid="staff-evidence-view-skill-paper"]').trigger('click');
      const previewScope = getSkillDocumentAccess.mock.calls[1]?.[2] as { signal: AbortSignal };
      await flushPromises();

      expect(wrapper.text()).toContain('Phiên đăng nhập không còn hiệu lực');
      expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('Synthetic private draft');
      expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
      expect(wrapper.text()).not.toContain('Trường nghề');
      expect(wrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);
      expect(uploadScope.signal.aborted).toBe(true);
      expect(listScope.signal.aborted).toBe(true);
      expect(downloadScope.signal.aborted).toBe(true);
      expect(previewScope.signal.aborted).toBe(true);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:skill-preview-401-download');
      expect(useAuthStore().token).toBe('token');

      pendingUpload.resolve(supplemental);
      pendingList.resolve({ data: [supplemental], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
      pendingSkillDownload.reject(Object.assign(new Error('unauthorized'), { response: { status: 401 } }));
      await flushPromises();
      expect(listSupplementalDocuments).toHaveBeenCalledTimes(2);
      expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('Đã thêm tài liệu vào hồ sơ.');

      await wrapper.get('[aria-label="Tải lại tài liệu hồ sơ"]').trigger('click');
      await flushPromises();
      expect(listSupplementalDocuments).toHaveBeenCalledTimes(3);
      expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(4);
      expect(wrapper.text()).toContain('Đối chiếu với buổi gặp.');
    } finally {
      if (uploadSupplementalDocument.mock.calls.length && uploadSupplementalDocument.mock.results[0]?.type === 'return') {
        pendingUpload.resolve(supplemental);
      }
      if (listSupplementalDocuments.mock.calls.length > 1) {
        pendingList.resolve({ data: [supplemental], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
      }
      await flushPromises();
      timeoutSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('clears an owned preview and private draft when skill download returns 401', async () => {
    const createObjectURL = vi.fn(() => 'blob:skill-download-401-preview');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    const wrapper = mountPanel();
    try {
      await flushPromises();
      await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('iframe').exists()).toBe(true);

      await wrapper.get('[data-testid="staff-evidence-note"]').setValue('Synthetic download draft');
      const input = wrapper.get('[data-testid="staff-evidence-file"]');
      Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'draft.pdf', { type: 'application/pdf' })] });
      await input.trigger('change');
      await wrapper.get('[data-testid="staff-evidence-category"]').setValue('experience');

      getSkillDocumentAccess.mockRejectedValueOnce(Object.assign(new Error('unauthorized'), { response: { status: 401 } }));
      const skillRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
        .find((row) => row.find('[data-testid="staff-evidence-view-skill-paper"]').exists())!;
      await skillRow.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
      const downloadScope = getSkillDocumentAccess.mock.calls[0]?.[2] as { signal: AbortSignal };
      await flushPromises();

      expect(wrapper.text()).toContain('Phiên đăng nhập không còn hiệu lực');
      expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('Synthetic download draft');
      expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
      expect(wrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(downloadScope.signal.aborted).toBe(true);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:skill-download-401-preview');
      expect(useAuthStore().token).toBe('token');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps valid KYC rows and notes when a skill document returns 403', async () => {
    getSkillDocumentAccess.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    const wrapper = mountPanel();
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-view-skill-paper"]').trigger('click');
    await flushPromises();

    expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(4);
    expect(wrapper.text()).toContain('Đối chiếu với buổi gặp.');
    expect(wrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Chưa mở được tài liệu');
    expect(useAuthStore().token).toBe('token');
    expect(listSupplementalDocuments).toHaveBeenCalledTimes(1);
  });

  it('ignores a late skill download 401 after credentials and evidence change', async () => {
    const pendingDownload = deferred<{ signedUrl: string }>();
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    getSkillDocumentAccess.mockReturnValueOnce(pendingDownload.promise);
    const wrapper = mountPanel({ verificationId: null, existingDocuments: [], skillEvidence: props.skillEvidence });
    await flushPromises();

    const row = wrapper.findAll('[data-testid="staff-evidence-row"]')
      .find((item) => item.find('[data-testid="staff-evidence-view-skill-paper"]').exists())!;
    await row.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
    const requestScope = getSkillDocumentAccess.mock.calls[0]?.[2] as { signal: AbortSignal };

    useAuthStore().setAuth('replacement-token', {
      id: 'service_manager-2', fullName: 'Service manager', email: 'sm2@example.test', role: 'service_manager', status: 'ACTIVE',
    } as never);
    await wrapper.setProps({ skillEvidence: [{ ...props.skillEvidence[0], verificationId: 'new-skill-verification', documentId: 'new-skill-paper', issuer: 'New issuer' }] });
    expect(requestScope.signal.aborted).toBe(true);

    pendingDownload.reject(Object.assign(new Error('unauthorized'), { response: { status: 401 } }));
    await flushPromises();

    expect(wrapper.find('[data-testid="staff-evidence-view-new-skill-paper"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('New issuer');
    expect(wrapper.text()).not.toContain('Phiên đăng nhập không còn hiệu lực');
    expect(anchorClick).not.toHaveBeenCalled();
    expect(uploadSupplementalDocument).not.toHaveBeenCalled();
    expect(useAuthStore().token).toBe('replacement-token');
    vi.restoreAllMocks();
  });

  it('moves keyboard focus into the preview and returns it to the trigger on Escape', async () => {
    getSkillDocumentAccess.mockResolvedValueOnce({ signedUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    const wrapper = mountPanel({
      existingDocuments: [],
      skillEvidence: [{ ...props.skillEvidence[0], mimeType: 'image/png' }],
    });
    document.body.appendChild(wrapper.element);
    await flushPromises();
    const trigger = wrapper.get('[data-testid="staff-evidence-view-skill-paper"]');
    await trigger.trigger('click');
    await flushPromises();

    const closeButton = wrapper.get('[aria-label="Đóng bản xem trước"]');
    expect(document.activeElement).toBe(closeButton.element);
    await closeButton.trigger('keydown', { key: 'Escape' });
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
  });

  it('does not restore preview focus after the staff scope changes during close', async () => {
    getSkillDocumentAccess.mockResolvedValueOnce({ signedUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [{ ...props.skillEvidence[0], mimeType: 'image/png' }] });
    document.body.appendChild(wrapper.element);
    await flushPromises();
    const trigger = wrapper.get('[data-testid="staff-evidence-view-skill-paper"]');
    await trigger.trigger('click');
    await flushPromises();
    const closeButton = wrapper.get('[aria-label="Đóng bản xem trước"]');

    const closing = closeButton.trigger('click');
    useAuthStore().setAuth('replacement-token', {
      id: 'service_manager-1', fullName: 'Service manager', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE',
    } as never);
    await closing;
    await flushPromises();

    expect(trigger.element.isConnected).toBe(true);
    expect(document.activeElement).not.toBe(trigger.element);
  });

  it('ignores stale skill preview and download responses after evidence changes', async () => {
    const pendingPreview = deferred<{ signedUrl: string }>();
    const pendingDownload = deferred<{ signedUrl: string }>();
    getSkillDocumentAccess.mockReturnValueOnce(pendingPreview.promise).mockReturnValueOnce(pendingDownload.promise);
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: props.skillEvidence });
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-view-skill-paper"]').trigger('click');
    const previewScope = getSkillDocumentAccess.mock.calls[0]?.[2] as { signal: AbortSignal };
    await wrapper.setProps({ skillEvidence: [{ ...props.skillEvidence[0], verificationId: 'replacement-skill-verification', documentId: 'replacement-skill-paper' }] });
    expect(previewScope.signal.aborted).toBe(true);
    pendingPreview.resolve({ signedUrl: 'https://files.example.test/stale-preview.pdf' });
    await flushPromises();
    expect(wrapper.find('iframe').exists()).toBe(false);

    const replacementRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
      .find((row) => row.find('[data-testid="staff-evidence-view-replacement-skill-paper"]').exists())!;
    await replacementRow.findAll('button').find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!.trigger('click');
    const downloadScope = getSkillDocumentAccess.mock.calls[1]?.[2] as { signal: AbortSignal };
    await wrapper.setProps({ skillEvidence: [{ ...props.skillEvidence[0], verificationId: 'later-skill-verification', documentId: 'later-skill-paper' }] });
    expect(downloadScope.signal.aborted).toBe(true);
    pendingDownload.resolve({ signedUrl: 'https://files.example.test/stale-download.pdf' });
    await flushPromises();

    expect(anchorClick).not.toHaveBeenCalled();
  });

  it('rejects unsupported files and notes over 1000 characters before upload', async () => {
    const wrapper = mountPanel();
    await flushPromises();
    const input = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['video'], 'clip.mp4', { type: 'video/mp4' })] });
    await input.trigger('change');
    expect(wrapper.get('[data-testid="staff-evidence-note"]').attributes('maxlength')).toBe('1000');
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Chỉ nhận tệp PDF, JPG hoặc PNG');
    expect(uploadSupplementalDocument).not.toHaveBeenCalled();
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'proof.pdf', { type: 'application/pdf' })] });
    await input.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-note"]').setValue('x'.repeat(1001));
    expect(wrapper.get('[data-testid="staff-evidence-upload-button"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('1001/1000');
  });

  it('retries an ambiguous upload with the same request ID and refreshes the current list', async () => {
    const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
    uploadSupplementalDocument.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(supplemental);
    const wrapper = mountPanel();
    await flushPromises();
    const input = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'proof.pdf', { type: 'application/pdf' })] });
    await input.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-category"]').setValue('certificate');
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
    await flushPromises();

    const first = uploadSupplementalDocument.mock.calls[0]?.[1] as { requestId: string };
    const second = uploadSupplementalDocument.mock.calls[1]?.[1] as { requestId: string };
    expect(first.requestId).toBe('11111111-1111-4111-8111-111111111111');
    expect(second.requestId).toBe(first.requestId);
    expect(listSupplementalDocuments).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Đã thêm tài liệu vào hồ sơ.');
    uuid.mockRestore();
  });

  it('keeps the original list when the supplemental endpoint is unavailable', async () => {
    listSupplementalDocuments.mockRejectedValueOnce(Object.assign(new Error('not found'), { response: { status: 404 } }));
    const wrapper = mountPanel();
    await flushPromises();

    expect(wrapper.text()).toContain('Tài liệu bổ sung chưa khả dụng');
    expect(wrapper.text()).toContain('CCCD mặt trước');
    expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(3);
  });

  it('uses authenticated Blob content for supplements and revokes the preview URL on close', async () => {
    const createObjectURL = vi.fn(() => 'blob:staff-evidence');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [] });
    await flushPromises();
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();

    expect(getSupplementalDocumentContent).toHaveBeenCalledWith('verification-1', 'supplement-1', expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }));
    expect(wrapper.get('iframe').attributes('sandbox')).toBe('allow-downloads');
    expect(wrapper.get('iframe').attributes('referrerpolicy')).toBe('no-referrer');
    await wrapper.get('[aria-label="Đóng bản xem trước"]').trigger('click');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:staff-evidence');
    vi.unstubAllGlobals();
  });

  it('keeps a successful upload active when a preview opens and closes during the request', async () => {
    const pendingUpload = deferred<typeof supplemental>();
    uploadSupplementalDocument.mockReturnValueOnce(pendingUpload.promise);
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [] });
    await flushPromises();

    const input = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'proof.pdf', { type: 'application/pdf' })] });
    await input.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-category"]').setValue('certificate');
    await wrapper.get('[data-testid="staff-evidence-note"]').setValue('Synthetic review note');
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');

    getSupplementalDocumentContent.mockResolvedValueOnce(new Blob(['pdf'], { type: 'application/pdf' }));
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();
    await wrapper.get('[aria-label="Đóng bản xem trước"]').trigger('click');

    pendingUpload.resolve(supplemental);
    await flushPromises();

    expect(wrapper.text()).toContain('Đã thêm tài liệu vào hồ sơ.');
    expect(wrapper.find('[data-testid="staff-evidence-row"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="staff-evidence-upload-button"]').text()).toBe('Thêm tài liệu');
    const nextInput = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(nextInput.element, 'files', { configurable: true, value: [new File(['next'], 'next.pdf', { type: 'application/pdf' })] });
    await nextInput.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-category"]').setValue('experience');
    expect(wrapper.get('[data-testid="staff-evidence-upload-button"]').attributes('disabled')).toBeUndefined();
    expect(uploadSupplementalDocument).toHaveBeenCalledTimes(1);
  });

  it('aborts hidden-tab uploads, then refreshes and permits an idempotent retry when visible', async () => {
    const pendingUpload = deferred<typeof supplemental>();
    uploadSupplementalDocument.mockReturnValueOnce(pendingUpload.promise);
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [] });
    try {
      await flushPromises();

    const input = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'proof.pdf', { type: 'application/pdf' })] });
    await input.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-category"]').setValue('certificate');
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
    const firstScope = uploadSupplementalDocument.mock.calls[0]?.[2] as { signal: AbortSignal };
    const firstRequestId = (uploadSupplementalDocument.mock.calls[0]?.[1] as { requestId: string }).requestId;

    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(firstScope.signal.aborted).toBe(true);
    expect(wrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    const retryButton = wrapper.get('[data-testid="staff-evidence-upload-button"]');
    expect(retryButton.attributes('disabled')).toBeUndefined();
    await retryButton.trigger('click');
    await flushPromises();

    expect(uploadSupplementalDocument).toHaveBeenCalledTimes(2);
    expect((uploadSupplementalDocument.mock.calls[1]?.[1] as { requestId: string }).requestId).toBe(firstRequestId);
    expect(listSupplementalDocuments).toHaveBeenCalledTimes(3);

    } finally {
      pendingUpload.resolve(supplemental);
      await flushPromises();
      wrapper.unmount();
      if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
      else Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('clears supplemental notes and preview bytes when a current list request is denied', async () => {
    const createObjectURL = vi.fn(() => 'blob:staff-evidence-denied');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    const wrapper = mountPanel();
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-note"]').setValue('Synthetic private note');
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();
    listSupplementalDocuments.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    await wrapper.get('[aria-label="Tải lại tài liệu hồ sơ"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('không có quyền xem tài liệu bổ sung');
    expect(wrapper.text()).not.toContain('Synthetic private note');
    expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:staff-evidence-denied');
    expect(wrapper.text()).toContain('CCCD mặt trước');
    vi.unstubAllGlobals();
  });

  it('clears the dossier and revokes an open preview when content access is denied', async () => {
    const createObjectURL = vi.fn(() => 'blob:staff-content-denied');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const wrapper = mountPanel();
    await flushPromises();
    getSupplementalDocumentContent.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('không có quyền xem tài liệu bổ sung');
    expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
    expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(3);
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('hides dossier details and clears private state when upload returns 401', async () => {
    const createObjectURL = vi.fn(() => 'blob:staff-upload-denied');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    uploadSupplementalDocument.mockRejectedValueOnce(Object.assign(new Error('unauthorized'), { response: { status: 401 } }));
    const wrapper = mountPanel();
    await flushPromises();

    await wrapper.get('[data-testid="staff-evidence-note"]').setValue('Synthetic upload-only note');
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();
    const input = wrapper.get('[data-testid="staff-evidence-file"]');
    Object.defineProperty(input.element, 'files', { configurable: true, value: [new File(['pdf'], 'proof.pdf', { type: 'application/pdf' })] });
    await input.trigger('change');
    await wrapper.get('[data-testid="staff-evidence-category"]').setValue('certificate');
    await wrapper.get('[data-testid="staff-evidence-upload-button"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Phiên đăng nhập không còn hiệu lực');
    expect(wrapper.text()).not.toContain('Synthetic upload-only note');
    expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
    expect(wrapper.findAll('[data-testid="staff-evidence-row"]')).toHaveLength(0);
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:staff-upload-denied');
    vi.unstubAllGlobals();
  });

  it('aborts and ignores old-session data when the token changes on the same dossier', async () => {
    const pendingList = deferred<{ data: typeof supplemental[]; meta: { page: number; limit: number; total: number; totalPages: number } }>();
    listSupplementalDocuments.mockReturnValueOnce(pendingList.promise)
      .mockResolvedValueOnce({ data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    const wrapper = mountPanel();
    await Promise.resolve();
    const firstScope = listSupplementalDocuments.mock.calls[0]?.[2] as { signal: AbortSignal };

    useAuthStore().setAuth('replacement-token', {
      id: 'service_manager-1', fullName: 'Service manager', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE',
    } as never);
    await flushPromises();
    expect(firstScope.signal.aborted).toBe(true);
    pendingList.resolve({ data: [supplemental], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    await flushPromises();

    expect(wrapper.text()).not.toContain('Đối chiếu với buổi gặp.');
    expect(listSupplementalDocuments).toHaveBeenCalledTimes(2);
  });

  it('does not create a Blob URL when supplemental bytes have no matching MIME type', async () => {
    const createObjectURL = vi.fn(() => 'blob:invalid-evidence');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: '' }));
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [] });
    await flushPromises();
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Chưa mở được tài liệu');
    vi.unstubAllGlobals();
  });

  it('uses an accessible PDF download fallback without opening another tab', async () => {
    const createObjectURL = vi.fn(() => 'blob:staff-evidence-download');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
    getSupplementalDocumentContent.mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }));
    const wrapper = mountPanel({ existingDocuments: [], skillEvidence: [] });
    await flushPromises();
    await wrapper.get('[data-testid="staff-evidence-view-supplement-1"]').trigger('click');
    await flushPromises();

    const fallback = wrapper.get('a[data-testid="staff-evidence-pdf-download"]');
    expect(fallback.attributes('download')).toBe('chung-chi.pdf');
    expect(fallback.attributes('target')).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
