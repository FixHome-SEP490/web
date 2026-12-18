import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const openFromOrder = vi.hoisted(() => vi.fn());
vi.mock('../src/api/support-cases.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/support-cases.api')>();
  return { ...actual, supportCasesApi: { ...actual.supportCasesApi, openFromOrder } };
});

import CreateSupportCaseDialog from '../src/components/console/CreateSupportCaseDialog.vue';

const ORDER = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const body = () => document.body;
const q = <T extends Element>(selector: string) => body().querySelector<T>(selector);

async function mountDialog() {
  const wrapper = mount(CreateSupportCaseDialog, {
    props: { open: false, orderId: ORDER, orderSummary: 'SO-1 · Đang sửa' },
    attachTo: document.body,
  });
  await wrapper.setProps({ open: true });
  await flushPromises();
  return wrapper;
}

async function fillReason(text: string) {
  const field = q<HTMLTextAreaElement>('[data-testid="create-case-reason"]')!;
  field.value = text;
  field.dispatchEvent(new Event('input'));
  await flushPromises();
}

async function submit() {
  q<HTMLFormElement>('[data-testid="create-support-case-dialog"] form')!.dispatchEvent(new Event('submit'));
  await flushPromises();
}

describe('Create support case from an order', () => {
  beforeEach(() => openFromOrder.mockReset());
  afterEach(() => { document.body.innerHTML = ''; });

  it('keeps the submit disabled until the reason has 10 characters', async () => {
    const wrapper = await mountDialog();
    await fillReason('ngắn');
    expect(q<HTMLButtonElement>('[data-testid="create-case-submit"]')!.disabled).toBe(true);
    await fillReason('Khách gọi báo thợ chưa tới sau 40 phút.');
    expect(q<HTMLButtonElement>('[data-testid="create-case-submit"]')!.disabled).toBe(false);
    wrapper.unmount();
  });

  it('retries a failed send with the same requestId, and takes a new one after a change', async () => {
    const wrapper = await mountDialog();
    await fillReason('Khách gọi báo thợ chưa tới sau 40 phút.');
    openFromOrder.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    await submit();
    await submit();
    const [first, second] = openFromOrder.mock.calls.map(([payload]) => payload.requestId);
    expect(second).toBe(first);
    await fillReason('Khách gọi báo thợ chưa tới sau 45 phút.');
    openFromOrder.mockRejectedValueOnce(new Error('offline'));
    await submit();
    expect(openFromOrder.mock.calls[2][0].requestId).not.toBe(first);
    wrapper.unmount();
  });

  it('takes a new requestId after a 409', async () => {
    const wrapper = await mountDialog();
    await fillReason('Khách gọi báo thợ chưa tới sau 40 phút.');
    openFromOrder.mockRejectedValueOnce({ response: { status: 409, data: {} } }).mockRejectedValueOnce(new Error('offline'));
    await submit();
    expect(q('[data-testid="create-case-error"]')!.textContent).toContain('nội dung khác');
    await submit();
    expect(openFromOrder.mock.calls[1][0].requestId).not.toBe(openFromOrder.mock.calls[0][0].requestId);
    wrapper.unmount();
  });

  it('reports the case, reused or new, to the page', async () => {
    const wrapper = await mountDialog();
    await fillReason('Khách gọi báo thợ chưa tới sau 40 phút.');
    openFromOrder.mockResolvedValueOnce({ case: { id: 'case-1' }, reused: true, reusedReason: 'open_case' });
    await submit();
    expect(wrapper.emitted('created')?.[0]?.[0]).toMatchObject({ reused: true, reusedReason: 'open_case' });
    wrapper.unmount();
  });

  it('asks the page to hide the entry when the server has no such route', async () => {
    const wrapper = await mountDialog();
    await fillReason('Khách gọi báo thợ chưa tới sau 40 phút.');
    openFromOrder.mockRejectedValueOnce({ response: { status: 404, data: { message: 'Cannot POST /api/v1/support/cases/from-order' } } });
    await submit();
    expect(wrapper.emitted('unavailable')).toHaveLength(1);
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });
});
