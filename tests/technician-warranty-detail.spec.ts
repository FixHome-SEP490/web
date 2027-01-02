import { nextTick } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
const liveMock = vi.hoisted(() => ({ onOrder: null as null | (() => void) }));
vi.mock('../src/services/live-updates', async (original) => ({
  ...(await original<typeof import('../src/services/live-updates')>()),
  onOrderChange: (_orderId: string, listener: () => void) => { liveMock.onOrder = listener; return () => {}; },
  onResync: () => () => {},
  whileOffline: () => () => {},
}));
vi.mock('../src/api/client', async (original) => ({
  ...(await original<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
vi.mock('../src/api/media.api', () => ({
  mediaApi: { upload: vi.fn() },
  ALLOWED_MEDIA_MIME_TYPES: ['image/jpeg'],
  MAX_MEDIA_SIZE_BYTES: 10 * 1024 * 1024,
}));
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRouter: () => routerMock,
  useRoute: () => ({ params: { id: 'claim-1' } }),
}));
const chatMock = vi.hoisted(() => ({ openConversationForBooking: vi.fn(), toggleWidget: vi.fn() }));
vi.mock('../src/stores/chat.store', () => ({ useChatStore: () => chatMock }));

import type { StaffWarrantyClaim } from '../src/api/warranty-claims.api';
import TechnicianWarrantyDetailPage from '../src/pages/technician/TechnicianWarrantyDetailPage.vue';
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
  evidenceRefs: ['https://cdn.test/a.jpg'],
  submittedAfterExpiry: false,
  customerResponse: null,
  awaitingPrompt: null,
  resolutionNotes: null,
  submittedAt: '2026-09-29T08:00:00.000Z',
  resolvedAt: null,
  technician: { id: 'tech-1', fullName: 'Kỹ thuật viên A' },
  order: {
    id: 'order-1', code: 'SO-1', bookingId: 'booking-1', serviceName: 'Sửa đường nước',
    addressSummary: '12 Lê Lợi, Quận 1', customerName: 'Khách A', customerPhone: '0911222333',
  },
  coverage: { id: 'cov-1', itemDescription: 'Vòi sen', expiresAt: '2026-10-30T00:00:00.000Z' },
  visit: null,
  ...overrides,
});

const routerStub = { 'router-link': { props: ['to'], template: '<a><slot /></a>' } };
const mountPage = async (response: unknown) => {
  if (response instanceof Error || (response as { response?: unknown }).response) apiClientMock.get.mockRejectedValueOnce(response);
  else apiClientMock.get.mockResolvedValueOnce({ data: { data: response } });
  const wrapper = mount(TechnicianWarrantyDetailPage, { global: { stubs: routerStub } });
  await flushPromises();
  return wrapper;
};
const button = (wrapper: ReturnType<typeof mount>, label: string) => wrapper.findAll('button').find((b) => b.text() === label);

beforeEach(() => {
  vi.clearAllMocks();
  installQueryClient(createTestQueryClient());
});

