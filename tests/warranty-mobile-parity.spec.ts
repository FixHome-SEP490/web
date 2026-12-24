import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/services/live-updates', async (original) => ({
  ...(await original<typeof import('../src/services/live-updates')>()),
  onOrderChange: () => () => {},
  onResync: () => () => {},
  whileOffline: () => () => {},
  onWarrantyLocation: () => () => {},
}));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const mediaMock = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../src/api/media.api', () => ({
  mediaApi: mediaMock,
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
}));
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ params: { id: 'claim-1' } }),
}));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn() }) }));

import type { WarrantyClaimView } from '../src/api/orders.api';
import type { StaffWarrantyClaim } from '../src/api/warranty-claims.api';
import WarrantyClaimCard from '../src/components/customer/WarrantyClaimCard.vue';
import TechnicianWarrantyDetailPage from '../src/pages/technician/TechnicianWarrantyDetailPage.vue';
import TechnicianWarrantyReportModal from '../src/components/technician/TechnicianWarrantyReportModal.vue';
import { createTestQueryClient, installQueryClient } from './support/query-client';

const part = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, source: 'technician_supplied', status: 'installed', warrantyDays: 90, installedAt: '2030-01-01T00:00:00.000Z', ...extra,
});
const coverage = { id: 'cov-1', itemType: 'labor', itemDescription: 'Công thay vòi sen', warrantyDaysSnapshot: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'ACTIVE' };

const customerClaim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
  id: 'claim-1', serviceOrderId: 'order-1', warrantyCoverageId: null, coveredCoverageIds: ['cov-1'], status: 'awaiting_customer',
  description: 'Vòi nước lại rò rỉ', evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: 'conclusion',
  resolutionNotes: null, submittedAt: '2030-01-01T08:00:00.000Z', resolvedAt: null, technician: null,
  ...overrides,
});
const mountCard = (claim: WarrantyClaimView) => mount(WarrantyClaimCard, {
  props: { claim, coverages: [coverage] as never },
  global: { stubs: { MapTilerMap: true, Teleport: true } },
});

beforeEach(() => {
  vi.clearAllMocks();
  installQueryClient(createTestQueryClient());
});

describe('customer warranty card, same as the app', () => {
  it('shows each faulty line with its reason and photos, the seal checks and the both-faults title', () => {
    const wrapper = mountCard(customerClaim({
      originalPartRecords: [part('p-1', 'Van xả')],
      partChecks: [{ declarationId: 'p-1', sealStatus: 'broken', photoRef: 'https://cdn.test/seal.jpg' }],
      inspection: {
        result: 'covered_workmanship', reasonCode: null, findings: 'Chung chung', evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null,
        faultyPartIds: ['p-1'], checkedInAt: null, completedAt: null,
        lineFindings: [
          { kind: 'labor', id: 'cov-1', reason: 'Siết ren chưa đủ', evidenceRefs: ['https://cdn.test/l1.jpg'] },
          { kind: 'part', id: 'p-1', reason: 'Van nứt', evidenceRefs: [] },
        ],
      },
    }));
    const text = wrapper.get('[data-testid="claim-inspection"]').text();
    expect(text).toContain('Được bảo hành miễn phí: lỗi do công sửa chữa và linh kiện');
    expect(wrapper.get('[data-testid="claim-part-checks"]').text()).toContain('Tem bị rách, bóc');
    const findings = wrapper.findAll('[data-testid="claim-line-finding"]');
    expect(findings).toHaveLength(2);
    expect(findings[0].text()).toContain('Công thay vòi sen');
    expect(findings[0].text()).toContain('Siết ren chưa đủ');
    expect(findings[0].findAll('img')).toHaveLength(1);
    expect(findings[1].text()).toContain('Van xả');
    expect(findings[1].text()).toContain('Thợ bảo hành 90 ngày');
    expect(text).toContain('Bạn không phải trả thêm khi thợ xử lý lại.');
    // One card per faulty line replaces the old separate blocks and the shared diagnosis.
    expect(wrapper.find('[data-testid="claim-faulty-lines"]').exists()).toBe(false);
    expect(text).not.toContain('Chẩn đoán');
  });

  it('an older claim keeps the faulty parts block; installed parts are listed as warranted by the technician', () => {
    const wrapper = mountCard(customerClaim({
      originalPartRecords: [part('p-1', 'Van xả'), part('p-2', 'Ống mềm', { source: 'customer_supplied' })],
      replacedPartRecords: [part('p-3', 'Van xả mới', { warrantyClaimId: 'claim-1', replacesId: 'p-1' })],
      inspection: {
        result: 'covered_part', reasonCode: null, findings: null, evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null,
        faultyPartIds: ['p-1'], checkedInAt: null, completedAt: null,
      },
    }));
    expect(wrapper.get('[data-testid="claim-faulty-parts"]').text()).toContain('Van xả (Thợ bảo hành 90 ngày)');
    expect(wrapper.get('[data-testid="claim-replaced-parts"]').text()).toContain('Đã thay linh kiện: Van xả mới');
    const tech = wrapper.get('[data-testid="claim-tech-parts"]').text();
    expect(tech).toContain('Linh kiện (thợ bảo hành riêng)');
    expect(tech).toContain('Van xả mới');
    expect(tech).not.toContain('Ống mềm');
    expect(tech).toContain('Linh kiện do thợ bảo hành riêng. FixHome ghi lại để theo dõi.');
  });
});

