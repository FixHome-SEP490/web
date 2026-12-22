import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { FileText, Headphones, LayoutGrid } from 'lucide-vue-next';
import AppSidebar from '../src/components/AppSidebar.vue';

// V6: sidebar badges read the same collapsed or not; a query in the address never moves the highlighted page.
enableAutoUnmount(afterEach);
const routeMock = vi.hoisted(() => ({ path: '/console/admin/profile-reviews', fullPath: '/console/admin/profile-reviews?technicianId=t-1' }));
vi.mock('vue-router', () => ({ useRoute: () => routeMock }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'sm-1', fullName: 'SM', avatarUrl: null }, logout: vi.fn() }) }));
vi.mock('../src/composables/useCachedQuery', () => ({ useRoutePrefetch: () => vi.fn() }));

function mountSidebar() {
  return mount(AppSidebar, {
    attachTo: document.body,
    props: {
      navigation: [{ group: '', items: [
        { label: 'Trang chủ', path: '/console', icon: LayoutGrid },
        { label: 'Hỗ trợ', path: '/console/support', icon: Headphones, badge: '3', badgeTone: 'alert' as const, badgeLabel: '3 hội thoại chưa đọc' },
        { label: 'Duyệt hồ sơ', path: '/console/admin/profile-reviews', icon: FileText, badge: '!', badgeTone: 'unknown' as const, badgeLabel: 'Chưa tải được số hồ sơ chờ duyệt' },
      ] }],
    },
    global: { stubs: { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }, AvatarDialog: true } },
  });
}

describe('V6 · sidebar badges', () => {
  it('work waiting is red, an unread counter is neutral "!", and both are spoken, expanded or collapsed', async () => {
    const wrapper = mountSidebar();
    const badges = () => wrapper.findAll('[data-testid="sidebar-badge"]');
    expect(badges()).toHaveLength(2);
    expect(badges()[0].classes()).toContain('bg-danger-600');
    expect(badges()[1].classes()).toContain('bg-ink-200');
    expect(badges()[1].classes()).not.toContain('bg-danger-600');
    expect(badges()[1].text()).toContain('Chưa tải được số hồ sơ chờ duyệt');

    await wrapper.get('button[aria-label="Thu gọn menu"]').trigger('click');
    await flushPromises();
    expect(badges()).toHaveLength(2);
    expect(badges()[0].text()).toContain('3 hội thoại chưa đọc');
    // The page name is still read when only icons show.
    const links = wrapper.findAll('a.nav-item');
    expect(links[1].text()).toContain('Hỗ trợ');
  });

  it('a query or deep link keeps the same page highlighted', () => {
    const wrapper = mountSidebar();
    const active = wrapper.findAll('a.nav-item').filter((link) => link.classes().includes('active')).map((link) => link.text());
    expect(active).toHaveLength(1);
    expect(active[0]).toContain('Duyệt hồ sơ');
  });
});
