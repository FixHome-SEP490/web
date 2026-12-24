import { computed, ref, watch, type WritableComputedRef } from 'vue';
import { SEARCH_MAX_LENGTH, useQueryState } from './useQueryState';

/**
 * Text that reads as a phone number or an email address. Names and the
 * directory codes (KTV-…, KH-…) contain letters and no "@", so they do not match.
 */
export function looksLikeContactSearch(value: string | null | undefined): boolean {
  const text = (value ?? '').trim();
  if (text === '') return false;
  if (text.includes('@')) return true;
  return /^[+\d\s().-]+$/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 3;
}

/**
 * L07 / D4: the directory search box. A name or code stays in the address
 * (`?q=`) so going back lands on the same list; a phone number or email stays
 * only in this page's memory and never reaches the address bar or history.
 */
export function useDirectorySearch(key = 'q'): WritableComputedRef<string> {
  const addressText = useQueryState<string>(
    key,
    (raw) => (raw ?? '').slice(0, SEARCH_MAX_LENGTH),
    (value) => (value.trim() ? value : undefined),
  );
  // An older link or a history entry may still carry a phone number in ?q=:
  // it is not searched and is dropped from the address.
  watch(addressText, (value) => {
    if (looksLikeContactSearch(value)) addressText.value = '';
  }, { immediate: true });
  const contactText = ref('');
  return computed({
    get: () => contactText.value || (looksLikeContactSearch(addressText.value) ? '' : addressText.value),
    set: (value: string) => {
      if (looksLikeContactSearch(value)) {
        contactText.value = value;
        addressText.value = '';
      } else {
        contactText.value = '';
        addressText.value = value;
      }
    },
  });
}
