// tests/notifications.spec.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { ordersApi, type ServiceOrderItem } from '../src/api/orders.api';
import { supportCasesApi, type MySupportCase } from '../src/api/support-cases.api';
import { customerNotificationPath, getNotificationCategory, resolveCustomerNotificationPath, resolveTechnicianSupportPath, type NotificationItem } from '../src/api/notifications.api';
import { useNotificationsStore } from '../src/stores/notifications.store';
import apiClient from '../src/api/client';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import NotificationBellDropdown from '../src/components/notifications/NotificationBellDropdown.vue';
import NotificationSemanticIcon from '../src/components/notifications/NotificationSemanticIcon.vue';

describe('Notification bell accessibility', () => {
  it('exposes notification buttons and restores bell focus when dismissed with Escape', async () => {
    vi.restoreAllMocks();
    const pinia = createPinia();
    setActivePinia(pinia);
    const store = useNotificationsStore();
    vi.spyOn(store, 'startPolling').mockImplementation(() => undefined);
    vi.spyOn(store, 'fetchNotifications').mockResolvedValue(undefined);
    store.notifications = [{ id: 'ready', userId: 'u1', type: 'PART_REQUEST_READY', title: 'Máy 2 có linh kiện', message: 'Linh kiện sẵn sàng nhận', isRead: false, createdAt: '2026-10-23T10:00:00Z', referenceId: 'part-2', referenceType: 'part_request' }];
    store.unreadCount = 1;
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] });
    const wrapper = mount(NotificationBellDropdown, { attachTo: document.body, global: { plugins: [pinia, router] } });
    try {
      const bell = wrapper.get('#fixhome-global-bell-btn');
      expect(bell.attributes('aria-label')).toContain('1 chưa đọc');
      await bell.trigger('click');
      await flushPromises();
      expect(bell.attributes('aria-expanded')).toBe('true');
      const panel = wrapper.get('#fixhome-notifications-panel');
      expect(panel.attributes('role')).toBe('region');
      const item = panel.findAll('button').find((button) => button.text().includes('Máy 2 có linh kiện'))!;
      expect(item.text()).toContain('Xem chi tiết');
      await item.trigger('keydown', { key: 'Escape' });
      expect(bell.attributes('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(bell.element);
    } finally {
      wrapper.unmount();
    }
  });
});

describe('Notification Categorization', () => {
  it('identifies technician notifications correctly', () => {
    const item: NotificationItem = {
      id: '1',
      userId: 'u1',
      title: 'Kỹ thuật viên đang di chuyển',
      message: 'Kỹ thuật viên đang trên đường đến nhà bạn',
      type: 'TECHNICIAN_EN_ROUTE',
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    const cat = getNotificationCategory(item);
    expect(cat.category).toBe('TECHNICIAN');
    expect(cat.label).toBe('Kỹ thuật viên');
  });

  it('identifies service manager notifications correctly', () => {
    const item: NotificationItem = {
      id: '2',
      userId: 'u1',
      title: 'Quản lý dịch vụ đã điều phối thợ',
      message: 'Đơn hàng của bạn đã có thợ phụ trách',
      type: 'SM_ORDER_UPDATE',
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    const cat = getNotificationCategory(item);
    expect(cat.category).toBe('SERVICE_MANAGER');
    expect(cat.label).toBe('Quản lý dịch vụ');
  });

  it('identifies admin notifications correctly', () => {
    const item: NotificationItem = {
      id: '3',
      userId: 'u1',
      title: 'Thông báo từ Ban Quản Trị FixHome',
      message: 'Hệ thống bảo trì định kỳ',
      type: 'ADMIN_ANNOUNCEMENT',
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    const cat = getNotificationCategory(item);
    expect(cat.category).toBe('ADMIN');
    expect(cat.label).toBe('FixHome');
  });
});

describe('useNotificationsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  it('updates unreadCount and marks notifications as read', async () => {
    const store = useNotificationsStore();
    store.notifications = [
      {
        id: 'n1',
        userId: 'u1',
        title: 'Thợ đã đến',
        message: 'Thợ đã có mặt',
        type: 'TECHNICIAN_ARRIVED',
        isRead: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'n2',
        userId: 'u1',
        title: 'Hoàn thành',
        message: 'Đã xong',
        type: 'COMPLETION_REQUESTED',
        isRead: false,
        createdAt: new Date().toISOString(),
      },
    ];
    store.unreadCount = 2;

    vi.spyOn(apiClient, 'patch').mockResolvedValue({
      data: { id: 'n1', isRead: true },
    });

    await store.markAsRead('n1');
    expect(store.notifications[0].isRead).toBe(true);
    expect(store.unreadCount).toBe(1);

    vi.spyOn(apiClient, 'patch').mockResolvedValue({
      data: { affected: 1 },
    });

    await store.markAllAsRead();
    expect(store.notifications[1].isRead).toBe(true);
    expect(store.unreadCount).toBe(0);
  });
});

