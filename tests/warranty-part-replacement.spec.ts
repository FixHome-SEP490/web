import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: api, getHttpStatus: () => undefined }));

import WarrantyPartReplacement from '../src/components/technician/WarrantyPartReplacement.vue';
import { replaceableParts, replacementMissing } from '../src/utils/warranty-part-replacement';
import type { StaffWarrantyClaim } from '../src/api/warranty-claims.api';

const photo = (id: string) => ({ id, mediaUrl: `https://cdn.test/${id}.jpg` });
const none = { partOld: [], partNew: [], partInstalled: [], partReceipt: [] };
const full = { partOld: [photo('o')], partNew: [photo('n')], partInstalled: [photo('i')], partReceipt: [] };
const view = (extra: object = {}) => ({
  id: 'new-1', name: 'Tụ mới', brandModel: null, status: 'draft', serial: null, noSerial: false, noOldPart: false, noOldPartReason: null,
  oldPartDisposition: null, receiptRequired: false, receiptAmountVnd: null, photos: none, ...extra,
});
const part = (extra: object = {}) => ({ id: 'part-1', name: 'Tụ khởi động', brandModel: 'Hitachi', quantity: 1, status: 'installed', serial: 'SN-1', noSerial: false, source: 'technician_supplied', warrantyDays: 90, ...extra });
const claim = (extra: object = {}) => ({
  id: 'claim-1', status: 'in_progress', handoverCount: 0, visit: { faultyPartIds: ['part-1'] },
  originalPartRecords: [part(), part({ id: 'part-2', name: 'Van' })], ...extra,
}) as unknown as StaffWarrantyClaim;
const BASE = '/warranty-claims/claim-1/part-replacements';

describe('replaceable parts and what is missing', () => {
  it('offers the parts named faulty, all installed parts when none was named, and nothing outside the visit', () => {
    expect(replaceableParts(claim()).map((p) => p.id)).toEqual(['part-1']);
    expect(replaceableParts(claim({ visit: { faultyPartIds: null } })).map((p) => p.id)).toEqual(['part-1', 'part-2']);
    expect(replaceableParts(claim({ status: 'accepted' }))).toEqual([]);
    expect(replaceableParts(claim({ originalPartRecords: [part({ status: 'replaced' })] }))).toEqual([]);
  });

  it('asks for the receipt only when the part is paid for, and for a reason instead of the old part when there is none', () => {
    const form = { noOldPart: false, noOldPartReason: '', disposition: null, serial: '', noSerial: false };
    expect(replacementMissing({ photos: none }, form, false, '')).toHaveLength(5);
    expect(replacementMissing({ photos: full }, { ...form, disposition: 'customer_kept', noSerial: true }, false, '')).toEqual([]);
    expect(replacementMissing({ photos: full }, { ...form, disposition: 'customer_kept', noSerial: true }, true, '0')).toEqual(['ảnh hóa đơn mua linh kiện', 'số tiền trên hóa đơn']);
    expect(replacementMissing({ photos: { ...full, partOld: [] } }, { ...form, noOldPart: true, serial: 'X' }, false, '')).toEqual(['lý do không có linh kiện cũ']);
  });
});

