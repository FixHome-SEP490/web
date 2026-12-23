import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import { FORBIDDEN, SESSION_EXPIRED } from '../src/utils/user-facing-error';
import { flushPromises, mount } from '@vue/test-utils';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// QA 22/11/2026: sau khi mở lại hồ sơ, khung chi tiết vẫn hiện "Duyệt hồ sơ" dù thợ chưa gặp lại;
// bấm vào chỉ ra lỗi chung. Nút duyệt chỉ có khi hồ sơ đang ở bước duyệt (đã gặp trực tiếp).
const { listReviews, reviewSummary, getReview, approveReview, setReviewMode, reopenReview, rejectReview } = vi.hoisted(() => ({
  reviewSummary: vi.fn(() => Promise.resolve({ state: 'unavailable' })),
  listReviews: vi.fn(), getReview: vi.fn(), approveReview: vi.fn(), setReviewMode: vi.fn(), reopenReview: vi.fn(), rejectReview: vi.fn(),
}));
// F09: a server without paging answers the old array; the page reads it through listReviewsPage as { paged: false }.
const { oldServerPage } = vi.hoisted(() => ({
  oldServerPage: (listReviews: (q: { stage?: string }) => unknown) => (q: { stage?: string }) =>
    Promise.resolve(listReviews(q.stage ? { stage: q.stage } : {})).then((rows) => ({ paged: false, rows })),
}));
vi.mock('../src/api/admin-office-visits.api', () => ({
  adminOfficeVisitsApi: { listReviews, listReviewsPage: oldServerPage(listReviews), reviewSummary, getReview, approveReview, reopenReview, rejectReview, setReviewMode },
}));
vi.mock('../src/api/admin-verifications.api', () => ({ adminVerificationsApi: { getDocumentAccess: vi.fn() } }));

import AdminProfileReviewsPage from '../src/pages/console/admin/AdminProfileReviewsPage.vue';

const row = { technicianId: 't1', fullName: 'Thợ Thử', email: 't1@x.vn', phoneNumber: null, identityVerifiedAt: '2026-11-13T03:00:00Z', stage: null, visit: null, missedVisits: 0 };
const detail = (stage: string) => ({
  technicianId: 't1',
  stage,
  technician: { fullName: 'Thợ Thử', email: 't1@x.vn', phoneNumber: null, citizenIdNumber: null },
  profile: { yearsExperience: 1, bio: null, fullAddress: null, serviceRadiusKm: 10, serviceAreas: [], rejectionReason: null },
  skills: [],
  verificationId: null,
  faceMatchScore: null,
  documents: [],
  visits: [],
});

async function open(stage: string) {
  listReviews.mockResolvedValue([{ ...row, stage }]);
  getReview.mockResolvedValue(detail(stage));
  const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true } } });
  await flushPromises();
  await wrapper.findAll('button').find((b) => b.text() === 'Xem hồ sơ')!.trigger('click');
  await flushPromises();
  return wrapper.findAll('button').map((b) => b.text());
}

describe('Profile review actions follow the review stage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE' } as never);
  });

  it('offers approval only after the office visit', async () => {
    expect(await open('profile_review')).toEqual(expect.arrayContaining(['Duyệt hồ sơ', 'Từ chối']));
    expect(await open('visit_required')).not.toContain('Duyệt hồ sơ');
    expect(await open('visit_scheduled')).not.toContain('Duyệt hồ sơ');
  });

  it('offers only reopening on a rejected profile', async () => {
    const buttons = await open('profile_rejected');
    expect(buttons).toContain('Mở lại hồ sơ');
    expect(buttons).not.toContain('Duyệt hồ sơ');
    expect(buttons).not.toContain('Từ chối');
  });
});

describe('Profile review is read-only for the admin', () => {
  it('shows no decision button to the admin, even on a profile waiting for review', async () => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'a1', fullName: 'Admin', email: 'a@example.test', role: 'admin', status: 'ACTIVE' } as never);
    expect(await open('profile_review')).not.toEqual(expect.arrayContaining(['Duyệt hồ sơ']));
    expect(await open('profile_rejected')).not.toContain('Mở lại hồ sơ');
  });
});

