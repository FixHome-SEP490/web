import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

const { partRequestsApi, warehousesApi, ordersApi, auth, socket, resync } = vi.hoisted(() => ({
  partRequestsApi: {
    getPendingReturns: vi.fn(),
    getLegacyManualReview: vi.fn(),
    getReturnRequests: vi.fn(),
    getPartReturnViolations: vi.fn(),
    getAll: vi.fn(),
    getWarehouseAllocation: vi.fn(),
  },
  warehousesApi: { list: vi.fn() },
  ordersApi: { getOrder: vi.fn() },
  auth: { hasRole: vi.fn(() => true) },
  socket: new Set<{ onNotificationNew?: (event: { type: string }) => void }>(),
  resync: new Set<() => void>(),
}));

vi.mock('../src/api/part-requests.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/part-requests.api')>()),
  partRequestsApi,
}));
vi.mock('../src/api/warehouses.api', () => ({ warehousesApi }));
vi.mock('../src/api/orders.api', () => ({ ordersApi }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => auth }));
vi.mock('../src/services/live-updates', () => ({
  onResync: (fn: () => void) => {
    resync.add(fn);
    return () => resync.delete(fn);
  },
}));
vi.mock('../src/services/order-change-bus', () => ({
  eventsTouch: () => true,
  onAnyOrderChange: () => () => undefined,
}));
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handler: { onNotificationNew?: (event: { type: string }) => void }) => {
      socket.add(handler);
      return () => socket.delete(handler);
    },
  },
}));

import ConsolePartReturnsPage from '../src/pages/console/ConsolePartReturnsPage.vue';

enableAutoUnmount(afterEach);

