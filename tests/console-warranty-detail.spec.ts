import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const ordersMock = vi.hoisted(() => ({ getEvidence: vi.fn() }));
const liveRead = vi.hoisted(() => ({ refresh: null as null | (() => unknown) }));
vi.mock('../src/api/orders.api', async (original) => ({ ...(await original<typeof import('../src/api/orders.api')>()), ordersApi: ordersMock }));
vi.mock('../src/composables/useLiveOrderRefresh', () => ({ useLiveOrderRefresh: (_kinds: unknown, refresh: () => unknown) => { liveRead.refresh = refresh; } }));
vi.mock('../src/api/parts-catalog.api', () => ({ partsCatalogApi: { getCatalog: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRoute: () => ({ params: { id: 'claim-1' } }),
  useRouter: () => ({ push: vi.fn() }),
}));

import type { WarrantyClaimDetail } from '../src/api/warranty-claims.api';
import ConsoleWarrantyDetailPage from '../src/pages/console/ConsoleWarrantyDetailPage.vue';
import { useAuthStore } from '../src/stores/auth.store';

const claim = (overrides: Record<string, unknown> = {}, detail: Record<string, unknown> = {}): WarrantyClaimDetail => ({
  id: 'claim-1', serviceOrderId: 'order-1', warrantyCoverageId: 'cov-1', status: 'inspected',
  description: 'Máy giặt lại không vắt được sau ba ngày', evidenceRefs: ['https://cdn.test/c.jpg'],
  submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null,
  submittedAt: '2026-10-31T08:00:00.000Z', resolvedAt: null,
  technician: { id: 'tech-2', fullName: 'Thợ Hai' },
  order: { id: 'order-1', code: 'SO-1', bookingId: 'b-1', serviceName: 'Sửa máy giặt', addressSummary: '12 Lê Lợi, Quận 1', customerName: 'Khách A', customerPhone: '0911222333' },
  coverage: { id: 'cov-1', itemDescription: 'Board X', expiresAt: '2027-01-20T00:00:00.000Z' },
  visit: null,
  declineReview: null, declineReasonCode: null, outcomeCode: null, refundAmount: null, noShowFlaggedAt: null,
  detail: {
    decision: { finalResult: null, finalReasonCode: null, smOverrodeProposal: false, reviewedBy: null, reviewedAt: null, customerRespondedAt: null, awaitingSince: null, escalatedSupportCaseId: null },
    declined: null,
    originalJob: {
      completedAt: '2026-10-20T08:00:00.000Z', paymentStatus: 'paid', laborTotal: 300000, partsTotal: 700000, grandTotal: 1000000, laborWarrantyDays: 30,
      technicians: [{ id: 'tech-1', fullName: 'Thợ Một', assignedAt: '2026-10-19T08:00:00.000Z', isActive: true }],
      lines: [
        { id: 'line-1', type: 'labor', description: 'Công thay bo mạch', quantity: 1, unitPrice: 300000, lineTotal: 300000, warrantyDays: 30, partSource: null, partWarrantyOption: null, covered: false },
        { id: 'line-2', type: 'parts_equipment', description: 'Board X', quantity: 1, unitPrice: 700000, lineTotal: 700000, warrantyDays: 90, partSource: 'fixhome', partWarrantyOption: 'included', covered: true, faulty: true },
      ],
    },
    coverage: { id: 'cov-1', startsAt: '2026-10-20T08:00:00.000Z', expiresAt: '2027-01-20T00:00:00.000Z', warrantyDays: 90, status: 'active' },
    visits: [{
      id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: '2026-11-01T02:00:00.000Z', proposedResult: 'covered_part',
      notCoveredReasonCode: null, findings: 'Bo mạch cháy ở chân cắm', evidenceRefs: ['https://cdn.test/v.jpg'],
      reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null, technician: { id: 'tech-2', fullName: 'Thợ Hai' },
    }],
    partRequest: null,
    otherClaims: [],
    ...detail,
  },
  ...overrides,
}) as WarrantyClaimDetail;

const routerStub = { 'router-link': { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : \'\'"><slot /></a>' } };
const stubs = { ...routerStub, FhMoney: { props: ['amount'], template: '<span data-money>{{ amount }}</span>' } };

const mountPage = async (data: WarrantyClaimDetail | Error, role = 'service_manager', permissions = ['support:read_all', 'support:resolve', 'order:read_related']) => {
  setActivePinia(createPinia());
  useAuthStore().setAuth('token', { id: 'u1', fullName: 'Quản lý', email: 'sm@test.vn', role, permissions } as never);
  if (data instanceof Error) apiClientMock.get.mockRejectedValueOnce(data);
  else apiClientMock.get.mockResolvedValueOnce({ data: { data } });
  const wrapper = mount(ConsoleWarrantyDetailPage, { global: { stubs } });
  await flushPromises();
  return wrapper;
};
const button = (wrapper: ReturnType<typeof mount>, label: string) => wrapper.findAll('button').find((b) => b.text() === label);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
  ordersMock.getEvidence.mockResolvedValue([{ id: 'e1', type: 'before', mediaUrl: 'https://cdn.test/before.jpg' }, { id: 'e2', type: 'additional', mediaUrl: 'https://cdn.test/x.jpg' }]);
});