describe('technician warranty claim page', () => {
  it('loads the claim by the id in the address and shows the same summary as the list plus every detail', async () => {
    const wrapper = await mountPage(claim({
      status: 'inspected',
      resolutionNotes: 'Đã ghi nhận kết luận.',
      visit: {
        id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: '2026-09-30T02:00:00.000Z', proposedResult: 'not_covered',
        notCoveredReasonCode: 'customer_misuse', findings: 'Khách tự tháo van', evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null,
      },
    }));

    expect(apiClientMock.get).toHaveBeenCalledWith('/warranty-claims/claim-1');
    expect(wrapper.get('[data-testid="tech-warranty-detail-artwork"]').attributes('src')).toBe('/images/ui/warranty-shield.png');
    const text = wrapper.get('[data-testid="warranty-claim-detail"]').text();
    for (const expected of ['#SO-1', 'Sửa đường nước', 'Khách A', '0911222333', '12 Lê Lợi, Quận 1', 'Nhắn tin', 'Gọi điện',
      'Sửa đường nước', 'Vòi nước lại rò rỉ sau ba ngày', 'Kết luận kiểm tra của bạn', 'Khách sử dụng sai cách', 'Khách tự tháo van', 'Đã ghi nhận kết luận.']) {
      expect(text).toContain(expected);
    }
    expect(wrapper.find('img[alt="Ảnh khách hàng gửi kèm"]').exists()).toBe(true);
    expect(text).toContain('Chờ quản lý duyệt kết luận');
    expect(text).toContain('Vòi sen');
  });

  it('puts the customer request first and names the lines found faulty and the diagnosis in the conclusion', async () => {
    const wrapper = await mountPage(claim({
      status: 'inspected',
      warrantyCoverageId: null,
      coverage: null,
      coveredCoverages: [{ id: 'cov-bearing', itemDescription: 'Bạc đạn quạt trần', expiresAt: '2027-03-07T00:00:00.000Z' }],
      visit: {
        id: 'v1', status: 'inspected', scheduledAt: null, checkedInAt: '2026-09-30T02:00:00.000Z', proposedResult: 'covered_part',
        notCoveredReasonCode: null, findings: 'Vòng bi bị mòn', evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null,
      },
    }));
    const text = wrapper.get('[data-testid="warranty-claim-detail"]').text();
    expect(text.indexOf('Yêu cầu của khách')).toBeGreaterThan(-1);
    expect(text.indexOf('Yêu cầu của khách')).toBeLessThan(text.indexOf('Kết luận kiểm tra của bạn'));
    const lines = wrapper.get('[data-testid="warranty-covered-lines"]').text();
    expect(lines).toContain('Hạng mục bị lỗi');
    expect(lines).toContain('Bạc đạn quạt trần');
    expect(text).toContain('Chẩn đoán: Vòng bi bị mòn');
    expect(text).not.toContain('Hạng mục khách yêu cầu');
    expect(text).not.toContain('Đang yêu cầu');
    apiClientMock.get.mockReset();
  });

  it('lists each warranted item of the order with its own expiry date', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url === '/warranty-claims/claim-1') return { data: { data: claim({ status: 'accepted' }) } };
      if (url === '/service-orders/order-1/warranties') {
        return {
          data: {
            data: [
              { id: 'cov-1', itemType: 'parts_equipment', itemDescription: 'Vòi sen', warrantyDaysSnapshot: 180, startsAt: '2026-05-01T00:00:00.000Z', expiresAt: '2026-10-30T00:00:00.000Z', status: 'active' },
              { id: 'cov-2', itemType: 'labor', itemDescription: 'Công lắp đặt', warrantyDaysSnapshot: 30, startsAt: '2026-05-01T00:00:00.000Z', expiresAt: '2026-05-31T00:00:00.000Z', status: 'expired' },
            ],
          },
        };
      }
      throw new Error(url);
    });
    const wrapper = mount(TechnicianWarrantyDetailPage, { global: { stubs: routerStub } });
    await flushPromises();
    const list = wrapper.get('[data-testid="warranty-order-coverages"]').text();
    expect(list).toContain('Vòi sen');
    expect(list).toContain('180 ngày');
    expect(list).toContain('Khách chọn (cũ)');
    expect(list).toContain('Công lắp đặt');
    expect(list).toContain('30 ngày');
    expect(list).toContain('Đã hết hạn');
    apiClientMock.get.mockReset();
  });

  it('finds the claim in my own list when the server has no single-claim route yet', async () => {
    apiClientMock.get
      .mockRejectedValueOnce({ response: { status: 404, data: { message: 'Cannot GET /api/v1/warranty-claims/claim-1' } } })
      .mockResolvedValueOnce({ data: { data: [claim({ id: 'other' }), claim()] } });
    const wrapper = mount(TechnicianWarrantyDetailPage, { global: { stubs: routerStub } });
    await flushPromises();

    expect(apiClientMock.get).toHaveBeenCalledWith('/warranty-claims/mine', expect.anything());
    expect(wrapper.find('[data-testid="warranty-claim-gone"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="warranty-claim-detail"]').text()).toContain('Khách A');
  });

  it('says so, instead of an error, when the claim is no longer mine', async () => {
    apiClientMock.get
      .mockRejectedValueOnce({ response: { status: 404, data: { message: 'Không tìm thấy yêu cầu bảo hành.' } } })
      .mockResolvedValueOnce({ data: { data: [] } });
    const wrapper = mount(TechnicianWarrantyDetailPage, { global: { stubs: routerStub } });
    await flushPromises();
    expect(wrapper.find('[data-testid="warranty-claim-gone"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('không còn thuộc về bạn');
    await button(wrapper, 'Về danh sách bảo hành')!.trigger('click');
    expect(routerMock.replace).toHaveBeenCalledWith({ name: 'tech-warranty' });
  });

  it('shows a retryable error for any other failure', async () => {
    const wrapper = await mountPage({ response: { status: 500, data: { message: 'Lỗi máy chủ.' } } });
    expect(wrapper.get('[role="alert"]').text()).not.toContain('Lỗi máy chủ.');
    expect(wrapper.get('[role="alert"]').text()).toContain('Không thể tải yêu cầu bảo hành');
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim() } });
    await button(wrapper, 'Thử lại')!.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="warranty-claim-detail"]').exists()).toBe(true);
  });

  it('owes no faulty part for a replacement that was returned unused', async () => {
    const items = [{ id: 'i1', name: 'Van', quantity: 1, usageStatus: 'returned', faultyStatus: null, faultyReceivedQty: 0 }];
    const part = { id: 'pr-1', status: 'received', faultyReturnDueAt: '2099-01-01T00:00:00.000Z', faultyReturnedAt: null, faultyReturnChargedAt: null, faultyInspectionResult: null, chargeTechnician: false, items };
    const wrapper = await mountPage(claim({ status: 'in_progress', partRequest: part }));
    expect(wrapper.find('[data-testid="faulty-part-return"]').exists()).toBe(false);
  });

  it('accepts the claim from the page and stays on it with the new state', async () => {
    const wrapper = await mountPage(claim());
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted' }) } });

    await button(wrapper, 'Nhận yêu cầu')!.trigger('click');
    const at = await pickSession(wrapper);
    await wrapper.findAll('button').at(-1)!.trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/accept', { scheduledAt: at.toISOString() });
    expect(wrapper.text()).toContain('Bạn đã nhận');
    expect(button(wrapper, 'Đã đến nơi')).toBeTruthy();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('only confirms the session the customer chose: no picker, no time sent, no reschedule button', async () => {
    const wrapper = await mountPage(claim({ preferredDate: '2030-01-05', preferredSlot: 'afternoon' }));
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted', preferredDate: '2030-01-05', preferredSlot: 'afternoon' }) } });

    await button(wrapper, 'Nhận yêu cầu')!.trigger('click');
    expect(wrapper.findComponent(BookingSessionPicker).exists()).toBe(false);
    expect(wrapper.get('[data-testid="warranty-customer-session"]').text()).toContain('13:00 - 18:00, 05/01/2030');
    await wrapper.findAll('button').at(-1)!.trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/accept', {});
    expect(button(wrapper, 'Đổi lịch kiểm tra')).toBeUndefined();
  });

  it('checks in from the page', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() } });
    const wrapper = await mountPage(claim({ status: 'accepted', visit: { id: 'v1', status: 'scheduled', scheduledAt: null, checkedInAt: null, proposedResult: null, notCoveredReasonCode: null, findings: null, evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null } }));
    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted', visit: { id: 'v1', status: 'checked_in', scheduledAt: null, checkedInAt: '2026-09-30T02:00:00.000Z', proposedResult: null, notCoveredReasonCode: null, findings: null, evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null } }) } });

    await button(wrapper, 'Đã đến nơi')!.trigger('click');
    await flushPromises();

    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/check-in', {});
    expect(button(wrapper, 'Gửi kết luận kiểm tra')).toBeTruthy();
    expect(wrapper.text()).toContain('Đã xác nhận bạn có mặt');
  });

  it('offers no way to hand the claim back: the technician of the order handles its warranty', async () => {
    const wrapper = await mountPage(claim());
    expect(button(wrapper, 'Nhận yêu cầu')).toBeTruthy();
    expect(button(wrapper, 'Không nhận được')).toBeUndefined();
  });

  it('offers no next step for a closed claim', async () => {
    const wrapper = await mountPage(claim({ status: 'rejected' }));
    expect(button(wrapper, 'Nhận yêu cầu')).toBeUndefined();
    expect(wrapper.text()).not.toContain('Đang chờ');
  });
});

