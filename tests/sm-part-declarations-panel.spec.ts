import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SmPartDeclarationsPanel from '../src/components/console/SmPartDeclarationsPanel.vue';

const list = vi.hoisted(() => vi.fn());
vi.mock('../src/api/sm-part-declarations.api', () => ({ smPartDeclarationsApi: { list } }));

const part = (overrides: Record<string, unknown> = {}) => ({
  id: 'part-1', serviceOrderId: 'order-1', quotationId: null, additionalCostRequestId: null,
  name: 'Van xả', brandModel: null, quantity: 1, source: 'customer_supplied', referencePriceVnd: 125000,
  note: null, status: 'installed', serial: null, noSerial: true, noOldPart: false, noOldPartReason: null,
  oldPartDisposition: null, receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null,
  photos: { partOld: [], partNew: [{ id: 'photo-1', type: 'part_new', mediaUrl: 'https://signed.example/photo?expires_at=1893456000', capturedAt: null, createdAt: '2026-12-12T00:00:00.000Z' }], partInstalled: [], partReceipt: [] },
  missing: [], ...overrides,
});

const mountPanel = (props: Record<string, unknown> = {}) => mount(SmPartDeclarationsPanel, {
  props: { orderId: 'order-1', accessToken: 'session-a-token', sessionKey: 'user-a:session-a-token', canRead: true, ...props },
  global: { stubs: { FhMoney: { props: ['amount'], template: '<span class="money">{{ amount }} ₫</span>' } } },
});

describe('SM part declarations panel', () => {
  beforeEach(() => { vi.clearAllMocks(); list.mockResolvedValue([part()]); });
  afterEach(() => { vi.useRealTimers(); });

  it('loads only on open, pins the request to the captured session, and clears signed URLs on close', async () => {
    const wrapper = mountPanel();
    expect(list).not.toHaveBeenCalled();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(list).toHaveBeenCalledWith('order-1', expect.objectContaining({ accessToken: 'session-a-token', signal: expect.any(AbortSignal) }));
    expect(wrapper.find('img').attributes('referrerpolicy')).toBe('no-referrer');
    await wrapper.get('button').trigger('click');
    expect(wrapper.find('img').exists()).toBe(false);
    expect((list.mock.calls[0]?.[1] as { signal: AbortSignal }).signal.aborted).toBe(true);
  });

  it('shows what the technician promised for the part, and nothing for a customer-supplied one', async () => {
    list.mockResolvedValue([part({ id: 'b', name: 'Tụ', source: 'technician_bought', warrantyDays: 90 }), part({ id: 'z', name: 'Ốc', source: 'technician_bought', warrantyDays: 0 }), part({ id: 'c', name: 'Van' })]);
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="part-declaration-b"]').text()).toContain('Thợ bảo hành 90 ngày');
    expect(wrapper.get('[data-testid="part-declaration-z"]').text()).toContain('Thợ không bảo hành');
    expect(wrapper.get('[data-testid="part-declaration-c"]').text()).not.toContain('Bảo hành của thợ');
  });

  it('does not request when permission is denied and drops a late response after a session switch', async () => {
    const denied = mountPanel({ canRead: false });
    await denied.get('button').trigger('click');
    expect(list).not.toHaveBeenCalled();
    denied.unmount();

    let resolveRequest!: (rows: unknown[]) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await wrapper.setProps({ sessionKey: 'user-b:session-b-token', accessToken: 'session-b-token' });
    resolveRequest([part()]);
    await flushPromises();
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Van xả');
  });

  it('shows legacy customer-supplied prices as historical, effective zero, and keeps null and zero distinct', async () => {
    const wrapper = mountPanel({ summary: { customerReportedPaidVnd: 0, flags: ['CUSTOMER_PAID_MISMATCH'] } });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Giá hiệu lực: 0 ₫');
    expect(wrapper.text()).toContain('Dữ liệu cũ ghi nhận 125000 ₫; không xem là khoản thu');
    expect(wrapper.text()).toContain('0 ₫');
    expect(wrapper.text()).toContain('Số tiền khách báo cần rà soát');
    expect(wrapper.text()).toContain('Chưa ghi nhận');
    expect(wrapper.findAll('button')).toHaveLength(1);
    expect(wrapper.text()).not.toContain('Tổng');
  });

  it('keeps unknown amounts blank with a state and supports explicit reload after image failure', async () => {
    const wrapper = mountPanel({ summary: { customerReportedPaidVnd: null, flags: [] } });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Chưa ghi nhận');
    expect(wrapper.text()).toContain('Số tiền trên chứng từ');
    expect(wrapper.find('img').exists()).toBe(true);
    await wrapper.find('img').trigger('error');
    expect(wrapper.text()).toContain('Ảnh không tải được.');
    await wrapper.findAll('button').find((button) => button.text().includes('Tải lại ảnh'))?.trigger('click');
    await flushPromises();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('refreshes signed URLs before their 300 second expiry', async () => {
    vi.useFakeTimers();
    const wrapper = mountPanel();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(270_000);
    await flushPromises();
    expect(list).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