describe('WarrantyPartReplacement', () => {
  beforeEach(() => { vi.resetAllMocks(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());
  const start = async (c = claim(), record = view()) => {
    api.post.mockResolvedValueOnce({ data: { data: record } });
    api.patch.mockResolvedValue({ data: {} });
    const wrapper = mount(WarrantyPartReplacement, { props: { claim: c }, attachTo: document.body });
    await wrapper.get('[data-testid="warranty-replace-part-1"]').trigger('click');
    return wrapper;
  };

  it('opens the record with the technician warranty, saves as typed, then finishes and hands back the claim read again', async () => {
    const wrapper = await start(claim(), view({ photos: full }));
    const begin = wrapper.get('[data-testid="replace-begin"]');
    expect(begin.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="replace-warranty-days"]').setValue('90');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.post).toHaveBeenLastCalledWith(BASE, { replacesId: 'part-1', name: 'Tụ khởi động', brandModel: 'Hitachi', warrantyDays: 90 });

    await wrapper.get('[data-testid="replace-serial"]').setValue('SN-9');
    expect(api.patch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700);
    expect(api.patch).toHaveBeenLastCalledWith(`${BASE}/new-1`, { noSerial: false, serial: 'SN-9' });
    expect(wrapper.get('[data-testid="replace-missing"]').text()).toContain('ai giữ linh kiện cũ');
    expect(wrapper.get('[data-testid="replace-finish"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="replace-disposition-customer_kept"]').setValue();
    await flushPromises();
    const fresh = claim({ originalPartRecords: [] });
    api.post.mockResolvedValueOnce({ data: {} });
    api.get.mockResolvedValueOnce({ data: { data: fresh } });
    await wrapper.get('[data-testid="replace-finish"]').trigger('click');
    await flushPromises();
    expect(api.post).toHaveBeenLastCalledWith(`${BASE}/new-1/install`, { noSerial: false, serial: 'SN-9', noOldPart: false, noOldPartReason: null, oldPartDisposition: 'customer_kept' });
    expect(wrapper.emitted('changed')).toEqual([[fresh]]);
    expect(wrapper.emitted('busy')?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });

  it('after a handover asks for the real price and the receipt', async () => {
    const wrapper = await start(claim({ handoverCount: 1 }), view({ photos: full, receiptRequired: true }));
    await wrapper.get('[data-testid="replace-warranty-days"]').setValue('0');
    expect(wrapper.text()).toContain('Hãy ghi giá linh kiện bạn đã mua.');
    await wrapper.get('[data-testid="replace-price"]').setValue('250.000');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.post).toHaveBeenLastCalledWith(BASE, expect.objectContaining({ referencePriceVnd: 250000, warrantyDays: 0 }));
    expect(wrapper.find('[data-testid="replace-block-part_receipt"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="replace-missing"]').text()).toContain('ảnh hóa đơn');
    wrapper.unmount();
  });

  it('asks nothing about price or warranty for a part the customer bought', async () => {
    const wrapper = await start(claim({ handoverCount: 1, originalPartRecords: [part({ source: 'customer_supplied' })] }));
    expect(wrapper.find('[data-testid="replace-price"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="replace-warranty-days"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.post).toHaveBeenLastCalledWith(BASE, { replacesId: 'part-1', name: 'Tụ khởi động', brandModel: 'Hitachi' });
    wrapper.unmount();
  });

  it('never saves "no old part" without its reason, and drops waiting saves when the record is discarded', async () => {
    const wrapper = await start();
    await wrapper.get('[data-testid="replace-warranty-days"]').setValue('30');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await wrapper.get('[data-testid="replace-no-old"]').setValue(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.patch).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="replace-no-old-reason"]').setValue('Khách đã vứt');
    api.delete.mockResolvedValueOnce({ data: {} });
    await wrapper.get('[data-testid="replace-discard"]').trigger('click');
    await wrapper.get('[data-testid="replace-discard-confirm"]').trigger('click');
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.delete).toHaveBeenCalledWith(`${BASE}/new-1`);
    expect(api.patch).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="replace-record"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the record finished when only reading the claim again failed, and reads it again on request', async () => {
    const wrapper = await start(claim(), view({ photos: full, serial: 'SN-9', oldPartDisposition: 'customer_kept' }));
    await wrapper.get('[data-testid="replace-warranty-days"]').setValue('30');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    api.post.mockResolvedValueOnce({ data: {} });
    api.get.mockRejectedValueOnce(new Error('offline'));
    await wrapper.get('[data-testid="replace-finish"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="replace-error"]').text()).toContain('Đã lưu hồ sơ linh kiện mới');
    expect(wrapper.emitted('changed')).toBeUndefined();
    // Not offered again while the old list is shown: the server has already replaced it.
    expect(wrapper.find('[data-testid="warranty-replace-part-1"]').exists()).toBe(false);
    api.get.mockResolvedValueOnce({ data: { data: claim({ originalPartRecords: [] }) } });
    await wrapper.get('[data-testid="replace-reload"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('changed')).toHaveLength(1);
    wrapper.unmount();
  });
});
