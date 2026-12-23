import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', () => ({ default: apiClientMock }));
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  RouterLink: { template: '<a><slot /></a>' },
}));

import { authApi } from '../src/api/auth.api';
import { adminSecurityApi } from '../src/api/admin-security.api';
import AdminSecurityPage from '../src/pages/console/admin/AdminSecurityPage.vue';
import { auditActionLabel, auditResourceLabel } from '../src/components/console/audit-labels';
import { userFacingError } from '../src/utils/user-facing-error';
import router from '../src/router';

const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'ok', data } });
const counts = { requests: 1200, status401: 0, status403: 0, status404: 0, status429: 7, status5xx: 1, loginOk: 9, loginFailed: 4, register: 2, captchaFailed: 0, aiAsk: 30, aiAnalyze: 3, aiRefused: 1, blocks: 1 };

describe('SEP-184 captcha on the web', () => {
  beforeEach(() => apiClientMock.post.mockReset().mockResolvedValue(envelope({})));

  it('sends the captcha code with sign-in when there is one', async () => {
    await authApi.login({ email: 'a@b.vn', identifier: 'a@b.vn', password: 'x', captchaToken: 'tok' });
    expect(apiClientMock.post).toHaveBeenCalledWith('/auth/login', { email: 'a@b.vn', identifier: 'a@b.vn', password: 'x', captchaToken: 'tok' }, undefined);
  });

  it('sends nothing extra when no captcha is configured', async () => {
    await authApi.register({ email: 'a@b.vn', password: 'x', fullName: 'A', captchaToken: '' } as never);
    expect(apiClientMock.post.mock.calls[0][1]).not.toHaveProperty('captchaToken');
    expect(apiClientMock.post.mock.calls[0][2]).toBeUndefined();
  });

  it('marks the request when Cloudflare cannot be reached, so signing up never gets stuck', async () => {
    await authApi.forgotPassword({ email: 'a@b.vn', captchaToken: null });
    expect(apiClientMock.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'a@b.vn' }, { headers: { 'X-Client': 'web-nocaptcha' } });
  });

  it('turns "too many requests" into plain Vietnamese', () => {
    const reason = { response: { status: 429, data: { error: { message: 'ThrottlerException: Too Many Requests' } } } };
    expect(userFacingError(reason, 'x')).not.toMatch(/Too Many|Throttler/i);
  });
});

