import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
const live = vi.hoisted(() => ({
  listeners: new Map<string, (event: { kinds?: string[] }) => void>(),
  stopOffline: vi.fn(),
  whileOffline: vi.fn(),
}));
vi.mock('../src/services/live-updates', () => ({
  onOrderChange: (id: string, fn: (event: { kinds?: string[] }) => void) => { live.listeners.set(id, fn); return () => live.listeners.delete(id); },
  whileOffline: live.whileOffline,
}));

const { partRequestsApi, partsCatalogApi } = vi.hoisted(() => ({
  partRequestsApi: {
    getByOrderId: vi.fn(),
    getWarehouseAllocation: vi.fn(),
    createPreRepair: vi.fn(),
    cancel: vi.fn(),
    receiveByQr: vi.fn(),
    updateItemUsage: vi.fn(),
    declareReturn: vi.fn(),
    getReturnsByOrderId: vi.fn(),
  },
  partsCatalogApi: { getCatalog: vi.fn() },
}));
vi.mock('../src/api/part-requests.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/part-requests.api')>();
  // Keep the real helpers (idempotency key, unavailable-error mapping).
  return { ...actual, partRequestsApi };
});
vi.mock('../src/api/parts-catalog.api', () => ({ partsCatalogApi }));

import TechnicianPartsSection from '../src/components/TechnicianPartsSection.vue';

const request = (status: string, usageStatus = 'pending') => ({
  id: 'pr-1',
  serviceOrderId: 'so-1',
  technicianId: 't-1',
  requestType: 'pre_repair',
  fulfillmentMethod: 'pickup',
  status,
  shippingFee: 0,
  createdAt: '2026-10-09T03:00:00Z',
  updatedAt: '2026-10-09T03:00:00Z',
  items: [{ id: 'i-1', partRequestId: 'pr-1', partSource: 'fixhome', partNameSnapshot: 'Van xả', quantity: 1, unitPriceSnapshot: 50000, usageStatus, createdAt: '', updatedAt: '' }],
});

const stubs = { FhButton: { template: '<button><slot /></button>' }, FhMoney: { props: ['amount'], template: '<span>{{ amount }}</span>' } };

