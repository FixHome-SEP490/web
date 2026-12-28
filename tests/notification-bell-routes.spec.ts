import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import NotificationBellDropdown from '../src/components/notifications/NotificationBellDropdown.vue';
import { useAuthStore } from '../src/stores/auth';
import { useNotificationsStore } from '../src/stores/notifications.store';
import apiClient from '../src/api/client';
import { notificationsApi, type NotificationItem } from '../src/api/notifications.api';
import { ordersApi, type HistoricalOrderItem, type ServiceOrderItem } from '../src/api/orders.api';
import { supportCasesApi, type MySupportCase } from '../src/api/support-cases.api';

afterEach(() => vi.restoreAllMocks());

/** The technician still holds this job: the exact read answers the full order, not the historical summary. */
const holdsJob = () => vi.spyOn(ordersApi, 'getTechnicianOrder').mockResolvedValue({ id: 'order-9', status: 'under_repair' } as ServiceOrderItem);

const notification = (overrides: Partial<NotificationItem>): NotificationItem => ({
  id: 'notice-1', userId: 'user-1', type: 'SUPPORT_CASE_URGENT', title: 'Test support notice',
  message: 'Test support message', referenceType: 'SUPPORT_CASE', referenceId: 'case-1',
  isRead: true, createdAt: '2026-10-29T01:00:00Z', ...overrides,
});

const clickNotice = (role: string | null, item: NotificationItem, expected: string) => clickInBell(role, item, item.title!, expected);