describe('Profile review: a skill left unconfirmed needs a reason', () => {
  const skill = (id: string, name: string) => ({ id, serviceName: name, categoryId: 'c1', categoryName: 'Điều hòa', declaredLevel: 'INTERMEDIATE', level: 'INTERMEDIATE', verificationStatus: 'pending' });

  it('blocks the approval without one, then sends the reason with the decision', async () => {
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', { id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE' } as never);
    listReviews.mockResolvedValue([{ ...row, stage: 'profile_review' }]);
    getReview.mockResolvedValue({ ...detail('profile_review'), skills: [skill('s1', 'Lắp đặt điều hòa'), skill('s2', 'Sửa điều hòa')] });
    approveReview.mockResolvedValue(undefined);
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === 'Xem hồ sơ')!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="skill-group-toggle-Điều hòa"]').trigger('click');
    await wrapper.get('[data-testid="skill-approve-s2"]').setValue(false);
    const approveButton = () => wrapper.findAll('button').find((b) => b.text() === 'Duyệt hồ sơ')!;
    await approveButton().trigger('click');
    await flushPromises();
    expect(approveReview).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Ghi lý do (ít nhất 5 ký tự)');
    await wrapper.get('[data-testid="skill-reason-s2"]').setValue('Bằng chưa rõ cấp');
    await approveButton().trigger('click');
    await flushPromises();
    expect(approveReview).toHaveBeenCalledWith('t1', [
      expect.objectContaining({ skillId: 's1', approved: true, reason: undefined }),
      expect.objectContaining({ skillId: 's2', approved: false, reason: 'Bằng chưa rõ cấp' }),
    ], expect.objectContaining({
      expectedReviewToken: undefined,
      scope: expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    }));
  });
});

