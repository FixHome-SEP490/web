import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';

// SM-06: after a manager sent the code, the person opens "Quên mật khẩu" and must reach the code step, even inside the
// one-minute wait. That wait only exists for an email with an account, so it is never shown as an error.
const { forgotPassword, toast } = vi.hoisted(() => ({ forgotPassword: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../src/stores/auth', () => ({ useAuthStore: () => ({ loading: false, forgotPassword }) }));
vi.mock('vue-sonner', () => ({ toast }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { query: {} } } }), useRoute: () => ({ query: {} }) }));
import ForgotPasswordPage from '../src/pages/auth/ForgotPasswordPage.vue';
import { otpCooldownSeconds } from '../src/utils/input-validation';

const NEUTRAL = 'Nếu email tồn tại trong hệ thống, mã OTP đặt lại mật khẩu đã được gửi đến hộp thư của bạn.';
const refused = (message: string, status = 400) => ({ response: { status, data: { error: { code: 'BAD_REQUEST', message } } } });
let w: VueWrapper;
async function ask() {
  w = mount(ForgotPasswordPage, { global: { stubs: { 'router-link': true }, mocks: { $route: { query: {} } } } });
  await w.get('input[type="email"]').setValue('khach@example.test');
  await w.get('form').trigger('submit');
  await flushPromises();
}
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { w?.unmount(); });

describe('Quên mật khẩu trong lúc chờ gửi lại', () => {
  it('goes to the code step with the same words as a sent code', async () => {
    forgotPassword.mockResolvedValueOnce({ message: NEUTRAL });
    await ask();
    const sent = toast.success.mock.calls[0];
    expect(w.findAll('input[inputmode="numeric"]').length).toBeGreaterThanOrEqual(6);
    w.unmount();
    forgotPassword.mockRejectedValueOnce(refused('Vui lòng đợi 42 giây trước khi yêu cầu mã OTP mới'));
    await ask();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success.mock.calls[1]).toEqual(sent);
    expect(w.findAll('input[inputmode="numeric"]').length).toBeGreaterThanOrEqual(6);
  });

  it('any other failure stays on the email step', async () => {
    forgotPassword.mockRejectedValueOnce(refused('Hệ thống chưa gửi được email lúc này.', 503));
    await ask();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(w.find('input[type="email"]').exists()).toBe(true);
  });

  it('reads the wait from the server sentence only', () => {
    expect(otpCooldownSeconds(refused('Vui lòng đợi 42 giây trước khi yêu cầu mã OTP mới'))).toBe(42);
    expect(otpCooldownSeconds(refused('Mã OTP không đúng'))).toBeNull();
    expect(otpCooldownSeconds(new Error('offline'))).toBeNull();
  });
});
