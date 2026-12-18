import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import NotificationBellDropdown from '../src/components/notifications/NotificationBellDropdown.vue';
import { useAuthStore } from '../src/stores/auth';
import { useNotificationsStore } from '../src/stores/notifications.store';
import apiClient from '../src/api/client';
import type { NotificationItem } from '../src/api/notifications.api';
import { supportCasesApi, type MySupportCase } from '../src/api/support-cases.api';

afterEach(() => vi.restoreAllMocks());

const notification = (overrides: Partial<NotificationItem>): NotificationItem => ({
  id: 'notice-1', userId: 'user-1', type: 'SUPPORT_CASE_URGENT', title: 'Test support notice',
  message: 'Test support message', referenceType: 'SUPPORT_CASE', referenceId: 'case-1',
  isRead: true, createdAt: '2026-10-29T01:00:00Z', ...overrides,
});

async function clickNotice(role: string | null, item: NotificationItem, expected: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  vi.spyOn(useAuthStore(), 'userRole', 'get').mockReturnValue(role);
  const store = useNotificationsStore();
  vi.spyOn(store, 'startPolling').mockImplementation(() => undefined);
  vi.spyOn(store, 'fetchNotifications').mockResolvedValue(undefined);
  store.notifications = [item];
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
  ] });
  await router.push('/');
  const wrapper = mount(NotificationBellDropdown, { global: { plugins: [pinia, router] } });
  try {
    await wrapper.get('#fixhome-global-bell-btn').trigger('click');
    await flushPromises();
    await wrapper.findAll('#fixhome-notifications-panel button').find(button => button.text().includes(item.title!))!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(expected);
  } finally { wrapper.unmount(); }
}

