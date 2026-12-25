import { expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const { policy } = vi.hoisted(() => ({ policy: vi.fn() }));
vi.mock('../src/api/booking-guarantee.api', () => ({ bookingGuaranteeApi: { policy } }));
import RebookGuaranteeNote from '../src/components/booking/RebookGuaranteeNote.vue';

// FH-01: a rebooking request has no field for the guarantee, so it says so instead of dropping the choice in silence.
it('says a rebooking holds no money, only while the guarantee is on offer', async () => {
  policy.mockResolvedValueOnce({ offered: true });
  const shown = mount(RebookGuaranteeNote);
  await flushPromises();
  expect(shown.text()).toContain('không giữ tiền trong ví');
  for (const arrange of [() => policy.mockResolvedValueOnce({ offered: false }), () => policy.mockRejectedValueOnce(new Error('offline'))]) {
    arrange();
    const quiet = mount(RebookGuaranteeNote);
    await flushPromises();
    expect(quiet.text()).toBe('');
  }
});
