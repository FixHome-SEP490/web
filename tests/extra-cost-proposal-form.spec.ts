// Fixed bug: extra-work photos went to the public /media/upload, which the server refuses on the request
// ("Ảnh đính kèm không thuộc đơn này."). They are now ADDITIONAL evidence of the order. NOT RUN in this change.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import apiClient from '../src/api/client';
import ExtraCostProposalForm from '../src/components/technician/ExtraCostProposalForm.vue';

vi.mock('../src/api/client', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const option = { serviceId: 's1', serviceName: 'Vệ sinh máy lạnh', variantCode: 'AC-01-02', scopeVi: 'Một máy', laborPriceVnd: 300000, warrantyDays: 30 };
let evidence: Record<string, unknown>[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  evidence = [];
  vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
    if (path === '/service-orders/o1/evidence') return { data: { data: evidence } };
    if (path === '/service-orders/o1/extra-labor-options') return { data: { data: [option] } };
    if (path === '/categories') return { data: { data: [] } };
    return { data: { data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } } };
  });
});

const mountForm = () => mount(ExtraCostProposalForm, { props: { orderId: 'o1', revise: null, submitting: false } });

describe('extra-work form', () => {
  it('uploads a photo as ADDITIONAL evidence of the order and sends its stored link', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { id: 'ev1' } } });
    const wrapper = mountForm();
    await flushPromises();
    evidence = [{ id: 'ev1', type: 'additional', mediaUrl: 'https://cdn.example/evidence/o1/ev1.jpg?sig=1' }];
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] });
    await input.trigger('change');
    await flushPromises();
    expect(vi.mocked(apiClient.post).mock.calls[0][0]).toBe('/service-orders/o1/evidence');
    expect(vi.mocked(apiClient.post).mock.calls.some(([path]) => path === '/media/upload')).toBe(false);

    await wrapper.get('textarea').setValue('Hỏng thêm quạt');
    await wrapper.get('input[aria-label="Nội dung công việc"]').setValue('Thay quạt');
    await wrapper.get('input[aria-label="Đơn giá"]').setValue('200000');
    await wrapper.get('[data-testid="additional-cost-submit"]').trigger('click');
    const [[body]] = wrapper.emitted('submit') as [[{ evidenceUrls?: string[] }]];
    expect(body.evidenceUrls).toEqual(['https://cdn.example/evidence/o1/ev1.jpg?sig=1']);
  });

  it('adds a listed service with only its quantity editable and sends its serviceId', async () => {
    const wrapper = mountForm();
    await flushPromises();
    await wrapper.get('[data-testid="extra-cost-add-catalog"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="extra-labor-option-s1"]').trigger('click');
    const row = wrapper.get('[data-testid="extra-cost-row-catalog"]');
    expect(row.text()).toContain('Giá niêm yết FixHome');
    expect(row.find('input[aria-label="Đơn giá"]').exists()).toBe(false);
    await wrapper.get('textarea').setValue('Thêm một máy');
    await wrapper.get('[data-testid="additional-cost-submit"]').trigger('click');
    const [[body]] = wrapper.emitted('submit') as [[{ items: { serviceId?: string; quantity: number }[] }]];
    expect(body.items).toEqual([expect.objectContaining({ serviceId: 's1', variantCode: 'AC-01-02', quantity: 1 })]);
  });

  it('shows the reason error and sends nothing without a reason', async () => {
    const wrapper = mountForm();
    await flushPromises();
    await wrapper.get('[data-testid="additional-cost-submit"]').trigger('click');
    expect(wrapper.get('[data-testid="additional-cost-reason-error"]').text()).toContain('Nhập lý do phát sinh');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });
});
