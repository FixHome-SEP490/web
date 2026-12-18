// Extra work ("phát sinh") contract, same as mobile: labor lines only, listed services by serviceId/variantCode,
// photos as ADDITIONAL evidence of the order. NOT RUN in this change (static checks only).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../src/api/client';
import { extraCostRequestBody, ordersApi } from '../src/api/orders.api';

vi.mock('../src/api/client', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const record = (items: Record<string, unknown>[]) => ({
  id: 'ac1', serviceOrderId: 'o1', status: 'pending', reason: 'r', totalLaborDelta: '300000', totalPartsDelta: '0',
  expiresAt: '2026-12-18T10:00:00.000Z', createdAt: '2026-12-18T09:00:00.000Z', items,
});

describe('extra work API', () => {
  beforeEach(() => vi.resetAllMocks());

  it('sends a listed service by serviceId and variantCode with quantity only, and a typed line with its price', () => {
    const body = extraCostRequestBody({
      reason: '  Thay thêm van  ',
      items: [
        { description: 'ignored', quantity: 2, unitPrice: 999, serviceId: 's1', variantCode: 'AC-01-02' },
        { description: ' Hàn ống ', quantity: 1, unitPrice: 150000.4, warrantyDays: 30 },
      ],
      evidenceUrls: ['https://cdn/evidence/a.jpg'],
    });
    expect(body).toEqual({
      reason: 'Thay thêm van',
      items: [
        { type: 'labor', serviceId: 's1', variantCode: 'AC-01-02', quantity: 2 },
        { type: 'labor', description: 'Hàn ống', quantity: 1, unitPrice: 150000, warrantyDays: 30 },
      ],
      evidenceUrls: ['https://cdn/evidence/a.jpg'],
    });
  });

  it('never sends a parts line', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: record([]) } });
    await ordersApi.createAdditionalCost('o1', { reason: 'r', items: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    await ordersApi.reviseAdditionalCost('ac1', { reason: 'r', items: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    for (const call of vi.mocked(apiClient.post).mock.calls) {
      expect(JSON.stringify(call[1])).not.toContain('parts_equipment');
    }
    expect(vi.mocked(apiClient.post).mock.calls[0][0]).toBe('/service-orders/o1/additional-costs');
    expect(vi.mocked(apiClient.post).mock.calls[1][0]).toBe('/additional-costs/ac1/revise');
  });

  it('reads the price source of each line', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [record([
      { id: 'i1', type: 'labor', description: 'Vệ sinh', quantity: '1', unitPrice: '300000', lineTotal: '300000', priceSource: 'catalog', serviceId: 's1', variantCode: 'AC-01-02', scopeSnapshot: 'Một máy' },
      { id: 'i2', type: 'labor', description: 'Hàn', quantity: '1', unitPrice: '1', lineTotal: '1', priceSource: 'weird' },
    ])] } });
    const [rec] = await ordersApi.getAdditionalCosts('o1');
    expect(rec.items[0]).toMatchObject({ priceSource: 'catalog', serviceId: 's1', variantCode: 'AC-01-02', scopeSnapshot: 'Một máy' });
    expect(rec.items[1]).toMatchObject({ priceSource: null, serviceId: null, scopeSnapshot: null });
  });

  it('lists the extra labor options and drops malformed rows', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [
      { serviceId: 's1', serviceName: 'Vệ sinh máy lạnh', variantCode: 'AC-01-02', scopeVi: 'Một máy', laborPriceVnd: 300000, warrantyDays: 30 },
      { serviceId: '', serviceName: 'x', laborPriceVnd: 1 },
    ] } });
    expect(await ordersApi.getExtraLaborOptions('o1')).toEqual([
      { serviceId: 's1', serviceName: 'Vệ sinh máy lạnh', variantCode: 'AC-01-02', scopeVi: 'Một máy', laborPriceVnd: 300000, warrantyDays: 30 },
    ]);
    expect(apiClient.get).toHaveBeenCalledWith('/service-orders/o1/extra-labor-options');
  });

  it('uploads an extra-work photo as ADDITIONAL evidence of the order, not to /media/upload', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { id: 'ev1' } } });
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(await ordersApi.uploadEvidenceAdditional('o1', file)).toEqual({ id: 'ev1' });
    const [url, form] = vi.mocked(apiClient.post).mock.calls[0];
    expect(url).toBe('/service-orders/o1/evidence');
    expect((form as FormData).get('type')).toBe('additional');
  });
});