describe('Online profile verification', () => {
  const reviewDetail = (overrides: Record<string, unknown> = {}) => ({
    ...detail('profile_review'),
    reviewMode: null,
    reviewToken: 'review-token-1',
    onlineReviewEnabled: true,
    missingRequirements: [],
    ...overrides,
  });

  const serviceManager = () => useAuthStore().setAuth('token', {
    id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE',
  } as never);

  async function openReview(d: unknown) {
    listReviews.mockResolvedValue([{ ...row, stage: 'profile_review' }]);
    getReview.mockResolvedValue(d);
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === 'Xem hồ sơ')!.trigger('click');
    await flushPromises();
    return wrapper;
  }

  const button = (wrapper: ReturnType<typeof mount>, text: string) =>
    wrapper.findAll('button').find((b) => b.text() === text)!;

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    serviceManager();
  });

  it('lets the Service Manager choose online verification and sends the review token with session scope', async () => {
    setReviewMode.mockResolvedValue({ technicianId: 't1', reviewMode: 'online', stage: 'profile_review', reviewToken: 'review-token-2' });
    const wrapper = await openReview(reviewDetail());
    expect(wrapper.text()).toContain('Hình thức xác minh');
    expect(wrapper.text()).toContain('Chưa chọn hình thức');

    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();

    expect(setReviewMode).toHaveBeenCalledWith(
      't1',
      { mode: 'online', expectedReviewToken: 'review-token-1' },
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
    const drawer = wrapper.get('[aria-labelledby="profile-review-title"]');
    expect(drawer.text()).toContain('Đã chọn xác minh trực tuyến cho hồ sơ này.');
    // While the drawer is open the save feedback lives inside it, once, and not behind the backdrop.
    expect(wrapper.text().split('Đã chọn xác minh trực tuyến cho hồ sơ này.').length - 1).toBe(1);
  });

  it('requires an internal 5-character reason before requiring a meeting at the office', async () => {
    setReviewMode.mockResolvedValue({ technicianId: 't1', reviewMode: 'in_person', stage: 'profile_review', reviewToken: 'review-token-2' });
    const wrapper = await openReview(reviewDetail());

    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    const confirm = () => wrapper.findAll('button').find((b) => b.text() === 'Lưu hình thức')!;
    await confirm().trigger('click');
    await flushPromises();
    expect(setReviewMode).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('ít nhất 5 ký tự');

    await wrapper.get('#profile-mode-reason').setValue('  Cần đối chiếu bản gốc tại trụ sở  ');
    await confirm().trigger('click');
    await flushPromises();
    expect(setReviewMode).toHaveBeenCalledWith(
      't1',
      { mode: 'in_person', reason: 'Cần đối chiếu bản gốc tại trụ sở', expectedReviewToken: 'review-token-1' },
      expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    );
  });

  it('sends the review and per-skill versions on approval and ignores skills no longer active', async () => {
    const skill = (id: string, isActive: boolean, reviewVersion: string) => ({
      id, serviceName: `Dịch vụ ${id}`, categoryId: 'c1', categoryName: 'Điều hòa',
      declaredLevel: 'INTERMEDIATE', level: 'INTERMEDIATE', verificationStatus: 'pending', isActive, reviewVersion,
    });
    approveReview.mockResolvedValue(undefined);
    const wrapper = await openReview(reviewDetail({ skills: [skill('s1', true, 'v1'), skill('s2', false, 'v2')] }));

    await button(wrapper, 'Duyệt hồ sơ').trigger('click');
    await flushPromises();

    expect(approveReview).toHaveBeenCalledWith(
      't1',
      [expect.objectContaining({ skillId: 's1', approved: true, expectedSkillReviewVersion: 'v1' })],
      expect.objectContaining({
        expectedReviewToken: 'review-token-1',
        scope: expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
      }),
    );
    const sent = (approveReview.mock.calls.at(-1)?.[1] as Array<{ skillId: string }>) ?? [];
    expect(sent.some((decision) => decision.skillId === 's2')).toBe(false);
    // A completed approval legitimately closes the drawer and reports once on the list.
    expect(wrapper.find('[aria-labelledby="profile-review-title"]').exists()).toBe(false);
    expect(wrapper.text().split('Đã duyệt hồ sơ.').length - 1).toBe(1);
  });

  it('reloads the drawer on a 409 conflict without resubmitting the action', async () => {
    setReviewMode.mockRejectedValue({ response: { status: 409 } });
    const wrapper = await openReview(reviewDetail());

    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();

    expect(setReviewMode).toHaveBeenCalledTimes(1);
    expect(getReview.mock.calls.length).toBeGreaterThan(1);
    expect(wrapper.text()).toContain('Đã tải lại dữ liệu mới nhất');
  });

  it('keeps the Admin read-only while still showing the chosen mode', async () => {
    useAuthStore().setAuth('token', {
      id: 'a1', fullName: 'Admin', email: 'a@example.test', role: 'admin', status: 'ACTIVE',
    } as never);
    const wrapper = await openReview(reviewDetail());

    expect(wrapper.text()).toContain('Hình thức xác minh');
    expect(wrapper.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(false);
    expect(wrapper.findAll('button').some((b) => b.text() === 'Yêu cầu gặp trực tiếp')).toBe(false);
    expect(wrapper.findAll('button').some((b) => b.text() === 'Duyệt hồ sơ')).toBe(false);
  });

  it('offers the online start only while the backend enables online review', async () => {
    const enabled = await openReview(reviewDetail());
    expect(button(enabled, 'Xác minh trực tuyến')).toBeTruthy();
    enabled.unmount();

    const disabled = await openReview(reviewDetail({ onlineReviewEnabled: false }));
    expect(disabled.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(false);
    expect(button(disabled, 'Yêu cầu gặp trực tiếp')).toBeTruthy();
    expect(disabled.text()).toContain(
      'Xác minh trực tuyến chưa khả dụng cho hồ sơ này. Vui lòng dùng hình thức gặp trực tiếp tại trụ sở.',
    );
    disabled.unmount();

    const legacy = await openReview(reviewDetail({ onlineReviewEnabled: undefined }));
    expect(legacy.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(false);
    expect(button(legacy, 'Yêu cầu gặp trực tiếp')).toBeTruthy();
    legacy.unmount();
  });

  it('keeps an existing online attempt visible without offering a second online start', async () => {
    const wrapper = await openReview(reviewDetail({ reviewMode: 'online', onlineReviewEnabled: false }));

    expect(wrapper.text()).toContain('Hình thức hiện tại:');
    expect(wrapper.text()).toContain('Xác minh trực tuyến');
    expect(wrapper.findAll('button').some((b) => b.text() === 'Xác minh trực tuyến')).toBe(false);
    expect(wrapper.text()).not.toContain('chưa khả dụng');
  });

  it('sends the review token and session scope when reopening a rejected profile', async () => {
    reopenReview.mockResolvedValue(undefined);
    const wrapper = await openReview({ ...detail('profile_rejected'), reviewToken: 'review-token-1' });

    await button(wrapper, 'Mở lại hồ sơ').trigger('click');
    await flushPromises();

    expect(reopenReview).toHaveBeenCalledWith('t1', expect.objectContaining({
      expectedReviewToken: 'review-token-1',
      scope: expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    }));
  });

  it('sends the review token and session scope when rejecting a profile', async () => {
    rejectReview.mockResolvedValue(undefined);
    const wrapper = await openReview(reviewDetail());

    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-reject-reason').setValue('Bản công chứng không rõ');
    const rejectButtons = wrapper.findAll('button').filter((b) => b.text() === 'Từ chối');
    await rejectButtons.at(-1)!.trigger('click');
    await flushPromises();

    expect(rejectReview).toHaveBeenCalledWith('t1', 'Bản công chứng không rõ', expect.objectContaining({
      expectedReviewToken: 'review-token-1',
      scope: expect.objectContaining({ accessToken: 'token', signal: expect.any(AbortSignal) }),
    }));
  });
});

// Appointments of an earlier attempt stay in the history but never speak for the current attempt; an open one still blocks online.
describe('Online change and earlier-attempt appointments', () => {
  const visit = (id: string, status: string, officeName: string, isCurrentAttempt?: boolean) => ({
    id, status, scheduledAt: '2026-11-20T08:00:00Z', officeName, note: null,
    ...(isCurrentAttempt === undefined ? {} : { isCurrentAttempt }),
  });
  const reviewDetail = (visits: unknown[]) => ({
    ...detail('profile_review'), reviewMode: null, reviewToken: 'review-token-1', onlineReviewEnabled: true, missingRequirements: [], visits,
  });
  const openWith = async (visits: unknown[]) => {
    listReviews.mockResolvedValue([{ ...row, stage: 'profile_review' }]);
    getReview.mockResolvedValue(reviewDetail(visits));
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === 'Xem hồ sơ')!.trigger('click');
    await flushPromises();
    return wrapper;
  };
  const onlineButton = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll('button').find((b) => b.text() === 'Xác minh trực tuyến')!;

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().setAuth('token', {
      id: 'sm1', fullName: 'Quản lý', email: 'sm@example.test', role: 'service_manager', status: 'ACTIVE',
    } as never);
  });

  it('blocks online while an earlier attempt still has an open SCHEDULED visit, without changing it', async () => {
    const wrapper = await openWith([visit('v-old', 'scheduled', 'Trụ sở Cũ', false)]);
    const drawerText = wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]').text();

    expect(onlineButton(wrapper).attributes('disabled')).toBeDefined();
    expect(drawerText).toContain('lượt xét duyệt trước');
    // The current attempt has no appointment, while the old one stays visible in the history.
    expect(drawerText).toContain('Thợ chưa đặt lịch.');
    expect(drawerText).toContain('Đã đặt lịch · Trụ sở Cũ');
    expect(drawerText).toContain('Thuộc lượt xét duyệt trước');
    await onlineButton(wrapper).trigger('click');
    await flushPromises();
    expect(setReviewMode).not.toHaveBeenCalled();
  });

  it('still blocks online for a current or legacy SCHEDULED visit and allows it when only history remains', async () => {
    for (const blocking of [visit('v-now', 'scheduled', 'Trụ sở Mới', true), visit('v-legacy', 'scheduled', 'Trụ sở Cũ')]) {
      const wrapper = await openWith([blocking]);
      expect(onlineButton(wrapper).attributes('disabled')).toBeDefined();
      wrapper.unmount();
    }

    setReviewMode.mockResolvedValue({ technicianId: 't1', reviewMode: 'online', stage: 'profile_review', reviewToken: 'review-token-2' });
    const wrapper = await openWith([
      visit('v-a', 'attended', 'Trụ sở Cũ', false),
      visit('v-b', 'missed', 'Trụ sở Cũ', false),
      visit('v-c', 'cancelled', 'Trụ sở Cũ', true),
    ]);
    expect(onlineButton(wrapper).attributes('disabled')).toBeUndefined();
    await onlineButton(wrapper).trigger('click');
    await flushPromises();
    expect(setReviewMode).toHaveBeenCalledTimes(1);
  });
});

