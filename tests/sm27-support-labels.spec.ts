import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

// SM-04: each row of "Hội thoại" says the problem, who must act and why it was reported, before anyone writes.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import SupportInboxPanel from '../src/components/support/SupportInboxPanel.vue';
import SupportCaseBrief from '../src/components/support/SupportCaseBrief.vue';
import { smConsoleApi } from '../src/api/sm-console.api';
import { resetWorkSummaryForTests } from '../src/composables/useWorkSummary';
import { supportAuthorLabel, supportInternalNote } from '../src/pages/console/support-cases.utils';
import { useAuthStore } from '../src/stores/auth';
import { UserRole } from '../src/types';

const envelope = (data: unknown, meta?: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data, ...(meta ? { meta } : {}) } });
const id = (value: string) => `[data-testid="${value}"]`;
const row = (over: Record<string, unknown> = {}, subject: Record<string, unknown> = {}) => ({
  caseId: 'case-1', channel: 'customer', caseStatus: 'open', assignment: null, needs: 'CLAIM',
  context: { serviceOrderId: 'order-1', orderCode: 'FH-3012', bookingId: null, orderStatus: 'quoted', area: 'Quận 7, TP. Hồ Chí Minh' },
  counterpart: { displayName: 'Nguyễn An' }, lastMessage: null, unreadCount: 0, openedAt: '2026-12-27T02:00:00.000Z', isNew: true,
  subject: { scope: 'ORDER', category: null, caseType: 'quote_dispute', target: { type: 'INITIAL_QUOTATION', id: 'q1' }, reasonSnippet: 'Giá cao hơn nơi khác', ...subject }, ...over,
});
let rows: unknown[];
async function mountInbox() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:rest(.*)*', component: { render: () => null } }] });
  await router.push('/console/support?tab=inbox');
  const wrapper = mount(SupportInboxPanel, { global: { plugins: [router], stubs: { SupportCaseContactPanel: true, Teleport: true } } });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  setActivePinia(createPinia());
  resetWorkSummaryForTests();
  useAuthStore().setAuth('t', { id: 'sm-1', email: 'sm@example.test', fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active', permissions: ['support:read_all', 'order:read_related'] });
  apiClientMock.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/support/cases/inbox') return envelope(rows, { page: 1, limit: 20, total: rows.length, totalPages: 1 });
    throw Object.assign(new Error('404'), { response: { status: 404, data: {} } });
  });
});
enableAutoUnmount(afterEach);

describe('SM-04 inbox rows', () => {
  it('names the problem, the order, the area, who must act and the reason on a case with no message', async () => {
    rows = [row(), row({ caseId: 'case-2' }, { target: { type: 'ADDITIONAL_COST', id: 'cost-1' }, reasonSnippet: null }),
      row({ caseId: 'case-3' }, { scope: 'GENERAL', category: 'account_login', caseType: 'other', target: null })];
    const wrapper = await mountInbox();
    const first = wrapper.get(id('inbox-row-case-1-customer'));
    expect(first.get(id('inbox-row-about')).text()).toBe('Tranh chấp báo giá');
    expect(first.get(id('inbox-row-needs')).text()).toBe('Cần nhận');
    expect(first.get(id('inbox-row-reason')).text()).toBe('Lý do: Giá cao hơn nơi khác');
    expect(first.get(id('inbox-row-area')).text()).toBe('Quận 7, TP. Hồ Chí Minh');
    expect(first.text()).toContain('FH-3012');
    const second = wrapper.get(id('inbox-row-case-2-customer'));
    expect(second.get(id('inbox-row-about')).text()).toBe('Chi phí phát sinh');
    expect(second.find(id('inbox-row-reason')).exists()).toBe(false);
    expect(wrapper.get(`${id('inbox-row-case-3-customer')} ${id('inbox-row-about')}`).text()).toBe('Hỗ trợ tài khoản');
    expect(wrapper.text()).not.toMatch(/ADDITIONAL_COST|INITIAL_QUOTATION|CLAIM/);
  });

  it('keeps the problem and the reason once there are messages, and names whose turn it is', async () => {
    const talked = { isNew: false, caseStatus: 'in_review', lastMessage: { id: 'm1', preview: 'Đã gửi ảnh', createdAt: '2026-12-27T03:00:00.000Z', senderRole: 'customer' } };
    rows = [row({ ...talked, needs: 'SM', assignment: { isMine: true, displayName: null } }),
      row({ ...talked, caseId: 'case-2', needs: 'SM', assignment: { isMine: false, displayName: 'Trần Bình' } }),
      row({ ...talked, caseId: 'case-3', needs: 'ADMIN', assignment: { isMine: true, displayName: null } }),
      row({ ...talked, caseId: 'case-4', needs: null, caseStatus: 'resolved', assignment: { isMine: true, displayName: null } })];
    const wrapper = await mountInbox();
    const needs = (caseId: string) => wrapper.find(`${id(`inbox-row-${caseId}-customer`)} ${id('inbox-row-needs')}`);
    expect(needs('case-1').text()).toBe('Cần bạn xử lý');
    expect(needs('case-2').text()).toBe('Chờ người phụ trách');
    expect(needs('case-3').text()).toBe('Chờ quản trị viên');
    expect(needs('case-4').exists()).toBe(false);
    const first = wrapper.get(id('inbox-row-case-1-customer'));
    expect(first.get(id('inbox-row-subject')).text()).toBe('Tranh chấp báo giá');
    expect(first.get(id('inbox-row-preview')).text()).toBe('Đã gửi ảnh');
    expect(first.find(id('inbox-row-reason')).exists()).toBe(true);
  });

  it('the open case keeps the name its row has', async () => {
    rows = [row({}, { target: { type: 'ADDITIONAL_COST', id: 'cost-1' } })];
    const inbox = apiClientMock.get.getMockImplementation()!;
    apiClientMock.get.mockImplementation(async (url: string) => {
      // The next step is unavailable for now; the case itself still opens.
      if (url.endsWith('/workbench')) throw Object.assign(new Error('500'), { response: { status: 500, data: {} } });
      return url === '/support/cases/case-1'
      ? envelope({ id: 'case-1', caseType: 'quote_dispute', status: 'open', reason: 'Khách báo chi phí phát sinh', customerId: 'c-1', technicianId: 't-1', createdByUserId: 'c-1',
        serviceOrderId: 'order-1', serviceOrderCode: 'FH-3012', bookingId: null, assignedManagerId: null, workflowVersion: 0, scope: 'ORDER', category: null, evidenceRefs: [], createdAt: '2026-12-27T02:00:00.000Z', updatedAt: '2026-12-27T02:00:00.000Z' }) : inbox(url);
    });
    const wrapper = await mountInbox();
    await wrapper.get(id('inbox-row-case-1-customer')).trigger('click');
    await flushPromises();
    await wrapper.get(id('inbox-open-details')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('inbox-details-problem')).text()).toBe('Chi phí phát sinh');
  });

  it('reads an unknown target or need from a newer server as nothing', async () => {
    rows = [row({ needs: 'ROBOT' }, { target: { type: 'OTHER', id: 'x' } })];
    const [item] = (await smConsoleApi.inbox()).data;
    expect(item).toMatchObject({ needs: null, subject: { target: null, reasonSnippet: 'Giá cao hơn nơi khác' } });
  });
});