describe('service manager warranty claim page', () => {
  it('loads the full claim and shows what is needed to judge it', async () => {
    const wrapper = await mountPage(claim());

    expect(wrapper.find('[data-testid="warranty-detail-missing"]').exists()).toBe(false);
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-manager/warranty-claims/claim-1', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      signal: expect.any(AbortSignal),
      staffKycScoped: true,
    }));
    const text = wrapper.text();
    for (const expected of ['Board X', '#SO-1', 'Máy giặt lại không vắt được', '0911222333', '12 Lê Lợi, Quận 1', 'Thợ Hai',
      'Thợ Một', 'Đã thanh toán', '90 ngày', 'Công thay bo mạch', 'Bo mạch cháy ở chân cắm', 'Được xử lý miễn phí: lỗi do linh kiện']) {
      expect(text).toContain(expected);
    }
  });

  it('marks the invoice line the customer is claiming on and shows the money', async () => {
    const wrapper = await mountPage(claim());
    expect(wrapper.get('[data-testid="warranty-line-line-2"]').text()).toContain('Kỹ thuật viên báo hỏng');
    expect(wrapper.get('[data-testid="warranty-line-line-1"]').text()).not.toContain('Kỹ thuật viên báo hỏng');
    expect(wrapper.get('[data-testid="warranty-line-line-2"]').text()).toContain('FixHome');
    expect(wrapper.findAll('[data-money]').map((m) => m.text())).toEqual(expect.arrayContaining(['700000', '1000000']));
  });

  it('shows only the before and after photos of the original job', async () => {
    const wrapper = await mountPage(claim());
    const photos = wrapper.findAll('img[alt$="khi sửa"]');
    expect(photos).toHaveLength(1);
    expect(photos[0].attributes('src')).toBe('https://cdn.test/before.jpg');
  });

  it('shows who decided, that the manager changed the technician proposal, and the customer reply', async () => {
    const wrapper = await mountPage(claim({ status: 'awaiting_customer', customerResponse: 'agreed' }, {
      decision: { finalResult: 'covered_workmanship', finalReasonCode: null, smOverrodeProposal: true, reviewedBy: { id: 'sm-1', fullName: 'Quản lý B' }, reviewedAt: '2026-11-02T01:00:00.000Z', customerRespondedAt: '2026-11-03T01:00:00.000Z', awaitingSince: null, escalatedSupportCaseId: null },
    }));
    const text = wrapper.text();
    expect(text).toContain('Quản lý B');
    expect(text).toContain('Được bảo hành: lỗi do công sửa chữa');
    expect(text).toContain('đã đổi kết luận so với đề xuất');
    expect(text).toContain('Đồng ý');
  });

  it('shows who declined and why, and that a manager still has to judge it', async () => {
    const wrapper = await mountPage(claim({ status: 'submitted', technician: null, declineReview: 'pending' }, {
      declined: { by: { id: 'tech-9', fullName: 'Thợ Chín' }, at: '2026-11-01T01:00:00.000Z', reasonCode: 'busy', note: 'Tuần này kẹt lịch' },
    }));
    const text = wrapper.text();
    expect(text).toContain('Thợ Chín');
    expect(text).toContain('Tuần này kẹt lịch');
    // SM UAT L05: a busy technician refused; that is never "không phản hồi".
    expect(text).toContain('cần xét kỹ thuật viên từ chối (bận)');
    expect(text).not.toContain('không phản hồi');
    expect(button(wrapper, 'Xét thợ từ chối')).toBeTruthy();
  });

  describe('SM UAT L05: the review button and banner use the queue reason source', () => {
    it.each([
      ['busy', 'declined', 'Xét thợ từ chối', 'cần xét kỹ thuật viên từ chối (bận)'],
      ['on_leave', 'declined', 'Xét thợ từ chối', 'cần xét kỹ thuật viên từ chối (nghỉ phép)'],
      ['out_of_area', 'declined', 'Xét thợ từ chối', 'cần xét kỹ thuật viên từ chối (ngoài khu vực)'],
      ['other', 'declined', 'Xét thợ từ chối', 'cần xét kỹ thuật viên từ chối (lý do khác)'],
      ['no_response', 'no_response', 'Xét không phản hồi', 'cần xét kỹ thuật viên không phản hồi'],
      ['no_show', 'no_show', 'Xét không đến', 'cần xét kỹ thuật viên không đến'],
    ])('%s (%s)', async (code, reason, label, banner) => {
      const wrapper = await mountPage(claim({ status: code === 'no_show' ? 'accepted' : 'submitted', declineReview: 'pending', declineReasonCode: code, needsActionReason: reason }));
      expect(button(wrapper, label)).toBeTruthy();
      expect(wrapper.text()).toContain(banner);
      if (reason === 'declined') expect(wrapper.text()).not.toContain('không phản hồi');
    });

    it('reads the reason code when the server sends no rule (older server), never the no-show flag alone', async () => {
      const refusal = await mountPage(claim({ status: 'accepted', declineReview: 'pending', declineReasonCode: 'on_leave' }));
      expect(button(refusal, 'Xét thợ từ chối')).toBeTruthy();
      const missed = await mountPage(claim({ status: 'submitted', declineReview: 'pending', declineReasonCode: 'no_response' }));
      expect(button(missed, 'Xét không phản hồi')).toBeTruthy();
      const noShow = await mountPage(claim({ status: 'accepted', declineReview: 'pending', declineReasonCode: null, noShowFlaggedAt: '2026-11-03T00:00:00.000Z' }));
      expect(button(noShow, 'Xét không đến')).toBeTruthy();
    });
  });

  it('offers the next decision for the state of the claim, to a service manager only', async () => {
    const approve = await mountPage(claim({ status: 'inspected' }));
    expect(button(approve, 'Duyệt kết luận')).toBeTruthy();

    const close = await mountPage(claim({ status: 'in_progress' }));
    expect(button(close, 'Đóng yêu cầu')).toBeTruthy();

    // The technician who did the order handles its warranty: a manager cannot hand it to someone else.
    const assign = await mountPage(claim({ status: 'submitted', technician: null }));
    expect(button(assign, 'Phân công kỹ thuật viên')).toBeUndefined();
    expect(button(assign, 'Phân công lại')).toBeUndefined();

    const done = await mountPage(claim({ status: 'rejected' }));
    expect(done.findAll('button').filter((b) => ['Duyệt kết luận', 'Đóng yêu cầu'].includes(b.text()))).toHaveLength(0);

    const admin = await mountPage(claim({ status: 'inspected' }), 'admin');
    expect(button(admin, 'Duyệt kết luận')).toBeUndefined();
    expect(admin.text()).toContain('Chỉ xem');
  });

  it('opens the decision form from the header and reloads the claim after it', async () => {
    const proposed = { id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: null, proposedResult: 'covered_part', notCoveredReasonCode: null, findings: 'Nứt', evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null };
    const wrapper = await mountPage(claim({ status: 'inspected', visit: proposed }));
    await button(wrapper, 'Duyệt kết luận')!.trigger('click');
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'in_progress' }) } });
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim({ status: 'in_progress' }) } });
    await wrapper.findAll('[role="dialog"] button').at(-1)!.trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledWith('/service-manager/warranty-claims/claim-1/approve', {}, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      signal: expect.any(AbortSignal),
      staffKycScoped: true,
    }));
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Đã ghi nhận quyết định');
  });

  it('still shows the claim when the server sends no detail block yet, instead of a blank page', async () => {
    const withoutDetail: Record<string, unknown> = { ...claim() };
    delete withoutDetail.detail;
    const wrapper = await mountPage(withoutDetail as unknown as WarrantyClaimDetail);
    expect(wrapper.text()).toContain('Máy giặt lại không vắt được');
    expect(wrapper.text()).toContain('Sửa máy giặt');
    // Blocks that would only be empty because the data did not arrive are not shown as if they were data.
    expect(wrapper.find('[data-testid="warranty-detail-missing"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Chưa có kỹ thuật viên nào từ chối hoặc vắng mặt.');
    expect(wrapper.text()).not.toContain('Chưa có kỹ thuật viên nhận và hẹn kiểm tra.');
    expect(wrapper.text()).not.toContain('Không tìm thấy hạng mục bảo hành.');
  });

  it('says who has to act next and builds the history only from recorded moments', async () => {
    const wrapper = await mountPage(claim());
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).toContain('Quản lý dịch vụ cần duyệt kết luận');
    expect(wrapper.get('[data-testid="warranty-proposal-card"]').text()).toContain('Bo mạch cháy ở chân cắm');
    expect(wrapper.get('[data-testid="warranty-technician-card"]').text()).toContain('Thợ Hai');
    const text = wrapper.text();
    expect(text).not.toContain('Xác minh bảo hành');
    expect(text).not.toContain('Phân công kỹ thuật viên');
  });

  it('shows the decision card and the customer reply once they exist', async () => {
    const wrapper = await mountPage(claim({ status: 'awaiting_customer', customerResponse: 'agreed', resolutionNotes: 'Đã thay bo mạch mới' }, {
      decision: { finalResult: 'covered_part', finalReasonCode: null, smOverrodeProposal: false, reviewedBy: { id: 'sm-1', fullName: 'Quản lý B' }, reviewedAt: '2026-11-02T01:00:00.000Z', customerRespondedAt: '2026-11-03T01:00:00.000Z', awaitingSince: null, escalatedSupportCaseId: null },
    }));
    expect(wrapper.get('[data-testid="warranty-decision-card"]').text()).toContain('Quản lý B');
    expect(wrapper.get('[data-testid="warranty-decision-card"]').text()).toContain('Đã thay bo mạch mới');
    expect(wrapper.get('[data-testid="warranty-outcome-card"]').text()).toContain('Đồng ý');
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).toContain('chờ quản lý dịch vụ đóng');
  });

  it('shows the part the technician named, not the item the claim was filed against', async () => {
    const base = claim();
    const lines = [...base.detail.originalJob.lines.map((l) => ({ ...l, faulty: false })), { ...base.detail.originalJob.lines[1], id: 'line-3', description: 'Cầu dao 16A', faulty: true }];
    const wrapper = await mountPage(claim({}, { originalJob: { ...base.detail.originalJob, lines } }));
    const list = wrapper.get('[data-testid="warranty-lines"]').text();
    expect(list).toMatch(/Cầu dao 16A[\s\S]*Bị lỗi/);
    expect(wrapper.find('[data-testid="warranty-claimed-part"]').exists()).toBe(false);
    expect(list).not.toMatch(/Board X[\s\S]{0,20}Bị lỗi/);
    const none = await mountPage(claim({}, { originalJob: { ...base.detail.originalJob, lines: base.detail.originalJob.lines.map((l) => ({ ...l, faulty: false })) } }));
    expect(none.get('[data-testid="warranty-claimed-part"]').text()).toContain('Chưa xác định');
  });

  it('shows the reason the technician gave for each faulty part', async () => {
    const wrapper = await mountPage(claim({
      originalPartRecords: [{ id: 'part-1', name: 'Bơm nước', brandModel: 'PX-2', quantity: 1, status: 'installed', serial: null, noSerial: true }],
      visit: { ...claim().visit!, id: 'v1', status: 'inspected', proposedResult: 'covered_part', findings: 'Chung', lineFindings: [{ kind: 'part', id: 'part-1', reason: 'Bơm bị rò nước ở gioăng', evidenceRefs: [] }] } as never,
    }));
    const row = wrapper.get('[data-testid="warranty-line-finding"]').text();
    expect(row).toContain('Bơm nước');
    expect(row).toContain('Bơm bị rò nước ở gioăng');
  });

  it('shows what was redone for each faulty labour line', async () => {
    const base = claim();
    const lineId = base.detail.originalJob.lines[0].id;
    const wrapper = await mountPage(claim({
      visit: { ...base.visit!, id: 'v1', status: 'completed', proposedResult: 'covered_workmanship', reServiceNotes: 'Siết lại mối nối', lineCompletions: [{ id: lineId, notes: 'Siết lại mối nối', evidenceRefs: [] }] } as never,
    }));
    const row = wrapper.get('[data-testid="warranty-line-completion"]').text();
    expect(row).toContain('Siết lại mối nối');
  });

  it('renders saved original part and inspection observations without turning suggestions into decisions', async () => {
    const wrapper = await mountPage(claim({
      originalPartRecords: [{ id: 'part-1', name: 'Bơm nước', brandModel: 'PX-2', quantity: 1, status: 'installed', serial: 'SN-OLD', noSerial: false }],
      partChecks: [{ declarationId: 'part-1', sealStatus: 'broken', observedSerial: 'SN-NEW', serialMatches: false, photoRef: 'legacy-private-url' }],
      partSuggestion: { result: 'not_covered', reasonCode: 'third_party_repair' },
    }));
    const observations = wrapper.get('[data-testid="warranty-part-observations"]');
    expect(observations.text()).toContain('SN-OLD');
    expect(observations.text()).toContain('SN-NEW');
    expect(observations.text()).toContain('Bị rách');
    expect(observations.text()).toContain('Không khớp');
    expect(observations.text()).toContain('đây không phải kết luận trách nhiệm');
    expect(wrapper.find('img[src="legacy-private-url"]').exists()).toBe(false);
  });

  it('lists every warranty line of the order with its standing, marks the faulty ones, and merges the two cards', async () => {
    const FUTURE = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const base = claim();
    const wrapper = await mountPage(claim({
      order: {
        ...base.order,
        warrantyLines: [
          { id: 'cov-labor', kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2020-01-01T00:00:00Z', status: 'expired', eligible: true },
          { id: 'cov-part', kind: 'part', name: 'Bạc đạn quạt trần', invoiceItemId: 'it-1', quantity: 1, warrantyDays: 90, expiresAt: FUTURE, status: 'active', eligible: true },
        ],
      } as never,
      coveredCoverages: [{ id: 'cov-part', itemDescription: 'Bạc đạn quạt trần', expiresAt: FUTURE }],
    }));
    const list = wrapper.get('[data-testid="warranty-lines"]').text();
    expect(list).toMatch(/Bạc đạn quạt trần[\s\S]*Bị lỗi/);
    expect(list).toContain('Còn bảo hành đến');
    expect(list).toContain('Đã hết hạn');
    expect(wrapper.text()).toContain('Bảo hành của đơn này');
    expect(wrapper.text()).not.toContain('Kết cục');
  });

  it('shows a retryable error when the claim cannot be loaded', async () => {
    const wrapper = await mountPage(Object.assign(new Error('x'), { response: { status: 500, data: { message: 'Lỗi máy chủ.' } } }));
    // A 5xx never shows the server wording (PO 22/11/2026).
    expect(wrapper.text()).not.toContain('Lỗi máy chủ.');
    expect(wrapper.text()).toContain('Không thể tải yêu cầu bảo hành');
  });

  it('clears the current detail when a quiet scoped refresh is denied', async () => {
    const wrapper = await mountPage(claim());
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 403 } });
    await liveRead.refresh?.();
    await flushPromises();
    expect(wrapper.text()).not.toContain('SO-1');
    expect(wrapper.text()).toContain('Bạn không có quyền xem yêu cầu bảo hành');
  });

  it('keeps the support claim when only original order photos are forbidden', async () => {
    ordersMock.getEvidence.mockRejectedValueOnce({ response: { status: 403 } });
    const wrapper = await mountPage(claim());
    await flushPromises();
    expect(wrapper.text()).toContain('SO-1');
    expect(wrapper.text()).toContain('Máy giặt lại không vắt được');
  });

  it('does not request order photos when the reader has no order-related permission', async () => {
    const wrapper = await mountPage(claim(), 'service_manager', ['support:read_all', 'support:resolve']);
    await flushPromises();
    expect(ordersMock.getEvidence).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('SO-1');
  });

  it('loads and renders manager field proof card when visit.proof.proofRequired is true', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/service-manager/warranty-claims/claim-1') {
        return {
          data: {
            data: claim({
              visit: {
                id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: '2026-11-28T08:15:00.000Z',
                proposedResult: 'covered_part', notCoveredReasonCode: null, findings: 'Bo mạch cháy',
                evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null,
                proof: {
                  proofRequired: true, enRouteAt: '2026-11-28T08:00:00.000Z', departAvailableAt: null,
                  arrivalVerifiedAt: '2026-11-28T08:14:00.000Z', arrivalResult: 'valid', distanceMeters: 42,
                  faceStatus: 'approved', faceClearedAt: '2026-11-28T08:15:00.000Z',
                  beforeCount: 1, afterCount: 0, completeDistanceMeters: null,
                },
              },
            }),
          },
        };
      }
      if (url === '/service-manager/warranty-claims/claim-1/evidence') {
        return { data: { data: [{ id: 'e1', type: 'before', url: 'https://signed.test/before-site.jpg', capturedAt: '2026-11-28T08:16:00.000Z', note: null }] } };
      }
      return { data: { data: [] } };
    });
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'u1', fullName: 'Quản lý', email: 'sm@test.vn', role: 'service_manager', permissions: ['support:read_all', 'support:resolve', 'order:read_related'] } as never);
    const wrapper = mount(ConsoleWarrantyDetailPage, { global: { stubs } });
    await flushPromises();
    const card = wrapper.get('[data-testid="warranty-proof-card"]');
    expect(card.text()).toContain('cách 42 m');
    expect(card.text()).toContain('Đã xác minh');
    expect(card.find('img[src="https://signed.test/before-site.jpg"]').exists()).toBe(true);
  });

  it('omits the "Bảo hành" step when the claim is rejected as not covered', async () => {
    const base = claim();
    const wrapper = await mountPage(
      claim(
        {
          status: 'rejected',
          customerResponse: 'agreed',
          resolvedAt: '2026-11-29T03:00:00.000Z',
          visit: { ...base.visit!, completedAt: null, proposedResult: 'not_covered', notCoveredReasonCode: 'customer_misuse' },
        },
        {
          decision: { ...base.detail.decision, finalResult: 'not_covered', reviewedAt: '2026-11-29T02:30:00.000Z', customerRespondedAt: '2026-11-29T02:55:00.000Z' },
        },
      ),
    );
    const items = wrapper.findAll('ol[aria-label="Tiến trình yêu cầu"] li');
    const labels = items.map((li) => li.text());
    expect(labels).toEqual(['Gửi yêu cầu', 'Kỹ thuật viên nhận', 'Kiểm tra', 'Duyệt kết luận', 'Khách xác nhận', 'Không bảo hành']);
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).toContain('Kết quả');
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).not.toContain('Bước tiếp theo');
  });

  it('omits skipped intermediate steps when rejected directly before technician visit or customer response', async () => {
    const base = claim();
    const wrapper = await mountPage(
      claim(
        {
          status: 'rejected',
          customerResponse: null,
          resolvedAt: '2026-11-29T03:00:00.000Z',
          visit: null,
        },
        {
          visits: [],
          decision: {
            ...base.detail.decision,
            finalResult: 'not_covered',
            finalReasonCode: 'customer_misuse',
            reviewedBy: { id: 'sm-1', fullName: 'Quản lý B' },
            reviewedAt: '2026-11-29T02:30:00.000Z',
            customerRespondedAt: null,
          },
        },
      ),
    );
    const items = wrapper.findAll('ol[aria-label="Tiến trình yêu cầu"] li');
    expect(items.map((li) => li.text())).toEqual(['Gửi yêu cầu', 'Duyệt kết luận', 'Không bảo hành']);
    expect(items.every((li) => li.attributes('aria-current') !== 'step')).toBe(true);
  });

  describe('F04: field proof photos on the page', () => {
    const proofClaim = () => claim({
      visit: {
        id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: null, proposedResult: 'covered_part', notCoveredReasonCode: null,
        findings: 'Bo mạch cháy', evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null,
        proof: { proofRequired: true, enRouteAt: null, departAvailableAt: null, arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null, faceStatus: null, faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null },
      },
    });
    const mountWithEvidence = async (evidence: () => Promise<unknown>) => {
      apiClientMock.get.mockImplementation(async (url: string) => {
        if (url === '/service-manager/warranty-claims/claim-1') return { data: { data: proofClaim() } };
        if (url === '/service-manager/warranty-claims/claim-1/evidence') return evidence();
        return { data: { data: [] } };
      });
      setActivePinia(createPinia());
      useAuthStore().setAuth('token', { id: 'u1', fullName: 'Quản lý', email: 'sm@test.vn', role: 'service_manager', permissions: ['support:read_all', 'support:resolve', 'order:read_related'] } as never);
      const wrapper = mount(ConsoleWarrantyDetailPage, { global: { stubs } });
      await flushPromises();
      return wrapper;
    };

    it('says the technician sent no photo when the list is empty', async () => {
      const wrapper = await mountWithEvidence(async () => ({ data: { data: [] } }));
      expect(wrapper.get('[data-testid="warranty-proof-empty"]').text()).toContain('chưa gửi ảnh minh chứng');
      expect(wrapper.find('[data-testid="warranty-proof-error"]').exists()).toBe(false);
    });

    it('says the photos did not load, apart from no photo, and reads again on "Thử lại"', async () => {
      let fail = true;
      const wrapper = await mountWithEvidence(async () => {
        if (fail) throw Object.assign(new Error('down'), { response: { status: 500 } });
        return { data: { data: [{ id: 'e1', type: 'after', url: 'https://signed.test/after.jpg', capturedAt: '', note: null }] } };
      });
      const failed = wrapper.get('[data-testid="warranty-proof-error"]');
      expect(wrapper.find('[data-testid="warranty-proof-empty"]').exists()).toBe(false);
      fail = false;
      await failed.get('button').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="warranty-proof-error"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="warranty-proof-card"]').find('img[src="https://signed.test/after.jpg"]').exists()).toBe(true);
    });
  });
});