describe('TechnicianPartsSection inside the job page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    partRequestsApi.updateItemUsage.mockReset();
    partRequestsApi.declareReturn.mockReset();
    live.listeners.clear();
    live.whileOffline.mockReturnValue(live.stopOffline);
    partsCatalogApi.getCatalog.mockResolvedValue({ data: [] });
    // P1 return feature idle by default in these tests.
    partRequestsApi.getReturnsByOrderId.mockResolvedValue([]);
    partRequestsApi.getWarehouseAllocation.mockResolvedValue({ partRequestId: 'pr-1', mode: 'legacy', status: null });
  });

  it('labels Backend warehouse distance as estimated straight-line distance from booking location and links to directions', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('requested')]);
    partRequestsApi.getWarehouseAllocation.mockResolvedValue({
      partRequestId: 'pr-1', mode: 'warehouse', status: 'reserved', warehouseName: 'Kho 20', warehouseAddress: '123 Cầu Giấy, Hà Nội',
      estimatedStraightLineKm: 1.4, distanceReference: 'booking_snapshot', reviewRequired: true,
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="tech-warehouse-allocation-pr-1"]').text()).toContain(
      'Khoảng cách đường thẳng ước tính từ vị trí đặt lịch: ~1.4 km; chưa xác minh đường đi/ETA',
    );
    expect(wrapper.get('[data-testid="tech-warehouse-directions-pr-1"]').attributes('href')).toContain('google.com/maps/search');
    expect(wrapper.text()).not.toContain('Không có km hoặc thời gian ước tính.');
    wrapper.unmount();
  });

  it('keeps the existing warning when Backend does not provide a distance estimate', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('requested')]);
    partRequestsApi.getWarehouseAllocation.mockResolvedValue({
      partRequestId: 'pr-1', mode: 'warehouse', status: 'reserved', reviewRequired: true,
      estimatedStraightLineKm: null, distanceReference: null,
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="tech-warehouse-allocation-pr-1"]').text()).toContain('Không có km hoặc thời gian ước tính.');
    wrapper.unmount();
  });

  it('displays customer round-trip straight-line distance and SM contact when provided by Backend', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('ready')]);
    partRequestsApi.getWarehouseAllocation.mockResolvedValue({
      partRequestId: 'pr-1',
      mode: 'warehouse',
      status: 'ready',
      warehouseName: 'Kho B',
      warehouseAddress: '45 Lê Lợi',
      warehouseResponsibleName: 'Trần Quản Lý',
      warehouseResponsiblePhone: '0987654321',
      originToWarehouseKm: 2.5,
      warehouseToCustomerKm: 2.5,
      totalEstimatedKm: 5.0,
      selectionMode: 'customer_round_trip',
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    const box = wrapper.get('[data-testid="tech-warehouse-allocation-pr-1"]').text();
    expect(box).toContain('Trần Quản Lý');
    expect(box).toContain('0987654321');
    expect(box).toContain('Đang ở nhà khách · Nhà khách ↔ Kho ~2.5 km · Tổng khứ hồi ~5.0 km (ước tính đường chim bay');
    wrapper.unmount();
  });

  it('restricts unapproved usage to zero and declares all unused units with confirmed quantities', async () => {
    const pr = request('received');
    pr.items[0] = { ...pr.items[0]!, quantity: 2, partCatalogId: 'sku' } as typeof pr.items[number];
    let ledger = { partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả', issuedQty: 2, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 2, version: 1, usageRecorded: false };
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => [ledger]);
    partRequestsApi.updateItemUsage.mockImplementation(async () => { ledger = { ...ledger, version: 2, usageRecorded: true }; return { ...pr.items[0], usageStatus: 'returned' }; });
    partRequestsApi.declareReturn.mockImplementation(async () => { ledger = { ...ledger, version: 3, declaredQty: 2 }; return ledger; });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="edit-part-usage"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Chưa được khách duyệt');
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    const confirm = wrapper.get('[data-testid="bulk-return-confirm"]');
    expect(confirm.text()).toContain('Van xả');
    expect((confirm.get('input[type="number"]').element as HTMLInputElement).value).toBe('2');
    expect(partRequestsApi.declareReturn).not.toHaveBeenCalled();
    await confirm.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', expect.objectContaining({ usedQty: 0, usageStatus: 'returned', expectedVersion: 1 }));
    expect(partRequestsApi.declareReturn).toHaveBeenCalledWith('pr-1', 'i-1', expect.objectContaining({ quantity: 2, expectedVersion: 2 }));
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 0, awaitingManager: 2 }]);
    expect(wrapper.text()).not.toContain('Đã nhận đủ');
    wrapper.unmount();
  });

  it('caps approved2 at actual use1, collapses the editor, and allows correcting usage downward', async () => {
    const pr = request('received', 'used');
    pr.items[0] = { ...pr.items[0]!, quantity: 2, partCatalogId: 'sku' } as typeof pr.items[number];
    let ledger = { partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả', issuedQty: 2, usedQty: 2, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 0, version: 1, usageRecorded: true };
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => [ledger]);
    partRequestsApi.updateItemUsage.mockImplementation(async () => { ledger = { ...ledger, usedQty: 1, outstandingQty: 1, version: 2 }; return pr.items[0]; });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: { sku: 2 } }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="edit-part-usage"]').trigger('click');
    await wrapper.get('input[aria-label="Số lượng thực dùng Van xả"]').setValue(1);
    await wrapper.findAll('button').find(b => b.text() === 'Lưu số lượng')!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', expect.objectContaining({ usedQty: 1 }));
    expect(wrapper.find('[data-testid="partial-usage-editor"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="part-used-value"]').text()).toBe('50000');
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 1, awaitingManager: 0 }]);
    wrapper.unmount();
  });

  it('retries only unresolved bulk rows with the same idempotency key after a partial failure', async () => {
    const pr = request('received', 'returned');
    pr.items.push({ ...pr.items[0]!, id: 'i-2', partNameSnapshot: 'Cảm biến' });
    const ledgers = pr.items.map(item => ({ partRequestId: 'pr-1', partRequestItemId: item.id, partNameSnapshot: item.partNameSnapshot, issuedQty: 1, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 1, version: 1, usageRecorded: true }));
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => ledgers.map(row => ({ ...row })));
    let failed = false;
    partRequestsApi.declareReturn.mockImplementation(async (_request, itemId) => {
      if (itemId === 'i-2' && !failed) { failed = true; throw new Error('offline'); }
      const row = ledgers.find(record => record.partRequestItemId === itemId)!;
      row.declaredQty = 1;
      row.version++;
      return { ...row };
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="bulk-return-confirm"]').findAll('input')).toHaveLength(1);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 1, awaitingManager: 1 }]);
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    const calls = partRequestsApi.declareReturn.mock.calls;
    expect(calls.filter(call => call[1] === 'i-1')).toHaveLength(1);
    expect(calls[1]?.[2]).toEqual(calls[2]?.[2]);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 0, awaitingManager: 2 }]);
    wrapper.unmount();
  });

  it('does not redeclare a successful partial row after another item fails, even after refresh reorders rows', async () => {
    const pr = request('received', 'returned');
    pr.items[0]!.quantity = 2;
    pr.items.push({ ...pr.items[0]!, id: 'i-2', quantity: 1, partNameSnapshot: 'Cảm biến' });
    const ledgers = pr.items.map(item => ({ partRequestId: 'pr-1', partRequestItemId: item.id, partNameSnapshot: item.partNameSnapshot, issuedQty: item.quantity, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: item.quantity, version: 1, usageRecorded: true }));
    let failed = false;
    partRequestsApi.getByOrderId.mockImplementation(async () => [{ ...pr, items: failed ? [...pr.items].reverse() : pr.items }]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => (failed ? [...ledgers].reverse() : ledgers).map(row => ({ ...row })));
    partRequestsApi.declareReturn.mockImplementation(async (_request, itemId, body) => {
      if (itemId === 'i-2' && !failed) { failed = true; throw new Error('offline'); }
      const row = ledgers.find(record => record.partRequestItemId === itemId)!;
      row.declaredQty += body.quantity;
      row.version++;
      return { ...row };
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('input[aria-label="Số lượng khai trả Van xả"]').setValue(1);
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="bulk-return-processed"]').text()).toContain('Đã khai trả Van xả: 1');
    expect(wrapper.get('[data-testid="bulk-return-confirm"]').text()).toContain('Còn 1 dòng');
    expect(wrapper.find('input[aria-label="Số lượng khai trả Van xả"]').exists()).toBe(false);
    live.listeners.get('so-1')!({ kinds: ['part'] });
    await flushPromises();
    // Clicking the bulk opener again while its dialog is open must keep the same attempt.
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(partRequestsApi.declareReturn.mock.calls.filter(call => call[1] === 'i-1')).toHaveLength(1);
    expect(ledgers.map(row => [row.partRequestItemId, row.declaredQty, row.managerAcceptedQty])).toEqual([['i-1', 1, 0], ['i-2', 1, 0]]);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 1, awaitingManager: 2 }]);
    // A genuinely new operation may explicitly declare the remaining unit later.
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(ledgers[0]!.declaredQty).toBe(2);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 0, awaitingManager: 3 }]);
    wrapper.unmount();
  });

  it.each([{ quantity: 1, remaining: 1, awaiting: 2 }, { quantity: 2, remaining: 0, awaiting: 3 }])('replays a committed quantity $quantity timeout across explicit close instead of using the refreshed version', async ({ quantity, remaining, awaiting }) => {
    const pr = request('received', 'returned');
    pr.items[0]!.quantity = 2;
    pr.items.push({ ...pr.items[0]!, id: 'i-2', quantity: 1, partNameSnapshot: 'Cảm biến' });
    const ledgers = pr.items.map(item => ({ partRequestId: 'pr-1', partRequestItemId: item.id, partNameSnapshot: item.partNameSnapshot, issuedQty: item.quantity, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: item.quantity, version: 1, usageRecorded: true }));
    const confirmed = new Map<string, typeof ledgers[number]>();
    let timeout = true;
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => [...ledgers].reverse().map(row => ({ ...row })));
    partRequestsApi.declareReturn.mockImplementation(async (_request, itemId, body) => {
      if (confirmed.has(body.idempotencyKey)) return confirmed.get(body.idempotencyKey);
      const row = ledgers.find(record => record.partRequestItemId === itemId)!;
      row.declaredQty += body.quantity;
      row.version++;
      confirmed.set(body.idempotencyKey, { ...row });
      if (timeout) { timeout = false; throw new Error('response timeout'); }
      return { ...row };
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('input[aria-label="Số lượng khai trả Van xả"]').setValue(quantity);
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="bulk-return-confirm"]').findAll('button').find(button => button.text() === 'Đóng')!.trigger('click');
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    const firstItemCalls = partRequestsApi.declareReturn.mock.calls.filter(call => call[1] === 'i-1');
    expect(firstItemCalls).toHaveLength(2);
    expect(firstItemCalls[1]?.[2]).toEqual(firstItemCalls[0]?.[2]);
    expect(firstItemCalls[0]?.[2]).toMatchObject({ quantity, expectedVersion: 1 });
    expect(ledgers[0]!.declaredQty).toBe(quantity);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: remaining, awaitingManager: awaiting }]);
    expect(ledgers.every(row => row.managerAcceptedQty === 0)).toBe(true);
    wrapper.unmount();
  });

  it('fails closed while reconciliation is unavailable and never refreshes an uncertain declaration payload after a version conflict', async () => {
    const pr = request('received', 'returned');
    pr.items[0]!.quantity = 2;
    pr.items.push({ ...pr.items[0]!, id: 'i-2', quantity: 1, partNameSnapshot: 'Cảm biến' });
    const ledgers = pr.items.map(item => ({ partRequestId: 'pr-1', partRequestItemId: item.id, partNameSnapshot: item.partNameSnapshot, issuedQty: item.quantity, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: item.quantity, version: 1, usageRecorded: true }));
    let unavailable = false;
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => {
      if (unavailable) throw new Error('offline');
      return ledgers.map(row => ({ ...row }));
    });
    partRequestsApi.declareReturn.mockImplementation(async () => {
      if (!unavailable) { unavailable = true; ledgers[0]!.declaredQty = 1; ledgers[0]!.version = 2; throw new Error('response timeout'); }
      throw { response: { status: 409 } };
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('input[aria-label="Số lượng khai trả Van xả"]').setValue(1);
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="confirm-return-all"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('input[aria-label="Số lượng khai trả Van xả"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    expect(partRequestsApi.declareReturn).toHaveBeenCalledTimes(1);
    unavailable = false;
    await wrapper.findAll('button').find(button => button.text() === 'Thử lại')!.trigger('click');
    await flushPromises();
    // A successful GET with a new version is not evidence that our POST failed.
    partRequestsApi.declareReturn.mockRejectedValue({ response: { status: 409 } });
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    const calls = partRequestsApi.declareReturn.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[2]).toEqual(calls[0]?.[2]);
    expect(wrapper.find('[data-testid="bulk-return-processed"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="bulk-return-confirm"]').text()).toContain('chưa xác định kết quả');
    expect(ledgers[0]!.declaredQty).toBe(1);
    expect(ledgers[1]!.declaredQty).toBe(0);
    expect(ledgers.every(row => row.managerAcceptedQty === 0)).toBe(true);
    wrapper.unmount();
  });

  it('keeps a confirmed partial row completed when its subsequent ledger read fails', async () => {
    const pr = request('received', 'returned');
    pr.items[0]!.quantity = 2;
    pr.items.push({ ...pr.items[0]!, id: 'i-2', quantity: 1, partNameSnapshot: 'Cảm biến' });
    const ledgers = pr.items.map(item => ({ partRequestId: 'pr-1', partRequestItemId: item.id, partNameSnapshot: item.partNameSnapshot, issuedQty: item.quantity, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: item.quantity, version: 1, usageRecorded: true }));
    let readFailed = false;
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => {
      if (readFailed) throw new Error('offline');
      return ledgers.map(row => ({ ...row }));
    });
    partRequestsApi.declareReturn.mockImplementation(async (_request, itemId, body) => {
      const row = ledgers.find(record => record.partRequestItemId === itemId)!;
      row.declaredQty += body.quantity;
      row.version++;
      if (itemId === 'i-1') readFailed = true;
      return { ...row };
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('input[aria-label="Số lượng khai trả Van xả"]').setValue(1);
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="bulk-return-processed"]').text()).toContain('Van xả: 1');
    readFailed = false;
    await wrapper.findAll('button').find(button => button.text() === 'Thử lại')!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(partRequestsApi.declareReturn.mock.calls.filter(call => call[1] === 'i-1')).toHaveLength(1);
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 1, awaitingManager: 2 }]);
    wrapper.unmount();
  });

  it('freezes usage after finalization while preserving the independent return declaration', async () => {
    const pr = request('received', 'used');
    pr.items[0] = { ...pr.items[0]!, quantity: 2, partCatalogId: 'sku' } as typeof pr.items[number];
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockResolvedValue([{ partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả', issuedQty: 2, usedQty: 1, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 1, version: 2, usageRecorded: true }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', usageFrozen: true, approvedPartQuantities: { sku: 2 } }, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="edit-part-usage"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="return-all-unused"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    expect(wrapper.get('[data-testid="bulk-return-confirm"]').text()).toContain('Van xả');
    expect(partRequestsApi.updateItemUsage).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('declares unapproved stock before repair without sending a usage command outside UNDER_REPAIR', async () => {
    const pr = request('received');
    pr.items[0] = { ...pr.items[0]!, partCatalogId: 'sku' } as typeof pr.items[number];
    let ledger = { partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả', issuedQty: 1, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 1, version: 1, usageRecorded: false };
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.getReturnsByOrderId.mockImplementation(async () => [{ ...ledger }]);
    partRequestsApi.declareReturn.mockImplementation(async () => { ledger = { ...ledger, declaredQty: 1, version: 2 }; return ledger; });
    partRequestsApi.updateItemUsage.mockImplementation(async () => { ledger = { ...ledger, usageRecorded: true, version: 3 }; return { ...pr.items[0], usageStatus: 'returned' }; });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="return-all-unused"]').trigger('click');
    await wrapper.get('[data-testid="confirm-return-all"]').trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).not.toHaveBeenCalled();
    expect(partRequestsApi.declareReturn).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ orderStatus: 'UNDER_REPAIR' });
    await wrapper.get('[data-testid="confirm-zero-usage"]').trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', expect.objectContaining({ usedQty: 0, expectedVersion: 2 }));
    expect(wrapper.emitted('pending-usage')?.at(-1)).toEqual([0]);
    wrapper.unmount();
  });

  it('preserves technician-supplied usage controls outside the FixHome SKU approval ceiling', async () => {
    const pr = request('received');
    pr.items[0]!.partSource = 'technician';
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.updateItemUsage.mockResolvedValue({ ...pr.items[0], usageStatus: 'used' });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR', approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    const used = wrapper.get('button[aria-label="Ghi nhận đã dùng Van xả"]');
    expect(used.attributes('disabled')).toBeUndefined();
    await used.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', { usageStatus: 'used' });
    wrapper.unmount();
  });

  it('pages the real catalog and retries server search without a partial local fallback', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([]);
    const part = (id: string) => ({ id, name: `Linh kiện ${id}`, sku: id, sellingPrice: 50000 });
    partsCatalogApi.getCatalog.mockResolvedValueOnce({ data: [part('first')], meta: { total: 792 } })
      .mockResolvedValueOnce({ data: [part('last')], meta: { total: 792 } });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();
    await wrapper.findAll('button').find(b => b.text().includes('Tạo yêu cầu linh kiện'))!.trigger('click');
    const input = wrapper.get('input[placeholder="Tên linh kiện, mã hoặc hãng"]');
    await input.trigger('focus');
    expect(wrapper.text()).toContain('792 linh kiện');
    await wrapper.get('[data-testid="catalog-load-more"]').trigger('click');
    await flushPromises();
    expect(partsCatalogApi.getCatalog).toHaveBeenLastCalledWith({ page: 2, limit: 50 });
    expect(wrapper.text()).toContain('Linh kiện last');
    partsCatalogApi.getCatalog.mockRejectedValueOnce(new Error('offline'));
    await input.setValue('last');
    await new Promise(resolve => setTimeout(resolve, 300));
    await flushPromises();
    expect(wrapper.text()).toContain('Chưa tải được danh mục linh kiện.');
    expect(wrapper.find('[data-testid="catalog-result"]').exists()).toBe(false);
    partsCatalogApi.getCatalog.mockResolvedValueOnce({ data: [part('last')], meta: { total: 1 } });
    await wrapper.get('[data-testid="catalog-retry"]').trigger('click');
    await flushPromises();
    expect(partsCatalogApi.getCatalog).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: 'last' });
    expect(wrapper.text()).toContain('1 linh kiện');
    wrapper.unmount();
  });

  it('tells the page when a request waits for the technician (parts ready to pick up)', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('ready')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.emitted('summary')?.at(-1)).toEqual([{ count: 1, needsAction: true }]);
    // No rule banner and no card chrome: the page gives the heading.
    expect(wrapper.text()).not.toContain('Quy tắc quản lý linh kiện');
    wrapper.unmount();
  });

  it('refreshes only relevant order changes, follows the new order, and unsubscribes on leave', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('requested')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();
    expect(live.whileOffline).toHaveBeenCalledWith(expect.any(Function), 20000);
    live.listeners.get('so-1')!({ kinds: ['evidence'] });
    await flushPromises();
    expect(partRequestsApi.getByOrderId).toHaveBeenCalledTimes(1);
    partRequestsApi.getByOrderId.mockResolvedValue([request('ready')]);
    live.listeners.get('so-1')!({ kinds: ['part'] });
    await flushPromises();
    expect(wrapper.text()).toContain('Linh kiện đã sẵn sàng bàn giao!');
    partRequestsApi.getByOrderId.mockResolvedValue([request('received', 'used')]);
    live.listeners.get('so-1')!({ kinds: ['quotation', 'invoice'] });
    await flushPromises();
    expect(wrapper.emitted('pending-usage')?.at(-1)).toEqual([0]);
    await wrapper.setProps({ orderId: 'so-2' });
    await flushPromises();
    expect(live.listeners.has('so-1')).toBe(false);
    expect(partRequestsApi.getByOrderId).toHaveBeenLastCalledWith('so-2');
    wrapper.unmount();
    expect(live.listeners.size).toBe(0);
    expect(live.stopOffline).toHaveBeenCalledOnce();
  });

  it('discards old catalog search replies after a new search', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([]);
    let resolveOld!: (value: unknown) => void;
    partsCatalogApi.getCatalog.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs }, attachTo: document.body });
    await wrapper.findAll('button').find(b => b.text().includes('Tạo yêu cầu linh kiện'))!.trigger('click');
    partsCatalogApi.getCatalog.mockResolvedValueOnce({ data: [{ id: 'new', name: 'Kết quả mới', sellingPrice: 1 }], meta: { total: 1 } });
    await wrapper.get('input[placeholder="Tên linh kiện, mã hoặc hãng"]').setValue('mới');
    await new Promise(resolve => setTimeout(resolve, 300));
    await flushPromises();
    resolveOld({ data: [{ id: 'old', name: 'Kết quả cũ', sellingPrice: 1 }], meta: { total: 792 } });
    await flushPromises();
    expect(wrapper.text()).toContain('Kết quả mới');
    expect(wrapper.text()).not.toContain('Kết quả cũ');
    expect(wrapper.text()).not.toContain('792 linh kiện');
    wrapper.unmount();
  });

  it('reports nothing to do once the parts are received before the repair starts', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.emitted('summary')?.at(-1)).toEqual([{ count: 1, needsAction: false }]);
    wrapper.unmount();
  });

  it('asks for used/returned marks during the repair', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.emitted('summary')?.at(-1)).toEqual([{ count: 1, needsAction: true }]);
    wrapper.unmount();
  });

  it('updates only the saved usage row without reloading the full request list or parent order', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    partRequestsApi.updateItemUsage.mockResolvedValue({ ...request('received', 'used').items[0] });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    expect(partRequestsApi.getByOrderId).toHaveBeenCalledTimes(1);
    const button = wrapper.findAll('button').find(b => b.text() === 'Đã dùng');
    expect(button).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', { usageStatus: 'used' });
    expect(partRequestsApi.getByOrderId).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('parts-updated')).toBeUndefined();
    expect(wrapper.emitted('requests')?.at(-1)?.[0][0].items[0].usageStatus).toBe('used');
    wrapper.unmount();
  });

  it('separates pending return declaration from manager acceptance', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('completed', 'returned')]);
    partRequestsApi.getReturnsByOrderId.mockResolvedValue([{
      partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả',
      issuedQty: 3, usedQty: 0, declaredQty: 2, managerAcceptedQty: 0, outstandingQty: 3, version: 3,
    }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'COMPLETED' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.emitted('return-summary')?.at(-1)).toEqual([{ needDeclare: 1, awaitingManager: 2 }]);
    expect(wrapper.get('[data-testid="parts-group-action"]').text()).toContain('Cần thao tác');
    wrapper.unmount();
  });

  it('groups requests by the next technician action and renders compact part cards', async () => {
    const ready = { ...request('ready'), id: 'pr-ready' };
    const waiting = { ...request('requested'), id: 'pr-waiting' };
    const needsUsage = { ...request('received'), id: 'pr-usage' };
    const resolved = { ...request('received', 'used'), id: 'pr-resolved' };
    partRequestsApi.getByOrderId.mockResolvedValue([ready, waiting, needsUsage, resolved]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="parts-group-action"]').text()).toContain('Cần thao tác');
    expect(wrapper.get('[data-testid="parts-group-action"]').text()).toContain('2');
    expect(wrapper.get('[data-testid="parts-group-waiting"]').text()).toContain('Đang chờ');
    expect(wrapper.get('[data-testid="parts-group-resolved"]').text()).toContain('Đã xử lý');
    expect(wrapper.get('[data-testid="part-item-i-1"]').text()).toContain('Số lượng');
    expect(wrapper.html()).not.toContain('overflow-x-auto');
    wrapper.unmount();
  });

  it('shows the new return obligation immediately after QR receipt', async () => {
    partRequestsApi.getByOrderId
      .mockResolvedValueOnce([request('ready')])
      .mockResolvedValue([request('received')]);
    partRequestsApi.receiveByQr.mockResolvedValue(null);
    partRequestsApi.getReturnsByOrderId
      .mockResolvedValueOnce([])
      .mockResolvedValue([{
        partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả',
        issuedQty: 1, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0,
        outstandingQty: 1, version: 1,
      }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();

    await wrapper.findAll('button').find((button) => button.text().includes('Nhập mã bàn giao'))!.trigger('click');
    await wrapper.get('input[placeholder*="Nhập mã"]').setValue('qr-test-only');
    await wrapper.findAll('button').find((button) => button.text().includes('Xác nhận đã nhận'))!.trigger('click');
    await flushPromises();

    expect(partRequestsApi.receiveByQr).toHaveBeenCalledWith('pr-1', { qrToken: 'qr-test-only' });
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain('Cấp 1 · Dùng 0 · Cần trả kho 1');
    expect(wrapper.find('[data-testid="open-declare-return"]').exists()).toBe(false);
    expect(wrapper.findAll('button').some(button => button.text() === 'Đã dùng')).toBe(false);
    wrapper.unmount();
  });

  it.each([
    { usedQty: 1, status: 'used', declaredQty: 0, outstandingQty: 0, expected: 'Cấp 1 · Dùng 1 · Cần trả kho 0' },
    { usedQty: 0, status: 'returned', declaredQty: 1, outstandingQty: 1, expected: 'Đang chờ quản lý xác nhận' },
  ])('records exact usage quantity $usedQty for an enrolled warehouse item', async ({ usedQty, status, declaredQty, outstandingQty, expected }) => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    partRequestsApi.updateItemUsage.mockResolvedValue({ usageStatus: status });
    partRequestsApi.getReturnsByOrderId
      .mockResolvedValueOnce([{
        partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả',
        issuedQty: 1, usedQty: 0, declaredQty: 0, managerAcceptedQty: 0,
        outstandingQty: 1, version: 1, trackingOnly: true,
      }])
      .mockResolvedValue([{
        partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả',
        issuedQty: 1, usedQty, declaredQty, managerAcceptedQty: 0,
        outstandingQty, version: 2, trackingOnly: true,
      }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="edit-part-usage"]').trigger('click');
    const editor = wrapper.get('[data-testid="partial-usage-editor"]');
    await editor.get('input[type="number"]').setValue(usedQty);
    await editor.findAll('button').find(button => button.text().includes('Lưu số lượng'))!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1',
      expect.objectContaining({ usageStatus: status, usedQty, expectedVersion: 1,
        idempotencyKey: expect.stringMatching(/^parts-used-/) }));
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain(expected);
    expect(partRequestsApi.getByOrderId).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('records received 3 / used 1 / due 2 with one versioned command and no page reload', async () => {
    const stocked = request('received');
    stocked.items[0].quantity = 3;
    stocked.items[0].unitPriceSnapshot = 5000;
    partRequestsApi.getByOrderId.mockResolvedValue([stocked]);
    partRequestsApi.updateItemUsage.mockResolvedValue({ usageStatus: 'used' });
    partRequestsApi.getReturnsByOrderId
      .mockResolvedValueOnce([{
        partRequestId: 'pr-1', partRequestItemId: 'i-1', issuedQty: 3, usedQty: 0,
        declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 3, version: 0, trackingOnly: true,
      }])
      .mockResolvedValue([{
        partRequestId: 'pr-1', partRequestItemId: 'i-1', issuedQty: 3, usedQty: 1,
        declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 2, version: 1, trackingOnly: true, usageRecorded: true,
      }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    await wrapper.get('[data-testid="edit-part-usage"]').trigger('click');
    await wrapper.get('[data-testid="partial-usage-editor"] input').setValue('1');
    expect(wrapper.get('[data-testid="partial-usage-editor"]').text()).toContain('Dự kiến cần trả: 2');
    await wrapper.get('[data-testid="partial-usage-editor"]').findAll('button')
      .find(b => b.text().includes('Lưu số lượng'))!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1',
      expect.objectContaining({ usageStatus: 'used', usedQty: 1, expectedVersion: 0 }));
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain('Cấp 3 · Dùng 1 · Cần trả kho 2');
    expect(wrapper.find('[data-testid="open-declare-return"]').exists()).toBe(true);
    expect(partRequestsApi.getByOrderId).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('never leaves skeleton stuck when a newer realtime refresh supersedes initial loading', async () => {
    let resolveInitial!: (rows: unknown[]) => void;
    partRequestsApi.getByOrderId.mockReturnValueOnce(new Promise(resolve => { resolveInitial = resolve; }))
      .mockResolvedValueOnce([request('received')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[aria-label="Đang tải linh kiện"]').exists()).toBe(true);
    live.listeners.get('so-1')!({ kinds: ['part'] });
    await flushPromises();
    expect(wrapper.find('[aria-label="Đang tải linh kiện"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Đã nhận bàn giao');
    resolveInitial([request('requested')]);
    await flushPromises();
    expect(wrapper.find('[aria-label="Đang tải linh kiện"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Đã nhận bàn giao');
    wrapper.unmount();
  });

  it('only allows physical return declaration after unused decision or end of logistics', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received', 'returned')]);
    partRequestsApi.getReturnsByOrderId.mockResolvedValue([{
      partRequestId: 'pr-1', partRequestItemId: 'i-1', partNameSnapshot: 'Van xả', issuedQty: 1,
      usedQty: 0, declaredQty: 0, managerAcceptedQty: 0, outstandingQty: 1, version: 1,
    }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="open-declare-return"]').exists()).toBe(true);
    await wrapper.setProps({ orderStatus: 'COMPLETED' });
    expect(wrapper.find('[data-testid="open-declare-return"]').exists()).toBe(true);
    expect(wrapper.findAll('button').some(button => button.text() === 'Đã dùng')).toBe(false);
    wrapper.unmount();
  });

  it('shows a friendly sentence instead of a raw server error', async () => {
    partRequestsApi.getByOrderId.mockRejectedValue({
      response: { status: 500, data: { message: 'QueryFailedError: relation "part_requests" does not exist' } },
    });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.text()).toContain('Không thể tải danh sách yêu cầu linh kiện.');
    expect(wrapper.text()).not.toMatch(/QueryFailedError|part_requests|500/);
    wrapper.unmount();
  });
  // flow-2211: a warranty replacement is recorded after the order completed, or the warranty can never be closed.
  it('lets the technician record a received warranty part on a completed order', async () => {
    const pr = { ...request('received'), requestType: 'warranty', reason: 'Warranty part: faulty part must be inspected before it is issued' };
    partRequestsApi.getByOrderId.mockResolvedValue([pr]);
    partRequestsApi.updateItemUsage.mockResolvedValue({ ...pr.items[0], usageStatus: 'used' });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'COMPLETED', usageFrozen: true, approvedPartQuantities: {} }, global: { stubs } });
    await flushPromises();
    expect(wrapper.text()).toContain('Bảo hành');
    expect(wrapper.text()).not.toContain('Phát sinh khi sửa');
    expect(wrapper.text()).not.toContain('Warranty part');
    expect(wrapper.text()).not.toContain('Chưa được khách duyệt');
    const used = wrapper.findAll('button').find(b => b.text() === 'Đã dùng')!;
    expect(used.attributes('disabled')).toBeUndefined();
    await used.trigger('click');
    await flushPromises();
    expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith('pr-1', 'i-1', { usageStatus: 'used' });
    wrapper.unmount();
  });

  it('keeps a recorded warranty part and non-warranty parts of a completed order read-only', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([{ ...request('received', 'used'), requestType: 'warranty' }]);
    const done = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'COMPLETED', usageFrozen: true }, global: { stubs } });
    await flushPromises();
    expect(done.findAll('button').some(b => b.text() === 'Đã dùng')).toBe(false);
    done.unmount();
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    const repair = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'COMPLETED', usageFrozen: true }, global: { stubs } });
    await flushPromises();
    expect(repair.findAll('button').some(b => b.text() === 'Đã dùng')).toBe(false);
    repair.unmount();
  });

  it('keeps a person-written reason', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([{ ...request('requested'), reason: 'Nghi hỏng tụ quạt' }]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' }, global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="part-request-reason"]').text()).toContain('Nghi hỏng tụ quạt');
    wrapper.unmount();
  });

  it('sends whole quantities of at most 100 and drops the draft on cancel', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([]);
    partsCatalogApi.getCatalog.mockResolvedValue({ data: [{ id: 'p-1', name: 'Băng keo nhôm', sku: 'ACV035', sellingPrice: 25000 }], meta: { total: 1 } });
    partRequestsApi.createPreRepair.mockResolvedValue({ ...request('requested') });
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();
    const open = async () => {
      await wrapper.findAll('button').find(b => b.text().includes('Tạo yêu cầu linh kiện'))!.trigger('click');
      await wrapper.get('input[placeholder="Tên linh kiện, mã hoặc hãng"]').trigger('focus');
      await flushPromises();
      await wrapper.get('[data-testid="catalog-result"]').trigger('click');
    };
    await open();
    const qty = wrapper.get('[data-testid="part-request-qty"]');
    await qty.setValue('150');
    await qty.trigger('change');
    expect((qty.element as HTMLInputElement).value).toBe('100');
    await wrapper.findAll('button').find(b => b.text().includes('Thêm vào danh sách'))!.trigger('click');
    await wrapper.get('[data-testid="cancel-part-request-form"]').trigger('click');
    await open();
    await wrapper.get('[data-testid="part-request-qty"]').setValue('2.7');
    await wrapper.get('[data-testid="part-request-qty"]').trigger('change');
    await wrapper.findAll('button').find(b => b.text().includes('Thêm vào danh sách'))!.trigger('click');
    await wrapper.findAll('button').find(b => b.text().includes('Gửi yêu cầu tới Quản lý'))!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.createPreRepair).toHaveBeenCalledWith('so-1', expect.objectContaining({ items: [expect.objectContaining({ partCatalogId: 'p-1', quantity: 2 })] }));
    wrapper.unmount();
  });

  it('limits the handover code to what the server accepts', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('ready')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'EN_ROUTE' }, global: { stubs } });
    await flushPromises();
    await wrapper.findAll('button').find((button) => button.text().includes('Nhập mã bàn giao'))!.trigger('click');
    expect(wrapper.get('[data-testid="handover-code-input"]').attributes('maxlength')).toBe('128');
    wrapper.unmount();
  });

  it('lets technician cancel a requested pre-repair request and pre-fills previous parts to add more while ACCEPTED', async () => {
    const initial = {
      ...request('requested'),
      reason: 'Mang trước van xả',
      items: [{
        id: 'i-1',
        partRequestId: 'pr-1',
        partCatalogId: 'p-1',
        partSource: 'fixhome',
        partNameSnapshot: 'Van xả',
        quantity: 2,
        unitPriceSnapshot: 50000,
        usageStatus: 'pending',
        note: 'Loại chuẩn',
        createdAt: '',
        updatedAt: '',
      }],
    };
    let cancelled = false;
    partRequestsApi.getByOrderId.mockImplementation(async () => (cancelled ? [{ ...initial, status: 'cancelled' }] : [initial]));
    partRequestsApi.getWarehouseAllocation.mockResolvedValue({ partRequestId: 'pr-1', mode: 'warehouse', status: 'reserved' });
    partRequestsApi.cancel.mockImplementation(async () => {
      cancelled = true;
      return { ...initial, status: 'cancelled' };
    });
    partsCatalogApi.getCatalog.mockResolvedValue({
      data: [{ id: 'p-1', name: 'Van xả', sku: 'VX-01', sellingPrice: 50000 }],
      meta: { total: 1 },
    });

    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.get('[data-testid="pre-repair-active-notice"]').text()).toContain('chỉ giữ tối đa 1 phiếu linh kiện');
    await wrapper.get('[data-testid="modify-pre-repair-parts"]').trigger('click');
    expect(wrapper.get('[data-testid="confirm-modify-pre-repair-box"]').exists()).toBe(true);
    await wrapper.get('[data-testid="confirm-modify-pre-repair"]').trigger('click');
    await flushPromises();

    expect(partRequestsApi.cancel).toHaveBeenCalledWith('pr-1', expect.stringContaining('bổ sung linh kiện'));
    expect(wrapper.text()).toContain('Van xả');
    expect(wrapper.text()).toContain('Đã chọn 1 loại · 2 cái');
    expect(wrapper.get('input[placeholder="VD: Nghi hỏng bo mạch chính hoặc cảm biến nhiệt độ"]').element).toHaveProperty('value', 'Mang trước van xả');
    wrapper.unmount();
  });

  it('explains why a new pre-repair request cannot be added once parts are ready or received in ACCEPTED status', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([request('received')]);
    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();

    expect(wrapper.find('[data-testid="modify-pre-repair-parts"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="pre-repair-active-notice"]').text()).toContain('không thể tạo thêm phiếu mới trước khi xuất phát');
    expect(wrapper.get('[data-testid="pre-repair-active-notice"]').text()).toContain('Chi phí phát sinh');
    wrapper.unmount();
  });

  it('lists catalog items immediately on open and supports 1-tap add and inline quantity adjustment without input focus', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([]);
    partsCatalogApi.getCatalog.mockResolvedValue({
      data: [
        { id: 'p-1', name: 'Băng keo nhôm', sku: 'ACV035', sellingPrice: 25000, warrantyDays: 30 },
        { id: 'p-2', name: 'Tụ quạt dàn lạnh', sku: 'CAP-15', sellingPrice: 45000, warrantyDays: 90 },
      ],
      meta: { total: 2 },
    });
    partRequestsApi.createPreRepair.mockResolvedValue({ ...request('requested') });

    const wrapper = mount(TechnicianPartsSection, { props: { orderId: 'so-1', orderStatus: 'ACCEPTED' }, global: { stubs } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text().includes('Tạo yêu cầu linh kiện'))!.trigger('click');
    // Catalog items are visible immediately without focusing the search input.
    expect(wrapper.findAll('[data-testid="catalog-result"]')).toHaveLength(2);
    expect(wrapper.text()).toContain('Băng keo nhôm');
    expect(wrapper.text()).toContain('Tụ quạt dàn lạnh');

    // 1-tap quick add updates the selected list while keeping the catalog open for picking the next part.
    const quickAdds = wrapper.findAll('[data-testid="catalog-quick-add"]');
    await quickAdds[0]!.trigger('click');
    await quickAdds[1]!.trigger('click');
    expect(wrapper.findAll('[data-testid="catalog-result"]')).toHaveLength(2);
    expect(wrapper.get('[data-testid="selected-parts-summary"]').text()).toContain('Đã chọn 2 loại · 2 cái');

    await wrapper.findAll('button').find((b) => b.text().includes('Gửi yêu cầu tới Quản lý'))!.trigger('click');
    await flushPromises();
    expect(partRequestsApi.createPreRepair).toHaveBeenCalledWith('so-1', expect.objectContaining({
      items: [
        expect.objectContaining({ partCatalogId: 'p-1', quantity: 1 }),
        expect.objectContaining({ partCatalogId: 'p-2', quantity: 1 }),
      ],
    }));
    wrapper.unmount();
  });

  it('renders DeliveryTermsPanel for technician when an additional delivery request has shippingFee > 0', async () => {
    const reqId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    partRequestsApi.getByOrderId.mockResolvedValue([{
      ...request('requested'),
      id: reqId,
      requestType: 'additional',
      fulfillmentMethod: 'delivery',
      shippingFee: 35000,
      w3DeliveryStage: 'ENROLLED',
    }]);

    const wrapper = mount(TechnicianPartsSection, {
      props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' },
      global: {
        stubs: {
          ...stubs,
          DeliveryPhysicalPreview: true,
          DeliveryOperationsPanel: true,
          DeliveryTermsPanel: {
            props: ['requestId', 'shippingFee', 'audience', 'technicianId'],
            template: '<div data-testid="tech-delivery-terms-mounted" :data-req="requestId" :data-fee="shippingFee" :data-aud="audience" :data-tech="technicianId" />',
          },
        },
      },
    });
    await flushPromises();

    const terms = wrapper.get('[data-testid="tech-delivery-terms-mounted"]');
    expect(terms.attributes('data-req')).toBe(reqId);
    expect(terms.attributes('data-fee')).toBe('35000');
    expect(terms.attributes('data-aud')).toBe('technician');
    expect(terms.attributes('data-tech')).toBe('t-1');
    expect(wrapper.get('[data-testid="tech-delivery-flow-hint"]').text()).toContain('Quy trình giao qua ĐVVC');
    wrapper.unmount();
  });

  it('shows legacy non-additional delivery hint only for legacy W3 cohorts and shows simplified fee consent for new delivery requests', async () => {
    partRequestsApi.getByOrderId.mockResolvedValue([{
      ...request('requested'),
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      requestType: 'pre_repair',
      fulfillmentMethod: 'delivery',
      shippingFee: 0,
      w3DeliveryStage: 'ENROLLED',
    }, {
      ...request('requested'),
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      requestType: 'additional',
      fulfillmentMethod: 'delivery',
      shippingFee: 25000,
      deliveryFeeStatus: 'pending_consent',
      deliveryProposedShippingFee: 25000,
      deliveryShippingNote: 'Phí giao nhanh',
    }]);

    const wrapper = mount(TechnicianPartsSection, {
      props: { orderId: 'so-1', orderStatus: 'UNDER_REPAIR' },
      global: {
        stubs: {
          ...stubs,
          DeliveryPhysicalPreview: true,
          DeliveryOperationsPanel: true,
        },
      },
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="tech-delivery-non-additional-hint"]').text()).toContain('chưa có thao tác xác nhận giao nhận trực tuyến');
    const consentCard = wrapper.get('[data-testid="delivery-fee-consent-cccccccc-cccc-4ccc-8ccc-cccccccccccc"]');
    expect(consentCard.text()).toContain('Phí giao nhanh');
    expect(consentCard.find('[data-testid="delivery-fee-accept"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
