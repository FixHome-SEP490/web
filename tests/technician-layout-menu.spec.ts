import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

/**
 * The technician shell lists each destination once: the sidebar on wide screens,
 * the bottom tabs on phones, and the avatar menu only for what the tabs lack.
 */

const { route, push, toast, wallet, profileApi, orders, cooperation, warranty } = vi.hoisted(() => ({
  warranty: { listMine: vi.fn() },
  cooperation: { getMine: vi.fn() },
  orders: { getTechnicianJobs: vi.fn(), getTechnicianJobsPage: vi.fn() },
  route: { meta: {} as Record<string, unknown> },
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  wallet: { balance: 500000, minimumBalance: 200000, eligibleForJobs: true },
  profileApi: { getMyProfile: vi.fn(), updateMyProfile: vi.fn(), reportLocation: vi.fn() },
}));

// The template's <img src="/logo.png"> becomes an import under Vite.
vi.mock('/logo.png', () => ({ default: '/logo.png' }));
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push }) }));
vi.mock('vue-sonner', () => ({ toast }));
vi.mock('../src/stores/auth', () => ({
  useAuthStore: () => ({ user: { fullName: 'Phạm Đức Toàn', avatarUrl: null }, logout: vi.fn() }),
}));
vi.mock('../src/stores/chat.store', () => ({
  useChatStore: () => ({ initSocket: vi.fn(), totalUnreadCount: 0 }),
}));
vi.mock('../src/stores/call.store', () => ({ useCallStore: () => ({ initCallSignalling: vi.fn() }) }));
vi.mock('../src/api/orders.api', () => ({ ordersApi: orders }));
vi.mock('../src/api/warranty-claims.api', () => ({ warrantyClaimsApi: warranty }));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { getMyInvitations: vi.fn().mockResolvedValue([]) } }));
vi.mock('../src/api/technician-profile.api', () => ({ technicianProfileApi: profileApi }));
vi.mock('../src/api/technician-onboarding.api', () => ({
  technicianOnboardingApi: { getStatus: vi.fn().mockResolvedValue({ onboardingStatus: 'approved', verificationStatus: 'verified' }) },
}));
vi.mock('../src/api/technician-cooperation.api', () => ({ technicianCooperationSelfApi: cooperation }));
vi.mock('../src/api/wallet.api', () => ({
  walletApi: { getMyWallet: vi.fn(async () => ({ ...wallet })) },
}));

import TechnicianLayout from '../src/layouts/TechnicianLayout.vue';

const RouterLink = defineComponent({
  props: { to: { type: String, required: true } },
  setup(props, { slots }) {
    return () => h('a', { href: props.to }, slots.default?.());
  },
});

const stubs = {
  'router-link': RouterLink,
  RouterLink,
  'router-view': true,
  ChatFloatingWidget: true,
  CallOverlay: true,
  NotificationBellDropdown: true,
};

async function mountLayout() {
  const wrapper = mount(TechnicianLayout, { global: { stubs } });
  await flushPromises();
  return wrapper;
}

const textOf = (wrapper: Awaited<ReturnType<typeof mountLayout>>, text: string) =>
  wrapper.findAll('a, button').filter((el) => el.text().trim() === text);

