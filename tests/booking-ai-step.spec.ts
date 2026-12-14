import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

// Two booking forms. The plain one: the customer picks the service, no AI at
// all. The AI one: the customer only describes the problem, the assistant
// diagnoses it and chooses the service, and only then can the customer change
// it and book.
const { createBooking, getCategories, getAddresses, push, route, analyze, ask, visitContact } = vi.hoisted(() => ({
  createBooking: vi.fn(),
  visitContact: vi.fn(),
  getCategories: vi.fn(),
  getAddresses: vi.fn(),
  push: vi.fn(),
  route: { query: {} as Record<string, string>, meta: {} as Record<string, unknown> },
  analyze: vi.fn(),
  ask: vi.fn(),
}));

// Inspection fee is off here; its consent flow has its own spec.
vi.mock('../src/api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: async () => ({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' }) } }));
vi.mock('../src/api/media.api', () => ({
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
  mediaApi: { upload: vi.fn(), uploadBookingPhoto: vi.fn(async () => ({ uploadId: 'upload-1' })) },
}));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { createBooking } }));
vi.mock('../src/api/catalog.api', () => ({ catalogApi: { getCategories } }));
// P012: the plain form asks the catalog-v2 pricing preview per selected
// service; the AI form hides the section, and this suite keeps the preview
// feature-off so no test reaches a backend.
vi.mock('../src/api/catalog-pricing.api', () => ({
  catalogPricingApi: { getPreview: vi.fn().mockRejectedValue(Object.assign(new Error('not found'), { response: { status: 404 } })) },
  isCatalogV2PricingUnavailableError: (error: unknown) => (error as { response?: { status?: number } } | undefined)?.response?.status === 404,
}));
vi.mock('../src/api/profile.api', () => ({ profileApi: { getAddresses } }));
vi.mock('../src/api/visit-groups.api', () => ({
  VISIT_DEVICE_LIMIT: 3,
  visitGroupsApi: { contact: visitContact, create: vi.fn(), consultation: vi.fn() },
}));
vi.mock('../src/api/ai.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/ai.api')>();
  return { ...actual, aiApi: { analyze, ask, acknowledgements: vi.fn(async () => ({})) } };
});
vi.mock('../src/utils/image-for-ai', () => ({
  prepareForAi: vi.fn(async (files: File[]) => ({ images: files.map((f) => ({ dataUrl: `data:${f.name}`, bytes: 1 })) })),
  shrinkForRetry: vi.fn(async () => []),
}));
vi.mock('vue-router', () => ({ useRouter: () => ({ push, back: vi.fn(), replace: vi.fn(), go: vi.fn() }), useRoute: () => route }));

import NewBookingWizardPage from '../src/pages/customer/NewBookingWizardPage.vue';
import { useSharedAiConversation, resetSharedAiConversation } from '../src/composables/useAiConversation';
import { takeAiVisitDraft } from '../src/composables/aiVisitDraft';

const ActionButton = defineComponent({
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () => h('button', { ...attrs, type: 'button', disabled: props.disabled || props.loading, onClick: (e: MouseEvent) => emit('click', e) }, slots.default?.());
  },
});
const SlotStub = defineComponent({ setup(_, { slots }) { return () => h('span', slots.default?.()); } });
const stubs = { FhButton: ActionButton, FhMoney: SlotStub, FhDatePicker: SlotStub, FhTimeScrollPicker: SlotStub, RouterLink: true };

const reply = (extra: Record<string, unknown> = {}) => ({
  sessionId: 'sess-42', status: 'ok', aiAvailable: true, messageVi: 'Dạ em xem rồi ạ.',
  suspectedFaults: [], recommendedServices: [], suggestedActionsVi: [], priceEstimate: null, ...extra,
});
const fix = { serviceCode: 'FIX', nameVi: 'Sửa máy lạnh không mát', serviceId: 'svc-fix' };
const pause = () => new Promise((resolve) => setTimeout(resolve, 1000)); // acknowledgement dwell
const button = (w: ReturnType<typeof mount>, text: string) => w.findAll('button').find((b) => b.text().includes(text))!;

async function openAiForm() {
  route.meta = { bookingFlow: 'ai' };
  const wrapper = mount(NewBookingWizardPage, { global: { stubs } });
  await flushPromises();
  return wrapper;
}

