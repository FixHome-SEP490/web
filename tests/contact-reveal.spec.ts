import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// D4 on the agreed contract; apiClient is mocked at the HTTP edge (no real BE yet).
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import ContactRevealLine from '../src/components/console/ContactRevealLine.vue';

const REASON = 'Gọi khách xác nhận lịch sửa';
const answer = (field: string, value: string) => ({ data: { data: { field, value, revealedAt: '2026-12-24T03:00:00Z' } } });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });

function signIn(permissions: string[], id = 'sm-a', token = 'token-sm') {
  useAuthStore().setAuth(token, { id, email: 'sm@example.test', fullName: 'Quản lý', role: UserRole.SERVICE_MANAGER, status: 'active', permissions });
}
const mountLine = (props: Record<string, unknown> = {}) => mount(ContactRevealLine, {
  props: { kind: 'customer', personId: 'cus-1', maskedPhone: '09****123', maskedEmail: 'a***@example.test', ...props },
  attachTo: document.body,
});
const inDialog = (testId: string) => document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const confirmButton = () => Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Xem')!;
async function ask(wrapper: ReturnType<typeof mountLine>, field: string, reason = REASON) {
  await wrapper.get(`[data-testid="contact-reveal-${field}"]`).trigger('click');
  const box = inDialog('contact-reveal-reason') as HTMLTextAreaElement;
  box.value = reason;
  box.dispatchEvent(new Event('input'));
  await flushPromises();
  confirmButton().click();
}

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  setActivePinia(createPinia());
  vi.resetAllMocks();
});

describe('contact reveal (D4)', () => {
  it('shows the buttons only with the permission of that kind, and none for a missing field', () => {
    signIn(['user:reveal_technician_contact']);
    const customer = mountLine();
    expect(customer.find('button').exists()).toBe(false);
    expect(customer.text()).toContain('09****123');
    const technician = mountLine({ kind: 'technician', maskedEmail: null });
    expect(technician.find('[data-testid="contact-reveal-phone"]').exists()).toBe(true);
    expect(technician.find('[data-testid="contact-reveal-email"]').exists()).toBe(false);
    expect(technician.get('[data-testid="contact-email"]').text()).toBe('—');
  });

  it('sends one field with the reason and reveals only that field, in memory only', async () => {
    signIn(['user:reveal_customer_contact']);
    const wrapper = mountLine();
    await ask(wrapper, 'phone', 'ngắn');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    apiClientMock.post.mockResolvedValue(answer('phone', '0900000123'));
    const box = inDialog('contact-reveal-reason') as HTMLTextAreaElement;
    box.value = `  ${REASON}  `;
    box.dispatchEvent(new Event('input'));
    await flushPromises();
    confirmButton().click();
    confirmButton().click();
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledTimes(1);
    const [url, body, config] = apiClientMock.post.mock.calls[0];
    expect(url).toBe('/service-manager/customers/cus-1/contact-reveal');
    expect(body).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), field: 'phone', reason: REASON });
    expect(config.headers.get('Authorization')).toBe('Bearer token-sm');
    expect(wrapper.get('[data-testid="contact-phone"]').text()).toBe('0900000123');
    expect(wrapper.get('[data-testid="contact-email"]').text()).toBe('a***@example.test');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href).not.toContain('0900000123');
  });

  it('keeps the requestId after a lost answer and takes a new one when the reason changes', async () => {
    signIn(['user:reveal_technician_contact']);
    const wrapper = mountLine({ kind: 'technician', personId: 'tech-1' });
    apiClientMock.post.mockRejectedValue(httpError(503));
    await ask(wrapper, 'email');
    await flushPromises();
    expect(inDialog('contact-reveal-error')?.textContent).toContain('Chưa lấy được liên hệ');
    confirmButton().click();
    await flushPromises();
    const box = inDialog('contact-reveal-reason') as HTMLTextAreaElement;
    box.value = 'Một lý do khác hẳn trước';
    box.dispatchEvent(new Event('input'));
    await flushPromises();
    confirmButton().click();
    await flushPromises();
    const ids = apiClientMock.post.mock.calls.map((call) => call[1].requestId);
    expect(apiClientMock.post.mock.calls[0][0]).toBe('/service-manager/technicians/tech-1/contact-reveal');
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('says a 403 in words and refuses an answer for another field', async () => {
    signIn(['user:reveal_customer_contact']);
    const wrapper = mountLine();
    apiClientMock.post.mockRejectedValueOnce(httpError(403));
    await ask(wrapper, 'phone');
    await flushPromises();
    expect(inDialog('contact-reveal-error')?.textContent).toContain('không có quyền');
    apiClientMock.post.mockResolvedValueOnce(answer('email', 'full@example.test'));
    confirmButton().click();
    await flushPromises();
    expect(document.body.textContent).not.toContain('full@example.test');
  });

  it('drops the value on another person or account, and ignores a late answer', async () => {
    signIn(['user:reveal_customer_contact']);
    const wrapper = mountLine();
    apiClientMock.post.mockResolvedValueOnce(answer('phone', '0900000123'));
    await ask(wrapper, 'phone');
    await flushPromises();
    expect(wrapper.text()).toContain('0900000123');

    let late!: (value: unknown) => void;
    apiClientMock.post.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    await ask(wrapper, 'email');
    await wrapper.setProps({ personId: 'cus-2', maskedPhone: '08****999' });
    expect(wrapper.text()).not.toContain('0900000123');
    expect(apiClientMock.post.mock.calls[1][2].signal.aborted).toBe(true);
    late(answer('email', 'full@example.test'));
    await flushPromises();
    expect(document.body.textContent).not.toContain('full@example.test');

    apiClientMock.post.mockResolvedValueOnce(answer('phone', '0800000999'));
    await ask(wrapper, 'phone');
    await flushPromises();
    expect(wrapper.text()).toContain('0800000999');
    signIn(['user:reveal_customer_contact'], 'sm-b', 'token-b');
    await flushPromises();
    expect(wrapper.text()).not.toContain('0800000999');
  });
});
