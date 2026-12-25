import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// PO 25/12/2026: the System Configuration page groups settings by what they are about, in plain words, with units.
const mocks = vi.hoisted(() => ({ getConfigs: vi.fn(), updateConfig: vi.fn() }));
vi.mock('../src/api/admin-config.api', () => ({ adminConfigApi: { getConfigs: mocks.getConfigs, updateConfig: mocks.updateConfig } }));
import AdminConfigPage from '../src/pages/console/admin/AdminConfigPage.vue';

const config = (key: string, value: string, valueType = 'int', description = key) => ({
  key, value, valueType, description, updatedByUserId: null, updatedAt: '2026-12-25T00:00:00Z', effectStatus: 'ACTIVE',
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

describe('admin config groups', () => {
  beforeEach(() => {
    mocks.updateConfig.mockReset();
    mocks.getConfigs.mockReset().mockResolvedValue([
      config('commission.rate_bps', '1000'),
      config('booking_guarantee.amount_vnd', '50000'),
      config('booking_guarantee.cohort', 'high_risk', 'enum', 'Nhóm khách được mời chọn khoản đảm bảo: high_risk hoặc all'),
      config('matching.invitation_ttl_minutes', '30'),
      config('geofence.radius_meters', '5000'),
      config('parts.markup_flag_pct', '30'),
      config('warranty.tech_response_hours', '24'),
      config('warranty.default_days', '30', 'int', 'Default warranty period in days'),
      config('reputation.warranty_violation_points', '5'),
      config('office.max_missed_visits', '2'),
      config('office.visit_days_ahead', '7'),
      config('ai.timeout_ms', '30000'),
    ]);
  });

  it('shows each group once with its own heading, in a fixed order', async () => {
    const w = await mountPage();
    const groups = w.findAll('section[data-testid^="config-group-"]').map((s) => s.attributes('data-testid'));
    expect(groups).toEqual([
      'config-group-MONEY', 'config-group-ORDER', 'config-group-PHOTOS_PARTS', 'config-group-WARRANTY',
      'config-group-REPUTATION', 'config-group-OFFICE', 'config-group-AI',
    ]);
    expect(w.get('[data-testid="config-group-MONEY"]').text()).toContain('Chi phí và thanh toán');
    expect(w.get('[data-testid="config-group-MONEY"]').text()).toContain('Hoa hồng sàn thu trên tiền công');
    // A warranty penalty is about reputation points, not the warranty timings.
    expect(w.get('[data-testid="config-group-REPUTATION"]').text()).toContain('Số điểm uy tín bị trừ khi thợ từ chối bảo hành');
    expect(w.get('[data-testid="config-group-WARRANTY"]').text()).not.toContain('Số điểm uy tín');
  });

  it('reads in plain words with units, never the server English or raw choice codes', async () => {
    const w = await mountPage();
    const text = w.text();
    expect(text).not.toContain('Default warranty period');
    expect(text).not.toContain('high_risk');
    expect(text).toContain('Khách rủi ro cao');
    expect(text).toContain('50.000 ₫');
    expect(text).toContain('30 phút');
    expect(text).toContain('5.000 m');
    expect(text).toContain('30%');
    expect(text).toContain('24 giờ');
    expect(text).toContain('30 ngày');
    expect(text).toContain('5 điểm');
    expect(text).toContain('2 lần');
    expect(text).toContain('7 ngày');
    expect(text).toContain('30.000 ms (30 giây)');
    expect(text).toContain('1.000 (10%)');
    expect(text).not.toContain('Hiệu lực');
  });

  it('shows the additional cost approval time under orders, in minutes, in plain words (ADM-02)', async () => {
    mocks.getConfigs.mockResolvedValue([
      config('additional_cost.approval_ttl_minutes', '60', 'int', 'Additional cost approval timeout (minutes)'),
    ]);
    const w = await mountPage();
    const order = w.get('[data-testid="config-group-ORDER"]').text();
    expect(order).toContain('Thời gian khách được duyệt chi phí phát sinh thợ báo thêm');
    expect(order).toContain('60 phút');
    expect(w.text()).not.toContain('Additional cost approval timeout');
  });

  it('one group pill shows only that group', async () => {
    const w = await mountPage();
    await w.findAll('button').find((b) => b.text() === 'Bảo hành')!.trigger('click');
    const groups = w.findAll('section[data-testid^="config-group-"]').map((s) => s.attributes('data-testid'));
    expect(groups).toEqual(['config-group-WARRANTY']);
  });

  it('a pick-one setting the page has no own definition for offers its choices in words', async () => {
    const w = await mountPage();
    const row = w.findAll('tr').find((r) => r.text().includes('Khách nào được mời chọn khoản đảm bảo'))!;
    await row.findAll('button').find((b) => b.text().includes('Sửa'))!.trigger('click');
    expect(w.findAll('#config-value option').map((o) => o.text())).toEqual(['Khách rủi ro cao', 'Mọi khách']);
  });

  it('warns that the choice of customers does nothing while the booking guarantee is off, and only then', async () => {
    const notice = '[data-testid="config-no-effect-booking_guarantee.cohort"]';
    mocks.getConfigs.mockResolvedValue([config('booking_guarantee.enabled', 'false', 'boolean'), config('booking_guarantee.cohort', 'all', 'enum')]);
    expect((await mountPage()).get(notice).text()).toContain('Chưa có tác dụng');
    mocks.getConfigs.mockResolvedValue([config('booking_guarantee.enabled', 'true', 'boolean'), config('booking_guarantee.cohort', 'all', 'enum')]);
    expect((await mountPage()).find(notice).exists()).toBe(false);
  });
});