describe('live updates on the technician warranty page', () => {

  it('has no part gate when the claim has no replacement part', async () => {
    const wrapper = await mountPage(claim({ status: 'in_progress' }));
    expect(button(wrapper, 'Báo đã bảo hành xong')!.attributes('disabled')).toBeUndefined();
  });

  it('reads the claim again by itself when its order changes, without a reload button', async () => {
    const wrapper = await mountPage(claim({ status: 'accepted' }));
    expect(button(wrapper, 'Tải lại')).toBeUndefined();
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim({ status: 'inspected' }) } });
    liveMock.onOrder!();
    await flushPromises();
    expect(wrapper.text()).toContain('Chờ quản lý duyệt kết luận');
  });

  it('shows the 7-step proof stepper, gates check-in GPS & proposal on before-photo, and handles en-route depart when proofRequired', async () => {
    const baseProof = {
      proofRequired: true, enRouteAt: null as string | null, departAvailableAt: null,
      arrivalVerifiedAt: null as string | null, arrivalResult: null as string | null, distanceMeters: null,
      faceStatus: null as string | null, faceClearedAt: null as string | null,
      beforeCount: 0, afterCount: 0, completeDistanceMeters: null,
    };
    const makeVisit = (status: string, proofOverrides: Partial<typeof baseProof> = {}) => ({
      id: 'v1', status, scheduledAt: null, checkedInAt: status === 'checked_in' ? '2026-11-28T08:15:00.000Z' : null,
      proposedResult: null, notCoveredReasonCode: null, findings: null, evidenceRefs: null,
      reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null,
      proof: { ...baseProof, ...proofOverrides },
    });

    const submitted = await mountPage(claim({ status: 'submitted', visit: makeVisit('scheduled') as never }));
    expect(submitted.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 1/7 · Nhận yêu cầu và hẹn lịch');

    const wrapper = await mountPage(claim({ status: 'accepted', visit: makeVisit('scheduled') as never }));
    expect(wrapper.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 2/7 · Di chuyển');
    expect(button(wrapper, 'Bắt đầu di chuyển')).toBeTruthy();

    apiClientMock.post.mockResolvedValueOnce({ data: { data: { enRouteAt: '2026-11-28T08:00:00.000Z' } } });
    apiClientMock.get.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted', visit: makeVisit('scheduled', { enRouteAt: '2026-11-28T08:00:00.000Z' }) as never }) } });
    await button(wrapper, 'Bắt đầu di chuyển')!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/warranty-claims/claim-1/en-route', {});
    expect(button(wrapper, 'Xác nhận đã đến nơi')).toBeTruthy();
    expect(wrapper.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 3/7 · Đến nơi (GPS + khuôn mặt)');

    // Checked-in with proofRequired but 0 before photos keeps propose disabled and shows Step 4/7
    const atPhotoStep = await mountPage(claim({ status: 'accepted', visit: makeVisit('checked_in', { enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:14:00.000Z', faceClearedAt: '2026-11-28T08:15:00.000Z', beforeCount: 0 }) as never }));
    expect(button(atPhotoStep, 'Gửi kết luận kiểm tra')!.attributes('disabled')).toBeDefined();
    expect(atPhotoStep.find('[data-testid="warranty-proof-evidence-card"]').exists()).toBe(true);
    expect(atPhotoStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 4/7 · Ảnh trước và đề xuất kết luận');

    const atReviewStep = await mountPage(claim({ status: 'inspected', visit: makeVisit('inspected') as never }));
    expect(atReviewStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 5/7 · Chờ quản lý duyệt');

    const atReworkStep = await mountPage(claim({ status: 'in_progress', visit: makeVisit('inspected') as never }));
    expect(atReworkStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 6/7 · Đang bảo hành và ảnh sau');

    const atCustomerStep = await mountPage(claim({ status: 'awaiting_customer', visit: makeVisit('completed') as never }));
    expect(atCustomerStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 7/7 · Khách xác nhận');

    const atDoneStep = await mountPage(claim({ status: 'resolved', visit: makeVisit('completed') as never }));
    expect(atDoneStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Hoàn thành công việc');
    expect(atDoneStep.get('[data-testid="warranty-proof-stepper"]').text()).toContain('7/7');
  });

  it('lists the field proof one line per step and tells the next action while the visit is in progress', async () => {
    const proof = (over: Record<string, unknown>) => ({
      proofRequired: true, enRouteAt: null, departAvailableAt: null, arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null,
      faceStatus: null, faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null, ...over,
    });
    const visit = (status: string, over: Record<string, unknown>) => ({
      id: 'v1', status, scheduledAt: null, checkedInAt: null, proposedResult: null, notCoveredReasonCode: null, findings: null,
      evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null, proof: proof(over),
    });
    const nextStep = (w: Awaited<ReturnType<typeof mountPage>>) => w.get('[data-testid="warranty-next-step"]').text();

    const tooFar = await mountPage(claim({ status: 'accepted', visit: visit('scheduled', { enRouteAt: '2026-11-28T08:00:00.000Z', arrivalResult: 'out_of_geofence', distanceMeters: 1200 }) as never }));
    expect(nextStep(tooFar)).toContain('Chưa xác nhận được vị trí');
    expect(nextStep(tooFar)).toContain('1200 m');

    const needsFace = await mountPage(claim({ status: 'accepted', visit: visit('scheduled', { enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:14:00.000Z', distanceMeters: 80 }) as never }));
    expect(nextStep(needsFace)).toContain('Chụp khuôn mặt xác minh');

    const waitingManager = await mountPage(claim({ status: 'accepted', visit: visit('scheduled', { enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:14:00.000Z', faceStatus: 'pending' }) as never }));
    expect(nextStep(waitingManager)).toContain('Chờ quản lý xác nhận khuôn mặt');

    // One place says what to do now: the old separate checklist card is gone.
    expect(tooFar.find('[data-testid="warranty-proof-checklist"]').exists()).toBe(false);

    // Setting out opens an hour before the appointment; until then the button waits and says when, once.
    const early = await mountPage(claim({ status: 'accepted', visit: visit('scheduled', { departAvailableAt: '2099-01-01T10:00:00.000Z' }) as never }));
    expect(early.findAll('[data-testid="warranty-depart-hint"]')).toHaveLength(1);
    expect(early.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 1/7 · Đã nhận lịch hẹn');
    expect(early.findAll('button').find((b) => b.text().includes('Bắt đầu di chuyển'))!.attributes('disabled')).toBeDefined();
  });

  it('shows the 7-step stepper and advances cleanly to step 4/7 after legacy check-in when proofRequired is false', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_ok: unknown, fail: () => void) => fail() } });
    const nonProof = {
      proofRequired: false, enRouteAt: null, departAvailableAt: null,
      arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null,
      faceStatus: 'none', faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null,
    };
    const wrapper = await mountPage(claim({ status: 'accepted', visit: { id: 'v1', status: 'scheduled', scheduledAt: null, checkedInAt: null, proposedResult: null, notCoveredReasonCode: null, findings: null, evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null, proof: nonProof } as never }));
    expect(wrapper.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 2/7 · Di chuyển');

    apiClientMock.post.mockResolvedValueOnce({ data: { data: claim({ status: 'accepted', visit: { id: 'v1', status: 'checked_in', scheduledAt: null, checkedInAt: '2026-11-28T08:15:00.000Z', proposedResult: null, notCoveredReasonCode: null, findings: null, evidenceRefs: null, reServiceNotes: null, reServiceEvidenceRefs: null, completedAt: null, proof: nonProof } as never }) } });
    await button(wrapper, 'Đã đến nơi')!.trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="warranty-proof-stepper"]').text()).toContain('Bước 4/7 · Kiểm tra và đề xuất kết luận');
    expect(wrapper.text()).not.toContain('Bước 2/7 · Di chuyển');
    expect(button(wrapper, 'Gửi kết luận kiểm tra')).toBeTruthy();
  });
});

describe('a claim the server sends without a phone number (P1-03, 30/12/2026)', () => {
  const withoutPhone = (value: unknown, overrides: Partial<StaffWarrantyClaim> = {}) => {
    const base = claim(overrides);
    return { ...base, order: { ...base.order, customerPhone: value as null } };
  };
  const expectNoContact = (wrapper: ReturnType<typeof mount>) => {
    expect(wrapper.find('a[href^="tel:"]').exists()).toBe(false);
    expect(wrapper.find('button[aria-label="Nhắn tin"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Liên hệ khách hàng');
    expect(wrapper.text()).not.toContain('0911222333');
    expect(wrapper.text()).not.toMatch(/null|undefined/);
  };
  beforeEach(() => { apiClientMock.get.mockReset(); });

  it.each([[null], [undefined], ['']])('phone %j: the history stays readable, with no call, message or empty contact heading', async (phone) => {
    const wrapper = await mountPage(withoutPhone(phone, { status: 'resolved', resolutionNotes: 'Đã thay gioăng.' }));
    expectNoContact(wrapper);
    for (const expected of ['#SO-1', 'Khách A', '12 Lê Lợi, Quận 1', 'Vòi nước lại rò rỉ sau ba ngày', 'Đã thay gioăng.']) expect(wrapper.text()).toContain(expected);
    wrapper.unmount();
  });

  it('drops the number and both actions when the claim is read again without it', async () => {
    const wrapper = await mountPage(claim({ status: 'in_progress' }));
    expect(wrapper.find('a[href="tel:0911222333"]').exists()).toBe(true);
    expect(wrapper.find('button[aria-label="Nhắn tin"]').exists()).toBe(true);
    apiClientMock.get.mockResolvedValue({ data: { data: withoutPhone(null, { status: 'resolved' }) } });
    liveMock.onOrder!();
    await flushPromises();
    expectNoContact(wrapper);
    expect(wrapper.text()).toContain('Khách A');
    wrapper.unmount();
  });

  it.each([[403], [404]])('shows nothing of the customer when a quiet read answers %i', async (status) => {
    const wrapper = await mountPage(claim({ status: 'in_progress' }));
    apiClientMock.get.mockRejectedValue({ response: { status } });
    liveMock.onOrder!();
    await flushPromises();
    expect(wrapper.find('[data-testid="warranty-claim-gone"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('0911222333');
    wrapper.unmount();
  });

  it('keeps the claim on screen when a quiet read only failed to connect', async () => {
    const wrapper = await mountPage(claim({ status: 'in_progress' }));
    apiClientMock.get.mockRejectedValue(new Error('offline'));
    liveMock.onOrder!();
    await flushPromises();
    expect(wrapper.find('[data-testid="warranty-claim-detail"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('a slow older read does not bring the number back', async () => {
    const wrapper = await mountPage(claim({ status: 'in_progress' }));
    let answerOld!: (value: unknown) => void;
    apiClientMock.get.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve; }));
    liveMock.onOrder!();
    apiClientMock.get.mockResolvedValue({ data: { data: withoutPhone(null, { status: 'resolved' }) } });
    liveMock.onOrder!();
    await flushPromises();
    answerOld({ data: { data: claim({ status: 'in_progress' }) } });
    await flushPromises();
    expectNoContact(wrapper);
    wrapper.unmount();
  });
});
