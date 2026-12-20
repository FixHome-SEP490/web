import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, staffKycRequestConfig } = vi.hoisted(() => ({
  get: vi.fn(),
  staffKycRequestConfig: vi.fn((scope: { accessToken: string; signal: AbortSignal }, config: Record<string, unknown> = {}) => ({
    ...config,
    headers: { Authorization: `Bearer ${scope.accessToken}` },
    signal: scope.signal,
    staffKycScoped: true,
  })),
}));
vi.mock('../src/api/client', () => ({ default: { get }, staffKycRequestConfig }));

import { safePartEvidenceUrl, smPartDeclarationsApi } from '../src/api/sm-part-declarations.api';

const scope = { accessToken: 'staff-session-token', signal: new AbortController().signal };
const photo = { id: 'photo-1', type: 'part_new', mediaUrl: 'https://evidence.example/signed?token=private&expires_at=1893456000', capturedAt: null, createdAt: '2026-12-12T00:00:00.000Z' };
const part = {
  id: 'part-1', serviceOrderId: 'order-1', quotationId: null, additionalCostRequestId: null,
  name: 'Van xả', brandModel: null, quantity: 1, source: 'customer_supplied', referencePriceVnd: 125000,
  note: null, status: 'installed', serial: null, noSerial: true, noOldPart: false, noOldPartReason: null,
  oldPartDisposition: null, receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null,
  photos: { partOld: [], partNew: [photo], partInstalled: [], partReceipt: [] }, missing: [],
};

describe('SM part declarations API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the exact part view fields with all=true and the captured staff session', async () => {
    get.mockResolvedValueOnce({ data: { data: [part] } });
    await expect(smPartDeclarationsApi.list('order-1', scope)).resolves.toMatchObject([
      { id: 'part-1', source: 'customer_supplied', referencePriceVnd: 125000, receiptAmountVnd: null, photos: { partNew: [photo] } },
    ]);
    expect(staffKycRequestConfig).toHaveBeenCalledWith(scope, { params: { all: 'true', photoAccess: 'expiring' } });
    expect(get).toHaveBeenCalledWith('/service-orders/order-1/part-declarations', expect.objectContaining({ params: { all: 'true', photoAccess: 'expiring' }, signal: scope.signal, staffKycScoped: true }));
  });

  it('drops unsafe photo URLs and rejects malformed envelopes', async () => {
    get.mockResolvedValueOnce({
      data: {
        data: [{
          ...part,
          photos: {
            ...part.photos,
            partNew: [
              photo,
              { ...photo, id: 'http', mediaUrl: 'http://evidence.example/photo' },
              { ...photo, id: 'key', mediaUrl: 'storage://private/object-key' },
              { ...photo, id: 'credential', mediaUrl: 'https://user:pass@evidence.example/photo' },
            ],
          },
        }],
      },
    });
    const rows = await smPartDeclarationsApi.list('order-1', scope);
    expect(rows[0]?.photos.partNew.map((item) => item.id)).toEqual(['photo-1']);
    expect(safePartEvidenceUrl('http://example.test/image')).toBeNull();
    expect(safePartEvidenceUrl('storage://bucket/private-key')).toBeNull();
    expect(safePartEvidenceUrl('https://evidence.example/no-expiry')).toBeNull();
    expect(safePartEvidenceUrl('https://evidence.example/bad?expires_at=NaN')).toBeNull();
    expect(safePartEvidenceUrl('https://evidence.example/zero?expires_at=0')).toBeNull();
    get.mockResolvedValueOnce({ data: { data: {} } });
    await expect(smPartDeclarationsApi.list('order-1', scope)).rejects.toThrow('Chưa tải được hồ sơ linh kiện.');
  });
});
