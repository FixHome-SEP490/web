import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// V3 C (design 7.7, decisions 21/12/2026): "Hợp tác kỹ thuật viên" on the System Configuration page. Exit on/off,
// the reserve amount 0..100 000 000 kept apart from the job minimum, and real holding locked at "Tắt".
const mocks = vi.hoisted(() => ({ getConfigs: vi.fn(), updateConfig: vi.fn() }));
vi.mock('../src/api/admin-config.api', () => ({ adminConfigApi: { getConfigs: mocks.getConfigs, updateConfig: mocks.updateConfig } }));
import AdminConfigPage from '../src/pages/console/admin/AdminConfigPage.vue';

const config = (key: string, value: string, valueType: string, effectStatus = 'ACTIVE') => ({
  key, value, valueType, description: key, updatedByUserId: null, updatedAt: '2026-12-21T00:00:00Z', effectStatus,
});

async function mountPage() {
  const wrapper = mount(AdminConfigPage, {
    global: { stubs: {
      ConsolePageHeader: { template: '<header><slot name="actions" /></header>' },
      ConsoleMoreMenu: { template: '<div><slot /></div>' },
      ConsoleMenuItem: { template: '<button type="button"><slot /></button>' },
      ConsoleLoadError: true,
    } },
  });
  await flushPromises();
  return wrapper;
}
const editButtons = (w: Awaited<ReturnType<typeof mountPage>>) => w.findAll('button').filter(button => button.text().includes('Sửa'));

describe('admin technician cooperation settings', () => {
  beforeEach(() => {
    mocks.getConfigs.mockReset().mockResolvedValue([
      config('technician.cooperation_exit_enabled', 'off', 'enum'),
      config('wallet.technician_cooperation_security_reserve_vnd', '0', 'bigint'),
      config('technician.cooperation_reserve_live', 'off', 'enum', 'NOT_IMPLEMENTED'),
    ]);
    mocks.updateConfig.mockReset();
  });

  it('lists the three settings in their own group; real holding shows "Tắt" and cannot be edited', async () => {
    const w = await mountPage();
    expect(w.text()).toContain('Hợp tác kỹ thuật viên');
    expect(w.text()).toContain('Cho phép tạo lần dừng mới');
    expect(w.text()).toContain('Khoản bảo đảm khi dừng (VND)');
    expect(w.text()).toContain('Tách khỏi mức tối thiểu nhận việc');
    expect(w.text()).toContain('Giữ tiền thật');
    expect(w.get('[data-testid="config-locked-technician.cooperation_reserve_live"]').text()).toBe('Đã khóa');
    expect(editButtons(w)).toHaveLength(2);
  });

  it('offers Tắt/Bật for new exits and saves through the existing PATCH', async () => {
    mocks.updateConfig.mockResolvedValue(config('technician.cooperation_exit_enabled', 'on', 'enum'));
    const w = await mountPage();
    await editButtons(w)[0]!.trigger('click');
    expect(w.findAll('#config-value option').map(option => option.text())).toEqual(['Tắt', 'Bật']);
    await w.get('#config-value').setValue('on');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mocks.updateConfig).toHaveBeenCalledWith('technician.cooperation_exit_enabled', 'on');
  });

  it.each(['-1', '100000001'])('refuses a reserve of %s outside 0..100 000 000 without calling the server', async value => {
    const w = await mountPage();
    await editButtons(w)[1]!.trigger('click');
    await w.get('#config-value').setValue(value);
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(w.text()).toMatch(/Giá trị (tối thiểu là 0|tối đa là 100000000)/);
    expect(mocks.updateConfig).not.toHaveBeenCalled();
  });

  it('an older server without these keys shows none of them', async () => {
    mocks.getConfigs.mockResolvedValue([config('inspection_fee.amount_vnd', '50000', 'int')]);
    const w = await mountPage();
    expect(w.text()).not.toContain('Giữ tiền thật');
    expect(w.text()).not.toContain('Cho phép tạo lần dừng mới');
  });
});
