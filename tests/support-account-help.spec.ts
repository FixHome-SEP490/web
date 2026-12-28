import './setup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { UserRole } from '../src/types';
import { useAuthStore } from '../src/stores/auth';

// FH-12, contract UAT 25/12 section 5; mocked at the HTTP edge.
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: http,
}));
import SupportAccountHelpPanel from '../src/components/console/SupportAccountHelpPanel.vue';

const URL = '/support/cases/case-1/account-help';
const UUID = /^[0-9a-f-]{36}$/;
const body = (over: { person?: object; reset?: object; profile?: object; history?: unknown } = {}) => ({ data: { data: {
  person: { userId: 'u-1', role: 'technician', fullName: 'Thợ Mẫu', emailMasked: 't***@example.test', phoneMasked: '090••••567', emailVerified: true,
    phoneVerified: false, status: 'active', signInMethods: ['password', 'google'], identityStatus: 'none', ...over.person },
  actions: { passwordReset: { available: true, reason: null, lastRequestedAt: null, lastSentTo: null, retryAt: null, ...over.reset },
    profileUpdate: { available: true, reason: null, fields: ['fullName'], ...over.profile } },
  history: 'history' in over ? over.history : [],
} } });
const failure = (status: number, message?: string) => Object.assign(new Error('x'), { response: { status, data: message ? { error: { message } } : {} } });

function signIn(permissions = ['support:resolve', 'user:read_all'], role = UserRole.SERVICE_MANAGER, id = 'sm-1') {
  useAuthStore().setAuth(`token-${id}`, { id, email: 'sm@example.test', fullName: 'Quản lý', role, status: 'active', permissions });
}
async function mountPanel(props: Record<string, unknown> = {}) {
  const wrapper = mount(SupportAccountHelpPanel, { props: { caseId: 'case-1', isOwner: true, caseOpen: true, ...props }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const at = (id: string) => `[data-testid="account-help-${id}"]`;
const dialogButton = (label: string) => Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === label)!;

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  setActivePinia(createPinia());
  vi.resetAllMocks();
  signIn();
  http.get.mockResolvedValue(body());
});

