import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { useAuthStore } from '../src/stores/auth';

const { listReviews, reviewSummary, getReview, approveReview, getVerifications, getVerification, getDocumentAccess, getSkillDocumentAccess, listSupplementalDocuments } = vi.hoisted(() => ({
  listReviews: vi.fn(),
  reviewSummary: vi.fn(),
  getReview: vi.fn(),
  approveReview: vi.fn(),
  getVerifications: vi.fn(),
  getVerification: vi.fn(),
  getDocumentAccess: vi.fn(),
  getSkillDocumentAccess: vi.fn(),
  listSupplementalDocuments: vi.fn(),
}));

// F09: a server without paging answers the old array; the page reads it through listReviewsPage as { paged: false }.
const { oldServerPage } = vi.hoisted(() => ({
  oldServerPage: (listReviews: (q: { stage?: string }) => unknown) => (q: { stage?: string }) =>
    Promise.resolve(listReviews(q.stage ? { stage: q.stage } : {})).then((rows) => ({ paged: false, rows })),
}));
vi.mock('../src/api/admin-office-visits.api', () => ({
  adminOfficeVisitsApi: {
    listReviews,
    listReviewsPage: oldServerPage(listReviews),
    reviewSummary,
    getReview,
    approveReview,
    reopenReview: vi.fn(),
    rejectReview: vi.fn(),
  },
}));

vi.mock('../src/api/admin-verifications.api', () => ({
  adminVerificationsApi: {
    getVerifications,
    getVerification,
    getDocumentAccess,
    listSupplementalDocuments,
    approveVerification: vi.fn(),
    rejectVerification: vi.fn(),
  },
}));

vi.mock('../src/api/admin-skill-verifications.api', () => ({
  adminSkillVerificationsApi: { getDocumentAccess: getSkillDocumentAccess },
}));

import AdminProfileReviewsPage from '../src/pages/console/admin/AdminProfileReviewsPage.vue';
import ConsoleTechniciansPage from '../src/pages/console/ConsoleTechniciansPage.vue';

const sampleRows = [
  {
    technicianId: 'tech-1',
    fullName: 'Nguyễn Văn A',
    email: 'nva@fixhome.vn',
    phoneNumber: '0901234567',
    identityVerifiedAt: '2026-11-13T03:00:00Z',
    stage: 'visit_required' as const,
    visit: null,
    missedVisits: 0,
  },
  {
    technicianId: 'tech-2',
    fullName: 'Trần Thị B',
    email: 'ttb@fixhome.vn',
    phoneNumber: '0912345678',
    identityVerifiedAt: '2026-11-14T03:00:00Z',
    stage: 'visit_scheduled' as const,
    visit: {
      id: 'visit-1',
      status: 'scheduled' as const,
      scheduledAt: '2026-11-28T08:00:00Z',
      officeName: 'Trụ sở Quận 1',
    },
    missedVisits: 0,
  },
  {
    technicianId: 'tech-3',
    fullName: 'Lê Văn C',
    email: 'lvc@fixhome.vn',
    phoneNumber: '0987654321',
    identityVerifiedAt: '2026-11-15T03:00:00Z',
    stage: 'profile_review' as const,
    visit: {
      id: 'visit-2',
      status: 'attended' as const,
      scheduledAt: '2026-11-20T08:00:00Z',
      officeName: 'Trụ sở Quận 1',
    },
    missedVisits: 0,
  },
  {
    technicianId: 'tech-4',
    fullName: 'Phạm Văn D',
    email: 'pvd@fixhome.vn',
    phoneNumber: null,
    identityVerifiedAt: '2026-11-16T03:00:00Z',
    stage: null, // Backend deriveReviewStage returns null when onboardingStatus is in_progress
    visit: null,
    missedVisits: 1,
  },
];