describe('Departure warning and matching exhausted notifications', () => {
  const base = { userId: 'u1', isRead: false, createdAt: '2026-10-07T08:00:00Z' };

  it('shows a technician who has not left as a red warning that opens the order', () => {
    const item: NotificationItem = {
      ...base,
      id: 'n1',
      title: 'Kỹ thuật viên chưa xuất phát',
      message: 'Kỹ thuật viên của đơn #FH-1 chưa xuất phát.',
      type: 'ORDER_DEPARTURE_WARNING',
      referenceId: 'order-1',
      referenceType: 'SERVICE_ORDER',
    };
    const cat = getNotificationCategory(item);
    expect(cat.severity).toBe('error');
    expect(cat.eventLabel).toBe('Chưa xuất phát');
    expect(cat.iconColorClass).toContain('danger');
    expect(customerNotificationPath(item)).toBe('/app/orders/order-1');
  });

  it('sends the customer to pick other technicians when nobody accepted', () => {
    const item: NotificationItem = {
      ...base,
      id: 'n2',
      title: 'Chưa có kỹ thuật viên nhận lời mời',
      message: 'Các kỹ thuật viên bạn chọn đều chưa nhận lời mời.',
      type: 'BOOKING_MATCHING_EXHAUSTED',
      referenceId: 'booking-1',
      referenceType: 'BOOKING',
    };
    const cat = getNotificationCategory(item);
    expect(cat.eventLabel).toBe('Chọn kỹ thuật viên khác');
    expect(cat.severity).toBe('warning');
    expect(customerNotificationPath(item)).toBe('/app/bookings/booking-1/candidates');
  });

  it('sends the customer to choose another technician when theirs could not make it (PO 20/10/2026)', () => {
    const item: NotificationItem = { ...base, id: 'n-released', type: 'TECHNICIAN_RELEASED', referenceType: 'BOOKING', referenceId: 'booking-9' };
    expect(customerNotificationPath(item)).toBe('/app/bookings/booking-9/candidates?released=1');
  });

  it('keeps the usual destinations for other notifications', () => {
    const booking = { ...base, id: 'n3', title: 'x', message: 'x', type: 'BOOKING_CREATED', referenceId: 'b2', referenceType: 'BOOKING' };
    const order = { ...base, id: 'n4', title: 'x', message: 'x', type: 'ORDER_COMPLETED', referenceId: 'o2', referenceType: 'SERVICE_ORDER' };
    expect(customerNotificationPath(booking)).toBe('/app/bookings/b2');
    expect(customerNotificationPath(order)).toBe('/app/orders/o2');
    expect(customerNotificationPath({ ...order, referenceId: null })).toBeNull();
  });

  it.each(['VISIT_GROUP', 'visit_group'])('opens the parent visit for a cash signal with reference %s', async referenceType => {
    const item: NotificationItem = { ...base, id: 'visit-cash', title: 'Xác nhận tiền mặt', message: '', type: 'VISIT_CASH_DECLARED', referenceType, referenceId: 'visit-1' };
    expect(customerNotificationPath(item)).toBe('/app/visits/visit-1');
    await expect(resolveCustomerNotificationPath(item)).resolves.toBe('/app/visits/visit-1');
    expect(customerNotificationPath({ ...item, referenceId: null })).toBeNull();
  });

  it.each([
    ['VISIT_DEPARTURE_NEEDS_REVIEW', 'Cần kiểm tra lượt sửa'],
    ['TECHNICIAN_DELAY_NOTICE', 'Kỹ thuật viên báo trễ'],
  ])('shows %s as a warning with its own label', (type, label) => {
    const meta = getNotificationCategory({ ...base, id: type, type, title: '', message: '', referenceType: 'SERVICE_ORDER', referenceId: 'order-1' });
    expect(meta).toMatchObject({ severity: 'warning', eventLabel: label });
  });

  it('opens the order named by the customer own support case, never the case id', async () => {
    const item: NotificationItem = { ...base, id: 'case-event', title: '', message: '', type: 'MANAGER_RESOLVE_INTERRUPTION', referenceType: 'SUPPORT_CASE', referenceId: 'case-1' };
    expect(customerNotificationPath(item)).toBeNull();
    const read = vi.spyOn(supportCasesApi, 'getMine');
    const found = (change: object) => read.mockResolvedValueOnce({ id: 'case-1', serviceOrderId: 'order-9', bookingId: 'booking-9', ...change } as MySupportCase);
    found({});
    await expect(resolveCustomerNotificationPath(item)).resolves.toBe('/app/orders/order-9?supportCaseId=case-1#order-support');
    found({ serviceOrderId: null });
    await expect(resolveCustomerNotificationPath(item)).resolves.toBe('/app/bookings/booking-9?supportCaseId=case-1#order-support');
    // N01: a case about no order opens in the "Hỗ trợ FixHome" tab of Messages.
    found({ serviceOrderId: null, bookingId: null });
    await expect(resolveCustomerNotificationPath(item)).resolves.toBe('/app/messages?tab=support&caseId=case-1');
    found({ id: 'another-case' });
    await expect(resolveCustomerNotificationPath(item)).resolves.toBeNull();
    read.mockRejectedValueOnce(new Error('forbidden'));
    await expect(resolveCustomerNotificationPath(item)).resolves.toBeNull();
    read.mockRestore();
  });

  it('N01: opens a technician case about no job in the "Hỗ trợ FixHome" tab, the job otherwise', async () => {
    const item: NotificationItem = { ...base, id: 'case-event', title: '', message: '', type: 'SUPPORT_CASE_UPDATED', referenceType: 'SUPPORT_CASE', referenceId: 'case-1' };
    const read = vi.spyOn(supportCasesApi, 'getMine');
    const job = vi.spyOn(ordersApi, 'getTechnicianOrder').mockResolvedValueOnce({ id: 'order-9', status: 'under_repair' } as ServiceOrderItem);
    read.mockResolvedValueOnce({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
    await expect(resolveTechnicianSupportPath(item)).resolves.toBe('/tech/jobs/order-9?supportCaseId=case-1#order-support');
    read.mockResolvedValueOnce({ id: 'case-1', serviceOrderId: null, bookingId: null } as MySupportCase);
    await expect(resolveTechnicianSupportPath(item)).resolves.toBe('/tech/messages?tab=support&caseId=case-1');
    read.mockRejectedValueOnce(new Error('not found'));
    await expect(resolveTechnicianSupportPath(item)).resolves.toBeNull();
    expect(job).toHaveBeenCalledTimes(1);
    job.mockRestore();
    read.mockRestore();
  });

  it('uses only the VisitGroup reference for its new route and keeps the ID in one path segment', () => {
    const item: NotificationItem = { ...base, id: 'group-event', type: 'VISIT_CASH_DECLARED', title: '', message: '', referenceType: 'VISIT_GROUP', referenceId: 'visit/other?query=1#fragment' };
    expect(customerNotificationPath(item)).toBe('/app/visits/visit%2Fother%3Fquery%3D1%23fragment');
    expect(customerNotificationPath({ ...item, referenceType: 'SERVICE_ORDER', referenceId: 'order-1' })).toBe('/app/orders/order-1');
    expect(customerNotificationPath({ ...item, type: 'OTHER_GROUP_EVENT', referenceId: 'visit-1' })).toBe('/app/visits/visit-1');
  });

});

describe('NotificationSemanticIcon', () => {
  const base: NotificationItem = {
    id: 'n1',
    userId: 'u1',
    title: 'Thông báo',
    message: 'Nội dung',
    type: 'ORDER_COMPLETED',
    isRead: false,
    createdAt: '2026-10-07T08:00:00Z',
  };

  it('renders semantic surface tones and status micro-badges without outer border clutter', () => {
    const approved = mount(NotificationSemanticIcon, {
      props: { item: { ...base, type: 'QUOTATION_APPROVED', title: 'Báo giá đã được duyệt' } },
    });
    expect(approved.classes()).toContain('bg-success-50');
    expect(approved.classes()).not.toContain('border');
    expect(approved.html()).toContain('bg-success-600');
    approved.unmount();

    const rejected = mount(NotificationSemanticIcon, {
      props: { item: { ...base, type: 'ADDITIONAL_COST_REJECTED', title: 'Từ chối chi phí phát sinh' } },
    });
    expect(rejected.classes()).toContain('bg-danger-50');
    expect(rejected.html()).toContain('bg-danger-600');
    rejected.unmount();

    const readDimmed = mount(NotificationSemanticIcon, {
      props: { item: { ...base, isRead: true }, dimWhenRead: true },
    });
    expect(readDimmed.classes()).toContain('opacity-70');
    readDimmed.unmount();
  });
});
