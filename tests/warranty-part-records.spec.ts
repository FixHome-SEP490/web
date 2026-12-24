import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/services/live-updates', async (original) => ({
  ...(await original<typeof import('../src/services/live-updates')>()),
  onOrderChange: () => () => {},
  onResync: () => () => {},
  whileOffline: () => () => {},
  onWarrantyLocation: () => () => {},
}));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { toPartRecordView, type WarrantyClaimView } from '../src/api/orders.api';
import WarrantyClaimCard from '../src/components/customer/WarrantyClaimCard.vue';
import WarrantyPartRecordsModal from '../src/components/WarrantyPartRecordsModal.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const photo = (url: string) => ({ id: url, type: 'part_new', mediaUrl: url, capturedAt: null, createdAt: '2030-01-01T00:00:00.000Z' });
const declaration = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, serviceOrderId: 'order-1', name, brandModel: null, quantity: 1, source: 'technician_bought', note: null, warrantyDays: 90,
  status: 'installed', serial: 'SN-01', noSerial: false, noOldPart: false, oldPartDisposition: 'customer_kept', installedAt: '2030-01-01T00:00:00.000Z',
  photos: { partOld: [], partNew: [photo('https://cdn.test/new.jpg')], partInstalled: [photo('https://cdn.test/installed.jpg')], partReceipt: [] },
  ...extra,
});

const mountModal = (open = true) => mount(WarrantyPartRecordsModal, {
  props: { orderId: 'order-1', open },
  global: { stubs: { Transition: false } },
});

beforeEach(() => {
  vi.clearAllMocks();
  installQueryClient(createTestQueryClient());
});

describe('Hồ sơ linh kiện modal', () => {
  it('lists installed and replaced parts, opens one in place and goes back', async () => {
    apiClientMock.get.mockResolvedValue({ data: { data: [
      declaration('p-1', 'Tụ điện', { brandModel: 'Daikin 35µF' }),
      declaration('p-0', 'Tụ điện cũ', { status: 'replaced', noSerial: true, serial: null }),
      declaration('p-x', 'Không dùng', { status: 'not_used' }),
    ] } });
    const wrapper = mountModal();
    await flushPromises();

    expect(apiClientMock.get).toHaveBeenCalledWith('/service-orders/order-1/part-declarations');
    const installed = wrapper.get('[data-testid="warranty-part-group-installed"]');
    expect(installed.text()).toContain('Đã lắp (1)');
    expect(installed.text()).toContain('Tụ điện · Daikin 35µF');
    expect(installed.text()).toContain('SN-01');
    const replaced = wrapper.get('[data-testid="warranty-part-group-replaced"]');
    expect(replaced.text()).toContain('Đã thay (1)');
    expect(replaced.text()).toContain('Không có serial');
    expect(wrapper.text()).not.toContain('Không dùng');
    expect(wrapper.text()).not.toMatch(/Sửa|Lưu/);

    await wrapper.get('[data-testid="warranty-part-row-p-1"]').trigger('click');
    const detail = wrapper.get('[data-testid="warranty-part-detail"]');
    expect(wrapper.text()).toContain('Chi tiết linh kiện');
    expect(detail.text()).toContain('Serial');
    expect(detail.text()).toContain('Khách giữ');
    expect(wrapper.find('[data-testid="warranty-part-photos-new"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="warranty-part-photos-installed"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="warranty-part-photos-old"]').exists()).toBe(false);

    await wrapper.get('[data-testid="warranty-part-photos-new"] button').trigger('click');
    expect(wrapper.find('[data-testid="warranty-part-photo-preview"]').exists()).toBe(true);

    await wrapper.get('[data-testid="warranty-part-records-back"]').trigger('click');
    expect(wrapper.find('[data-testid="warranty-part-detail"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="warranty-part-group-installed"]').exists()).toBe(true);
  });

  it('shows the empty and error states', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [] } });
    const empty = mountModal();
    await flushPromises();
    expect(empty.find('[data-testid="warranty-part-records-empty"]').exists()).toBe(true);

    apiClientMock.get.mockRejectedValueOnce(new Error('boom'));
    const failed = mountModal();
    await flushPromises();
    expect(failed.get('[role="alert"]').text()).toContain('Không thể tải hồ sơ linh kiện');
  });

  it('does not load while closed', async () => {
    mountModal(false);
    await flushPromises();
    expect(apiClientMock.get).not.toHaveBeenCalled();
  });

  it('keeps only http(s) photo links and drops rows without id or name', () => {
    const view = toPartRecordView(declaration('p-1', 'Tụ', { photos: { partNew: [photo('javascript:alert(1)'), photo('https://cdn.test/a.jpg')] } }));
    expect(view?.photos.partNew).toEqual(['https://cdn.test/a.jpg']);
    expect(view?.photos.partOld).toEqual([]);
    expect(toPartRecordView({ id: 'x' })).toBeNull();
  });
});

describe('entry row on the customer card', () => {
  const claim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
    id: 'claim-1', serviceOrderId: 'order-1', warrantyCoverageId: null, coveredCoverageIds: [], status: 'submitted',
    description: 'Máy lạnh không mát', evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null,
    resolutionNotes: null, submittedAt: '2030-01-01T08:00:00.000Z', resolvedAt: null, technician: null,
    ...overrides,
  });
  const mountCard = (value: WarrantyClaimView) => mount(WarrantyClaimCard, {
    props: { claim: value },
    global: { stubs: { MapTilerMap: true, Teleport: true, WarrantyPartRecordsModal: true } },
  });

  it('shows "Hồ sơ linh kiện (n)" with installed and replaced counts only when the order has parts', async () => {
    expect(mountCard(claim()).find('[data-testid="claim-part-records-link"]').exists()).toBe(false);

    const wrapper = mountCard(claim({
      originalPartRecords: [{ id: 'p-1', name: 'Tụ', status: 'installed' }, { id: 'p-2', name: 'Quạt', status: 'installed' }],
      replacedPartRecords: [{ id: 'p-0', name: 'Tụ cũ', status: 'replaced' }],
    }));
    const link = wrapper.get('[data-testid="claim-part-records-link"]');
    expect(link.text()).toContain('Hồ sơ linh kiện (3)');
    expect(link.text()).toContain('2 đã lắp · 1 đã thay');
    await link.trigger('click');
    expect(wrapper.findComponent(WarrantyPartRecordsModal).props()).toMatchObject({ orderId: 'order-1', open: true });
  });
});