const techClaim = (overrides: Partial<StaffWarrantyClaim> = {}): StaffWarrantyClaim => ({
  id: 'claim-1', serviceOrderId: 'order-1', warrantyCoverageId: null, status: 'awaiting_customer', description: 'Vòi nước lại rò rỉ',
  evidenceRefs: null, submittedAfterExpiry: false, customerResponse: 'agreed', awaitingPrompt: 'completion', resolutionNotes: null,
  submittedAt: '2030-01-01T08:00:00.000Z', resolvedAt: null, technician: { id: 'tech-1', fullName: 'Kỹ thuật viên A' },
  order: { id: 'order-1', code: 'SO-1', bookingId: 'b-1', serviceName: 'Sửa đường nước', addressSummary: '12 Lê Lợi', customerName: 'Khách A', customerPhone: '0911222333' },
  coverage: null,
  visit: {
    id: 'v1', status: 'completed', scheduledAt: null, checkedInAt: '2030-01-02T02:00:00.000Z', proposedResult: 'covered_workmanship',
    notCoveredReasonCode: null, findings: null, evidenceRefs: ['https://cdn.test/i.jpg'], faultyPartIds: null,
    lineFindings: [{ kind: 'labor', id: 'cov-1', reason: 'Siết ren chưa đủ', evidenceRefs: ['https://cdn.test/f.jpg'] }],
    lineCompletions: [{ id: 'cov-1', notes: 'Đã siết lại và thay gioăng', evidenceRefs: ['https://cdn.test/a.jpg'] }],
    reServiceNotes: 'Đã siết lại và thay gioăng', reServiceEvidenceRefs: null, completedAt: '2030-01-02T04:00:00.000Z',
  },
  ...overrides,
} as StaffWarrantyClaim);
const mountTech = async (claim: StaffWarrantyClaim) => {
  apiClientMock.get.mockImplementation(async (url: string) => (url === '/warranty-claims/claim-1' ? { data: { data: claim } } : { data: { data: [] } }));
  const wrapper = mount(TechnicianWarrantyDetailPage, { global: { stubs: { 'router-link': { template: '<a><slot /></a>' } } } });
  await flushPromises();
  return wrapper;
};