const stubs = {
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  PartReturnProcessModal: true,
  PartReturnReviewModal: true,
  FaultyReceiveModal: true,
  ManufacturerResultModal: true,
  FhConfirmDialog: true,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  auth.hasRole.mockReturnValue(true);
  socket.clear();
  resync.clear();
  warehousesApi.list.mockResolvedValue([]);
  ordersApi.getOrder.mockResolvedValue(null);
  partRequestsApi.getWarehouseAllocation.mockResolvedValue({ mode: 'warehouse' });
  partRequestsApi.getPendingReturns.mockResolvedValue([
    {
      id: 'c-1',
      orderId: 'so-1',
      partRequestId: 'pr-1',
      partRequestItemId: 'i-1',
      technicianId: 't-1',
      technicianName: 'Nguyễn Văn Thợ',
      partNameSnapshot: 'Van xả',
      issuedQty: 3,
      usedQty: 1,
      returnDueQty: 2,
      declaredQty: 2,
      managerAcceptedQty: 0,
      outstandingQty: 2,
      version: 1,
      warehouseAllocated: true,
      returnStatus: 'declared',
      handedOverAt: '2026-12-01T09:00:00Z',
    },
  ]);
  partRequestsApi.getLegacyManualReview.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20 });
  partRequestsApi.getReturnRequests.mockResolvedValue({
    data: [
      {
        id: 'req-1',
        partRequestId: 'pr-1',
        partRequestCode: 'PR-PR-1',
        partNameSnapshot: 'Van xả',
        technicianId: 't-1',
        technicianName: 'Nguyễn Văn Thợ',
        issuedQty: 3,
        usedQty: 1,
        returnDueQty: 2,
        declaredQty: 2,
        acceptedQty: 0,
        rejectedQty: 0,
        status: 'PENDING',
        createdAt: '2026-12-01T09:00:00Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
    summary: { pendingCount: 1, acceptedCount: 2, partiallyAcceptedCount: 0, rejectedCount: 0 },
  });
  partRequestsApi.getPartReturnViolations.mockResolvedValue({
    data: [
      {
        id: 'viol-1',
        custodyId: 'c-1',
        serviceOrderId: 'so-1',
        partRequestId: 'pr-1',
        partRequestCode: 'PR-PR-1',
        technicianId: 't-1',
        technicianName: 'Nguyễn Văn Thợ',
        partNameSnapshot: 'Tụ điện',
        outstandingQtySnapshot: 1,
        currentOutstandingQty: 1,
        dueAt: '2026-12-01T09:00:00Z',
        status: 'OPEN',
        createdAt: '2026-12-01T09:00:00Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
    summary: { openCount: 1, resolvedCount: 3, waivedCount: 1 },
  });
  partRequestsApi.getAll.mockResolvedValue({
    data: [
      {
        id: 'pr-faulty',
        serviceOrderId: 'so-1',
        technicianId: 't-1',
        requestType: 'warranty',
        fulfillmentMethod: 'pickup',
        status: 'received',
        shippingFee: 0,
        createdAt: '2026-12-01T09:00:00Z',
        faultyReturnDueAt: '2099-01-01T00:00:00Z',
        items: [
          {
            id: 'fi-1',
            partRequestId: 'pr-faulty',
            partSource: 'fixhome',
            partNameSnapshot: 'Bo mạch',
            quantity: 2,
            unitPriceSnapshot: 400000,
            usageStatus: 'pending',
            faultyStatus: 'awaiting',
            faultyReceivedQty: 0,
          },
        ],
      },
    ],
    total: 1,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ConsolePartReturnsPage 4-tab UI sync and state preservation', () => {
  it('keeps the single page header visible across all 4 tabs and preserves visited tabs without re-fetching', async () => {
    const wrapper = mount(ConsolePartReturnsPage, { global: { stubs } });
    await flushPromises();

    // Header rendered once at page level above tabs
    expect(wrapper.findAll('h1')).toHaveLength(1);
    expect(wrapper.get('h1').text()).toBe('Hoàn trả linh kiện');

    const tabButtons = wrapper.findAll('[role="tab"]');
    expect(tabButtons).toHaveLength(4);

    // Seed counts ran once on mount (pageSize: 1)
    const initialRequestsCalls = partRequestsApi.getReturnRequests.mock.calls.length;
    const initialViolationsCalls = partRequestsApi.getPartReturnViolations.mock.calls.length;
    expect(partRequestsApi.getAll).not.toHaveBeenCalled();

    // Switch to Tab 2 (requests) -> first visit mounts and fetches once
    await tabButtons[1].trigger('click');
    await flushPromises();
    expect(partRequestsApi.getReturnRequests).toHaveBeenCalledTimes(initialRequestsCalls + 1);
    expect(wrapper.get('h1').text()).toBe('Hoàn trả linh kiện');

    // Switch to Tab 3 (violations) -> first visit mounts and fetches once
    await tabButtons[2].trigger('click');
    await flushPromises();
    expect(partRequestsApi.getPartReturnViolations).toHaveBeenCalledTimes(initialViolationsCalls + 1);
    expect(wrapper.get('h1').text()).toBe('Hoàn trả linh kiện');

    // Switch to Tab 4 (faulty) -> first visit mounts and fetches once
    await tabButtons[3].trigger('click');
    await flushPromises();
    expect(partRequestsApi.getAll).toHaveBeenCalledTimes(1);

    // Revisit Tab 2 and Tab 1 -> NO additional fetches (state preserved via v-show)
    await tabButtons[1].trigger('click');
    await flushPromises();
    await tabButtons[0].trigger('click');
    await flushPromises();
    expect(partRequestsApi.getReturnRequests).toHaveBeenCalledTimes(initialRequestsCalls + 1);
    expect(partRequestsApi.getPartReturnViolations).toHaveBeenCalledTimes(initialViolationsCalls + 1);
    expect(partRequestsApi.getAll).toHaveBeenCalledTimes(1);
    expect(partRequestsApi.getPendingReturns).toHaveBeenCalledTimes(1);
  });

  it('synchronizes interactive stat cards with status filters on all 4 tabs and keeps rows visible during SWR refresh', async () => {
    const wrapper = mount(ConsolePartReturnsPage, { global: { stubs } });
    await flushPromises();

    const tabButtons = wrapper.findAll('[role="tab"]');

    // Tab 2: clicking "Chờ SM xác nhận" toggles statusFilter to PENDING and syncs select
    await tabButtons[1].trigger('click');
    await flushPromises();

    const pendingRequestsRefresh = deferred<Awaited<ReturnType<typeof partRequestsApi.getReturnRequests>>>();
    partRequestsApi.getReturnRequests.mockReturnValueOnce(pendingRequestsRefresh.promise);

    const pendingStatBtn = wrapper.findAll('button[data-stat-card]').find((b) => b.text().includes('Chờ SM xác nhận'))!;
    await pendingStatBtn.trigger('click');
    await flushPromises();

    expect(pendingStatBtn.attributes('aria-pressed')).toBe('true');
    // Existing row remains on screen while SWR refresh is in flight (no skeleton wipe)
    expect(wrapper.text()).toContain('PR-PR-1');
    expect(partRequestsApi.getReturnRequests).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PENDING' }));

    pendingRequestsRefresh.resolve({
      data: [],
      total: 0,
      page: 1,
      pageSize: 20,
      summary: { pendingCount: 1, acceptedCount: 2, partiallyAcceptedCount: 0, rejectedCount: 0 },
    });
    await flushPromises();

    // Tab 3: 4 interactive stat cards including "Tổng vi phạm" & click "Đang vi phạm"
    await tabButtons[2].trigger('click');
    await flushPromises();
    const openViolBtn = wrapper.findAll('button[data-stat-card]').find((b) => b.text().includes('Đang vi phạm'))!;
    await openViolBtn.trigger('click');
    await flushPromises();
    expect(openViolBtn.attributes('aria-pressed')).toBe('true');
    expect(partRequestsApi.getPartReturnViolations).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'OPEN' }));

    // Tab 4: FaultyPartsBoard uses ConsoleStatCard interactive filters synced with its select
    await tabButtons[3].trigger('click');
    await flushPromises();
    const waitingFaultyBtn = wrapper.findAll('button[data-stat-card]').find((b) => b.text().includes('Chờ xác nhận nhận'))!;
    await waitingFaultyBtn.trigger('click');
    expect(waitingFaultyBtn.attributes('aria-pressed')).toBe('true');
    const faultySelect = wrapper.get('select[aria-label="Lọc trạng thái linh kiện hỏng"]');
    expect((faultySelect.element as HTMLSelectElement).value).toBe('waiting');
  });

  it('defers background refresh on hidden tabs until reactivated', async () => {
    const wrapper = mount(ConsolePartReturnsPage, { global: { stubs } });
    await flushPromises();
    const tabButtons = wrapper.findAll('[role="tab"]');

    // Visit Tab 2 once so it stays alive behind v-show
    await tabButtons[1].trigger('click');
    await flushPromises();
    const callsBeforeHide = partRequestsApi.getReturnRequests.mock.calls.length;

    // Switch back to Tab 1
    await tabButtons[0].trigger('click');
    await flushPromises();

    // Notification arrives while Tab 2 is hidden -> only active Tab 1 refreshes now
    socket.forEach((handler) => handler.onNotificationNew?.({ type: 'PART_RETURN_DECLARED' }));
    await vi.advanceTimersByTimeAsync(200);
    await flushPromises();
    expect(partRequestsApi.getPendingReturns).toHaveBeenCalledTimes(2);
    expect(partRequestsApi.getReturnRequests).toHaveBeenCalledTimes(callsBeforeHide);

    // Return to Tab 2 -> deferred dirty refresh runs smoothly once
    await tabButtons[1].trigger('click');
    await vi.advanceTimersByTimeAsync(200);
    await flushPromises();
    expect(partRequestsApi.getReturnRequests).toHaveBeenCalledTimes(callsBeforeHide + 1);
  });
});
