import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readAssignmentHistory,
  readCancellationCounts,
  readTechnicianAtCancel,
  technicianAtCancelView,
} from '../src/utils/cancellation-history';

// L02: the technician at cancel and the assignment history are read strictly; nothing is guessed.
const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: { get: mockGet },
}));
import { ordersApi } from '../src/api/orders.api';

describe('technicianAtCancel reading', () => {
  it('keeps a recorded technician with the times the server knows', () => {
    const value = readTechnicianAtCancel({
      status: 'recorded', assignmentId: 'as-1', technicianId: 'tech-1', technicianName: ' Thợ A ',
      assignedAt: '2026-12-20T01:00:00.000Z', unassignedAt: null,
    });
    expect(value).toEqual({
      status: 'recorded', assignmentId: 'as-1', technicianId: 'tech-1', technicianName: 'Thợ A',
      assignedAt: '2026-12-20T01:00:00.000Z', unassignedAt: null,
    });
    const view = technicianAtCancelView(value);
    expect(view.title).toBe('Thợ A');
    expect(view.detail).toMatch(/^Nhận /);
    expect(view.detail).not.toContain('Rời');
  });

  it('never names anyone for mismatch, none_at_cancel or not_recorded, even if a name is sent', () => {
    const mismatch = readTechnicianAtCancel({ status: 'mismatch', assignmentId: 'as-x', technicianName: 'Không được hiện' });
    expect(mismatch).toMatchObject({ status: 'mismatch', assignmentId: 'as-x', technicianName: null });
    expect(technicianAtCancelView(mismatch).title).toBe('Dữ liệu thợ không khớp đơn');
    // The server says mismatch both for another order's assignment and for one it cannot find: the line claims neither.
    expect(technicianAtCancelView(mismatch).detail).toBe('Bản ghi lúc huỷ không khớp với lượt nhận nào của đơn này');
    expect(technicianAtCancelView(mismatch).detail).not.toContain('đơn khác');
    const none = readTechnicianAtCancel({ status: 'none_at_cancel', technicianName: 'Không được hiện' });
    expect(technicianAtCancelView(none).title).toBe('Lúc huỷ không có thợ giữ đơn');
    expect(technicianAtCancelView(readTechnicianAtCancel({ status: 'not_recorded' })).title).toBe('Không có dữ liệu lịch sử');
  });

  it.each([undefined, null, {}, { status: 'RECORDED' }, { status: 'recorded' }, { status: 'guessed', technicianName: 'A' }])(
    'reads %j as no history', (raw) => {
      const value = readTechnicianAtCancel(raw);
      expect(value.status).toBe('not_recorded');
      expect(value.technicianName).toBeNull();
      expect(technicianAtCancelView(value).title).toBe('Không có dữ liệu lịch sử');
    },
  );

  it('shows a recorded holder without a name as such, never an id', () => {
    const view = technicianAtCancelView(readTechnicianAtCancel({ status: 'recorded', assignmentId: 'as-1', technicianId: 'tech-1' }));
    expect(view.title).toBe('Chưa có tên thợ');
    expect(view.detail).toBeNull();
  });
});

describe('cancellation counts', () => {
  const full = { all: 9, byActor: { customer: 4, technician: 3, service_manager: 2, admin: 0 }, boostReviewPending: 1 };

  it('keeps all counts, zero included', () => {
    expect(readCancellationCounts(full)).toEqual(full);
  });

  it.each([
    undefined,
    { ...full, all: '9' },
    { ...full, boostReviewPending: -1 },
    { ...full, byActor: { customer: 4, technician: 3, service_manager: 2 } },
  ])('drops a partial or wrong set %#', (raw) => {
    expect(readCancellationCounts(raw)).toBeNull();
  });
});

describe('assignment history reading', () => {
  it('sorts by assignedAt, keeps the current assignment only when it is listed', () => {
    const history = readAssignmentHistory({
      currentAssignmentId: 'as-2',
      assignments: [
        { id: 'as-2', technician: { id: 't2', fullName: 'Thợ B' }, assignedAt: '2026-12-21T01:00:00Z', unassignedAt: null, isActive: true },
        { id: 'as-1', technician: { id: 't1', fullName: 'Thợ A' }, assignedAt: '2026-12-20T01:00:00Z', unassignedAt: '2026-12-20T03:00:00Z', isActive: false },
        { technician: { id: 't3', fullName: 'Không có id' } },
      ],
      cancellations: [{ id: 'c1', actor: 'CUSTOMER', createdAt: '2026-12-20T03:00:00Z', assignmentAtCancel: { status: 'recorded', assignmentId: 'as-1' } }],
    });
    expect(history?.assignments.map((a) => a.id)).toEqual(['as-1', 'as-2']);
    expect(history?.currentAssignmentId).toBe('as-2');
    expect(history?.cancellations[0]).toMatchObject({ actor: 'customer', assignmentAtCancel: { status: 'recorded', assignmentId: 'as-1' } });
    expect(readAssignmentHistory({ currentAssignmentId: 'ghost', assignments: [] })?.currentAssignmentId).toBeNull();
    expect(readAssignmentHistory({ assignments: 'x' })).toBeNull();
  });
});

describe('orders API (L02)', () => {
  beforeEach(() => mockGet.mockReset());

  it('sends the actor or boostPending filter with the names the server takes and reads meta.counts', async () => {
    const counts = { all: 3, byActor: { customer: 1, technician: 1, service_manager: 1, admin: 0 }, boostReviewPending: 0 };
    mockGet.mockResolvedValue({ data: { data: [{ id: 'c1', technicianAtCancel: { status: 'none_at_cancel' } }, { id: 'c2' }], meta: { total: 2, counts } } });
    const page = await ordersApi.getCancellationsPage(1, 20, { actor: 'technician' });
    expect(mockGet).toHaveBeenLastCalledWith('/cancellations', { params: { page: 1, pageSize: 20, actor: 'technician' } });
    expect(page.counts).toEqual(counts);
    expect(page.items.map((row) => row.technicianAtCancel?.status)).toEqual(['none_at_cancel', 'not_recorded']);
    await ordersApi.getCancellationsPage(2, 20, { boostPending: true });
    expect(mockGet).toHaveBeenLastCalledWith('/cancellations', { params: { page: 2, pageSize: 20, boostPending: 'true' } });
  });

  it('has no counts when the server sends none', async () => {
    mockGet.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    expect((await ordersApi.getCancellationsPage(1, 20)).counts).toBeNull();
  });

  it('reads the assignment history and rejects an unreadable answer', async () => {
    mockGet.mockResolvedValue({ data: { data: { currentAssignmentId: null, assignments: [], cancellations: [] } } });
    await expect(ordersApi.getAssignmentHistory('order-1')).resolves.toEqual({ currentAssignmentId: null, assignments: [], cancellations: [] });
    expect(mockGet).toHaveBeenLastCalledWith('/service-orders/order-1/assignment-history');
    mockGet.mockResolvedValue({ data: { data: null } });
    await expect(ordersApi.getAssignmentHistory('order-1')).rejects.toThrow();
  });
});
