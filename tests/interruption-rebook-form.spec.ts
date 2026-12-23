import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({ readDraft: vi.fn(), confirm: vi.fn() }));
vi.mock('../src/api/interruption-rebook.api', async importOriginal => ({ ...await importOriginal<typeof import('../src/api/interruption-rebook.api')>(), interruptionRebookApi: mocks }));
import InterruptionRebookForm from '../src/components/customer/InterruptionRebookForm.vue';

enableAutoUnmount(afterEach);
const ids = {
  booking: '11111111-1111-4111-8111-111111111111',
  case: '44444444-4444-4444-8444-444444444444',
  address: '66666666-6666-4666-8666-666666666666',
};
const draft = {
  anchorBookingId: ids.booking, sourceVisitGroupId: null, targetKind: 'booking', addressId: ids.address,
  addressText: 'Địa chỉ cũ', customerNote: 'Không tự mang ghi chú cũ', addresses: [
    { id: ids.address, userId: 'customer', line1: 'Nhà', district: 'D', province: 'P', isDefault: true },
  ],
  items: [{
    sourceBookingId: ids.booking, sourceOrderId: 'order', sourceCaseId: ids.case, serviceId: 'service',
    serviceName: 'Điều hòa', deviceLabel: 'Điều hòa', selectedVariantCode: null, description: 'Mô tả ban đầu',
    deviceAttributes: { brand: 'A' }, previousTechnicianId: 'old-tech',
    pricing: { serviceId: 'service', serviceCode: 'AC', status: 'FIXED_PRICE', bindingReady: true,
      selectedVariant: null, possibleVariants: [{ variantId: 'v', variantCode: 'AC-01-01', scopeVi: 'Vệ sinh', laborPriceVnd: 200000 }],
      missingAttributes: [], priceRange: null, messageVi: '' },
  }],
};
const mountForm = () => mount(InterruptionRebookForm, {
  props: { sourceBookingId: ids.booking, customerId: 'customer' },
  global: {
    stubs: {
      FhButton: { props: ['disabled', 'loading', 'variant', 'size'], emits: ['click'], template: '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>' },
      FhSkeleton: true,
      RouterLink: true,
      BookingSessionPicker: {
        props: ['modelValue', 'sessions'], emits: ['update:modelValue'],
        template: '<button data-testid="choose-new-session" @click="$emit(\'update:modelValue\', { date: \'2090-01-02\', slot: \'morning\' })">Chọn lịch mới</button>',
      },
    },
  },
});

