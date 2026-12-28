// Service manager review of check-in faces that did not match the registered face (PO 20/11/2026): the list
// opens waiting requests first, the drawer shows the check-in photo beside the registered one, approving needs
// no reason, rejecting needs one of at least 5 characters, and the managers' notices open this page.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), review: vi.fn() }));
vi.mock('../src/api/checkin-face-reviews.api', () => ({ checkinFaceReviewsApi: api }));

import ConsoleCheckinFacesPage from '../src/pages/console/ConsoleCheckinFacesPage.vue';
import router from '../src/router';
import { consoleNavigation } from '../src/components/console/console-navigation';
import { getNotificationCategory, type NotificationItem } from '../src/api/notifications.api';
import { keysChangedBy, queryKeys } from '../src/lib/query-keys';

const stubs = { teleport: true };

const row = {
  id: 'r1',
  status: 'pending',
  similarity: 52.5,
  createdAt: '2026-11-20T09:00:00Z',
  reviewedAt: null,
  reviewNote: null,
  orderId: 'o1',
  orderCode: 'FH-2026-0001',
  technicianId: 't1',
  technicianName: 'Trần Văn Bình',
};
const detail = {
  ...row,
  retakeCount: 1,
  checkinPhotoUrl: 'https://storage.example/checkin.jpg',
  registeredPhotoUrl: 'https://storage.example/registered.jpg',
};

// The drawer and the confirm dialog both have a button with this text: the dialog is the later one.
const lastButton = (w: VueWrapper, text: string) => w.findAll('button').filter((b) => b.text().trim() === text).at(-1)!;

async function mountPage(): Promise<VueWrapper> {
  const w = mount(ConsoleCheckinFacesPage, { global: { stubs, plugins: [router] } });
  await flushPromises();
  return w;
}

// F03: approval opens only once both photos have actually loaded in the browser.
async function showBothPhotos(w: VueWrapper) {
  await w.get('[data-testid="cf-photo-checkin"]').trigger('load');
  await w.get('[data-testid="cf-photo-registered"]').trigger('load');
}

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue({ items: [row], total: 1, page: 1, pageSize: 20 });
  api.get.mockResolvedValue(detail);
  api.review.mockResolvedValue(undefined);
});

describe('Check-in face review page', () => {
  it('is for service managers and admins, and listed in the manager menu', () => {
    const route = router.resolve('/console/checkin-faces').matched.at(-1);
    expect(route?.meta.roles).toEqual(['SERVICE_MANAGER', 'ADMIN']);
    const items = consoleNavigation('SERVICE_MANAGER').flatMap((group) => group.items);
    expect(items.some((entry) => entry.path === '/console/checkin-faces')).toBe(true);
  });

  it('lists waiting requests first with the technician, order and match', async () => {
    const w = await mountPage();
    expect(api.list).toHaveBeenCalledWith('pending', 1, 20);
    expect(w.text()).toContain('Trần Văn Bình');
    expect(w.text()).toContain('FH-2026-0001');
    expect(w.text()).toContain('52.5%');
    expect(w.text()).toContain('Chờ xác nhận');
  });

  it('reads the list again for another status', async () => {
    const w = await mountPage();
    await w.get('[data-testid="cf-status-filter"]').setValue('rejected');
    await flushPromises();
    expect(api.list).toHaveBeenLastCalledWith('rejected', 1, 20);
  });

  it('shows the check-in photo beside the registered face in the drawer', async () => {
    const w = await mountPage();
    await w.get('[data-testid="cf-open-r1"]').trigger('click');
    await flushPromises();
    const drawer = w.get('[data-testid="checkin-face-drawer"]');
    expect(api.get).toHaveBeenCalledWith('r1');
    expect(drawer.findAll('img').map((img) => img.attributes('src'))).toEqual([
      'https://storage.example/checkin.jpg',
      'https://storage.example/registered.jpg',
    ]);
    expect(drawer.get('[data-testid="cf-similarity"]').text()).toBe('52.5%');
  });

  it('approves without a reason and reads the list again', async () => {
    const w = await mountPage();
    await w.get('[data-testid="cf-open-r1"]').trigger('click');
    await flushPromises();
    const calls = api.list.mock.calls.length;
    await showBothPhotos(w);
    await w.get('[data-testid="cf-drawer-approve"]').trigger('click');
    await flushPromises();
    expect(api.review).toHaveBeenCalledWith('r1', { approve: true });
    expect(w.text()).toContain('Đã xác nhận khuôn mặt');
    expect(api.list.mock.calls.length).toBeGreaterThan(calls);
  });

  it('labels warranty face reviews in the queue and links to the warranty claim inside the drawer', async () => {
    const warrantyRow = { ...row, id: 'r2', kind: 'warranty' as const, warrantyClaimId: 'claim-w2' };
    api.list.mockResolvedValue({ items: [warrantyRow], total: 1, page: 1, pageSize: 20 });
    api.get.mockResolvedValue({ ...detail, ...warrantyRow });
    const w = await mountPage();
    expect(w.text()).toContain('Bảo hành');
    await w.get('[data-testid="cf-open-r2"]').trigger('click');
    await flushPromises();
    const drawer = w.get('[data-testid="checkin-face-drawer"]');
    expect(drawer.text()).toContain('Xem bảo hành');
  });

  it('needs a reason of at least 5 characters to reject', async () => {
    const w = await mountPage();
    await w.get('[data-testid="cf-open-r1"]').trigger('click');
    await flushPromises();
    await w.get('[data-testid="cf-drawer-reject"]').trigger('click');
    await flushPromises();
    await w.get('#cf-reject-note').setValue('  mờ ');
    await lastButton(w, 'Từ chối ảnh check-in').trigger('click');
    await flushPromises();
    expect(api.review).not.toHaveBeenCalled();
    expect(w.text()).toContain('ít nhất 5 ký tự');
    await w.get('#cf-reject-note').setValue('Khuôn mặt không giống ảnh đăng ký');
    await lastButton(w, 'Từ chối ảnh check-in').trigger('click');
    await flushPromises();
    expect(api.review).toHaveBeenCalledWith('r1', { approve: false, note: 'Khuôn mặt không giống ảnh đăng ký' });
  });
});

