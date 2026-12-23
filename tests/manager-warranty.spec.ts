import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import { warrantyManagerApi, type StaffWarrantyClaim } from '../src/api/warranty-claims.api';
import WarrantyDecisionModal from '../src/components/console/WarrantyDecisionModal.vue';
import ConsoleWarrantyPage from '../src/pages/console/ConsoleWarrantyPage.vue';
import { isResponseOverdue, resolutionCodeLabels, RESOLUTION_CODES } from '../src/pages/console/support-cases.utils';
import { useAuthStore } from '../src/stores/auth.store';

const claim = (overrides: Partial<StaffWarrantyClaim> = {}): StaffWarrantyClaim => ({
  id: 'claim-1',
  serviceOrderId: 'order-1',
  warrantyCoverageId: 'cov-1',
  status: 'inspected',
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
    serviceName: 'Sửa đường nước',
    addressSummary: '12 Lê Lợi',
    customerName: 'Khách A',
    customerPhone: '0911',
  },
  coverage: { id: 'cov-1', itemDescription: 'Vòi sen', expiresAt: '2026-10-30T00:00:00.000Z' },
  visit: {
    id: 'visit-1',
    status: 'inspected',
    scheduledAt: null,
    checkedInAt: '2026-09-30T02:00:00.000Z',
    proposedResult: 'covered_part',
    notCoveredReasonCode: null,
    findings: 'Linh kiện bị nứt ở mối ghép',
    evidenceRefs: null,
    reServiceNotes: null,
    reServiceEvidenceRefs: null,
    completedAt: null,
  },
  ...overrides,
});

const listResponse = (claims: StaffWarrantyClaim[]) => ({
  data: { data: claims, meta: { page: 1, limit: 10, total: claims.length, totalPages: 1 } },
});
const routerStub = { 'router-link': { template: '<a><slot /></a>' } };

describe('warrantyManagerApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('drops empty filters, keeps real ones and reads the paginated envelope', async () => {
    apiClientMock.get.mockResolvedValueOnce(listResponse([claim()]));
    const result = await warrantyManagerApi.listQueue({ page: 1, limit: 10, status: undefined, technicianId: 'tech-1' });
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-manager/warranty-claims', {
      params: { page: 1, limit: 10, technicianId: 'tech-1' },
    });
    expect(result.meta.total).toBe(1);
  });

  it('posts each decision to its own route', async () => {
    apiClientMock.post.mockResolvedValue({ data: { data: claim() } });
    await warrantyManagerApi.approve('claim-1', { customerNote: 'Đã kiểm tra kỹ' });
    await warrantyManagerApi.reject('claim-1', { reasonCode: 'expired', customerNote: 'Đã hết hạn bảo hành.' });
    await warrantyManagerApi.close('claim-1', { outcome: 'resolved' });
    await warrantyManagerApi.reviewDecline('claim-1', { valid: false, note: 'Lịch của thợ còn trống.' });
    expect(apiClientMock.post.mock.calls.map((call) => call[0])).toEqual([
      '/service-manager/warranty-claims/claim-1/approve',
      '/service-manager/warranty-claims/claim-1/reject',
      '/service-manager/warranty-claims/claim-1/close',
      '/service-manager/warranty-claims/claim-1/review-decline',
    ]);
  });

  it('asks only for the claims waiting for a decline review when told to', async () => {
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    await warrantyManagerApi.listQueue({ page: 1, limit: 10, declineReview: 'pending' });
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-manager/warranty-claims', {
      params: { page: 1, limit: 10, declineReview: 'pending' },
    });
  });

  it('reads the rates for a window', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [] } });
    await warrantyManagerApi.technicianStats(30);
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims/stats/technicians', {
      params: { windowDays: 30 },
    });
  });
});