describe('InterruptionRebookForm', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.readDraft.mockResolvedValue(draft);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('retries draft load, then confirms and emits the created booking after the retry generation', async () => {
    mocks.readDraft.mockRejectedValueOnce(new Error('temporary read failure')).mockResolvedValueOnce(draft);
    mocks.confirm.mockResolvedValueOnce({ kind: 'booking', id: 'new-booking' });
    vi.stubGlobal('crypto', { randomUUID: () => 'stable-key-001' });
    const wrapper = mountForm();
    await flushPromises();
    expect(mocks.readDraft).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="interruption-rebook-retry-load"]').trigger('click');
    await flushPromises();
    expect(mocks.readDraft).toHaveBeenCalledTimes(2);
    await wrapper.get('[data-testid="interruption-variant-0"]').setValue('AC-01-01');
    await wrapper.get('[data-testid="choose-new-session"]').trigger('click');
    await wrapper.get('[data-testid="interruption-reprice-consent"]').setValue(true);
    await wrapper.get('[data-testid="interruption-rebook-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('created')?.[0]?.[0]).toEqual({ kind: 'booking', id: 'new-booking' });
  });

  it('retries uncertain POST with the exact customer intent and same idempotency key', async () => {
    mocks.readDraft.mockResolvedValueOnce(draft);
    mocks.confirm.mockRejectedValueOnce(new Error('network timeout')).mockResolvedValueOnce({ kind: 'booking', id: 'new-booking' });
    vi.stubGlobal('crypto', { randomUUID: () => 'stable-key-002' });
    const wrapper = mountForm();
    await flushPromises();
    await wrapper.get('[data-testid="interruption-variant-0"]').setValue('AC-01-01');
    await wrapper.get('[data-testid="choose-new-session"]').trigger('click');
    await wrapper.get('[data-testid="interruption-reprice-consent"]').setValue(true);
    await wrapper.get('[data-testid="interruption-rebook-confirm"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="interruption-rebook-retry-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm.mock.calls[1]).toEqual(mocks.confirm.mock.calls[0]);
    expect(mocks.confirm.mock.calls[0]?.[2]).toMatchObject({
      idempotencyKey: 'stable-key-002', addressId: ids.address, date: '2090-01-02', slot: 'morning',
      items: [{ sourceBookingId: ids.booking, sourceCaseId: ids.case, selectedVariantCode: 'AC-01-01' }],
    });
    expect(mocks.confirm.mock.calls[0]?.[2].items[0]).not.toHaveProperty('previousTechnicianId');
    expect(mocks.confirm.mock.calls[0]?.[2].items[0]).not.toHaveProperty('photoUploadIds');
    expect(mocks.confirm.mock.calls[0]?.[2]).not.toHaveProperty('voucher');
    expect(wrapper.emitted('created')?.[0]?.[0]).toEqual({ kind: 'booking', id: 'new-booking' });
  });

  it('FINAL F05: a paused area keeps the form as typed, is not an uncertain result, and a new attempt gets a new key', async () => {
    mocks.readDraft.mockResolvedValueOnce(draft);
    let n = 0;
    vi.stubGlobal('crypto', { randomUUID: () => `key-${++n}` });
    mocks.confirm.mockRejectedValueOnce({ response: { status: 422, data: { success: false, statusCode: 422, code: 'SERVICE_AREA_PAUSED', message: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' } } }).mockResolvedValueOnce({ kind: 'booking', id: 'new-booking' });
    const wrapper = mountForm();
    await flushPromises();
    await wrapper.get('[data-testid="interruption-variant-0"]').setValue('AC-01-01');
    await wrapper.get('[data-testid="interruption-description-0"]').setValue('Mô tả mới của khách');
    await wrapper.get('[data-testid="choose-new-session"]').trigger('click');
    await wrapper.get('[data-testid="interruption-reprice-consent"]').setValue(true);
    await wrapper.get('[data-testid="interruption-rebook-confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="interruption-area-paused"]').text()).toContain('Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.');
    expect(wrapper.find('[data-testid="interruption-choose-address"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="interruption-rebook-retry-confirm"]').exists()).toBe(false);
    expect((wrapper.get('[data-testid="interruption-description-0"]').element as HTMLTextAreaElement).value).toBe('Mô tả mới của khách');
    await wrapper.get('[data-testid="interruption-rebook-confirm"]').trigger('click');
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm.mock.calls[1]?.[2].idempotencyKey).not.toBe(mocks.confirm.mock.calls[0]?.[2].idempotencyKey);
  });

  it('FINAL F05: marks a saved address in a paused area and starts on one that is open', async () => {
    const other = { id: '77777777-7777-4777-8777-777777777777', userId: 'customer', line1: 'Cơ quan', district: 'D2', province: 'P', isDefault: false };
    mocks.readDraft.mockResolvedValueOnce({ ...draft, addresses: [...draft.addresses, other], pausedAddressIds: [ids.address] });
    const wrapper = mountForm();
    await flushPromises();
    expect(wrapper.find(`[data-testid="interruption-address-paused-${ids.address}"]`).exists()).toBe(true);
    expect(wrapper.find(`[data-testid="interruption-address-paused-${other.id}"]`).exists()).toBe(false);
    const checked = wrapper.findAll('input[name="interruption-address"]').find(input => (input.element as HTMLInputElement).checked);
    expect((checked!.element as HTMLInputElement).value).toBe(other.id);
  });
});

it.each([1, 2, 3].flatMap(count => (['urgent', 'scheduled'] as const).map(mode => ({ count, mode }))))('uses full address cards and receipt confirmation for $count machines in $mode', async ({ count, mode }) => {
 vi.resetAllMocks();
 const items = Array.from({ length: count }, (_, i) => ({ ...draft.items[0], sourceBookingId: `source-${i}`, sourceCaseId: `case-${i}` }));
 mocks.readDraft.mockResolvedValue({ ...draft, items, addresses: [{ ...draft.addresses[0], label: 'Nhà riêng', line1: '123 Đường rất dài' }] });
 mocks.confirm.mockResolvedValue({ kind: count === 1 ? 'booking' : 'visit', id: 'new' });
 vi.stubGlobal('crypto', { randomUUID: () => 'urgent-key-001' });
 const w = mountForm(); await flushPromises();
 expect(w.get('[data-testid="interruption-address"]').text()).toContain('123 Đường rất dài, D, P');
 expect(w.findAll('input[type="radio"]')).toHaveLength(1);
 await w.get(`[data-testid="mode-${mode}"]`).trigger('click');
 if (mode === 'scheduled') await w.get('[data-testid="choose-new-session"]').trigger('click');
 for (let i = 0; i < count; i++) await w.get(`[data-testid="interruption-variant-${i}"]`).setValue('AC-01-01');
 await w.get('[data-testid="interruption-reprice-consent"]').setValue(true);
 await w.get('[data-testid="interruption-rebook-confirm"]').trigger('click'); await flushPromises();
 const input = mocks.confirm.mock.calls[0]?.[2];
 expect(input).toMatchObject({ mode, addressId: ids.address, idempotencyKey: 'urgent-key-001' });
 if (mode === 'urgent') { expect(input).not.toHaveProperty('date'); expect(input).not.toHaveProperty('slot'); }
 else expect(input).toMatchObject({ date: '2090-01-02', slot: 'morning' });
 expect(input.items.map((item: { sourceBookingId: string }) => item.sourceBookingId)).toEqual(items.map(item => item.sourceBookingId));
});

it('drops a failed confirmation from a previous source after switching the form', async () => {
 vi.resetAllMocks(); vi.stubGlobal('crypto', { randomUUID: () => 'source-key-001' });
 mocks.readDraft.mockResolvedValue(draft);
 let reject!: (reason: Error) => void;
 mocks.confirm.mockReturnValue(new Promise((_resolve, r) => { reject = r; }));
 const w = mountForm(); await flushPromises();
 await w.get('[data-testid="mode-urgent"]').trigger('click');
 await w.get('[data-testid="interruption-variant-0"]').setValue('AC-01-01');
 await w.get('[data-testid="interruption-reprice-consent"]').setValue(true);
 await w.get('[data-testid="interruption-rebook-confirm"]').trigger('click');
 await w.setProps({ sourceBookingId: 'another-source' }); await flushPromises();
 reject(new Error('Late previous-source failure')); await flushPromises();
 expect(w.find('[data-testid="interruption-rebook-retry-confirm"]').exists()).toBe(false);
 expect(w.emitted('created')).toBeUndefined();
});
