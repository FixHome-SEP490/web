import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// V3 C (design 7.7, decisions 21/12/2026): "Hợp tác kỹ thuật viên" on the System Configuration page. Exit on/off,
// the reserve amount 0..100 000 000 kept apart from the job minimum, and (FH-13, 25/12) real holding as a normal on/off setting.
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
      config('technician.cooperation_reserve_live', 'off', 'enum'),
    ]);
    mocks.updateConfig.mockReset();
  });

  it('lists the three settings in their own group, all editable, and says what the amount is not', async () => {
    const w = await mountPage();
    expect(w.text()).toContain('Hợp tác kỹ thuật viên');
    expect(w.text()).toContain('Cho phép tạo lần dừng mới');
    expect(w.text()).toContain('Số tiền giữ khi kỹ thuật viên dừng hợp tác');
    expect(w.text()).toContain('Khác với số dư tối thiểu để nhận việc và khoản đảm bảo đặt lịch của khách');
    expect(w.text()).toContain('Giữ tiền thật');
    expect(w.text()).not.toMatch(/Đã khóa|chỉ để hiển thị|chưa giữ tiền/i);
    expect(editButtons(w)).toHaveLength(3);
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

  it('turns real holding on through the same PATCH and says an amount of 0 holds nothing', async () => {
    const notice = '[data-testid="config-no-effect-technician.cooperation_reserve_live"]';
    mocks.updateConfig.mockResolvedValue(config('technician.cooperation_reserve_live', 'on', 'enum'));
    const w = await mountPage();
    expect(w.find(notice).exists()).toBe(false);
    await editButtons(w)[2]!.trigger('click');
    expect(w.findAll('#config-value option').map(option => option.text())).toEqual(['Tắt', 'Bật']);
    await w.get('#config-value').setValue('on');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    expect(mocks.updateConfig).toHaveBeenCalledWith('technician.cooperation_reserve_live', 'on');
    expect(w.get(notice).text()).toContain('số tiền giữ là 0');
  });

  it('a server that does not apply real holding yet shows no switch for it', async () => {
    mocks.getConfigs.mockResolvedValue([
      config('technician.cooperation_exit_enabled', 'off', 'enum'),
      config('technician.cooperation_reserve_live', 'off', 'enum', 'NOT_IMPLEMENTED'),
    ]);
    const w = await mountPage();
    expect(w.text()).toContain('Cho phép tạo lần dừng mới');
    expect(w.text()).not.toContain('Giữ tiền thật khi kỹ thuật viên dừng hợp tác');
  });

  it('an older server without these keys shows none of them', async () => {
    mocks.getConfigs.mockResolvedValue([config('inspection_fee.amount_vnd', '50000', 'int')]);
    const w = await mountPage();
    expect(w.text()).not.toContain('Giữ tiền thật');
    expect(w.text()).not.toContain('Cho phép tạo lần dừng mới');
  });
});
