import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
enableAutoUnmount(afterEach);

const { api, auth, qr } = vi.hoisted(() => ({
  api: {
    getAll: vi.fn(),
    getWarehouseTasks: vi.fn(),
    getWarehouseAllocation: vi.fn(),
    getPendingReturns: vi.fn(),
    getLegacyManualReview: vi.fn(),
    getReturnsByOrderId: vi.fn(),
    adjustDeliveryFee: vi.fn(),
    prepareDelivery: vi.fn(),
    dispatchDelivery: vi.fn(),
    regenerateQr: vi.fn(),
    getDeliveryDispatchPhoto: vi.fn(),
  },
  auth: { hasRole: vi.fn(() => true), user: { id: 'sm-1' }, userRole: 'SERVICE_MANAGER' },
  qr: { toDataURL: vi.fn() },
}));

vi.mock('qrcode', () => ({ default: qr }));
vi.mock('../src/api/part-requests.api', async (original) => ({ ...await original<typeof import('../src/api/part-requests.api')>(), partRequestsApi: api }));
vi.mock('../src/api/parts-catalog.api', () => ({ partsCatalogApi: { getCatalog: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../src/api/media.api', () => ({ mediaApi: { upload: vi.fn() }, ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg'], MAX_MEDIA_SIZE_BYTES: 10_000_000 }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => auth }));
vi.mock('../src/services/live-updates', () => ({
  onOrderChange: () => () => undefined, whileOffline: () => () => undefined, onResync: () => () => undefined,
}));
vi.mock('../src/services/chat-socket.service', () => ({ chatSocketService: { subscribe: () => () => undefined } }));

import ConsolePartRequestsPage from '../src/pages/console/ConsolePartRequestsPage.vue';

const deliveryRequest = {
  id: 'pr-del-1',
  serviceOrderId: 'so-1',
  serviceOrderCode: 'SO-900',
  technicianId: 't1',
  technicianName: 'Nguyễn Văn Thợ',
  technicianPhone: '0901234567',
  requestType: 'additional',
  fulfillmentMethod: 'delivery',
  status: 'requested',
  shippingFee: 15000,
  deliveryFeeStatus: 'not_needed',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  items: [{ id: 'i-1', partRequestId: 'pr-del-1', partSource: 'fixhome', partNameSnapshot: 'Block tủ lạnh', quantity: 1, unitPriceSnapshot: 500000, usageStatus: 'pending' }],
};

const allocation = {
  partRequestId: 'pr-del-1',
  mode: 'warehouse',
  status: 'reserved',
  warehouseId: 'wh-1',
  warehouseName: 'Kho Quận 1',
  warehouseAddress: '10 Lê Lợi',
  responsibleUserId: 'sm-1',
  originToWarehouseKm: 2.5,
  warehouseToCustomerKm: 3.1,
  totalEstimatedKm: 5.6,
  selectionMode: 'tech_gps_plus_customer',
  tokenVersion: 0,
};

const stubs = {
  FhMoney: { props: ['amount'], template: '<span>{{ amount }}</span>' },
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  qr.toDataURL.mockReset().mockResolvedValue('data:image/png;base64,QRIMG');
  api.getWarehouseTasks.mockResolvedValue({ data: [{ ...deliveryRequest, warehouseAllocation: allocation }], total: 1 });
  api.getWarehouseAllocation.mockResolvedValue(allocation);
  api.getPendingReturns.mockResolvedValue([]);
  api.getLegacyManualReview.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20 });
  api.getReturnsByOrderId.mockResolvedValue([]);
});

describe('SM simplified delivery workflow UI', () => {
  it('supports fee adjustment (disabling prepare until agreed), preparing 1 QR, and requiring a dispatch photo before DELIVERING', async () => {
    api.adjustDeliveryFee.mockResolvedValue({
      ...deliveryRequest,
      deliveryFeeStatus: 'pending_consent',
      deliveryProposedShippingFee: 28000,
    });
    api.prepareDelivery.mockResolvedValue({
      request: { ...deliveryRequest, status: 'ready', qrToken: 'FH-DEL-pr-del-1-token' },
      allocation: { ...allocation, status: 'ready', tokenVersion: 1 },
      qrToken: 'FH-DEL-pr-del-1-token',
    });
    api.dispatchDelivery.mockResolvedValue({
      request: { ...deliveryRequest, status: 'delivering', hasDeliveryDispatchPhoto: true, deliveryCourierReference: 'GRAB-01' },
      allocation: { ...allocation, status: 'handed_over' },
    });

    const wrapper = mount(ConsolePartRequestsPage, { global: { stubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="delivery-simplified-panel"]').text()).toContain('Kho Quận 1');

    // Step 1: adjust shipping fee -> blocks prepare QR while waiting customer & tech consent
    await wrapper.get('[data-testid="delivery-adjust-fee-input"]').setValue('28000');
    await wrapper.get('[data-testid="delivery-adjust-note-input"]').setValue('Phí Grab');
    await wrapper.get('[data-testid="delivery-send-fee-btn"]').trigger('click');
    await flushPromises();
    expect(api.adjustDeliveryFee).toHaveBeenCalledWith('pr-del-1', { shippingFee: 28000, note: 'Phí Grab' });
    expect((wrapper.get('[data-testid="delivery-prepare-qr-btn"]').element as HTMLButtonElement).disabled).toBe(true);

    // Step 2: once agreed, prepare parcel & display 1 QR
    api.getWarehouseTasks.mockResolvedValue({
      data: [{ ...deliveryRequest, deliveryFeeStatus: 'agreed', shippingFee: 28000, warehouseAllocation: allocation }],
      total: 1,
    });
    const wrapper2 = mount(ConsolePartRequestsPage, { global: { stubs } });
    await flushPromises();
    await wrapper2.get('[data-testid="delivery-prepare-qr-btn"]').trigger('click');
    await flushPromises();
    expect(api.prepareDelivery).toHaveBeenCalledTimes(1);
    expect(wrapper2.get('[data-testid="delivery-qr-token-text"]').text()).toBe('FH-DEL-pr-del-1-token');

    // Step 3: dispatch button stays disabled without photo; uploading photo submits dispatchDelivery
    const dispatchBtn = wrapper2.get('[data-testid="delivery-dispatch-submit-btn"]').element as HTMLButtonElement;
    expect(dispatchBtn.disabled).toBe(true);

    const fileInput = wrapper2.get('[data-testid="delivery-dispatch-file-input"]').element as HTMLInputElement;
    const mockFile = new File(['img'], 'proof.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', { value: [mockFile], configurable: true });
    await wrapper2.get('[data-testid="delivery-dispatch-file-input"]').trigger('change');
    await wrapper2.get('[data-testid="delivery-courier-ref-input"]').setValue('GRAB-01');
    await flushPromises();

    expect((wrapper2.get('[data-testid="delivery-dispatch-submit-btn"]').element as HTMLButtonElement).disabled).toBe(false);
    await wrapper2.get('[data-testid="delivery-dispatch-submit-btn"]').trigger('click');
    await flushPromises();
    expect(api.dispatchDelivery).toHaveBeenCalledWith('pr-del-1', expect.objectContaining({
      file: mockFile,
      courierReference: 'GRAB-01',
    }));
  });
});
