import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert]'));
}

/**
 * F10: a modal box takes focus when it opens (the element marked data-autofocus, else the first control,
 * else the box itself), keeps Tab and Shift+Tab inside, closes on Escape and gives focus back to the
 * control that opened it.
 */
export function useDialogFocus(
  root: Readonly<Ref<HTMLElement | null>>,
  isOpen: () => boolean,
  onEscape: () => void,
) {
  let opener: HTMLElement | null = null;

  async function focusInside() {
    await nextTick();
    const box = root.value;
    if (!box) return;
    const target = box.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(box)[0] ?? box;
    if (target === box && !box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
    target.focus();
  }

  function giveBack() {
    const el = opener;
    opener = null;
    if (el && el.isConnected && typeof el.focus === 'function') void nextTick(() => el.focus());
  }

  watch(isOpen, (open, wasOpen) => {
    if (open && !wasOpen) {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      opener = active instanceof HTMLElement && active !== document.body ? active : null;
      void focusInside();
    } else if (!open && wasOpen) {
      giveBack();
    }
  }, { immediate: true });

  onBeforeUnmount(() => {
    if (isOpen()) giveBack();
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      onEscape();
      return;
    }
    if (event.key !== 'Tab' || !root.value) return;
    const items = focusables(root.value);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    const outside = !(active instanceof Node) || !root.value.contains(active) || active === root.value;
    if (event.shiftKey && (active === first || outside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outside)) {
      event.preventDefault();
      first.focus();
    }
  }

  return { onDialogKeydown: onKeydown };
}
