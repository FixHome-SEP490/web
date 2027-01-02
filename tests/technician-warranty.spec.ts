import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: apiClientMock }));

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('vue-router', async (original) => ({ ...(await original<typeof import('vue-router')>()), useRouter: () => routerMock }));

const chatMock = vi.hoisted(() => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn() }));
const ordersMock = vi.hoisted(() => ({ getOrder: vi.fn() }));
vi.mock('../src/api/orders.api', async (original) => ({ ...(await original<typeof import('../src/api/orders.api')>()), ordersApi: ordersMock }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => chatMock }));

const mediaMock = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../src/api/media.api', () => ({
  mediaApi: mediaMock,
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
}));

import { warrantyClaimsApi, type StaffWarrantyClaim } from '../src/api/warranty-claims.api';
import OrderComplaintPanel from '../src/components/customer/OrderComplaintPanel.vue';
import TechnicianWarrantyActionModal from '../src/components/technician/TechnicianWarrantyActionModal.vue';
import TechnicianWarrantyPage from '../src/pages/technician/TechnicianWarrantyPage.vue';
import { allowedComplaintTypes, complaintTypeLabel } from '../src/utils/order-complaint';
import { createTestQueryClient, installQueryClient } from './support/query-client';
import BookingSessionPicker from '../src/components/customer/BookingSessionPicker.vue';
import { addDaysToKey, vnDayKey, vnKeyAndClockToDate } from '../src/utils/vn-time';
/** Picks tomorrow afternoon in the session picker and returns the start time the modal should send. */
async function pickSession(wrapper: ReturnType<typeof mount>): Promise<Date> {
  const date = addDaysToKey(vnDayKey(), 1);
  wrapper.findComponent(BookingSessionPicker).vm.$emit('update:modelValue', { date, slot: 'afternoon' });
  await nextTick();
  return vnKeyAndClockToDate(date, 13, 0);
}


const claim = (overrides: Partial<StaffWarrantyClaim> = {}): StaffWarrantyClaim => ({
  id: 'claim-1',
  serviceOrderId: 'order-1',
  warrantyCoverageId: 'cov-1',
  status: 'submitted',
  description: 'Vòi nước lại rò rỉ sau ba ngày',
  evidenceRefs: null,
  submittedAfterExpiry: false,
  customerResponse: null,
  awaitingPrompt: null,
  resolutionNotes: null,
  submittedAt: '2026-09-29T08:00:00.000Z',
  resolvedAt: null,
  technician: { id: 'tech-1', fullName: 'Kỹ thuật viên A' },
  order: {
    id: 'order-1',
    code: 'SO-1',
    bookingId: 'booking-1',
    serviceName: 'Sửa đường nước',
    addressSummary: '12 Lê Lợi, Quận 1',
    customerName: 'Khách A',
    customerPhone: '0911222333',
  },
  coverage: { id: 'cov-1', itemDescription: 'Vòi sen', expiresAt: '2026-10-30T00:00:00.000Z' },
  visit: null,
  ...overrides,
});

const visit = (overrides = {}) => ({
  id: 'visit-1',
  status: 'scheduled',
  scheduledAt: null,
  checkedInAt: null,
  proposedResult: null,
  notCoveredReasonCode: null,
  findings: null,
  evidenceRefs: null,
  reServiceNotes: null,
  reServiceEvidenceRefs: null,
  completedAt: null,
  ...overrides,
});

const routerStub = { 'router-link': { template: '<a><slot /></a>' } };

describe('warrantyClaimsApi (technician)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists my claims a page at a time, optionally by status, and posts each command to its own route', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [claim()], meta: { page: 2, pageSize: 20, total: 21 } } });
    const listed = await warrantyClaimsApi.listMine({ page: 2, pageSize: 20, status: 'accepted' });
    expect(apiClientMock.get).toHaveBeenCalledWith('/warranty-claims/mine', { params: { page: 2, pageSize: 20, status: 'accepted' } });
    expect(listed).toMatchObject({ total: 21, page: 2, pageSize: 20 });
    expect(listed.items).toHaveLength(1);

    // Without a status the filter is left out; an answer without meta is read as all there is.
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [claim()] } });
    const bare = await warrantyClaimsApi.listMine();
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/warranty-claims/mine', { params: { page: 1, pageSize: 20 } });
    expect(bare.total).toBe(1);

    apiClientMock.post.mockResolvedValue({ data: { data: claim() } });
    await warrantyClaimsApi.accept('claim-1', { scheduledAt: '2026-10-02T02:00:00.000Z' });
    await warrantyClaimsApi.checkIn('claim-1', { lat: 10.7, lng: 106.6 });
    await warrantyClaimsApi.propose('claim-1', { result: 'covered_part', findings: 'Linh kiện bị nứt' });
    await warrantyClaimsApi.complete('claim-1', { notes: 'Đã thay mới linh kiện' });
    expect(apiClientMock.post.mock.calls.map((call) => call[0])).toEqual([
      '/warranty-claims/claim-1/accept',
      '/warranty-claims/claim-1/check-in',
      '/warranty-claims/claim-1/propose',
      '/warranty-claims/claim-1/complete',
    ]);
  });
});

