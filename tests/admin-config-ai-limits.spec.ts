import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// PO 23/12/2026: the AI wait, the AI questions per hour and the evidence photo size are read by the server now;
// the page refuses a value outside the server's range itself, so the admin sees the real reason.
const mocks = vi.hoisted(() => ({ getConfigs: vi.fn(), updateConfig: vi.fn() }));
vi.mock('../src/api/admin-config.api', () => ({ adminConfigApi: { getConfigs: mocks.getConfigs, updateConfig: mocks.updateConfig } }));
import AdminConfigPage from '../src/pages/console/admin/AdminConfigPage.vue';

const config = (key: string, value: string) => ({
  key, value, valueType: 'int', description: key, updatedByUserId: null, updatedAt: '2026-12-23T00:00:00Z', effectStatus: 'ACTIVE',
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

async function tryValue(key: string, value: string) {
  mocks.getConfigs.mockResolvedValue([config(key, '10')]);
  const w = await mountPage();
  const edit = w.findAll('button').find((button) => button.text().includes('Sửa'));
  await edit!.trigger('click');
  await w.get('#config-value').setValue(value);
  await w.get('form').trigger('submit');
  await flushPromises();
  return w;
}

describe('admin config: AI and evidence limits match the server', () => {
  beforeEach(() => { mocks.getConfigs.mockReset(); mocks.updateConfig.mockReset(); });

  it.each([
    ['evidence.max_file_mb', '11', 'Giá trị tối đa là 10.'],
    ['evidence.max_file_mb', '0', 'Giá trị tối thiểu là 1.'],
    ['ai.timeout_ms', '4999', 'Giá trị tối thiểu là 5000.'],
    ['ai.timeout_ms', '60001', 'Giá trị tối đa là 60000.'],
    ['ai.rate_limit_per_user_per_hour', '9', 'Giá trị tối thiểu là 10.'],
    ['ai.rate_limit_per_user_per_hour', '1001', 'Giá trị tối đa là 1000.'],
  ])('%s = %s is refused on the page: %s', async (key, value, message) => {
    const w = await tryValue(key, value);
    expect(w.text()).toContain(message);
    expect(mocks.updateConfig).not.toHaveBeenCalled();
  });

  it('a value inside the range goes to the server', async () => {
    mocks.updateConfig.mockResolvedValue(config('evidence.max_file_mb', '8'));
    await tryValue('evidence.max_file_mb', '8');
    expect(mocks.updateConfig).toHaveBeenCalledWith('evidence.max_file_mb', '8');
  });
});
