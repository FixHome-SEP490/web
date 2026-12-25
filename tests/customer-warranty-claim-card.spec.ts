import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { warrantyClaimsApi } from '../src/api/warranty-claims.api';
import WarrantyClaimCard from '../src/components/customer/WarrantyClaimCard.vue';
import type { WarrantyClaimView, WarrantyCoverageRecord } from '../src/api/orders.api';

vi.mock('../src/api/warranty-claims.api', () => ({
  warrantyClaimsApi: { getTracking: vi.fn() },
}));
const cancelWarrantyClaim = vi.hoisted(() => vi.fn());
vi.mock('../src/api/orders.api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/orders.api')>()), ordersApi: { ...(await importOriginal<typeof import('../src/api/orders.api')>()).ordersApi, cancelWarrantyClaim } }));
vi.mock('../src/components/common/MapTilerMap.vue', () => ({
  default: { props: ['center', 'markers'], template: '<div data-testid="stub-map" />' },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const claim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
  id: 'c1', serviceOrderId: 'o1', warrantyCoverageId: 'cov1', status: 'resolved', description: 'Vẫn bị như cũ', evidenceRefs: null,
  submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null,
  submittedAt: '2026-11-22T00:07:00.000Z', resolvedAt: '2026-11-22T03:00:00.000Z', technician: { id: 't1', fullName: 'Kỹ thuật viên A' }, ...overrides,
});
const inspection = {
  result: 'covered_part', reasonCode: null, findings: 'Van xả bị hỏng', evidenceRefs: ['https://cdn.test/a.jpg'],
  reServiceNotes: 'Đã thay van mới', reServiceEvidenceRefs: ['https://cdn.test/b.jpg'], checkedInAt: null, completedAt: null,
};

describe('customer warranty claim card', () => {
  it('lets the customer withdraw a claim until the technician sets out, after one confirmation', async () => {
    cancelWarrantyClaim.mockResolvedValue(claim({ status: 'rejected' }));
    const wrapper = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'accepted', visitCheckedInAt: null, proof: null }) } });
    await wrapper.get('[data-testid="claim-cancel"] button').trigger('click');
    expect(cancelWarrantyClaim).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="claim-cancel-confirm"]').trigger('click');
    await flushPromises();
    expect(cancelWarrantyClaim).toHaveBeenCalledWith('o1', 'c1');
    expect(wrapper.text()).not.toContain('Chưa hủy được');
    expect(wrapper.emitted('updated')).toHaveLength(1);
    const moving = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'accepted', proof: { enRouteAt: '2026-11-22T01:00:00.000Z', beforePhotos: [], afterPhotos: [] } as never }) } });
    expect(moving.find('[data-testid="claim-cancel"]').exists()).toBe(false);
  });

  it('shows what the technician found and did once the claim is decided', () => {
    const wrapper = mount(WarrantyClaimCard, { props: { claim: claim({ inspection, outcomeCode: 'fixed' }) } });
    const text = wrapper.get('[data-testid="claim-inspection"]').text();
    for (const expected of ['Kết luận kiểm tra', 'Được xử lý miễn phí: lỗi do linh kiện', 'Chẩn đoán', 'Van xả bị hỏng']) expect(text).toContain(expected);
    expect(wrapper.get('[data-testid="claim-after-service"]').text()).toContain('Đã thay van mới');
    // The result is said once, in the banner: no separate "Kết cục" line.
    expect(wrapper.get('[data-testid="warranty-next-step"]').text()).toContain('Đã khắc phục xong');
    expect(wrapper.text()).not.toContain('Kết cục');
    expect(wrapper.find('img[alt="Ảnh kiểm tra"]').exists()).toBe(true);
    expect(wrapper.find('img[alt="Ảnh sau xử lý"]').exists()).toBe(true);
  });

  describe('W3: the after photos of each line in the default per-line flow', () => {
    const coverages = [
      { id: 'cov-a', itemType: 'labor', itemDescription: 'Công vệ sinh dàn lạnh', warrantyDaysSnapshot: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active' },
    ] as unknown as WarrantyCoverageRecord[];
    const perLine = {
      ...inspection,
      reServiceNotes: 'Đã vệ sinh lại dàn lạnh\nĐã thay ống thoát nước',
      reServiceEvidenceRefs: null,
      lineCompletions: [
        { id: 'cov-a', notes: 'Đã vệ sinh lại dàn lạnh', evidenceRefs: ['https://cdn.test/a1.jpg', 'https://cdn.test/a2.jpg'] },
        { id: 'cov-unknown', notes: 'Đã thay ống thoát nước', evidenceRefs: ['https://cdn.test/u1.jpg'] },
      ],
    };

    it('shows each line with its name (or a neutral "Hạng mục N"), its note and its photos, saying the joined note only once', async () => {
      const wrapper = mount(WarrantyClaimCard, { props: { claim: claim({ inspection: perLine, outcomeCode: 'fixed' }), coverages }, attachTo: document.body });
      const rows = wrapper.findAll('[data-testid="claim-line-completion"]');
      expect(rows).toHaveLength(2);
      expect(rows[0].text()).toContain('Công vệ sinh dàn lạnh');
      expect(rows[0].text()).toContain('Đã vệ sinh lại dàn lạnh');
      expect(rows[0].findAll('img').map((img) => img.attributes('src'))).toEqual(['https://cdn.test/a1.jpg', 'https://cdn.test/a2.jpg']);
      expect(rows[1].text()).toContain('Hạng mục 2');
      expect(rows[1].findAll('img').map((img) => img.attributes('src'))).toEqual(['https://cdn.test/u1.jpg']);
      const section = wrapper.get('[data-testid="claim-after-service"]').text();
      expect(section.split('Đã vệ sinh lại dàn lạnh')).toHaveLength(2);
      await rows[0].get('button').trigger('click');
      expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Ảnh sau xử lý Công vệ sinh dàn lạnh (1)');
      wrapper.unmount();
    });

    it('keeps the shared note and photos next to the per-line ones', () => {
      const wrapper = mount(WarrantyClaimCard, { props: { claim: claim({ inspection: { ...perLine, reServiceNotes: 'Đã kiểm tra lại toàn bộ', reServiceEvidenceRefs: ['https://cdn.test/shared.jpg'] }, outcomeCode: 'fixed' }), coverages } });
      const section = wrapper.get('[data-testid="claim-after-service"]');
      expect(section.text()).toContain('Đã kiểm tra lại toàn bộ');
      expect(section.find('img[alt="Ảnh sau xử lý"]').attributes('src')).toBe('https://cdn.test/shared.jpg');
      expect(section.findAll('[data-testid="claim-line-completion"]')).toHaveLength(2);
    });

    it('shows the section from the per-line photos alone, and nothing when an older visit has none', () => {
      const only = mount(WarrantyClaimCard, { props: { claim: claim({ inspection: { ...perLine, reServiceNotes: null }, outcomeCode: 'fixed' }) } });
      expect(only.findAll('[data-testid="claim-line-completion"]').map((row) => row.find('p').text())).toEqual(['Hạng mục 1', 'Hạng mục 2']);
      const older = mount(WarrantyClaimCard, { props: { claim: claim({ inspection: { ...inspection, reServiceNotes: null, reServiceEvidenceRefs: null, lineCompletions: null }, outcomeCode: 'fixed' }) } });
      expect(older.find('[data-testid="claim-after-service"]').exists()).toBe(false);
    });
  });

  it('names the faulty lines and the standing of every line of the order, in the customer\'s words', () => {
    const FUTURE = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const PAST = new Date(Date.now() - 86_400_000).toISOString();
    const coverages = [
      { id: 'cov-labor', itemType: 'labor', itemDescription: 'Việc 1', warrantyDaysSnapshot: 30, expiresAt: PAST, status: 'active' },
      { id: 'cov-bearing', itemType: 'parts_equipment', itemDescription: 'Bạc đạn quạt trần', warrantyDaysSnapshot: 90, expiresAt: FUTURE, status: 'active' },
      { id: 'cov-fan', itemType: 'parts_equipment', itemDescription: 'Bạc thau quạt đứng', warrantyDaysSnapshot: 90, expiresAt: FUTURE, status: 'voided' },
    ] as unknown as WarrantyCoverageRecord[];
    const decided = mount(WarrantyClaimCard, { props: { claim: claim({ inspection, outcomeCode: 'fixed', coveredCoverageIds: ['cov-bearing'] }), coverages } });
    const faulty = decided.get('[data-testid="claim-faulty-lines"]').text();
    expect(faulty).toContain('Công được bảo hành');
    expect(faulty).toContain('Bạc đạn quạt trần');
    expect(faulty).not.toContain('Việc 1');
    const lines = decided.get('[data-testid="claim-order-lines"]').text();
    expect(lines).toMatch(/Bạc đạn quạt trần[\s\S]*Bị lỗi/);
    expect(lines).toContain('Còn bảo hành đến');
    expect(lines).toContain('Đã hết hạn');
    expect(lines).not.toContain('Bạc thau quạt đứng'); // a voided line is not shown unless it is the faulty one

    // Before a manager decided the API sends no faulty lines: nothing is named, the lines are only listed.
    const pending = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'inspected', inspection: undefined, resolvedAt: null, coveredCoverageIds: [] }), coverages } });
    expect(pending.find('[data-testid="claim-faulty-lines"]').exists()).toBe(false);
    expect(pending.get('[data-testid="claim-order-lines"]').text()).not.toContain('Bị lỗi');
  });

  it('gives the reason and the refund when the item could not be fixed or is not covered', () => {
    const unfixed = mount(WarrantyClaimCard, { props: { claim: claim({ inspection, outcomeCode: 'unfixed', refundAmount: 250000 }) } });
    expect(unfixed.get('[data-testid="warranty-next-step"]').text()).toContain('Chưa khắc phục được');
    expect(unfixed.get('[data-testid="warranty-next-step"]').text()).toMatch(/Đã hoàn .*250\.000/);
    const rejected = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'rejected', inspection: { ...inspection, result: 'not_covered', reasonCode: 'customer_misuse', reServiceNotes: null, reServiceEvidenceRefs: null }, outcomeCode: 'rejected' }) } });
    expect(rejected.get('[data-testid="claim-inspection"]').text()).toContain('Không thuộc phạm vi bảo hành');
    expect(rejected.get('[data-testid="claim-inspection"]').text()).toContain('Lý do');
    expect(rejected.get('[data-testid="warranty-next-step"]').text()).toContain('Kết quả');
    expect(rejected.get('[data-testid="warranty-next-step"]').text()).not.toContain('Bước tiếp theo');
  });

  it('shows no result block while the claim has none', () => {
    expect(mount(WarrantyClaimCard, { props: { claim: claim({ status: 'inspected', resolvedAt: null }) } }).find('[data-testid="claim-inspection"]').exists()).toBe(false);
  });

  it('puts what the customer has to do first, and the inspection time while the technician is coming', () => {
    const waiting = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'awaiting_customer', awaitingPrompt: 'conclusion', resolvedAt: null }) } });
    expect(waiting.get('[data-testid="warranty-next-step"]').text()).toContain('Cần bạn phản hồi kết luận');
    const coming = mount(WarrantyClaimCard, { props: { claim: claim({ status: 'accepted', resolvedAt: null, inspectionScheduledAt: '2026-10-01T03:00:00.000Z' }) } });
    expect(coming.get('[data-testid="warranty-next-step"]').text()).toContain('Lịch kiểm tra');
  });

  it('polls tracking map while en-route and displays timeline and photos without raw coordinates', async () => {
    vi.mocked(warrantyClaimsApi.getTracking).mockResolvedValue({
      technicianLocation: { lat: 10.77123, lng: 106.70456, updatedAt: '2026-11-28T08:05:00.000Z' },
      destination: { lat: 10.78, lng: 106.71 },
    });
    const wrapper = mount(WarrantyClaimCard, {
      props: {
        claim: claim({
          status: 'accepted',
          resolvedAt: null,
          proof: {
            enRouteAt: '2026-11-28T08:00:00.000Z', arrivedAt: null, distanceMeters: null,
            faceVerified: false, beforePhotos: [], afterPhotos: [],
          },
        }),
      },
    });
    await flushPromises();
    expect(warrantyClaimsApi.getTracking).toHaveBeenCalledWith('c1');
    expect(wrapper.find('[data-testid="warranty-tracking-map"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('10.77123');
    expect(wrapper.text()).not.toContain('106.70456');

    await wrapper.setProps({
      claim: claim({
        status: 'resolved',
        proof: {
          enRouteAt: '2026-11-28T08:00:00.000Z', arrivedAt: '2026-11-28T08:20:00.000Z', distanceMeters: 31,
          faceVerified: true, beforePhotos: ['https://cdn.test/before.jpg'], afterPhotos: ['https://cdn.test/after.jpg'],
        },
      }),
    });
    expect(wrapper.find('[data-testid="warranty-tracking-map"]').exists()).toBe(false);
    const proofText = wrapper.get('[data-testid="warranty-customer-proof"]').text();
    expect(proofText).toContain('cách điểm hẹn 31 m');
    expect(proofText).toContain('Đã xác minh khuôn mặt');
    expect(wrapper.find('img[src="https://cdn.test/before.jpg"]').exists()).toBe(true);
    expect(wrapper.find('img[src="https://cdn.test/after.jpg"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
