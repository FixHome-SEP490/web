// F04: a warranty photo strip tells "no photo sent" apart from "the photo did not load".
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import WarrantyPhotoStrip from '../src/components/console/WarrantyPhotoStrip.vue';

describe('WarrantyPhotoStrip (F04)', () => {
  it('says no photo was sent only when asked to, and renders nothing otherwise', () => {
    const quiet = mount(WarrantyPhotoStrip, { props: { urls: [], label: 'Ảnh' } });
    expect(quiet.text()).toBe('');
    const told = mount(WarrantyPhotoStrip, { props: { urls: null, label: 'Ảnh', emptyText: 'Chưa có ảnh sau bảo hành.' } });
    expect(told.get('[data-testid="photo-strip-empty"]').text()).toBe('Chưa có ảnh sau bảo hành.');
  });

  it('marks a photo whose link does not open, keeps the others, and starts over for new links', async () => {
    const w = mount(WarrantyPhotoStrip, { props: { urls: ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'], label: 'Ảnh', emptyText: 'Chưa có ảnh.' } });
    await w.findAll('img')[0]!.trigger('error');
    expect(w.get('[data-testid="photo-strip-failed"]').text()).toBe('Không tải được ảnh 1');
    expect(w.findAll('img')).toHaveLength(1);
    expect(w.find('[data-testid="photo-strip-empty"]').exists()).toBe(false);
    await w.setProps({ urls: ['https://cdn.test/a2.jpg', 'https://cdn.test/b.jpg'] });
    expect(w.find('[data-testid="photo-strip-failed"]').exists()).toBe(false);
    expect(w.findAll('img')).toHaveLength(2);
  });
});