describe('Check-in face notices and cache', () => {
  const notice = (type: string): NotificationItem => ({
    id: 'n1', userId: 'u1', type, title: 'Test', message: 'Test', referenceType: 'SERVICE_ORDER', referenceId: 'o1',
    isRead: false, createdAt: '2026-11-20T09:00:00Z',
  });

  it('labels the manager notices as warnings and the answers by outcome', () => {
    for (const type of ['CHECKIN_FACE_FLAGGED', 'CHECKIN_FACE_REVIEW_REQUIRED', 'CHECKIN_FACE_REVIEW_OVERDUE']) {
      expect(getNotificationCategory(notice(type))).toMatchObject({ severity: 'warning', eventLabel: 'Xác nhận khuôn mặt' });
    }
    expect(getNotificationCategory(notice('CHECKIN_FACE_APPROVED'))).toMatchObject({ severity: 'success' });
    expect(getNotificationCategory(notice('CHECKIN_FACE_REJECTED'))).toMatchObject({ severity: 'error' });
  });

  it('refreshes the review list and orders after a decision', () => {
    const keys = keysChangedBy('/api/v1/service-manager/checkin-face-reviews/r1/review');
    expect(keys).toContainEqual(queryKeys.checkinFaceReviews.all);
    expect(keys).toContainEqual(queryKeys.orders.all);
  });

  describe('F03: approval needs both photos on screen', () => {
    const approveDisabled = (w: VueWrapper) => w.get('[data-testid="cf-drawer-approve"]').attributes('disabled') !== undefined;

    it('keeps approval closed while the photos load, then opens it', async () => {
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      expect(approveDisabled(w)).toBe(true);
      expect(w.get('[data-testid="cf-evidence-gap"]').text()).toContain('Đang tải ảnh');
      await w.get('[data-testid="cf-drawer-approve"]').trigger('click');
      await flushPromises();
      expect(api.review).not.toHaveBeenCalled();
      await showBothPhotos(w);
      expect(approveDisabled(w)).toBe(false);
      expect(w.find('[data-testid="cf-evidence-gap"]').exists()).toBe(false);
    });

    it('says which photo is missing and keeps approval closed, rejecting stays open', async () => {
      api.get.mockResolvedValue({ ...detail, registeredPhotoUrl: null });
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      await w.get('[data-testid="cf-photo-checkin"]').trigger('load');
      expect(w.get('[data-testid="cf-photo-missing-registered"]').text()).toContain('Chưa có ảnh khuôn mặt đăng ký');
      expect(w.get('[data-testid="cf-evidence-gap"]').text()).toContain('Chưa đủ ảnh để duyệt');
      expect(approveDisabled(w)).toBe(true);
      expect(w.get('[data-testid="cf-drawer-reject"]').attributes('disabled')).toBeUndefined();
    });

    it('tells a broken link apart from a missing photo and reads fresh links on "Thử lại"', async () => {
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      await w.get('[data-testid="cf-photo-checkin"]').trigger('error');
      await w.get('[data-testid="cf-photo-registered"]').trigger('load');
      const failed = w.get('[data-testid="cf-photo-failed-checkin"]');
      expect(failed.text()).toContain('Không tải được ảnh');
      expect(w.find('[data-testid="cf-photo-missing-checkin"]').exists()).toBe(false);
      expect(approveDisabled(w)).toBe(true);
      const reads = api.get.mock.calls.length;
      await failed.get('button').trigger('click');
      await flushPromises();
      expect(api.get.mock.calls.length).toBe(reads + 1);
      await showBothPhotos(w);
      expect(approveDisabled(w)).toBe(false);
    });

    it('offers "Thử lại" when the detail itself does not load', async () => {
      api.get.mockRejectedValueOnce(new Error('network'));
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      await w.get('[data-testid="cf-retry"]').trigger('click');
      await flushPromises();
      expect(api.get).toHaveBeenCalledTimes(2);
      expect(w.find('[data-testid="cf-photo-checkin"]').exists()).toBe(true);
    });

    it('follows the server: canApprove=false keeps approval closed with a reason even with both photos shown', async () => {
      api.get.mockResolvedValue({ ...detail, checkinPhotoState: 'ready', registeredPhotoState: 'ready', missing: [], canApprove: false });
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      await showBothPhotos(w);
      expect(approveDisabled(w)).toBe(true);
      expect(w.get('[data-testid="cf-evidence-gap"]').text()).toContain('chưa đủ bằng chứng');
      expect(w.get('[data-testid="cf-drawer-reject"]').attributes('disabled')).toBeUndefined();
    });

    it('shows an unreadable photo as a failed load (with "Thử lại"), and a missing one as missing', async () => {
      api.get.mockResolvedValue({
        ...detail, checkinPhotoUrl: null, registeredPhotoUrl: null,
        checkinPhotoState: 'unreadable', registeredPhotoState: 'missing', missing: ['registered_photo_missing'], canApprove: false,
      });
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      expect(w.get('[data-testid="cf-photo-failed-checkin"]').text()).toContain('Không tải được ảnh');
      expect(w.get('[data-testid="cf-photo-missing-registered"]').exists()).toBe(true);
      const reads = api.get.mock.calls.length;
      await w.get('[data-testid="cf-photo-failed-checkin"] button').trigger('click');
      await flushPromises();
      expect(api.get.mock.calls.length).toBe(reads + 1);
    });

    it('shows the server message on CHECKIN_FACE_EVIDENCE_INCOMPLETE and keeps the drawer open', async () => {
      const message = 'Chưa đủ ảnh để xác nhận khuôn mặt (thiếu ảnh check-in hoặc ảnh đăng ký). Hãy yêu cầu kỹ thuật viên chụp lại.';
      api.review.mockRejectedValue(Object.assign(new Error('conflict'), {
        isAxiosError: true, response: { status: 409, data: { success: false, statusCode: 409, code: 'CHECKIN_FACE_EVIDENCE_INCOMPLETE', message } },
      }));
      const w = await mountPage();
      await w.get('[data-testid="cf-open-r1"]').trigger('click');
      await flushPromises();
      await showBothPhotos(w);
      await w.get('[data-testid="cf-drawer-approve"]').trigger('click');
      await flushPromises();
      expect(w.text()).toContain(message);
      expect(w.find('[data-testid="checkin-face-drawer"]').exists()).toBe(true);
    });
  });
});

