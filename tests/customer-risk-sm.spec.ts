import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// Part A (SM handles the customer risk label), on the BE contract agreed 24/12. No real BE yet: apiClient is mocked
// at the HTTP edge, so the whitelist, the paths and the bodies are what is tested.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { customerRiskApi, customerRiskWriteFailure, mapCustomerRisk, mapCustomerRiskHistory } from '../src/api/customer-risk.api';
import { customerRiskHistoryTitle, customerRiskReasonText } from '../src/utils/customer-risk';
import CustomerRiskSection from '../src/components/console/CustomerRiskSection.vue';
import SmCustomerDirectoryPage from '../src/pages/console/SmCustomerDirectoryPage.vue';

const scope = () => ({ accessToken: 'token-sm', signal: new AbortController().signal });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });

function signIn(permissions: string[], role: UserRole = UserRole.SERVICE_MANAGER) {
  useAuthStore().setAuth('token-sm', {
    id: 'sm-a', email: 'sm-a@fixhome.vn', fullName: 'Quản lý', role, status: 'active', permissions,
  });
}
const httpErrorCode = (status: number, code: string) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: { code } } } });

const riskOn = {
  highRisk: true,
  reasons: [
    { code: 'INSPECTION_FEE_OVERDUE', count: 2 },
    { code: 'CANCEL_AFTER_ASSIGN', count: 3, windowDays: 30 },
    { code: 'SOMETHING_NEW', count: 9 },
  ],
  override: null,
};
const riskOverridden = {
  highRisk: false,
  reasons: [{ code: 'LOW_REPUTATION', points: 40 }],
  override: { until: '2026-12-31T10:00:00Z', reason: 'Khách đã trả đủ phí, chờ hệ thống cập nhật', byName: 'Quản lý B', at: '2026-12-24T03:00:00Z' },
};

beforeEach(() => {
  setActivePinia(createPinia());
  apiClientMock.get.mockReset();
  apiClientMock.post.mockReset();
  apiClientMock.delete.mockReset();
});