describe('Review drafts and in-flight mutations stay in their dossier', () => {
  const skillFor = (id: string) => ({
    id, serviceName: 'Điều hòa', categoryId: 'c1', categoryName: 'Điều hòa',
    declaredLevel: 'INTERMEDIATE', level: 'INTERMEDIATE', verificationStatus: 'pending',
    isActive: true, reviewVersion: 'v1',
  });

  const reviewDetail = (technicianId: string) => ({
    ...detail('profile_review'),
    technicianId,
    technician: {
      fullName: `Kỹ thuật viên ${technicianId}`,
      email: `${technicianId}@x.vn`,
      phoneNumber: null,
      citizenIdNumber: null,
    },
    skills: [skillFor(`${technicianId}-s1`)],
    reviewMode: null,
    reviewToken: `review-token-${technicianId}`,
    onlineReviewEnabled: true,
    missingRequirements: [],
  });

  const listRows = () => [
    { ...row, technicianId: 't1', stage: 'profile_review' },
    { ...row, technicianId: 't2', fullName: 'Thợ Hai', email: 't2@x.vn', stage: 'profile_review' },
  ];

  const serviceManager = (id = 'sm1', token = 'token') => useAuthStore().setAuth(token, {
    id, fullName: 'Quản lý', email: `${id}@example.test`, role: 'service_manager', status: 'ACTIVE',
  } as never);

  async function mountReviews(details: Record<string, unknown>) {
    listReviews.mockResolvedValue(listRows());
    getReview.mockImplementation((id: string) => Promise.resolve(details[id]));
    const wrapper = mount(AdminProfileReviewsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();
    return wrapper;
  }

  const openRow = async (wrapper: ReturnType<typeof mount>, index: number) => {
    await wrapper.findAll('tbody tr')[index].trigger('click');
    await flushPromises();
  };

  const button = (wrapper: ReturnType<typeof mount>, text: string) =>
    wrapper.findAll('button').find((b) => b.text() === text)!;

  const drawer = (wrapper: ReturnType<typeof mount>) =>
    wrapper.get('[role="dialog"][aria-labelledby="profile-review-title"]');

  const valueOf = (wrapper: ReturnType<typeof mount>, selector: string) =>
    (wrapper.get(selector).element as HTMLTextAreaElement).value;

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    serviceManager();
  });

  it('does not close or notify the replacement dossier when an old approval resolves late', async () => {
    const pending = deferred<void>();
    approveReview.mockReturnValue(pending.promise);
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Duyệt hồ sơ').trigger('click');

    await drawer(wrapper).trigger('click');
    await flushPromises();
    await openRow(wrapper, 1);
    const reads = getReview.mock.calls.length;

    pending.resolve();
    await flushPromises();

    expect(drawer(wrapper).exists()).toBe(true);
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên t2');
    expect(wrapper.text()).not.toContain('Đã duyệt hồ sơ.');
    expect(getReview.mock.calls.length).toBe(reads);
  });

  it('does not reload or report a late conflict after the staff session changed', async () => {
    const pending = deferred<never>();
    setReviewMode.mockReturnValue(pending.promise);
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    const reads = getReview.mock.calls.length;

    serviceManager('sm2', 'replacement-token');
    await flushPromises();
    pending.reject({ response: { status: 409 } });
    await flushPromises();

    expect(getReview.mock.calls.length).toBe(reads);
    expect(wrapper.text()).not.toContain('Đã tải lại dữ liệu mới nhất');
  });

  it('does not show a late mutation failure on the dossier that replaced it', async () => {
    const pending = deferred<void>();
    setReviewMode.mockReturnValue(pending.promise);
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await drawer(wrapper).trigger('click');
    await flushPromises();
    await openRow(wrapper, 1);

    pending.reject(new Error('mất kết nối'));
    await flushPromises();

    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên t2');
    expect(wrapper.text()).not.toContain('Chưa lưu được hình thức xác minh.');
  });

  // V6 WEB-01: the save itself is done; the reads after it (dossier, then list) are still running.
  it('a save of A whose dossier re-read is still running never shows its banner in B', async () => {
    setReviewMode.mockResolvedValue(undefined);
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    const reread = deferred<unknown>();
    getReview.mockImplementationOnce(() => reread.promise);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();
    await openRow(wrapper, 1);
    reread.resolve(reviewDetail('t1'));
    await flushPromises();
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên t2');
    expect(wrapper.text()).not.toContain('Đã chọn xác minh trực tuyến cho hồ sơ này.');
  });

  it('a save of A whose list reload is still running never shows its banner after the drawer closed', async () => {
    setReviewMode.mockResolvedValue(undefined);
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    const reload = deferred<unknown>();
    listReviews.mockReturnValueOnce(reload.promise);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();
    await drawer(wrapper).trigger('click');
    await flushPromises();
    reload.resolve(listRows());
    await flushPromises();
    expect(wrapper.find('[role="dialog"][aria-labelledby="profile-review-title"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Đã chọn xác minh trực tuyến cho hồ sơ này.');
  });

  it('V6 WEB-01: a save of A that stays on A still says so', async () => {
    setReviewMode.mockResolvedValue(undefined);
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Đã chọn xác minh trực tuyến cho hồ sơ này.');
  });

  it('clears the internal in-person reason when the dialog is cancelled', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-mode-reason').setValue('Lý do nội bộ cũ');
    await button(wrapper, 'Quay lại').trigger('click');
    await flushPromises();
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);

    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('does not carry the internal in-person reason across a drawer close and same-ID reopen', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-mode-reason').setValue('Lý do nội bộ cũ');
    await drawer(wrapper).trigger('click');
    await flushPromises();

    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('does not carry the internal in-person reason into another dossier', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-mode-reason').setValue('Lý do nội bộ cũ');

    await openRow(wrapper, 1);
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('closes the in-person dialog and clears the reason when the staff session changes', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-mode-reason').setValue('Lý do nội bộ cũ');

    serviceManager('sm2', 'replacement-token');
    await flushPromises();
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);

    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('keeps the rejection reason inside the dossier and clears it on cancel', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-reject-reason').setValue('Bản công chứng không rõ');
    await button(wrapper, 'Quay lại').trigger('click');
    await flushPromises();
    expect(wrapper.find('#profile-reject-reason').exists()).toBe(false);

    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-reject-reason').setValue('Lý do nội bộ cũ');
    await openRow(wrapper, 1);
    expect(wrapper.find('#profile-reject-reason').exists()).toBe(false);
    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-reject-reason')).toBe('');
  });

  const rotatedDetail = () => ({ ...reviewDetail('t1'), reviewToken: 'review-token-t1-rotated' });
  const openModeDialog = async (wrapper: ReturnType<typeof mount>, reason: string) => {
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-mode-reason').setValue(reason);
  };

  it('drops the internal mode reason when a 409 reload rotates the token of the same technician', async () => {
    setReviewMode.mockRejectedValue({ response: { status: 409 } });
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    getReview.mockImplementation(() => Promise.resolve(rotatedDetail()));
    await openModeDialog(wrapper, 'Lý do nội bộ cũ');

    await button(wrapper, 'Lưu hình thức').trigger('click');
    await flushPromises();

    expect(setReviewMode).toHaveBeenCalledTimes(1);
    expect(setReviewMode.mock.calls[0][1]).toMatchObject({ reason: 'Lý do nội bộ cũ', expectedReviewToken: 'review-token-t1' });
    expect(wrapper.text()).toContain('Đã tải lại dữ liệu mới nhất');
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);

    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
    await button(wrapper, 'Lưu hình thức').trigger('click');
    await flushPromises();
    // The empty reopened dialog is validated locally; the old reason is never sent again.
    expect(setReviewMode).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('ít nhất 5 ký tự');
  });

  it('drops the rejection reason when a 409 reload rotates the token of the same technician', async () => {
    rejectReview.mockRejectedValue({ response: { status: 409 } });
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    getReview.mockImplementation(() => Promise.resolve(rotatedDetail()));
    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    await wrapper.get('#profile-reject-reason').setValue('Bản công chứng không rõ');
    await wrapper.findAll('button').filter((b) => b.text() === 'Từ chối').at(-1)!.trigger('click');
    await flushPromises();
    expect(rejectReview).toHaveBeenCalledTimes(1);

    await button(wrapper, 'Từ chối').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-reject-reason')).toBe('');
    await wrapper.findAll('button').filter((b) => b.text() === 'Từ chối').at(-1)!.trigger('click');
    await flushPromises();
    expect(rejectReview).toHaveBeenCalledTimes(1);
  });

  it('hides an open draft when the current dossier is reloaded with a different token, but keeps it on the same token', async () => {
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await openModeDialog(wrapper, 'Lý do nội bộ cũ');

    await openRow(wrapper, 0);
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('Lý do nội bộ cũ');

    getReview.mockImplementation(() => Promise.resolve(rotatedDetail()));
    await openRow(wrapper, 0);
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('closes the drawer, aborts its requests and clears drafts on a 401 of the current mutation', async () => {
    setReviewMode.mockRejectedValue({ response: { status: 401 } });
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    await openModeDialog(wrapper, 'Lý do nội bộ cũ');
    const reads = getReview.mock.calls.length;

    await button(wrapper, 'Lưu hình thức').trigger('click');
    await flushPromises();

    const scope = setReviewMode.mock.calls[0][2] as { signal: AbortSignal };
    expect(scope.signal.aborted).toBe(true);
    expect(wrapper.find('[role="dialog"][aria-labelledby="profile-review-title"]').exists()).toBe(false);
    expect(wrapper.find('#profile-mode-reason').exists()).toBe(false);
    expect(wrapper.text()).toContain(SESSION_EXPIRED);
    // No retry, reload or session change is triggered by the page.
    expect(setReviewMode).toHaveBeenCalledTimes(1);
    expect(getReview.mock.calls.length).toBe(reads);
    expect(useAuthStore().token).toBe('token');

    await openRow(wrapper, 0);
    await button(wrapper, 'Yêu cầu gặp trực tiếp').trigger('click');
    await flushPromises();
    expect(valueOf(wrapper, '#profile-mode-reason')).toBe('');
  });

  it('ignores a late 401 of an old mutation after another dossier or account took over', async () => {
    const first = deferred<never>();
    setReviewMode.mockReturnValue(first.promise);
    const wrapper = await mountReviews({ t1: reviewDetail('t1'), t2: reviewDetail('t2') });
    await openRow(wrapper, 0);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await drawer(wrapper).trigger('click');
    await flushPromises();
    await openRow(wrapper, 1);
    const reads = getReview.mock.calls.length;

    first.reject({ response: { status: 401 } });
    await flushPromises();

    expect(drawer(wrapper).exists()).toBe(true);
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên t2');
    expect(wrapper.text()).not.toContain(SESSION_EXPIRED);
    expect((getReview.mock.calls.at(-1)?.[1] as { signal: AbortSignal }).signal.aborted).toBe(false);
    expect(getReview.mock.calls.length).toBe(reads);

    const second = deferred<never>();
    setReviewMode.mockReturnValue(second.promise);
    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    serviceManager('sm2', 'replacement-token');
    await flushPromises();
    await openRow(wrapper, 0);
    second.reject({ response: { status: 401 } });
    await flushPromises();

    expect(drawer(wrapper).exists()).toBe(true);
    expect(wrapper.text()).toContain('Xác minh hồ sơ: Kỹ thuật viên t1');
    expect(wrapper.text()).not.toContain(SESSION_EXPIRED);
    expect(useAuthStore().token).toBe('replacement-token');
  });

  it('treats a 403 of the staff write as a missing permission, not an expired session', async () => {
    setReviewMode.mockRejectedValue({ response: { status: 403 } });
    const wrapper = await mountReviews({ t1: reviewDetail('t1') });
    await openRow(wrapper, 0);
    const reads = getReview.mock.calls.length;

    await button(wrapper, 'Xác minh trực tuyến').trigger('click');
    await flushPromises();

    expect(drawer(wrapper).exists()).toBe(true);
    expect(drawer(wrapper).text()).toContain(FORBIDDEN);
    expect(wrapper.text()).not.toContain(SESSION_EXPIRED);
    expect((setReviewMode.mock.calls[0][2] as { signal: AbortSignal }).signal.aborted).toBe(false);
    expect(getReview.mock.calls.length).toBe(reads);
  });
});
