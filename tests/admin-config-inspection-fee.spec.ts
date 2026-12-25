import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// Inspection fee settings on the existing System Configuration page: two keys, server bounds, one help line.
const mocks = vi.hoisted(() => ({ getConfigs: vi.fn(), updateConfig: vi.fn() }));
vi.mock('../src/api/admin-config.api', () => ({ adminConfigApi: { getConfigs: mocks.getConfigs, updateConfig: mocks.updateConfig } }));
import AdminConfigPage from '../src/pages/console/admin/AdminConfigPage.vue';

const config = (key: string, value: string, valueType: string) => ({
  key, value, valueType, description: key, updatedByUserId: null, updatedAt: '2026-12-14T00:00:00Z', effectStatus: 'ACTIVE',
});

async function mountPage() {
  const wrapper = mount(AdminConfigPage, {
    global: {
      stubs: {
        ConsolePageHeader: { template: '<header><slot name="actions" /></header>' },
        ConsoleMoreMenu: { template: '<div><slot /></div>' },
        ConsoleMenuItem: { template: '<button type="button"><slot /></button>' },
        ConsoleLoadError: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
}

describe('admin inspection fee settings', () => {
  beforeEach(() => {
    mocks.getConfigs.mockReset().mockResolvedValue([
      config('inspection_fee.enabled', 'false', 'boolean'),
      config('inspection_fee.amount_vnd', '50000', 'int'),
    ]);
    mocks.updateConfig.mockReset();
  });

  it('lists both keys with Vietnamese labels, Bật/Tắt and the help line', async () => {
    const w = await mountPage();
    expect(w.text()).toContain('Phí kiểm tra – Bật/Tắt');
    expect(w.text()).toContain('Phí kiểm tra (VNĐ/lượt)');
    expect(w.text()).toContain('Tắt');
    expect(w.text()).toContain('Chỉ áp dụng cho lượt đặt mới; lượt đã đặt giữ mức đã đồng ý.');
  });

  it('shows dots in big numbers, Bật for the 1/0 phone check and Chưa có for an empty value', async () => {
    mocks.getConfigs.mockResolvedValue([
      config('inspection_fee.amount_vnd', '500000', 'int'),
      config('auth.require_phone_verified', '1', 'string'),
      config('office.support_phone', '', 'string'),
    ]);
    const w = await mountPage();
    const text = w.text();
    expect(text).toContain('500.000');
    expect(text).not.toContain('500000');
    const phoneRow = w.findAll('tr').find((r) => r.text().includes('auth.require_phone_verified') || r.text().includes('xác thực số điện thoại'));
    if (phoneRow) expect(phoneRow.text()).toContain('Bật');
    const supportRow = w.findAll('tr').find((r) => r.text().includes('office.support_phone') || r.text().includes('Số điện thoại thợ gọi cho quản lý'));
    expect(supportRow?.text()).toContain('Chưa có');
  });

  it('shows Vietnamese wording for a setting whose stored description is in English', async () => {
    mocks.getConfigs.mockResolvedValue([
      { ...config('warranty.customer_slot_expire_days', '7', 'int'), description: 'Days a customer has to pick a new warranty session before the claim closes itself' },
    ]);
    const w = await mountPage();
    expect(w.text()).toContain('Số ngày khách được chọn lại buổi bảo hành');
    expect(w.text()).not.toContain('Days a customer');
  });

  it('reads basis points as a percentage and lists the reputation settings in force, not the old strike keys', async () => {
    mocks.getConfigs.mockResolvedValue([
      config('parts.warranty_ops_fee_bps', '150', 'int'),
      config('commission.rate_bps', '1000', 'int'),
      config('reputation.violation_points', '10', 'int'),
      config('reputation.reset_months', '2', 'int'),
      config('reputation.penalty_1_below_points', '70', 'int'),
      config('reputation.penalty_2_hours', '168', 'int'),
      config('reputation.penalty_1_hours', '72', 'int'),
      { ...config('strike.customer.threshold', '2', 'int'), effectStatus: 'STALE_REVIEW' },
    ]);
    const w = await mountPage();
    const text = w.text();
    expect(text).toContain('150 (1,5%)');
    expect(text).toContain('1.000 (10%)');
    expect(text).toContain('Số điểm uy tín bị trừ mỗi lần huỷ đơn');
    expect(text).toContain('Điểm uy tín về lại 100');
    // The penalty steps (PO 23/12/2026): points as they are, hours also in days when whole.
    expect(text).toContain('Mức phạt 1: điểm uy tín dưới mức này');
    expect(text).toContain('168 giờ (7 ngày)');
    expect(text).toContain('72 giờ (3 ngày)');
    expect(text).not.toContain('Số lần vi phạm của khách trước khi bị tạm khoá');
  });

  it('offers Bật/Tắt for the switch', async () => {
    const w = await mountPage();
    const edit = w.findAll('button').filter(button => button.text().includes('Sửa'));
    await edit[0]!.trigger('click');
    const options = w.findAll('#config-value option').map(option => option.text());
    expect(options).toEqual(['Bật', 'Tắt']);
    expect(w.get('[data-testid="config-help"]').text()).toContain('lượt đã đặt giữ mức đã đồng ý');
  });

  it.each(['4999', '1000001'])('refuses an amount of %s outside 5000..1000000 without calling the server', async (value) => {
    const w = await mountPage();
    const edit = w.findAll('button').filter(button => button.text().includes('Sửa'));
    await edit[1]!.trigger('click');
    await w.get('#config-value').setValue(value);
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(w.text()).toMatch(/Giá trị (tối thiểu là 5000|tối đa là 1000000)/);
    expect(mocks.updateConfig).not.toHaveBeenCalled();
  });

  it('saves an amount inside the bounds', async () => {
    mocks.updateConfig.mockResolvedValue(config('inspection_fee.amount_vnd', '70000', 'int'));
    const w = await mountPage();
    const edit = w.findAll('button').filter(button => button.text().includes('Sửa'));
    await edit[1]!.trigger('click');
    await w.get('#config-value').setValue('70000');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(mocks.updateConfig).toHaveBeenCalledWith('inspection_fee.amount_vnd', '70000');
  });
});