async function describeAndAnalyze(wrapper: ReturnType<typeof mount>) {
  await wrapper.find('textarea').setValue('Máy lạnh kêu lạch cạch, không mát');
  await wrapper.get('[data-testid="step1-next"]').trigger('click');
  await pause();
  await flushPromises();
}

beforeEach(() => {
  createBooking.mockReset().mockResolvedValue({ id: 'booking-id' });
  visitContact.mockReset().mockResolvedValue({ enabled: false, deviceLimit: 3, hotline: null });
  analyze.mockReset();
  ask.mockReset();
  getCategories.mockReset().mockResolvedValue([
    { id: 'cat-ac', name: 'Điện lạnh', services: [
      { id: 'svc-check', name: 'Kiểm tra máy lạnh', pricingMode: 'inspection_required', basePrice: 100000 },
      { id: 'svc-fix', name: 'Sửa máy lạnh không mát', pricingMode: 'inspection_required', basePrice: 200000 },
      { id: 'svc-clean', name: 'Vệ sinh máy lạnh', pricingMode: 'inspection_required', basePrice: 150000 },
    ] },
  ]);
  getAddresses.mockReset().mockResolvedValue([{ id: 'addr', label: 'Nhà', line1: '1 Test', district: 'Q1', province: 'HCM', isDefault: true }]);
  route.query = {};
  route.meta = {};
  resetSharedAiConversation();
  vi.stubGlobal('alert', vi.fn());
});