describe('customer risk API', () => {
  it('keeps only known reasons and a valid override', () => {
    const risk = mapCustomerRisk({ data: riskOn });
    expect(risk.highRisk).toBe(true);
    expect(risk.reasons.map((r) => r.code)).toEqual(['INSPECTION_FEE_OVERDUE', 'CANCEL_AFTER_ASSIGN']);
    expect(risk.override).toBeNull();
    expect(mapCustomerRisk({ data: { ...riskOn, override: { until: 'not a date', reason: 'x' } } }).override).toBeNull();
    expect(mapCustomerRisk({ data: riskOverridden }).override).toMatchObject({ byName: 'Quản lý B' });
    expect(() => mapCustomerRisk({ data: { reasons: [] } })).toThrow();
  });

  it('reads, overrides with a POST body and clears with a DELETE body on the agreed paths', async () => {
    apiClientMock.get.mockResolvedValue({ data: { data: riskOn } });
    await customerRiskApi.get('cus 1', scope());
    expect(apiClientMock.get.mock.calls[0][0]).toBe('/users/cus%201/risk');
    expect(apiClientMock.get.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer token-sm');

    apiClientMock.post.mockResolvedValue({ data: {} });
    await customerRiskApi.override('cus-1', { days: 14, reason: '  Khách đã trả phí qua quầy  ', requestId: 'r-1' }, scope());
    expect(apiClientMock.post.mock.calls[0][0]).toBe('/users/cus-1/risk/override');
    expect(apiClientMock.post.mock.calls[0][1]).toEqual({ days: 14, reason: 'Khách đã trả phí qua quầy', requestId: 'r-1' });

    apiClientMock.delete.mockResolvedValue({ data: {} });
    await customerRiskApi.clearOverride('cus-1', { reason: 'Khách lại hủy sau khi có thợ', requestId: 'r-2' }, scope());
    expect(apiClientMock.delete.mock.calls[0][0]).toBe('/users/cus-1/risk/override');
    expect(apiClientMock.delete.mock.calls[0][1].data).toEqual({ reason: 'Khách lại hủy sau khi có thợ', requestId: 'r-2' });
  });

  it('maps history rows and names refusals', () => {
    const rows = mapCustomerRiskHistory({ data: { items: [
      { id: 'h1', action: 'OVERRIDE', days: 7, reason: 'Lý do một hai ba', byName: 'A', at: '2026-12-20T00:00:00Z' },
      { id: 'h2', action: 'CLEAR', reason: 'Lý do bốn năm sáu', byName: 'B', at: '2026-12-21T00:00:00Z' },
      'junk',
    ] } });
    expect(rows.map((r) => r.action)).toEqual(['override', 'clear']);
    expect(customerRiskWriteFailure(httpError(403))).toBe('forbidden');
    expect(customerRiskWriteFailure(httpError(409))).toBe('conflict');
    expect(customerRiskWriteFailure(httpError(500))).toBe('failed');
    expect(customerRiskWriteFailure(httpErrorCode(409, 'CUSTOMER_RISK_OVERRIDE_STATE_CHANGED'))).toBe('conflict');
    expect(customerRiskWriteFailure(httpErrorCode(409, 'CUSTOMER_RISK_REQUEST_REUSED'))).toBe('reused');
  });

  it('reads the BE history shape: set and revoke, time from at', () => {
    const rows = mapCustomerRiskHistory({ data: [
      { action: 'set', at: '2026-12-24T03:00:00Z', byName: 'Quản lý B', reason: 'Khách đã trả đủ phí', until: '2026-12-31T03:00:00Z', days: 7 },
      { action: 'revoke', at: '2026-12-25T03:00:00Z', byName: 'Quản lý C', reason: 'Khách lại hủy sau khi có thợ', until: null, days: null },
    ] });
    expect(rows.map((r) => r.action)).toEqual(['override', 'clear']);
    expect(rows.map((r) => customerRiskHistoryTitle(r))).toEqual(['Tạm bỏ nhãn 7 ngày', 'Khôi phục nhãn']);
    expect(rows[1]!.at).toBe('2026-12-25T03:00:00Z');
  });

  it('says each reason in words', () => {
    const [fee, cancel] = mapCustomerRisk({ data: riskOn }).reasons;
    expect(customerRiskReasonText(fee!)).toBe('Còn 2 phí kiểm tra quá hạn chưa trả');
    expect(customerRiskReasonText(cancel!)).toBe('Hủy 3 lần sau khi đã có thợ nhận trong 30 ngày');
    expect(customerRiskReasonText(mapCustomerRisk({ data: riskOverridden }).reasons[0]!)).toBe('Điểm uy tín thấp (40 điểm)');
  });
});

describe('"Rủi ro khi nhận việc" in the customer drawer', () => {
  function mountSection() {
    return mount(CustomerRiskSection, { props: { customerId: 'cus-1' }, global: { stubs: { Teleport: true } } });
  }

  it('shows the label and only the reasons that are true; no override button without the permission', async () => {
    signIn(['user:read_all', 'customer_risk:read']);
    apiClientMock.get.mockResolvedValue({ data: { data: riskOn } });
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-badge"]').text()).toContain('Rủi ro cao');
    expect(wrapper.findAll('[data-testid="customer-risk-reason"]')).toHaveLength(2);
    expect(wrapper.find('[data-testid="customer-risk-override-open"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says "Không có cảnh báo" when nothing is true', async () => {
    signIn(['customer_risk:read']);
    apiClientMock.get.mockResolvedValue({ data: { data: { highRisk: false, reasons: [], override: null } } });
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-none"]').text()).toBe('Không có cảnh báo');
    expect(wrapper.get('[data-testid="customer-risk-badge"]').text()).toBe('Không có nhãn');
    wrapper.unmount();
  });

  it('Admin never sees the buttons, even with the permission (BE refuses Admin)', async () => {
    signIn(['customer_risk:read', 'customer_risk:override'], UserRole.ADMIN);
    apiClientMock.get.mockResolvedValue({ data: { data: riskOverridden } });
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-risk-override-line"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="customer-risk-restore-open"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-risk-override-open"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([404, 503])('a %s on read says "Chưa tải được", never "Không có cảnh báo"', async (status) => {
    signIn(['customer_risk:read']);
    apiClientMock.get.mockRejectedValue(httpError(status));
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-error"]').text()).toContain('Chưa tải được');
    expect(wrapper.find('[data-testid="customer-risk-none"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="customer-risk-badge"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('409 CUSTOMER_RISK_REQUEST_REUSED stays in the dialog and sends a new requestId next time', async () => {
    signIn(['customer_risk:read', 'customer_risk:override']);
    apiClientMock.get.mockResolvedValue({ data: { data: riskOn } });
    apiClientMock.post.mockRejectedValueOnce(httpErrorCode(409, 'CUSTOMER_RISK_REQUEST_REUSED')).mockResolvedValueOnce({ data: {} });
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.get('[data-testid="customer-risk-override-open"]').trigger('click');
    await wrapper.get('[data-testid="customer-risk-dialog-reason"]').setValue('Khách đã trả đủ phí kiểm tra qua quầy');
    const confirm = () => wrapper.findAll('button').find((b) => b.text() === 'Tạm bỏ nhãn')!;
    await confirm().trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-dialog-error"]').text()).toContain('bấm lại');
    await confirm().trigger('click');
    await flushPromises();
    const [first, second] = apiClientMock.post.mock.calls.map((call) => call[1].requestId);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
    wrapper.unmount();
  });

  it('a 403 on read says "Bạn chưa có quyền"', async () => {
    signIn(['customer_risk:read']);
    apiClientMock.get.mockRejectedValue(httpError(403));
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-denied"]').text()).toContain('Bạn chưa có quyền');
    wrapper.unmount();
  });

  it('hides the label for the chosen days with a required reason, then reads the state again', async () => {
    signIn(['customer_risk:read', 'customer_risk:override']);
    apiClientMock.get.mockResolvedValueOnce({ data: { data: riskOn } }).mockResolvedValueOnce({ data: { data: riskOverridden } });
    apiClientMock.post.mockResolvedValue({ data: {} });
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.get('[data-testid="customer-risk-override-open"]').trigger('click');
    expect(wrapper.text()).toContain('Thợ sẽ không thấy nhãn tới');
    await wrapper.get('[data-testid="customer-risk-days-14"]').setValue(true);
    const confirm = () => wrapper.findAll('button').find((b) => b.text() === 'Tạm bỏ nhãn')!;
    await wrapper.get('[data-testid="customer-risk-dialog-reason"]').setValue('ngắn');
    expect(confirm().attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="customer-risk-dialog-reason"]').setValue('Khách đã trả đủ phí kiểm tra qua quầy');
    await confirm().trigger('click');
    await flushPromises();
    const body = apiClientMock.post.mock.calls[0][1];
    expect(body).toMatchObject({ days: 14, reason: 'Khách đã trả đủ phí kiểm tra qua quầy' });
    expect(typeof body.requestId).toBe('string');
    expect(body.requestId.length).toBeGreaterThan(0);
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="customer-risk-override-line"]').text()).toContain('Đang tạm bỏ nhãn tới');
    expect(wrapper.get('[data-testid="customer-risk-override-line"]').text()).toContain('Quản lý B');
    expect(wrapper.find('[data-testid="customer-risk-restore-open"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="customer-risk-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a 409 closes the dialog, says the label changed and reads it again; a 403 stays in the dialog', async () => {
    signIn(['customer_risk:read', 'customer_risk:override']);
    apiClientMock.get.mockResolvedValue({ data: { data: riskOverridden } });
    apiClientMock.delete.mockRejectedValueOnce(httpError(403)).mockRejectedValueOnce(httpError(409));
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.get('[data-testid="customer-risk-restore-open"]').trigger('click');
    await wrapper.get('[data-testid="customer-risk-dialog-reason"]').setValue('Khách lại hủy sau khi có thợ nhận');
    const confirm = () => wrapper.findAll('button').find((b) => b.text() === 'Khôi phục nhãn' && b.element.closest('[role="dialog"]'))!;
    await confirm().trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-dialog-error"]').text()).toContain('Bạn chưa có quyền');
    await confirm().trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="customer-risk-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="customer-risk-notice"]').text()).toContain('vừa thay đổi');
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('loads the history only when it is opened', async () => {
    signIn(['customer_risk:read']);
    apiClientMock.get.mockImplementation((url: string) => url.endsWith('/history')
      ? Promise.resolve({ data: { data: [{ id: 'h1', action: 'OVERRIDE', days: 7, reason: 'Lý do một hai ba', byName: 'A', at: '2026-12-20T00:00:00Z' }] } })
      : Promise.resolve({ data: { data: riskOn } }));
    const wrapper = mountSection();
    await flushPromises();
    expect(apiClientMock.get.mock.calls.some(([url]) => url.endsWith('/history'))).toBe(false);
    await wrapper.get('[data-testid="customer-risk-history-toggle"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="customer-risk-history-row"]').text()).toContain('Tạm bỏ nhãn 7 ngày');
    wrapper.unmount();
  });
});

const customerRow = {
  id: 'c1', code: 'KH-001', fullName: 'Trần Thị Khách', maskedPhone: '••••5678', maskedEmail: null,
  accountStatus: 'active', bookingSuspendedUntil: null, identityStatus: 'verified', reputationPoints: 40,
  activeBookingsCount: 1, activeOrdersCount: 0, latestOrderAt: null, createdAt: '2026-02-03T04:05:06Z',
};
const customerDetail = {
  ...customerRow,
  highRisk: true,
  identityReviewedAt: null, recentBookings: [], recentOrders: [], supportCases: [], warrantyClaims: [],
  availableSections: { orders: false, bookings: false, support: false, warranty: false, reputation: true, kyc: false },
};

describe('customer look-up', () => {
  async function mountDirectory(path: string, permissions: string[]) {
    signIn(permissions);
    apiClientMock.get.mockImplementation((url: string) => {
      if (url.endsWith('/risk')) return Promise.resolve({ data: { data: riskOn } });
      if (url.includes('/customers/')) return Promise.resolve({ data: { data: customerDetail } });
      return Promise.resolve({ data: { data: [
        { ...customerRow, highRisk: true },
        { ...customerRow, id: 'c2', code: 'KH-002', highRisk: false },
        { ...customerRow, id: 'c3', code: 'KH-003', highRisk: null },
      ], meta: { total: 3 } } });
    });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/directory/customers', component: SmCustomerDirectoryPage }] });
    await router.push(path);
    const wrapper = mount(SmCustomerDirectoryPage, { global: { plugins: [router], stubs: { Teleport: true } } });
    await flushPromises();
    return { wrapper, router };
  }

  it('marks only the high-risk row', async () => {
    const { wrapper } = await mountDirectory('/console/directory/customers', ['user:read_all']);
    expect(wrapper.get('[data-testid="customer-row-c1"]').find('[data-testid="customer-row-high-risk"]').text()).toContain('Rủi ro cao');
    expect(wrapper.get('[data-testid="customer-row-c2"]').find('[data-testid="customer-row-high-risk"]').exists()).toBe(false);
    // null = the reader lacks customer_risk:read: no chip either.
    expect(wrapper.get('[data-testid="customer-row-c3"]').find('[data-testid="customer-row-high-risk"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('?customer= opens that drawer with the risk part above "Điểm uy tín", then leaves the address', async () => {
    const { wrapper, router } = await mountDirectory('/console/directory/customers?q=KH-001&customer=c1', ['user:read_all', 'customer_risk:read']);
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(true);
    const html = wrapper.html();
    expect(html.indexOf('customer-risk-section')).toBeGreaterThan(-1);
    expect(html.indexOf('customer-risk-section')).toBeLessThan(html.indexOf('directory-section-reputation'));
    expect(router.currentRoute.value.query.customer).toBeUndefined();
    expect(router.currentRoute.value.query.q).toBe('KH-001');
    wrapper.unmount();
  });

  it('no risk part without customer_risk:read', async () => {
    const { wrapper } = await mountDirectory('/console/directory/customers?customer=c1', ['user:read_all']);
    expect(wrapper.find('[data-testid="customer-drawer"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="customer-risk-section"]').exists()).toBe(false);
    expect(apiClientMock.get.mock.calls.some(([url]) => String(url).endsWith('/risk'))).toBe(false);
    wrapper.unmount();
  });
});