describe('Notification bell role-safe references', () => {
  it.each([
    ['SERVICE_MANAGER', '/console/support/case-1'], ['ADMIN', '/console/support/case-1'],
    [null, '/403'],
  ])('routes SUPPORT_CASE for %s without fetching private context', async (role, expected) => {
    const get = vi.spyOn(apiClient, 'get');
    await clickNotice(role, notification({}), expected);
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['TECHNICIAN', '/tech/jobs/order-9?supportCaseId=case-1#order-support'], ['CUSTOMER', '/app/orders/order-9?supportCaseId=case-1#order-support'],
  ])('opens "Hỗ trợ đơn này" on the order of the case for %s', async (role, expected) => {
    const read = vi.spyOn(supportCasesApi, 'getMine').mockResolvedValue({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
    await clickNotice(role, notification({}), expected);
    expect(read).toHaveBeenCalledWith('case-1');
  });

  it.each(['TECHNICIAN', 'CUSTOMER'])('sends a %s support chat notice to the case, never to the booking chat', async (role) => {
    vi.spyOn(supportCasesApi, 'getMine').mockResolvedValue({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
    await clickNotice(role, notification({ type: 'SUPPORT_CHAT_MESSAGE', message: 'Bạn có tin nhắn mới' }),
      role === 'TECHNICIAN' ? '/tech/jobs/order-9?supportCaseId=case-1#order-support' : '/app/orders/order-9?supportCaseId=case-1#order-support');
  });

  it.each([
    ['TECHNICIAN', '/tech/jobs'], ['CUSTOMER', '/app/notifications'],
  ])('keeps the safe list for %s when the case can no longer be read', async (role, expected) => {
    vi.spyOn(supportCasesApi, 'getMine').mockRejectedValue({ response: { status: 403 } });
    await clickNotice(role, notification({}), expected);
  });

  it.each(['CASH_DISPUTE', 'BOOKING_CANCELLED', 'CHAT_MESSAGE'])(
    'gives the SUPPORT_CASE reference precedence over %s', async type => {
      const get = vi.spyOn(apiClient, 'get');
      await clickNotice('ADMIN', notification({ type, referenceType: 'support_case', referenceId: 'case/other?x=1#detail' }),
        '/console/support/case%2Fother%3Fx%3D1%23detail');
      expect(get).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['SERVICE_MANAGER', '/console/support'], ['ADMIN', '/console/support'],
    ['TECHNICIAN', '/tech/jobs'], ['CUSTOMER', '/app/notifications'],
  ])('uses a safe fallback for a case without ID for %s', async (role, expected) => {
    await clickNotice(role, notification({ referenceId: null }), expected);
  });

  it.each([
    ['ADMIN', 'BOOKING_CREATED', 'BOOKING', 'booking-1', '/console/orders'],
    ['SERVICE_MANAGER', 'ORDER_CANCELLED', 'SERVICE_ORDER', 'order-1', '/console/cancellations'],
    ['ADMIN', 'ORDER_CANCELLED', 'SERVICE_ORDER', 'order-1', '/console/orders/order-1'],
    ['ADMIN', 'ORDER_COMPLETED', 'SERVICE_ORDER', 'order-1', '/console/orders/order-1'],
    ['TECHNICIAN', 'INVITATION_CREATED', 'BOOKING', 'booking-1', '/tech/invitations'],
    ['TECHNICIAN', 'ORDER_COMPLETED', 'SERVICE_ORDER', 'order-1', '/tech/jobs/order-1'],
    ['TECHNICIAN', 'VISIT_CASH_DECLARED', 'VISIT_GROUP', 'visit-1', '/tech/jobs'],
    ['TECHNICIAN', 'CHAT_MESSAGE', 'CONVERSATION', 'conversation-1', '/tech/messages'],
    ['CUSTOMER', 'CHAT_MESSAGE', 'CONVERSATION', 'conversation-1', '/app/messages'],
    ['CUSTOMER', 'BOOKING_CREATED', 'BOOKING', 'booking-1', '/app/bookings/booking-1'],
    ['CUSTOMER', 'ORDER_COMPLETED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
    ['CUSTOMER', 'VISIT_CASH_DECLARED', 'VISIT_GROUP', 'visit-1', '/app/visits/visit-1'],
    ['CUSTOMER', 'BOOKING_MATCHING_EXHAUSTED', 'BOOKING', 'booking-1', '/app/bookings/booking-1/candidates'],
    ['CUSTOMER', 'TECHNICIAN_RELEASED', 'BOOKING', 'booking-1', '/app/bookings/booking-1/candidates?released=1'],
    ['TECHNICIAN', 'WARRANTY_CLAIM_ASSIGNED', 'SERVICE_ORDER', 'order-1', '/tech/warranty'],
    ['SERVICE_MANAGER', 'WARRANTY_PROPOSAL_READY', 'SERVICE_ORDER', 'order-1', '/console/warranty'],
    ['SERVICE_MANAGER', 'WARRANTY_AUTO_APPROVED', 'SERVICE_ORDER', 'order-1', '/console/warranty'],
    ['CUSTOMER', 'WARRANTY_VISIT_RESCHEDULED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
  ])('keeps %s %s %s on an accessible target', async (role, type, referenceType, referenceId, expected) => {
    await clickNotice(role, notification({ type, referenceType, referenceId }), expected);
  });

  it.each(['SERVICE_MANAGER', 'ADMIN'])('opens the check-in face review page for %s', async role => {
    await clickNotice(role, notification({ type: 'CHECKIN_FACE_REVIEW_REQUIRED', referenceType: 'SERVICE_ORDER', referenceId: 'order-1' }), '/console/checkin-faces');
  });

  it('opens the identity review when a technician submits the profile', async () => {
    await clickNotice('SERVICE_MANAGER', notification({ type: 'TECHNICIAN_PROFILE_SUBMITTED', referenceType: 'technician_profile', referenceId: 'tech-1' }), '/console/technicians');
  });

  it.each([
    ['KYC_IDENTITY_APPROVED', '/tech/office-visit'],
    ['OFFICE_VISIT_MISSED', '/tech/office-visit'],
    ['OFFICE_VISIT_RESET', '/tech/office-visit'],
    ['OFFICE_VISIT_REMINDER', '/tech/office-visit'],
    ['OFFICE_VISIT_BLOCKED', '/tech/onboarding'],
    ['OFFICE_VISIT_ATTENDED', '/tech/onboarding'],
    ['PROFILE_REJECTED', '/tech/onboarding'],
    ['SKILL_VERIFICATION_APPROVED', '/tech/profile'],
    ['SKILL_VERIFICATION_REJECTED', '/tech/profile'],
    ['SKILL_NOT_CONFIRMED', '/tech/profile'],
  ])('sends the technician %s notice to %s, never to a job', async (type, expected) => {
    await clickNotice('TECHNICIAN', notification({ type, referenceType: 'technician_profile', referenceId: 'ref-1' }), expected);
  });

  it('opens the skill review when a technician sends a refused skill back', async () => {
    await clickNotice('SERVICE_MANAGER', notification({ type: 'SKILL_VERIFICATION_RESUBMITTED', referenceType: 'technician_skill_verification', referenceId: 'rq-1' }), '/console/admin/skill-verifications');
  });
});
