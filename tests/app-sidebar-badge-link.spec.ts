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

const navigation = [{ group: '', items: [
  { label: 'Hỗ trợ', path: '/console/support', icon: Headphones, badge: '3', badgeTone: 'alert' as const, badgeLabel: '3 hội thoại chưa đọc', badgeTo: '/console/support?tab=inbox&iunread=1' },
  { label: 'Duyệt hồ sơ', path: '/console/admin/profile-reviews', icon: FileText, badgeTo: '/console/admin/profile-reviews?card=WAITING_SKILL' },
  { label: 'Bảo hành', path: '/console/warranty', icon: ShieldCheck, badge: '4', badgeTone: 'alert' as const },
] }];
const mountSidebar = () => mount(AppSidebar, {
  props: { navigation },
  global: { stubs: { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }, AvatarDialog: true } },
});

describe('L09 · sidebar badge link', () => {
  it('keeps every menu item on its own page, even while a badge shows', () => {
    const wrapper = mountSidebar();
    // The last nav-item is the home link under the menu.
    const links = wrapper.findAll('a.nav-item').slice(0, 3);
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/console/support',
      '/console/admin/profile-reviews',
      '/console/warranty',
    ]);
    expect(links[0].classes()).toContain('active');
  });

  it('only the counted badge opens the filtered list, as its own link outside the menu link', () => {
    const wrapper = mountSidebar();
    const badgeLinks = wrapper.findAll('[data-testid="sidebar-badge-link"]');
    // No badge (profile reviews) or no filter (warranty) means no badge link.
    expect(badgeLinks).toHaveLength(1);
    expect(badgeLinks[0].attributes('href')).toBe('/console/support?tab=inbox&iunread=1');
    expect(badgeLinks[0].attributes('aria-label')).toBe('Xem 3 hội thoại chưa đọc');
    expect(badgeLinks[0].text()).toBe('3');
    expect(badgeLinks[0].element.closest('a.nav-item')).toBeNull();
  });
});