async function clickInBell(role: string | null, item: NotificationItem, label: string, expected: string) {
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
    await wrapper.findAll('#fixhome-notifications-panel button').find(button => button.text().includes(label))!.trigger('click');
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

  it('opens the case of a new refund proposal for an Admin', async () => {
    await clickNotice('ADMIN', notification({ type: 'SUPPORT_REFUND_PROPOSED', title: 'Có đề xuất hoàn tiền' }), '/console/support/case-1');
  });

  it.each([
    ['TECHNICIAN', '/tech/jobs/order-9?supportCaseId=case-1#order-support'], ['CUSTOMER', '/app/orders/order-9?supportCaseId=case-1#order-support'],
  ])('opens "Hỗ trợ đơn này" on the order of the case for %s', async (role, expected) => {
    const read = vi.spyOn(supportCasesApi, 'getMine').mockResolvedValue({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
    holdsJob();
    await clickNotice(role, notification({}), expected);
    expect(read).toHaveBeenCalledWith('case-1');
  });

  it.each(['TECHNICIAN', 'CUSTOMER'])('sends a %s support chat notice to the case, never to the booking chat', async (role) => {
    vi.spyOn(supportCasesApi, 'getMine').mockResolvedValue({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
    holdsJob();
    await clickNotice(role, notification({ type: 'SUPPORT_CHAT_MESSAGE', message: 'Bạn có tin nhắn mới' }),
      role === 'TECHNICIAN' ? '/tech/jobs/order-9?supportCaseId=case-1#order-support' : '/app/orders/order-9?supportCaseId=case-1#order-support');
  });

  it.each([
    ['TECHNICIAN', '/tech/notifications'], ['CUSTOMER', '/app/notifications'],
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
    ['TECHNICIAN', '/tech/notifications'], ['CUSTOMER', '/app/notifications'],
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
    ['TECHNICIAN', 'CHAT_MESSAGE', 'CONVERSATION', 'conversation-1', '/tech/messages?id=conversation-1'],
    ['CUSTOMER', 'CHAT_MESSAGE', 'CONVERSATION', 'conversation-1', '/app/messages?id=conversation-1'],
    ['CUSTOMER', 'BOOKING_CREATED', 'BOOKING', 'booking-1', '/app/bookings/booking-1'],
    ['CUSTOMER', 'ORDER_COMPLETED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
    ['CUSTOMER', 'VISIT_CASH_DECLARED', 'VISIT_GROUP', 'visit-1', '/app/visits/visit-1'],
    ['CUSTOMER', 'BOOKING_MATCHING_EXHAUSTED', 'BOOKING', 'booking-1', '/app/bookings/booking-1/candidates'],
    ['CUSTOMER', 'TECHNICIAN_RELEASED', 'BOOKING', 'booking-1', '/app/bookings/booking-1/candidates?released=1'],
    ['TECHNICIAN', 'WARRANTY_CLAIM_ASSIGNED', 'SERVICE_ORDER', 'order-1', '/tech/warranty'],
    ['SERVICE_MANAGER', 'WARRANTY_PROPOSAL_READY', 'SERVICE_ORDER', 'order-1', '/console/warranty'],
    ['SERVICE_MANAGER', 'WARRANTY_AUTO_APPROVED', 'SERVICE_ORDER', 'order-1', '/console/warranty'],
    ['CUSTOMER', 'WARRANTY_VISIT_RESCHEDULED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
    // FH-07: a claim reference opens the claim, whatever the event.
    ['CUSTOMER', 'WARRANTY_DECISION_MADE', 'WARRANTY_CLAIM', 'claim-1', '/app/warranties/claim-1'],
    ['TECHNICIAN', 'WARRANTY_INSPECTION_ASSIGNED', 'WARRANTY_CLAIM', 'claim-1', '/tech/warranty/claim-1'],
    ['TECHNICIAN', 'REPUTATION_CHANGED', 'WARRANTY_CLAIM', 'claim-1', '/tech/warranty/claim-1'],
    ['SERVICE_MANAGER', 'WARRANTY_PROPOSAL_READY', 'WARRANTY_CLAIM', 'claim-1', '/console/warranty'],
    // Quote review and booking guarantee (PO 24/12/2026).
    ['CUSTOMER', 'QUOTE_DISPUTE_DECIDED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
    ['CUSTOMER', 'GUARANTEE_HELD', 'BOOKING', 'booking-1', '/app/bookings/booking-1'],
    ['CUSTOMER', 'GUARANTEE_HELD', 'VISIT_GROUP', 'visit-1', '/app/visits/visit-1'],
    ['CUSTOMER', 'GUARANTEE_RELEASED', 'BOOKING', 'booking-1', '/app/bookings/booking-1'],
    ['CUSTOMER', 'GUARANTEE_APPLIED', 'SERVICE_ORDER', 'order-1', '/app/orders/order-1'],
    ['TECHNICIAN', 'GUARANTEE_RETAINED', 'SERVICE_ORDER', 'order-1', '/tech/jobs/order-1'],
    ['TECHNICIAN', 'QUOTE_DISPUTE_DECIDED', 'SERVICE_ORDER', 'order-1', '/tech/jobs/order-1'],
    ['SERVICE_MANAGER', 'QUOTE_DISPUTE_OPENED', 'SUPPORT_CASE', 'case-1', '/console/support/case-1'],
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

  // L06: a return decision carries the exit episode, never an order. REJECTED/NEEDS_INFO notices carry the manager's
  // own note as the message, so a note that says "tin nhắn" must not send the technician to the messages page.
  it.each([
    ['TECHNICIAN_RETURN_DECIDED', 'TECHNICIAN_COOPERATION', 'Bạn có thể nhận việc mới với FixHome như trước.'],
    ['TECHNICIAN_RETURN_DECIDED', 'TECHNICIAN_COOPERATION', 'Vui lòng gửi tin nhắn kèm lịch rảnh để FixHome xem lại.'],
    ['TECHNICIAN_RETURN_DECIDED', 'TECHNICIAN_COOPERATION', 'Chưa duyệt. Bạn có tin nhắn mới từ quản lý dịch vụ.'],
    ['TECHNICIAN_RETURN_DECIDED', null, 'Vui lòng bổ sung thông tin cho yêu cầu quay lại.'],
    ['TECHNICIAN_COOPERATION_UPDATED', ' technician_cooperation ', 'Trạng thái hợp tác đã thay đổi.'],
  ])('sends the technician %s (%s) notice to the cooperation page, never to a job or the chat', async (type, referenceType, message) => {
    await clickNotice('TECHNICIAN', notification({ type, referenceType, referenceId: 'episode-1', title: 'Yêu cầu quay lại', message }), '/tech/cooperation');
  });

  // PO 24/12/2026: these notices carry a reason typed by a person; "tin nhắn" in it is not a chat notice.
  it.each([
    ['CUSTOMER', 'GUARANTEE_RETAINED', 'Khách không trả lời tin nhắn của kỹ thuật viên.', '/app/orders/order-1'],
    ['TECHNICIAN', 'QUOTATION_REJECTED', 'Lý do: tôi đã gửi tin nhắn hẹn lại.', '/tech/jobs/order-1'],
  ])('%s %s opens the order whatever the reason says', async (role, type, message, expected) => {
    await clickNotice(role, notification({ type, referenceType: 'SERVICE_ORDER', referenceId: 'order-1', message }), expected);
  });

  it('a notice without a reference that speaks of a message still opens the chat', async () => {
    await clickNotice('CUSTOMER', notification({ type: 'GENERAL', referenceType: null, referenceId: null, message: 'Bạn có tin nhắn mới' }), '/app/messages');
  });

  it('opens the skill review when a technician sends a refused skill back', async () => {
    await clickNotice('SERVICE_MANAGER', notification({ type: 'SKILL_VERIFICATION_RESUBMITTED', referenceType: 'technician_skill_verification', referenceId: 'rq-1' }), '/console/admin/skill-verifications');
  });
});

// FH-P05: reference types the backend really writes (customer-verifications, admin-customer-wallets, the two payout
// services, messaging.gateway, reviews, profile-review, finance). None of these ids is an order.
describe('FH-P05 notification bell opens the record a notice names', () => {
  it.each([
    ['CUSTOMER', 'CUSTOMER_KYC_APPROVED', 'customer_verification', '/app/kyc'],
    ['CUSTOMER', 'CUSTOMER_KYC_REJECTED', 'customer_verification', '/app/kyc'],
    ['CUSTOMER', 'WALLET_ADJUSTED', 'CUSTOMER_WALLET_TRANSACTION', '/app/wallet'],
    ['CUSTOMER', 'WALLET_WITHDRAWAL_PAID', 'CUSTOMER_WITHDRAWAL', '/app/wallet?action=withdraw'],
    ['CUSTOMER', 'WALLET_WITHDRAWAL_FAILED', 'CUSTOMER_WITHDRAWAL', '/app/wallet?action=withdraw'],
    ['CUSTOMER', 'CALL_MISSED', 'conversation', '/app/messages?id=ref-1'],
    ['CUSTOMER', 'CASH_INTENT_RECEIVED', 'SOLO', '/app/orders/ref-1'],
    ['CUSTOMER', 'CASH_INTENT_RECEIVED', 'VISIT_GROUP', '/app/visits/ref-1'],
    ['CUSTOMER', 'ORDER_COMPLETED', 'SERVICE_ORDER', '/app/orders/ref-1'],
    ['TECHNICIAN', 'WALLET_ADJUSTED', 'WALLET_TRANSACTION', '/tech/wallet'],
    ['TECHNICIAN', 'WALLET_BELOW_MINIMUM', 'WALLET_TRANSACTION', '/tech/wallet'],
    ['TECHNICIAN', 'WALLET_TOPUP_REQUIRED', 'wallet', '/tech/wallet'],
    ['TECHNICIAN', 'WALLET_WITHDRAWAL_PAID', 'WITHDRAWAL_REQUEST', '/tech/wallet'],
    ['TECHNICIAN', 'WALLET_WITHDRAWAL_FAILED', 'WITHDRAWAL_REQUEST', '/tech/wallet'],
    ['TECHNICIAN', 'KYC_REJECTED', 'technician_verification', '/tech/onboarding'],
    ['TECHNICIAN', 'REVIEW', 'review', '/tech/profile?tab=reviews'],
    ['TECHNICIAN', 'CALL_MISSED', 'conversation', '/tech/messages?id=ref-1'],
    ['TECHNICIAN', 'CASH_INTENT_CREATED', 'SOLO', '/tech/jobs/ref-1'],
    ['TECHNICIAN', 'CASH_INTENT_CREATED', 'VISIT_GROUP', '/tech/jobs'],
  ])('%s %s (%s) opens %s', async (role, type, referenceType, expected) => {
    await clickNotice(role, notification({ type, referenceType, referenceId: 'ref-1' }), expected);
  });

  it.each([
    ['CUSTOMER', '/app/notifications'], ['TECHNICIAN', '/tech/notifications'], ['SERVICE_MANAGER', '/console/orders'], ['ADMIN', '/console/orders'],
  ])('an unknown reference type for %s falls back to the list and never becomes an order id', async (role, expected) => {
    await clickNotice(role, notification({ type: 'SOMETHING_NEW', referenceType: 'part_request', referenceId: 'ref-1' }), expected);
    await clickNotice(role, notification({ type: 'SOMETHING_NEW', referenceType: null, referenceId: 'ref-1' }), expected);
  });

  it('keeps a malformed conversation id out of the address', async () => {
    await clickNotice('CUSTOMER', notification({ type: 'CALL_MISSED', referenceType: 'conversation', referenceId: 'a&tab=support' }), '/app/messages');
  });

  it('marks an unread notice read once before opening it', async () => {
    const read = vi.spyOn(notificationsApi, 'markAsRead').mockResolvedValue({} as NotificationItem);
    await clickNotice('CUSTOMER', notification({ type: 'WALLET_ADJUSTED', referenceType: 'CUSTOMER_WALLET_TRANSACTION', referenceId: 'ref-1', isRead: false }), '/app/wallet');
    expect(read.mock.calls).toEqual([['notice-1']]);
  });
});

// 28/12: the bell holds the newest 25; the button below it opens every notice, for a technician as for a customer.
describe('the button under the bell list', () => {
  it.each([
    ['TECHNICIAN', 'Xem tất cả thông báo', '/tech/notifications'], ['CUSTOMER', 'Xem tất cả thông báo', '/app/notifications'],
    ['SERVICE_MANAGER', 'Xem đơn sửa chữa', '/console/orders'], ['ADMIN', 'Xem đơn sửa chữa', '/console/orders'],
  ])('%s: "%s" opens %s', async (role, label, expected) => {
    await clickInBell(role, notification({}), label, expected);
  });
});

// FH-P06: a technician replaced on an order keeps the case written about them (GET /support/cases/mine/:id), not the job.
describe('FH-P06 support notice of a technician who no longer holds the job', () => {
  const CASE_TAB = '/tech/messages?tab=support&caseId=case-1';
  const readCase = (overrides: Partial<MySupportCase> = {}) => vi.spyOn(supportCasesApi, 'getMine')
    .mockResolvedValue({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null, status: 'in_review', ...overrides } as MySupportCase);

  it.each(['SUPPORT_CASE_RESOLVED', 'SUPPORT_CHAT_MESSAGE', 'TECHNICIAN_RESPONSIBILITY_DECIDED'])('%s opens the case in the support tab, never the job', async type => {
    readCase();
    const order = vi.spyOn(ordersApi, 'getTechnicianOrder').mockResolvedValue({ id: 'order-9', historical: true } as HistoricalOrderItem);
    await clickNotice('TECHNICIAN', notification({ type }), CASE_TAB);
    expect(order).toHaveBeenCalledWith('order-9');
  });

  it('a closed case opens the same way', async () => {
    readCase({ status: 'resolved' });
    vi.spyOn(ordersApi, 'getTechnicianOrder').mockResolvedValue({ id: 'order-9', historical: true } as HistoricalOrderItem);
    await clickNotice('TECHNICIAN', notification({ type: 'SUPPORT_CASE_RESOLVED' }), CASE_TAB);
  });

  it.each([403, 404, 500])('an order that cannot be read (%s) still opens the readable case', async status => {
    readCase();
    vi.spyOn(ordersApi, 'getTechnicianOrder').mockRejectedValue({ response: { status } });
    await clickNotice('TECHNICIAN', notification({}), CASE_TAB);
  });

  it('an unrelated technician is stopped at the case itself: neither the case nor the order opens', async () => {
    vi.spyOn(supportCasesApi, 'getMine').mockRejectedValue({ response: { status: 404 } });
    const order = vi.spyOn(ordersApi, 'getTechnicianOrder');
    await clickNotice('TECHNICIAN', notification({}), '/tech/notifications');
    expect(order).not.toHaveBeenCalled();
  });

  it('a job notice still opens the job', async () => {
    await clickNotice('TECHNICIAN', notification({ type: 'TECHNICIAN_REPLACED', referenceType: 'SERVICE_ORDER', referenceId: 'order-9' }), '/tech/jobs/order-9');
  });
});

// V4b W3: a click awaits the exact case before it navigates. A newer click or an account switch during that await
// wins; the older click must not navigate afterwards.
describe('Notification bell click generation', () => {
  async function setup(role: string, items: NotificationItem[]) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore();
    const roleRef = { value: role };
    vi.spyOn(auth, 'userRole', 'get').mockImplementation(() => roleRef.value);
    const store = useNotificationsStore();
    vi.spyOn(store, 'startPolling').mockImplementation(() => undefined);
    vi.spyOn(store, 'fetchNotifications').mockResolvedValue(undefined);
    store.notifications = items;
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
    ] });
    await router.push('/');
    const wrapper = mount(NotificationBellDropdown, { global: { plugins: [pinia, router] } });
    const click = async (title: string) => {
      if (!wrapper.find('#fixhome-notifications-panel').exists()) {
        await wrapper.get('#fixhome-global-bell-btn').trigger('click');
        await flushPromises();
      }
      await wrapper.findAll('#fixhome-notifications-panel button').find(b => b.text().includes(title))!.trigger('click');
    };
    return { wrapper, router, click, roleRef };
  }

  it('lets only the newest click navigate when an older exact read answers last', async () => {
    const pending = new Map<string, (v: MySupportCase) => void>();
    vi.spyOn(supportCasesApi, 'getMine').mockImplementation((id: string) => new Promise((r) => { pending.set(id, r as (v: MySupportCase) => void); }));
    const { wrapper, router, click } = await setup('CUSTOMER', [
      notification({ id: 'n1', title: 'Notice A', referenceId: 'case-a' }),
      notification({ id: 'n2', title: 'Notice B', referenceId: 'case-b' }),
    ]);
    try {
      await click('Notice A');
      await click('Notice B');
      pending.get('case-b')!({ id: 'case-b', serviceOrderId: 'order-b', bookingId: null } as MySupportCase);
      await flushPromises();
      pending.get('case-a')!({ id: 'case-a', serviceOrderId: 'order-a', bookingId: null } as MySupportCase);
      await flushPromises();
      expect(router.currentRoute.value.fullPath).toBe('/app/orders/order-b?supportCaseId=case-b#order-support');
    } finally { wrapper.unmount(); }
  });

  it('drops a click whose account changed while the case was being read', async () => {
    let resolve!: (v: MySupportCase) => void;
    vi.spyOn(supportCasesApi, 'getMine').mockImplementation(() => new Promise((r) => { resolve = r as (v: MySupportCase) => void; }));
    const { wrapper, router, click, roleRef } = await setup('CUSTOMER', [notification({ title: 'Notice A' })]);
    try {
      await click('Notice A');
      roleRef.value = 'TECHNICIAN';
      resolve({ id: 'case-1', serviceOrderId: 'order-9', bookingId: null } as MySupportCase);
      await flushPromises();
      expect(router.currentRoute.value.fullPath).toBe('/');
    } finally { wrapper.unmount(); }
  });
});
