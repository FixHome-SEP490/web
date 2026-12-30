import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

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
import { managerClaimDisplayMeta, managerWaitLabel } from '../src/utils/warranty-claim';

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
const countsResponse = (claims: StaffWarrantyClaim[], counts: unknown, total = claims.length) => ({
  data: { data: claims, meta: { page: 1, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)), counts } },
});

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

  it('SM UAT L05: sends the view and reads the four counts; missing or broken counts are unknown, not 0', async () => {
    apiClientMock.get.mockResolvedValueOnce(countsResponse([claim()], { all: 12, needs_action: 3, following: 5, closed: 4 }));
    const known = await warrantyManagerApi.listQueue({ page: 1, limit: 10, view: 'needs_action' });
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims', { params: { page: 1, limit: 10, view: 'needs_action' } });
    expect(known.meta.counts).toEqual({ all: 12, needs_action: 3, following: 5, closed: 4 });

    apiClientMock.get.mockResolvedValueOnce(listResponse([claim()]));
    expect((await warrantyManagerApi.listQueue({ view: 'all' })).meta.counts).toBeNull();
    apiClientMock.get.mockResolvedValueOnce(countsResponse([], { all: 2, needs_action: '1', following: 1 }));
    expect((await warrantyManagerApi.listQueue({ view: 'all' })).meta.counts).toBeNull();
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
    // SM UAT L05: a technician who says they are busy refused; that is never "không phản hồi".
    expect(wrapper.get('#warranty-decision-title').text()).toBe('Xét việc thợ từ chối (bận)');
    expect(wrapper.text()).not.toContain('không phản hồi');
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

  describe('SM UAT L05: the review title says what is judged, from the same reason source as the queue', () => {
    const title = (c: StaffWarrantyClaim) => {
      const wrapper = mountModal('review', c);
      const text = wrapper.get('#warranty-decision-title').text();
      const body = wrapper.text();
      wrapper.unmount();
      return { text, body };
    };

    it.each([
      ['busy', 'Xét việc thợ từ chối (bận)'],
      ['on_leave', 'Xét việc thợ từ chối (nghỉ phép)'],
      ['out_of_area', 'Xét việc thợ từ chối (ngoài khu vực)'],
      ['other', 'Xét việc thợ từ chối (lý do khác)'],
    ])('a refusal for %s is a refusal with its reason', (code, expected) => {
      const { text, body } = title(claim({ status: 'submitted', declineReview: 'pending', declineReasonCode: code, needsActionReason: 'declined' }));
      expect(text).toBe(expected);
      expect(body).not.toContain('không phản hồi');
    });

    it('a missed response is "không phản hồi"', () => {
      const { text, body } = title(claim({ status: 'submitted', declineReview: 'pending', declineReasonCode: 'no_response', needsActionReason: 'no_response' }));
      expect(text).toBe('Xét việc không phản hồi');
      expect(body).toContain('Kỹ thuật viên không phản hồi yêu cầu đúng hạn.');
    });

    it('a no-show is "không đến", even without the flag time', () => {
      const { text } = title(claim({ status: 'accepted', declineReview: 'pending', declineReasonCode: 'no_show', needsActionReason: 'no_show' }));
      expect(text).toBe('Xét việc không đến kiểm tra');
    });

    it('falls back to the reason code when the server names another wait first or sends no rule', () => {
      expect(title(claim({ status: 'disputed', declineReview: 'pending', declineReasonCode: 'on_leave', needsActionReason: 'disputed' })).text).toBe('Xét việc thợ từ chối (nghỉ phép)');
      expect(title(claim({ status: 'submitted', declineReview: 'pending', declineReasonCode: 'no_response' })).text).toBe('Xét việc không phản hồi');
      expect(title(claim({ status: 'accepted', declineReview: 'pending', declineReasonCode: 'busy', noShowFlaggedAt: null })).text).toBe('Xét việc thợ từ chối (bận)');
    });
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

    // SM UAT L05: a technician who refused because busy is a refusal, never "no response".
    expect(wrapper.text()).toContain('Chờ xét thợ từ chối (bận)');
    expect(wrapper.get('tbody').text()).not.toContain('không phản hồi');
    expect(wrapper.text()).toContain('Chờ xét thợ không đến');
    expect(wrapper.text()).toContain('Không khắc phục được, đã hoàn tiền');
    const buttons = wrapper.findAll('button').map((b) => b.text());
    expect(buttons).toContain('Xét thợ từ chối');
    expect(buttons).toContain('Xét không đến');
    expect(buttons).not.toContain('Xét không phản hồi');
  });

  it('filters the queue to the claims waiting for a decline review', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();

    await wrapper.get('[data-testid="decline-review-filter"]').setValue(true);
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenLastCalledWith('/service-manager/warranty-claims', {
      params: { page: 1, limit: 10, declineReview: 'pending' },
      headers: expect.anything(),
      signal: expect.any(AbortSignal),
      staffKycScoped: true,
    });
  });

  it('filters the queue to what needs the manager through the "Cần SM xử lý" view', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    await wrapper.get('[data-testid="warranty-view-needs_action"]').trigger('click');
    await flushPromises();
    // The old flag goes along so an older server still narrows the list.
    expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ view: 'needs_action', needsAction: true });
  });

  it('counts the wait from when it began and says what it is for', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([claim({
      id: 'w', status: 'accepted', needsAction: true, needsActionReason: 'no_show', declineReview: 'pending', declineReasonCode: 'no_show',
      submittedAt: new Date(Date.now() - 50 * 3_600_000).toISOString(),
      needsActionSince: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(wrapper.get('[data-testid="wait-chip"]').text()).toBe('Chờ xét thợ không đến · 3 giờ');
  });

  it('says the wait counts from the submission when an older server sends no start of the wait', async () => {
    asRole('service_manager');
    apiClientMock.get.mockResolvedValue(listResponse([claim({ id: 'w', needsAction: true, submittedAt: new Date(Date.now() - 5 * 3_600_000).toISOString() })]));
    const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(wrapper.get('[data-testid="wait-chip"]').text()).toBe('Gửi cách đây 5 giờ');
  });

  describe('SM UAT L05: four views with server counts', () => {
    const TECH = '3f2b8c1e-5d4a-4b6f-9a2e-7c1d0e9f8a6b';
    const makeRouter = async (url: string) => {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/console/warranty', component: { template: '<div />' } },
          { path: '/console/warranty/:id', component: { template: '<div />' } },
        ],
      });
      await router.push(url);
      await router.isReady();
      return router;
    };
    const cardText = (wrapper: ReturnType<typeof mount>, key: string) => wrapper.get(`[data-testid="warranty-view-${key}"]`).text();

    it('shows the four cards with the server counts, the default view being "Tất cả" newest first', async () => {
      asRole('service_manager');
      apiClientMock.get.mockResolvedValue(countsResponse([claim()], { all: 12, needs_action: 3, following: 5, closed: 4 }, 12));
      const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      // "Tất cả" is the server default: left out, so an older server (forbidNonWhitelisted) still answers.
      expect(apiClientMock.get.mock.calls[0]![1].params).toEqual({ page: 1, limit: 10 });
      expect(apiClientMock.get.mock.calls[0]![1].params).not.toHaveProperty('view');
      expect(cardText(wrapper, 'all')).toContain('Tất cả');
      expect(cardText(wrapper, 'all')).toContain('12');
      expect(cardText(wrapper, 'needs_action')).toContain('Cần SM xử lý');
      expect(cardText(wrapper, 'needs_action')).toContain('3');
      expect(cardText(wrapper, 'following')).toContain('Đang theo dõi');
      expect(cardText(wrapper, 'following')).toContain('5');
      expect(cardText(wrapper, 'closed')).toContain('Đã kết thúc');
      expect(cardText(wrapper, 'closed')).toContain('4');
      expect(wrapper.get('[data-testid="warranty-view-all"]').attributes('aria-pressed')).toBe('true');
      // The checkbox "Cần tôi xử lý" is replaced by the view.
      expect(wrapper.find('[data-testid="needs-action-filter"]').exists()).toBe(false);
    });

    it('shows a placeholder while loading and "—" when the server sends no counts, never a made-up 0', async () => {
      asRole('service_manager');
      apiClientMock.get.mockImplementationOnce(() => new Promise(() => {}));
      const pending = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      for (const key of ['all', 'needs_action', 'following', 'closed']) {
        expect(cardText(pending, key)).not.toMatch(/\d/u);
      }
      pending.unmount();

      apiClientMock.get.mockResolvedValueOnce(listResponse([claim()]));
      const unknown = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      for (const key of ['all', 'needs_action', 'following', 'closed']) {
        expect(cardText(unknown, key)).toContain('—');
        expect(cardText(unknown, key)).toContain('Chưa có số liệu');
        expect(cardText(unknown, key)).not.toMatch(/\d/u);
      }

      apiClientMock.get.mockRejectedValueOnce({ response: { status: 500, data: { message: 'Lỗi máy chủ.' } } });
      const failed = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      expect(cardText(failed, 'all')).toContain('—');
      expect(cardText(failed, 'all')).not.toMatch(/\d/u);
    });

    it('selecting a card asks the server for that view from page 1, and keeps the counts of the same scope', async () => {
      asRole('service_manager');
      apiClientMock.get.mockResolvedValue(countsResponse(Array.from({ length: 10 }, (_, i) => claim({ id: `c${i}` })), { all: 25, needs_action: 4, following: 15, closed: 6 }, 25));
      const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      await wrapper.get('[data-testid="pagination-page-2"]').trigger('click');
      await flushPromises();
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).toEqual({ page: 2, limit: 10 });

      await wrapper.get('[data-testid="warranty-view-following"]').trigger('click');
      await flushPromises();
      const calls = apiClientMock.get.mock.calls.slice(2);
      expect(calls).toHaveLength(1); // one read, straight at page 1
      expect(calls[0]![1].params).toMatchObject({ page: 1, view: 'following' });
      expect(calls[0]![1].params.needsAction).toBeUndefined();
      expect(wrapper.get('[data-testid="warranty-view-following"]').attributes('aria-pressed')).toBe('true');
      expect(cardText(wrapper, 'all')).toContain('25');

      await wrapper.get('[data-testid="warranty-view-closed"]').trigger('click');
      await flushPromises();
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ page: 1, view: 'closed' });
    });

    it('reads ?view and ?technicianId from the address, keeps them there and restores them on back', async () => {
      asRole('service_manager');
      const router = await makeRouter(`/console/warranty?view=needs_action&technicianId=${TECH}`);
      apiClientMock.get.mockResolvedValue(countsResponse([], { all: 0, needs_action: 0, following: 0, closed: 0 }));
      const wrapper = mount(ConsoleWarrantyPage, { global: { plugins: [router], stubs: routerStub } });
      await flushPromises();
      expect(apiClientMock.get.mock.calls[0]![1].params).toMatchObject({ page: 1, view: 'needs_action', needsAction: true, technicianId: TECH });
      expect(wrapper.get('[data-testid="warranty-view-needs_action"]').attributes('aria-pressed')).toBe('true');
      // A count of 0 from the server is a real 0.
      expect(cardText(wrapper, 'needs_action')).toContain('0');
      // The name is not known yet: a neutral label, never the raw id.
      const chip = wrapper.get('[data-testid="warranty-technician-chip"]');
      expect(chip.text()).toContain('Kỹ thuật viên đã chọn');
      expect(chip.text()).not.toContain(TECH);

      await wrapper.get('[data-testid="warranty-view-closed"]').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query).toMatchObject({ view: 'closed', technicianId: TECH });
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ page: 1, view: 'closed', technicianId: TECH });

      await wrapper.get('[data-testid="warranty-technician-chip"]').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query.technicianId).toBeUndefined();
      expect(router.currentRoute.value.query.view).toBe('closed');
      expect(apiClientMock.get.mock.calls.at(-1)![1].params.technicianId).toBeUndefined();

      // "Tất cả" is the default: left out of the address.
      await wrapper.get('[data-testid="warranty-view-all"]').trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query.view).toBeUndefined();

      // Open a claim, then come back: the list is the one that was left.
      await router.push('/console/warranty?view=following');
      await flushPromises();
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ page: 1, view: 'following' });
      router.back();
      await flushPromises();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await flushPromises();
      expect(router.currentRoute.value.query.view).toBeUndefined();
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).toMatchObject({ page: 1 });
      expect(apiClientMock.get.mock.calls.at(-1)![1].params).not.toHaveProperty('view');
      wrapper.unmount();
    });

    it('names the technician of a deep link once a loaded row tells who it is, and ignores an id that is not one', async () => {
      asRole('service_manager');
      const router = await makeRouter(`/console/warranty?technicianId=${TECH}`);
      apiClientMock.get.mockResolvedValue(countsResponse([claim({ technician: { id: TECH, fullName: 'Nguyễn Văn Bình' } })], { all: 1, needs_action: 1, following: 0, closed: 0 }));
      const wrapper = mount(ConsoleWarrantyPage, { global: { plugins: [router], stubs: routerStub } });
      await flushPromises();
      expect(wrapper.get('[data-testid="warranty-technician-chip"]').text()).toContain('Nguyễn Văn Bình');
      wrapper.unmount();

      vi.clearAllMocks();
      const bad = await makeRouter('/console/warranty?technicianId=not-an-id&view=bogus');
      apiClientMock.get.mockResolvedValue(countsResponse([], { all: 0, needs_action: 0, following: 0, closed: 0 }));
      const ignored = mount(ConsoleWarrantyPage, { global: { plugins: [bad], stubs: routerStub } });
      await flushPromises();
      expect(apiClientMock.get.mock.calls[0]![1].params.technicianId).toBeUndefined();
      expect(apiClientMock.get.mock.calls[0]![1].params).not.toHaveProperty('view');
      expect(ignored.find('[data-testid="warranty-technician-chip"]').exists()).toBe(false);
      // The bad values are also dropped from the address.
      expect(bad.currentRoute.value.query).not.toHaveProperty('view');
      expect(bad.currentRoute.value.query).not.toHaveProperty('technicianId');
      ignored.unmount();
    });

    it('shows distinct labels for every reason the server gives, and the matching review button', async () => {
      asRole('service_manager');
      apiClientMock.get.mockResolvedValue(countsResponse([
        claim({ id: 'r1', status: 'accepted', declineReview: 'pending', declineReasonCode: 'on_leave', needsAction: true, needsActionReason: 'declined' }),
        claim({ id: 'r2', status: 'submitted', declineReview: 'pending', declineReasonCode: 'no_response', needsAction: true, needsActionReason: 'no_response' }),
        claim({ id: 'r3', status: 'accepted', declineReview: 'pending', declineReasonCode: 'no_show', needsAction: true, needsActionReason: 'no_show' }),
        claim({ id: 'r4', status: 'awaiting_customer', customerResponse: 'agreed', needsAction: true, needsActionReason: 'customer_agreed' }),
      ], { all: 4, needs_action: 4, following: 0, closed: 0 }));
      const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      const rows = wrapper.findAll('tbody tr').map((row) => row.text());
      expect(rows[0]).toContain('Chờ xét thợ từ chối (nghỉ phép)');
      expect(rows[0]).toContain('Xét thợ từ chối');
      expect(rows[1]).toContain('Chờ xét thợ không phản hồi');
      expect(rows[1]).toContain('Xét không phản hồi');
      expect(rows[2]).toContain('Chờ xét thợ không đến');
      expect(rows[2]).toContain('Xét không đến');
      expect(rows[3]).toContain('Khách đồng ý – chờ đóng');
      expect(rows[3]).toContain('Đóng yêu cầu');
    });

    it('A-NEW-03: a pending reason on a claim handed over opens the claim page, where it is clear whose it is, closed or not', async () => {
      asRole('service_manager');
      const router = await makeRouter('/console/warranty');
      apiClientMock.get.mockResolvedValue(countsResponse([
        claim({ id: 'h1', status: 'accepted', handoverCount: 1, declineReview: 'pending', declineReasonCode: 'busy', needsAction: true, needsActionReason: 'declined' }),
        claim({ id: 'h2', status: 'resolved', handoverCount: 1, declineReview: 'pending', declineReasonCode: 'busy', needsAction: false, needsActionReason: null }),
        claim({ id: 'h3', status: 'resolved', handoverCount: 0, declineReview: 'pending', declineReasonCode: 'busy', needsAction: false, needsActionReason: null }),
      ], { all: 3, needs_action: 1, following: 0, closed: 2 }));
      const push = vi.spyOn(router, 'push').mockResolvedValue(undefined);
      const wrapper = mount(ConsoleWarrantyPage, { global: { plugins: [router], stubs: routerStub } });
      await flushPromises();
      const review = (index: number) => wrapper.findAll('tbody tr')[index]!.findAll('button').find((b) => b.text() === 'Xét thợ từ chối');
      await review(0)!.trigger('click');
      await review(1)!.trigger('click');
      expect(push.mock.calls.map(([to]) => to)).toEqual(['/console/warranty/h1', '/console/warranty/h2']);
      expect(review(2)).toBeUndefined();
      expect(wrapper.findComponent({ name: 'WarrantyDecisionModal' }).props('mode')).toBeNull();
      wrapper.unmount();
    });

    it('offers the main "Đóng yêu cầu" on a claim waiting for the customer only when the server says it waits for the manager', async () => {
      asRole('service_manager');
      apiClientMock.get.mockResolvedValue(countsResponse([
        claim({ id: 'k1', status: 'awaiting_customer', customerResponse: 'agreed', needsAction: true, needsActionReason: 'customer_agreed' }),
        claim({ id: 'k2', status: 'awaiting_customer', customerResponse: 'agreed', awaitingPrompt: 'completion', needsAction: false, needsActionReason: null }),
        claim({ id: 'k3', status: 'awaiting_customer', customerResponse: null, needsAction: false, needsActionReason: null }),
        claim({ id: 'k4', status: 'disputed', customerResponse: 'disputed', needsAction: true, needsActionReason: 'disputed' }),
      ], { all: 4, needs_action: 2, following: 2, closed: 0 }));
      const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub }, attachTo: document.body });
      await flushPromises();
      const rows = wrapper.findAll('tbody tr');
      const primaryClose = (index: number) => rows[index]!.findAll('button').some((b) => b.text() === 'Đóng yêu cầu');
      expect(primaryClose(0)).toBe(true);
      expect(rows[1]!.text()).toContain('Khách đã đồng ý');
      expect(primaryClose(1)).toBe(false);
      expect(primaryClose(2)).toBe(false);
      expect(primaryClose(3)).toBe(true);

      // The manager keeps the option: closing a followed claim is a secondary action in the more menu.
      const menuClose = () => [...document.body.querySelectorAll('[data-testid="warranty-menu-close"]')];
      expect(menuClose()).toHaveLength(2);
      await rows[1]!.get('button[aria-label="Thao tác khác"]').trigger('click');
      (menuClose()[0] as HTMLButtonElement).click();
      await flushPromises();
      expect(wrapper.findComponent({ name: 'WarrantyDecisionModal' }).props('mode')).toBe('close');
      expect(wrapper.findComponent({ name: 'WarrantyDecisionModal' }).props('claim')).toMatchObject({ id: 'k2' });
      wrapper.unmount();
    });

    it('keeps the main "Đóng yêu cầu" on every claim waiting for the customer when an older server sends no rule', async () => {
      asRole('service_manager');
      apiClientMock.get.mockResolvedValue(listResponse([claim({ id: 'o1', status: 'awaiting_customer', customerResponse: null })]));
      const wrapper = mount(ConsoleWarrantyPage, { global: { stubs: routerStub } });
      await flushPromises();
      expect(wrapper.get('tbody tr').findAll('button').some((b) => b.text() === 'Đóng yêu cầu')).toBe(true);
      expect(document.body.querySelector('[data-testid="warranty-menu-close"]')).toBeNull();
      wrapper.unmount();
    });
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