describe('AI booking form', () => {
  it('asks only for the problem: no service choice before the diagnosis', async () => {
    const wrapper = await openAiForm();
    expect(wrapper.text()).toContain('Mô tả sự cố để trợ lý AI phân tích');
    expect(wrapper.text()).not.toContain('Kiểm tra máy lạnh');
    expect(wrapper.get('[data-testid="booking-stepper"]').text()).toContain('Trò chuyện với AI');
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
  });

  it('keeps every AI send off until there is a written description (BRX-064)', async () => {
    analyze.mockResolvedValueOnce(reply({ recommendedServices: [fix] }));
    const wrapper = await openAiForm();

    expect(wrapper.get('[data-testid="ai-needs-description"]').text()).toBe('Mô tả vấn đề trước khi gửi cho trợ lý');
    await wrapper.find('textarea').setValue('   \n ');
    expect(wrapper.get('[data-testid="step1-next"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="ai-needs-description"]').exists()).toBe(true);

    await describeAndAnalyze(wrapper);
    expect(analyze).toHaveBeenCalledTimes(1);

    // In the conversation, Send stays off while the composer has no words.
    expect(wrapper.get('[data-testid="ai-send"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="ai-input"]').setValue('   ');
    expect(wrapper.get('[data-testid="ai-send"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="ai-send"]').trigger('click');
    await flushPromises();
    expect(analyze).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="ai-input"]').setValue('Máy chạy nhưng không ra hơi lạnh');
    expect(wrapper.get('[data-testid="ai-send"]').attributes('disabled')).toBeUndefined();
  }, 10000);

  it('starts a new session in the chat itself: empty, nothing sent, waiting for the customer (PO 08/11)', async () => {
    analyze.mockResolvedValue(reply({ recommendedServices: [fix] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);
    expect(analyze).toHaveBeenCalledTimes(1);

    await wrapper.get('[data-testid="ai-restart"]').trigger('click');
    await pause();
    await flushPromises();
    expect(analyze).toHaveBeenCalledTimes(1);
    const thread = wrapper.get('[data-testid="ai-thread"]').text();
    expect(thread).not.toContain('Máy lạnh kêu lạch cạch');
    expect(thread).not.toContain('Dạ em xem rồi ạ.');
    expect(wrapper.find('[data-testid="ai-current-service"]').text()).not.toContain('Sửa máy lạnh không mát');
    expect((wrapper.get('[data-testid="ai-input"]').element as HTMLTextAreaElement).value).toBe('');

    await wrapper.get('[data-testid="ai-input"]').setValue('Tủ lạnh ngăn đá không đông');
    await wrapper.get('[data-testid="ai-send"]').trigger('click');
    await pause();
    await flushPromises();
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Tủ lạnh ngăn đá không đông', sessionId: null }));
    // The new session's own suggestion is taken, so the customer can book (seen on fixhome.sbs 08/11).
    expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Sửa máy lạnh không mát');
    expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeUndefined();
  }, 10000);

  it('analyses afresh when step 1 was changed after the analysis', async () => {
    analyze.mockResolvedValue(reply({ recommendedServices: [fix] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);
    // Back to step 1 through the page's own back action, then a different description.
    const back = wrapper.findAll('button').find((b) => /Quay lại/.test(b.text()));
    await back!.trigger('click');
    await flushPromises();
    await wrapper.find('textarea').setValue('Máy giặt không vắt');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await pause();
    await flushPromises();
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Máy giặt không vắt', sessionId: null }));
  }, 10000);

  it('lets the customer answer what the assistant asks, and takes the service the assistant chooses', async () => {
    analyze
      .mockResolvedValueOnce(reply({ status: 'needs_clarification', clarification: { questionsVi: ['Tiếng kêu ở cục trong hay cục ngoài ạ?'] } }))
      .mockResolvedValueOnce(reply({ suspectedFaults: [{ faultCode: 'F1', nameVi: 'Hỏng mô tơ quạt' }], recommendedServices: [fix] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);

    expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ description: 'Máy lạnh kêu lạch cạch, không mát', sessionId: null }));
    expect(wrapper.get('[data-testid="ai-questions"]').text()).toContain('Tiếng kêu ở cục trong hay cục ngoài');
    // no service yet, so the customer cannot go on
    expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeDefined();

    await wrapper.get('[data-testid="ai-input"]').setValue('Cục trong phòng ạ');
    await wrapper.get('[data-testid="ai-send"]').trigger('click');
    await pause();
    await flushPromises();
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Cục trong phòng ạ', sessionId: 'sess-42' }));
    expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Sửa máy lạnh không mát');
    expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeUndefined();
  }, 10000);

  it('books what the assistant chose, with the whole conversation, through address and confirmation', async () => {
    analyze.mockResolvedValueOnce(reply({ recommendedServices: [fix] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);

    await wrapper.get('[data-testid="ai-continue"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Địa chỉ');
    await wrapper.find('button[data-testid^="session-2"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="ai-summary-note"]').exists()).toBe(true);
    await button(wrapper, 'Tìm kỹ thuật viên').trigger('click');
    await flushPromises();
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({
      serviceId: 'svc-fix', aiSessionId: 'sess-42', description: 'Máy lạnh kêu lạch cạch, không mát',
    }));
  }, 10000);

  it('shows on the confirm step what the technician reads: the whole account without the "sai rồi" (BUG 23)', async () => {
    analyze
      .mockResolvedValueOnce(reply({ recommendedServices: [fix] }))
      .mockResolvedValueOnce(reply({
        recommendedServices: [fix],
        customerDisagreed: { kind: 'fault', rejected: ['AC_LOW_REFRIGERANT'], rejectedVi: ['Thiếu gas'], correctionVi: 'sai rồi, máy vẫn mát nhưng chảy nước', restVi: 'máy vẫn mát nhưng chảy nước' },
      }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);
    await wrapper.get('[data-testid="ai-input"]').setValue('sai rồi, máy vẫn mát nhưng chảy nước');
    await wrapper.get('[data-testid="ai-send"]').trigger('click');
    await pause();
    await flushPromises();

    await wrapper.get('[data-testid="ai-continue"]').trigger('click');
    await flushPromises();
    await wrapper.find('button[data-testid^="session-2"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    const shown = wrapper.get('[data-testid="confirm-description"]').text();
    // flow-2211: one long unbroken word must wrap instead of running over the Sửa button.
    expect(wrapper.get('[data-testid="confirm-description"]').classes()).toContain('wrap-anywhere');
    expect(shown).toBe('Máy lạnh kêu lạch cạch, không mát. máy vẫn mát nhưng chảy nước');
    expect(shown).not.toContain('sai rồi');
    await button(wrapper, 'Tìm kỹ thuật viên').trigger('click');
    await flushPromises();
    expect(createBooking.mock.calls[0][0].description).toBe(shown);
  }, 10000);

  it('lets the customer change the service only after the diagnosis', async () => {
    analyze
      .mockResolvedValueOnce(reply({ recommendedServices: [fix] }))
      .mockResolvedValueOnce(reply({ recommendedServices: [{ serviceCode: 'CLEAN', nameVi: 'Vệ sinh máy lạnh', serviceId: 'svc-clean' }] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);

    // the assistant suggests another service in a later turn
    await wrapper.get('[data-testid="ai-input"]').setValue('À máy chỉ bẩn thôi, cần vệ sinh');
    await wrapper.get('[data-testid="ai-send"]').trigger('click');
    await pause();
    await flushPromises();
    await wrapper.get('[data-testid="ai-use-suggested"]').trigger('click');
    expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Vệ sinh máy lạnh');

    // or picks one themselves
    await wrapper.get('[data-testid="ai-manual-service"]').setValue('svc-check');
    expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Kiểm tra máy lạnh');
  }, 10000);

  it('BUG 161: offers only services of the appliance being discussed until the customer asks for all', async () => {
    getCategories.mockResolvedValue([
      { id: 'cat-ac', name: 'Điện lạnh', services: [
        { id: 'svc-check', name: 'Kiểm tra máy lạnh', pricingMode: 'inspection_required', basePrice: 100000 },
        { id: 'svc-fix', name: 'Sửa máy lạnh không mát', pricingMode: 'inspection_required', basePrice: 200000 },
      ] },
      { id: 'cat-tv', name: 'Tivi', services: [
        { id: 'svc-tv', name: 'Sửa tivi', pricingMode: 'inspection_required', basePrice: 250000 },
      ] },
    ]);
    analyze.mockResolvedValueOnce(reply({ recommendedServices: [fix] }));
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);
    const options = () => wrapper.get('[data-testid="ai-manual-service"]').findAll('option').map((o) => o.attributes('value')).filter(Boolean);
    expect(options()).toEqual(['svc-check', 'svc-fix']);
    expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="ai-show-all-services"]').trigger('click');
    expect(options()).toEqual(['svc-check', 'svc-fix', 'svc-tv']);
    expect(wrapper.find('[data-testid="ai-show-all-services"]').exists()).toBe(false);
  }, 10000);

  it('still books when the assistant cannot be reached: the customer picks the service', async () => {
    analyze.mockResolvedValueOnce({ status: 'unavailable', aiAvailable: false, sessionId: null, messageVi: 'Trợ lý đang tạm thời không kết nối được.' });
    const wrapper = await openAiForm();
    await describeAndAnalyze(wrapper);
    expect(wrapper.text()).toContain('Trợ lý đang tạm thời không kết nối được.');
    // The disabled button must not leave the customer guessing what is missing.
    expect(wrapper.get('[data-testid="ai-pick-service-hint"]').text()).toContain('Chọn dịch vụ ở ô bên dưới');
    expect(wrapper.text()).not.toContain('Trợ lý sẽ chọn dịch vụ phù hợp sau khi chẩn đoán');
    await wrapper.get('[data-testid="ai-manual-service"]').setValue('svc-fix');
    expect(wrapper.find('[data-testid="ai-pick-service-hint"]').exists()).toBe(false);
    await wrapper.get('[data-testid="ai-continue"]').trigger('click');
    await flushPromises();
    await wrapper.find('button[data-testid^="session-2"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    await button(wrapper, 'Tìm kỹ thuật viên').trigger('click');
    await flushPromises();
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({ serviceId: 'svc-fix' }));
    expect(createBooking.mock.calls[0][0]).not.toHaveProperty('aiSessionId');
  }, 10000);

  it('arriving from the floating assistant, goes to address and time, and back shows the same conversation', async () => {
    analyze.mockResolvedValueOnce(reply({ sessionId: 'sess-chat', messageVi: 'Dạ khả năng là hỏng mô tơ quạt ạ.', recommendedServices: [fix] }));
    const assistant = useSharedAiConversation();
    await assistant.sendTurn('Máy lạnh kêu lạch cạch ở cục trong', []);
    expect(analyze).toHaveBeenCalledTimes(1);

    route.query = { serviceId: 'svc-fix', aiSession: 'sess-chat', desc: 'Máy lạnh kêu lạch cạch ở cục trong' };
    const wrapper = await openAiForm();
    expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);
    await button(wrapper, 'Quay lại').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="ai-thread"]').text()).toContain('Dạ khả năng là hỏng mô tơ quạt ạ.');
    expect(analyze).toHaveBeenCalledTimes(1);
  }, 10000);
});

describe('Plain booking form', () => {
  it('never talks to the assistant: service, address and time, confirmation', async () => {
    route.query = { serviceId: 'svc-fix' };
    const wrapper = mount(NewBookingWizardPage, { global: { stubs } });
    await flushPromises();
    expect(wrapper.get('[data-testid="booking-stepper"]').text()).not.toContain('AI');
    await wrapper.find('textarea').setValue('Máy lạnh không mát');
    await wrapper.get('[data-testid="step1-next"]').trigger('click');
    await flushPromises();
    await wrapper.find('button[data-testid^="session-2"]').trigger('click');
    await wrapper.get('[data-testid="step2-next"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="ai-thread"]').exists()).toBe(false);
    await button(wrapper, 'Tìm kỹ thuật viên').trigger('click');
    await flushPromises();
    expect(analyze).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(createBooking).toHaveBeenCalledWith(expect.objectContaining({ serviceId: 'svc-fix', description: 'Máy lạnh không mát' }));
    expect(createBooking.mock.calls[0][0]).not.toHaveProperty('aiSessionId');
  });

  describe('several appliances in one conversation (PO 29/10/2026)', () => {
    const fan = { serviceCode: 'FAN', nameVi: 'Sửa quạt điện', serviceId: 'svc-fan', deviceType: 'electric_fan' };
    const induction = { serviceCode: 'IND', nameVi: 'Sửa bếp từ', serviceId: 'svc-induction', deviceType: 'induction_cooker' };
    const gas = { serviceCode: 'GAS', nameVi: 'Sửa bếp gas', serviceId: 'svc-gas', deviceType: 'gas_stove' };
    const threeAppliances = () => reply({
      messageVi: 'Dạ, quạt điện nhà mình có thể bị hỏng tụ khởi động ạ. Về bếp từ: ... Về bếp gas: ...',
      recommendedServices: [fan, induction, gas],
      devices: [
        { deviceType: 'electric_fan', nameVi: 'Quạt điện', isPrimary: true, service: fan, descriptionVi: 'quạt quay chậm' },
        { deviceType: 'induction_cooker', nameVi: 'Bếp từ', service: induction, descriptionVi: 'bếp từ báo lỗi E' },
        { deviceType: 'gas_stove', nameVi: 'Bếp gas', service: gas, descriptionVi: 'bếp gas tự tắt lửa' },
      ],
    });

    beforeEach(() => {
      push.mockReset();
      visitContact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
      getCategories.mockResolvedValue([
        { id: 'cat-home', name: 'Đèn & quạt', services: [
          { id: 'svc-fan', name: 'Sửa quạt điện', pricingMode: 'inspection_required', basePrice: 149000 },
        ] },
        { id: 'cat-kitchen', name: 'Bếp', services: [
          { id: 'svc-induction', name: 'Sửa bếp từ', pricingMode: 'inspection_required', basePrice: 249000 },
          { id: 'svc-gas', name: 'Sửa bếp gas', pricingMode: 'inspection_required', basePrice: 199000 },
          { id: 'svc-gas-clean', name: 'Vệ sinh bếp gas', pricingMode: 'inspection_required', basePrice: 150000 },
        ] },
      ]);
    });

    it.each([2, 3])('keeps %i services outside the long transcript with mobile disclosure and an unobstructed next action', async (count) => {
      const data = threeAppliances();
      const longAnswer = 'Bạn có thể kiểm tra thiết bị theo hướng dẫn an toàn. '.repeat(100) + 'Kết thúc hướng dẫn.';
      analyze.mockResolvedValueOnce({ ...data, messageVi: longAnswer, devices: data.devices.slice(0, count), recommendedServices: data.recommendedServices.slice(0, count) });
      const wrapper = await openAiForm();
      await describeAndAnalyze(wrapper);
      const chat = wrapper.get('[data-testid="ai-booking-chat"]');
      expect(chat.text()).toContain(longAnswer);
      expect(chat.find('[data-testid="ai-visit-services"]').exists()).toBe(false);
      expect(chat.find('[data-testid="ai-continue"]').exists()).toBe(false);
      expect(chat.classes()).toContain('min-h-0');
      const toggle = wrapper.get('[data-testid="ai-services-toggle"]');
      expect(toggle.text()).toContain(`${count} thiết bị`);
      expect(toggle.attributes('aria-expanded')).toBe('false');
      const panel = wrapper.get('#ai-booking-services');
      expect(panel.classes()).toContain('hidden');
      expect(panel.classes()).toContain('lg:block');
      await toggle.trigger('click');
      expect(toggle.attributes('aria-expanded')).toBe('true');
      expect(panel.classes()).not.toContain('hidden');
      await wrapper.get(`[data-testid="ai-visit-service-change-${count - 1}"]`).setValue('svc-gas-clean');
      await toggle.trigger('click');
      await toggle.trigger('click');
      expect(wrapper.get(`[data-testid="ai-visit-service-${count - 1}"]`).text()).toContain('Vệ sinh bếp gas');
      expect(wrapper.get('[data-testid="ai-thread"]').text()).toContain('Kết thúc hướng dẫn.');
      expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeUndefined();
      expect(analyze).toHaveBeenCalledTimes(1);
      wrapper.unmount();
    }, 10000);

    it('shows a service for every appliance and books them all, each under its own', async () => {
      analyze.mockResolvedValueOnce(threeAppliances());
      const wrapper = await openAiForm();
      await describeAndAnalyze(wrapper);

      const list = wrapper.get('[data-testid="ai-visit-services"]');
      expect(list.text()).toContain('Dịch vụ sẽ đặt cho 3 thiết bị');
      expect(wrapper.get('[data-testid="ai-visit-service-0"]').text()).toContain('Máy 1 · Quạt điện');
      expect(wrapper.get('[data-testid="ai-visit-service-0"]').text()).toContain('Sửa quạt điện');
      expect(wrapper.get('[data-testid="ai-visit-service-1"]').text()).toContain('Sửa bếp từ');
      expect(wrapper.get('[data-testid="ai-visit-service-2"]').text()).toContain('Sửa bếp gas');
      // The single-service box is not shown beside the list.
      expect(wrapper.find('[data-testid="ai-current-service"]').exists()).toBe(false);

      // The customer changes the third one only.
      await wrapper.get('[data-testid="ai-visit-service-change-2"]').setValue('svc-gas-clean');
      expect(wrapper.get('[data-testid="ai-visit-service-2"]').text()).toContain('Vệ sinh bếp gas');
      expect(wrapper.get('[data-testid="ai-visit-service-0"]').text()).toContain('Sửa quạt điện');

      expect(wrapper.get('[data-testid="ai-continue"]').attributes('disabled')).toBeUndefined();
      await wrapper.get('[data-testid="ai-continue"]').trigger('click');
      expect(push).toHaveBeenCalledWith({ name: 'new-booking', query: { visit: 'ai', aiSession: 'sess-42' } });
      const handed = takeAiVisitDraft('sess-42');
      expect(handed.map((device) => [device.nameVi, device.service?.serviceId, device.descriptionVi])).toEqual([
        ['Quạt điện', 'svc-fan', 'quạt quay chậm'],
        ['Bếp từ', 'svc-induction', 'bếp từ báo lỗi E'],
        ['Bếp gas', 'svc-gas-clean', 'bếp gas tự tắt lửa'],
      ]);
      expect(createBooking).not.toHaveBeenCalled();
    }, 10000);

    it('can still book only the first appliance, and go back to all of them', async () => {
      analyze.mockResolvedValueOnce(threeAppliances());
      const wrapper = await openAiForm();
      await describeAndAnalyze(wrapper);

      await wrapper.get('[data-testid="ai-book-one-only"]').trigger('click');
      expect(wrapper.find('[data-testid="ai-visit-services"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Dịch vụ sẽ đặt:Sửa quạt điện');
      await wrapper.get('[data-testid="ai-continue"]').trigger('click');
      expect(push).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'new-booking' }));
      expect(wrapper.find('[data-testid="step2-next"]').exists()).toBe(true);

    }, 10000);

    it('keeps to one service while booking several in one visit is switched off', async () => {
      visitContact.mockResolvedValue({ enabled: false, deviceLimit: 3, hotline: null });
      analyze.mockResolvedValueOnce(threeAppliances());
      const wrapper = await openAiForm();
      await describeAndAnalyze(wrapper);

      expect(wrapper.find('[data-testid="ai-visit-services"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="ai-current-service"]').text()).toContain('Sửa quạt điện');
      await wrapper.get('[data-testid="ai-continue"]').trigger('click');
      expect(push).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'new-booking' }));
    }, 10000);
  });
});
