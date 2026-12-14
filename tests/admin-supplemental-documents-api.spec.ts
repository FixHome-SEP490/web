import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, post, staffKycRequestConfig } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  staffKycRequestConfig: vi.fn((scope: { accessToken: string; signal: AbortSignal }, config: Record<string, unknown> = {}) => ({
    ...config,
    headers: { ...(config.headers as Record<string, string> | undefined), Authorization: `Bearer ${scope.accessToken}` },
    signal: scope.signal,
    staffKycScoped: true,
  })),
}));
vi.mock('../src/api/client', () => ({ default: { get, post }, staffKycRequestConfig }));

import { adminVerificationsApi } from '../src/api/admin-verifications.api';

const documentRow = {
  id: 'supplement-1',
  verificationId: 'verification-1',
  source: 'SM_SUPPLEMENT',
  category: 'certificate',
  fileName: 'chung-chi.pdf',
  fileSize: 1234,
  mimeType: 'application/pdf',
  createdAt: '2026-12-11T03:00:00.000Z',
  uploaderDisplayName: 'Quản lý dịch vụ',
  internalNote: 'Đối chiếu với buổi gặp.',
};

describe('staff supplemental document API', () => {
  const scope = { accessToken: 'staff-token', signal: new AbortController().signal };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads a paginated, explicitly sourced staff list', async () => {
    get.mockResolvedValueOnce({ data: { data: [documentRow], meta: { page: 2, limit: 10, total: 11, totalPages: 2 } } });

    await expect(adminVerificationsApi.listSupplementalDocuments('verification-1', { page: 2, limit: 10 }, scope)).resolves.toEqual({
      data: [documentRow],
      meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
    });
    expect(get).toHaveBeenCalledWith('/admin/technician-verifications/verification-1/supplemental-documents', {
      params: { page: 2, limit: 10 },
      headers: { Authorization: 'Bearer staff-token' },
      signal: scope.signal,
      staffKycScoped: true,
    });
  });

  it('fails closed when an older or malformed response lacks the explicit source', async () => {
    const legacyRow: Record<string, unknown> = { ...documentRow };
    delete legacyRow.source;
    get.mockResolvedValueOnce({ data: { data: [legacyRow], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } } });

    await expect(adminVerificationsApi.listSupplementalDocuments('verification-1', { page: 1, limit: 10 }, scope))
      .rejects.toThrow(/supplemental document/i);
  });

  it('keeps the request ID and fields in the multipart upload contract', async () => {
    const file = new File(['pdf-bytes'], 'proof.pdf', { type: 'application/pdf' });
    const onProgress = vi.fn();
    post.mockResolvedValueOnce({ data: { data: documentRow } });

    await adminVerificationsApi.uploadSupplementalDocument('verification-1', {
      file,
      category: 'certificate',
      internalNote: 'Đối chiếu với buổi gặp.',
      requestId: '11111111-1111-4111-8111-111111111111',
      onProgress,
    }, scope);

    const [path, body, config] = post.mock.calls[0] as [string, FormData, { headers: Record<string, string>; signal: AbortSignal; onUploadProgress: (event: { loaded: number; total?: number }) => void }];
    expect(path).toBe('/admin/technician-verifications/verification-1/supplemental-documents');
    expect(body.get('file')).toBe(file);
    expect(body.get('category')).toBe('certificate');
    expect(body.get('internalNote')).toBe('Đối chiếu với buổi gặp.');
    expect(body.get('requestId')).toBe('11111111-1111-4111-8111-111111111111');
    expect(config.headers.Authorization).toBe('Bearer staff-token');
    expect(config.signal).toBe(scope.signal);
    config.onUploadProgress({ loaded: 45, total: 100 });
    expect(onProgress).toHaveBeenCalledWith(45);
  });

  it('gets supplemental bytes through the authenticated Axios client', async () => {
    const content = new Blob(['pdf-bytes'], { type: 'application/pdf' });
    get.mockResolvedValueOnce({ data: content });

    await expect(adminVerificationsApi.getSupplementalDocumentContent('verification-1', 'supplement-1', scope)).resolves.toBe(content);
    expect(get).toHaveBeenCalledWith(
      '/admin/technician-verifications/verification-1/supplemental-documents/supplement-1/content',
      { responseType: 'blob', headers: { Authorization: 'Bearer staff-token' }, signal: scope.signal, staffKycScoped: true },
    );
  });
});
