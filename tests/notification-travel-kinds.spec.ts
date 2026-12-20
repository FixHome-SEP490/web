// Fixed bug: CHECKIN_REMINDER ("Bạn đã đến nơi?") was shown as "Kỹ thuật viên đã đến" because of its title.
// TECHNICIAN_NEARBY and CHECKIN_REMINDER now have their own look, as on mobile. NOT RUN in this change.
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { getNotificationCategory, type NotificationItem } from '../src/api/notifications.api';
import NotificationSemanticIcon from '../src/components/notifications/NotificationSemanticIcon.vue';

const base: NotificationItem = {
  id: 'n1', userId: 'u1', title: 'Thông báo', message: 'Nội dung', type: 'ORDER_COMPLETED', isRead: false,
  createdAt: '2026-12-18T08:00:00Z', referenceType: 'SERVICE_ORDER', referenceId: 'o1',
} as NotificationItem;

describe('travel notification kinds', () => {
  it('reads the check-in reminder as a reminder, not as an arrival', () => {
    const item = { ...base, type: 'CHECKIN_REMINDER', title: 'Bạn đã đến nơi?', message: 'Mở đơn để check-in khi đã tới nhà khách.' };
    const meta = getNotificationCategory(item);
    expect(meta.eventLabel).toBe('Nhắc check-in');
    expect(meta.severity).toBe('warning');
    const icon = mount(NotificationSemanticIcon, { props: { item } });
    expect(icon.html()).not.toContain('lucide-map-pin-check');
    expect(icon.html()).toContain('lucide-clipboard-check');
    icon.unmount();
  });

  it('reads a nearby technician as on the way', () => {
    const item = { ...base, type: 'TECHNICIAN_NEARBY', title: 'Kỹ thuật viên sắp đến', message: 'Còn khoảng 5 phút.' };
    const meta = getNotificationCategory(item);
    expect(meta).toMatchObject({ category: 'TECHNICIAN', eventLabel: 'Kỹ thuật viên sắp đến', severity: 'info', iconName: 'truck' });
    const icon = mount(NotificationSemanticIcon, { props: { item } });
    expect(icon.html()).toContain('lucide-truck');
    icon.unmount();
  });

  it('still reads a real arrival as an arrival', () => {
    expect(getNotificationCategory({ ...base, type: 'TECHNICIAN_ARRIVED', title: 'Kỹ thuật viên đã đến nơi' }).eventLabel).toBe('Kỹ thuật viên đã đến');
  });
});
