import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ConsoleCountCards from '../src/components/console/ConsoleCountCards.vue';

// FH-10: count cards that filter the list below.
const mountCards = (modelValue: 'all' | 'paused' | null, paused: number | null = 1500) => mount(ConsoleCountCards, {
  props: {
    cards: [{ key: 'all', label: 'Tất cả', count: 0 }, { key: 'paused', label: 'Tạm dừng', count: paused }],
    modelValue, clearTo: 'all', groupLabel: 'Lọc',
  },
});
const press = (w: ReturnType<typeof mountCards>, key: string) => w.get(`[data-testid="count-card-${key}"]`).trigger('click');

describe('ConsoleCountCards', () => {
  it('press filters, press again clears, the default card stays put', async () => {
    const w = mountCards('all');
    await press(w, 'all');
    expect(w.emitted('update:modelValue')).toBeUndefined();
    await press(w, 'paused');
    await w.setProps({ modelValue: 'paused' });
    await press(w, 'paused');
    expect(w.emitted('update:modelValue')).toEqual([['paused'], ['all']]);
  });

  it('a real zero is 0; a number the server did not give is a dash with a way to retry, never 0', async () => {
    const w = mountCards(null, null);
    expect(w.get('[data-testid="count-card-all"]').text()).toContain('0');
    expect(w.get('[data-testid="count-card-paused"]').text()).toContain('—');
    await w.get('[data-testid="count-cards-failed"] button').trigger('click');
    expect(w.emitted('retry')).toHaveLength(1);
  });
});
