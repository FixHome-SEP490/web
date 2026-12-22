// V4 phone lookup: the last number looked up, in memory only (never storage, never the address), for one account.
// Going back from an order shows the same results; another account starts empty.
import type { PhoneLookupMatch } from '../api/sm-console.api';

// V5: the board filters the page was for are kept too, so Back returns to that page only under the same filters.
export const phoneLookupMemory: { principal: string; phone: string; match: PhoneLookupMatch; page: number; filter: string } = {
  principal: '',
  phone: '',
  match: 'BOTH',
  page: 1,
  filter: '',
};

export function clearPhoneLookupMemory() {
  Object.assign(phoneLookupMemory, { principal: '', phone: '', match: 'BOTH', page: 1, filter: '' });
}
