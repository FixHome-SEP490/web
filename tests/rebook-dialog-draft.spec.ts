import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

// B03 (Backend 41d1b22): the ordinary rebook of an order stopped on the customer's consent answers 409
// ORDER_INVALID_TRANSITION; the dialog sends the customer to the draft the server has, never a generic error.
const { availableSessions, rebook, push, hasDraft, readRepairFailureSources } = vi.hoisted(() => ({
  availableSessions: vi.fn(), rebook: vi.fn(), push: vi.fn(), hasDraft: vi.fn(), readRepairFailureSources: vi.fn(),
}));
vi.mock('../src/api/bookings.api', () => ({ bookingsApi: { availableSessions, rebook } }));
vi.mock('../src/api/interruption-rebook.api', () => ({ interruptionRebookApi: { hasDraft } }));
vi.mock('../src/api/failed-repair.api', () => ({ readRepairFailureSources }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
import RebookDialog from '../src/components/customer/RebookDialog.vue';

const BOOKING = '11111111-1111-4111-8111-111111111111';
const conflict = (details?: unknown) => ({ response: { status: 409, data: { error: { code: 'ORDER_INVALID_TRANSITION', message: 'Đơn dừng sửa cần đặt lại qua bản nháp riêng.', ...(details ? { details } : {}) } } } });

async function submit(extra: Record<string, unknown> = {}) {
  const wrapper = mount(RebookDialog, { props: { open: true, bookingId: BOOKING, ...extra }, global: { stubs: { teleport: true } } });
  await flushPromises();
  await wrapper.get('[data-testid="session-2030-01-03-afternoon"]').trigger('click');
  await wrapper.findAll('button').find(b => b.text() === 'Đặt lại')!.trigger('click');
  await flushPromises();
  return wrapper;
}

describe('RebookDialog 409 → draft (B03)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    availableSessions.mockResolvedValue({ technicianId: 'tech-1', sessions: [{ date: '2030-01-03', slot: 'afternoon', available: true, reason: null }] });
    readRepairFailureSources.mockResolvedValue(null);
    hasDraft.mockResolvedValue(false);
  });

  it('without draftPath: asks the server and opens the interruption draft', async () => {
    rebook.mockRejectedValue(conflict());
    hasDraft.mockResolvedValue(true);
    const wrapper = await submit();
    expect(hasDraft).toHaveBeenCalledWith(BOOKING);
    expect(push).toHaveBeenCalledWith({ path: '/app/bookings/new', query: { interruptionRebook: BOOKING } });
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('draftPath interruption: does not probe the failed-repair draft', async () => {
    rebook.mockRejectedValue(conflict({ draftPath: `/api/v1/bookings/${BOOKING}/interruption-draft` }));
    hasDraft.mockResolvedValue(true);
    await submit();
    expect(readRepairFailureSources).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith({ path: '/app/bookings/new', query: { interruptionRebook: BOOKING } });
  });

  it('failed repair draft goes to its own wizard', async () => {
    rebook.mockRejectedValue(conflict());
    readRepairFailureSources.mockResolvedValue([BOOKING]);
    await submit();
    expect(push).toHaveBeenCalledWith({ path: '/app/bookings/new', query: { repairFailure: BOOKING } });
    expect(hasDraft).not.toHaveBeenCalled();
  });

  it('no draft on the server, or another 409 code: shows the error and stays open', async () => {
    rebook.mockRejectedValue(conflict());
    const wrapper = await submit();
    expect(push).not.toHaveBeenCalled();
    expect(wrapper.emitted('close')).toBeUndefined();
    expect(wrapper.get('[role="alert"]').text()).toBeTruthy();
    rebook.mockRejectedValue({ response: { status: 409, data: { error: { code: 'SOMETHING_ELSE' } } } });
    hasDraft.mockClear();
    await submit();
    expect(hasDraft).not.toHaveBeenCalled();
  });

  it('FINAL F05: a paused area shows the server message and offers a new booking at another address', async () => {
    rebook.mockRejectedValue({ response: { status: 422, data: { success: false, statusCode: 422, code: 'SERVICE_AREA_PAUSED', message: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' } } });
    const wrapper = await submit();
    expect(hasDraft).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="rebook-area-paused"]').text()).toBe('Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.');
    expect(wrapper.findAll('button').some(b => b.text() === 'Đặt lại')).toBe(false);
    await wrapper.get('[data-testid="rebook-choose-address"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(push).toHaveBeenCalledWith('/app/bookings/new');
  });

  it('FINAL F05: with the source service known, the new booking opens on that service', async () => {
    rebook.mockRejectedValue({ response: { status: 422, data: { code: 'SERVICE_AREA_PAUSED', message: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' } } });
    const wrapper = await submit({ serviceId: 'svc-1' });
    await wrapper.get('[data-testid="rebook-choose-address"]').trigger('click');
    expect(push).toHaveBeenCalledWith({ path: '/app/bookings/new', query: { serviceId: 'svc-1' } });
  });
});
