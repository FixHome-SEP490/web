import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { routeLocationKey, routerKey } from 'vue-router';
import { toast } from 'vue-sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../src/api/client';
import CustomerVouchersPage from '../src/pages/customer/CustomerVouchersPage.vue';
import ConsoleVouchersPage from '../src/pages/console/ConsoleVouchersPage.vue';
import { useAuthStore } from '../src/stores/auth.store';
import { UserRole } from '../src/types';

vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('../src/api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getHttpStatus: (e: { response?: { status: number } }) => e?.response?.status,
  registerAuthSessionInvalidator: vi.fn(), registerTokenRefreshed: vi.fn(),
}));

const policy = { discount: 'PERCENT', value: 15, capVnd: 90000, minimumVnd: 200000,
  categoryIds: [], serviceIds: [], components: ['LABOR', 'PARTS'] };
const campaign = { id: '35acbd0e-e3c0-4f57-a691-1836b32b64a9', code: 'FIXHOME15', name: 'Chăm sóc thiết bị',
  kind: 'GENERAL', policy, startsAt: '2026-10-01T00:00:00+07:00', endsAt: '2026-11-30T23:59:59+07:00',
  active: true, quota: 100, redeemed: 7 };
const claim = { id: '049e921e-84e2-4bfa-8ac4-02cd254eb403', campaignId: campaign.id,
  status: 'CLAIMED', redeemedAt: null, policySnapshot: policy,
  campaign: { code: campaign.code, name: campaign.name, kind: campaign.kind,
    startsAt: campaign.startsAt, endsAt: campaign.endsAt, active: true } };
const response = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'Success', data } });

function mountWalletPage(pinia: ReturnType<typeof createPinia>, returnTo?: string) {
  const currentRoute = reactive({ fullPath: '/app/vouchers', query: returnTo ? { returnTo } : {} });
  const router = {
    resolve: vi.fn((value: string) => {
      const target = new URL(value, 'https://fixhome.test');
      const name = target.pathname.startsWith('/app/orders/') ? 'customer-order-detail'
        : target.pathname.startsWith('/app/visits/') ? 'customer-visit' : 'not-found';
      return { name, path: target.pathname, query: Object.fromEntries(target.searchParams), hash: target.hash };
    }),
    push: vi.fn(),
  };
  const wrapper = mount(CustomerVouchersPage, {
    global: {
      plugins: [pinia],
      provide: { [routeLocationKey]: currentRoute, [routerKey]: router },
    },
  });
  return { wrapper, router };
}

function session(role = UserRole.CUSTOMER, id = 'customer-1') {
  const pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().setAuth('test-session', { id, role, fullName: 'Khách kiểm thử' } as Parameters<ReturnType<typeof useAuthStore>['setAuth']>[1]);
  return pinia;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-01T00:00:00+07:00'));
  vi.mocked(apiClient.get).mockImplementation(async url => {
    if (url === '/vouchers/wallet') return response([claim]);
    if (url === '/vouchers/general') return response([]);
    if (url === '/vouchers/campaigns') return response([campaign]);
    if (url === '/admin/categories') return response([]);
    if (url === '/admin/services') return { data: { ...response([]).data, meta: { page: 1, limit: 100, total: 0, totalPages: 0 } } };
    throw new Error('Unexpected read');
  });
});

afterEach(() => vi.restoreAllMocks());