describe('A-NEW-03 (30/12/2026): the reason of a technician the claim was handed away from', () => {
  const declined = { by: { id: 'tech-9', fullName: 'Thợ Chín' }, at: '2026-11-01T01:00:00.000Z', reasonCode: 'busy', note: 'Tuần này kẹt lịch' };
  const carried = (overrides: Record<string, unknown> = {}) => claim(
    { status: 'inspected', declineReview: 'pending', declineReasonCode: 'busy', declineNote: 'Tuần này kẹt lịch', handoverCount: 1, needsActionReason: 'inspected', ...overrides }, { declined },
  );
  const LABEL = 'Xét lý do của Thợ Chín';
  const judge = async (wrapper: ReturnType<typeof mount>, label: string, valid = true) => {
    await button(wrapper, label)!.trigger('click');
    const modal = wrapper.findComponent({ name: 'WarrantyDecisionModal' });
    const text = modal.text();
    await modal.findAll('input[name="warranty-review"]')[valid ? 0 : 1]!.setValue(true);
    await modal.get('#warranty-review-note').setValue('Đã gọi xác nhận với thợ.');
    await modal.findAll('button').find((b) => b.text() === 'Xác nhận')!.trigger('click');
    await flushPromises();
    return text;
  };

  it.each(['resolved', 'rejected'])('can still be judged on a %s claim, for that person', async (status) => {
    const wrapper = await mountPage(carried({ status, needsActionReason: null }));
    const block = wrapper.get('[data-testid="warranty-former-decline"]').text();
    expect(block).toContain('Thợ Chín');
    expect(block).toContain('kỹ thuật viên trước');
    expect(block).toContain('Tuần này kẹt lịch');
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status }) } });
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim({ status, handoverCount: 1 }) } });
    const modal = await judge(wrapper, LABEL);
    expect(modal).toContain('Lý do của Thợ Chín (kỹ thuật viên trước)');
    expect(modal).not.toContain('khách chọn lại buổi hẹn với kỹ thuật viên này');
    expect(apiClientMock.post).toHaveBeenCalledWith('/service-manager/warranty-claims/claim-1/review-decline',
      { valid: true, note: 'Đã gọi xác nhận với thợ.', technicianId: 'tech-9' }, expect.anything());
    expect(wrapper.find('[data-testid="warranty-former-decline"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stands beside what the open claim itself waits for, and judging it does not offer a handover', async () => {
    const wrapper = await mountPage(carried());
    expect(button(wrapper, 'Duyệt kết luận')).toBeTruthy();
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).toContain('cần duyệt kết luận');
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim() } });
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted', declineReview: 'invalid', handoverCount: 1 }) } });
    await judge(wrapper, LABEL, false);
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ valid: false, technicianId: 'tech-9' });
    expect(wrapper.findComponent({ name: 'WarrantyDecisionModal' }).props('mode')).toBeNull();
    wrapper.unmount();
  });

  it('sends the current technician too when the reason is theirs', async () => {
    const wrapper = await mountPage(claim({ status: 'accepted', technician: { id: 'tech-9', fullName: 'Thợ Chín' }, declineReview: 'pending', declineReasonCode: 'busy' }, { declined }));
    expect(wrapper.find('[data-testid="warranty-former-decline"]').exists()).toBe(false);
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim() } });
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim() } });
    const modal = await judge(wrapper, 'Xét thợ từ chối');
    expect(modal).toContain('khách chọn lại buổi hẹn với kỹ thuật viên này');
    expect(apiClientMock.post.mock.calls[0][1]).toMatchObject({ technicianId: 'tech-9' });
    wrapper.unmount();
  });

  it.each(['no_response', 'no_show', 'busy'])('offers no review of the current technician\'s own %s on a closed claim, even after a handover', async (reasonCode) => {
    const wrapper = await mountPage(claim(
      { status: 'resolved', technician: { id: 'tech-9', fullName: 'Thợ Chín' }, declineReview: 'pending', declineReasonCode: reasonCode, handoverCount: 1, needsActionReason: null },
      { declined: { ...declined, reasonCode, note: null } },
    ));
    expect(wrapper.find('[data-testid="warranty-former-decline"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Xét ');
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).not.toContain('cần xét');
    wrapper.unmount();
  });

  it.each([
    ['no_response', 'Kỹ thuật viên không phản hồi yêu cầu đúng hạn'],
    ['no_show', 'Kỹ thuật viên đã nhận nhưng chưa xác nhận đã đến đúng hạn'],
  ])('says %s in the words of the review dialog, never "Khác" or a refusal', async (reasonCode, words) => {
    const wrapper = await mountPage(claim(
      { status: 'inspected', declineReview: 'pending', declineReasonCode: reasonCode, declineNote: null, handoverCount: 1, needsActionReason: 'inspected' },
      { declined: { ...declined, reasonCode, note: null } },
    ));
    expect(wrapper.get('[data-testid="warranty-former-decline"]').text()).toContain(words);
    expect(wrapper.text()).not.toMatch(/Khác(?!h)/);
    expect(wrapper.text()).not.toContain('không nhận yêu cầu');
    await button(wrapper, LABEL)!.trigger('click');
    expect(wrapper.findComponent({ name: 'WarrantyDecisionModal' }).text()).toContain(words);
    wrapper.unmount();
  });

  it('offers nothing on a closed claim never handed over, nor to someone who only reads', async () => {
    const closed = await mountPage(claim({ status: 'resolved', technician: { id: 'tech-9', fullName: 'Thợ Chín' }, declineReview: 'pending', declineReasonCode: 'busy', handoverCount: 0 }, { declined }));
    expect(closed.text()).not.toContain('Xét ');
    closed.unmount();
    const reader = await mountPage(carried({ status: 'resolved' }), 'service_manager', ['support:read_all']);
    expect(reader.get('[data-testid="warranty-former-decline"]').text()).toContain('Thợ Chín');
    expect(button(reader, LABEL)).toBeUndefined();
    reader.unmount();
  });
});
