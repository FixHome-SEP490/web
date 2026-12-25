import { computed, ref, watch, type WritableComputedRef } from 'vue';
import { SEARCH_MAX_LENGTH, useQueryState } from './useQueryState';

// Directory codes (KTV-1A2B3C4D, KH-00000001…): a prefix and 8 hex characters, which may all be digits.
const DIRECTORY_CODE = /\b[A-Z]{2,3}-[0-9A-F]{8}\b/gi;

/**
 * Text that holds a phone number or an email address. A name, a directory code
 * (KTV-…, KH-…) or a short number does not match; a name typed next to a phone
 * number ("Lan 0912345678") does, so the number never reaches the address.
 */
export function looksLikeContactSearch(value: string | null | undefined): boolean {
  const text = (value ?? '').trim();
  if (text === '') return false;
  if (text.includes('@')) return true;
  if (/^[+\d\s().-]+$/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 3) return true;
  // A run of 7+ digits, spaces, dots, dashes and brackets aside, is a phone number wherever it sits.
  return /\d{7,}/.test(text.replace(DIRECTORY_CODE, ' ').replace(/[\s().-]/g, ''));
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
  // Back/Forward or a link bringing a name or code into ?q= replaces a phone/email
  // search held in memory, so the box and the list follow the address. (The setter
  // clears contactText itself, so only an address change reaches this.)
  watch(addressText, (value) => {
    if (value.trim() && !looksLikeContactSearch(value)) contactText.value = '';
  });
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