const mockDetail = (id: string, stage: string) => ({
  technicianId: id,
  stage,
  technician: { fullName: `Kỹ thuật viên ${id}`, email: `${id}@x.vn`, phoneNumber: '0900000000', citizenIdNumber: '123456789' },
  profile: { yearsExperience: 3, bio: 'Thợ lành nghề', fullAddress: 'Hà Nội', serviceRadiusKm: 15, serviceAreas: [], rejectionReason: null },
  skills: [],
  evidence: [],
  verificationId: null,
  faceMatchScore: null,
  documents: [],
  visits: [],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('AdminProfileReviewsPage UI & Bug Fixes', () => {
  beforeEach(() => {
    reviewSummary.mockReset();
    // V6: whole-queue counts; sampleRows has one row per stage and one without a stage (total only).
    reviewSummary.mockResolvedValue({ state: 'ok', total: 4, stages: { visit_required: 1, visit_scheduled: 1, profile_review: 1 } });
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', {
      id: 'admin-1',
      fullName: 'Quản trị viên',
      email: 'admin@fixhome.vn',
      role: 'admin',
      status: 'ACTIVE',
    } as never);
    vi.clearAllMocks();
    listSupplementalDocuments.mockResolvedValue({ data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } });
  });

  it('renders correct stats from actual data rows', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    const text = wrapper.text();
    // Header
    expect(text).toContain('Duyệt hồ sơ');
    expect(text).toContain('Xác minh hồ sơ và kỹ năng đăng ký của kỹ thuật viên: đối chiếu danh tính, chọn hình thức trực tuyến hoặc gặp trực tiếp, rồi duyệt cấp độ kỹ năng.');

    // Stats cards
    expect(text).toContain('Chờ đặt lịch');
    expect(text).toContain('Đã đặt lịch');
    expect(text).toContain('Chờ duyệt kỹ năng');

    // V6 WEB-02: one rule per card from the server stage. tech-4 has no stage yet: in the total only, in no card.
    const statButtons = wrapper.findAll('button[title*="Nhấn để lọc hồ sơ"]');
    expect(statButtons.length).toBe(3);
    expect(statButtons[0].text()).toContain('1'); // Chờ đặt lịch (tech-1)
    expect(statButtons[1].text()).toContain('1'); // Đã đặt lịch
    expect(statButtons[2].text()).toContain('1'); // Chờ duyệt kỹ năng
  });

  it('V6 WEB-02: the cards count the whole queue from the summary and a card asks the server for its stage', async () => {
    reviewSummary.mockResolvedValue({ state: 'ok', total: 1250, stages: { profile_review: 340, visit_scheduled: 12 } });
    listReviews.mockImplementation((query: { stage?: string } = {}) => Promise.resolve(query.stage === 'profile_review'
      ? Array.from({ length: 200 }, (_, i) => ({ ...sampleRows[2], technicianId: `skill-${i}` }))
      : sampleRows));
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } } });
    await flushPromises();
    const cards = () => wrapper.findAll('button[title*="Nhấn để lọc hồ sơ"]');
    expect(cards()[0].text()).toContain('0'); // a stage left out of the summary is 0, not "Chưa tải được"
    expect(cards()[1].text()).toContain('12');
    expect(cards()[2].text()).toContain('340');
    expect(wrapper.text()).toContain('1.250');
    await cards()[2].trigger('click');
    await flushPromises();
    expect(listReviews).toHaveBeenLastCalledWith({ stage: 'profile_review' });
    expect(wrapper.findAll('tbody tr')).toHaveLength(10);
    expect(wrapper.text()).toContain('Đang hiển thị 200 hồ sơ đầu của nhóm này.');
    expect(cards()[2].text()).toContain('340'); // the number stays the whole-queue count
  });

  it('V6 WEB-02: an answer for the previous card is dropped', async () => {
    let releaseAll: (value: unknown) => void = () => {};
    listReviews.mockImplementation((query: { stage?: string } = {}) => (query.stage
      ? Promise.resolve([{ ...sampleRows[1], technicianId: 'booked-x', fullName: 'Người Đã Hẹn' }])
      : new Promise((resolve) => { releaseAll = resolve; })));
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } } });
    await flushPromises();
    await wrapper.findAll('button[title*="Nhấn để lọc hồ sơ"]')[1].trigger('click');
    await flushPromises();
    releaseAll(sampleRows);
    await flushPromises();
    expect(wrapper.text()).toContain('Người Đã Hẹn');
    expect(wrapper.text()).not.toContain('Phạm Văn D');
  });

  it('V6 WEB-02: a failed summary never shows 0 in the cards or the total', async () => {
    listReviews.mockRejectedValue(new Error('mất kết nối'));
    reviewSummary.mockRejectedValue(new Error('mất kết nối'));
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } } });
    await flushPromises();
    for (const card of wrapper.findAll('button[title*="Nhấn để lọc hồ sơ"]')) {
      expect(card.text()).toContain('Chưa tải được');
      expect(card.text()).not.toMatch(/\b0\b/);
    }
  });

  it('fixes loading bug: only clicked profile shows spinner, others remain active', async () => {
    listReviews.mockResolvedValue(sampleRows);
    let resolveDetail: (val: unknown) => void;
    const detailPromise = new Promise((resolve) => {
      resolveDetail = resolve;
    });
    getReview.mockReturnValue(detailPromise);

    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    // Find all 'Xem hồ sơ' buttons in the table
    const buttons = wrapper
      .findAll('tbody button')
      .filter((b) => b.text().includes('Xem hồ sơ'));
    expect(buttons.length).toBe(4);

    // Click the first profile button
    await buttons[0].trigger('click');

    // First button should now be disabled and show loading indicator
    expect(buttons[0].attributes('disabled')).toBeDefined();
    expect(buttons[0].html()).toContain('animate-spin');

    // Other buttons must NOT be disabled and must NOT show loading spinner
    expect(buttons[1].attributes('disabled')).toBeUndefined();
    expect(buttons[1].html()).not.toContain('animate-spin');
    expect(buttons[2].attributes('disabled')).toBeUndefined();
    expect(buttons[2].html()).not.toContain('animate-spin');
    expect(buttons[3].attributes('disabled')).toBeUndefined();
    expect(buttons[3].html()).not.toContain('animate-spin');

    // Resolve the API call
    resolveDetail!(mockDetail('tech-1', 'visit_required'));
    await flushPromises();

    // After resolving, first button should no longer be loading
    expect(buttons[0].html()).not.toContain('animate-spin');
  });

  it('prevents duplicate API call when clicking the same row repeatedly', async () => {
    listReviews.mockResolvedValue(sampleRows);
    let resolveDetail: (val: unknown) => void;
    const detailPromise = new Promise((resolve) => {
      resolveDetail = resolve;
    });
    getReview.mockReturnValue(detailPromise);

    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    const buttons = wrapper
      .findAll('tbody button')
      .filter((b) => b.text().includes('Xem hồ sơ'));

    // Click twice quickly
    await buttons[0].trigger('click');
    await buttons[0].trigger('click');

    expect(getReview).toHaveBeenCalledTimes(1);

    resolveDetail!(mockDetail('tech-1', 'visit_required'));
    await flushPromises();
  });

  it('handles race conditions: ignores stale response if user switches to another profile', async () => {
    listReviews.mockResolvedValue(sampleRows);

    let resolveFirst: (val: unknown) => void;
    let resolveSecond: (val: unknown) => void;
    const p1 = new Promise((res) => {
      resolveFirst = res;
    });
    const p2 = new Promise((res) => {
      resolveSecond = res;
    });

    getReview.mockImplementation((id: string) => {
      if (id === 'tech-1') return p1;
      if (id === 'tech-2') return p2;
      return Promise.resolve(mockDetail(id, 'profile_review'));
    });

    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    const buttons = wrapper
      .findAll('tbody button')
      .filter((b) => b.text().includes('Xem hồ sơ'));

    // Admin clicks tech-1, then immediately clicks tech-2
    await buttons[0].trigger('click');
    await buttons[1].trigger('click');

    // Tech-1 resolves AFTER tech-2 (out-of-order response)
    resolveSecond!(mockDetail('tech-2', 'visit_scheduled'));
    await flushPromises();

    resolveFirst!(mockDetail('tech-1', 'visit_required'));
    await flushPromises();

    // The open detail drawer must show tech-2, NOT tech-1
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên tech-2');
    expect(wrapper.text()).not.toContain('Xác minh hồ sơ: Kỹ thuật viên tech-1');
  });

  it('resets loading state when API fails, avoiding infinite spinner', async () => {
    listReviews.mockResolvedValue(sampleRows);
    getReview.mockRejectedValue(new Error('Network error'));

    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    const buttons = wrapper
      .findAll('tbody button')
      .filter((b) => b.text().includes('Xem hồ sơ'));

    await buttons[0].trigger('click');
    await flushPromises();

    // Button must recover from loading
    expect(buttons[0].html()).not.toContain('animate-spin');
    expect(buttons[0].attributes('disabled')).toBeUndefined();
    // Error notification must be visible
    expect(wrapper.text()).toContain('Chưa mở được hồ sơ, vui lòng thử lại.');
  });

  it('filters by search query across name, email and phone', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    const searchInput = wrapper.get('input[type="search"]');

    // Search by name
    await searchInput.setValue('Nguyễn Văn A');
    expect(wrapper.findAll('tbody tr').length).toBe(1);
    expect(wrapper.text()).toContain('nva@fixhome.vn');

    // Search by email
    await searchInput.setValue('ttb@fixhome.vn');
    expect(wrapper.findAll('tbody tr').length).toBe(1);
    expect(wrapper.text()).toContain('Trần Thị B');

    // Search by phone
    await searchInput.setValue('0987654321');
    expect(wrapper.findAll('tbody tr').length).toBe(1);
    expect(wrapper.text()).toContain('Lê Văn C');
  });

  it('opens detail drawer when clicking anywhere on the table row', async () => {
    listReviews.mockResolvedValue(sampleRows);
    getReview.mockResolvedValue(mockDetail('tech-1', 'visit_required'));

    const wrapper = mount(AdminProfileReviewsPage, {
      global: {
        stubs: { teleport: true },
        provide: {
          'Symbol(router)': { push: vi.fn() },
        },
      },
    });
    await flushPromises();

    // Click directly on the first row (tr)
    const rows = wrapper.findAll('tbody tr');
    await rows[0].trigger('click');
    await flushPromises();

    expect(getReview).toHaveBeenCalledWith(
      'tech-1',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên tech-1');
  });

  it('aborts and ignores a pending profile detail when the page closes', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const pendingDetail = deferred<ReturnType<typeof mockDetail>>();
    getReview.mockReturnValueOnce(pendingDetail.promise);
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    const scope = getReview.mock.calls[0]?.[1] as { signal: AbortSignal };
    wrapper.unmount();
    expect(scope.signal.aborted).toBe(true);

    pendingDetail.resolve(mockDetail('tech-1', 'visit_required'));
    await flushPromises();

    expect(getVerification).not.toHaveBeenCalled();
  });

  it('aborts and ignores a pending profile detail after an account switch', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const pendingDetail = deferred<ReturnType<typeof mockDetail>>();
    getReview.mockReturnValueOnce(pendingDetail.promise);
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    const scope = getReview.mock.calls[0]?.[1] as { signal: AbortSignal };

    useAuthStore().setAuth('replacement-token', {
      id: 'service-manager-2', fullName: 'Service manager', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE',
    } as never);
    expect(scope.signal.aborted).toBe(true);
    pendingDetail.resolve(mockDetail('tech-1', 'visit_required'));
    await flushPromises();

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(wrapper.find('#profile-review-title').exists()).toBe(false);
    expect(getVerification).not.toHaveBeenCalled();
  });

  it('shows the authorized profile detail with masked identity and real visit states', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const detail = mockDetail('tech-1', 'visit_required');
    detail.technician.citizenIdNumber = '012345678901';
    detail.visits = [
      { id: 'visit-old', status: 'missed', scheduledAt: '2026-11-20T08:00:00Z', officeName: 'Trụ sở cũ', note: 'Vắng mặt' },
      { id: 'visit-new', status: 'scheduled', scheduledAt: '2026-11-28T08:00:00Z', officeName: 'Trụ sở Quận 1', note: null },
    ];
    getReview.mockResolvedValue(detail);
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    const text = wrapper.text();
    expect(text).toContain('••••8901');
    expect(text).not.toContain('012345678901');
    expect(text).toContain('Chưa có kết quả so khớp khuôn mặt.');
    expect(text).toContain('Lịch sử hẹn tại trụ sở');
    expect(text).toContain('Vắng mặt');
    expect(text).toContain('Đã đặt lịch');
    expect(text).toContain('Chưa có dữ liệu lịch sử xét duyệt.');
  });

  it('uses safe evidence labels while retaining signed document viewing and isolating previews', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const sensitiveFileName = 'CCCD_012345678901_private_evidence.pdf';
    const detail = mockDetail('tech-1', 'visit_required');
    detail.verificationId = 'verification-1';
    detail.documents = [
      { id: 'document-pdf', documentType: 'other', fileName: sensitiveFileName },
      { id: 'document-image', documentType: 'other', fileName: 'CCCD_012345678901_private_image.jpg' },
    ];
    detail.evidence = [{
      verificationId: 'skill-verification-7',
      documentId: 'skill-document',
      fileName: sensitiveFileName,
      mimeType: 'application/pdf',
      skillIds: [],
      evidenceType: null,
      evidenceGroup: null,
      issuer: null,
      referenceNumber: null,
      issuedAt: null,
      expiresAt: null,
      claimedYears: null,
    }];
    getReview.mockResolvedValue(detail);
    getDocumentAccess.mockResolvedValue('https://files.example.test/signed.pdf');
    getSkillDocumentAccess.mockResolvedValue({ signedUrl: 'https://files.example.test/signed-evidence.pdf' });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain(sensitiveFileName);
    expect(wrapper.text()).not.toContain('CCCD_012345678901_private_image.jpg');
    expect(wrapper.findAll('[title]').every((element) => !element.attributes('title')?.includes('012345678901'))).toBe(true);
    const externalImages = wrapper.findAll('img').filter((image) => image.attributes('src')?.startsWith('https://files.example.test'));
    expect(externalImages).toHaveLength(0);
    expect(detail.documents[0].fileName).toBe(sensitiveFileName);

    await wrapper.get('[data-testid="staff-evidence-view-skill-document"]').trigger('click');
    await flushPromises();
    expect(getSkillDocumentAccess).toHaveBeenCalledWith(
      'skill-verification-7',
      'skill-document',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    expect(wrapper.text()).not.toContain(sensitiveFileName);
    const evidencePreview = wrapper.findAll('[role="dialog"]').find((dialog) => dialog.find('iframe').exists())!;
    expect(evidencePreview.text()).not.toContain(sensitiveFileName);
    expect(evidencePreview.find('iframe').attributes('referrerpolicy')).toBe('no-referrer');
    expect(evidencePreview.find('iframe').attributes('title')).not.toContain('012345678901');
    expect(evidencePreview.find('iframe').attributes('sandbox')).toBe('allow-downloads');
    expect(evidencePreview.get('a[data-testid="staff-evidence-pdf-download"]').attributes('href')).toBe('https://files.example.test/signed-evidence.pdf');
    expect(evidencePreview.get('a[data-testid="staff-evidence-pdf-download"]').attributes('target')).toBeUndefined();
    expect(evidencePreview.get('a[data-testid="staff-evidence-pdf-download"]').attributes('referrerpolicy')).toBe('no-referrer');

    const skillRow = wrapper.findAll('[data-testid="staff-evidence-row"]')
      .find((row) => row.find('[data-testid="staff-evidence-view-skill-document"]').exists())!;
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const skillDownload = skillRow.findAll('button')
      .find((button) => button.attributes('aria-label')?.startsWith('Tải xuống'))!;
    await skillDownload.trigger('click');
    await flushPromises();
    expect(getSkillDocumentAccess).toHaveBeenLastCalledWith(
      'skill-verification-7',
      'skill-document',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    expect(getSkillDocumentAccess).not.toHaveBeenCalledWith('verification-1', 'skill-document', expect.anything());
    expect(anchorClick).toHaveBeenCalledTimes(1);
    expect((anchorClick.mock.contexts[0] as HTMLAnchorElement).href).toBe('https://files.example.test/signed-evidence.pdf');

    await wrapper.get('[data-testid="staff-evidence-view-document-pdf"]').trigger('click');
    await flushPromises();
    expect(getDocumentAccess).toHaveBeenCalledWith(
      'verification-1',
      'document-pdf',
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
  });

  it('labels the profile list as capped when the 200-row limit is reached', async () => {
    listReviews.mockResolvedValue(Array.from({ length: 205 }, (_, index) => ({
      ...sampleRows[0], technicianId: `tech-${index}`,
    })));
    reviewSummary.mockResolvedValue({ state: 'unavailable' });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    expect(wrapper.text()).toContain('Đang hiển thị tối đa 200 hồ sơ.');
    expect(wrapper.text()).toContain('trên 200 hồ sơ');
    // V6 WEB-02: the summary could not count: each group says so instead of a low number; the unfiltered list says 200+.
    const statButtons = wrapper.findAll('button[title*="Nhấn để lọc hồ sơ"]');
    for (const button of statButtons) expect(button.text()).toContain('Chưa tải được');
    expect(wrapper.text()).toContain('200+');
  });

  it('passes a masked identity number to the technician verification drawer', async () => {
    const verification = {
      id: 'v-1',
      technicianId: 'tech-1',
      status: 'PENDING',
      submittedAt: '2026-12-01T08:00:00Z',
      documents: [],
      identityCardNumber: '012345678901',
      technician: { id: 'tech-1', fullName: 'Nguyễn Văn A', email: 'tech@example.vn', phoneNumber: '0900000000', citizenIdNumber: '012345678901' },
      faceMatchScore: null,
    };
    getVerifications.mockResolvedValue({ data: [verification], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    getVerification.mockResolvedValue(verification);
    const wrapper = mount(ConsoleTechniciansPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    await wrapper.findAll('button').find((button) => button.text().includes('Nguyễn Văn A'))!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('••••8901');
    expect(wrapper.text()).not.toContain('012345678901');
  });

  it('aborts and ignores the first same-ID verification read when the drawer closes and reopens', async () => {
    const summary = {
      id: 'v-1', technicianId: 'tech-1', status: 'PENDING', submittedAt: '2026-12-01T08:00:00Z', documents: [],
      identityCardNumber: '012345678901', technician: { id: 'tech-1', fullName: 'Nguyễn Văn A', email: 'tech@example.vn', phoneNumber: '0900000000', citizenIdNumber: '012345678901' },
    };
    const first = deferred<typeof summary>();
    const second = deferred<typeof summary>();
    getVerifications.mockResolvedValue({ data: [summary], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    getVerification.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const wrapper = mount(ConsoleTechniciansPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    const open = () => wrapper.findAll('button').find((button) => button.text().includes('Nguyễn Văn A'))!.trigger('click');
    await open();
    const firstScope = getVerification.mock.calls[0]?.[1] as { signal: AbortSignal };
    await wrapper.get('[role="dialog"] button[aria-label="Đóng"]').trigger('click');
    expect(firstScope.signal.aborted).toBe(true);
    await open();
    first.resolve({ ...summary, identityCardNumber: '111111111111' });
    await flushPromises();
    expect(wrapper.text()).not.toContain('••••1111');

    second.resolve({ ...summary, identityCardNumber: '222222222222' });
    await flushPromises();
    expect(wrapper.text()).toContain('••••2222');
    expect(getVerification).toHaveBeenCalledTimes(2);
  });

  it('lets any Service Manager supplement a verified dossier while Admin stays view-only', async () => {
    useAuthStore().setAuth('token', {
      id: 'sm-1', fullName: 'Service Manager', email: 'sm@fixhome.vn', role: 'SERVICE_MANAGER', status: 'ACTIVE',
    } as never);
    listReviews.mockResolvedValue(sampleRows);
    const detail = mockDetail('tech-1', 'profile_rejected');
    detail.verificationId = 'verification-1';
    getReview.mockResolvedValue(detail);
    getVerification.mockResolvedValue({
      id: 'verification-1', technicianId: 'tech-1', status: 'VERIFIED', submittedAt: '2026-12-01T08:00:00Z', documents: [],
    });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="staff-evidence-upload"]').exists()).toBe(true);
    expect(listSupplementalDocuments).toHaveBeenCalledWith(
      'verification-1',
      { page: 1, limit: 10 },
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );

    wrapper.unmount();
    useAuthStore().setAuth('token', {
      id: 'admin-1', fullName: 'Admin', email: 'admin@fixhome.vn', role: 'admin', status: 'ACTIVE',
    } as never);
    listReviews.mockResolvedValue(sampleRows);
    getReview.mockResolvedValue(detail);
    getVerification.mockResolvedValue({
      id: 'verification-1', technicianId: 'tech-1', status: 'VERIFIED', submittedAt: '2026-12-01T08:00:00Z', documents: [],
    });
    const adminWrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await adminWrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();
    expect(adminWrapper.find('[data-testid="staff-evidence-upload"]').exists()).toBe(false);
    expect(adminWrapper.get('[data-testid="staff-evidence-panel"]').exists()).toBe(true);
  });

  it('keeps the legacy visit-only drawer when the backend sends no review mode fields', async () => {
    listReviews.mockResolvedValue(sampleRows);
    getReview.mockResolvedValue(mockDetail('tech-1', 'profile_review'));
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain('Hình thức xác minh');
    expect(wrapper.text()).not.toContain('Thông tin còn thiếu');
    expect(wrapper.text()).not.toContain('nhiều hơn tuổi hiện tại');
  });

  it('shows the experience warning and maps only known missing requirement codes', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const detail = mockDetail('tech-1', 'profile_review');
    detail.skills = [];
    getReview.mockResolvedValue({
      ...detail,
      reviewMode: null,
      reviewToken: 'review-token-1',
      experienceExceedsAge: true,
      missingRequirements: ['date_of_birth', 'unmapped_code'],
    });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Kinh nghiệm khai báo (3 năm) nhiều hơn tuổi hiện tại của thợ.');
    expect(wrapper.text()).toContain('Ngày sinh');
    expect(wrapper.text()).toContain('Thông tin bắt buộc chưa đầy đủ');
    expect(wrapper.text()).not.toContain('unmapped_code');
    expect(wrapper.text()).toContain('Còn thông tin bắt buộc chưa đầy đủ, chưa thể duyệt hồ sơ.');
    expect(wrapper.findAll('button').some((b) => b.text() === 'Duyệt hồ sơ')).toBe(false);
  });

  it('maps the current backend missing requirement codes to meaningful staff labels', async () => {
    listReviews.mockResolvedValue(sampleRows);
    const detail = mockDetail('tech-1', 'profile_review');
    detail.skills = [];
    getReview.mockResolvedValue({
      ...detail,
      reviewMode: null,
      reviewToken: 'review-token-1',
      missingRequirements: [
        'profile_not_submitted',
        'identity_not_verified',
        'date_of_birth_missing',
        'gender_missing',
        'citizen_id_missing',
        'address_missing',
        'service_area_missing',
        'active_skill_missing',
        'unmapped_new_code',
      ],
    });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    const missingSection = wrapper.findAll('section')
      .find((section) => section.find('h4').exists() && section.find('h4').text() === 'Thông tin còn thiếu')!;
    expect(missingSection.findAll('li').map((item) => item.text())).toEqual([
      'Hồ sơ chưa gửi',
      'Xác minh danh tính',
      'Ngày sinh',
      'Giới tính',
      'Số CCCD',
      'Địa chỉ',
      'Khu vực phục vụ',
      'Kỹ năng đăng ký',
      'Thông tin bắt buộc chưa đầy đủ',
    ]);
    expect(wrapper.text()).not.toContain('unmapped_new_code');
    expect(wrapper.findAll('button').some((b) => b.text() === 'Duyệt hồ sơ')).toBe(false);
  });

  it('labels an online profile_review without claiming an office meeting', async () => {
    const onlineRow = {
      technicianId: 'tech-online', fullName: 'Nguyễn Văn Online', email: 'online@fixhome.vn', phoneNumber: null,
      identityVerifiedAt: '2026-11-13T03:00:00Z', stage: 'profile_review' as const, visit: null, missedVisits: 0,
      reviewMode: 'online' as const,
    };
    listReviews.mockResolvedValue([onlineRow]);
    getReview.mockResolvedValue({
      ...mockDetail('tech-online', 'profile_review'),
      reviewMode: 'online',
      reviewToken: 'review-token-1',
      missingRequirements: [],
      visits: [],
    });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();

    const listRow = wrapper.findAll('tbody tr')[0];
    expect(listRow.text()).toContain('Chờ duyệt hồ sơ trực tuyến');
    expect(listRow.text()).not.toContain('Đã có mặt, chờ duyệt hồ sơ');

    await listRow.trigger('click');
    await flushPromises();

    const drawer = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
    expect(drawer.text()).toContain('Chờ duyệt hồ sơ trực tuyến');
    expect(drawer.text()).not.toContain('Đã có mặt, chờ duyệt hồ sơ');
    const savedSection = drawer.findAll('section')
      .find((section) => section.find('h4').exists() && section.find('h4').text() === 'Thông tin xét duyệt đã lưu')!;
    expect(savedSection.text()).toContain('Chờ duyệt hồ sơ trực tuyến');
    const visitSection = drawer.findAll('section')
      .find((section) => section.find('h4').exists() && section.find('h4').text() === 'Buổi gặp tại trụ sở')!;
    expect(visitSection.text()).toContain('Hình thức xác minh trực tuyến không cần lịch hẹn tại trụ sở.');
    expect(visitSection.text()).not.toContain('Thợ chưa đặt lịch.');
    // The no-visit consequence is stated once in the drawer, not repeated in the mode block.
    expect(drawer.text().split('Hình thức xác minh trực tuyến không cần lịch hẹn tại trụ sở.').length - 1).toBe(1);
    expect(drawer.text()).not.toContain('Hồ sơ được xét duyệt trực tuyến');
  });

  it('keeps the visit-based label and expected visit for in-person and legacy profiles', async () => {
    const inPersonRow = {
      technicianId: 'tech-in-person', fullName: 'Trần Thị Hẹn', email: 'inperson@fixhome.vn', phoneNumber: null,
      identityVerifiedAt: '2026-11-13T03:00:00Z', stage: 'profile_review' as const, visit: null, missedVisits: 0,
      reviewMode: 'in_person' as const,
    };
    listReviews.mockResolvedValue([inPersonRow]);
    getReview.mockResolvedValue({
      ...mockDetail('tech-in-person', 'profile_review'),
      reviewMode: 'in_person',
      reviewToken: 'review-token-2',
      missingRequirements: [],
      visits: [],
    });
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();

    const inPersonListRow = wrapper.findAll('tbody tr')[0];
    expect(inPersonListRow.text()).toContain('Đã có mặt, chờ duyệt hồ sơ');
    expect(inPersonListRow.text()).not.toContain('Chờ duyệt hồ sơ trực tuyến');
    await inPersonListRow.trigger('click');
    await flushPromises();
    const inPersonDrawer = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
    expect(inPersonDrawer.text()).toContain('Đã có mặt, chờ duyệt hồ sơ');
    expect(inPersonDrawer.text()).toContain('Thợ chưa đặt lịch.');

    wrapper.unmount();
    listReviews.mockResolvedValue([{
      ...inPersonRow, technicianId: 'tech-legacy', fullName: 'Lê Văn Cũ', email: 'legacy@fixhome.vn', reviewMode: undefined,
    }]);
    getReview.mockResolvedValue(mockDetail('tech-legacy', 'profile_review'));
    const legacyWrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();

    const legacyListRow = legacyWrapper.findAll('tbody tr')[0];
    expect(legacyListRow.text()).toContain('Đã có mặt, chờ duyệt hồ sơ');
    expect(legacyListRow.text()).not.toContain('Chờ duyệt hồ sơ trực tuyến');
    await legacyListRow.trigger('click');
    await flushPromises();
    const legacyDrawer = legacyWrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
    expect(legacyDrawer.text()).toContain('Đã có mặt, chờ duyệt hồ sơ');
    expect(legacyDrawer.text()).toContain('Thợ chưa đặt lịch.');
    expect(legacyDrawer.text()).not.toContain('Chờ duyệt hồ sơ trực tuyến');
  });

  it('hides the online start and explains why when the backend capability is off, keeping in-person', async () => {
    useAuthStore().setAuth('token', {
      id: 'sm-1', fullName: 'Quản lý', email: 'sm@fixhome.vn', role: 'service_manager', status: 'ACTIVE',
    } as never);
    listReviews.mockResolvedValue([sampleRows[2]]);
    const detailFor = (onlineReviewEnabled: boolean) => ({
      ...mockDetail('tech-3', 'profile_review'),
      reviewMode: null,
      reviewToken: 'review-token-3',
      onlineReviewEnabled,
      missingRequirements: [],
    });
    getReview.mockResolvedValue(detailFor(false));
    const wrapper = mount(AdminProfileReviewsPage, {
      global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
    });
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    const drawer = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
    expect(drawer.text()).toContain('Hình thức hiện tại:');
    expect(drawer.text()).toContain('Chưa chọn hình thức');
    expect(drawer.text()).toContain(
      'Xác minh trực tuyến chưa khả dụng cho hồ sơ này. Vui lòng dùng hình thức gặp trực tiếp tại trụ sở.',
    );
    expect(drawer.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(false);
    expect(drawer.findAll('button').some((b) => b.text() === 'Yêu cầu gặp trực tiếp')).toBe(true);

    getReview.mockResolvedValue(detailFor(true));
    await drawer.trigger('click');
    await flushPromises();
    await wrapper.findAll('tbody tr')[0].trigger('click');
    await flushPromises();

    const reopened = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
    expect(reopened.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(true);
    expect(reopened.text()).not.toContain('chưa khả dụng');
  });

  it('shows only current-attempt appointments in the summary while the history keeps every visit', async () => {
    const visit = (id: string, status: string, officeName: string, isCurrentAttempt?: boolean) => ({
      id, status, scheduledAt: '2026-11-20T08:00:00Z', officeName, note: null,
      ...(isCurrentAttempt === undefined ? {} : { isCurrentAttempt }),
    });
    const open = async (visits: unknown[]) => {
      listReviews.mockResolvedValue([{ ...sampleRows[2], technicianId: 'tech-attempt' }]);
      getReview.mockResolvedValue({
        ...mockDetail('tech-attempt', 'profile_review'), reviewMode: 'in_person', reviewToken: 'review-token-1', missingRequirements: [], visits,
      });
      const wrapper = mount(AdminProfileReviewsPage, {
        global: { stubs: { teleport: true }, provide: { 'Symbol(router)': { push: vi.fn() } } },
      });
      await flushPromises();
      await wrapper.findAll('tbody tr')[0].trigger('click');
      await flushPromises();
      const drawer = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');
      const section = (title: string) => drawer.findAll('section')
        .find((s) => s.find('h4').exists() && s.find('h4').text() === title)!;
      return { wrapper, summary: section('Buổi gặp tại trụ sở').text(), history: section('Lịch sử hẹn tại trụ sở').text() };
    };

    // Fresh attempt: the old attendance is history only and attendance is not suggested as done.
    const fresh = await open([visit('v-old', 'attended', 'Trụ sở Cũ', false), visit('v-gone', 'missed', 'Trụ sở Cũ', false)]);
    expect(fresh.summary).not.toContain('Đã có mặt tại trụ sở');
    expect(fresh.summary).toContain('Thợ chưa đặt lịch.');
    expect(fresh.summary).toContain('ở mục "Lịch hẹn trụ sở"');
    expect(fresh.history).toContain('Đã có mặt · Trụ sở Cũ');
    expect(fresh.history).toContain('Vắng mặt · Trụ sở Cũ');
    expect(fresh.history).toContain('Thuộc lượt xét duyệt trước');
    fresh.wrapper.unmount();

    // Current appointment wins over an old open one, which is not shown as the appointment.
    const mixed = await open([visit('v-old', 'scheduled', 'Trụ sở Cũ', false), visit('v-now', 'scheduled', 'Trụ sở Mới', true)]);
    expect(mixed.summary).toContain('Trụ sở Mới');
    expect(mixed.summary).not.toContain('Trụ sở Cũ');
    expect(mixed.history).toContain('Trụ sở Cũ');
    expect(mixed.history).toContain('Trụ sở Mới');
    mixed.wrapper.unmount();

    // Current attendance is reported even when an older attempt also exists.
    const attended = await open([visit('v-old', 'scheduled', 'Trụ sở Cũ', false), visit('v-now', 'attended', 'Trụ sở Mới', true)]);
    expect(attended.summary).toContain('Đã có mặt tại trụ sở (Trụ sở Mới');
    expect(attended.summary).not.toContain('Trụ sở Cũ');
    attended.wrapper.unmount();

    // A backend that sends no flag keeps the legacy display: every visit is current.
    const legacyScheduled = await open([visit('v-1', 'scheduled', 'Trụ sở Legacy')]);
    expect(legacyScheduled.summary).toContain('Trụ sở Legacy');
    expect(legacyScheduled.summary).not.toContain('Thợ chưa đặt lịch.');
    expect(legacyScheduled.history).not.toContain('Thuộc lượt xét duyệt trước');
    legacyScheduled.wrapper.unmount();
    const legacyAttended = await open([visit('v-2', 'attended', 'Trụ sở Legacy')]);
    expect(legacyAttended.summary).toContain('Đã có mặt tại trụ sở (Trụ sở Legacy');
  });

  it('sends a neutral next-step message after confirming an identity', async () => {
    useAuthStore().setAuth('token', {
      id: 'sm-1', fullName: 'Service Manager', email: 'sm@fixhome.vn', role: 'SERVICE_MANAGER', status: 'ACTIVE',
    } as never);
    const verification = {
      id: 'v-1', technicianId: 'tech-1', status: 'PENDING', submittedAt: '2026-12-01T08:00:00Z', documents: [],
      identityCardNumber: '012345678901',
      technician: { id: 'tech-1', fullName: 'Nguyễn Văn A', email: 'tech@example.vn', phoneNumber: '0900000000', citizenIdNumber: '012345678901' },
      faceMatchScore: null,
    };
    getVerifications.mockResolvedValue({ data: [verification], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    const wrapper = mount(ConsoleTechniciansPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text() === 'Xác nhận')!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Hồ sơ chuyển sang bước xác minh hồ sơ và kỹ năng đăng ký');
    expect(wrapper.text()).not.toContain('sau buổi gặp');
  });
});
