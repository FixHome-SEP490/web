import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { FileText, Headphones, ShieldCheck } from 'lucide-vue-next';
import AppSidebar from '../src/components/AppSidebar.vue';

// L09: while a badge shows, its link opens the list filtered to the work it counts; the page stays highlighted.
enableAutoUnmount(afterEach);
const routeMock = vi.hoisted(() => ({ path: '/console/support', fullPath: '/console/support?tab=inbox&iunread=1' }));
vi.mock('vue-router', () => ({ useRoute: () => routeMock }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'sm-1', fullName: 'SM', avatarUrl: null }, logout: vi.fn() }) }));
vi.mock('../src/composables/useCachedQuery', () => ({ useRoutePrefetch: () => vi.fn() }));

describe('L09 · sidebar badge link', () => {
  it('follows badgeTo only while a badge shows', () => {
    const wrapper = mount(AppSidebar, {
      props: { navigation: [{ group: '', items: [
        { label: 'Hỗ trợ', path: '/console/support', icon: Headphones, badge: '3', badgeTone: 'alert' as const, badgeLabel: '3 hội thoại chưa đọc', badgeTo: '/console/support?tab=inbox&iunread=1' },
        { label: 'Duyệt hồ sơ', path: '/console/admin/profile-reviews', icon: FileText, badgeTo: '/console/admin/profile-reviews?card=WAITING_SKILL' },
        { label: 'Bảo hành', path: '/console/warranty', icon: ShieldCheck, badge: '4', badgeTone: 'alert' as const },
      ] }] },
      global: { stubs: { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }, AvatarDialog: true } },
    });
    // The last nav-item is the home link under the menu.
    const links = wrapper.findAll('a.nav-item').slice(0, 3);
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/console/support?tab=inbox&iunread=1',
      '/console/admin/profile-reviews',
      '/console/warranty',
    ]);
    expect(links[0].classes()).toContain('active');
  });
});