describe('authenticated voucher pages', () => {
  it('reads the owned wallet without fabricating quota or eligibility from CLAIMED', async () => {
    const { wrapper } = mountWalletPage(session());
    await flushPromises();
    expect(apiClient.get).toHaveBeenCalledWith('/vouchers/wallet');
    expect(wrapper.text()).toContain('Chăm sóc thiết bị');
    expect(wrapper.text()).toContain('Giảm 15%');
    expect(wrapper.text()).not.toContain('100 lượt');
    expect(wrapper.text()).not.toContain('Đang hoạt động');
    wrapper.unmount();
  });

  it('claims a normalized manual code once and waits for the server before showing success', async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiClient.post).mockReturnValue(new Promise(r => { resolve = r; }));
    const { wrapper } = mountWalletPage(session());
    await flushPromises();
    await wrapper.get('input[aria-label="Mã ưu đãi"]').setValue(' fixhome15 ');
    const button = wrapper.get('button[aria-label="Lưu mã vào ví"]');
    await button.trigger('click');
    await button.trigger('click');
    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/vouchers/claim', { code: 'FIXHOME15' });
    expect(toast.success).not.toHaveBeenCalled();
    expect(button.attributes('disabled')).toBeDefined();
    resolve(response(claim));
    await flushPromises();
    expect(toast.success).toHaveBeenCalledWith('Đã lưu mã ưu đãi vào ví.');
    wrapper.unmount();
  });

  it('does not let a late wallet response populate a different account', async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiClient.get).mockReturnValueOnce(new Promise(r => { resolve = r; }));
    const pinia = session();
    const { wrapper } = mountWalletPage(pinia);
    useAuthStore().user = null;
    await flushPromises();
    resolve(response([claim]));
    await flushPromises();
    expect(wrapper.text()).not.toContain('Chăm sóc thiết bị');
    expect(wrapper.text()).toContain('Đăng nhập');
    wrapper.unmount();
  });

  it('shows a recoverable load error and never converts it to an empty wallet', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce({ response: { status: 503 } });
    const { wrapper } = mountWalletPage(session());
    await flushPromises();
    expect(wrapper.text()).not.toContain('Ví ưu đãi của bạn đang trống');
    await wrapper.get('button[aria-label="Thử lại"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Chăm sóc thiết bị');
    wrapper.unmount();
  });

  it('denies non-admin access without making a campaign request', async () => {
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.SERVICE_MANAGER)] } });
    await flushPromises();
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Quản trị viên');
    wrapper.unmount();
  });

  it('discovers server-filtered general offers and claims their code without needing a quota counter', async () => {
    vi.mocked(apiClient.get).mockImplementation(async url => url === '/vouchers/general'
      ? response([{ id: campaign.id, code: 'GENERAL20', name: 'Chăm sóc định kỳ', policy, startsAt: campaign.startsAt, endsAt: campaign.endsAt }])
      : response([claim]));
    vi.mocked(apiClient.post).mockResolvedValue(response({ ...claim, campaign: { ...claim.campaign, code: 'GENERAL20' } }));
    const { wrapper } = mountWalletPage(session());
    await flushPromises();
    await wrapper.get('[data-voucher-tab="general"]').trigger('click');
    expect(wrapper.text()).toContain('Chăm sóc định kỳ');
    const button = wrapper.get('button[aria-label="Lưu vào ví"]');
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    await flushPromises();
    expect(apiClient.post).toHaveBeenCalledWith('/vouchers/claim', { code: 'GENERAL20' });
    wrapper.unmount();
  });

  it('returns an owned wallet voucher to the originating SOLO checkout with its claim id', async () => {
    const { wrapper, router } = mountWalletPage(session(), '/app/orders/order-42?step=payment');
    await flushPromises();
    const returnPanel = wrapper.get('[data-testid="voucher-return-to-checkout"]');
    await returnPanel.get('button').trigger('click');
    expect(router.push).toHaveBeenCalledWith({
      path: '/app/orders/order-42',
      query: { step: 'payment', voucherClaimId: claim.id },
      hash: '',
    });
    wrapper.unmount();
  });

  it('returns a newly claimed GENERAL campaign to the originating VisitGroup checkout', async () => {
    vi.mocked(apiClient.get).mockImplementation(async url => url === '/vouchers/general'
      ? response([{ id: campaign.id, code: 'GENERAL20', name: 'Ưu đãi chung', policy, startsAt: campaign.startsAt, endsAt: campaign.endsAt }])
      : response([claim]));
    vi.mocked(apiClient.post).mockResolvedValue(response({
      ...claim,
      id: '88564cbc-edab-4ad7-b706-ed077904a0d2',
      campaign: { ...claim.campaign, code: 'GENERAL20', kind: 'GENERAL' },
    }));
    const { wrapper, router } = mountWalletPage(session(), '/app/visits/visit-78?tab=checkout');
    await flushPromises();
    await wrapper.get('[data-voucher-tab="general"]').trigger('click');
    await wrapper.get('button[aria-label="Lưu vào ví"]').trigger('click');
    await flushPromises();
    expect(router.push).toHaveBeenCalledWith({
      path: '/app/visits/visit-78',
      query: { tab: 'checkout', voucherClaimId: '88564cbc-edab-4ad7-b706-ed077904a0d2' },
      hash: '',
    });
    wrapper.unmount();
  });

  it('rejects external and non-checkout return paths', async () => {
    const external = mountWalletPage(session(), 'https://evil.example/app/orders/order-42');
    await flushPromises();
    expect(external.wrapper.find('[data-testid="voucher-return-to-checkout"]').exists()).toBe(false);
    external.wrapper.unmount();

    const admin = mountWalletPage(session(), '/app/admin/vouchers');
    await flushPromises();
    expect(admin.wrapper.find('[data-testid="voucher-return-to-checkout"]').exists()).toBe(false);
    admin.wrapper.unmount();
  });

  it('displays persisted successful quota progress and toggles status through the real contract', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue(response({ ...campaign, active: false }));
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.ADMIN)] } });
    await flushPromises();
    expect(wrapper.text()).toContain('7 / 100');
    expect(wrapper.text()).not.toContain('93 lượt còn lại');
    await wrapper.get('button[aria-label="Tạm dừng Chăm sóc thiết bị"]').trigger('click');
    await flushPromises();
    expect(apiClient.patch).toHaveBeenCalledWith(`/vouchers/campaigns/${campaign.id}/status`, { active: false });
    expect(wrapper.text()).toContain('Tạm dừng');
    wrapper.unmount();
  });

  it('grants a personal voucher using a stable idempotency identity after an uncertain response', async () => {
    const personal = { ...campaign, kind: 'PERSONAL' };
    vi.mocked(apiClient.get).mockImplementation(async url => {
      if (url === '/vouchers/campaigns') return response([personal]);
      if (url === '/admin/users') return { data: { ...response([{ id: '71617cef-41b7-40bb-81c8-d6ad64b022ac', fullName: 'Khách nhận ưu đãi', email: 'customer@example.test', phoneNumber: null, role: 'customer', status: 'active', isActive: true, createdAt: campaign.startsAt, updatedAt: campaign.startsAt }]).data, meta: { page: 1, limit: 10, total: 1, totalPages: 1 } } };
      return { data: { ...response([]).data, meta: { page: 1, limit: 100, total: 0, totalPages: 0 } } };
    });
    vi.mocked(apiClient.post).mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce(response({ granted: [{ customerId: '71617cef-41b7-40bb-81c8-d6ad64b022ac', claimId: claim.id }], skipped: [] }));
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.ADMIN)] } });
    await flushPromises();
    await wrapper.get('[data-console-voucher-tab="compensation"]').trigger('click');
    await wrapper.get('#voucher-grant-campaign').setValue(campaign.id);
    await wrapper.get('#voucher-grant-search').setValue('Khách');
    await wrapper.get('[data-testid="voucher-customer-search"]').trigger('submit');
    await flushPromises();
    await wrapper.get('[data-testid="voucher-grant-customer"]').trigger('click');
    await wrapper.get('[data-testid="voucher-grant-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Đã cấp voucher cá nhân');
    await wrapper.get('[data-testid="voucher-grant-form"]').trigger('submit');
    await flushPromises();
    const [first, retry] = vi.mocked(apiClient.post).mock.calls;
    expect(first[0]).toBe(`/vouchers/campaigns/${campaign.id}/grants/batch`);
    expect(first[1]).toEqual({ grants: [{ customerId: '71617cef-41b7-40bb-81c8-d6ad64b022ac', grantId: expect.stringMatching(/^[0-9a-f-]{36}$/) }] });
    expect(retry).toEqual(first);
    expect(wrapper.text()).toContain('Đã cấp voucher cá nhân cho 1 khách.');
    wrapper.unmount();
  });

  it('grants one personal voucher to several chosen customers and reports who was skipped (PO 08/12/2026)', async () => {
    const personal = { ...campaign, kind: 'PERSONAL' };
    const people = [
      { id: '71617cef-41b7-40bb-81c8-d6ad64b022ac', fullName: 'Nguyễn Thị Lan', email: 'lan@example.test', phoneNumber: '0901234567' },
      { id: '1f0b8d4e-6c7a-4e44-9a1b-2d3c4e5f6a7b', fullName: 'Trần Văn Bình', email: 'binh@example.test', phoneNumber: null },
    ].map(p => ({ ...p, role: 'customer', status: 'active', isActive: true, createdAt: campaign.startsAt, updatedAt: campaign.startsAt }));
    vi.mocked(apiClient.get).mockImplementation(async url => {
      if (url === '/vouchers/campaigns') return response([personal]);
      if (url === '/admin/users') return { data: { ...response(people).data, meta: { page: 1, limit: 10, total: 2, totalPages: 1 } } };
      return { data: { ...response([]).data, meta: { page: 1, limit: 20, total: 0, totalPages: 0 } } };
    });
    vi.mocked(apiClient.post).mockResolvedValueOnce(response({
      granted: [{ customerId: people[0].id, claimId: claim.id }],
      skipped: [{ customerId: people[1].id, reason: 'ALREADY_GRANTED' }],
    }));
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.ADMIN)] } });
    await flushPromises();
    await wrapper.get('[data-console-voucher-tab="compensation"]').trigger('click');
    await wrapper.get('#voucher-grant-campaign').setValue(campaign.id);
    await wrapper.get('#voucher-grant-search').setValue('+84 90');
    await wrapper.get('[data-testid="voucher-customer-search"]').trigger('submit');
    await flushPromises();
    expect(apiClient.get).toHaveBeenCalledWith('/admin/users', { params: expect.objectContaining({ search: '+84 90', role: 'customer' }) });
    for (const button of wrapper.findAll('[data-testid="voucher-grant-customer"]')) await button.trigger('click');
    expect(wrapper.text()).toContain('Đã chọn 2 khách');
    expect(wrapper.text()).toContain('Cấp cho 2 khách');
    // Clicking a chosen customer again takes them off the list.
    await wrapper.findAll('[data-testid="voucher-grant-customer"]')[1].trigger('click');
    expect(wrapper.text()).toContain('Đã chọn 1 khách');
    await wrapper.findAll('[data-testid="voucher-grant-customer"]')[1].trigger('click');
    await wrapper.get('[data-testid="voucher-grant-form"]').trigger('submit');
    await flushPromises();
    const [url, body] = vi.mocked(apiClient.post).mock.calls[0];
    expect(url).toBe(`/vouchers/campaigns/${campaign.id}/grants/batch`);
    expect((body as { grants: { customerId: string }[] }).grants.map(g => g.customerId)).toEqual(people.map(p => p.id));
    expect(wrapper.text()).toContain('Đã cấp voucher cá nhân cho 1 khách. Bỏ qua Trần Văn Bình vì đang có voucher này chưa dùng.');
    expect(wrapper.text()).toContain('Chưa chọn khách nào.');
    wrapper.unmount();
  });

  it('lists granted vouchers with who got them and whether used, and deletes an unused one after confirming', async () => {
    const personal = { ...campaign, kind: 'PERSONAL' };
    const grant = (id: string, state: string, usedAt: string | null, fullName: string) => ({
      id, grantedAt: '2026-11-01T09:00:00+07:00', usedAt, state, holding: false,
      campaign: { id: campaign.id, code: 'TANGBAN', name: 'Tri ân khách', discount: 'FIXED', value: 50000, capVnd: null, minimumVnd: 0, endsAt: campaign.endsAt, status: 'PUBLISHED' },
      customer: { id: id.replace(/.$/, '0'), fullName, email: 'lan@example.test', phoneNumber: '0901234567' },
    });
    const rows = [grant('a1b2c3d4-0000-4000-8000-000000000001', 'UNUSED', null, 'Nguyễn Thị Lan'),
      grant('a1b2c3d4-0000-4000-8000-000000000002', 'USED', '2026-11-05T10:00:00+07:00', 'Trần Văn Bình')];
    let listed = rows;
    vi.mocked(apiClient.get).mockImplementation(async url => {
      if (url === '/vouchers/campaigns') return response([personal]);
      if (url === '/vouchers/grants') return { data: { ...response(listed).data, meta: { page: 1, limit: 20, total: listed.length, totalPages: 1 } } };
      return { data: { ...response([]).data, meta: { page: 1, limit: 100, total: 0, totalPages: 0 } } };
    });
    vi.mocked(apiClient.delete).mockImplementation(async () => { listed = [rows[1]]; return response({ id: rows[0].id, revoked: true }); });
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.ADMIN)] }, attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-console-voucher-tab="compensation"]').trigger('click');
    await flushPromises();
    const list = wrapper.get('[data-testid="voucher-grant-list"]');
    expect(list.text()).toContain('Nguyễn Thị Lan');
    expect(list.text()).toContain('Chưa dùng');
    expect(list.text()).toContain('Đã dùng');
    expect(list.text()).toContain('Giảm 50.000');
    // Only the unused voucher can be deleted.
    expect(list.findAll('[data-testid="voucher-grant-delete"]')).toHaveLength(1);
    await wrapper.get('#voucher-grant-list-search').setValue('  0901 234 ');
    await wrapper.get('[data-testid="voucher-grant-list-search"]').trigger('submit');
    await flushPromises();
    expect(apiClient.get).toHaveBeenLastCalledWith('/vouchers/grants', { params: { page: 1, limit: 20, search: '0901 234' } });
    await wrapper.get('#voucher-grant-list-status').setValue('USED');
    await flushPromises();
    expect(apiClient.get).toHaveBeenLastCalledWith('/vouchers/grants', { params: { page: 1, limit: 20, search: '0901 234', status: 'USED' } });
    await list.get('[data-testid="voucher-grant-delete"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('Voucher TANGBAN sẽ biến mất khỏi ví của Nguyễn Thị Lan');
    const confirm = [...document.body.querySelectorAll('[role="dialog"] button')].find(b => b.textContent?.trim() === 'Xoá voucher')!;
    confirm.click();
    await flushPromises();
    expect(apiClient.delete).toHaveBeenCalledWith(`/vouchers/grants/${rows[0].id}`);
    expect(wrapper.text()).toContain('Đã xoá voucher TANGBAN của Nguyễn Thị Lan.');
    expect(wrapper.findAll('[data-testid="voucher-grant-row"]').map(r => r.text()).join(' ')).not.toContain('Nguyễn Thị Lan');
    wrapper.unmount();
  });

  it('deletes a campaign only after confirming and takes it off the list (PO 08/12/2026)', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue(response({ id: campaign.id, deleted: true }));
    const wrapper = mount(ConsoleVouchersPage, { global: { plugins: [session(UserRole.ADMIN)] }, attachTo: document.body });
    await flushPromises();
    await wrapper.get(`button[aria-label="Thao tác ${campaign.name}"]`).trigger('click');
    await wrapper.get(`button[aria-label="Xoá chiến dịch ${campaign.name}"]`).trigger('click');
    await flushPromises();
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Đơn đã thanh toán, hoá đơn và tiền của thợ giữ nguyên.');
    [...document.body.querySelectorAll('[role="dialog"] button')].find(b => b.textContent?.trim() === 'Quay lại')!.click();
    await flushPromises();
    expect(apiClient.delete).not.toHaveBeenCalled();
    await wrapper.get(`button[aria-label="Thao tác ${campaign.name}"]`).trigger('click');
    await wrapper.get(`button[aria-label="Xoá chiến dịch ${campaign.name}"]`).trigger('click');
    await flushPromises();
    [...document.body.querySelectorAll('[role="dialog"] button')].find(b => b.textContent?.trim() === 'Xoá chiến dịch')!.click();
    await flushPromises();
    expect(apiClient.delete).toHaveBeenCalledWith(`/vouchers/campaigns/${campaign.id}`);
    expect(wrapper.text()).toContain('Đã xoá chiến dịch ưu đãi.');
    expect(wrapper.text()).not.toContain('FIXHOME15');
    wrapper.unmount();
  });
});
