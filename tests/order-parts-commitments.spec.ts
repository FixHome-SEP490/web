import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const getPartDeclarations = vi.hoisted(() => vi.fn());
vi.mock('../src/api/orders.api', () => ({ ordersApi: { getPartDeclarations } }));
import OrderPartsCommitments from '../src/components/customer/OrderPartsCommitments.vue';

describe('OrderPartsCommitments', () => {
  it('shows each used part with what the technician promised, and hides unused ones', async () => {
    getPartDeclarations.mockResolvedValue([
      { id: 'a', name: 'Tụ điện', quantity: 1, source: 'technician_bought', status: 'installed', warrantyDays: 90 },
      { id: 'b', name: 'Van', quantity: 2, source: 'customer_supplied', status: 'installed' },
      { id: 'c', name: 'Ốc', quantity: 1, source: 'technician_bought', status: 'not_used', warrantyDays: 0 },
    ]);
    const w = mount(OrderPartsCommitments, { props: { orderId: 'o1' } });
    await flushPromises();
    const text = w.get('[data-testid="order-parts-commitments"]').text();
    expect(text).toContain('Thợ bảo hành 90 ngày');
    expect(text).toContain('Khách cung cấp');
    expect(text).not.toContain('Ốc');
  });

  it('renders nothing when the read fails', async () => {
    getPartDeclarations.mockRejectedValue(new Error('x'));
    const w = mount(OrderPartsCommitments, { props: { orderId: 'o1' } });
    await flushPromises();
    expect(w.find('[data-testid="order-parts-commitments"]').exists()).toBe(false);
  });
});