describe('WarrantyDecisionModal', () => {
  beforeEach(() => vi.clearAllMocks());
  const submit = (wrapper: ReturnType<typeof mountModal>) => wrapper.findAll('button').at(-1)!;
  const scopedPost = expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    signal: expect.any(AbortSignal),
    staffKycScoped: true,
  });
  const expectPost = (url: string, payload: unknown) => expect(apiClientMock.post).toHaveBeenCalledWith(url, payload, scopedPost);
  const mountModal = (mode: 'approve' | 'reject' | 'close' | 'review', c = claim()) =>
    mount(WarrantyDecisionModal, {
      props: { claim: c, mode, readScope: { accessToken: 'test-token', sessionKey: 'manager-a:token-a:scope-a', canRead: true, active: true } },
      attachTo: document.body,
    });

  it('shows the lines the technician found faulty as ticked, lets the manager change them, and sends them only when changed', async () => {
    const lines = [
      { id: 'cov-labor', kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true },
      { id: 'cov-part', kind: 'part', name: 'Bạc đạn quạt trần', invoiceItemId: 'it-part', quantity: 2, warrantyDays: 90, expiresAt: '2030-01-01T00:00:00Z', status: 'active', eligible: true },
      { id: 'cov-old', kind: 'part', name: 'Hết hạn lúc gửi', invoiceItemId: 'it-old', quantity: 1, warrantyDays: 7, expiresAt: '2020-01-01T00:00:00Z', status: 'expired', eligible: false },
    ] as unknown as NonNullable<StaffWarrantyClaim['order']['warrantyLines']>;
    const withLines = claim({
      status: 'inspected',
      order: { ...claim().order, warrantyLines: lines },
      coveredCoverages: [{ id: 'cov-part', itemDescription: 'Bạc đạn quạt trần', expiresAt: '2030-01-01T00:00:00Z' }],
    });
    apiClientMock.post.mockResolvedValue({ data: { data: claim({ status: 'in_progress' }) } });
    const wrapper = mountModal('approve', withLines);
    const boxes = wrapper.findAll('[data-testid="approve-covered-lines"] input[type="checkbox"]');
    expect(boxes).toHaveLength(2); // the line that was out of warranty when filed is not offered
    expect((boxes[1].element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.get('[data-testid="approve-covered-lines"]').text()).toContain('Thợ chọn');

    // Unchanged: nothing extra is sent.
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/approve', {});

    // Changed: the manager's lines are sent.
    await boxes[0].setValue(true);
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/approve', { coveredCoverageIds: expect.arrayContaining(['cov-labor', 'cov-part']) });

    // None left: refused.
    await boxes[0].setValue(false);
    await boxes[1].setValue(false);
    apiClientMock.post.mockClear();
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Chọn ít nhất một hạng mục được bảo hành');
    wrapper.unmount();
  });

  it('approves the proposal as it is without overriding', async () => {
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'in_progress' }) } });
    const wrapper = mountModal('approve');
    expect(wrapper.text()).toContain('Linh kiện bị nứt ở mối ghép');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/approve', {});
    expect(wrapper.emitted('done')).toHaveLength(1);
    wrapper.unmount();
  });

  describe('F04: field proof photos', () => {
    const proof = { proofRequired: true, enRouteAt: null, departAvailableAt: null, arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null, faceStatus: null, faceSimilarity: null, faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null };
    const withProof = () => claim({ visit: { ...claim().visit!, proof } });

    it('says a failed read apart from no photo, and reads again on "Thử lại"', async () => {
      apiClientMock.get.mockRejectedValueOnce(Object.assign(new Error('down'), { response: { status: 500 } }));
      const wrapper = mountModal('approve', withProof());
      await flushPromises();
      const failed = wrapper.get('[data-testid="modal-proof-error"]');
      expect(failed.text()).toContain('Chưa tải được ảnh minh chứng');
      expect(wrapper.text()).not.toContain('Chưa có ảnh trước kiểm tra');
      apiClientMock.get.mockResolvedValueOnce({ data: { data: [{ id: 'p1', type: 'before', url: 'https://cdn.test/before.jpg', capturedAt: '', note: null }] } });
      await failed.get('button').trigger('click');
      await flushPromises();
      expect(apiClientMock.get).toHaveBeenCalledTimes(2);
      expect(wrapper.find('[data-testid="modal-proof-error"]').exists()).toBe(false);
      expect(wrapper.find('img[src="https://cdn.test/before.jpg"]').exists()).toBe(true);
      expect(wrapper.text()).toContain('Chưa có ảnh sau bảo hành.');
      wrapper.unmount();
    });

    it('says the technician sent no photo when the read answers an empty list', async () => {
      apiClientMock.get.mockResolvedValueOnce({ data: { data: [] } });
      const wrapper = mountModal('approve', withProof());
      expect(wrapper.find('[data-testid="modal-proof-loading"]').exists()).toBe(true);
      await flushPromises();
      expect(wrapper.text()).toContain('Chưa có ảnh trước kiểm tra.');
      expect(wrapper.text()).toContain('Chưa có ảnh sau bảo hành.');
      expect(wrapper.find('[data-testid="modal-proof-error"]').exists()).toBe(false);
      wrapper.unmount();
    });
  });

  it('aborts late proof for a replaced claim and never renders the old claim evidence', async () => {
    let finishProof!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce((_url, config) => new Promise((resolve) => {
      finishProof = resolve;
      expect(config.signal).toBeInstanceOf(AbortSignal);
    }));
    const proof = { proofRequired: true, enRouteAt: null, departAvailableAt: null, arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null, faceStatus: null, faceSimilarity: null, faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null };
    const first = claim({ id: 'claim-a', visit: { ...claim().visit!, proof } });
    const wrapper = mountModal('approve', first);
    await flushPromises();
    const firstRequest = apiClientMock.get.mock.calls[0]![1];
    const next = claim({ id: 'claim-b', visit: { ...claim().visit!, proof } });
    await wrapper.setProps({ claim: next, readScope: { accessToken: 'new-token', sessionKey: 'manager-b:token-b:scope-b', canRead: true, active: true } });
    expect(firstRequest.signal.aborted).toBe(true);
    finishProof({ data: { data: [{ id: 'old-photo', type: 'before', url: 'https://cdn.test/old.jpg', capturedAt: '', note: null }] } });
    await flushPromises();
    expect(wrapper.find('img[src="https://cdn.test/old.jpg"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('aborts a pending decision post and clears drafts when claim/session changes', async () => {
    let failPost!: (reason: unknown) => void;
    apiClientMock.post.mockImplementationOnce((_url, _body, config) => new Promise((_resolve, reject) => {
      failPost = reject;
      expect(config.staffKycScoped).toBe(true);
    }));
    const wrapper = mountModal('approve', claim({ id: 'claim-a' }));
    await wrapper.get('#warranty-customer-note').setValue('Ghi chú của hồ sơ cũ.');
    await submit(wrapper).trigger('click');
    await flushPromises();
    const [, , firstRequest] = apiClientMock.post.mock.calls[0]!;
    const next = claim({ id: 'claim-b' });
    await wrapper.setProps({ claim: next, readScope: { accessToken: 'new-token', sessionKey: 'manager-b:token-b:scope-b', canRead: true, active: true } });
    expect(firstRequest.signal.aborted).toBe(true);
    expect((wrapper.get('#warranty-customer-note').element as HTMLTextAreaElement).value).toBe('');
    failPost({ response: { status: 401 } });
    await flushPromises();
    expect(wrapper.emitted('done')).toBeUndefined();
    expect(wrapper.emitted('close')).toBeUndefined();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('SO-1');
    wrapper.unmount();
  });

  it('shows only the technician proposal at first and keeps the final-result choice behind a button', async () => {
    const wrapper = mountModal('approve');
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(0);
    expect(wrapper.text()).toContain('Đổi kết luận');
    await wrapper.findAll('button').find((b) => b.text().includes('Đổi kết luận'))!.trigger('click');
    expect(wrapper.findAll('input[type="radio"]').length).toBeGreaterThan(0);
  });

  it('demands a customer note for not covered and a written reason for changing the technician proposal', async () => {
    const wrapper = mountModal('approve');
    await wrapper.findAll('button').find((b) => b.text().includes('Đổi kết luận'))!.trigger('click');
    await wrapper.get('input[type="radio"][value="not_covered"]').setValue();
    expect(wrapper.find('#warranty-override-reason').exists()).toBe(true);
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('giải thích cho khách hàng');

    await wrapper.get('#warranty-final-reason').setValue('normal_wear');
    await wrapper.get('#warranty-customer-note').setValue('Linh kiện đã hao mòn tự nhiên theo thời gian.');
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('lý do đổi kết luận');

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'awaiting_customer' }) } });
    await wrapper.get('#warranty-override-reason').setValue('Ảnh cho thấy linh kiện mòn đều theo thời gian.');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/approve', {
      result: 'not_covered',
      reasonCode: 'normal_wear',
      customerNote: 'Linh kiện đã hao mòn tự nhiên theo thời gian.',
      overrideReason: 'Ảnh cho thấy linh kiện mòn đều theo thời gian.',
    });
    wrapper.unmount();
  });

  it('lets a manager approve a part fault as proposed and shows how many parts the technician named', async () => {
    const proposed = claim({ visit: { ...claim().visit!, faultyPartIds: ['part-a', 'part-b'] } as never });
    const wrapper = mountModal('approve', proposed);
    expect(wrapper.get('[data-testid="faulty-part-count"]').text()).toContain('2');
    await wrapper.findAll('button').find((b) => b.text().includes('Đổi kết luận'))!.trigger('click');
    const values = wrapper.findAll('input[type="radio"]').map((r) => (r.element as HTMLInputElement).value);
    expect(values).toEqual(['covered_workmanship', 'covered_part', 'not_covered']);
    wrapper.unmount();
  });

  it('does not offer a part fault when the technician proposed something else', async () => {
    const proposed = claim({ visit: { ...claim().visit!, proposedResult: 'covered_workmanship' } as never });
    const wrapper = mountModal('approve', proposed);
    await wrapper.findAll('button').find((b) => b.text().includes('Đổi kết luận'))!.trigger('click');
    const values = wrapper.findAll('input[type="radio"]').map((r) => (r.element as HTMLInputElement).value);
    expect(values).toEqual(['covered_workmanship', 'not_covered']);
    wrapper.unmount();
  });

  it('does not offer the part picker for a part fault, where FixHome supplies it', () => {
    const wrapper = mountModal('approve');
    expect(wrapper.find('input[type="search"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('judges a decline: a note is required and "not justified" is sent as valid false', async () => {
    const wrapper = mountModal('review', claim({ status: 'submitted', technician: null, declineReview: 'pending', declineReasonCode: 'busy' }));
    expect(wrapper.text()).toContain('Xét việc không phản hồi');
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('nhận xét');

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'submitted', declineReview: 'invalid' }) } });
    await wrapper.findAll('input[type="radio"]')[1].setValue();
    await wrapper.get('#warranty-review-note').setValue('Lịch của kỹ thuật viên còn trống hôm đó.');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/review-decline', {
      valid: false,
      note: 'Lịch của kỹ thuật viên còn trống hôm đó.',
    });
    wrapper.unmount();
  });

  it('hands a claim to another technician: loads the eligible list for the claim and posts the chosen one', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [{ id: 'tech-2', fullName: 'Kỹ thuật viên B' }] } });
    const wrapper = mountModal('assign', claim({ status: 'accepted', technicianLocked: true }));
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-manager/warranty-claims/eligible-technicians', expect.objectContaining({ params: { claimId: 'claim-1', limit: 50 } }));
    expect(wrapper.text()).toContain('Giao lại cho kỹ thuật viên khác');
    expect(wrapper.text()).toContain('đã bị khóa');

    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Chọn kỹ thuật viên');

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'submitted' }) } });
    await wrapper.get('#warranty-assign-tech').setValue('tech-2');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/service-manager/warranty-claims/claim-1/assign', { technicianId: 'tech-2' }, expect.anything());
    wrapper.unmount();
  });

  describe('F04: handing over to another technician', () => {
    const page = (names: string[], total: number, offset = 0) => ({
      data: { data: names.map((fullName, i) => ({ id: `tech-${offset + i}`, fullName })), meta: { total, limit: 50, offset } },
    });

    it('searches by name on the server and pages through a long list', async () => {
      vi.useFakeTimers();
      try {
        apiClientMock.get.mockResolvedValueOnce(page(Array.from({ length: 50 }, (_, i) => `Thợ ${i}`), 120));
        const wrapper = mountModal('assign', claim({ status: 'accepted' }));
        await flushPromises();
        expect(wrapper.get('[data-testid="warranty-assign-pager"]').text()).toContain('1–50 / 120');

        apiClientMock.get.mockResolvedValueOnce(page(Array.from({ length: 50 }, (_, i) => `Thợ ${50 + i}`), 120, 50));
        await wrapper.findAll('[data-testid="warranty-assign-pager"] button').find((b) => b.text() === 'Trang sau')!.trigger('click');
        await flushPromises();
        expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims/eligible-technicians', expect.objectContaining({ params: { claimId: 'claim-1', limit: 50, offset: 50 } }));
        expect(wrapper.get('[data-testid="warranty-assign-pager"]').text()).toContain('51–100 / 120');

        apiClientMock.get.mockResolvedValueOnce(page(['Nguyễn Văn Bình'], 1));
        await wrapper.get('[data-testid="warranty-assign-search"]').setValue('Bình');
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();
        expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims/eligible-technicians', expect.objectContaining({ params: { claimId: 'claim-1', search: 'Bình', limit: 50 } }));
        expect(wrapper.findAll('#warranty-assign-tech option').map((o) => o.text())).toContain('Nguyễn Văn Bình');
        expect(wrapper.find('[data-testid="warranty-assign-pager"]').exists()).toBe(false);
        wrapper.unmount();
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the form open on TECHNICIAN_NOT_ELIGIBLE, shows the message and reads the list again', async () => {
      apiClientMock.get.mockResolvedValueOnce(page(['Kỹ thuật viên B'], 1));
      const wrapper = mountModal('assign', claim({ status: 'accepted' }));
      await flushPromises();
      await wrapper.get('#warranty-assign-tech').setValue('tech-0');
      const message = 'Kỹ thuật viên không còn đủ điều kiện nhận yêu cầu này: ví dưới mức tối thiểu. Vui lòng chọn người khác.';
      apiClientMock.post.mockRejectedValueOnce(Object.assign(new Error('conflict'), {
        isAxiosError: true, response: { status: 409, data: { success: false, statusCode: 409, code: 'TECHNICIAN_NOT_ELIGIBLE', message } },
      }));
      apiClientMock.get.mockResolvedValueOnce(page(['Kỹ thuật viên C'], 1));
      const reads = apiClientMock.get.mock.calls.length;
      await submit(wrapper).trigger('click');
      await flushPromises();
      expect(wrapper.text()).toContain(message);
      expect(wrapper.emitted('done')).toBeUndefined();
      expect(wrapper.emitted('close')).toBeUndefined();
      expect(apiClientMock.get.mock.calls.length).toBe(reads + 1);
      expect((wrapper.get('#warranty-assign-tech').element as HTMLSelectElement).value).toBe('');
      expect(wrapper.findAll('#warranty-assign-tech option').map((o) => o.text())).toContain('Kỹ thuật viên C');
      wrapper.unmount();
    });
  });

  it('shows the reason the technician reported when judging it', () => {
    const wrapper = mountModal('review', claim({ status: 'accepted', declineReview: 'pending', declineReasonCode: 'sick', declineNote: 'Ốm sốt cao', declineEvidenceRefs: ['https://res.cloudinary.com/x/giay-kham.jpg'] }));
    expect(wrapper.text()).toContain('Bị ốm');
    expect(wrapper.text()).toContain('Ốm sốt cao');
    expect(wrapper.find('button[aria-label^="Bằng chứng của kỹ thuật viên 1/1"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('titles a no-show review differently from a decline review', () => {
    const wrapper = mountModal('review', claim({ status: 'accepted', declineReview: 'pending', noShowFlaggedAt: '2026-11-03T00:00:00.000Z' }));
    expect(wrapper.text()).toContain('Xét việc không đến kiểm tra');
    wrapper.unmount();
  });

  it('closes an unfixed claim with a refund: needs a note even when the customer agreed, and a whole-VND amount', async () => {
    const wrapper = mountModal('close', claim({ status: 'awaiting_customer', customerResponse: 'agreed', handoverCount: 1 }));
    await wrapper.get('input[value="unfixed"]').setValue();
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('ghi chú đóng yêu cầu');

    await wrapper.get('#warranty-close-note').setValue('Đã thử hai lần nhưng không khắc phục được.');
    await wrapper.get('#warranty-refund').setValue('12,5');
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('số nguyên');

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'resolved', outcomeCode: 'unfixed', refundAmount: 250000 }) } });
    await wrapper.get('#warranty-refund').setValue('250000');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/close', {
      outcome: 'unfixed',
      note: 'Đã thử hai lần nhưng không khắc phục được.',
      refundAmount: 250000,
    });
    wrapper.unmount();
  });

  it('asks the page to read the claim again after a timeout or a 5xx, but not after a plain refusal', async () => {
    const wrapper = mountModal('close', claim({ status: 'in_progress', handoverCount: 1 }));
    await wrapper.get('input[value="rejected"]').setValue();
    await wrapper.get('#warranty-close-note').setValue('Không thuộc phạm vi bảo hành của FixHome.');
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 503 } });
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.emitted('unsure')).toHaveLength(1);
    apiClientMock.post.mockRejectedValueOnce({ response: { status: 409, data: { message: 'Đã đổi.' } } });
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.emitted('unsure')).toHaveLength(1);
    wrapper.unmount();
  });

  it('shows what a full refund costs and refuses more than the paid, unrefunded amount', async () => {
    const wrapper = mountModal('close', claim({ status: 'in_progress', handoverCount: 1, refundPreview: { paid: 1000000, refunded: 200000, maxRefund: 800000, technicianDebitIfAll: 600000 } }));
    await wrapper.get('input[value="unfixed"]').setValue();
    expect(wrapper.get('[data-testid="refund-preview"]').text()).toContain('800.000');
    await wrapper.get('#warranty-close-note').setValue('Đã thử hai lần nhưng không khắc phục được.');
    await wrapper.get('#warranty-refund').setValue('900000');
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('tối đa');
    wrapper.unmount();
  });

  it('leaves the refund blank to refund the whole covered line', async () => {
    const wrapper = mountModal('close', claim({ status: 'in_progress', handoverCount: 1 }));
    await wrapper.get('input[value="unfixed"]').setValue();
    await wrapper.get('#warranty-close-note').setValue('Linh kiện không còn bán, không sửa được.');
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'resolved' }) } });
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/close', {
      outcome: 'unfixed',
      note: 'Linh kiện không còn bán, không sửa được.',
    });
    wrapper.unmount();
  });

  it('offers the refund outcome only after the claim was handed to a second technician', async () => {
    const first = mountModal('close', claim({ status: 'in_progress' }));
    expect(first.find('input[value="unfixed"]').exists()).toBe(false);
    expect(first.text()).toContain('kỹ thuật viên thứ hai');
    first.unmount();
  });

  it('needs a written explanation to reject', async () => {
    const wrapper = mountModal('reject');
    await submit(wrapper).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'rejected' }) } });
    await wrapper.get('#warranty-reject-reason').setValue('expired');
    await wrapper.get('#warranty-reject-note').setValue('Hạng mục đã hết hạn bảo hành từ tuần trước.');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/reject', {
      reasonCode: 'expired',
      customerNote: 'Hạng mục đã hết hạn bảo hành từ tuần trước.',
    });
    wrapper.unmount();
  });

  it('closes without a note when the customer already agreed, otherwise asks for one', async () => {
    const agreed = mountModal('close', claim({ status: 'awaiting_customer', customerResponse: 'agreed' }));
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'rejected' }) } });
    await submit(agreed).trigger('click');
    await flushPromises();
    expectPost('/service-manager/warranty-claims/claim-1/close', { outcome: 'rejected' });
    agreed.unmount();

    vi.clearAllMocks();
    const silent = mountModal('close', claim({ status: 'awaiting_customer', customerResponse: null }));
    await submit(silent).trigger('click');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(silent.text()).toContain('ghi chú đóng yêu cầu');
    silent.unmount();
  });

  it('shows the Backend rejection and stays open', async () => {
    apiClientMock.post.mockRejectedValueOnce({ response: { data: { message: 'Yêu cầu bị phản đối cần do một quản lý khác xem xét lại.' } } });
    const wrapper = mountModal('close', claim({ status: 'disputed' }));
    await wrapper.get('#warranty-close-note').setValue('Đã xem lại bằng chứng của hai bên.');
    await submit(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('một quản lý dịch vụ khác');
    expect(wrapper.emitted('done')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('ConsoleWarrantyPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
    setActivePinia(createPinia());
  });

  const asRole = (role: string, permissions = ['support:read_all', 'support:resolve']) => {
    useAuthStore().setAuth('token', { id: 'u1', fullName: 'Quản lý', email: 'sm@test.vn', role, permissions } as never);
  };

  it('lists claims with their status, flags and decision buttons for a service manager', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(
      listResponse([
        claim({ id: 'a', status: 'inspected' }),
        claim({ id: 'b', status: 'submitted', technician: null, submittedAfterExpiry: true, visit: null }),
        claim({ id: 'c', status: 'awaiting_customer', customerResponse: 'agreed' }),
        claim({ id: 'd', status: 'resolved' }),
      ]),
    );
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain('Chờ duyệt kết luận');
    expect(text).toContain('Kỹ thuật viên không còn hoạt động');
    expect(text).toContain('Gửi sau hạn');
    expect(text).toContain('Khách đồng ý, chờ đóng');
    expect(text).toContain('Duyệt kết luận');
    expect(text).not.toContain('Phân công kỹ thuật viên');
    expect(text).toContain('Đóng yêu cầu');
    // a closed claim offers no decision
    expect(wrapper.findAll('button').filter((b) => b.text() === 'Duyệt kết luận')).toHaveLength(1);
    expect(wrapper.find('[data-testid="warranty-read-only"]').exists()).toBe(false);
  });

  it('flags a claim waiting for a decline review and opens the review instead of the usual action', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(
      listResponse([
        claim({ id: 'a', status: 'submitted', technician: null, visit: null, declineReview: 'pending', declineReasonCode: 'busy' }),
        claim({ id: 'b', status: 'accepted', declineReview: 'pending', noShowFlaggedAt: '2026-11-03T00:00:00.000Z' }),
        claim({ id: 'c', status: 'resolved', outcomeCode: 'unfixed', refundAmount: 250000 }),
      ]),
    );
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();

    expect(wrapper.text()).toContain('Chờ xét không phản hồi');
    expect(wrapper.text()).toContain('Chờ xét không đến');
    expect(wrapper.text()).toContain('Không khắc phục được, đã hoàn tiền');
    const buttons = wrapper.findAll('button').map((b) => b.text());
    expect(buttons).toContain('Xét không phản hồi');
    expect(buttons).toContain('Xét không đến');
  });

  it('filters the queue to the claims waiting for a decline review', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();

    await wrapper.findAll('input[type="checkbox"]')[1].setValue(true);
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims', {
      params: { page: 1, limit: 10, declineReview: 'pending' },
      headers: expect.anything(),
      signal: expect.any(AbortSignal),
      staffKycScoped: true,
    });
  });

  it('filters the queue to what needs the manager', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    await wrapper.get('[data-testid="needs-action-filter"]').setValue(true);
    await flushPromises();
    expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ needsAction: true });
  });

  it('shows how long a claim that needs the manager has waited', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([claim({ id: 'w', needsAction: true, submittedAt: new Date(Date.now() - 5 * 3_600_000).toISOString() })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(wrapper.get('[data-testid="wait-chip"]').text()).toBe('Chờ 5 giờ');
  });

  it('sends trimmed search to the server without filtering the current page', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([claim({ id: 'a' }), claim({ id: 'b' })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    const search = wrapper.find('input[type="search"]');
    await search.setValue(`  ${'x'.repeat(120)}  `);
    await new Promise((resolve) => setTimeout(resolve, 320));
    await flushPromises();
    const [, config] = apiClientMock.get.mock.calls.at(-1)!;
    expect(config.params.search).toBe('x'.repeat(100));
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
  });

  it('aborts an old staff session and ignores its late response after account change', async () => {
    asRole('service_manager');
    let finishOld!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    apiClientMock.get.mockResolvedValueOnce(listResponse([claim({ order: { ...claim().order, serviceName: 'new-session' } })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    const firstConfig = apiClientMock.get.mock.calls[0]![1];
    useAuthStore().setAuth('new-token', { id: 'u2', fullName: 'Quản lý mới', email: 'new@test.vn', role: 'service_manager', permissions: ['support:read_all', 'support:resolve'] } as never);
    await flushPromises();
    expect(firstConfig.signal.aborted).toBe(true);
    finishOld(listResponse([claim({ order: { ...claim().order, serviceName: 'old-session' } })]));
    await flushPromises();
    expect(wrapper.text()).toContain('new-session');
    expect(wrapper.text()).not.toContain('old-session');
  });

  it('aborts old stats on session change and ignores late rows', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    let finishOld!: (value: unknown) => void;
    apiClientMock.get.mockImplementationOnce((_url, config) => new Promise((resolve) => {
      finishOld = resolve;
      expect(config.staffKycScoped).toBe(true);
    }));
    await wrapper.findAll('[role="tab"]').find((b) => b.text().includes('Tỷ lệ'))!.trigger('click');
    await flushPromises();
    const oldConfig = apiClientMock.get.mock.calls.at(-1)![1];
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [{ technicianId: 't-new', fullName: 'Phiên mới', ordersWithWarranty: 1, claims: 0, claimRate: 0, covered: 0, notCovered: 0, notCoveredRate: 0, overridden: 0, overriddenRate: 0, disputed: 0, disputedRate: 0, declines: 0, declineRate: 0, lowSample: false }] } });
    useAuthStore().setAuth('new-token', { id: 'u2', fullName: 'Quản lý mới', email: 'new@test.vn', role: 'service_manager', permissions: ['support:read_all', 'support:resolve'] } as never);
    await flushPromises();
    expect(oldConfig.signal.aborted).toBe(true);
    finishOld({ data: { data: [{ technicianId: 't-old', fullName: 'Phiên cũ', ordersWithWarranty: 1, claims: 1, claimRate: 1, covered: 1, notCovered: 0, notCoveredRate: 0, overridden: 0, overriddenRate: 0, disputed: 0, disputedRate: 0, declines: 0, declineRate: 0, lowSample: false }] } });
    await flushPromises();
    expect(wrapper.text()).toContain('Phiên mới');
    expect(wrapper.text()).not.toContain('Phiên cũ');
  });

  it('clears queue rows when a refresh is forbidden', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([claim({ id: 'visible-before-403' })]));
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 403 } });
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    await wrapper.find('button[title]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(0);
    expect(wrapper.text()).toContain('không có quyền');
  });

  it('hides every decision button for an administrator (read only)', async () => {
    asRole('admin');
    apiClientMock.get.mockResolvedValueOnce(listResponse([claim({ id: 'a', status: 'inspected' })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(wrapper.text()).not.toContain('Duyệt kết luận');
    expect(wrapper.text()).toContain('Sửa đường nước');
    expect(wrapper.get('[data-testid="warranty-read-only"]').text()).toContain('chỉ đọc');
  });

  it('loads the rates only when the tab is opened and marks small samples', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();

    apiClientMock.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            technicianId: 'tech-1', fullName: 'Kỹ thuật viên A', ordersWithWarranty: 4, claims: 1, claimRate: 0.25,
            covered: 0, notCovered: 1, notCoveredRate: 1, overridden: 0, overriddenRate: 0,
            disputed: 0, disputedRate: 0, declines: 0, declineRate: 0, lowSample: true,
          },
        ],
      },
    });
    await wrapper.findAll('[role="tab"]').find((b) => b.text().includes('Tỷ lệ'))!.trigger('click');
    await flushPromises();

    expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims/stats/technicians', expect.objectContaining({
      params: { windowDays: 90 },
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      signal: expect.any(AbortSignal),
      staffKycScoped: true,
    }));
    expect(wrapper.text()).toContain('Kỹ thuật viên A');
    expect(wrapper.text()).toContain('25%');
    expect(wrapper.text()).toContain('Ít dữ liệu');
  });

  it('keeps the overall rate on orders that got a claim, not the raw claim count', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    const base = { covered: 0, notCovered: 0, notCoveredRate: 0, overridden: 0, overriddenRate: 0, disputed: 0, disputedRate: 0, declines: 0, declineRate: 0, lowSample: false };
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [
      { ...base, technicianId: 't-a', fullName: 'Năm yêu cầu một đơn', ordersWithWarranty: 1, claims: 5, claimedOrders: 1, claimRate: 1 },
      { ...base, technicianId: 't-b', fullName: 'Không yêu cầu', ordersWithWarranty: 1, claims: 0, claimedOrders: 0, claimRate: 0 },
    ] } });
    await wrapper.findAll('[role="tab"]').find((b) => b.text().includes('Tỷ lệ'))!.trigger('click');
    await flushPromises();
    const card = wrapper.findAll('*').find((n) => n.text().startsWith('Tỷ lệ bảo hành chung') && n.text().length < 40);
    expect(card?.text()).toContain('50%');
    expect(wrapper.text()).not.toContain('250%');
    expect(wrapper.text()).not.toContain('500%');
  });

  it('clears technician stats after a current scoped stats read is forbidden', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    apiClientMock.get.mockResolvedValueOnce({ data: { data: [{ technicianId: 't1', fullName: 'Stats cũ', ordersWithWarranty: 1, claims: 1, claimRate: 1, covered: 1, notCovered: 0, notCoveredRate: 0, overridden: 0, overriddenRate: 0, disputed: 0, disputedRate: 0, declines: 0, declineRate: 0, lowSample: false }] } });
    await wrapper.findAll('[role="tab"]').find((b) => b.text().includes('Tỷ lệ'))!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Stats cũ');
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 403 } });
    await wrapper.find('select[aria-label="Khoảng thời gian"]').setValue('30');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Stats cũ');
    expect(wrapper.text()).toContain('không có quyền');
  });

  it('shows an empty state and a load error', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValueOnce(listResponse([]));
    const empty = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(empty.text()).toContain('Không có yêu cầu bảo hành');

    apiClientMock.get.mockRejectedValueOnce({ response: { data: { message: 'Không có quyền.' } } });
    const failed = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(failed.text()).toContain('Không có quyền.');
  });

  it('renders column-aligned skeleton rows while the queue is loading', () => {
    asRole('service_manager');
    apiClientMock.get.mockImplementationOnce(() => new Promise(() => {}));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    const skeletonRows = wrapper.findAll('tbody tr[aria-busy="true"]');
    expect(skeletonRows.length).toBe(6);
    expect(skeletonRows[0].findAll('td').length).toBe(7);
    expect(wrapper.text()).not.toContain('Hiển thị 0 – 0 trong 0 yêu cầu');
  });
});

describe('support helpers for the manager console', () => {
  it('offers one Vietnamese label per standard outcome', () => {
    // Mirrors the backend COMPLAINT_RESOLUTION_CODES, refund_to_wallet included (PO 08/10/2026).
    expect(RESOLUTION_CODES).toHaveLength(10);
    expect(resolutionCodeLabels.refund_to_wallet).toBe('Hoàn tiền vào ví khách');
    for (const code of RESOLUTION_CODES) expect(resolutionCodeLabels[code]).toBeTruthy();
  });

  it('flags only unresolved cases past their response time', () => {
    const now = new Date('2026-09-30T00:00:00.000Z');
    expect(isResponseOverdue('open', '2026-09-29T23:00:00.000Z', now)).toBe(true);
    expect(isResponseOverdue('in_review', '2026-09-30T01:00:00.000Z', now)).toBe(false);
    expect(isResponseOverdue('resolved', '2026-09-29T23:00:00.000Z', now)).toBe(false);
    expect(isResponseOverdue('open', null, now)).toBe(false);
  });
});