describe('SM-04 case content', () => {
  const base = { id: 'case-1', caseType: 'quality', status: 'in_review', reason: 'Máy vẫn chảy nước', description: 'Sửa hôm qua, sáng nay lại chảy', customerId: 'c-1', technicianId: 't-1',
    createdByUserId: 'c-1', contactSource: null, evidenceRefs: [], createdAt: '2026-12-27T02:00:00.000Z', resolutionCode: null, resolutionReason: null };
  const brief = (over: Record<string, unknown> = {}) => mount(SupportCaseBrief, { props: { supportCase: { ...base, ...over } as never, owner: 'Bạn phụ trách' },
    global: { stubs: { QuoteDisputePanel: true, SupportEvidenceGallery: true, RouterLink: true } } });

  it('keeps the reporter words apart from the managers note', () => {
    const wrapper = brief({ resolutionCode: 'escalate_admin', resolutionReason: 'Nhờ quản trị viên xem khoản bồi thường' });
    expect(wrapper.get(id('support-reporter-label')).text()).toBe('Khách báo');
    expect(wrapper.get(id('support-reporter-text')).text()).toContain('Sửa hôm qua, sáng nay lại chảy');
    expect(wrapper.get(id('support-reporter-text')).text()).not.toContain('Nhờ quản trị viên');
    expect(wrapper.get(id('support-internal-note')).text()).toContain('khách và thợ không thấy');
    expect(brief().find(id('support-internal-note')).exists()).toBe(false);
  });

  it('never calls a manager or system text the reporter words', () => {
    expect(supportAuthorLabel({ ...base, createdByUserId: 't-1' } as never)).toBe('Kỹ thuật viên báo');
    expect(supportAuthorLabel({ ...base, createdByUserId: 'sm-1', contactSource: 'customer_call' } as never)).toBe('Quản lý ghi nhận');
    expect(supportAuthorLabel({ ...base, createdByUserId: null } as never)).toBe('Hệ thống ghi nhận');
    expect(supportAuthorLabel({ ...base, quoteDispute: {} } as never)).toBe('Nội dung yêu cầu');
    expect(supportInternalNote({ status: 'resolved', resolutionCode: 'no_action', resolutionReason: 'Đã giải thích' } as never)).toBeNull();
  });

  it('does not repeat a reason the disputed quotation already shows', () => {
    const wrapper = brief({ caseType: 'quote_dispute', reason: 'Khách báo giá không hợp lý, đơn #FH-3012', description: 'Đắt hơn nơi khác', quoteDispute: { customerReason: 'Đắt hơn nơi khác', technicianReason: null } });
    expect(wrapper.get(id('support-reporter-text')).text()).not.toContain('Đắt hơn nơi khác');
  });
});