describe('SM UAT L05: manager labels', () => {
  const base = { status: 'submitted', technician: { id: 't' } };
  it('gives each reason the server sends its own Vietnamese label', () => {
    const label = (extra: Record<string, unknown>) => managerClaimDisplayMeta({ ...base, ...extra } as never).label;
    expect(label({ needsActionReason: 'declined', declineReasonCode: 'busy' })).toBe('Chờ xét thợ từ chối (bận)');
    expect(label({ needsActionReason: 'declined', declineReasonCode: 'on_leave' })).toBe('Chờ xét thợ từ chối (nghỉ phép)');
    expect(label({ needsActionReason: 'declined', declineReasonCode: 'out_of_area' })).toBe('Chờ xét thợ từ chối (ngoài khu vực)');
    expect(label({ needsActionReason: 'declined', declineReasonCode: 'other' })).toBe('Chờ xét thợ từ chối (lý do khác)');
    expect(label({ needsActionReason: 'no_response', declineReasonCode: 'no_response' })).toBe('Chờ xét thợ không phản hồi');
    expect(label({ needsActionReason: 'no_show', declineReasonCode: 'no_show' })).toBe('Chờ xét thợ không đến');
    expect(label({ status: 'awaiting_customer', customerResponse: 'agreed', needsActionReason: 'customer_agreed' })).toBe('Khách đồng ý – chờ đóng');
    expect(label({ status: 'disputed', needsActionReason: 'disputed' })).toBe('Khách phản đối – chờ xem xét');
    expect(label({ status: 'inspected', needsActionReason: 'inspected' })).toBe('Chờ duyệt kết luận');
    expect(label({ status: 'in_progress', needsActionReason: 'unfixable' })).toBe('Thợ báo không sửa được – chờ giao thợ khác');
    expect(label({ technician: null, needsActionReason: 'no_technician' })).toBe('Chưa có kỹ thuật viên – chờ giao');
    expect(label({ status: 'accepted', needsActionReason: 'technician_locked' })).toBe('Kỹ thuật viên bị khóa – chờ giao lại');
    const all = ['declined', 'no_response', 'no_show', 'customer_agreed', 'disputed', 'inspected', 'unfixable', 'no_technician', 'technician_locked']
      .map((reason) => label({ needsActionReason: reason, declineReasonCode: null }));
    expect(new Set(all).size).toBe(all.length);
  });

  it('tells where a claim is when nothing waits for the manager', () => {
    const label = (extra: Record<string, unknown>) => managerClaimDisplayMeta({ ...base, needsActionReason: null, ...extra } as never).label;
    expect(label({ status: 'accepted', visit: { status: 'scheduled' } })).toBe('Kỹ thuật viên đã nhận');
    expect(label({ status: 'accepted', visit: { status: 'checked_in' } })).toBe('Đã đến nơi – đang kiểm tra');
    // The customer agreed and the claim closes by itself: not "chờ đóng".
    expect(label({ status: 'awaiting_customer', customerResponse: 'agreed', awaitingPrompt: 'completion' })).toBe('Khách đã đồng ý');
    expect(label({ status: 'resolved', declineReview: 'pending' })).toBe('Đã hoàn tất bảo hành');
  });

  it('on an older server without the reason, reads the review from its code: a refusal is never "không phản hồi"', () => {
    const label = (extra: Record<string, unknown>) => managerClaimDisplayMeta({ ...base, declineReview: 'pending', ...extra } as never).label;
    expect(label({ declineReasonCode: 'busy' })).toBe('Chờ xét thợ từ chối (bận)');
    expect(label({ declineReasonCode: 'out_of_area' })).toBe('Chờ xét thợ từ chối (ngoài khu vực)');
    expect(label({ declineReasonCode: 'no_response' })).toBe('Chờ xét thợ không phản hồi');
    expect(label({ declineReasonCode: 'no_show' })).toBe('Chờ xét thợ không đến');
    expect(label({ declineReasonCode: null, noShowFlaggedAt: '2026-11-03T00:00:00.000Z' })).toBe('Chờ xét thợ không đến');
    for (const code of ['busy', 'sick', 'on_leave', 'out_of_area', 'other', null]) {
      expect(label({ declineReasonCode: code })).not.toContain('không phản hồi');
    }
  });

  it('builds the wait chip from the start of the wait, or says it counts from the submission', () => {
    const now = Date.parse('2026-12-24T10:00:00.000Z');
    const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
    expect(managerWaitLabel({ status: 'submitted', needsAction: true, needsActionReason: 'declined', declineReasonCode: 'busy', needsActionSince: hoursAgo(3), submittedAt: hoursAgo(80) }, now)).toBe('Chờ xét thợ từ chối · 3 giờ');
    expect(managerWaitLabel({ status: 'inspected', needsAction: true, needsActionReason: 'inspected', needsActionSince: hoursAgo(72), submittedAt: hoursAgo(100) }, now)).toBe('Chờ duyệt kết luận · 3 ngày');
    expect(managerWaitLabel({ status: 'awaiting_customer', needsAction: true, needsActionReason: 'customer_agreed', needsActionSince: hoursAgo(0.2) }, now)).toBe('Chờ đóng yêu cầu · dưới 1 giờ');
    expect(managerWaitLabel({ status: 'inspected', needsAction: true, submittedAt: hoursAgo(5) }, now)).toBe('Gửi cách đây 5 giờ');
    // The server counts these two from the submission (no lock time is stored), and the chip says so.
    expect(managerWaitLabel({ status: 'accepted', needsAction: true, needsActionReason: 'technician_locked', needsActionSince: hoursAgo(50), submittedAt: hoursAgo(50) }, now)).toBe('Chờ giao lại kỹ thuật viên · gửi cách đây 2 ngày');
    expect(managerWaitLabel({ status: 'submitted', needsAction: true, needsActionReason: 'no_technician', needsActionSince: hoursAgo(4), submittedAt: hoursAgo(4) }, now)).toBe('Chờ giao kỹ thuật viên · gửi cách đây 4 giờ');
    expect(managerWaitLabel({ status: 'inspected', needsAction: false, needsActionSince: hoursAgo(5) }, now)).toBe('');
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
