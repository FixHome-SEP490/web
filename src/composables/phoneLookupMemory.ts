// V4 phone lookup: the last number looked up, in memory only (never storage, never the address), for one account.
// Going back from an order shows the same results; another account starts empty.
import type { PhoneLookupMatch } from '../api/sm-console.api';

export const phoneLookupMemory: { principal: string; phone: string; match: PhoneLookupMatch; page: number } = {
  principal: '',
  phone: '',
  match: 'BOTH',
  page: 1,
};

export function clearPhoneLookupMemory() {
  Object.assign(phoneLookupMemory, { principal: '', phone: '', match: 'BOTH', page: 1 });
}