describe('account help panel (FH-12)', () => {
  it('shows the person, sign-in and verification in words, and an empty history', async () => {
    const w = await mountPanel();
    expect(http.get).toHaveBeenCalledWith(URL, expect.anything());
    expect(w.get(at('name')).text()).toBe('Thợ Mẫu');
    expect(w.get(at('role')).text()).toContain('Kỹ thuật viên');
    expect(w.get(at('phone')).text()).toContain('090••••567 · chưa xác minh');
    expect(w.get(at('sign-in')).text()).toContain('Mật khẩu, Google');
    expect(w.get(at('identity')).text()).toContain('Chưa xác minh');
    expect(w.find(at('history-empty')).exists()).toBe(true);
  });

  it('drops a contact that is not masked and never prints an unknown enum', async () => {
    http.get.mockResolvedValue(body({ person: { emailMasked: 'full@example.test', status: 'WEIRD_STATE', signInMethods: undefined }, history: null }));
    const w = await mountPanel();
    expect(w.text()).not.toContain('full@example.test');
    expect(w.text()).not.toMatch(/weird/i);
    expect(w.get(at('sign-in')).text()).toContain('Chưa rõ');
    expect(w.text()).toContain('Chưa đọc được lịch sử');
  });

  it('asks the server nothing for a non-owner, a missing permission or an Admin', async () => {
    const other = await mountPanel({ isOwner: false });
    expect(other.find(at('not-owner')).exists()).toBe(true);
    signIn(['support:resolve']);
    expect((await mountPanel()).find(at('denied')).exists()).toBe(true);
    signIn([], UserRole.ADMIN);
    expect((await mountPanel()).find(at('panel')).exists()).toBe(false);
    expect(http.get).not.toHaveBeenCalled();
  });

  it('UAT 27/12: an Admin on a case waiting for the admin reads and acts, with no owner check and no "Chuyển Admin"', async () => {
    signIn(['support:admin_respond', 'user:read_all'], UserRole.ADMIN, 'admin-1');
    const w = await mountPanel({ isOwner: false, asAdmin: true, canEscalate: false });
    expect(http.get).toHaveBeenCalledWith(URL, expect.anything());
    expect(w.find(at('not-owner')).exists()).toBe(false);
    expect(w.get(at('name')).text()).toBe('Thợ Mẫu');
    expect(w.find(at('escalate')).exists()).toBe(false);
    expect(w.get(at('admin-next')).text()).toContain('trả kết quả cho quản lý');
  });

  it('sends the reset only after the confirmation, once, then shows the masked recipient and the new history', async () => {
    const w = await mountPanel();
    await w.get(at('reset')).trigger('click');
    expect(http.post).not.toHaveBeenCalled();
    http.post.mockResolvedValue({ data: { data: { sentTo: 't***@example.test', requestedAt: '2026-12-25T10:00:00Z' } } });
    http.get.mockResolvedValue(body({ history: [{ at: '2026-12-25T10:00:00Z', action: 'PASSWORD_RESET_SENT', byName: 'Quản lý A', summary: 'Đã gửi tới t***@example.test' }] }));
    dialogButton('Gửi hướng dẫn').click();
    dialogButton('Gửi hướng dẫn').click();
    await flushPromises();
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(http.post).toHaveBeenCalledWith(`${URL}/password-reset`, { requestId: expect.stringMatching(UUID) }, expect.anything());
    // SM-06: sent, to whom and when; never "received".
    expect(w.get(at('receipt')).text()).toBe('Đã gửi tới t***@example.test lúc 17:00 25/12/2026.');
    expect(w.get(at('history')).text()).toContain('Quản lý A');
    expect(w.emitted('updated')).toEqual([['password-reset']]);
  });

  it('keeps the requestId when the answer was lost and takes a new one after a clear refusal', async () => {
    const w = await mountPanel();
    await w.get(at('reset')).trigger('click');
    const errors: string[] = [];
    for (const error of [failure(503), failure(429), failure(422, 'Tài khoản này chưa có mật khẩu.')]) {
      http.post.mockRejectedValueOnce(error);
      (dialogButton('Gửi hướng dẫn') ?? dialogButton('Thử lại')).click();
      await flushPromises();
      errors.push(document.body.querySelector(at('reset-error'))!.textContent!);
    }
    expect(errors[0]).toContain('xem lịch sử trước khi gửi lại');
    expect(errors[1]).toContain('quá nhiều lần');
    expect(errors[2]).toContain('chưa có mật khẩu');
    const ids = http.post.mock.calls.map((call) => call[1].requestId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(w.find(at('receipt')).exists()).toBe(false);
  });

  it('SM-06: names the masked email in the confirmation, tells what comes next and never claims the email arrived', async () => {
    const w = await mountPanel();
    expect(w.find(at('next-step')).exists()).toBe(false);
    await w.get(at('reset')).trigger('click');
    expect(document.body.querySelector('[role="dialog"]')!.textContent).toContain('gửi tới t***@example.test');
    http.post.mockResolvedValue({ data: { data: { sentTo: 't***@example.test', requestedAt: '2026-12-25T10:00:00Z', otp: '654321' } } });
    dialogButton('Gửi hướng dẫn').click();
    await flushPromises();
    const next = w.get(at('next-step')).text();
    expect(next).toContain('Quên mật khẩu');
    expect(next).toContain('5 phút');
    expect(next).toContain('không biết người dùng đã nhận hay chưa');
    expect(w.text()).not.toMatch(/654321|[Đđ]ã nhận được/);
  });

  it('SM-06: counts the wait down, blocks a second send meanwhile, and never locks longer than a minute', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00Z') });
    try {
      http.get.mockResolvedValue(body({ reset: { lastRequestedAt: '2026-12-25T09:59:20Z', lastSentTo: 't***@example.test', retryAt: '2026-12-25T10:00:20Z' } }));
      const w = await mountPanel();
      expect(w.get(at('reset-wait')).text()).toBe('Gửi lại được sau 20 giây.');
      expect(w.get(at('reset')).attributes('disabled')).toBeDefined();
      expect(w.get(at('last-reset')).text()).toContain('tới t***@example.test');
      await vi.advanceTimersByTimeAsync(20_000);
      expect(w.find(at('reset-wait')).exists()).toBe(false);
      expect(w.get(at('reset')).attributes('disabled')).toBeUndefined();
      // A device clock an hour behind.
      http.get.mockResolvedValue(body({ reset: { retryAt: '2026-12-25T11:01:00Z' } }));
      await (w.vm as unknown as { load: () => Promise<void> }).load();
      await flushPromises();
      expect(w.get(at('reset-wait')).text()).toBe('Gửi lại được sau 60 giây.');
      w.unmount();
    } finally { vi.useRealTimers(); }
  });

  it('SM-06: a mail failure and a limit show the server sentence, keep the panel and offer [Thử lại]', async () => {
    const w = await mountPanel();
    await w.get(at('reset')).trigger('click');
    http.post.mockRejectedValueOnce(failure(503, 'Chưa gửi được email đặt lại mật khẩu. Vui lòng thử lại sau một phút.'));
    http.get.mockResolvedValueOnce(body({ reset: { retryAt: new Date(Date.now() + 30_000).toISOString() } }));
    dialogButton('Gửi hướng dẫn').click();
    await flushPromises();
    expect(document.body.querySelector(at('reset-error'))!.textContent).toContain('Chưa gửi được email đặt lại mật khẩu.');
    // The state is read again: the wait shows, and the retry waits with it.
    expect(document.body.querySelector(at('dialog-wait'))!.textContent).toMatch(/Gửi lại được sau (29|30) giây\./);
    expect(dialogButton('Thử lại').disabled).toBe(true);
    expect(w.find(at('receipt')).exists()).toBe(false);
    expect(w.find(at('name')).exists()).toBe(true);
  });

  it.each([
    'Tài khoản chưa có email để nhận mã đặt lại mật khẩu. Hãy chuyển quản trị viên xử lý.',
    'Tài khoản đang bị khóa hoặc chưa kích hoạt. Hãy chuyển quản trị viên xử lý.',
  ])('SM-06: says why nothing can be sent and sends nothing: %s', async (reason) => {
    http.get.mockResolvedValue(body({ reset: { available: false, reason } }));
    const w = await mountPanel({ canEscalate: true });
    expect(w.get(at('reset-block')).text()).toBe(reason);
    await w.get(at('reset')).trigger('click');
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(http.post).not.toHaveBeenCalled();
    expect(w.find(at('escalate')).exists()).toBe(true);
  });

  it('updates only the name with a reason, and applies the answer', async () => {
    const w = await mountPanel();
    await w.get(at('edit')).trigger('click');
    await w.get(at('form')).trigger('submit');
    expect(w.get(at('profile-error')).text()).toContain('chưa thay đổi');
    await w.get(at('full-name')).setValue('  Thợ Mẫu Mới ');
    await w.get(at('reason')).setValue('ngắn');
    await w.get(at('form')).trigger('submit');
    expect(http.patch).not.toHaveBeenCalled();
    await w.get(at('reason')).setValue('Khách báo sai dấu trong tên');
    http.patch.mockResolvedValue(body({ person: { fullName: 'Thợ Mẫu Mới' } }));
    await w.get(at('form')).trigger('submit');
    await flushPromises();
    expect(http.patch).toHaveBeenCalledWith(`${URL}/profile`,
      { requestId: expect.stringMatching(UUID), fullName: 'Thợ Mẫu Mới', reason: 'Khách báo sai dấu trong tên' }, expect.anything());
    expect(w.get(at('name')).text()).toBe('Thợ Mẫu Mới');
    expect(w.find(at('form')).exists()).toBe(false);
    expect(w.find(at('saved')).exists()).toBe(true);
    expect(w.emitted('updated')).toEqual([['profile']]);
  });

  it('disables an action with the reason of the server, a closed case, or no field this build knows', async () => {
    http.get.mockResolvedValue(body({ reset: { available: false, reason: 'Tài khoản chỉ đăng nhập bằng Google.' }, profile: { fields: ['nickname'] } }));
    const w = await mountPanel({ canEscalate: true });
    expect(w.get(at('reset')).attributes('disabled')).toBeDefined();
    expect(w.get(at('reset-block')).text()).toBe('Tài khoản chỉ đăng nhập bằng Google.');
    expect(w.get(at('edit')).attributes('disabled')).toBeDefined();
    expect(w.get(at('profile-block')).text()).toContain('Không có thông tin nào');
    await w.get(at('escalate')).trigger('click');
    expect(w.emitted('escalate')).toHaveLength(1);
    await w.setProps({ caseOpen: false });
    expect(w.get(at('reset-block')).text()).toContain('đã đóng');
    expect(w.find(at('escalate')).exists()).toBe(false);
  });

  it('a failed load offers a retry; a late answer for the previous case is dropped', async () => {
    http.get.mockRejectedValueOnce(failure(500));
    const w = await mountPanel();
    expect(w.text()).toContain('Chưa tải được thông tin tài khoản.');
    await w.get('[data-testid="console-load-error"] button').trigger('click');
    await flushPromises();
    expect(w.find(at('name')).exists()).toBe(true);
    let late!: (value: unknown) => void;
    http.get.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    await w.setProps({ caseId: 'case-2' });
    expect(w.text()).not.toContain('Thợ Mẫu');
    http.get.mockResolvedValueOnce(body({ person: { fullName: 'Khách Ba' } }));
    await w.setProps({ caseId: 'case-3' });
    late(body({ person: { fullName: 'Người Cũ' } }));
    await flushPromises();
    expect(w.get(at('name')).text()).toBe('Khách Ba');
  });
});
