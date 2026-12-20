import { describe, expect, it } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import TechnicianDeclarationDialog from '../src/components/technician/TechnicianDeclarationDialog.vue';
import { experienceError, experienceLevel } from '../src/utils/technician-declaration';
import { hasRating, ratingLabel } from '../src/utils/formatters';

describe('technician declaration and experience', () => {
  it('requires a checkbox, blocks saving, resets on reopen and shows network errors', async () => {
    const wrapper = mount(TechnicianDeclarationDialog, { props: { open: true }, global: { stubs: { teleport: true } } });
    const confirm = () => wrapper.findAll('button').find((b) => b.text().includes('Đồng ý và tiếp tục'))!;
    expect(confirm().attributes('disabled')).toBeDefined();
    await confirm().trigger('click');
    expect(wrapper.emitted('confirm')).toBeUndefined();
    await wrapper.get('input').setValue(true);
    await confirm().trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
    await wrapper.setProps({ loading: true });
    expect(confirm().attributes('disabled')).toBeDefined();
    await wrapper.setProps({ loading: false, error: 'Không thể lưu. Vui lòng thử lại.' });
    expect(wrapper.get('[role="alert"]').text()).toContain('Không thể lưu');
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await flushPromises();
    expect((wrapper.get('input').element as HTMLInputElement).checked).toBe(false);
    wrapper.unmount();
  });
  it.each([[0, 'Cơ bản'], [1, 'Có kinh nghiệm'], [3, 'Giàu kinh nghiệm'], [7, 'Kinh nghiệm lâu năm']])('maps %s years', (years, label) => expect(experienceLevel(Number(years))).toBe(label));
  it('blocks invalid, fractional, negative and excessive years', () => {
    expect(experienceError(7, 7)).toBe('');
    for (const value of [8, 40, -1, 0.5, NaN]) expect(experienceError(value, 7)).not.toBe('');
    expect(experienceError(0, null)).not.toBe('');
  });
  it('labels an explicit initial score without pretending there are real reviews', () => {
    expect(hasRating(0, 0)).toBe(false);
    expect(ratingLabel(0, 0, 5)).toBe('5,0');
    expect(ratingLabel(4, 1, 5)).not.toContain('Thợ mới');
  });
});
