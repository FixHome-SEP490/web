import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PartReturnReviewModal from '../src/components/console/PartReturnReviewModal.vue';
import AdminPartReturnsPage from '../src/pages/console/admin/AdminPartReturnsPage.vue';
import { useAuthStore } from '../src/stores/auth';

const mockGet = vi.hoisted(() => vi.fn());
const mockPost = vi.hoisted(() => vi.fn());
const mockToastSuccess = vi.hoisted(() => vi.fn());

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return {
    ...actual,
    default: {
      get: (...args: unknown[]) => mockGet(...args),
      post: (...args: unknown[]) => mockPost(...args),
    },
  };
});

vi.mock('vue-sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: vi.fn(),
  },
}));

describe('Lightweight Part Return Console UI', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const auth = useAuthStore();
    auth.user = { id: 'admin-1', role: 'ADMIN', fullName: 'Admin FixHome', email: 'admin@fixhome.vn' } as never;
    mockGet.mockReset();
    mockPost.mockReset();
    mockToastSuccess.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('requires mandatory rejectionReason when SM rejects or partially accepts return', async () => {
    mockPost.mockResolvedValue({
      data: {
        data: {
          id: 'rr-1',
          status: 'PARTIALLY_ACCEPTED',
          declaredQty: 3,
          acceptedQty: 2,
          rejectedQty: 1,
        },
      },
    });

    const wrapper = mount(PartReturnReviewModal, {
      props: {
        isOpen: true,
        requestRow: {
          id: 'rr-1',
          custodyId: 'c-1',
          serviceOrderId: 'o-1',
          partRequestId: 'pr-1',
          partRequestCode: 'PR-12345678',
          partRequestItemId: 'pri-1',
          warehouseId: 'wh-1',
          warehouseName: 'Kho Trung Tâm',
          technicianId: 'tech-1',
          technicianName: 'Thợ A',
          technicianPhone: '0909123456',
          partNameSnapshot: 'Van tiết lưu',
          issuedQty: 5,
          usedQty: 2,
          returnDueQty: 3,
          declaredQty: 3,
          acceptedQty: 0,
          rejectedQty: 0,
          status: 'PENDING',
          condition: 'GOOD',
          rejectionReason: null,
          technicianNote: null,
          reviewNote: null,
          evidenceUrls: [],
          reviewedByUserId: null,
          reviewedByName: null,
          reviewedAt: null,
          createdAt: new Date().toISOString(),
          custodyOutstandingQty: 3,
          custodyVersion: 0,
          returnDueAt: null,
          isOverdue: false,
        },
      },
    });

    expect(wrapper.text()).toContain('không tự động cập nhật tồn kho');

    // Switch to partial accept
    const partialBtn = wrapper.findAll('button').find((b) => b.text().includes('Nhận một phần'));
    expect(partialBtn).toBeTruthy();
    await partialBtn!.trigger('click');
    await flushPromises();

    // Try submit without reason -> validation blocks POST
    const submitBtn = wrapper.findAll('button').find((b) => b.text().includes('Xác nhận kết quả'));
    await submitBtn!.trigger('click');
    expect(mockPost).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Vui lòng nhập lý do từ chối hoặc chênh lệch');

    // Fill reason & submit
    await wrapper.find('#review-rejection-reason').setValue('1 cái bị gãy chân');
    await submitBtn!.trigger('click');
    await flushPromises();

    expect(mockPost).toHaveBeenCalledWith(
      '/part-returns/requests/rr-1/review',
      expect.objectContaining({
        acceptedQty: 2,
        rejectionReason: '1 cái bị gãy chân',
      }),
    );
    expect(wrapper.emitted('reviewed')).toBeTruthy();
    wrapper.unmount();
  });

  it('allows Admin to inspect all-warehouse return history and violations without operating warehouse stock', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/warehouses') {
        return {
          data: {
            success: true,
            data: [
              { id: 'wh-1', name: 'Kho Quận 1', address: null, status: 'active', responsibleUserId: 'sm-1', createdAt: '', updatedAt: '' },
              { id: 'wh-2', name: 'Kho Thủ Đức', address: null, status: 'active', responsibleUserId: 'sm-2', createdAt: '', updatedAt: '' },
            ],
          },
        };
      }
      if (url === '/part-returns/requests') {
        return {
          data: {
            data: [
              {
                id: 'rr-1',
                custodyId: 'c-1',
                serviceOrderId: 'o-1',
                partRequestId: 'pr-1',
                partRequestCode: 'PR-AAA11111',
                partRequestItemId: 'pri-1',
                warehouseId: 'wh-2',
                warehouseName: 'Kho Thủ Đức',
                technicianId: 'tech-2',
                technicianName: 'Trần Văn B',
                technicianPhone: '0911222333',
                partNameSnapshot: 'Bo mạch inverter',
                issuedQty: 2,
                usedQty: 0,
                returnDueQty: 2,
                declaredQty: 2,
                acceptedQty: 0,
                rejectedQty: 2,
                status: 'REJECTED',
                condition: 'DAMAGED',
                rejectionReason: 'Bo mạch bị cháy nổ',
                technicianNote: null,
                reviewNote: null,
                evidenceUrls: [],
                reviewedByUserId: 'sm-2',
                reviewedByName: 'SM Thủ Đức',
                reviewedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
                custodyOutstandingQty: 2,
                custodyVersion: 1,
                returnDueAt: null,
                isOverdue: true,
              },
            ],
            meta: {
              total: 1,
              page: 1,
              pageSize: 20,
              summary: { pendingCount: 0, acceptedCount: 0, partiallyAcceptedCount: 0, rejectedCount: 1 },
            },
          },
        };
      }
      if (url === '/part-returns/violations') {
        return {
          data: {
            data: [
              {
                id: 'v-1',
                custodyId: 'c-1',
                serviceOrderId: 'o-1',
                partRequestId: 'pr-1',
                partRequestCode: 'PR-AAA11111',
                partRequestItemId: 'pri-1',
                warehouseId: 'wh-2',
                warehouseName: 'Kho Thủ Đức',
                technicianId: 'tech-2',
                technicianName: 'Trần Văn B',
                technicianPhone: '0911222333',
                partNameSnapshot: 'Bo mạch inverter',
                outstandingQtySnapshot: 2,
                currentOutstandingQty: 2,
                issuedQty: 2,
                usedQty: 0,
                managerAcceptedQty: 0,
                compensatedQty: 0,
                custodyVersion: 1,
                dueAt: new Date().toISOString(),
                status: 'OPEN',
                resolutionType: null,
                resolvedAt: null,
                resolvedByUserId: null,
                resolvedByName: null,
                resolutionReason: null,
                evidenceUrls: [],
                createdAt: new Date().toISOString(),
              },
            ],
            meta: { total: 1, page: 1, pageSize: 20, summary: { openCount: 1, resolvedCount: 0, waivedCount: 0 } },
          },
        };
      }
      return { data: { data: [] } };
    });

    const wrapper = mount(AdminPartReturnsPage);
    await flushPromises();

    expect(wrapper.text()).toContain('Tất cả kho (2)');
    expect(wrapper.text()).toContain('Bo mạch inverter');
    expect(wrapper.text()).toContain('Bo mạch bị cháy nổ');
    expect(wrapper.text()).toContain('SM Thủ Đức');
    // Admin does not see SM's operational review button
    expect(wrapper.text()).not.toContain('Kiểm tra & xác nhận');

    // Switch to Violations tab
    const violTab = wrapper.findAll('[role="tab"]').find((t) => t.text().includes('Vi phạm & Bồi hoàn'));
    expect(violTab).toBeTruthy();
    await violTab!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Cập nhật bồi hoàn');
    wrapper.unmount();
  });
});