describe('SEP-184 admin security page', () => {
  beforeEach(() => {
    apiClientMock.get.mockReset();
    apiClientMock.post.mockReset();
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/overview'))
        return envelope({
          startedAt: '2026-12-05T00:00:00Z', now: '2026-12-05T06:00:00Z', last24h: counts, lastHour: counts,
          latency: { p50: 40, p95: 210 }, activeBlocks: 1,
          anomalies: [{ code: 'BRUTE_FORCE', level: 'high', message: 'Một địa chỉ đoán mật khẩu liên tục', since: '2026-12-05T05:50:00Z', subject: 'ip:1.2.3.4' }],
          health: { uptimeSeconds: 7300, memoryMb: 210, aiAvailable: false, aiStatus: 'unavailable', captchaConfigured: true, aiKeyConfigured: true },
        });
      if (url.endsWith('/timeseries')) return envelope([{ start: '2026-12-05T05:55:00Z', p95: 100, requests: 50, status429: 2, loginFailed: 1, status5xx: 0 }]);
      if (url.endsWith('/blocks'))
        return envelope([{ subject: 'user:11111111-1111-1111-1111-111111111111', kind: 'account', reason: 'Vượt giới hạn 5 lần', since: '2026-12-05T05:55:00Z', until: '2026-12-05T06:10:00Z', ip: '1.2.3.4', strikes: 5, user: { id: '11111111-1111-1111-1111-111111111111', fullName: 'Khách Spam', email: 'spam@x.vn', role: 'CUSTOMER' } }]);
      return envelope([]);
    });
    apiClientMock.post.mockResolvedValue(envelope({ released: true }));
  });

  it('cards add up the very series the charts draw, for the range picked (no second 24-hour total)', async () => {
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/overview')) return envelope({ startedAt: '2026-12-05T00:00:00Z', now: '2026-12-05T06:00:00Z', last24h: { ...counts, requests: 1810 }, lastHour: counts, latency: { p50: 40, p95: 210 }, activeBlocks: 0, anomalies: [], health: { uptimeSeconds: 1, memoryMb: 1, aiAvailable: false, aiStatus: 'unavailable', captchaConfigured: true, aiKeyConfigured: true } });
      if (url.endsWith('/timeseries')) return envelope([
        { start: '2026-12-05T05:50:00Z', p95: 100, requests: 1000, status429: 0, loginFailed: 0, status5xx: 0, loginOk: 1 },
        { start: '2026-12-05T05:55:00Z', p95: 100, requests: 804, status429: 0, loginFailed: 0, status5xx: 0, loginOk: 1 },
      ]);
      return envelope([]);
    });
    const page = mount(AdminSecurityPage);
    await flushPromises();
    const text = page.text().replace(/\s+/g, ' ');
    expect(text).toContain('1.804');
    expect(text).not.toContain('1.810');
    expect(text).toContain('đúng 2');
    const params = apiClientMock.get.mock.calls.find(([u]) => String(u).endsWith('/timeseries'))?.[1] as { params: { metrics: string } };
    expect(params.params.metrics.split(',')).toEqual(expect.arrayContaining(['requests', 'loginOk', 'aiAsk', 'aiAnalyze', 'aiRefused']));
    page.unmount();
  });

  it('is an admin-only route', () => {
    const route = router.getRoutes().find((r) => r.name === 'admin-security');
    expect(route?.path).toBe('/console/admin/security');
    expect(route?.meta.roles).toEqual(['ADMIN']);
  });

  it('shows the alert, the 24-hour figures and who is blocked, and releases a block', async () => {
    const page = mount(AdminSecurityPage);
    await flushPromises();
    const text = page.text();
    expect(text).toContain('Nghiêm trọng');
    expect(text).toContain('Một địa chỉ đoán mật khẩu liên tục');
    expect(text).toContain('Khách Spam');
    expect(text).toContain('đang tắt');
    const button = page.findAll('button').find((b) => b.text() === 'Gỡ chặn');
    await button!.trigger('click');
    await flushPromises();
    expect(apiClientMock.post).toHaveBeenCalledWith('/admin/security/blocks/release', null, { params: { subject: 'user:11111111-1111-1111-1111-111111111111' } });
    page.unmount();
  });

  it('asks for the four series it draws, over the chosen hours', async () => {
    await adminSecurityApi.timeseries(6, ['requests', 'status429']);
    expect(apiClientMock.get).toHaveBeenCalledWith('/admin/security/timeseries', { params: { hours: 6, metrics: 'requests,status429' } });
  });

  it('names the security records in the audit log', () => {
    expect(auditActionLabel('SECURITY_TEMP_BLOCKED')).toBe('Chặn tạm vì spam');
    expect(auditActionLabel('SECURITY_ADMIN_UNBLOCK')).toBe('Quản trị gỡ chặn');
    expect(auditResourceLabel('security')).toBe('Bảo mật');
  });
});

describe('SEP-184 assistant allowance on the web', () => {
  it('tells a used-up day or a pause apart from typing too fast', async () => {
    const { failureReason } = await import('../src/api/ai.api');
    const refused = (code: string) => ({ response: { status: 429, data: { error: { code } } } });
    expect(failureReason(refused('AI_DAILY_QUOTA'), false)).toBe('quota');
    expect(failureReason(refused('AI_TEMPORARILY_BLOCKED'), true)).toBe('quota');
    expect(failureReason(refused('RATE_LIMITED'), false)).toBe('rate_limited');
  });

  it("shows the server's sentence and keeps booking open", async () => {
    const { aiApi } = await import('../src/api/ai.api');
    apiClientMock.post.mockReset().mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 429, data: { error: { code: 'AI_DAILY_QUOTA', message: 'Bạn đã dùng hết lượt hỏi trợ lý hôm nay, mai dùng tiếp nhé. Bạn vẫn đặt lịch bình thường.' } } },
    });
    const reply = await aiApi.ask({ question: 'máy lạnh không mát' } as never);
    expect(reply.failureReason).toBe('quota');
    expect(reply.messageVi).toContain('hết lượt hỏi trợ lý hôm nay');
  });
});