describe('TechnicianWarrantyActionModal', () => {
  // The confirm step ignores clicks in its first moment; every reading of the clock here is a second later than the last,
  // so a deliberate second click always passes. The double-click test sets the clock itself.
  let clock = 0;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.clearAllMocks();
    nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000));
  });
  afterEach(() => nowSpy.mockRestore());

  type Wrapper = ReturnType<typeof mount>;
  const mountModal = (mode: 'accept' | 'reschedule' | 'propose' | 'complete', c: StaffWarrantyClaim = claim()) =>
    mount(TechnicianWarrantyActionModal, { props: { claim: c, mode }, attachTo: document.body });
  const submitButton = (wrapper: Wrapper) => wrapper.get('[data-testid="warranty-submit"]');
  const isDisabled = (wrapper: Wrapper) => submitButton(wrapper).attributes('disabled') !== undefined;
  const hint = (wrapper: Wrapper) => wrapper.find('[data-testid="warranty-submit-hint"]');
  const submit = (wrapper: Wrapper) => submitButton(wrapper).trigger('click');
  const confirmSend = (wrapper: Wrapper, init: Record<string, unknown> = {}) => wrapper.get('[data-testid="warranty-confirm-send"]').trigger('click', init);
  const sendWithConfirm = async (wrapper: Wrapper) => {
    await submit(wrapper);
    await confirmSend(wrapper);
    await flushPromises();
  };

  it('keeps the accept button disabled without an inspection time and says why, then sends it as an ISO time', async () => {
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'accepted' }) } });
    const wrapper = mountModal('accept');
    expect(isDisabled(wrapper)).toBe(true);
    expect(hint(wrapper).text()).toContain('lịch kiểm tra');
    expect(submitButton(wrapper).attributes('aria-describedby')).toBe('warranty-submit-hint');
    await submit(wrapper);
    expect(apiClientMock.post).not.toHaveBeenCalled();
    const at = await pickSession(wrapper);
    expect(isDisabled(wrapper)).toBe(false);
    await submit(wrapper);
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/accept', { scheduledAt: at.toISOString() });
    expect(wrapper.emitted('done')).toHaveLength(1);
    wrapper.unmount();
  });

  it('moves the inspection time through the reschedule route', async () => {
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'accepted' }) } });
    const wrapper = mountModal('reschedule');
    const at = await pickSession(wrapper);
    await submit(wrapper);
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/reschedule', { scheduledAt: at.toISOString() });
    wrapper.unmount();
  });

  it('demands evidence and a reason code for a not-covered proposal', async () => {
    const wrapper = mountModal('propose');
    await wrapper.findAll('input[type="radio"]')[1].setValue();
    await wrapper.get('#warranty-findings').setValue('Khách tự tháo lắp van sau khi sửa');
    expect(isDisabled(wrapper)).toBe(true);
    expect(hint(wrapper).text()).toContain('ít nhất một ảnh');
    expect(wrapper.find('#warranty-not-covered').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks for a photo of the reason on a not-covered proposal even when the visit has field proof', async () => {
    const wrapper = mountModal('propose', claim({ visit: visit({ status: 'checked_in', proof: { proofRequired: true, beforeCount: 1, afterCount: 0 } }) as StaffWarrantyClaim['visit'] }));
    // A covered proposal on a visit with field proof needs no extra photo, a not-covered one does.
    expect(wrapper.find('[data-testid="warranty-photos"]').exists()).toBe(false);
    await wrapper.findAll('input[type="radio"]')[1].setValue();
    expect(wrapper.find('[data-testid="warranty-photos"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="warranty-photos"]').text()).toContain('bắt buộc');
    await wrapper.get('#warranty-findings').setValue('Khách tự tháo lắp van sau khi sửa');
    expect(isDisabled(wrapper)).toBe(true);
    expect(hint(wrapper).text()).toContain('ít nhất một ảnh');
    wrapper.unmount();
  });

  it('BUG 157: tells the technician a workmanship fault needs no manager review', async () => {
    const wrapper = mountModal('propose');
    expect(wrapper.text()).toContain('không cần quản lý dịch vụ duyệt');
    await wrapper.findAll('input[type="radio"]')[1].setValue();
    expect(wrapper.text()).toContain('Quản lý dịch vụ sẽ duyệt');
    expect(wrapper.text()).not.toContain('không cần quản lý dịch vụ duyệt');
    wrapper.unmount();
  });

  it('sends a workmanship proposal without a reason code or a photo', async () => {
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'inspected' }) } });
    const wrapper = mountModal('propose');
    await wrapper.findAll('input[type="radio"]')[0].setValue();
    await wrapper.get('#warranty-findings').setValue('Mối nối bị lỏng do lắp chưa chặt');
    await submit(wrapper);
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/propose', {
      result: 'covered_workmanship',
      findings: 'Mối nối bị lỏng do lắp chưa chặt',
    });
    wrapper.unmount();
  });

  it('does not offer "covered" when the order has no labour line in warranty, since the server refuses it', async () => {
    const onlyPart = [
      { id: 'cov-part', kind: 'part', name: 'Bạc đạn', invoiceItemId: 'it-part', quantity: 1, warrantyDays: 90, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true },
      { id: 'cov-old', kind: 'labor', name: 'Công cũ', invoiceItemId: 'it-old', quantity: 1, warrantyDays: 7, expiresAt: '2020-01-01T00:00:00Z', status: 'expired', eligible: false },
    ] as unknown as NonNullable<StaffWarrantyClaim['order']['warrantyLines']>;
    mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/reason.jpg' });
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
    const wrapper = mountModal('propose', claim({ order: { ...claim().order, warrantyLines: onlyPart } }));
    const covered = wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').element as HTMLInputElement;
    expect(covered.disabled).toBe(true);
    expect((wrapper.get('input[name="warranty-result"][value="not_covered"]').element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.get('[data-testid="warranty-no-eligible-line"]').text()).toContain('Đã hết hạn bảo hành');
    expect(wrapper.find('[data-testid="covered-lines"]').exists()).toBe(false);
    await wrapper.get('#warranty-not-covered').setValue('expired');
    await wrapper.get('#warranty-findings').setValue('Hạng mục công đã hết hạn trước khi khách gửi');
    const input = wrapper.get('[data-testid="warranty-photos"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'r.jpg', { type: 'image/jpeg' })], configurable: true });
    await input.trigger('change');
    await flushPromises();
    await submit(wrapper);
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', expect.objectContaining({ result: 'not_covered', notCoveredReasonCode: 'expired' }));
    wrapper.unmount();
  });

  it('lets the technician tick which warranty lines are faulty, with the labor lines ready for a workmanship fault', async () => {
    const lines = [
      { id: 'cov-labor', kind: 'labor', name: 'Việc 1', invoiceItemId: 'it-labor', quantity: 1, warrantyDays: 30, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true },
      { id: 'cov-part', kind: 'part', name: 'Bạc đạn quạt trần', invoiceItemId: 'it-part', quantity: 2, warrantyDays: 90, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true },
      { id: 'cov-old', kind: 'part', name: 'Đã hết hạn lúc gửi', invoiceItemId: 'it-old', quantity: 1, warrantyDays: 7, expiresAt: '2020-01-01T00:00:00Z', status: 'expired', eligible: false },
    ] as unknown as NonNullable<StaffWarrantyClaim['order']['warrantyLines']>;
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
    const wrapper = mountModal('propose', claim({ order: { ...claim().order, warrantyLines: lines } }));
    expect(wrapper.get('[data-testid="covered-lines"]').text()).toContain('Việc 1');
    expect(wrapper.get('[data-testid="covered-lines"]').text()).not.toContain('Bạc đạn quạt trần');
    expect(wrapper.get('[data-testid="covered-lines"]').text()).not.toContain('Đã hết hạn lúc gửi');

    // A workmanship fault starts from the labor lines.
    await wrapper.findAll('input[type="radio"]')[0].setValue();
    expect((wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]')[0].element as HTMLInputElement).checked).toBe(true);
    // Each faulty labour line has its own reason instead of one shared description.
    expect(wrapper.find('#warranty-findings').exists()).toBe(false);
    await wrapper.get('#finding-reason-cov-labor').setValue('Mối nối bị lỏng do lắp chưa chặt');
    await submit(wrapper);
    expect(apiClientMock.post).not.toHaveBeenCalled(); // first a last look at what will be sent
    expect(wrapper.get('[data-testid="warranty-confirm"]').text()).toContain('Mối nối bị lỏng do lắp chưa chặt');
    await confirmSend(wrapper);
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', {
      result: 'covered_workmanship',
      coveredCoverageIds: ['cov-labor'],
      lineFindings: [{ kind: 'labor', id: 'cov-labor', reason: 'Mối nối bị lỏng do lắp chưa chặt', evidenceRefs: [] }],
    });

    wrapper.unmount();
  });

  describe('per-line forms (PO 23/12/2026)', () => {
    const laborLine = (id: string, name: string) => ({ id, kind: 'labor', name, invoiceItemId: `it-${id}`, quantity: 1, warrantyDays: 30, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true });
    const withLines = (ids: string[], extra: Partial<StaffWarrantyClaim> = {}) => claim({
      order: { ...claim().order, warrantyLines: ids.map((id) => laborLine(id, `Việc ${id}`)) as unknown as NonNullable<StaffWarrantyClaim['order']['warrantyLines']> },
      ...extra,
    });
    const mountPropose = (c: StaffWarrantyClaim) => mountModal('propose', c);
    const pickFile = async (wrapper: Wrapper, root: string, name = 'a.jpg') => {
      const input = wrapper.get(`${root} input[type="file"]`);
      Object.defineProperty(input.element, 'files', { value: [new File(['x'], name, { type: 'image/jpeg' })], configurable: true });
      await input.trigger('change');
    };
    const addPhoto = async (wrapper: Wrapper, root: string, name = 'a.jpg') => {
      await pickFile(wrapper, root, name);
      await flushPromises();
    };
    const reason = 'Mối nối bị lỏng do lắp chưa chặt';

    it('sends one reason per ticked line, with the photos that line has and none for the others', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/a.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withLines(['l1', 'l2']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await wrapper.get('#finding-reason-l2').setValue('Ống dẫn bị rò ở mối hàn');
      await addPhoto(wrapper, '[data-testid="finding-line-l2"]');
      await submit(wrapper);
      expect(wrapper.get('[data-testid="confirm-line-l2"]').text()).toContain('1 ảnh đính kèm');
      expect(wrapper.get('[data-testid="confirm-line-l1"]').text()).toContain('Không đính kèm ảnh');
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', {
        result: 'covered_workmanship',
        coveredCoverageIds: ['l1', 'l2'],
        lineFindings: [
          { kind: 'labor', id: 'l1', reason, evidenceRefs: [] },
          { kind: 'labor', id: 'l2', reason: 'Ống dẫn bị rò ở mối hàn', evidenceRefs: ['https://cdn.test/a.jpg'] },
        ],
      });
      wrapper.unmount();
    });

    it('keeps the send button disabled while a line is short, and says on that line what is missing', async () => {
      const wrapper = mountPropose(withLines(['l1', 'l2']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await wrapper.get('#finding-reason-l2').setValue('ngắn');
      expect(isDisabled(wrapper)).toBe(true);
      expect(hint(wrapper).text()).toContain('lý do cho từng hạng mục');
      await submit(wrapper);
      expect(apiClientMock.post).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false);
      const message = wrapper.get('[data-testid="finding-error-l2"]');
      expect(message.text()).toContain('ít nhất 10 ký tự');
      expect(wrapper.find('[data-testid="finding-error-l1"]').exists()).toBe(false);
      // The short field is marked invalid and points at its own message (a11y).
      const textarea = wrapper.get('#finding-reason-l2');
      expect(textarea.attributes('aria-invalid')).toBe('true');
      expect(textarea.attributes('aria-describedby')).toBe(message.attributes('id'));
      expect(wrapper.get('#finding-reason-l1').attributes('aria-invalid')).toBe('false');
      // Each reason is named after its line for a screen reader.
      expect(wrapper.get('label[for="finding-reason-l2"]').text()).toContain('Việc l2');
      await wrapper.get('#finding-reason-l2').setValue('Ống dẫn bị rò ở mối hàn');
      expect(isDisabled(wrapper)).toBe(false);
      expect(wrapper.find('[data-testid="finding-error-l2"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('cannot send on a double click: the second click lands on the confirm step and is ignored', async () => {
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      nowSpy.mockReturnValue(5000);
      await submit(wrapper);
      // The confirm step has its own button: the one that opened it is gone.
      expect(wrapper.find('[data-testid="warranty-submit"]').exists()).toBe(false);
      // The second click of a double click (detail 2), and any click in the first moment, do nothing.
      await confirmSend(wrapper, { detail: 2 });
      await confirmSend(wrapper);
      nowSpy.mockReturnValue(5200);
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(true);
      // A deliberate click a moment later sends.
      nowSpy.mockReturnValue(6000);
      await confirmSend(wrapper, { detail: 1 });
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);
      wrapper.unmount();
    });

    it('keeps what was typed and uploaded after a refused send, and shows the refusal on the row it names', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/a.jpg' });
      const wrapper = mountPropose(withLines(['l1', 'l2']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await wrapper.get('#finding-reason-l2').setValue('Ống dẫn bị rò ở mối hàn');
      await addPhoto(wrapper, '[data-testid="finding-line-l2"]');
      apiClientMock.post.mockRejectedValueOnce({ response: { status: 422, data: { error: { code: 'VALIDATION_FAILED', message: 'Ảnh của hạng mục công thứ 2 chưa hợp lệ, hãy tải ảnh lên trước khi gửi.' } } } });
      await sendWithConfirm(wrapper);
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false); // back on the form
      const refusal = wrapper.get('[data-testid="finding-error-l2"]');
      expect(refusal.text()).toContain('hạng mục công thứ 2');
      expect(refusal.attributes('role')).toBe('alert');
      // The refusal is about the photos: the photo picker of that row is marked and points at it.
      const picker = wrapper.get('[data-testid="finding-line-l2"] input[type="file"]');
      expect(picker.attributes('aria-invalid')).toBe('true');
      expect(picker.attributes('aria-describedby')).toBe(refusal.attributes('id'));
      expect(wrapper.find('[data-testid="finding-error-l1"]').exists()).toBe(false);
      expect((wrapper.get('#finding-reason-l1').element as HTMLTextAreaElement).value).toBe(reason);
      expect((wrapper.get('#finding-reason-l2').element as HTMLTextAreaElement).value).toBe('Ống dẫn bị rò ở mối hàn');
      expect(wrapper.findAll('[data-testid="finding-line-l2"] img')).toHaveLength(1);
      // Sending again goes through with the very same input.
      apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'inspected' }) } });
      await sendWithConfirm(wrapper);
      expect(apiClientMock.post).toHaveBeenCalledTimes(2);
      expect(wrapper.emitted('done')).toHaveLength(1);
      wrapper.unmount();
    });

    it('keeps a line\'s input when it is unticked and ticked again, and sends only the ticked lines', async () => {
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withLines(['l1', 'l2']));
      await wrapper.get('#finding-reason-l2').setValue('Ống dẫn bị rò ở mối hàn');
      const boxes = wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]');
      await boxes[1].setValue(false);
      expect(wrapper.find('#finding-reason-l2').exists()).toBe(false);
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await sendWithConfirm(wrapper);
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', expect.objectContaining({ coveredCoverageIds: ['l1'], lineFindings: [{ kind: 'labor', id: 'l1', reason, evidenceRefs: [] }] }));
      await boxes[1].setValue(true);
      expect((wrapper.get('#finding-reason-l2').element as HTMLTextAreaElement).value).toBe('Ống dẫn bị rò ở mối hàn');
      wrapper.unmount();
    });

    it('keeps the lines the technician unticked when the result is switched to not covered and back', async () => {
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withLines(['l1', 'l2']));
      await wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]')[1].setValue(false);
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      expect(wrapper.find('[data-testid="covered-lines"]').exists()).toBe(false);
      await wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').setValue();
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      await wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').setValue();
      const ticked = wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]').map((box) => (box.element as HTMLInputElement).checked);
      expect(ticked).toEqual([true, false]);
      expect((wrapper.get('#finding-reason-l1').element as HTMLTextAreaElement).value).toBe(reason);
      await sendWithConfirm(wrapper);
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', expect.objectContaining({ coveredCoverageIds: ['l1'] }));
      wrapper.unmount();
    });

    it('keeps the send button and the file pickers disabled while a photo is uploading', async () => {
      let finish: (value: { url: string }) => void = () => {};
      mediaMock.upload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      expect(isDisabled(wrapper)).toBe(false);
      await pickFile(wrapper, '[data-testid="finding-line-l1"]');
      expect(isDisabled(wrapper)).toBe(true);
      expect(hint(wrapper).text()).toContain('Đang tải ảnh lên');
      expect(wrapper.get('[data-testid="finding-line-l1"] input[type="file"]').attributes('disabled')).toBeDefined();
      // Closing is held back too, so the upload is not lost half way.
      expect(wrapper.get('[data-testid="warranty-close"]').attributes('disabled')).toBeDefined();
      finish({ url: 'https://cdn.test/a.jpg' });
      await flushPromises();
      expect(isDisabled(wrapper)).toBe(false);
      expect(wrapper.get('[data-testid="finding-line-l1"] input[type="file"]').attributes('disabled')).toBeUndefined();
      wrapper.unmount();
    });

    it('disables the general photo picker while it uploads', async () => {
      let finish: (value: { url: string }) => void = () => {};
      mediaMock.upload.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      await pickFile(wrapper, '[data-testid="warranty-photos"]');
      expect(wrapper.get('[data-testid="warranty-photos"] input[type="file"]').attributes('disabled')).toBeDefined();
      finish({ url: 'https://cdn.test/a.jpg' });
      await flushPromises();
      expect(wrapper.get('[data-testid="warranty-photos"] input[type="file"]').attributes('disabled')).toBeUndefined();
      wrapper.unmount();
    });

    it('asks inside the modal before closing with unsent input, from the button, the X and Esc', async () => {
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      for (const close of [
        () => wrapper.get('[data-testid="warranty-close"]').trigger('click'),
        () => wrapper.get('[data-testid="warranty-action-x"]').trigger('click'),
        () => wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' }),
      ]) {
        await close();
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(wrapper.get('[data-testid="warranty-discard-prompt"]').text()).toContain('Đóng mà chưa gửi?');
        await wrapper.get('[data-testid="warranty-keep-editing"]').trigger('click');
        expect(wrapper.find('[data-testid="warranty-discard-prompt"]').exists()).toBe(false);
        expect((wrapper.get('#finding-reason-l1').element as HTMLTextAreaElement).value).toBe(reason);
      }
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      await wrapper.get('[data-testid="warranty-discard"]').trigger('click');
      expect(wrapper.emitted('close')).toHaveLength(1);
      wrapper.unmount();

      // Nothing typed: it simply closes.
      const clean = mountModal('complete');
      await clean.get('[data-testid="warranty-close"]').trigger('click');
      expect(clean.emitted('close')).toHaveLength(1);
      clean.unmount();
    });

    it('goes back from the confirm step with its own button, and the second click of a double click there does nothing', async () => {
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await submit(wrapper);
      // Esc on the confirm step goes back to the form, it does not close.
      await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false);
      expect(wrapper.emitted('close')).toBeUndefined();
      const t0 = performance.now() + 100_000; // later than every clock reading so far
      nowSpy.mockReturnValue(t0);
      await submit(wrapper);
      // W5: "Sửa lại" sits where the send button was, "Xác nhận gửi" where "Đóng" was: going back never puts "Đóng"
      // under the pointer, and opening the step puts the safe choice there.
      const formSlots = ['Xác nhận gửi', 'Sửa lại'];
      expect([...wrapper.get('[data-testid="warranty-confirm-send"]').element.parentElement!.querySelectorAll('button')].map((b) => b.textContent!.trim())).toEqual(formSlots);
      // The second click of the double click that opened the step lands on "Sửa lại" and does nothing.
      await wrapper.get('[data-testid="warranty-confirm-back"]').trigger('click', { detail: 2 });
      nowSpy.mockReturnValue(t0 + 100);
      await wrapper.get('[data-testid="warranty-confirm-back"]').trigger('click');
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(true);
      nowSpy.mockReturnValue(t0 + 1000);
      await wrapper.get('[data-testid="warranty-confirm-back"]').trigger('click');
      expect(wrapper.find('[data-testid="warranty-confirm-back"]').exists()).toBe(false);
      const footer = wrapper.get('[data-testid="warranty-submit"]').element.parentElement!;
      expect([...footer.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['warranty-close', 'warranty-submit']);
      // The second click of a double click on "Sửa lại" lands on the send button, which ignores it (and "Đóng" too).
      nowSpy.mockReturnValue(t0 + 1150);
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      await submit(wrapper);
      expect(wrapper.emitted('close')).toBeUndefined();
      expect(wrapper.find('[data-testid="warranty-discard-prompt"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false);
      expect((wrapper.get('#finding-reason-l1').element as HTMLTextAreaElement).value).toBe(reason);
      // A deliberate click a moment later works, and still asks before losing the input.
      nowSpy.mockReturnValue(t0 + 2000);
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      expect(wrapper.emitted('close')).toBeUndefined();
      expect(wrapper.get('[data-testid="warranty-discard-prompt"]').findAll('button')[0].text()).toBe('Tiếp tục nhập');
      wrapper.unmount();
    });

    it('keeps the general description and the required photo for a not-covered conclusion', async () => {
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.findAll('input[type="radio"]')[1].setValue();
      expect(wrapper.find('[data-testid="finding-lines"]').exists()).toBe(false);
      expect(wrapper.find('#warranty-findings').exists()).toBe(true);
      expect(wrapper.get('[data-testid="warranty-photos"]').text()).toContain('bắt buộc');
      wrapper.unmount();
    });

    const capacitor = { id: 'part-1', name: 'Tụ khởi động', brandModel: 'Hitachi 35µF', quantity: 1, status: 'installed', serial: 'SN-1', noSerial: false };
    const valve = { id: 'part-2', name: 'Van cấp nước', brandModel: null, quantity: 1, status: 'installed', serial: null, noSerial: true };
    const withParts = (parts: NonNullable<StaffWarrantyClaim['originalPartRecords']>) => withLines(['l1'], { originalPartRecords: parts });
    // Nothing is ticked for the technician on a job with installed parts, as on the app.
    const tickLine = (wrapper: Wrapper, index = 0) => wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]')[index].setValue(true);
    const checkPart = async (wrapper: Wrapper, id: string, seal: 'intact' | 'broken' | 'missing', serial?: string) => {
      await wrapper.get(`[data-testid="part-${id}-seal-${seal}"]`).setValue();
      if (serial !== undefined) await wrapper.get(`#part-serial-${id}`).setValue(serial);
      await addPhoto(wrapper, `[data-testid="part-check-${id}"]`, `${id}.jpg`);
    };

    it('after the server refuses, the form\'s "Đóng" now under the pointer ignores a quick second click', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/seal.jpg' });
      apiClientMock.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { message: 'Yêu cầu bảo hành đã được xử lý.' } } });
      const wrapper = mountPropose(withParts([capacitor]));
      await tickLine(wrapper);
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await checkPart(wrapper, 'part-1', 'intact', 'SN-1');
      await submit(wrapper);
      const t0 = performance.now() + 100_000;
      nowSpy.mockReturnValue(t0);
      await confirmSend(wrapper);
      await flushPromises();
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false);
      expect(wrapper.text()).toContain('Yêu cầu bảo hành đã được xử lý.');
      nowSpy.mockReturnValue(t0 + 100);
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      expect(wrapper.find('[data-testid="warranty-discard-prompt"]').exists()).toBe(false);
      expect(wrapper.emitted('close')).toBeUndefined();
      nowSpy.mockReturnValue(t0 + 1000);
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      expect(wrapper.find('[data-testid="warranty-discard-prompt"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('lists the general finding and its photos on the confirm step of a not-covered conclusion', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/x.jpg' });
      const wrapper = mountPropose(withParts([capacitor]));
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      await wrapper.get('#warranty-findings').setValue('Tem bị bóc, có dấu tháo lắp ở mặt sau');
      await addPhoto(wrapper, '[data-testid="warranty-photos"]', 'reason.jpg');
      await checkPart(wrapper, 'part-1', 'broken', 'SN-1');
      await submit(wrapper);
      const finding = wrapper.get('[data-testid="confirm-line-findings"]');
      expect(finding.text()).toContain('Kết quả kiểm tra');
      expect(finding.text()).toContain('Tem bị bóc, có dấu tháo lắp ở mặt sau');
      expect(finding.text()).toContain('1 ảnh đính kèm');
      wrapper.unmount();
    });

    it('does not count shared photos hidden by the current choice as unsent input', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/x.jpg' });
      const wrapper = mountPropose(withLines(['l1']));
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      await addPhoto(wrapper, '[data-testid="warranty-photos"]', 'reason.jpg');
      await wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').setValue();
      expect(wrapper.find('[data-testid="warranty-photos"]').exists()).toBe(false);
      await wrapper.get('[data-testid="warranty-close"]').trigger('click');
      expect(wrapper.find('[data-testid="warranty-discard-prompt"]').exists()).toBe(false);
      expect(wrapper.emitted('close')).toHaveLength(1);
      wrapper.unmount();
    });

    it('lets a labour-only conclusion on a job with installed parts go from the web with the seal and serial of each part', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/seal-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/seal-2.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'in_progress' }) } });
      const wrapper = mountPropose(withParts([capacitor, valve]));
      expect(wrapper.find('[data-testid="warranty-part-pending"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="warranty-part-checks"]').text()).toContain('Serial gốc: SN-1');
      expect(wrapper.get('[data-testid="part-check-part-2"]').text()).toContain('Không có serial');
      // A part without a serial has nothing to type.
      expect(wrapper.find('#part-serial-part-2').exists()).toBe(false);
      await tickLine(wrapper);
      await wrapper.get('#finding-reason-l1').setValue(reason);

      // Nothing checked yet: each part says what it lacks and nothing can be sent.
      expect(isDisabled(wrapper)).toBe(true);
      const sealHint = wrapper.get('[data-testid="part-check-error-part-1"]');
      expect(sealHint.text()).toContain('tình trạng tem');
      expect(wrapper.get('[data-testid="part-check-error-part-2"]').text()).toContain('tình trạng tem');
      expect(hint(wrapper).text()).toContain('chụp ảnh tem cho từng linh kiện');
      // The seal choice, the serial and the photo picker of the part all point at its message.
      expect(wrapper.get('[data-testid="part-check-part-1"] fieldset').attributes('aria-describedby')).toBe(sealHint.attributes('id'));
      expect(wrapper.get('#part-serial-part-1').attributes('aria-describedby')).toBe(sealHint.attributes('id'));
      expect(wrapper.get('[data-testid="part-check-part-1"] input[type="file"]').attributes('aria-describedby')).toBe(sealHint.attributes('id'));
      await submit(wrapper);
      expect(apiClientMock.post).not.toHaveBeenCalled();

      // A seal without its photo is still refused.
      await wrapper.get('[data-testid="part-part-1-seal-intact"]').setValue();
      expect(wrapper.get('[data-testid="part-check-error-part-1"]').text()).toContain('1 ảnh tem');

      await wrapper.get('#part-serial-part-1').setValue(' sn-1 ');
      await addPhoto(wrapper, '[data-testid="part-check-part-1"]', 'part-1.jpg');
      await checkPart(wrapper, 'part-2', 'intact');
      expect(wrapper.find('[data-testid="warranty-part-mismatch"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="part-check-error-part-1"]').exists()).toBe(false);
      await submit(wrapper);
      expect(wrapper.get('[data-testid="confirm-result"]').text()).toContain('Được bảo hành: lỗi do công sửa chữa');
      expect(wrapper.get('[data-testid="confirm-line-part:part-1"]').text()).toContain('Tem: Còn nguyên · Serial đang thấy: sn-1');
      expect(wrapper.get('[data-testid="confirm-line-part:part-1"]').text()).not.toContain('Không khớp');
      expect(wrapper.get('[data-testid="confirm-line-part:part-2"]').text()).toContain('Không có serial');
      expect(apiClientMock.post).not.toHaveBeenCalled();
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', {
        result: 'covered_workmanship',
        coveredCoverageIds: ['l1'],
        lineFindings: [{ kind: 'labor', id: 'l1', reason, evidenceRefs: [] }],
        partChecks: [
          { declarationId: 'part-1', sealStatus: 'intact', observedSerial: 'sn-1', photoRef: 'https://cdn.test/seal-1.jpg' },
          { declarationId: 'part-2', sealStatus: 'intact', photoRef: 'https://cdn.test/seal-2.jpg' },
        ],
      });
      expect(wrapper.emitted('done')).toHaveLength(1);
      wrapper.unmount();
    });

    it('names a faulty part on its own: reason and photo required, sent as a part fault without labour lines', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/seal-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/fault.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'in_progress' }) } });
      const wrapper = mountPropose(withParts([capacitor]));
      await checkPart(wrapper, 'part-1', 'intact', 'SN-1');
      expect(hint(wrapper).text()).toContain('hạng mục công hoặc linh kiện bị lỗi');
      expect(wrapper.find('[data-testid="warranty-part-cost"]').exists()).toBe(false);
      await wrapper.get('[data-testid="faulty-part-part-1"]').setValue(true);
      expect(wrapper.get('[data-testid="warranty-part-cost"]').text()).toContain('do bạn chịu, không tính tiền khách');
      const row = '[data-testid="finding-line-faulty:part-1"]';
      await wrapper.get(`${row} textarea`).setValue('Tụ bị phồng, mất điện dung');
      expect(isDisabled(wrapper)).toBe(true);
      expect(wrapper.get('[data-testid="finding-error-faulty:part-1"]').text()).toContain('1 đến 3 ảnh');
      await addPhoto(wrapper, row, 'fault.jpg');
      await submit(wrapper);
      expect(wrapper.get('[data-testid="confirm-result"]').text()).toContain('lỗi do linh kiện');
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', {
        result: 'covered_part',
        faultyPartIds: ['part-1'],
        lineFindings: [{ kind: 'part', id: 'part-1', reason: 'Tụ bị phồng, mất điện dung', evidenceRefs: ['https://cdn.test/fault.jpg'] }],
        partChecks: [{ declarationId: 'part-1', sealStatus: 'intact', observedSerial: 'SN-1', photoRef: 'https://cdn.test/seal-1.jpg' }],
      });
      wrapper.unmount();
    });

    it('sends labour and part together as a workmanship fault, and shows the refused part on its own row', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/seal-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/fault.jpg' });
      apiClientMock.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { message: 'Ảnh của linh kiện thứ 2 chưa hợp lệ, hãy tải ảnh lên trước khi gửi.' } } });
      const wrapper = mountPropose(withLines(['l1'], { originalPartRecords: [capacitor], handoverCount: 1 }));
      await checkPart(wrapper, 'part-1', 'intact', 'SN-1');
      await tickLine(wrapper);
      await wrapper.get('[data-testid="faulty-part-part-1"]').setValue(true);
      expect(wrapper.get('[data-testid="warranty-part-cost"]').text()).toContain('theo giá thật có hóa đơn');
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await wrapper.get('[data-testid="finding-line-faulty:part-1"] textarea').setValue('Tụ bị phồng, mất điện dung');
      await addPhoto(wrapper, '[data-testid="finding-line-faulty:part-1"]', 'fault.jpg');
      await sendWithConfirm(wrapper);
      const body = apiClientMock.post.mock.calls[0][1];
      expect(body).toMatchObject({ result: 'covered_workmanship', coveredCoverageIds: ['l1'], faultyPartIds: ['part-1'] });
      expect(body.lineFindings.map((row: { kind: string; id: string }) => `${row.kind}:${row.id}`)).toEqual(['labor:l1', 'part:part-1']);
      expect(wrapper.get('[data-testid="finding-error-faulty:part-1"]').attributes('role')).toBe('alert');
      expect(wrapper.find('[data-testid="finding-error-l1"]').exists()).toBe(false);
      // "Not covered" carries no faulty part.
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      expect(wrapper.find('[data-testid="finding-line-faulty:part-1"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('suggests "not covered, repaired by someone else" when a seal is torn, and sends the checks with that conclusion', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/seal-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/reason.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withParts([capacitor]));
      await checkPart(wrapper, 'part-1', 'broken', 'SN-1');
      expect(wrapper.get('[data-testid="warranty-part-mismatch"]').text()).toContain('Người khác đã sửa hoặc vệ sinh sau đó');
      // The suggestion is the technician's to take: the conclusion does not change by itself.
      expect((wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').element as HTMLInputElement).checked).toBe(true);
      await wrapper.get('[data-testid="warranty-part-apply-suggestion"]').trigger('click');
      expect((wrapper.get('input[name="warranty-result"][value="not_covered"]').element as HTMLInputElement).checked).toBe(true);
      expect((wrapper.get('#warranty-not-covered').element as HTMLSelectElement).value).toBe('third_party_repair');
      expect(wrapper.find('[data-testid="warranty-part-apply-suggestion"]').exists()).toBe(false);
      await wrapper.get('#warranty-findings').setValue('Tem bảo hành đã bị bóc, có dấu tháo lắp');
      await addPhoto(wrapper, '[data-testid="warranty-photos"]', 'reason.jpg');
      await submit(wrapper);
      expect(wrapper.get('[data-testid="confirm-result"]').text()).toContain('Không bảo hành · Người khác đã sửa hoặc vệ sinh sau đó');
      expect(wrapper.get('[data-testid="confirm-line-part:part-1"]').text()).toContain('Tem: Bị rách, bóc');
      expect(wrapper.get('[data-testid="confirm-line-part:part-1"]').text()).toContain('Không khớp với lúc lắp');
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', {
        result: 'not_covered',
        notCoveredReasonCode: 'third_party_repair',
        findings: 'Tem bảo hành đã bị bóc, có dấu tháo lắp',
        partChecks: [{ declarationId: 'part-1', sealStatus: 'broken', observedSerial: 'SN-1', photoRef: 'https://cdn.test/seal-1.jpg' }],
        evidenceRefs: ['https://cdn.test/reason.jpg'],
      });
      wrapper.unmount();
    });

    it('marks the part field still missing once the technician has started that part, not before', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/seal.jpg' });
      const wrapper = mountPropose(withParts([capacitor, valve]));
      const sealRadio = (id: string) => wrapper.get(`[data-testid="part-${id}-seal-intact"]`);
      const picker = (id: string) => wrapper.get(`[data-testid="part-check-${id}"] input[type="file"]`);
      // Untouched: only the hint, nothing marked invalid.
      expect(sealRadio('part-1').attributes('aria-invalid')).toBe('false');
      expect(picker('part-1').attributes('aria-invalid')).not.toBe('true');
      // A photo but no seal: the seal choice is marked and points at the row's message.
      await addPhoto(wrapper, '[data-testid="part-check-part-1"]', 'part-1.jpg');
      const message = wrapper.get('[data-testid="part-check-error-part-1"]');
      expect(message.text()).toContain('tình trạng tem');
      expect(sealRadio('part-1').attributes('aria-invalid')).toBe('true');
      expect(wrapper.get('[data-testid="part-check-part-1"] fieldset').attributes('aria-describedby')).toBe(message.attributes('id'));
      // A seal but no photo: the photo picker is marked instead.
      await wrapper.get('[data-testid="part-part-2-seal-intact"]').setValue();
      expect(wrapper.get('[data-testid="part-check-error-part-2"]').text()).toContain('1 ảnh tem');
      expect(picker('part-2').attributes('aria-invalid')).toBe('true');
      expect(sealRadio('part-2').attributes('aria-invalid')).toBe('false');
      // Both done: nothing marked.
      await wrapper.get('[data-testid="part-part-1-seal-intact"]').setValue();
      expect(sealRadio('part-1').attributes('aria-invalid')).toBe('false');
      expect(wrapper.find('[data-testid="part-check-error-part-1"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('W1: a not-covered conclusion on a job with installed parts still asks to confirm, and a double click never sends', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/seal-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/reason.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'inspected' }) } });
      const wrapper = mountPropose(withParts([capacitor]));
      await checkPart(wrapper, 'part-1', 'intact', 'SN-1');
      await wrapper.get('input[name="warranty-result"][value="not_covered"]').setValue();
      await wrapper.get('#warranty-findings').setValue('Khách tự tháo lắp, lỗi không do công sửa');
      await addPhoto(wrapper, '[data-testid="warranty-photos"]', 'reason.jpg');
      nowSpy.mockReturnValue(8000);
      await submit(wrapper);
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(true);
      await confirmSend(wrapper, { detail: 2 });
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).not.toHaveBeenCalled();
      nowSpy.mockReturnValue(9000);
      await confirmSend(wrapper, { detail: 1 });
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/propose', expect.objectContaining({ result: 'not_covered' }));
      wrapper.unmount();
    });

    it('W6: taking the mismatch suggestion and switching back keeps the labour lines the technician unticked', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/seal.jpg' });
      const wrapper = mountPropose(withLines(['l1', 'l2'], { originalPartRecords: [capacitor] }));
      await tickLine(wrapper);
      await checkPart(wrapper, 'part-1', 'broken', 'SN-1');
      await wrapper.get('[data-testid="warranty-part-apply-suggestion"]').trigger('click');
      expect((wrapper.get('input[name="warranty-result"][value="not_covered"]').element as HTMLInputElement).checked).toBe(true);
      await wrapper.get('input[name="warranty-result"][value="covered_workmanship"]').setValue();
      const ticked = wrapper.findAll('[data-testid="covered-lines"] input[type="checkbox"]').map((box) => (box.element as HTMLInputElement).checked);
      expect(ticked).toEqual([true, false, false]); // two labour lines, then the part
      expect(wrapper.find('[data-testid="finding-line-l2"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('W7: names the part on each of its controls', () => {
      const wrapper = mountPropose(withParts([capacitor]));
      const row = wrapper.get('[data-testid="part-check-part-1"]');
      for (const option of ['intact', 'broken', 'missing']) {
        expect(wrapper.get(`[data-testid="part-part-1-seal-${option}"]`).element.closest('label')!.textContent).toContain('Tụ khởi động');
      }
      expect(row.get('fieldset legend').text()).toContain('Tụ khởi động');
      expect(row.get('label[for="part-serial-part-1"]').text()).toContain('Tụ khởi động');
      expect(row.get('input[type="file"]').attributes('aria-label')).toContain('Tụ khởi động');
      wrapper.unmount();
    });

    it('flags a serial that differs from the one recorded at installation, whatever its case', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/seal.jpg' });
      const wrapper = mountPropose(withParts([capacitor]));
      await checkPart(wrapper, 'part-1', 'intact', 'sn-1');
      expect(wrapper.find('[data-testid="warranty-part-mismatch"]').exists()).toBe(false);
      await wrapper.get('#part-serial-part-1').setValue('SN-9');
      expect(wrapper.find('[data-testid="warranty-part-mismatch"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('keeps what was entered for a part after the server refuses the conclusion', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/seal.jpg' });
      apiClientMock.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { message: 'Cần kiểm tra tem và serial của tất cả linh kiện đã lắp trong đơn gốc.' } } });
      const wrapper = mountPropose(withParts([capacitor]));
      await tickLine(wrapper);
      await wrapper.get('#finding-reason-l1').setValue(reason);
      await checkPart(wrapper, 'part-1', 'missing', 'SN-1');
      await sendWithConfirm(wrapper);
      expect(wrapper.find('[data-testid="warranty-confirm"]').exists()).toBe(false);
      expect((wrapper.get('[data-testid="part-part-1-seal-missing"]').element as HTMLInputElement).checked).toBe(true);
      expect((wrapper.get('#part-serial-part-1').element as HTMLInputElement).value).toBe('SN-1');
      expect(wrapper.get('[data-testid="part-check-part-1"]').findAll('img')).toHaveLength(1);
      wrapper.unmount();
    });

    it('asks for no part check for a replaced part or a job without parts', () => {
      const replaced = mountPropose(withLines(['l1'], { originalPartRecords: [{ id: 'part-1', name: 'Tụ cũ', brandModel: null, quantity: 1, status: 'replaced', serial: null, noSerial: true }] }));
      expect(replaced.find('[data-testid="warranty-part-checks"]').exists()).toBe(false);
      expect(replaced.find('[data-testid="warranty-part-pending"]').exists()).toBe(false);
      replaced.unmount();
      const none = mountPropose(withLines(['l1']));
      expect(none.find('[data-testid="warranty-part-checks"]').exists()).toBe(false);
      expect(none.find('[data-testid="warranty-part-pending"]').exists()).toBe(false);
      none.unmount();
    });

    const findingsOf = (ids: string[]) => ids.map((id) => ({ kind: 'labor' as const, id, reason, evidenceRefs: [] }));
    const mountComplete = (c: StaffWarrantyClaim) => mountModal('complete', c);
    const inProgress = (ids: string[], extra: Record<string, unknown> = {}, claimExtra: Partial<StaffWarrantyClaim> = {}) => withLines(ids, { status: 'in_progress', visit: visit({ status: 'inspected', lineFindings: findingsOf(ids), ...extra }) as StaffWarrantyClaim['visit'], ...claimExtra });

    it('completes line by line: what was redone and 1 to 3 photos for every faulty labour line, plus optional shared after photos', async () => {
      mediaMock.upload.mockResolvedValueOnce({ url: 'https://cdn.test/after-1.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/after-2.jpg' }).mockResolvedValueOnce({ url: 'https://cdn.test/overall.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'awaiting_customer' }) } });
      const wrapper = mountComplete(inProgress(['l1', 'l2']));
      expect(wrapper.find('#warranty-complete-notes').exists()).toBe(false);
      expect(wrapper.get('label[for="completion-notes-l1"]').text()).toContain('Việc l1');
      // The shared after photos stay, optional, as on the app: the customer's warranty card shows them.
      expect(wrapper.get('[data-testid="warranty-photos"]').text()).toContain('Ảnh chung sau khi sửa (không bắt buộc');
      await wrapper.get('#completion-notes-l1').setValue('Siết lại mối nối');
      await wrapper.get('#completion-notes-l2').setValue('Hàn lại ống dẫn');
      expect(isDisabled(wrapper)).toBe(true); // no photo yet
      expect(wrapper.get('[data-testid="completion-error-l1"]').text()).toContain('1 đến 3 ảnh');
      // W7: a started line without its required photo marks the picker, not before it is started.
      expect(wrapper.get('[data-testid="completion-line-l1"] input[type="file"]').attributes('aria-invalid')).toBe('true');
      await addPhoto(wrapper, '[data-testid="completion-line-l1"]');
      await addPhoto(wrapper, '[data-testid="completion-line-l2"]');
      expect(isDisabled(wrapper)).toBe(false);
      await addPhoto(wrapper, '[data-testid="warranty-photos"]', 'overall.jpg');
      await submit(wrapper);
      expect(wrapper.get('[data-testid="warranty-confirm"]').text()).toContain('Hàn lại ống dẫn');
      expect(wrapper.get('[data-testid="confirm-line-shared-after"]').text()).toContain('1 ảnh đính kèm');
      await confirmSend(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/complete', {
        lineCompletions: [
          { id: 'l1', notes: 'Siết lại mối nối', evidenceRefs: ['https://cdn.test/after-1.jpg'] },
          { id: 'l2', notes: 'Hàn lại ống dẫn', evidenceRefs: ['https://cdn.test/after-2.jpg'] },
        ],
        evidenceRefs: ['https://cdn.test/overall.jpg'],
      });
      wrapper.unmount();
    });

    it('sends no shared after photo field when none was added, and offers none on a visit with field proof', async () => {
      mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/after.jpg' });
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'awaiting_customer' }) } });
      const wrapper = mountComplete(inProgress(['l1']));
      await wrapper.get('#completion-notes-l1').setValue('Siết lại mối nối');
      await addPhoto(wrapper, '[data-testid="completion-line-l1"]');
      await sendWithConfirm(wrapper);
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/complete', {
        lineCompletions: [{ id: 'l1', notes: 'Siết lại mối nối', evidenceRefs: ['https://cdn.test/after.jpg'] }],
      });
      wrapper.unmount();
      const proof = mountComplete(inProgress(['l1'], { proof: { proofRequired: true, beforeCount: 1, afterCount: 1 } }));
      expect(proof.find('[data-testid="warranty-photos"]').exists()).toBe(false);
      proof.unmount();
    });

    it('does not relax completion: a note shorter than 5 characters keeps it disabled', async () => {
      const wrapper = mountComplete(inProgress(['l1']));
      await wrapper.get('#completion-notes-l1').setValue('ok');
      expect(isDisabled(wrapper)).toBe(true);
      expect(wrapper.get('[data-testid="completion-error-l1"]').text()).toContain('ít nhất 5 ký tự');
      expect(wrapper.get('#completion-notes-l1').attributes('aria-invalid')).toBe('true');
      wrapper.unmount();
    });

    it('asks for the new part first only while a faulty part is still the installed one', async () => {
      const oldPart = { id: 'part-1', name: 'Tụ khởi động', brandModel: null, quantity: 1, status: 'installed', serial: null, noSerial: true };
      const pending = mountComplete(inProgress(['l1'], { faultyPartIds: ['part-1'] }, { originalPartRecords: [oldPart] }));
      const notice = pending.get('[data-testid="warranty-part-pending"]').text();
      expect(notice).toContain('Hãy ghi linh kiện mới thay cho: Tụ khởi động');
      expect(notice).not.toContain('trên app');
      expect(pending.find('[data-testid="warranty-replace-part-1"]').exists()).toBe(true);
      // The completion form waits: no notes, no uploader, no send button yet.
      expect(pending.find('[data-testid="completion-lines"]').exists()).toBe(false);
      expect(pending.find('[data-testid="warranty-photos"]').exists()).toBe(false);
      expect(pending.find('[data-testid="warranty-submit"]').exists()).toBe(false);
      await pending.get('[data-testid="warranty-close"]').trigger('click');
      expect(pending.emitted('close')).toHaveLength(1);
      pending.unmount();

      // W2: replaced already (here or on the app). The server lists only installed parts in originalPartRecords, so the faulty part
      // is no longer there, and lists it in replacedPartRecords: completion passes (every faulty part is replaced).
      for (const extra of [
        { originalPartRecords: [], replacedPartRecords: [{ ...oldPart, status: 'replaced' }] },
        { originalPartRecords: [] }, // an older server without the replaced list: no longer installed means swapped
      ] as Partial<StaffWarrantyClaim>[]) {
        const replaced = mountComplete(inProgress(['l1'], { faultyPartIds: ['part-1'] }, extra));
        expect(replaced.find('[data-testid="warranty-part-pending"]').exists()).toBe(false);
        expect(replaced.find('#completion-notes-l1').exists()).toBe(true);
        expect(replaced.find('[data-testid="warranty-submit"]').exists()).toBe(true);
        replaced.unmount();
      }

      // Two faulty parts, one replaced and one still installed: still waiting, naming only the one left.
      const newPart = { id: 'part-2', name: 'Van xả', brandModel: null, quantity: 1, status: 'installed', serial: null, noSerial: true };
      const half = mountComplete(inProgress(['l1'], { faultyPartIds: ['part-1', 'part-2'] }, { originalPartRecords: [newPart], replacedPartRecords: [{ ...oldPart, status: 'replaced' }] }));
      expect(half.get('[data-testid="warranty-part-pending"]').text()).toContain('Van xả');
      expect(half.get('[data-testid="warranty-part-pending"]').text()).not.toContain('Tụ khởi động');
      half.unmount();
    });

    it('still completes with one general note for an older claim that named no line', async () => {
      apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'awaiting_customer' }) } });
      const wrapper = mountComplete(claim({ status: 'in_progress', visit: visit({ status: 'inspected' }) as StaffWarrantyClaim['visit'] }));
      await wrapper.get('#warranty-complete-notes').setValue('Đã thay mới vòi sen');
      await submit(wrapper);
      await flushPromises();
      expect(apiClientMock.post).toHaveBeenLastCalledWith('/warranty-claims/claim-1/complete', { notes: 'Đã thay mới vòi sen' });
      wrapper.unmount();
    });
  });

  it('requires a description of the work when completing', async () => {
    const wrapper = mountModal('complete');
    expect(isDisabled(wrapper)).toBe(true);
    expect(hint(wrapper).text()).toContain('mô tả việc đã làm');
    await submit(wrapper);
    expect(apiClientMock.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows the Backend rejection and stays open', async () => {
    apiClientMock.post.mockRejectedValueOnce({ response: { data: { message: 'Yêu cầu bảo hành đã được xử lý.' } } });
    const wrapper = mountModal('accept');
    await pickSession(wrapper);
    await submit(wrapper);
    await flushPromises();
    expect(wrapper.text()).toContain('đã được xử lý');
    expect(wrapper.emitted('done')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('TechnicianWarrantyPage', () => {
  beforeEach(() => vi.clearAllMocks());

  const mountPage = async (claims: StaffWarrantyClaim[]) => {
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claims } });
    const wrapper = mount(TechnicianWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    return wrapper;
  };

  it('groups claims and offers the next step for each status', async () => {
    const wrapper = await mountPage([
      claim({ id: 'a', status: 'submitted' }),
      claim({ id: 'b', status: 'accepted', visit: visit() }),
      claim({ id: 'c', status: 'accepted', visit: visit({ status: 'checked_in' }) }),
      claim({ id: 'd', status: 'in_progress' }),
      claim({ id: 'e', status: 'inspected', visit: visit({ status: 'inspected', proposedResult: 'not_covered', notCoveredReasonCode: 'customer_misuse', findings: 'Khách tự tháo van' }) }),
      claim({ id: 'f', status: 'rejected', resolutionNotes: 'Đã giải thích cho khách.' }),
    ]);

    const text = wrapper.text();
    const tab = (key: string) => wrapper.get(`[data-testid="warranty-tab-${key}"]`).text();
    // No counts: the list is paged by the server, so a count would only cover this page.
    expect(tab('todo')).toBe('Cần xử lý');
    expect(tab('waiting')).toBe('Đang chờ phản hồi');
    expect(tab('closed')).toBe('Đã đóng');
    expect(text).not.toContain('Không nhận được');
    for (const label of ['Nhận yêu cầu', 'Đã đến nơi', 'Gửi kết luận kiểm tra', 'Báo đã bảo hành xong']) {
      expect(text).toContain(label);
    }
    // The list stays short: the long parts only show in the detail panel.
    expect(wrapper.find('button[aria-label^="Xem chi tiết"]').exists()).toBe(true);
    expect(text).not.toContain('Kết luận bạn đã đề xuất');
    expect(text).not.toContain('Đã giải thích cho khách.');
    expect(wrapper.find('[data-testid="warranty-claim-detail"]').exists()).toBe(false);
  });

  it('filters the list by group with the pills, like the jobs page', async () => {
    const wrapper = await mountPage([
      claim({ id: 'a', status: 'submitted' }),
      claim({ id: 'e', status: 'inspected', visit: visit({ status: 'inspected', proposedResult: 'covered_part', findings: 'Nứt mối ghép' }) }),
      claim({ id: 'f', status: 'rejected' }),
    ]);
    const shown = () => wrapper.findAll('li[data-testid^="warranty-claim-"]').map((li) => li.attributes('data-testid'));
    expect(shown()).toEqual(['warranty-claim-a', 'warranty-claim-e', 'warranty-claim-f']);

    await wrapper.get('[data-testid="warranty-tab-waiting"]').trigger('click');
    expect(shown()).toEqual(['warranty-claim-e']);
    expect(wrapper.get('[data-testid="warranty-tab-waiting"]').attributes('aria-selected')).toBe('true');

    await wrapper.get('[data-testid="warranty-tab-closed"]').trigger('click');
    expect(shown()).toEqual(['warranty-claim-f']);
  });

  it('opens the claim page when the row or the arrow is clicked, not the buttons on it', async () => {
    routerMock.push.mockClear();
    const wrapper = await mountPage([claim({ id: 'a', status: 'submitted' })]);

    await wrapper.get('[data-testid="warranty-claim-a"]').trigger('click');
    expect(routerMock.push).toHaveBeenLastCalledWith({ name: 'tech-warranty-detail', params: { id: 'a' } });

    routerMock.push.mockClear();
    await wrapper.get('button[aria-label^="Xem chi tiết"]').trigger('click');
    expect(routerMock.push).toHaveBeenCalledTimes(1);

    routerMock.push.mockClear();
    await wrapper.findAll('button').find((b) => b.text() === 'Nhận yêu cầu')!.trigger('click');
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('names each state from the technician side, not the customer side', async () => {
    const wrapper = await mountPage([
      claim({ id: 'a', status: 'submitted' }),
      claim({ id: 'b', status: 'accepted', visit: visit() }),
      claim({ id: 'e', status: 'inspected', visit: visit({ status: 'inspected', proposedResult: 'covered_part', findings: 'Nứt mối ghép' }) }),
      claim({ id: 'w', status: 'awaiting_customer' }),
      claim({ id: 'g', status: 'awaiting_customer', customerResponse: 'agreed' }),
    ]);
    const label = (id: string) => wrapper.get(`[data-testid="warranty-claim-${id}"]`).text();
    expect(label('a')).toContain('Chờ bạn nhận');
    expect(label('a')).not.toContain('Đã gửi yêu cầu');
    expect(label('b')).toContain('Bạn đã nhận');
    expect(label('e')).toContain('Chờ quản lý dịch vụ duyệt');
    expect(label('b')).toContain('Đến kiểm tra đúng lịch');
    expect(label('w')).toContain('Chờ khách phản hồi');
    expect(label('g')).toContain('Đã đồng ý, chờ quản lý dịch vụ đóng');
  });

  it('keeps the row short like the jobs page: customer with phone, address, contact buttons; no photos or conclusion', async () => {
    const wrapper = await mountPage([
      claim({ id: 'e', status: 'inspected', evidenceRefs: ['https://cdn.test/a.jpg'], visit: visit({ status: 'inspected', proposedResult: 'not_covered', notCoveredReasonCode: 'customer_misuse', findings: 'Khách tự tháo van' }) }),
    ]);
    const row = wrapper.get('[data-testid="warranty-claim-e"]');
    expect(row.text()).toContain('Khách A');
    expect(row.text()).toContain('0911222333');
    expect(row.text()).toContain('Lê Lợi, Quận 1');
    expect(row.text()).not.toContain('Chỉ đường');
    expect(row.text()).toContain('Nhắn tin');
    expect(row.get('a[href="tel:0911222333"]').text()).toContain('Gọi điện');
    expect(row.find('img').exists()).toBe(false);
    expect(row.text()).not.toContain('Kết luận bạn đã đề xuất');
    expect(row.text()).not.toContain('Khách tự tháo van');
  });

  it('lets the technician call or message the customer only after taking the claim', async () => {
    const wrapper = await mountPage([
      claim({ id: 'new', status: 'submitted' }),
      claim({ id: 'mine', status: 'accepted', visit: visit() }),
      claim({ id: 'closed', status: 'rejected' }),
    ]);
    const reach = (id: string) => {
      const row = wrapper.get(`[data-testid="warranty-claim-${id}"]`);
      return { call: row.find('a[href^="tel:"]').exists(), message: row.findAll('button').some((b) => b.text() === 'Nhắn tin') };
    };
    expect(reach('new')).toEqual({ call: false, message: false });
    expect(reach('mine')).toEqual({ call: true, message: true });
    expect(reach('closed')).toEqual({ call: true, message: true });
  });

  it('offers no call or message on a claim the server sends without a phone number (P1-03, 30/12/2026)', async () => {
    const wrapper = await mountPage([claim({ id: 'closed', status: 'resolved', order: { ...claim().order, customerPhone: null } })]);
    const row = wrapper.get('[data-testid="warranty-claim-closed"]');
    expect(row.text()).toContain('Khách A');
    expect(row.find('a[href^="tel:"]').exists()).toBe(false);
    expect(row.text()).not.toContain('Nhắn tin');
    expect(row.text()).not.toContain('null');
  });

  it('reads the booking from the order when the server does not send it with the claim', async () => {
    ordersMock.getOrder.mockResolvedValueOnce({ id: 'order-1', bookingId: 'booking-from-order' });
    chatMock.openConversationForBooking.mockClear();
    const wrapper = await mountPage([claim({ id: 'a', status: 'accepted', visit: visit(), order: { ...claim().order, bookingId: undefined } })]);

    await wrapper.findAll('button').find((b) => b.text() === 'Nhắn tin')!.trigger('click');
    await flushPromises();

    expect(ordersMock.getOrder).toHaveBeenCalledWith('order-1');
    expect(chatMock.openConversationForBooking).toHaveBeenCalledWith('booking-from-order');
  });

  it('opens the conversation of the booking from the message button', async () => {
    const wrapper = await mountPage([claim({ id: 'a', status: 'accepted', visit: visit(), order: { ...claim().order, bookingId: 'booking-9' } })]);
    await wrapper.findAll('button').find((b) => b.text() === 'Nhắn tin')!.trigger('click');
    await flushPromises();
    expect(chatMock.openConversationForBooking).toHaveBeenCalledWith('booking-9');
    expect(chatMock.toggleWidget).toHaveBeenCalledWith(true);
  });

  it('shows an empty state and a load error', async () => {
    const empty = await mountPage([]);
    expect(empty.text()).toContain('Chưa có yêu cầu bảo hành');

    apiClientMock.get.mockRejectedValueOnce({ response: { data: { message: 'Không có quyền.' } } });
    // A new session: the cached empty list must not answer for it.
    installQueryClient(createTestQueryClient());
    const failed = mount(TechnicianWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(failed.text()).toContain('Không có quyền.');
  });

  it('checks in and offers no way to hand the claim back', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() },
    });
    const wrapper = await mountPage([
      claim({ id: 'b', status: 'accepted', visit: visit() }),
      claim({ id: 'a', status: 'submitted' }),
    ]);

    apiClientMock.post.mockResolvedValueOnce({
      data: { data: claim({ id: 'b', status: 'accepted', visit: visit({ status: 'checked_in', checkedInAt: '2026-09-30T02:00:00.000Z' }) }) },
    });
    await wrapper.findAll('button').find((b) => b.text() === 'Đã đến nơi')!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/b/check-in', {});
    expect(wrapper.text()).toContain('Gửi kết luận kiểm tra');

    expect(wrapper.findAll('button').some((b) => b.text() === 'Không nhận được')).toBe(false);
  });
  it('asks the server for 20 claims a page and moves to the next page', async () => {
    const first = Array.from({ length: 20 }, (_, i) => claim({ id: `p1-${i}`, status: 'submitted' }));
    apiClientMock.get.mockResolvedValueOnce({ data: { data: first, meta: { page: 1, pageSize: 20, total: 23 } } });
    const wrapper = mount(TechnicianWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/warranty-claims/mine', { params: { page: 1, pageSize: 20 } });
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('1–20 / 23');

    apiClientMock.get.mockResolvedValueOnce({
      data: { data: [claim({ id: 'p2-0', status: 'resolved' })], meta: { page: 2, pageSize: 20, total: 23 } },
    });
    await wrapper.get('[data-testid="pagination-next"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/warranty-claims/mine', { params: { page: 2, pageSize: 20 } });
    expect(wrapper.find('[data-testid="warranty-claim-p1-0"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="pagination-summary"]').text()).toBe('21–23 / 23');
  });
});

describe('technician view of complaints', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers technician case types and technician wording', () => {
    expect(allowedComplaintTypes('COMPLETED', null, new Date(), 'technician')).toEqual(['cash_mismatch', 'conduct', 'other']);
    expect(allowedComplaintTypes('EN_ROUTE', null, new Date(), 'technician')).not.toContain('quality');
    expect(complaintTypeLabel('conduct', 'technician')).toBe('Thái độ hoặc hành vi của khách hàng');
    expect(complaintTypeLabel('conduct', 'customer')).toBe('Thái độ hoặc hành vi của kỹ thuật viên');
  });

  it('renders the technician wording in the panel', async () => {
    apiClientMock.get.mockResolvedValueOnce({
      data: { success: true, statusCode: 200, message: 'OK', data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } },
    });
    const wrapper = mount(OrderComplaintPanel, {
      props: { orderId: 'order-1', orderStatus: 'UNDER_REPAIR', role: 'technician' },
    });
    await flushPromises();
    expect(wrapper.text()).toContain('Hỗ trợ đơn này');
    expect(wrapper.text()).toContain('Bạn chưa báo cáo vấn đề nào');
    expect(wrapper.text()).not.toContain('Khiếu nại');
  });
});