describe('TechnicianLayout menus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(wallet, { balance: 500000, eligibleForJobs: true });
    profileApi.getMyProfile.mockResolvedValue({ isAvailable: true });
    profileApi.updateMyProfile.mockResolvedValue({});
    orders.getTechnicianJobsPage.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 1 });
    cooperation.getMine.mockResolvedValue({ state: 'ACTIVE' });
    warranty.listMine.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 1 });
  });

  it('shows the warranty claims to act on in the avatar menu and the sidebar, with the same number', async () => {
    const totals: Record<string, number> = { submitted: 1, accepted: 2, in_progress: 1 };
    warranty.listMine.mockImplementation(async ({ status }: { status: string }) => ({ items: [], total: totals[status] ?? 50, page: 1, pageSize: 1 }));
    const wrapper = await mountLayout();
    await wrapper.get('button[aria-label="Tài khoản"]').trigger('click');
    expect(wrapper.get('[data-testid="tech-menu-warranty-badge"]').text()).toBe('4 yêu cầu cần xử lý');
    expect(wrapper.get('a[href="/tech/warranty?tab=todo"]').text()).toContain('Bảo hành');
    expect(wrapper.findAll('a[href="/tech/warranty"]').some((a) => a.text().includes('4'))).toBe(true);
    wrapper.unmount();
  });

  it('counts the jobs being worked on with one small request, not the whole job list', async () => {
    orders.getTechnicianJobsPage.mockResolvedValue({ items: [{ id: 'o-1' }], total: 3, page: 1, pageSize: 1 });
    const wrapper = await mountLayout();
    expect(orders.getTechnicianJobsPage).toHaveBeenCalledTimes(1);
    expect(orders.getTechnicianJobsPage).toHaveBeenCalledWith(1, 1, { statuses: ['accepted', 'en_route', 'under_repair'] });
    expect(orders.getTechnicianJobs).not.toHaveBeenCalled();
    expect(wrapper.findAll('a[href="/tech/jobs"]').some((a) => a.text().includes('3'))).toBe(true);
    wrapper.unmount();
  });

  it('will not switch jobs on below the deposit floor and points to the wallet', async () => {
    Object.assign(wallet, { balance: 0, eligibleForJobs: false });
    profileApi.getMyProfile.mockResolvedValue({ isAvailable: false });
    const wrapper = await mountLayout();
    await wrapper.findAll('button').find((b) => b.text().includes('Tạm nghỉ'))!.trigger('click');
    await flushPromises();

    expect(profileApi.updateMyProfile).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Ví chưa đủ mức ký quỹ để nhận việc', expect.objectContaining({ action: expect.objectContaining({ label: 'Nạp tiền' }) }));
    wrapper.unmount();
  });

  it('switches to a pause without any wallet check', async () => {
    Object.assign(wallet, { balance: 0, eligibleForJobs: false });
    const wrapper = await mountLayout();
    await wrapper.findAll('button').find((b) => b.text().includes('Đang nhận việc'))!.trigger('click');
    await flushPromises();

    expect(profileApi.updateMyProfile).toHaveBeenCalledWith({ isAvailable: false });
    wrapper.unmount();
  });

  it('has a single "Đăng xuất", in the avatar menu', async () => {
    const wrapper = await mountLayout();
    expect(textOf(wrapper, 'Đăng xuất')).toHaveLength(0);

    await wrapper.get('button[aria-label="Tài khoản"]').trigger('click');
    expect(textOf(wrapper, 'Đăng xuất')).toHaveLength(1);
    wrapper.unmount();
  });

  it('does not repeat the profile or messages in the avatar menu', async () => {
    const wrapper = await mountLayout();
    await wrapper.get('button[aria-label="Tài khoản"]').trigger('click');
    const menu = wrapper.get('.absolute.right-0.mt-2');

    expect(menu.text()).not.toContain('Hồ sơ & Kỹ năng');
    expect(menu.findAll('a[href="/tech/profile"]')).toHaveLength(0);
    expect(menu.findAll('a[href="/tech/messages"]')).toHaveLength(0);
    // Wallet, warranty and identity are only there for phones, where the tabs lack them.
    const phoneOnly = menu.get('.lg\\:hidden');
    expect(phoneOnly.findAll('a').map((a) => a.attributes('href'))).toEqual(['/tech/wallet', '/tech/warranty', '/tech/kyc', '/tech/cooperation']);
    expect(menu.text()).toContain('Ví của tôi');
    expect(menu.text()).not.toContain('Ví & Rút tiền');
    wrapper.unmount();
  });

  it('lifts the floating chat above the action bar only on pages that have one', async () => {
    route.meta = {};
    const plain = await mountLayout();
    expect(plain.get('div').classes()).toContain('[--fh-dock:5.25rem]');
    plain.unmount();

    route.meta = { actionBar: true };
    const withBar = await mountLayout();
    expect(withBar.get('div').classes()).toContain('[--fh-dock:10rem]');
    withBar.unmount();
    route.meta = {};
  });

  // L06: the cooperation page is reachable on every width, and stopping changes the header and the wallet notice.
  it('lists "Hợp tác với FixHome" in the sidebar group "Tài khoản" and below lg in the avatar menu', async () => {
    const wrapper = await mountLayout();
    expect(wrapper.findAll('a[href="/tech/cooperation"]').some((a) => a.text().includes('Hợp tác với FixHome'))).toBe(true);
    await wrapper.get('button[aria-label="Tài khoản"]').trigger('click');
    const phoneOnly = wrapper.get('.absolute.right-0.mt-2').get('.lg\\:hidden');
    expect(phoneOnly.find('a[href="/tech/cooperation"]').text()).toContain('Hợp tác với FixHome');
    wrapper.unmount();
  });

  it('after stopping, the header says "Đã dừng hợp tác" and cannot be pressed; the deposit notice is gone', async () => {
    Object.assign(wallet, { balance: 0, eligibleForJobs: false });
    cooperation.getMine.mockResolvedValue({ state: 'EXITED' });
    const wrapper = await mountLayout();
    const state = wrapper.get('[data-testid="availability-exited"]');
    // A real disabled control in the switch's place (announced as unavailable), not a live region.
    expect(state.element.tagName).toBe('BUTTON');
    expect((state.element as HTMLButtonElement).disabled).toBe(true);
    expect(state.attributes('role')).toBeUndefined();
    expect(state.text()).toContain('Đã dừng hợp tác');
    const hint = wrapper.get(`#${state.attributes('aria-describedby')}`);
    expect(hint.text()).toBe('Không nhận việc mới vì bạn đã dừng hợp tác với FixHome');
    expect(textOf(wrapper, 'Đang nhận việc')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('Nạp tiền');
    expect(wrapper.text()).not.toContain('ngưỡng nhận việc');
    wrapper.unmount();
  });

  it('a failed cooperation read changes nothing: the switch and the deposit notice stay', async () => {
    Object.assign(wallet, { balance: 0, eligibleForJobs: false });
    cooperation.getMine.mockRejectedValue(new Error('Network Error'));
    const wrapper = await mountLayout();
    expect(wrapper.find('[data-testid="availability-exited"]').exists()).toBe(false);
    expect(wrapper.findAll('button').some((b) => b.text().includes('Đang nhận việc'))).toBe(true);
    expect(wrapper.text()).toContain('dưới ngưỡng nhận việc (ký quỹ)');
    wrapper.unmount();
  });
});