describe('technician warranty page, same as the app', () => {
  it('reviews the conclusion sent and the completion reported; says the customer agreed instead of "waiting"', async () => {
    const wrapper = await mountTech(techClaim());
    const sent = wrapper.get('[data-testid="warranty-sent-findings"]').text();
    expect(sent).toContain('Siết ren chưa đủ');
    const done = wrapper.get('[data-testid="warranty-reported-done"]').text();
    expect(done).toContain('Bạn đã báo bảo hành xong');
    expect(done).toContain('Đã siết lại và thay gioăng');
    expect(wrapper.get('[data-testid="warranty-customer-response"]').text()).toContain('Khách đồng ý với kết quả.');
    expect(wrapper.get('[data-testid="warranty-waiting"]').text()).toBe('Khách đã đồng ý. Đang chờ quản lý dịch vụ đóng yêu cầu.');
    expect(wrapper.find('[data-testid="warranty-report-actions"]').exists()).toBe(false);
  });

  it('opens "Hồ sơ linh kiện" of the order from the side column only when it has parts', async () => {
    const none = await mountTech(techClaim());
    expect(none.find('[data-testid="warranty-part-records-link"]').exists()).toBe(false);
    const wrapper = await mountTech(techClaim({
      originalPartRecords: [{ id: 'p-1', name: 'Van xả', brandModel: null, quantity: 1, status: 'installed', serial: null, noSerial: true }],
      replacedPartRecords: [{ id: 'p-0', name: 'Van xả cũ', status: 'replaced' }],
    }));
    const link = wrapper.get('[data-testid="warranty-part-records-link"]');
    expect(link.text()).toContain('Hồ sơ linh kiện (2)');
    expect(link.text()).toContain('1 đã lắp · 1 đã thay');
    await link.trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith('/service-orders/order-1/part-declarations');
    expect(wrapper.find('[data-testid="warranty-part-records"]').exists()).toBe(true);
  });

  it('offers "cannot fix" while re-servicing and "cannot come" before setting out, once each', async () => {
    const fixing = await mountTech(techClaim({ status: 'in_progress', customerResponse: null }));
    expect(fixing.find('[data-testid="warranty-report-unfixable"]').exists()).toBe(true);
    expect(fixing.find('[data-testid="warranty-report-unavailable"]').exists()).toBe(false);
    const reported = await mountTech(techClaim({ status: 'in_progress', customerResponse: null, unfixableReportedAt: '2030-01-02T05:00:00.000Z' }));
    expect(reported.find('[data-testid="warranty-report-unfixable"]').exists()).toBe(false);
    expect(reported.find('[data-testid="warranty-unfixable-pending"]').exists()).toBe(true);
    const before = await mountTech(techClaim({ status: 'accepted', customerResponse: null, visit: null }));
    expect(before.find('[data-testid="warranty-report-unavailable"]').exists()).toBe(true);
    const review = await mountTech(techClaim({ status: 'accepted', customerResponse: null, visit: null, unavailableReview: true }));
    expect(review.find('[data-testid="warranty-report-unavailable"]').exists()).toBe(false);
    expect(review.find('[data-testid="warranty-unavailable-pending"]').exists()).toBe(true);
  });

  it('the report needs 10 characters and a photo, then sends reason, note and photos', async () => {
    mediaMock.upload.mockResolvedValue({ url: 'https://cdn.test/proof.jpg' });
    apiClientMock.post.mockResolvedValue({ data: { data: {} } });
    const wrapper = mount(TechnicianWarrantyReportModal, { props: { claimId: 'claim-1', mode: null } });
    await wrapper.setProps({ mode: 'unavailable' });
    const send = () => wrapper.get('[data-testid="warranty-report-send"]');
    expect(send().attributes('disabled')).toBeDefined();
    await wrapper.get('input[value="sick"]').setValue(true);
    await wrapper.get('textarea').setValue('Bị sốt cao từ tối qua');
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'giay-kham.jpg', { type: 'image/jpeg' })] });
    await input.trigger('change');
    await flushPromises();
    expect(send().attributes('disabled')).toBeUndefined();
    await send().trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/report-unavailable', { reason: 'sick', note: 'Bị sốt cao từ tối qua', evidenceRefs: ['https://cdn.test/proof.jpg'] });
    expect(wrapper.emitted('done')).toHaveLength(1);
  });
});