// FH-10: the cards count every request on the server, never the rows of the page.
describe('Check-in face count cards', () => {
  it('show server totals, filter on press, clear on a second press and live on the address', async () => {
    const counts = { pending: 37, approved: 1204, rejected: 0 };
    api.list.mockImplementation((status: keyof typeof counts) => Promise.resolve({ items: [row], total: counts[status], page: 1, pageSize: 20, counts }));
    const memory = createRouter({ history: createMemoryHistory(), routes: [{ path: '/console/checkin-faces', component: ConsoleCheckinFacesPage }, { path: '/:rest(.*)', component: { template: '<i />' } }] });
    await memory.push('/console/checkin-faces');
    const w = mount(ConsoleCheckinFacesPage, { global: { stubs, plugins: [memory] } });
    await flushPromises();
    const card = (key: string) => w.get(`[data-testid="count-card-${key}"]`);
    const selected = () => (w.get('[data-testid="cf-status-filter"]').element as HTMLSelectElement).value;
    // The numbers come with the list: no extra request.
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(card('pending').text()).toContain('37');
    expect(card('approved').text()).toContain('1.204');
    expect(card('rejected').text()).toContain('0');
    await card('approved').trigger('click');
    await flushPromises();
    expect(api.list).toHaveBeenCalledWith('approved', 1, 20);
    expect(memory.currentRoute.value.query.status).toBe('approved');
    expect(selected()).toBe('approved');
    await card('approved').trigger('click');
    await flushPromises();
    expect(selected()).toBe('pending');
    expect(memory.currentRoute.value.query.status).toBeUndefined();
    w.unmount();
  });

  it('an older server without the numbers shows no cards and the list still works', async () => {
    api.list.mockResolvedValue({ items: [row], total: 1, page: 1, pageSize: 20, counts: null });
    const w = await mountPage();
    expect(w.find('[data-testid^="count-card-"]').exists()).toBe(false);
    expect(w.text()).toContain('Trần Văn Bình');
  });
});
