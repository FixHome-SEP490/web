import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';
import { Headphones, LayoutGrid } from 'lucide-vue-next';
import FhConfirmDialog from '../src/components/FhConfirmDialog.vue';
import VisitOfficeDrawer from '../src/components/console/VisitOfficeDrawer.vue';
import AppSidebar from '../src/components/AppSidebar.vue';

// F10: modal boxes take focus, keep Tab inside, close on Escape and give focus back; the collapsed sidebar
// is usable from the keyboard with every link named.
enableAutoUnmount(afterEach);
vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/console', fullPath: '/console' }) }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 'sm-1', fullName: 'SM', avatarUrl: null }, logout: vi.fn() }) }));
vi.mock('../src/composables/useCachedQuery', () => ({ useRoutePrefetch: () => vi.fn() }));

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const key = (el: Element, k: string, shiftKey = false) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));

function confirmHost(loading = false) {
  const onCancel = vi.fn();
  const Host = defineComponent({
    setup() {
      const open = ref(false);
      return () => h('div', [
        h('button', { id: 'opener', onClick: () => { open.value = true; } }, 'Mở'),
        h(FhConfirmDialog, { open: open.value, title: 'Xóa?', consequence: 'Không hoàn tác', loading, onCancel: () => { onCancel(); open.value = false; }, onConfirm: () => {} }),
      ]);
    },
  });
  return { wrapper: mount(Host, { attachTo: document.body }), onCancel };
}

describe('F10 · confirm dialog focus', () => {
  it('focus starts on the safe choice, Tab wraps inside, Escape cancels and focus goes back to the opener', async () => {
    const { wrapper, onCancel } = confirmHost();
    const opener = wrapper.get('#opener').element as HTMLButtonElement;
    opener.focus();
    await wrapper.get('#opener').trigger('click');
    await flushPromises();
    const box = dialog()!;
    expect(document.activeElement?.textContent?.trim()).toBe('Quay lại');

    const buttons = [...box.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    buttons[buttons.length - 1]!.focus();
    key(document.activeElement!, 'Tab');
    expect(document.activeElement).toBe(buttons[0]);
    key(document.activeElement!, 'Tab', true);
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);

    key(document.activeElement!, 'Escape');
    await flushPromises();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Escape does nothing while the action is running', async () => {
    const { wrapper, onCancel } = confirmHost(true);
    await wrapper.get('#opener').trigger('click');
    await flushPromises();
    key(dialog()!, 'Escape');
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('F10 · drawer focus', () => {
  it('the office drawer takes focus when it opens and Escape asks to close it', async () => {
    const wrapper = mount(VisitOfficeDrawer, {
      attachTo: document.body,
      props: { open: false, office: null },
      global: { stubs: { VisitOfficeForm: { template: '<form><input aria-label="Tên" /></form>' } } },
    });
    await wrapper.setProps({ open: true });
    await flushPromises();
    const box = dialog()!;
    expect(box.contains(document.activeElement)).toBe(true);
    key(document.activeElement!, 'Escape');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});

describe('F10 · collapsed sidebar from the keyboard', () => {
  it('focus on an icon shows its name, the public link keeps a spoken name, links sit in a named nav', async () => {
    const wrapper = mount(AppSidebar, {
      attachTo: document.body,
      props: { navigation: [{ group: '', items: [
        { label: 'Trang chủ', path: '/console', icon: LayoutGrid },
        { label: 'Hỗ trợ', path: '/console/support', icon: Headphones },
      ] }] },
      global: { stubs: { 'router-link': { props: ['to'], template: '<a :href="to"><slot /></a>' }, AvatarDialog: true } },
    });
    await wrapper.get('button[aria-label="Thu gọn menu"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('nav[aria-label="Menu chính"]').exists()).toBe(true);
    const support = wrapper.findAll('a.nav-item').find((a) => a.text().includes('Hỗ trợ'))!;
    await support.trigger('focus');
    expect(document.body.textContent).toContain('Hỗ trợ');
    const tip = [...document.body.querySelectorAll('[aria-hidden="true"]')].find((el) => el.textContent?.trim() === 'Hỗ trợ');
    expect(tip).toBeTruthy();
    await support.trigger('blur');
    expect([...document.body.querySelectorAll('[aria-hidden="true"]')].some((el) => el.textContent?.trim() === 'Hỗ trợ')).toBe(false);
    const publicLink = wrapper.get('[data-testid="sidebar-public-link"]');
    expect(publicLink.find('.sr-only').text()).toBe('Trang giới thiệu');
  });
});
